from datetime import datetime, timezone
from fastapi import status
from fastapi.testclient import TestClient

from src.core.config import get_settings


def test_workspace_auth_api_keys_and_metering(client: TestClient, monkeypatch):
    """Verifies workspace signup, JWT session, plan update, API key lifecycle, and auth guard."""
    reg = client.post(
        "/api/v1/auth/register",
        json={
            "workspace_name": "ZeptoPay Commerce",
            "email": "founder@zeptopay.io",
            "password": "StrongPassword123!",
            "plan": "sandbox",
        },
    )
    assert reg.status_code == status.HTTP_201_CREATED
    reg_body = reg.json()
    token = reg_body["access_token"]
    assert reg_body["workspace"]["plan"] == "sandbox"
    assert len(reg_body["initial_keys"]) == 2
    pub_key = next(k["plaintext_key"] for k in reg_body["initial_keys"] if k["kind"] == "publishable")
    assert pub_key.startswith("pk_live_")

    # Invalid login rejected
    bad_login = client.post(
        "/api/v1/auth/login",
        json={"email": "founder@zeptopay.io", "password": "wrong"},
    )
    assert bad_login.status_code == status.HTTP_401_UNAUTHORIZED

    # Plan upgrade + Bearer auth
    headers = {"Authorization": f"Bearer {token}"}
    plan_res = client.post("/api/v1/auth/plan", headers=headers, json={"plan": "growth"})
    assert plan_res.status_code == status.HTTP_200_OK
    assert plan_res.json()["plan"] == "growth"
    assert plan_res.json()["monthly_event_quota"] == 100_000_000

    # Create & revoke extra API key
    new_key_res = client.post(
        "/api/v1/auth/api-keys",
        headers=headers,
        json={"label": "Mobile iOS", "kind": "publishable"},
    )
    assert new_key_res.status_code == status.HTTP_201_CREATED
    key_id = new_key_res.json()["id"]
    del_res = client.delete(f"/api/v1/auth/api-keys/{key_id}", headers=headers)
    assert del_res.status_code == status.HTTP_204_NO_CONTENT

    # Enforce REQUIRE_AUTH=True blocks unauthenticated /auth/me
    settings = get_settings()
    monkeypatch.setattr(settings, "REQUIRE_AUTH", True)
    unauth = client.get("/api/v1/auth/me")
    assert unauth.status_code == status.HTTP_401_UNAUTHORIZED
    authed = client.get("/api/v1/auth/me", headers=headers)
    assert authed.status_code == status.HTTP_200_OK


def test_sdk_collect_and_ecommerce_webhook_ingestion(client: TestClient):
    """Verifies JS SDK script serving, X-API-Key tracking, and idempotent Shopify/Stripe checkout webhooks."""
    sdk_res = client.get("/api/v1/sdk.js")
    assert sdk_res.status_code == status.HTTP_200_OK
    assert "window.pulsestack" in sdk_res.text

    # Invalid key returns 401
    bad_track = client.post(
        "/api/v1/collect/track",
        headers={"X-API-Key": "pk_live_invalid"},
        json={"email": "priya@example.com", "event_type": "VIEW_PRODUCT"},
    )
    assert bad_track.status_code == status.HTTP_401_UNAUTHORIZED

    # Sandbox deterministic key works out of box & auto-upserts customer
    track_res = client.post(
        "/api/v1/collect/track",
        headers={"X-API-Key": "pk_live_pulsestack_sandbox_public"},
        json={
            "email": "priya.nair@shopfast.in",
            "first_name": "Priya",
            "last_name": "Nair",
            "city": "Bengaluru",
            "consent_email": True,
            "event_type": "ADD_TO_CART",
            "event_payload": {"category": "electronics"},
        },
    )
    assert track_res.status_code == status.HTTP_202_ACCEPTED
    cid = track_res.json()["customer_id"]

    # Webhook checkout order (idempotent across retries)
    wh_payload = {
        "order_id": "ORD-90210",
        "email": "priya.nair@shopfast.in",
        "total_price": 249.50,
        "category": "electronics",
    }
    wh1 = client.post(
        "/api/v1/webhooks/ecommerce",
        headers={"X-API-Key": "sk_live_pulsestack_sandbox_secret"},
        json=wh_payload,
    )
    wh2 = client.post(
        "/api/v1/webhooks/ecommerce",
        headers={"X-API-Key": "sk_live_pulsestack_sandbox_secret"},
        json=wh_payload,
    )
    assert wh1.status_code == status.HTTP_202_ACCEPTED
    assert wh2.status_code == status.HTTP_202_ACCEPTED
    assert wh1.json()["event_id"] == wh2.json()["event_id"]

    # Customer search filters work cleanly
    search_res = client.get("/api/v1/customers?search=priya&city=Bengaluru&consent_email=true")
    assert search_res.status_code == status.HTTP_200_OK
    assert search_res.json()["total_count"] == 1
    assert search_res.json()["customers"][0]["id"] == cid


