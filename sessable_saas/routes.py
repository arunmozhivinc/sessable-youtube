import uuid
from typing import Optional, List, Dict, Any
from fastapi import APIRouter, Depends, HTTPException, Request, Header, status
from pydantic import BaseModel, EmailStr
from sqlalchemy import select

from .config import settings
from .database import get_db_session
from .models import User, Project, Clip
from .auth import (
    hash_password, verify_password, create_access_token,
    get_current_user_required, get_current_user_optional
)
from .billing import (
    get_plans_data, create_checkout_session, handle_stripe_webhook, deduct_user_minutes
)

router = APIRouter(tags=["Sessable SaaS"])


# --- Schemas ---

class RegisterRequest(BaseModel):
    email: str
    password: str
    full_name: Optional[str] = None

class LoginRequest(BaseModel):
    email: str
    password: str

class MagicLinkRequest(BaseModel):
    email: str

class MagicLinkVerifyRequest(BaseModel):
    ml: str

class CheckoutRequest(BaseModel):
    plan: str
    success_url: Optional[str] = None
    cancel_url: Optional[str] = None

class CreateProjectRequest(BaseModel):
    title: str
    source_url: Optional[str] = None
    original_filename: Optional[str] = None
    duration_seconds: Optional[float] = 0.0


# --- Endpoints ---

@router.post("/api/auth/register")
async def register(req: RegisterRequest):
    email = req.email.strip().lower()
    if not email or "@" not in email:
        raise HTTPException(status_code=400, detail="Valid email required")
    if len(req.password) < 6:
        raise HTTPException(status_code=400, detail="Password must be at least 6 characters")

    async with get_db_session() as session:
        existing = await session.execute(select(User).where(User.email == email))
        if existing.scalar_one_or_none():
            raise HTTPException(status_code=400, detail="An account with this email already exists")

        new_user = User(
            id=str(uuid.uuid4()),
            email=email,
            hashed_password=hash_password(req.password),
            full_name=req.full_name or email.split("@")[0],
            plan="free",
            minutes_balance=settings.FREE_MINUTES_ON_SIGNUP
        )
        session.add(new_user)
        await session.flush()
        
        token = create_access_token(new_user.id, new_user.email)
        return {
            "token": token,
            "user": new_user.to_dict()
        }


@router.post("/api/auth/login")
async def login(req: LoginRequest):
    email = req.email.strip().lower()
    async with get_db_session() as session:
        result = await session.execute(select(User).where(User.email == email))
        user = result.scalar_one_or_none()
        
        if not user or not user.hashed_password:
            raise HTTPException(status_code=401, detail="Invalid email or password")
            
        if not verify_password(user.hashed_password, req.password):
            raise HTTPException(status_code=401, detail="Invalid email or password")
            
        token = create_access_token(user.id, user.email)
        return {
            "token": token,
            "user": user.to_dict()
        }


@router.post("/api/auth/magic-link")
async def request_magic_link(req: MagicLinkRequest):
    email = req.email.strip().lower()
    async with get_db_session() as session:
        result = await session.execute(select(User).where(User.email == email))
        user = result.scalar_one_or_none()
        
        if not user:
            # Create user on first sign-in
            user = User(
                id=str(uuid.uuid4()),
                email=email,
                full_name=email.split("@")[0],
                plan="free",
                minutes_balance=settings.FREE_MINUTES_ON_SIGNUP
            )
            session.add(user)
            await session.flush()

        # Generate direct magic token for immediate sign-in (or send email via SMTP if configured)
        token = create_access_token(user.id, user.email)
        return {
            "ok": True,
            "passwordRequired": bool(user.hashed_password),
            "token": token,
            "user": user.to_dict()
        }


@router.post("/api/auth/magic-link/verify")
async def verify_magic_link(req: MagicLinkVerifyRequest):
    # If the token is passed directly as ml parameter
    from .auth import decode_access_token
    payload = decode_access_token(req.ml)
    if not payload or "sub" not in payload:
        raise HTTPException(status_code=400, detail="Invalid or expired magic link")

    async with get_db_session() as session:
        result = await session.execute(select(User).where(User.id == payload["sub"]))
        user = result.scalar_one_or_none()
        if not user:
            raise HTTPException(status_code=404, detail="User not found")
        return {"token": req.ml, "user": user.to_dict()}


@router.get("/api/me")
async def get_me(user: Optional[User] = Depends(get_current_user_optional)):
    if not user:
        # Default anonymous BYOK state
        return {
            "user": None,
            "plan": "free",
            "minutes_balance": 0,
            "is_authenticated": False
        }
    return {
        "user": user.to_dict(),
        "plan": user.plan,
        "minutes_balance": round(user.minutes_balance, 1),
        "is_authenticated": True,
        "job_retention_days": 30
    }


@router.get("/api/billing/plans")
async def get_plans():
    return await get_plans_data()


@router.post("/api/billing/create-checkout-session")
async def checkout(
    req: CheckoutRequest,
    user: User = Depends(get_current_user_required)
):
    success_url = req.success_url or f"{settings.FRONTEND_URL}/#app?payment=success"
    cancel_url = req.cancel_url or f"{settings.FRONTEND_URL}/#pricing?payment=cancel"
    try:
        session_data = await create_checkout_session(user, req.plan, success_url, cancel_url)
        return session_data
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.post("/api/billing/webhook")
async def stripe_webhook(request: Request, stripe_signature: str = Header(None)):
    payload = await request.body()
    try:
        result = await handle_stripe_webhook(payload, stripe_signature)
        return result
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.get("/api/projects")
async def list_projects(user: User = Depends(get_current_user_required)):
    async with get_db_session() as session:
        result = await session.execute(
            select(Project).where(Project.user_id == user.id).order_by(Project.created_at.desc())
        )
        projects = result.scalars().all()
        return {"projects": [p.to_dict() for p in projects]}


@router.post("/api/projects")
async def create_project(
    req: CreateProjectRequest,
    user: User = Depends(get_current_user_required)
):
    async with get_db_session() as session:
        project = Project(
            id=str(uuid.uuid4()),
            user_id=user.id,
            title=req.title,
            source_url=req.source_url,
            original_filename=req.original_filename,
            duration_seconds=req.duration_seconds,
            status="queued"
        )
        session.add(project)
        await session.flush()
        return project.to_dict()

