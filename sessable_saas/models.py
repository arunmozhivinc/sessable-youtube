import uuid
from datetime import datetime, timezone
from sqlalchemy import (
    Column, String, Float, Integer, Boolean, DateTime, ForeignKey, Text
)
from sqlalchemy.orm import declarative_base, relationship

Base = declarative_base()

def generate_uuid() -> str:
    return str(uuid.uuid4())

def utc_now() -> datetime:
    return datetime.now(timezone.utc)


class User(Base):
    __tablename__ = "sessable_users"

    id = Column(String(36), primary_key=True, default=generate_uuid)
    email = Column(String(255), unique=True, nullable=False, index=True)
    hashed_password = Column(String(255), nullable=True)
    full_name = Column(String(255), nullable=True)
    
    # Billing & Plan
    plan = Column(String(32), default="free", nullable=False)  # free, starter, pro, creator
    minutes_balance = Column(Float, default=20.0, nullable=False)
    stripe_customer_id = Column(String(128), nullable=True, index=True)
    stripe_subscription_id = Column(String(128), nullable=True)
    
    # Status
    is_active = Column(Boolean, default=True, nullable=False)
    created_at = Column(DateTime(timezone=True), default=utc_now, nullable=False)
    updated_at = Column(DateTime(timezone=True), default=utc_now, onupdate=utc_now, nullable=False)

    projects = relationship("Project", back_populates="user", cascade="all, delete-orphan")
    api_keys = relationship("ApiKey", back_populates="user", cascade="all, delete-orphan")

    def to_dict(self):
        return {
            "id": self.id,
            "email": self.email,
            "full_name": self.full_name,
            "plan": self.plan,
            "minutes_balance": round(self.minutes_balance, 1),
            "is_active": self.is_active,
            "created_at": self.created_at.isoformat() if self.created_at else None
        }


class Project(Base):
    __tablename__ = "sessable_projects"

    id = Column(String(64), primary_key=True, default=generate_uuid)
    user_id = Column(String(36), ForeignKey("sessable_users.id"), nullable=False, index=True)
    title = Column(String(255), nullable=False)
    source_url = Column(Text, nullable=True)
    original_filename = Column(String(255), nullable=True)
    duration_seconds = Column(Float, default=0.0)
    status = Column(String(32), default="queued")  # queued, processing, completed, failed
    created_at = Column(DateTime(timezone=True), default=utc_now, nullable=False)

    user = relationship("User", back_populates="projects")
    clips = relationship("Clip", back_populates="project", cascade="all, delete-orphan")

    def to_dict(self):
        return {
            "id": self.id,
            "user_id": self.user_id,
            "title": self.title,
            "source_url": self.source_url,
            "duration_seconds": self.duration_seconds,
            "status": self.status,
            "created_at": self.created_at.isoformat() if self.created_at else None,
            "clips": [c.to_dict() for c in (self.clips or [])]
        }


class Clip(Base):
    __tablename__ = "sessable_clips"

    id = Column(String(36), primary_key=True, default=generate_uuid)
    project_id = Column(String(64), ForeignKey("sessable_projects.id"), nullable=False, index=True)
    user_id = Column(String(36), ForeignKey("sessable_users.id"), nullable=False, index=True)
    clip_index = Column(Integer, nullable=False)
    title = Column(String(255), nullable=False)
    start_seconds = Column(Float, nullable=False)
    end_seconds = Column(Float, nullable=False)
    viral_score = Column(Integer, default=80)
    video_filename = Column(String(255), nullable=False)
    hook_text = Column(Text, nullable=True)
    layout = Column(String(32), default="auto")
    created_at = Column(DateTime(timezone=True), default=utc_now, nullable=False)

    project = relationship("Project", back_populates="clips")

    def to_dict(self):
        return {
            "id": self.id,
            "project_id": self.project_id,
            "clip_index": self.clip_index,
            "title": self.title,
            "start_seconds": self.start_seconds,
            "end_seconds": self.end_seconds,
            "viral_score": self.viral_score,
            "video_filename": self.video_filename,
            "hook_text": self.hook_text,
            "layout": self.layout,
            "created_at": self.created_at.isoformat() if self.created_at else None
        }


class ApiKey(Base):
    __tablename__ = "sessable_api_keys"

    id = Column(String(36), primary_key=True, default=generate_uuid)
    user_id = Column(String(36), ForeignKey("sessable_users.id"), nullable=False, index=True)
    key_prefix = Column(String(16), nullable=False)
    key_hash = Column(String(128), nullable=False, index=True)
    label = Column(String(64), default="Default Key")
    created_at = Column(DateTime(timezone=True), default=utc_now, nullable=False)

    user = relationship("User", back_populates="api_keys")