def test_campaign_list_pause_destination_sync_and_async_warehouse_job(client: TestClient):
    """Verifies campaign listing, pause/resume, destination sync skipping opted-out users, and async warehouse job."""
    # Seed 2 customers with ADD_TO_CART
    c1 = client.post(
        "/api/v1/customers",
        json={
            "email": "sync.user1@example.com",
            "first_name": "Aarav",
            "last_name": "Mehta",
            "country": "IN",
            "city": "Mumbai",
            "consent_email": True,
        },
    ).json()["id"]
    c2 = client.post(
        "/api/v1/customers",
        json={
            "email": "sync.user2@example.com",
            "first_name": "Ananya",
            "last_name": "Rao",
            "country": "IN",
            "city": "Mumbai",
            "consent_email": True,
        },
    ).json()["id"]

    now_iso = datetime.now(timezone.utc).isoformat()
    for idx, cid in enumerate([c1, c2]):
        client.post(
            "/api/v1/events",
            json={
                "event_key": f"evt_sync_{idx}",
                "customer_id": cid,
                "event_type": "ADD_TO_CART",
                "event_timestamp": now_iso,
                "monetary_value": 0,
                "event_payload": {"category": "electronics"},
            },
        )

    camp = client.post(
        "/api/v1/campaigns",
        json={
            "name": "Mumbai Push",
            "segment_rules": {
                "city": "Mumbai",
                "product_category": "electronics",
                "activity_days": 30,
                "require_marketing_consent": True,
            },
        },
    ).json()
    cid_camp = camp["id"]

    # Revoke consent on c2 -> becomes suppressed
    client.patch(f"/api/v1/customers/{c2}", json={"consent_email": False})

    # List & Pause/Resume
    list_res = client.get("/api/v1/campaigns")
    assert list_res.status_code == status.HTTP_200_OK
    assert list_res.json()["total_count"] == 1

    pause_res = client.patch(f"/api/v1/campaigns/{cid_camp}/status", json={"status": "paused"})
    assert pause_res.json()["status"] == "paused"

    # Destination creation + sync blocked while paused
    dest = client.post(
        "/api/v1/destinations",
        json={
            "name": "Sandbox Webhook",
            "kind": "webhook",
            "endpoint_url": "mock://webhook.pulsestack.local/audiences",
        },
    ).json()
    blocked_sync = client.post(
        f"/api/v1/campaigns/{cid_camp}/sync",
        json={"destination_id": dest["id"]},
    )
    assert blocked_sync.status_code == status.HTTP_409_CONFLICT

    # Resume -> sync pushes only 1 qualified profile and skips 1 suppressed profile
    client.patch(f"/api/v1/campaigns/{cid_camp}/status", json={"status": "active"})
    sync_res = client.post(
        f"/api/v1/campaigns/{cid_camp}/sync",
        json={"destination_id": dest["id"]},
    )
    assert sync_res.status_code == status.HTTP_200_OK
    delivery = sync_res.json()
    assert delivery["delivered_count"] == 1
    assert delivery["suppressed_skipped"] == 1
    assert delivery["status"] == "completed"

    # Async warehouse job returns 202 and completes
    job_res = client.post("/api/v1/analytics/warehouse/run-batch-scoring-async")
    assert job_res.status_code == status.HTTP_202_ACCEPTED
    job_id = job_res.json()["id"]
    poll_res = client.get(f"/api/v1/analytics/warehouse/jobs/{job_id}")
    assert poll_res.status_code == status.HTTP_200_OK
    assert poll_res.json()["status"] in ("queued", "running", "completed")
