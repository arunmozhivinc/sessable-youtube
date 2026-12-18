import json
from typing import Dict, Any, List, Optional
from sqlalchemy import select, update
from .config import settings
from .database import get_db_session
from .models import User

PLANS = [
    {
        "plan": "free",
        "name": "Free",
        "price_cents": 0,
        "interval": "month",
        "minutes": settings.FREE_MINUTES_ON_SIGNUP,
        "features": [
            "20 minutes clipping per month",
            "Auto 9:16 smart reframing",
            "Auto subtitles & karaoke styles",
            "Basic export resolution"
        ]
    },
    {
        "plan": "starter",
        "name": "Starter",
        "price_cents": 1200,
        "price_formatted": "$12/mo",
        "interval": "month",
        "minutes": settings.STARTER_MONTHLY_MINUTES,
        "features": [
            "100 minutes clipping per month",
            "No watermark",
            "1080p Full HD vertical exports",
            "Custom caption fonts & hook overlays",
            "Direct publishing to YouTube & TikTok"
        ]
    },
    {
        "plan": "pro",
        "name": "Pro Studio",
        "price_cents": 2900,
        "price_formatted": "$29/mo",
        "interval": "month",
        "minutes": settings.PRO_MONTHLY_MINUTES,
        "features": [
            "300 minutes clipping per month",
            "Priority GPU render queue",
            "AI Shorts UGC generator with AI actors",
            "Multi-language dubbing & voice cloning",
            "API & MCP automation access"
        ]
    }
]


async def get_plans_data() -> Dict[str, Any]:
    return {"plans": PLANS}


async def create_checkout_session(user: User, plan_id: str, success_url: str, cancel_url: str) -> Dict[str, str]:
    """Create Stripe Checkout Session or local test upgrade link."""
    plan = next((p for p in PLANS if p["plan"] == plan_id), None)
    if not plan:
        raise ValueError(f"Unknown plan: {plan_id}")

    if not settings.STRIPE_SECRET_KEY:
        # Development / Sandbox mode: Instant upgrade for easy local testing
        async with get_db_session() as session:
            await session.execute(
                update(User)
                .where(User.id == user.id)
                .values(
                    plan=plan_id,
                    minutes_balance=user.minutes_balance + plan["minutes"]
                )
            )
        return {"checkout_url": f"{success_url}?upgraded=true&plan={plan_id}"}

    import stripe
    stripe.api_key = settings.STRIPE_SECRET_KEY

    # Create real Stripe Checkout session
    session = stripe.checkout.Session.create(
        payment_method_types=["card"],
        mode="subscription",
        customer_email=user.email,
        client_reference_id=user.id,
        line_items=[{
            "price_data": {
                "currency": "usd",
                "product_data": {
                    "name": f"Sessable {plan['name']} Plan",
                    "description": f"{int(plan['minutes'])} minutes of AI video clipping per month"
                },
                "unit_amount": plan["price_cents"],
                "recurring": {"interval": plan["interval"]}
            },
            "quantity": 1,
        }],
        success_url=success_url,
        cancel_url=cancel_url,
        metadata={"user_id": user.id, "plan": plan_id}
    )
    return {"checkout_url": session.url}


async def handle_stripe_webhook(payload: bytes, sig_header: str) -> Dict[str, Any]:
    """Handle Stripe incoming webhooks."""
    if not settings.STRIPE_SECRET_KEY:
        return {"status": "ignored_no_stripe_key"}

    import stripe
    stripe.api_key = settings.STRIPE_SECRET_KEY

    try:
        event = stripe.Webhook.construct_event(
            payload, sig_header, settings.STRIPE_WEBHOOK_SECRET
        )
    except Exception as e:
        raise ValueError(f"Webhook verification failed: {e}")

    event_type = event.get("type")
    data_obj = event.get("data", {}).get("object", {})

    if event_type == "checkout.session.completed":
        user_id = data_obj.get("client_reference_id") or data_obj.get("metadata", {}).get("user_id")
        plan_id = data_obj.get("metadata", {}).get("plan", "starter")
        customer_id = data_obj.get("customer")
        subscription_id = data_obj.get("subscription")

        plan = next((p for p in PLANS if p["plan"] == plan_id), PLANS[1])

        if user_id:
            async with get_db_session() as session:
                await session.execute(
                    update(User)
                    .where(User.id == user_id)
                    .values(
                        plan=plan_id,
                        stripe_customer_id=customer_id,
                        stripe_subscription_id=subscription_id,
                        minutes_balance=User.minutes_balance + plan["minutes"]
                    )
                )

    return {"status": "success", "event": event_type}


async def deduct_user_minutes(user_id: str, minutes: float) -> bool:
    """Deduct processed minutes from user balance."""
    async with get_db_session() as session:
        result = await session.execute(select(User).where(User.id == user_id))
        user = result.scalar_one_or_none()
        if not user or user.minutes_balance < minutes:
            return False
        
        user.minutes_balance = max(0.0, user.minutes_balance - minutes)
        return True

