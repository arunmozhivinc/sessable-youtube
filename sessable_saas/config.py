import os
from typing import List
from dotenv import load_dotenv

load_dotenv()

class SaaSConfig:
    # Feature toggle for SaaS mode (separate from OpenShorts proprietary BILLING_ENABLED)
    ENABLED: bool = os.environ.get("SESSABLE_SAAS_ENABLED", "0").lower() in ("1", "true", "yes")
    
    # Secret key for JWT signing
    JWT_SECRET: str = os.environ.get("JWT_SECRET", "sessable-super-secret-jwt-key-change-in-production")
    JWT_ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 60 * 24 * 7  # 7 days
    
    # Database URL: default to local SQLite, or PostgreSQL
    DATABASE_URL: str = os.environ.get(
        "DATABASE_URL", 
        "sqlite+aiosqlite:///sessable.db"
    )
    
    # Stripe Configuration
    STRIPE_SECRET_KEY: str = os.environ.get("STRIPE_SECRET_KEY", "")
    STRIPE_WEBHOOK_SECRET: str = os.environ.get("STRIPE_WEBHOOK_SECRET", "")
    FRONTEND_URL: str = os.environ.get("FRONTEND_URL", "http://localhost:5175")
    
    # Free tier & Quotas
    FREE_MINUTES_ON_SIGNUP: float = float(os.environ.get("FREE_MINUTES_ON_SIGNUP", "20.0"))
    STARTER_MONTHLY_MINUTES: float = float(os.environ.get("STARTER_MONTHLY_MINUTES", "100.0"))
    PRO_MONTHLY_MINUTES: float = float(os.environ.get("PRO_MONTHLY_MINUTES", "300.0"))

settings = SaaSConfig()

