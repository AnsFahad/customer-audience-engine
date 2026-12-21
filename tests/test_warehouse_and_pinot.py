from datetime import datetime, timezone, timedelta
from decimal import Decimal
from pathlib import Path
from types import SimpleNamespace
import sys
from unittest.mock import MagicMock, patch
from fastapi import status
from fastapi.testclient import TestClient
import pytest
from sqlalchemy import select, func
from sqlalchemy.orm import Session

from src.analytics.pinot_client import PinotClient, sanitize_filter_value
from src.core.config import get_settings
from src.models.outbox import OutboxEvent
from src.warehouse.client import SnowflakeWarehouseClient


def test_local_parquet_warehouse_offload_scoring_and_reverse_etl(
    client: TestClient,
    db_session: Session,
    tmp_path: Path,
    monkeypatch,
):
    """Verifies end-to-end Postgres -> Parquet offload -> DuckDB scoring -> Reverse-ETL into customers."""
    settings = get_settings()
    wh_dir = tmp_path / "warehouse"
    monkeypatch.setattr(settings, "WAREHOUSE_MODE", "local_parquet")
    monkeypatch.setattr(settings, "LOCAL_WAREHOUSE_DIR", str(wh_dir))

    now = datetime.now(timezone.utc)

    # Customer A: active shopper with recent view, add-to-cart, and purchase
    c_a = client.post(
        "/api/v1/customers",
        json={
            "email": "active.buyer@example.com",
            "first_name": "Active",
            "last_name": "Buyer",
            "country": "IN",
            "city": "Bengaluru",
            "consent_email": True,
        },
    ).json()["id"]

    # Customer B: dormant buyer from 60 days ago
    c_b = client.post(
        "/api/v1/customers",
        json={
            "email": "old.buyer@example.com",
            "first_name": "Dormant",
            "last_name": "Buyer",
            "country": "IN",
            "city": "Mumbai",
            "consent_email": True,
        },
    ).json()["id"]

    events_to_post = [
        ("evt_wh_a1", c_a, "VIEW_PRODUCT", (now - timedelta(days=1)).isoformat(), "0.00", "Electronics"),
        ("evt_wh_a2", c_a, "ADD_TO_CART", (now - timedelta(days=1)).isoformat(), "0.00", "Electronics"),
        ("evt_wh_a3", c_a, "PURCHASE", now.isoformat(), "199.00", "Electronics"),
        ("evt_wh_b1", c_b, "PURCHASE", (now - timedelta(days=60)).isoformat(), "80.00", "Fashion"),
    ]
    for key, cid, etype, ts_iso, val, cat in events_to_post:
        r = client.post(
            "/api/v1/events",
            json={
                "event_key": key,
                "customer_id": cid,
                "event_type": etype,
                "event_timestamp": ts_iso,
                "monetary_value": val,
                "event_payload": {"category": cat},
            },
        )
        assert r.status_code == status.HTTP_201_CREATED

    # Execute batch ETL & Reverse-ETL with emit_outbox=True
    etl_res = client.post("/api/v1/analytics/warehouse/run-batch-scoring?emit_outbox=true")
    assert etl_res.status_code == status.HTTP_200_OK
    summary = etl_res.json()
    assert summary["warehouse_mode"] == "local_parquet"
    assert summary["rows_offloaded"] == 4
    assert summary["customers_scored"] == 2
    assert summary["partition_count"] >= 2
    assert summary["raw_bytes"] > 0
    assert summary["parquet_bytes"] > 0
    assert summary["compression_ratio"] > 0

    parquet_files = list((wh_dir / "events").glob("dt=*/*.parquet"))
    assert len(parquet_files) >= 2

    # Verify Reverse-ETL updated Customer ORM rows
    prof_a = client.get(f"/api/v1/customers/{c_a}").json()
    prof_b = client.get(f"/api/v1/customers/{c_b}").json()
    assert prof_a["scores_updated_at"] is not None
    assert prof_b["scores_updated_at"] is not None
    assert Decimal(str(prof_a["buy_score"])) > Decimal(str(prof_b["buy_score"]))
    assert Decimal(str(prof_b["churn_risk"])) > Decimal(str(prof_a["churn_risk"]))

    # Verify outbox_events received Reverse-ETL updates
    cust_outbox_cnt = db_session.execute(
        select(func.count(OutboxEvent.id)).where(OutboxEvent.topic == "cdp.customers.updates")
    ).scalar()
    assert cust_outbox_cnt == 4  # 2 creates + 2 reverse-ETL score emissions

    # Verify warehouse status endpoint
    status_res = client.get("/api/v1/analytics/warehouse/status")
    assert status_res.status_code == status.HTTP_200_OK
    st = status_res.json()
    assert st["warehouse_mode"] == "local_parquet"
    assert st["total_archived_rows"] == 4
    assert st["last_customers_scored"] == 2
    assert st["last_scored_at"] is not None


