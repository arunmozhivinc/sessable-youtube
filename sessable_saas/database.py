import os
from contextlib import asynccontextmanager
from sqlalchemy.ext.asyncio import create_async_engine, AsyncSession, async_sessionmaker
from sqlalchemy.orm import sessionmaker
from sqlalchemy import create_engine
from .config import settings
from .models import Base

# Determine database dialect
db_url = settings.DATABASE_URL

# Normalize sqlite URL for async
if db_url.startswith("sqlite:///") and not db_url.startswith("sqlite+aiosqlite:///"):
    async_db_url = db_url.replace("sqlite:///", "sqlite+aiosqlite:///")
else:
    async_db_url = db_url

try:
    engine = create_async_engine(async_db_url, echo=False, future=True)
    async_session = async_sessionmaker(engine, expire_on_commit=False, class_=AsyncSession)
    IS_ASYNC_AVAILABLE = True
except Exception as e:
    # Graceful fallback to sync engine for minimal environments
    sync_url = db_url.replace("+aiosqlite", "").replace("+asyncpg", "")
    sync_engine = create_engine(sync_url, echo=False)
    SyncSession = sessionmaker(bind=sync_engine)
    IS_ASYNC_AVAILABLE = False


async def init_db():
    """Create all database tables on startup."""
    if IS_ASYNC_AVAILABLE:
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
    else:
        Base.metadata.create_all(sync_engine)


@asynccontextmanager
async def get_db_session():
    """Async session context manager for dependency injection or route handling."""
    if IS_ASYNC_AVAILABLE:
        async with async_session() as session:
            try:
                yield session
                await session.commit()
            except Exception:
                await session.rollback()
                raise
    else:
        session = SyncSession()
        try:
            yield session
            session.commit()
        except Exception:
            session.rollback()
            raise
        finally:
            session.close()

