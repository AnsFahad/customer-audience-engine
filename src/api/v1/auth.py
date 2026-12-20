import re
from datetime import datetime
from typing import List, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from src.core.auth import (
    create_access_token,
    generate_api_key,
    get_current_workspace,
    hash_password,
    verify_password,
)
from src.core.config import get_settings
from src.core.database import get_db
from src.models.campaign import Campaign
from src.models.customer import Customer
from src.models.event import Event
from src.models.saas import ApiKey, Workspace

router = APIRouter()

PLAN_QUOTAS = {
    "sandbox": 1_000_000,
    "growth": 100_000_000,
    "enterprise": 1_000_000_000,
}


class RegisterWorkspaceRequest(BaseModel):
    workspace_name: str = Field(..., min_length=2, max_length=120)
    email: EmailStr
    password: str = Field(..., min_length=8, max_length=128)
    plan: Literal["sandbox", "growth", "enterprise"] = "sandbox"


class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(..., min_length=1, max_length=128)


class ApiKeyCreateRequest(BaseModel):
    label: str = Field(..., min_length=1, max_length=100)
    kind: Literal["publishable", "secret"] = "publishable"


class ApiKeyResponse(BaseModel):
    id: int
    label: str
    kind: str
    key_prefix: str
    is_active: bool
    last_used_at: Optional[datetime] = None
    created_at: datetime
    plaintext_key: Optional[str] = None


class WorkspaceResponse(BaseModel):
    id: int
    name: str
    slug: str
    owner_email: str
    plan: str
    monthly_event_quota: int
    events_recorded: int
    customers_total: int
    campaigns_total: int
    stripe_checkout_url: Optional[str] = None


class AuthSessionResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    workspace: WorkspaceResponse
    initial_keys: List[ApiKeyResponse] = Field(default_factory=list)


class PlanUpdateRequest(BaseModel):
    plan: Literal["sandbox", "growth", "enterprise"]


def _workspace_summary(db: Session, ws: Workspace) -> WorkspaceResponse:
    events_cnt = db.execute(select(func.count(Event.id))).scalar() or 0
    cust_cnt = db.execute(select(func.count(Customer.id))).scalar() or 0
    camp_cnt = db.execute(select(func.count(Campaign.id))).scalar() or 0
    return WorkspaceResponse(
        id=ws.id,
        name=ws.name,
        slug=ws.slug,
        owner_email=ws.owner_email,
        plan=ws.plan,
        monthly_event_quota=ws.monthly_event_quota,
        events_recorded=int(events_cnt),
        customers_total=int(cust_cnt),
        campaigns_total=int(camp_cnt),
        stripe_checkout_url=get_settings().STRIPE_CHECKOUT_URL,
    )


@router.post(
    "/auth/register",
    response_model=AuthSessionResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Register Client Workspace & Generate Initial API Keys",
)
def register_workspace(dto: RegisterWorkspaceRequest, db: Session = Depends(get_db)):
    """Creates a commercial client workspace, issues JWT session, and creates publishable/secret keys."""
    email_norm = dto.email.lower().strip()
    existing = db.execute(
        select(Workspace).where(Workspace.owner_email == email_norm)
    ).scalar_one_or_none()
    if existing:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Workspace for '{email_norm}' already exists.",
        )

    base_slug = re.sub(r"[^a-z0-9]+", "-", dto.workspace_name.lower()).strip("-") or "workspace"
    slug = base_slug
    suffix = 1
    while db.execute(select(Workspace).where(Workspace.slug == slug)).scalar_one_or_none():
        suffix += 1
        slug = f"{base_slug}-{suffix}"

    ws = Workspace(
        name=dto.workspace_name.strip(),
        slug=slug,
        owner_email=email_norm,
        password_hash=hash_password(dto.password),
        plan=dto.plan,
        monthly_event_quota=PLAN_QUOTAS[dto.plan],
    )
    db.add(ws)
    db.flush()

    created_keys: List[ApiKeyResponse] = []
    for kind, label in [
        ("publishable", "Browser JS SDK Key"),
        ("secret", "Server Webhook Key"),
    ]:
        raw, prefix, digest = generate_api_key(kind)
        row = ApiKey(
            workspace_id=ws.id,
            label=label,
            kind=kind,
            key_prefix=prefix,
            key_hash=digest,
            is_active=True,
        )
        db.add(row)
        db.flush()
        created_keys.append(
            ApiKeyResponse(
                id=row.id,
                label=row.label,
                kind=row.kind,
                key_prefix=row.key_prefix,
                is_active=row.is_active,
                last_used_at=row.last_used_at,
                created_at=row.created_at,
                plaintext_key=raw,
            )
        )

    db.commit()
    db.refresh(ws)
    token = create_access_token(ws.id, ws.owner_email)
    return AuthSessionResponse(
        access_token=token,
        workspace=_workspace_summary(db, ws),
        initial_keys=created_keys,
    )