def test_pinot_sanitization_and_sql_generation(client: TestClient, monkeypatch):
    """Verifies PinotClient SQL sanitization, Theta Sketch query, funnel rates, and lag telemetry."""
    assert sanitize_filter_value("Bengaluru", "city") == "Bengaluru"
    assert sanitize_filter_value("Home_Audio-2", "category") == "Home_Audio-2"

    for bad in ["Electronics'; DROP TABLE events; --", 'bad"quote', "a;b", ""]:
        with pytest.raises(ValueError):
            sanitize_filter_value(bad, "category")

    settings = get_settings()
    monkeypatch.setattr(settings, "PINOT_ENABLED", False)

    # Direct PinotClient must still refuse queries when PINOT_ENABLED=False
    with pytest.raises(RuntimeError, match="PINOT_ENABLED=False"):
        PinotClient().query_sql("SELECT 1")

    # Seed sample profile + events and verify SQL fallback powers /analytics/realtime/* when Pinot is off
    cust_res = client.post(
        "/api/v1/customers",
        json={
            "email": "funnel.fallback@example.com",
            "first_name": "Funnel",
            "last_name": "Fallback",
            "country": "IN",
            "city": "Bengaluru",
            "consent_email": True,
        },
    )
    assert cust_res.status_code == status.HTTP_201_CREATED
    cid = cust_res.json()["id"]
    now_iso = datetime.now(timezone.utc).isoformat()
    for ek, etype, val in [
        ("evt_fb_1", "VIEW_PRODUCT", "0.00"),
        ("evt_fb_2", "ADD_TO_CART", "0.00"),
    ]:
        ev_r = client.post(
            "/api/v1/events",
            json={
                "event_key": ek,
                "customer_id": cid,
                "event_type": etype,
                "event_timestamp": now_iso,
                "monetary_value": val,
                "event_payload": {"category": "Electronics"},
            },
        )
        assert ev_r.status_code == status.HTTP_201_CREATED

    res_fallback_aud = client.post(
        "/api/v1/analytics/realtime/audience-count",
        json={"city": "Bengaluru", "product_category": "Electronics", "activity_days": 30},
    )
    assert res_fallback_aud.status_code == status.HTTP_200_OK
    fb_aud = res_fallback_aud.json()
    assert fb_aud["estimated_audience"] == 1
    assert fb_aud["matching_events"] == 2
    assert fb_aud["engine"].endswith("_fallback")
    assert fb_aud["algorithm"] == "exact_sql_set_diff"

    res_fallback_fun = client.get("/api/v1/analytics/realtime/funnel?category=Electronics&window_minutes=60")
    assert res_fallback_fun.status_code == status.HTTP_200_OK
    fb_fun = res_fallback_fun.json()
    assert fb_fun["counts"] == {"VIEW_PRODUCT": 1, "ADD_TO_CART": 1, "PURCHASE": 0}
    assert fb_fun["conversion_rates"]["view_to_cart"] == 1.0
    assert fb_fun["ingestion_lag_ms"] is not None

    monkeypatch.setattr(settings, "PINOT_ENABLED", True)

    # Injection via HTTP endpoint -> 422
    res_sqli = client.post(
        "/api/v1/analytics/realtime/audience-count",
        json={"product_category": "Electronics'; DROP TABLE events;--", "activity_days": 30},
    )
    assert res_sqli.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT

    captured_sqls = []
    now_ms = int(datetime.now(timezone.utc).timestamp() * 1000)

    def _mock_post(url, json=None, **_kwargs):
        sql = json["sql"]
        captured_sqls.append(sql)
        resp = MagicMock()
        resp.raise_for_status = MagicMock()
        if "DISTINCTCOUNTTHETASKETCH" in sql:
            resp.json.return_value = {
                "resultTable": {"rows": [[42]]},
                "exceptions": [],
                "timeUsedMs": 3,
                "numDocsScanned": 100,
                "numEntriesScannedInFilter": 200,
            }
        elif "GROUP BY event_type" in sql:
            resp.json.return_value = {
                "resultTable": {
                    "rows": [
                        ["VIEW_PRODUCT", 100, now_ms - 120],
                        ["ADD_TO_CART", 25, now_ms - 90],
                        ["PURCHASE", 10, now_ms - 50],
                    ]
                },
                "exceptions": [],
                "timeUsedMs": 4,
            }
        elif "MAX(event_timestamp_ms)" in sql:
            resp.json.return_value = {
                "resultTable": {"rows": [[now_ms - 40]]},
                "exceptions": [],
                "timeUsedMs": 1,
            }
        else:
            resp.json.return_value = {
                "resultTable": {"rows": [[125]]},
                "exceptions": [],
                "timeUsedMs": 2,
            }
        return resp

    with patch("src.analytics.pinot_client.httpx.Client") as mock_http_cls:
        mock_http_cls.return_value.__enter__.return_value.post.side_effect = _mock_post

        aud_res = client.post(
            "/api/v1/analytics/realtime/audience-count",
            json={
                "city": "Bengaluru",
                "product_category": "Electronics",
                "activity_days": 14,
                "exclude_purchase_days": 7,
            },
        )
        assert aud_res.status_code == status.HTTP_200_OK
        aud_data = aud_res.json()
        assert aud_data["estimated_audience"] == 42
        assert aud_data["matching_events"] == 125
        assert aud_data["engine"] == "apache_pinot"
        assert aud_data["algorithm"] == "theta_sketch_set_diff"
        assert aud_data["pinot_time_used_ms"] == 5
        assert "DISTINCTCOUNTTHETASKETCH(customer_id, ''," in captured_sqls[0]
        assert "SET_DIFF($1, $2)" in captured_sqls[0]

        funnel_res = client.get("/api/v1/analytics/realtime/funnel?category=Electronics&window_minutes=60")
        assert funnel_res.status_code == status.HTTP_200_OK
        f_data = funnel_res.json()
        assert f_data["counts"] == {"VIEW_PRODUCT": 100, "ADD_TO_CART": 25, "PURCHASE": 10}
        assert f_data["conversion_rates"]["view_to_cart"] == 0.25
        assert f_data["conversion_rates"]["cart_to_purchase"] == 0.4
        assert f_data["conversion_rates"]["view_to_purchase"] == 0.1
        assert f_data["ingestion_lag_ms"] is not None and f_data["ingestion_lag_ms"] >= 0

        health_res = client.get("/api/v1/health")
        assert health_res.status_code == status.HTTP_200_OK
        sub = health_res.json()["subsystems"]
        assert sub["database"]["status"] == "connected"
        assert sub["warehouse"]["mode"] == "local_parquet"
        assert sub["pinot"]["status"] == "connected"
        assert sub["pinot"]["ingestion_lag_ms"] is not None


