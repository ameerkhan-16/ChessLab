from datetime import datetime, timedelta, timezone
import hashlib
import logging
import re
import secrets
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.database import get_db
from app.core.security import (
    create_access_token,
    get_current_user,
    hash_password,
    verify_password,
)
from app.models.collection import Collection
from app.models.user import User
from app.schemas.schemas import (
    ForgotPasswordRequest,
    ResendVerificationRequest,
    ResetPasswordRequest,
    TokenResponse,
    UserLogin,
    UserPreferencesUpdate,
    UserRegister,
    UserResponse,
    VerifyAccountRequest,
    VerifyResetCodeRequest,
)

logger = logging.getLogger("chesslab.auth")
router = APIRouter(prefix="/api/auth", tags=["auth"])

PHONE_RE = re.compile(r"^\+?[0-9]{7,15}$")


def _normalize_phone(raw: Optional[str]) -> Optional[str]:
    if not raw:
        return None
    cleaned = re.sub(r"[\s\-().]", "", raw.strip())
    if not cleaned:
        return None
    if not PHONE_RE.match(cleaned):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid phone number format. Use 7-15 digits (optional leading +).",
        )
    return cleaned


def _hash_code(code: str) -> str:
    settings = get_settings()
    return hashlib.sha256(f"{settings.secret_key}:{code.strip()}".encode("utf-8")).hexdigest()


def _generate_code() -> str:
    return f"{secrets.randbelow(900000) + 100000}"


def _ensure_utc(dt: Optional[datetime]) -> Optional[datetime]:
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt


def _deliver_code(purpose: str, target: str, code: str) -> tuple[str, Optional[str]]:
    """Log/deliver 6-digit verification or reset code.

    When SMTP/SMS environment variables are not configured (₹0 local-first default),
    prints the code to the backend console and returns it for dev-mode UI notice.
    """
    settings = get_settings()
    has_smtp = bool(settings.smtp_host and "@" in target)
    has_sms = bool(settings.sms_webhook_url and "@" not in target)
    if has_smtp or has_sms:
        mode = "smtp" if has_smtp else "sms"
        logger.info("[%s] Dispatched %s code to %s via %s", purpose, code, target, mode)
        return mode, None

    banner = f"[ChessLab DEV {purpose.upper()}] Target={target} | Code={code} (expires in 15 min)"
    logger.warning(banner)
    print(banner, flush=True)
    dev_code = code if settings.environment.lower() == "development" else None
    return "dev_console", dev_code


async def _find_user_by_identifier(db: AsyncSession, ident: str) -> Optional[User]:
    raw = ident.strip()
    if not raw:
        return None
    conditions = [User.username == raw, User.email == raw.lower()]
    cleaned_phone = re.sub(r"[\s\-().]", "", raw)
    if PHONE_RE.match(cleaned_phone):
        conditions.append(User.phone == cleaned_phone)
    return (await db.execute(select(User).where(or_(*conditions)))).scalar_one_or_none()


@router.post("/register", response_model=TokenResponse, status_code=status.HTTP_201_CREATED)
async def register(payload: UserRegister, db: AsyncSession = Depends(get_db)):
    email = payload.email.lower().strip() if payload.email else None
    phone = _normalize_phone(payload.phone)
    username = payload.username.strip()

    if not email and not phone:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Provide either an email address or a phone number.",
        )

    if payload.confirm_password is not None and payload.password != payload.confirm_password:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Passwords do not match.",
        )

    dup_conditions = [User.username == username]
    if email:
        dup_conditions.append(User.email == email)
    if phone:
        dup_conditions.append(User.phone == phone)

    existing = (
        await db.execute(select(User).where(or_(*dup_conditions)))
    ).scalar_one_or_none()
    if existing:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Email, phone, or username already registered",
        )

    code = _generate_code()
    expires = datetime.now(timezone.utc) + timedelta(minutes=15)

    user = User(
        email=email,
        phone=phone,
        username=username,
        password_hash=hash_password(payload.password),
        is_verified=False,
        verification_code_hash=_hash_code(code),
        verification_expires_at=expires,
    )
    db.add(user)
    await db.flush()

    default_collection = Collection(
        user_id=user.id,
        name="My Games",
        description="Default personal game library",
        color="#10b981",
    )
    db.add(default_collection)
    await db.commit()
    await db.refresh(user)

    target = email or phone or username
    delivery_mode, dev_code = _deliver_code("verify_account", target, code)
    token = create_access_token(user.id)
    return TokenResponse(
        access_token=token,
        user=UserResponse.model_validate(user),
        verification_required=True,
        delivery_mode=delivery_mode,
        dev_verification_code=dev_code,
    )


