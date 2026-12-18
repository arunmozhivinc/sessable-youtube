import hashlib
import os
import hmac
import time
import json
import base64
from datetime import datetime, timedelta, timezone
from typing import Optional, Dict, Any
from fastapi import Request, HTTPException, Security, status
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from sqlalchemy import select

from .config import settings
from .database import get_db_session
from .models import User

security_scheme = HTTPBearer(auto_error=False)


def hash_password(password: str) -> str:
    """Hash password using standard PBKDF2-HMAC-SHA256 (no external C-extensions required)."""
    salt = os.urandom(16)
    key = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, 600000)
    return f"{salt.hex()}${key.hex()}"


def verify_password(stored_hash: str, password_attempt: str) -> bool:
    """Verify password against stored salt$hash."""
    try:
        salt_hex, key_hex = stored_hash.split("$")
        salt = bytes.fromhex(salt_hex)
        key_attempt = hashlib.pbkdf2_hmac("sha256", password_attempt.encode("utf-8"), salt, 600000)
        return hmac.compare_digest(key_attempt.hex(), key_hex)
    except Exception:
        return False


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).decode("utf-8").rstrip("=")


def _b64url_decode(s: str) -> bytes:
    padding = 4 - (len(s) % 4)
    if padding and padding < 4:
        s += "=" * padding
    return base64.urlsafe_b64decode(s)


def create_access_token(user_id: str, email: str, expires_delta: Optional[timedelta] = None) -> str:
    """Create a signed JWT token using standard Python HMAC-SHA256."""
    now = datetime.now(timezone.utc)
    if expires_delta:
        expire = now + expires_delta
    else:
        expire = now + timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES)
    
    header = {"alg": "HS256", "typ": "JWT"}
    payload = {
        "sub": user_id,
        "email": email,
        "iat": int(now.timestamp()),
        "exp": int(expire.timestamp())
    }
    
    enc_header = _b64url_encode(json.dumps(header).encode("utf-8"))
    enc_payload = _b64url_encode(json.dumps(payload).encode("utf-8"))
    msg = f"{enc_header}.{enc_payload}".encode("utf-8")
    signature = hmac.new(settings.JWT_SECRET.encode("utf-8"), msg, hashlib.sha256).digest()
    enc_sig = _b64url_encode(signature)
    
    return f"{enc_header}.{enc_payload}.{enc_sig}"


def decode_access_token(token: str) -> Optional[Dict[str, Any]]:
    """Decode and verify JWT signature and expiration."""
    try:
        parts = token.split(".")
        if len(parts) != 3:
            return None
        enc_header, enc_payload, enc_sig = parts
        
        msg = f"{enc_header}.{enc_payload}".encode("utf-8")
        expected_sig = hmac.new(settings.JWT_SECRET.encode("utf-8"), msg, hashlib.sha256).digest()
        actual_sig = _b64url_decode(enc_sig)
        
        if not hmac.compare_digest(expected_sig, actual_sig):
            return None
            
        payload = json.loads(_b64url_decode(enc_payload).decode("utf-8"))
        if payload.get("exp", 0) < int(time.time()):
            return None
            
        return payload
    except Exception:
        return None


async def get_current_user_optional(
    auth: Optional[HTTPAuthorizationCredentials] = Security(security_scheme)
) -> Optional[User]:
    """Retrieve current user from Bearer token if valid, otherwise return None."""
    if not auth or not auth.credentials:
        return None
        
    payload = decode_access_token(auth.credentials)
    if not payload or "sub" not in payload:
        return None
        
    user_id = payload["sub"]
    async with get_db_session() as session:
        result = await session.execute(select(User).where(User.id == user_id))
        user = result.scalar_one_or_none()
        return user


async def get_current_user_required(
    auth: Optional[HTTPAuthorizationCredentials] = Security(security_scheme)
) -> User:
    """Require authentication; raises 401 HTTPException if unauthenticated."""
    user = await get_current_user_optional(auth)
    if not user:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return user

