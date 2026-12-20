-- Production Snowflake DDL for Customer Audience Engine Historical Warehouse & Reverse-ETL

CREATE WAREHOUSE IF NOT EXISTS cdp_batch_wh
    WITH WAREHOUSE_SIZE = 'XSMALL'
    AUTO_SUSPEND = 60
    AUTO_RESUME = TRUE;

USE WAREHOUSE cdp_batch_wh;

CREATE FILE FORMAT IF NOT EXISTS cdp_parquet_format
    TYPE = PARQUET
    COMPRESSION = ZSTD;

CREATE STAGE IF NOT EXISTS cdp_events_stage
    FILE_FORMAT = cdp_parquet_format;

CREATE TABLE IF NOT EXISTS EVENTS_HISTORICAL (
    event_key VARCHAR(100) NOT NULL,
    customer_id NUMBER(38, 0) NOT NULL,
    event_type VARCHAR(50) NOT NULL,
    event_timestamp TIMESTAMP_TZ NOT NULL,
    event_date DATE NOT NULL,
    category VARCHAR(100),
    monetary_value NUMBER(10, 2) NOT NULL DEFAULT 0.00,
    event_payload VARIANT,
    CONSTRAINT pk_events_historical PRIMARY KEY (event_key)
) CLUSTER BY (event_date, customer_id);

-- Template COPY INTO statement for loading date-partitioned Parquet batches from cloud object storage stage:
-- COPY INTO EVENTS_HISTORICAL (
--     event_key, customer_id, event_type, event_timestamp, event_date, category, monetary_value, event_payload
-- )
-- FROM (
--     SELECT
--         $1:event_key::VARCHAR,
--         $1:customer_id::NUMBER(38, 0),
--         $1:event_type::VARCHAR,
--         $1:event_timestamp::TIMESTAMP_TZ,
--         TO_DATE($1:event_timestamp::TIMESTAMP_TZ),
--         LOWER($1:category::VARCHAR),
--         $1:monetary_value::NUMBER(10, 2),
--         PARSE_JSON($1:event_payload_json::VARCHAR)
--     FROM @cdp_events_stage/events/
-- )
-- FILE_FORMAT = (FORMAT_NAME = cdp_parquet_format)
-- ON_ERROR = 'ABORT_STATEMENT';

CREATE TABLE IF NOT EXISTS CUSTOMER_ML_SCORES (
    customer_id NUMBER(38, 0) NOT NULL,
    recency_days NUMBER(10, 0) NOT NULL,
    frequency_90d NUMBER(10, 0) NOT NULL,
    monetary_90d NUMBER(12, 2) NOT NULL,
    buy_score NUMBER(5, 4) NOT NULL,
    churn_risk NUMBER(5, 4) NOT NULL,
    scored_at TIMESTAMP_TZ NOT NULL,
    CONSTRAINT pk_customer_ml_scores PRIMARY KEY (customer_id)
);
