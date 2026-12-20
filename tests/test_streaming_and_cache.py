from datetime import datetime, timezone, timedelta
from unittest.mock import MagicMock, patch
from fastapi import status
from fastapi.testclient import TestClient
from redis.exceptions import ConnectionError as RedisConnectionError
from sqlalchemy import select, func
from sqlalchemy.orm import Session

from src.core.cache import cache_client
from src.core.config import get_settings
from src.models.event import Event
from src.models.outbox import OutboxEvent
from src.streaming.consumer import process_raw_messages
from src.streaming.outbox_relay import relay_once


class _FakeRedis:
    """In-memory Redis stub implementing get, setex, and delete."""

    def __init__(self):
        self.store = {}

    def get(self, key: str):
        return self.store.get(key)

    def setex(self, key: str, _ttl: int, value: str):
        self.store[key] = value
        return True

    def delete(self, key: str):
        self.store.pop(key, None)
        return 1


def _seed_customer_and_view(client: TestClient, email: str = "cache.user@example.com"):
    now = datetime.now(timezone.utc)
    c_res = client.post(
        "/api/v1/customers",
        json={
            "email": email,
            "first_name": "Cache",
            "last_name": "Tester",
            "country": "IN",
            "city": "Bengaluru",
            "consent_email": True,
        },
    )
    assert c_res.status_code == status.HTTP_201_CREATED
    cid = c_res.json()["id"]

    e_res = client.post(
        "/api/v1/events",
        json={
            "event_key": f"evt_cache_view_{cid}",
            "customer_id": cid,
            "event_type": "VIEW_PRODUCT",
            "event_timestamp": (now - timedelta(days=1)).isoformat(),
            "event_payload": {"category": "Electronics"},
        },
    )
    assert e_res.status_code == status.HTTP_201_CREATED
    return cid


def test_segment_preview_cache_miss_hit_and_bypass(client: TestClient, monkeypatch):
    """Verifies X-Cache: MISS -> HIT and bypass_cache=true behavior on /segments/preview."""
    _seed_customer_and_view(client)
    fake_redis = _FakeRedis()
    settings = get_settings()
    monkeypatch.setattr(settings, "REDIS_ENABLED", True)
    cache_client.reset_client()

    payload = {
        "city": "Bengaluru",
        "product_category": "Electronics",
        "activity_days": 30,
        "require_marketing_consent": True,
    }

    with patch.object(cache_client, "_get_client", return_value=fake_redis):
        # 1. Bypass cache -> BYPASS (does not read or populate cache)
        res_bypass = client.post("/api/v1/segments/preview?bypass_cache=true", json=payload)
        assert res_bypass.status_code == status.HTTP_200_OK
        assert res_bypass.headers["X-Cache"] == "BYPASS"
        assert "X-Query-Time-Ms" in res_bypass.headers
        assert res_bypass.json()["matching_count"] == 1

        # 2. First standard call -> MISS (populates Redis)
        res_miss = client.post("/api/v1/segments/preview", json=payload)
        assert res_miss.status_code == status.HTTP_200_OK
        assert res_miss.headers["X-Cache"] == "MISS"
        assert len(fake_redis.store) == 1

        # 3. Second standard call -> HIT (served from Redis even if DB is not queried)
        with patch(
            "src.repositories.segment_repository.SegmentRepository.preview_segment",
            side_effect=AssertionError("DB should not be queried on cache HIT"),
        ):
            res_hit = client.post("/api/v1/segments/preview", json=payload)
            assert res_hit.status_code == status.HTTP_200_OK
            assert res_hit.headers["X-Cache"] == "HIT"
            assert res_hit.json()["matching_count"] == 1