def test_snowflake_client_lazy_import_and_sql_execution(monkeypatch):
    """Verifies SnowflakeWarehouseClient raises clean hint if missing and executes SQL when mocked."""
    sf_client = SnowflakeWarehouseClient()
    settings = get_settings()
    monkeypatch.setattr(settings, "SNOWFLAKE_ACCOUNT", "acct")
    monkeypatch.setattr(settings, "SNOWFLAKE_USER", "usr")
    monkeypatch.setattr(settings, "SNOWFLAKE_PASSWORD", "pwd")
    monkeypatch.setattr(settings, "SNOWFLAKE_DATABASE", "CDP_DB")
    monkeypatch.setattr(settings, "SNOWFLAKE_WAREHOUSE", "cdp_batch_wh")

    # 1. Missing snowflake-connector-python -> clear install hint
    with patch.dict(sys.modules, {"snowflake": None, "snowflake.connector": None}):
        with pytest.raises(RuntimeError, match="requirements-snowflake.txt"):
            sf_client.get_status()

    # 2. Mocked snowflake.connector verifies offload, scoring, status, and SUSPEND SQL calls
    executed = []
    mock_cur = MagicMock()

    def _exec(sql, params=None):
        executed.append((sql.strip(), params))

    mock_cur.execute.side_effect = _exec
    mock_cur.fetchone.side_effect = [
        (5, 2),  # offload_events count
        (5, 2),  # get_status events count
        (2, datetime(2026, 12, 16, tzinfo=timezone.utc)),  # get_status scored count
    ]
    mock_cur.fetchall.return_value = [
        (1, 2, 3, 199.0, 0.85, 0.0645, datetime(2026, 12, 16, tzinfo=timezone.utc))
    ]
    mock_conn = MagicMock()
    mock_conn.cursor.return_value = mock_cur

    fake_connector = SimpleNamespace(connect=MagicMock(return_value=mock_conn))
    fake_snowflake = SimpleNamespace(connector=fake_connector)

    with patch.dict(sys.modules, {"snowflake": fake_snowflake, "snowflake.connector": fake_connector}):
        offload_out = sf_client.offload_events(
            [
                {
                    "event_key": "sf_evt_1",
                    "customer_id": 1,
                    "event_type": "PURCHASE",
                    "event_timestamp": datetime.now(timezone.utc),
                    "category": "Electronics",
                    "monetary_value": 100.0,
                    "event_payload_json": "{}",
                }
            ]
        )
        assert offload_out["rows_offloaded"] == 1
        assert offload_out["total_archived_rows"] == 5

        scores = sf_client.compute_customer_ml_scores()
        assert len(scores) == 1
        assert scores[0]["buy_score"] == 0.85

        st = sf_client.get_status()
        assert st["warehouse_mode"] == "snowflake"
        assert st["total_archived_rows"] == 5
        assert st["last_customers_scored"] == 2

    sql_strings = [s for s, _ in executed]
    assert any("MERGE INTO EVENTS_HISTORICAL" in s for s in sql_strings)
    assert any("MERGE INTO CUSTOMER_ML_SCORES" in s for s in sql_strings)
    assert any("ALTER WAREHOUSE IF EXISTS cdp_batch_wh SUSPEND" in s for s in sql_strings)
