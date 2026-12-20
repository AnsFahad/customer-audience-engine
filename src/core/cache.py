import hashlib
import json
from datetime import datetime, timezone
from decimal import Decimal
from typing import Any, Dict, Optional

import redis
from redis.exceptions import RedisError

from src.core.config import get_settings
from src.core.logging import logger
from src.schemas.event import EventCreate
from src.schemas.segment import SegmentPreviewRequest

EVENT_IDEM_TTL_SECONDS = 86400


class RedisCacheClient:
    """Resilient Redis cache wrapper degrading cleanly to no-op when disabled or unreachable."""

    def __init__(self) -> None:
        self._client: Optional[redis.Redis] = None
        self._client_url: Optional[str] = None
        self._tracked_keys: set[str] = set()

    @property
    def is_enabled(self) -> bool:
        return bool(get_settings().REDIS_ENABLED)

    def _get_client(self) -> Optional[redis.Redis]:
        settings = get_settings()
        if not settings.REDIS_ENABLED:
            return None
        if self._client is None or self._client_url != settings.REDIS_URL:
            self._client = redis.Redis.from_url(
                settings.REDIS_URL,
                decode_responses=True,
                socket_connect_timeout=1.5,
                socket_timeout=1.5,
            )
            self._client_url = settings.REDIS_URL
        return self._client

    def reset_client(self) -> None:
        """Clears cached connection pool (useful when URL settings change in tests)."""
        self._client = None
        self._client_url = None
        self._tracked_keys.clear()

    def get_json(self, key: str) -> Optional[Dict[str, Any]]:
        client = self._get_client()
        if client is None:
            return None
        try:
            raw = client.get(key)
            if raw is None:
                return None
            return json.loads(raw)
        except (RedisError, json.JSONDecodeError, OSError, Exception) as exc:
            logger.warning(f"Redis GET failed for key '{key}'; degrading cleanly: {exc}")
            return None

    def set_json(self, key: str, value: Dict[str, Any], ttl_seconds: int) -> bool:
        client = self._get_client()
        if client is None:
            return False
        try:
            payload = json.dumps(value, sort_keys=True, default=str)
            client.setex(key, ttl_seconds, payload)
            if key.startswith("segment:preview:"):
                if len(self._tracked_keys) > 512:
                    self._tracked_keys.clear()
                self._tracked_keys.add(key)
            return True
        except (RedisError, TypeError, ValueError, OSError, Exception) as exc:
            logger.warning(f"Redis SETEX failed for key '{key}'; degrading cleanly: {exc}")
            return False

    def delete(self, key: str) -> bool:
        client = self._get_client()
        if client is None:
            return False
        try:
            client.delete(key)
            self._tracked_keys.discard(key)
            return True
        except (RedisError, OSError, Exception) as exc:
            logger.warning(f"Redis DELETE failed for key '{key}'; degrading cleanly: {exc}")
            return False

    def delete_prefix(self, prefix: str) -> int:
        """Invalidates cached keys matching prefix via SCAN + DELETE (degrades cleanly offline)."""
        client = self._get_client()
        if client is None:
            return 0
        deleted = 0
        try:
            keys_to_delete = [k for k in self._tracked_keys if k.startswith(prefix)]
            scan_iter = getattr(client, "scan_iter", None)
            if callable(scan_iter):
                batch: list[str] = []
                for found in scan_iter(match=f"{prefix}*"):
                    batch.append(str(found))
                    if len(batch) >= 200:
                        client.delete(*batch)
                        deleted += len(batch)
                        batch.clear()
                if batch:
                    client.delete(*batch)
                    deleted += len(batch)
            elif keys_to_delete:
                for k in keys_to_delete:
                    client.delete(k)
                    deleted += 1
            for k in keys_to_delete:
                self._tracked_keys.discard(k)
            return deleted
        except (RedisError, OSError, Exception) as exc:
            logger.warning(f"Redis prefix invalidation failed for '{prefix}*'; degrading cleanly: {exc}")
            return 0

    def ping(self) -> bool:
        """Checks live Redis connectivity without raising on connection errors."""
        client = self._get_client()
        if client is None:
            return False
        try:
            return bool(client.ping())
        except (RedisError, OSError, Exception) as exc:
            logger.warning(f"Redis PING failed; degrading cleanly: {exc}")
            return False


cache_client = RedisCacheClient()


def build_segment_preview_key(dto: SegmentPreviewRequest) -> str:
    """Computes deterministic cache key from canonical sorted segment preview rules."""
    canonical_json = json.dumps(
        dto.model_dump(mode="json"),
        sort_keys=True,
        separators=(",", ":"),
    )
    digest = hashlib.sha256(canonical_json.encode("utf-8")).hexdigest()
    return f"segment:preview:{digest}"


def invalidate_segment_cache() -> int:
    """Invalidates cached segment preview entries after customer/event state mutations."""
    return cache_client.delete_prefix("segment:preview:")


def build_event_idem_key(event_key: str) -> str:
    """Builds Redis fast-path idempotency key for a given client event_key."""
    return f"event:idem:{event_key.strip()}"


def compute_event_payload_hash(dto: EventCreate) -> str:
    """Computes canonical SHA-256 digest of EventCreate fields for idempotency equivalence."""
    ts = dto.event_timestamp
    ts_utc: datetime = ts.replace(tzinfo=timezone.utc) if ts.tzinfo is None else ts.astimezone(timezone.utc)
    canonical = {
        "customer_id": dto.customer_id,
        "event_type": dto.event_type,
        "event_timestamp": ts_utc.isoformat(),
        "monetary_value": str(Decimal(str(dto.monetary_value)).quantize(Decimal("0.01"))),
        "event_payload": dto.event_payload or {},
    }
    encoded = json.dumps(canonical, sort_keys=True, separators=(",", ":"), default=str)
    return hashlib.sha256(encoded.encode("utf-8")).hexdigest()