def test_redis_connection_error_degrades_gracefully(client: TestClient, monkeypatch):
    """Verifies that Redis ConnectionError never crashes /segments/preview or /events."""
    settings = get_settings()
    monkeypatch.setattr(settings, "REDIS_ENABLED", True)
    cache_client.reset_client()

    broken_redis = MagicMock()
    broken_redis.get.side_effect = RedisConnectionError("Redis connection refused")
    broken_redis.setex.side_effect = RedisConnectionError("Redis connection refused")

    with patch.object(cache_client, "_get_client", return_value=broken_redis):
        cid = _seed_customer_and_view(client, email="redis.down@example.com")
        assert cid > 0

        res = client.post(
            "/api/v1/segments/preview",
            json={
                "city": "Bengaluru",
                "product_category": "Electronics",
                "activity_days": 30,
                "require_marketing_consent": True,
            },
        )
        assert res.status_code == status.HTTP_200_OK
        assert res.headers["X-Cache"] == "MISS"
        assert res.json()["matching_count"] == 1


def test_transactional_outbox_emissions_for_events_and_customers(
    client: TestClient,
    db_session: Session,
):
    """Verifies POST /events and PATCH /customers/{id} atomically insert expected outbox_events rows."""
    now = datetime.now(timezone.utc)
    c_res = client.post(
        "/api/v1/customers",
        json={
            "email": "outbox.user@example.com",
            "first_name": "Outbox",
            "last_name": "User",
            "country": "IN",
            "city": "Bengaluru",
            "consent_email": True,
        },
    )
    assert c_res.status_code == status.HTTP_201_CREATED
    cid = c_res.json()["id"]

    # Sync event ingestion emits Pinot-ready outbox envelope
    e_res = client.post(
        "/api/v1/events",
        json={
            "event_key": f"evt_outbox_{cid}",
            "customer_id": cid,
            "event_type": "PURCHASE",
            "event_timestamp": now.isoformat(),
            "monetary_value": "149.50",
            "event_payload": {"category": "Electronics", "sku": "TV-4K"},
        },
    )
    assert e_res.status_code == status.HTTP_201_CREATED

    evt_outbox = db_session.execute(
        select(OutboxEvent).where(OutboxEvent.topic == "cdp.events.raw")
    ).scalar_one_or_none()
    assert evt_outbox is not None
    assert evt_outbox.partition_key == str(cid)
    assert evt_outbox.published_at is None
    assert evt_outbox.payload["event_key"] == f"evt_outbox_{cid}"
    assert evt_outbox.payload["customer_id"] == cid
    assert evt_outbox.payload["event_type"] == "PURCHASE"
    assert isinstance(evt_outbox.payload["event_timestamp_ms"], int)
    assert evt_outbox.payload["category"] == "electronics"
    assert evt_outbox.payload["monetary_value"] == 149.5
    assert evt_outbox.payload["city"] == "bengaluru"
    assert '"sku":"TV-4K"' in evt_outbox.payload["event_payload_json"]

    # Customer PATCH emits cdp.customers.updates snapshot row
    p_res = client.patch(
        f"/api/v1/customers/{cid}",
        json={"city": "Mumbai", "consent_email": False},
    )
    assert p_res.status_code == status.HTTP_200_OK

    cust_outbox_rows = list(
        db_session.execute(
            select(OutboxEvent)
            .where(OutboxEvent.topic == "cdp.customers.updates")
            .order_by(OutboxEvent.id)
        ).scalars().all()
    )
    assert len(cust_outbox_rows) == 2  # create + patch
    latest = cust_outbox_rows[-1]
    assert latest.partition_key == str(cid)
    assert latest.payload["customer_id"] == cid
    assert latest.payload["city"] == "mumbai"
    assert latest.payload["consent_email"] is False
    assert isinstance(latest.payload["updated_at_ms"], int)

    # Relay publishes pending outbox rows and stamps published_at
    fake_producer = MagicMock()
    relayed = relay_once(db_session, producer=fake_producer, batch_size=10)
    assert relayed == 3
    assert fake_producer.produce_json.call_count == 3
    remaining_unpublished = db_session.execute(
        select(func.count(OutboxEvent.id)).where(OutboxEvent.published_at.is_(None))
    ).scalar()
    assert remaining_unpublished == 0


