import base64
import hashlib
import hmac
import json
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, Optional, Tuple

from fastapi import Depends, HTTPException, Request, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from src.core.config import get_settings
from src.core.database import get_db
from src.models.saas import ApiKey, Workspace


def hash_password(password: str) -> str:
    """Hashes a plaintext password with a random 16-byte salt using PBKDF2-SHA256."""
    salt = secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), 100_000).hex()
    return f"pbkdf2_sha256${salt}${digest}"


def verify_password(password: str, stored_hash: str) -> bool:
    """Verifies a plaintext password against a PBKDF2-SHA256 stored hash."""
    try:
        algo, salt, digest = stored_hash.split("$", 2)
        if algo != "pbkdf2_sha256":
            return False
        candidate = hashlib.pbkdf2_hmac(
            "sha256", password.encode("utf-8"), salt.encode("utf-8"), 100_000
        ).hex()
        return hmac.compare_digest(candidate, digest)
    except Exception:
        return False


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(raw: str) -> bytes:
    pad = "=" * (-len(raw) % 4)
    return base64.urlsafe_b64decode((raw + pad).encode("ascii"))


def create_access_token(workspace_id: int, email: str) -> str:
    """Creates a signed HS256 JWT token without third-party dependencies."""
    settings = get_settings()
    now = datetime.now(timezone.utc)
    exp = now + timedelta(hours=settings.ACCESS_TOKEN_EXPIRE_HOURS)
    header = _b64url_encode(json.dumps({"alg": "HS256", "typ": "JWT"}, separators=(",", ":")).encode("utf-8"))
    payload = _b64url_encode(
        json.dumps(
            {
                "sub": str(workspace_id),
                "email": email,
                "iat": int(now.timestamp()),
                "exp": int(exp.timestamp()),
            },
            separators=(",", ":"),
        ).encode("utf-8")
    )
    signing_input = f"{header}.{payload}".encode("ascii")
    sig = hmac.new(settings.SECRET_KEY.encode("utf-8"), signing_input, hashlib.sha256).digest()
    return f"{header}.{payload}.{_b64url_encode(sig)}"


def decode_access_token(token: str) -> Dict[str, Any]:
    """Verifies HS256 JWT signature and expiration."""
    settings = get_settings()
    try:
        header_b64, payload_b64, sig_b64 = token.split(".", 2)
        signing_input = f"{header_b64}.{payload_b64}".encode("ascii")
        expected_sig = hmac.new(
            settings.SECRET_KEY.encode("utf-8"), signing_input, hashlib.sha256
        ).digest()
        if not hmac.compare_digest(expected_sig, _b64url_decode(sig_b64)):
            raise ValueError("Invalid token signature")
        payload = json.loads(_b64url_decode(payload_b64).decode("utf-8"))
        if int(payload.get("exp", 0)) < int(datetime.now(timezone.utc).timestamp()):
            raise ValueError("Token expired")
        return payload
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=f"Invalid or expired session token: {exc}",
        )


def hash_api_key(raw_key: str) -> str:
    return hashlib.sha256(raw_key.strip().encode("utf-8")).hexdigest()


def generate_api_key(kind: str = "publishable") -> Tuple[str, str, str]:
    """Generates (raw_key, prefix, sha256_hash) with pk_live_ / sk_live_ prefix."""
    prefix_tag = "pk_live" if kind == "publishable" else "sk_live"
    token = secrets.token_hex(20)
    raw = f"{prefix_tag}_{token}"
    return raw, raw[:14], hash_api_key(raw)


def get_or_create_default_sandbox_workspace(db: Session) -> Workspace:
    """Ensures a default Sandbox workspace + demo API keys exist for self-serve testing."""
    ws = db.execute(select(Workspace).where(Workspace.slug == "sandbox-default")).scalar_one_or_none()
    if ws is not None:
        return ws

    ws = Workspace(
        name="PulseStack Sandbox",
        slug="sandbox-default",
        owner_email="sandbox@pulsestack.local",
        password_hash=hash_password("sandbox-demo-pass"),
        plan="sandbox",
        monthly_event_quota=10_000_000,
    )
    db.add(ws)
    db.flush()

    for kind, label, deterministic in [
        ("publishable", "Website JS SDK (Sandbox)", "pk_live_pulsestack_sandbox_public"),
        ("secret", "Server Webhook Key (Sandbox)", "sk_live_pulsestack_sandbox_secret"),
    ]:
        db.add(
            ApiKey(
                workspace_id=ws.id,
                label=label,
                kind=kind,
                key_prefix=deterministic[:14],
                key_hash=hash_api_key(deterministic),
                is_active=True,
            )
        )
    db.commit()
    db.refresh(ws)
    return ws


def authenticate_api_key(db: Session, raw_key: Optional[str]) -> Optional[Workspace]:
    """Validates an active X-API-Key / write_key and updates last_used_at."""
    if not raw_key or not raw_key.strip():
        return None
    digest = hash_api_key(raw_key)
    key_row = db.execute(
        select(ApiKey).where(ApiKey.key_hash == digest, ApiKey.is_active.is_(True))
    ).scalar_one_or_none()
    if key_row is None:
        return None
    key_row.last_used_at = datetime.now(timezone.utc)
    db.commit()
    return db.execute(select(Workspace).where(Workspace.id == key_row.workspace_id)).scalar_one_or_none()


def get_current_workspace(
    request: Request,
    db: Session = Depends(get_db),
) -> Workspace:
    """Resolves active Workspace from Bearer JWT, X-API-Key, or default sandbox when REQUIRE_AUTH=False."""
    auth_header = request.headers.get("Authorization", "")
    api_key_header = request.headers.get("X-API-Key")

    if auth_header.lower().startswith("bearer "):
        token = auth_header.split(" ", 1)[1].strip()
        payload = decode_access_token(token)
        ws_id = int(payload["sub"])
        ws = db.execute(select(Workspace).where(Workspace.id == ws_id)).scalar_one_or_none()
        if not ws:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Workspace not found.")
        return ws

    if api_key_header:
        ws = authenticate_api_key(db, api_key_header)
        if not ws:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or revoked API key.")
        return ws

    if get_settings().REQUIRE_AUTH:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required. Sign in or supply Bearer token / X-API-Key.",
        )

    return get_or_create_default_sandbox_workspace(db)
