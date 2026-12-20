import shutil
from pathlib import Path

from sqlalchemy import func, select

from scripts.seed_cloud_demo import seed_cloud_demo
from src.core.config import Settings, get_settings
from src.models.campaign import Campaign
from src.models.customer import Customer
from src.models.event import Event
from src.models.saas import Destination


def test_settings_normalizes_postgres_schemes_and_comma_cors(monkeypatch):
    monkeypatch.setenv("DATABASE_URL", "postgres://cdp_user:secret@ep-demo-pooler.us-east-1.aws.neon.tech/neondb?sslmode=require")
    monkeypatch.setenv("DIRECT_DATABASE_URL", "postgresql://cdp_user:secret@ep-demo.us-east-1.aws.neon.tech/neondb?sslmode=require")
    monkeypatch.setenv("CORS_ORIGINS", "https://pulsestack.vercel.app, http://localhost:3000")
    monkeypatch.setenv("DUCKDB_MEMORY_LIMIT", "256MB")

    cfg = Settings(_env_file=None)

    assert cfg.DATABASE_URL.startswith("postgresql+psycopg2://cdp_user:secret@ep-demo-pooler")
    assert cfg.DIRECT_DATABASE_URL is not None
    assert cfg.DIRECT_DATABASE_URL.startswith("postgresql+psycopg2://cdp_user:secret@ep-demo.")
    assert cfg.CORS_ORIGINS == ["https://pulsestack.vercel.app", "http://localhost:3000"]
    assert cfg.DUCKDB_MEMORY_LIMIT == "256MB"


def test_settings_parses_json_array_cors(monkeypatch):
    monkeypatch.setenv("CORS_ORIGINS", '["https://app.example.com", "http://127.0.0.1:3000"]')

    cfg = Settings(_env_file=None)

    assert cfg.CORS_ORIGINS == ["https://app.example.com", "http://127.0.0.1:3000"]


def test_seed_cloud_demo_is_idempotent_and_rebuilds_ephemeral_parquet(db_session, tmp_path, monkeypatch):
    monkeypatch.setenv("LOCAL_WAREHOUSE_DIR", str(tmp_path))
    monkeypatch.setenv("DUCKDB_MEMORY_LIMIT", "256MB")
    get_settings.cache_clear()

    try:
        first = seed_cloud_demo(db_session, num_customers=20, num_events=60, seed=7)
        assert first["seeded_new"] is True
        assert first["warehouse_rebuilt"] is True
        assert first["customers_total"] == 20

        assert db_session.execute(select(func.count(Customer.id))).scalar() == 20
        assert db_session.execute(select(func.count(Event.id))).scalar() == 60
        assert db_session.execute(select(func.count(Campaign.id))).scalar() == 2
        assert db_session.execute(select(func.count(Destination.id))).scalar() == 1

        scored_count = (
            db_session.execute(
                select(func.count(Customer.id)).where(Customer.scores_updated_at.is_not(None))
            ).scalar()
            or 0
        )
        assert scored_count > 0

        parquet_files = list(Path(tmp_path).rglob("*.parquet"))
        assert len(parquet_files) > 0

        # Second run should be a clean no-op
        second = seed_cloud_demo(db_session, num_customers=20, num_events=60, seed=7)
        assert second["seeded_new"] is False
        assert second["warehouse_rebuilt"] is False
        assert second["customers_total"] == 20

        # Simulate ephemeral Render container disk wipe: Parquet gone, Postgres intact
        events_dir = Path(tmp_path) / "events"
        if events_dir.exists():
            shutil.rmtree(events_dir)

        third = seed_cloud_demo(db_session, num_customers=20, num_events=60, seed=7)
        assert third["seeded_new"] is False
        assert third["warehouse_rebuilt"] is True
        assert third["customers_total"] == 20
        assert len(list(Path(tmp_path).rglob("*.parquet"))) > 0
    finally:
        get_settings.cache_clear()
