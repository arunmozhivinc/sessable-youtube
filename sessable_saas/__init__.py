from fastapi import FastAPI
from .config import settings
from .database import init_db
from .routes import router
from .models import User, Project, Clip, ApiKey
from .billing import deduct_user_minutes, PLANS

def setup_sessable_saas(app: FastAPI):
    """Mount Sessable SaaS routes and startup events onto the FastAPI app."""
    # Include SaaS router
    app.include_router(router)
    
    @app.on_event("startup")
    async def on_saas_startup():
        try:
            await init_db()
            print("🚀 [Sessable SaaS] Database initialized and routes mounted.")
        except Exception as e:
            print(f"⚠️ [Sessable SaaS] DB init note ({e}). Will create tables on first request.")

__all__ = ["setup_sessable_saas", "settings", "deduct_user_minutes", "PLANS"]

