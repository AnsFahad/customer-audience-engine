from typing import Any, Dict, Optional
from fastapi import APIRouter, Depends, status, HTTPException
from sqlalchemy import text
from sqlalchemy.orm import Session
from pydantic import BaseModel
from src.analytics.pinot_client import pinot_client
from src.core.cache import cache_client
from src.core.config import get_settings
from src.core.database import get_db
from src.core.logging import logger

router = APIRouter()


class HealthResponse(BaseModel):
    status: str
    app_name: str
    environment: str
    database: str
    subsystems: Optional[Dict[str, Any]] = None


@router.get(
    "/health",
    response_model=HealthResponse,
    status_code=status.HTTP_200_OK,
    summary="Service and Database Health Check",
)
def check_health(db: Session = Depends(get_db)):
    """Verifies service responsiveness, active database connectivity, and enabled subsystem statuses."""
    current_settings = get_settings()
    try:
        db.execute(text("SELECT 1"))
        db_status = "connected"
    except Exception as exc:
        logger.error(f"Health check database ping failed: {exc}")
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "status": "degraded",
                "app_name": current_settings.APP_NAME,
                "environment": current_settings.APP_ENV,
                "database": "unreachable",
                "error": str(exc),
            },
        )

    subsystems: Dict[str, Any] = {
        "database": {"status": db_status},
        "warehouse": {"mode": current_settings.WAREHOUSE_MODE},
    }

    if current_settings.REDIS_ENABLED:
        subsystems["redis"] = {
            "status": "connected" if cache_client.ping() else "unreachable"
        }

    if current_settings.PINOT_ENABLED:
        try:
            lag_ms = pinot_client.get_ingestion_lag_ms()
            subsystems["pinot"] = {
                "status": "connected",
                "ingestion_lag_ms": lag_ms,
            }
        except Exception as exc:
            logger.warning(f"Health check Pinot probe failed: {exc}")
            subsystems["pinot"] = {
                "status": "unreachable",
                "ingestion_lag_ms": None,
            }

    return HealthResponse(
        status="healthy",
        app_name=current_settings.APP_NAME,
        environment=current_settings.APP_ENV,
        database=db_status,
        subsystems=subsystems,
    )
