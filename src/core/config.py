from functools import lru_cache
import json
from typing import Annotated, Any, List, Literal, Optional
from pydantic import field_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict


def _normalize_postgres_url(url: Optional[str]) -> Optional[str]:
    if not url:
        return url
    cleaned = url.strip()
    if cleaned.startswith("postgres://"):
        return "postgresql+psycopg2://" + cleaned[len("postgres://") :]
    if cleaned.startswith("postgresql://"):
        return "postgresql+psycopg2://" + cleaned[len("postgresql://") :]
    return cleaned


class Settings(BaseSettings):
    """Application settings loaded from environment variables and .env file."""

    APP_NAME: str = "Customer Audience Engine"
    APP_ENV: str = "development"
    LOG_LEVEL: str = "INFO"
    API_V1_STR: str = "/api/v1"
    CORS_ORIGINS: Annotated[List[str], NoDecode] = [
        "http://localhost:8000",
        "http://127.0.0.1:8000",
        "http://localhost:3000",
        "http://127.0.0.1:3000",
    ]

    # Database Configuration
    DATABASE_URL: str = "postgresql+psycopg2://cdp:cdp_pass@localhost:6432/cdp_engine"
    DIRECT_DATABASE_URL: Optional[str] = "postgresql+psycopg2://cdp:cdp_pass@localhost:5432/cdp_engine"
    USE_PGBOUNCER: bool = False
    TEST_DATABASE_URL: str = "sqlite:///./test_runner.db"

    # Redis Cache & Fast-Path Idempotency
    REDIS_ENABLED: bool = False
    REDIS_URL: str = "redis://localhost:6379/0"
    SEGMENT_CACHE_TTL_SECONDS: int = 60

    # Kafka / Redpanda Streaming
    KAFKA_ENABLED: bool = False
    KAFKA_BOOTSTRAP_SERVERS: str = "localhost:19092"
    KAFKA_EVENTS_TOPIC: str = "cdp.events.raw"
    KAFKA_DLQ_TOPIC: str = "cdp.events.dlq"
    KAFKA_CUSTOMERS_TOPIC: str = "cdp.customers.updates"

    # Apache Pinot Real-Time OLAP
    PINOT_ENABLED: bool = False
    PINOT_BROKER_URL: str = "http://localhost:8099"
    PINOT_CONTROLLER_URL: str = "http://localhost:9000"

    # SaaS Auth, API Keys & Billing
    SECRET_KEY: str = "pulsestack-dev-secret-change-in-production"
    REQUIRE_AUTH: bool = False
    ACCESS_TOKEN_EXPIRE_HOURS: int = 24
    STRIPE_CHECKOUT_URL: Optional[str] = None

    # Historical Warehouse & Reverse-ETL (Local DuckDB/Parquet or Snowflake)
    WAREHOUSE_MODE: Literal["local_parquet", "snowflake"] = "local_parquet"
    LOCAL_WAREHOUSE_DIR: str = "./data/warehouse"
    DUCKDB_MEMORY_LIMIT: str = "2GB"
    SNOWFLAKE_ACCOUNT: Optional[str] = None
    SNOWFLAKE_USER: Optional[str] = None
    SNOWFLAKE_PASSWORD: Optional[str] = None
    SNOWFLAKE_WAREHOUSE: str = "cdp_batch_wh"
    SNOWFLAKE_DATABASE: Optional[str] = None
    SNOWFLAKE_SCHEMA: str = "PUBLIC"

    @field_validator("DATABASE_URL", "DIRECT_DATABASE_URL", "TEST_DATABASE_URL", mode="before")
    @classmethod
    def normalize_database_urls(cls, value: Any) -> Any:
        if isinstance(value, str):
            return _normalize_postgres_url(value)
        return value

    @field_validator("CORS_ORIGINS", mode="before")
    @classmethod
    def parse_cors_origins(cls, value: Any) -> Any:
        if isinstance(value, str):
            raw = value.strip()
            if not raw:
                return []
            if raw.startswith("["):
                return json.loads(raw)
            return [item.strip() for item in raw.split(",") if item.strip()]
        return value

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        case_sensitive=True,
        extra="ignore",
    )


@lru_cache
def get_settings() -> Settings:
    """Returns a cached instance of application settings."""
    return Settings()