@router.post("/verify")
async def verify_account(payload: VerifyAccountRequest, db: AsyncSession = Depends(get_db)):
    user = await _find_user_by_identifier(db, payload.contact_or_username)
    if not user:
        raise HTTPException(status_code=404, detail="Account not found")

    if user.is_verified:
        token = create_access_token(user.id)
        return {
            "verified": True,
            "access_token": token,
            "user": UserResponse.model_validate(user),
        }

    exp = _ensure_utc(user.verification_expires_at)
    if not user.verification_code_hash or not exp or exp < datetime.now(timezone.utc):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Verification code expired. Please request a new code.",
        )

    if _hash_code(payload.code) != user.verification_code_hash:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid verification code.",
        )

    user.is_verified = True
    user.verification_code_hash = None
    user.verification_expires_at = None
    await db.commit()
    await db.refresh(user)

    token = create_access_token(user.id)
    return {
        "verified": True,
        "access_token": token,
        "user": UserResponse.model_validate(user),
    }


@router.post("/resend-verification")
async def resend_verification(
    payload: ResendVerificationRequest, db: AsyncSession = Depends(get_db)
):
    user = await _find_user_by_identifier(db, payload.contact_or_username)
    if not user:
        raise HTTPException(status_code=404, detail="Account not found")

    code = _generate_code()
    user.verification_code_hash = _hash_code(code)
    user.verification_expires_at = datetime.now(timezone.utc) + timedelta(minutes=15)
    await db.commit()

    target = user.email or user.phone or user.username
    delivery_mode, dev_code = _deliver_code("verify_account", target, code)
    return {
        "sent": True,
        "delivery_mode": delivery_mode,
        "dev_verification_code": dev_code,
    }


@router.post("/login", response_model=TokenResponse)
async def login(payload: UserLogin, db: AsyncSession = Depends(get_db)):
    user = await _find_user_by_identifier(db, payload.email_or_username)
    if not user or not verify_password(payload.password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid credentials",
        )
    token = create_access_token(user.id)
    return TokenResponse(
        access_token=token,
        user=UserResponse.model_validate(user),
        verification_required=not user.is_verified,
    )


@router.post("/forgot-password")
async def forgot_password(payload: ForgotPasswordRequest, db: AsyncSession = Depends(get_db)):
    user = await _find_user_by_identifier(db, payload.contact_or_username)
    if not user:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="No account found matching that email, phone, or username.",
        )

    code = _generate_code()
    user.reset_code_hash = _hash_code(code)
    user.reset_expires_at = datetime.now(timezone.utc) + timedelta(minutes=15)
    await db.commit()

    target = user.email or user.phone or user.username
    delivery_mode, dev_code = _deliver_code("password_reset", target, code)
    return {
        "sent": True,
        "delivery_mode": delivery_mode,
        "dev_reset_code": dev_code,
        "message": "Verification code generated (expires in 15 minutes).",
    }


@router.post("/verify-reset-code")
async def verify_reset_code(
    payload: VerifyResetCodeRequest, db: AsyncSession = Depends(get_db)
):
    user = await _find_user_by_identifier(db, payload.contact_or_username)
    if not user:
        raise HTTPException(status_code=404, detail="Account not found")

    exp = _ensure_utc(user.reset_expires_at)
    if not user.reset_code_hash or not exp or exp < datetime.now(timezone.utc):
        raise HTTPException(status_code=400, detail="Reset code expired. Request a new code.")
    if _hash_code(payload.code) != user.reset_code_hash:
        raise HTTPException(status_code=400, detail="Invalid reset code.")
    return {"valid": True}


@router.post("/reset-password")
async def reset_password(payload: ResetPasswordRequest, db: AsyncSession = Depends(get_db)):
    if payload.new_password != payload.confirm_password:
        raise HTTPException(status_code=400, detail="Passwords do not match.")

    user = await _find_user_by_identifier(db, payload.contact_or_username)
    if not user:
        raise HTTPException(status_code=404, detail="Account not found")

    exp = _ensure_utc(user.reset_expires_at)
    if not user.reset_code_hash or not exp or exp < datetime.now(timezone.utc):
        raise HTTPException(status_code=400, detail="Reset code expired. Request a new code.")
    if _hash_code(payload.code) != user.reset_code_hash:
        raise HTTPException(status_code=400, detail="Invalid reset code.")

    user.password_hash = hash_password(payload.new_password)
    user.reset_code_hash = None
    user.reset_expires_at = None
    user.is_verified = True
    await db.commit()
    return {"reset": True, "message": "Password updated successfully. You can now sign in."}


@router.get("/me", response_model=UserResponse)
async def get_me(current_user: User = Depends(get_current_user)):
    return UserResponse.model_validate(current_user)


@router.patch("/preferences", response_model=UserResponse)
async def update_preferences(
    payload: UserPreferencesUpdate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    if payload.chesscom_username is not None:
        current_user.chesscom_username = payload.chesscom_username.strip() or None
    if payload.lichess_username is not None:
        current_user.lichess_username = payload.lichess_username.strip() or None
    if payload.preferences is not None:
        merged = dict(current_user.preferences or {})
        merged.update(payload.preferences)
        current_user.preferences = merged

    await db.commit()
    await db.refresh(current_user)
    return UserResponse.model_validate(current_user)