@router.post(
    "/auth/login",
    response_model=AuthSessionResponse,
    status_code=status.HTTP_200_OK,
    summary="Sign In to Client Workspace",
)
def login_workspace(dto: LoginRequest, db: Session = Depends(get_db)):
    email_norm = dto.email.lower().strip()
    ws = db.execute(select(Workspace).where(Workspace.owner_email == email_norm)).scalar_one_or_none()
    if not ws or not verify_password(dto.password, ws.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password.",
        )
    token = create_access_token(ws.id, ws.owner_email)
    return AuthSessionResponse(
        access_token=token,
        workspace=_workspace_summary(db, ws),
    )


@router.get(
    "/auth/me",
    response_model=WorkspaceResponse,
    status_code=status.HTTP_200_OK,
    summary="Get Active Workspace & Usage Metering",
)
def get_active_workspace(
    ws: Workspace = Depends(get_current_workspace),
    db: Session = Depends(get_db),
):
    return _workspace_summary(db, ws)


@router.post(
    "/auth/plan",
    response_model=WorkspaceResponse,
    status_code=status.HTTP_200_OK,
    summary="Update Workspace Subscription Tier",
)
def update_workspace_plan(
    dto: PlanUpdateRequest,
    ws: Workspace = Depends(get_current_workspace),
    db: Session = Depends(get_db),
):
    ws.plan = dto.plan
    ws.monthly_event_quota = PLAN_QUOTAS[dto.plan]
    db.commit()
    db.refresh(ws)
    return _workspace_summary(db, ws)


@router.get(
    "/auth/api-keys",
    response_model=List[ApiKeyResponse],
    status_code=status.HTTP_200_OK,
    summary="List Workspace API Keys",
)
def list_api_keys(
    ws: Workspace = Depends(get_current_workspace),
    db: Session = Depends(get_db),
):
    rows = db.execute(
        select(ApiKey).where(ApiKey.workspace_id == ws.id).order_by(ApiKey.id.desc())
    ).scalars().all()
    return [
        ApiKeyResponse(
            id=r.id,
            label=r.label,
            kind=r.kind,
            key_prefix=r.key_prefix,
            is_active=r.is_active,
            last_used_at=r.last_used_at,
            created_at=r.created_at,
        )
        for r in rows
    ]


@router.post(
    "/auth/api-keys",
    response_model=ApiKeyResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create New Scoped API Key",
)
def create_api_key(
    dto: ApiKeyCreateRequest,
    ws: Workspace = Depends(get_current_workspace),
    db: Session = Depends(get_db),
):
    raw, prefix, digest = generate_api_key(dto.kind)
    row = ApiKey(
        workspace_id=ws.id,
        label=dto.label.strip(),
        kind=dto.kind,
        key_prefix=prefix,
        key_hash=digest,
        is_active=True,
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return ApiKeyResponse(
        id=row.id,
        label=row.label,
        kind=row.kind,
        key_prefix=row.key_prefix,
        is_active=row.is_active,
        last_used_at=row.last_used_at,
        created_at=row.created_at,
        plaintext_key=raw,
    )


@router.delete(
    "/auth/api-keys/{key_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Revoke API Key",
)
def revoke_api_key(
    key_id: int,
    ws: Workspace = Depends(get_current_workspace),
    db: Session = Depends(get_db),
):
    row = db.execute(
        select(ApiKey).where(ApiKey.id == key_id, ApiKey.workspace_id == ws.id)
    ).scalar_one_or_none()
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="API key not found.")
    row.is_active = False
    db.commit()