def test_async_events_endpoint_returns_503_when_disabled_and_202_when_enabled(
    client: TestClient,
    monkeypatch,
):
    """Verifies POST /api/v1/events/async gating on KAFKA_ENABLED and Redis fast-path dedup."""
    settings = get_settings()
    payload = {
        "event_key": "evt_async_001",
        "customer_id": 1,
        "event_type": "VIEW_PRODUCT",
        "event_timestamp": datetime.now(timezone.utc).isoformat(),
        "monetary_value": "0.00",
        "event_payload": {"category": "Gaming"},
    }

    # 1. Disabled -> 503 Service Unavailable
    monkeypatch.setattr(settings, "KAFKA_ENABLED", False)
    res_disabled = client.post("/api/v1/events/async", json=payload)
    assert res_disabled.status_code == status.HTTP_503_SERVICE_UNAVAILABLE
    assert "KAFKA_ENABLED=False" in res_disabled.json()["detail"]

    # 2. Enabled -> 202 Accepted, publishes strictly to cdp.events.raw keyed by customer_id
    monkeypatch.setattr(settings, "KAFKA_ENABLED", True)
    monkeypatch.setattr(settings, "REDIS_ENABLED", True)
    fake_redis = _FakeRedis()
    fake_producer = MagicMock()

    with patch.object(cache_client, "_get_client", return_value=fake_redis), patch(
        "src.api.v1.events.kafka_producer", fake_producer
    ):
        res_enabled = client.post("/api/v1/events/async", json=payload)
        assert res_enabled.status_code == status.HTTP_202_ACCEPTED
        body = res_enabled.json()
        assert body == {
            "status": "queued",
            "event_key": "evt_async_001",
            "topic": "cdp.events.raw",
        }
        fake_producer.produce_json.assert_called_once()
        call_kwargs = fake_producer.produce_json.call_args.kwargs
        assert call_kwargs["topic"] == "cdp.events.raw"
        assert call_kwargs["key"] == "1"

        # 3. Duplicate identical async event hits Redis fast path without republishing
        res_dup = client.post("/api/v1/events/async", json=payload)
        assert res_dup.status_code == status.HTTP_202_ACCEPTED
        assert fake_producer.produce_json.call_count == 1

        # 4. Same key with conflicting monetary_value -> 409 Conflict
        conflict_payload = {**payload, "monetary_value": "99.99"}
        res_conflict = client.post("/api/v1/events/async", json=conflict_payload)
        assert res_conflict.status_code == status.HTTP_409_CONFLICT


