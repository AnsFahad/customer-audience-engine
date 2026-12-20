import os
import pytest
from typing import Generator
from sqlalchemy import create_engine, text
from sqlalchemy.orm import sessionmaker, Session
from sqlalchemy.pool import NullPool
from fastapi.testclient import TestClient

from src.main import app
from src.core.database import get_db
from src.models import Base

# Support optional TEST_DATABASE_URL env var for running tests against PostgreSQL or SQLite
DEFAULT_SQLITE_FILE = "./test_runner.db"
TEST_DATABASE_URL = os.getenv("TEST_DATABASE_URL") or f"sqlite:///{DEFAULT_SQLITE_FILE}"
IS_SQLITE = TEST_DATABASE_URL.startswith("sqlite")

if IS_SQLITE:
    test_engine = create_engine(
        TEST_DATABASE_URL,
        connect_args={"timeout": 30, "check_same_thread": False},
        poolclass=NullPool,
    )
else:
    test_engine = create_engine(
        TEST_DATABASE_URL,
        poolclass=NullPool,
    )

TestingSessionLocal = sessionmaker(
    autocommit=False,
    autoflush=False,
    bind=test_engine,
)


@pytest.fixture(scope="session", autouse=True)
def setup_test_suite():
    """Initializes schema before test run and cleans up SQLite file on completion."""
    Base.metadata.drop_all(bind=test_engine)
    Base.metadata.create_all(bind=test_engine)
    yield
    Base.metadata.drop_all(bind=test_engine)
    test_engine.dispose()
    if IS_SQLITE and DEFAULT_SQLITE_FILE in TEST_DATABASE_URL and os.path.exists(DEFAULT_SQLITE_FILE):
        try:
            os.remove(DEFAULT_SQLITE_FILE)
        except OSError:
            pass


@pytest.fixture(scope="function")
def db_session() -> Generator[Session, None, None]:
    """Provides an isolated database session per test across SQLite and PostgreSQL."""
    if IS_SQLITE:
        Base.metadata.drop_all(bind=test_engine)
        Base.metadata.create_all(bind=test_engine)
    else:
        with test_engine.begin() as conn:
            conn.execute(
                text(
                    "TRUNCATE TABLE warehouse_jobs, activation_deliveries, destinations, api_keys, workspaces, "
                    "outbox_events, campaign_audience, campaigns, event_dedup_keys, events, customers "
                    "RESTART IDENTITY CASCADE"
                )
            )

    session = TestingSessionLocal()
    try:
        yield session
    finally:
        session.close()


@pytest.fixture(scope="function")
def client(db_session: Session) -> Generator[TestClient, None, None]:
    """Provides a FastAPI TestClient yielding independent sessions per request."""

    def override_get_db():
        session = TestingSessionLocal()
        try:
            yield session
        finally:
            session.close()

    app.dependency_overrides[get_db] = override_get_db
    with TestClient(app) as test_client:
        yield test_client
    app.dependency_overrides.clear()