def test_consumer_sinks_valid_events_without_outbox_and_routes_poison_to_dlq(
    client: TestClient,
    db_session: Session,
):
    """
    Verifies consumer:
    - Sinks valid events via emit_outbox=False (zero new outbox_events created)
    - Handles duplicate event_key gracefully without DLQ
    - Routes malformed JSON and invalid schemas to cdp.events.dlq
    """
    c_res = client.post(
        "/api/v1/customers",
        json={
            "email": "consumer.user@example.com",
            "first_name": "Stream",
            "last_name": "Consumer",
            "country": "IN",
            "city": "Delhi",
            "consent_email": True,
        },
    )
    cid = c_res.json()["id"]

    # Record baseline outbox count (only the customer creation snapshot exists)
    baseline_outbox = db_session.execute(select(func.count(OutboxEvent.id))).scalar()
    assert baseline_outbox == 1

    now_iso = datetime.now(timezone.utc).isoformat()
    valid_json = (
        f'{{"event_key": "evt_stream_001", "customer_id": {cid}, '
        f'"event_type": "PURCHASE", "event_timestamp": "{now_iso}", '
        f'"monetary_value": "55.00", "event_payload": {{"category": "Books"}}}}'
    ).encode("utf-8")

    malformed_json = b"{not-valid-json"
    bad_schema_json = (
        f'{{"event_key": "evt_stream_bad", "customer_id": {cid}, '
        f'"event_type": "NOT_A_REAL_TYPE", "event_timestamp": "{now_iso}"}}'
    ).encode("utf-8")

    fake_dlq_producer = MagicMock()
    from tests.conftest import TestingSessionLocal

    processed, dlq_count = process_raw_messages(
        raw_messages=[
            (str(cid), valid_json),
            (str(cid), valid_json),  # duplicate retry in same batch
            ("bad-key", malformed_json),
            (str(cid), bad_schema_json),
        ],
        session_factory=TestingSessionLocal,
        dlq_producer=fake_dlq_producer,
        dlq_topic="cdp.events.dlq",
    )

    assert processed == 2
    assert dlq_count == 2
    assert fake_dlq_producer.produce_json.call_count == 2
    dlq_topics = [c.kwargs["topic"] for c in fake_dlq_producer.produce_json.call_args_list]
    assert dlq_topics == ["cdp.events.dlq", "cdp.events.dlq"]
    dlq_reasons = [c.kwargs["value"]["reason"] for c in fake_dlq_producer.produce_json.call_args_list]
    assert dlq_reasons == ["invalid_json", "validation_error"]

    # Confirm exactly 1 event persisted in PostgreSQL/SQLite and ZERO new outbox_events created
    evt_count = db_session.execute(
        select(func.count(Event.id)).where(Event.event_key == "evt_stream_001")
    ).scalar()
    assert evt_count == 1
    after_outbox = db_session.execute(select(func.count(OutboxEvent.id))).scalar()
    assert after_outbox == baseline_outbox


def test_segment_cache_invalidated_on_consent_revocation_and_purchase(client: TestClient, monkeypatch):
    """Verifies consent revocation and new event ingestion immediately invalidate cached segment previews."""
    cid = _seed_customer_and_view(client, email="invalidate.user@example.com")
    fake_redis = _FakeRedis()
    settings = get_settings()
    monkeypatch.setattr(settings, "REDIS_ENABLED", True)
    cache_client.reset_client()

    payload = {
        "city": "Bengaluru",
        "product_category": "Electronics",
        "activity_days": 30,
        "exclude_purchase_days": 14,
        "require_marketing_consent": True,
    }

    with patch.object(cache_client, "_get_client", return_value=fake_redis):
        first = client.post("/api/v1/segments/preview", json=payload)
        assert first.headers["X-Cache"] == "MISS"
        assert first.json()["matching_count"] == 1

        hit = client.post("/api/v1/segments/preview", json=payload)
        assert hit.headers["X-Cache"] == "HIT"

        # Revoking marketing consent must invalidate cached segment immediately
        patch_res = client.patch(f"/api/v1/customers/{cid}", json={"consent_email": False})
        assert patch_res.status_code == status.HTTP_200_OK

        after_revoke = client.post("/api/v1/segments/preview", json=payload)
        assert after_revoke.headers["X-Cache"] == "MISS"
        assert after_revoke.json()["matching_count"] == 0

        # Opt back in, warm cache, then ingest a PURCHASE -> also invalidates immediately
        client.patch(f"/api/v1/customers/{cid}", json={"consent_email": True})
        warm = client.post("/api/v1/segments/preview", json=payload)
        assert warm.headers["X-Cache"] == "MISS"
        assert warm.json()["matching_count"] == 1

        buy_res = client.post(
            "/api/v1/events",
            json={
                "event_key": f"evt_cache_inv_buy_{cid}",
                "customer_id": cid,
                "event_type": "PURCHASE",
                "event_timestamp": datetime.now(timezone.utc).isoformat(),
                "monetary_value": "199.00",
                "event_payload": {"category": "Electronics"},
            },
        )
        assert buy_res.status_code == status.HTTP_201_CREATED

        after_purchase = client.post("/api/v1/segments/preview", json=payload)
        assert after_purchase.headers["X-Cache"] == "MISS"
        assert after_purchase.json()["matching_count"] == 0
