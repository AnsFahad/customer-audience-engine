# Multi-Engine Live Architecture Benchmark Report

Generated: `2026-12-16 15:54:28 UTC`  
Host / CPU: `Windows-11-10.0.26300-SP0` (`12` logical CPUs)  
PostgreSQL Version: `16.16` (via PgBouncer transaction pooling on port `6432`, direct DDL on `5432`)  
Hot Operational Dataset (PostgreSQL + Pinot): **100,000 customers** and **1,000,000 live behavioral events** (`1,000,000` docs indexed in Apache Pinot)  
Cold + Hot Parquet Archive (DuckDB / Snowflake-ready): **11,000,000 total events** across **487 daily partitions** (`1,000,000` synced from OLTP + `10,000,000` cold archive)  
Active Warehouse Mode: `local_parquet`

---

## 1. Executive Summary

| Tier / Engine | Workload | Measured p50 | Measured p95 | Improvement / Outcome |
|---|---|---:|---:|---|
| PostgreSQL 16 (No Indexes) | Multi-rule `EXISTS`/`NOT EXISTS` segmentation (`1,000,000` rows) | 153.43 ms | 188.85 ms | Sequential scan baseline |
| PostgreSQL 16 (Partitioned + Indexed) | Same query (`enable_indexscan=on`) | **3.67 ms** | **4.53 ms** | **41.81x faster** + partition pruning |
| Redis 7 (`allkeys-lru`) | `POST /api/v1/segments/preview` (`MISS` -> `HIT`, 30 runs) | 144.33 ms -> **2.54 ms** | 205.52 ms -> **3.84 ms** | **56.82x faster** read-through hit |
| Apache Pinot 1.2.0 (`Theta Sketch`) | 20 concurrent threads (60 reqs) over `1,000,000` docs | **1899.77 ms** (Pinot: `98.0 ms`) | **2850.36 ms** (Pinot: `692.0 ms`) | Approximate reach `6,295` |
| Apache Pinot 1.2.0 (Funnel) | 20 concurrent threads (60 reqs) `funnel` | **1048.6 ms** (Pinot: `19.0 ms`) | **1456.82 ms** | `ingestion_lag_ms`: `341649` ms |
| DuckDB + ZSTD Parquet | Offload (`31184.93 ms`) + ML scoring (`1007.9 ms`) + Reverse-ETL (`3282.4 ms`) | `35509.13 ms` total | — | **14.74x** compression (`2,603,035,273` B -> `176,568,985` B across `11,000,000` rows) |
| PostgreSQL Partition Lifecycle | Instant `DROP TABLE IF EXISTS events_2020_01` | **8.32 ms** | — | `n_dead_tup = 0` (zero vacuum bloat) |

---

## 2. PostgreSQL 16 Partition Pruning & Index Proof (`EXPLAIN (ANALYZE, BUFFERS)`)

### Indexed + Partition-Pruned Plan
```text
Limit  (cost=6.49..448.49 rows=20 width=54) (actual time=0.139..1.248 rows=20 loops=1)
  Buffers: shared hit=1048
  ->  Merge Anti Join  (cost=6.49..135081.65 rows=6112 width=54) (actual time=0.138..1.246 rows=20 loops=1)
        Merge Cond: (c.id = pe.customer_id)
        Buffers: shared hit=1048
        ->  Merge Semi Join  (cost=3.45..82585.73 rows=6340 width=54) (actual time=0.097..1.159 rows=22 loops=1)
              Merge Cond: (c.id = e.customer_id)
              Buffers: shared hit=992
              ->  Index Scan using customers_pkey on customers c  (cost=0.42..7565.42 rows=12679 width=54) (actual time=0.018..0.121 rows=67 loops=1)
                    Filter: ((consent_email IS TRUE) AND (lower((city)::text) = 'bengaluru'::text))
                    Rows Removed by Filter: 330
                    Buffers: shared hit=13
              ->  Merge Append  (cost=3.04..74797.61 rows=50694 width=8) (actual time=0.071..1.023 rows=188 loops=1)
                    Sort Key: e.customer_id
                    Buffers: shared hit=979
                    Subplans Removed: 5
                    ->  Index Scan using events_2026_11_customer_id_event_type_event_timestamp_idx on events_2026_11 e_1  (cost=0.42..30858.98 rows=24212 width=8) (actual time=0.032..0.536 rows=93 loops=1)
                          Index Cond: (event_timestamp >= (now() - '30 days'::interval))
                          Filter: (((event_type)::text = ANY ('{VIEW_PRODUCT,ADD_TO_CART}'::text[])) AND (lower((event_payload ->> 'category'::text)) = 'electronics'::text))
                          Rows Removed by Filter: 397
                          Buffers: shared hit=501
                    ->  Index Scan using events_2026_12_customer_id_event_type_event_timestamp_idx on events_2026_12 e_2  (cost=0.42..17984.95 rows=26474 width=8) (actual time=0.017..0.449 rows=96 loops=1)
                          Index Cond: (event_timestamp >= (now() - '30 days'::interval))
                          Filter: (((event_type)::text = ANY ('{VIEW_PRODUCT,ADD_TO_CART}'::text[])) AND (lower((event_payload ->> 'category'::text)) = 'electronics'::text))
                          Rows Removed by Filter: 374
                          Buffers: shared hit=475
                    ->  Index Scan using events_2027_01_customer_id_event_type_event_timestamp_idx on events_2027_01 e_3  (cost=0.15..46.70 rows=1 width=8) (actual time=0.007..0.007 rows=0 loops=1)
                          Index Cond: (event_timestamp >= (now() - '30 days'::interval))
                          Filter: (((event_type)::text = ANY ('{VIEW_PRODUCT,ADD_TO_CART}'::text[])) AND (lower((event_payload ->> 'category'::text)) = 'electronics'::text))
                          Buffers: shared hit=1
                    ->  Index Scan using events_2027_02_customer_id_event_type_event_timestamp_idx on events_2027_02 e_4  (cost=0.15..46.70 rows=1 width=8) (actual time=0.007..0.007 rows=0 loops=1)
                          Index Cond: (event_timestamp >= (now() - '30 days'::interval))
                          Filter: (((event_type)::text = ANY ('{VIEW_PRODUCT,ADD_TO_CART}'::text[])) AND (lower((event_payload ->> 'category'::text)) = 'electronics'::text))
                          Buffers: shared hit=1
                    ->  Index Scan using events_default_customer_id_event_type_event_timestamp_idx on events_default e_5  (cost=0.15..46.70 rows=1 width=8) (actual time=0.007..0.007 rows=0 loops=1)
                          Index Cond: (event_timestamp >= (now() - '30 days'::interval))
                          Filter: (((event_type)::text = ANY ('{VIEW_PRODUCT,ADD_TO_CART}'::text[])) AND (lower((event_payload ->> 'category'::text)) = 'electronics'::text))
                          Buffers: shared hit=1
        ->  Merge Append  (cost=3.04..52468.81 rows=3589 width=8) (actual time=0.041..0.083 rows=14 loops=1)
              Sort Key: pe.customer_id
              Buffers: shared hit=56
              Subplans Removed: 6
              ->  Index Scan using events_2026_12_customer_id_event_type_event_timestamp_idx on events_2026_12 pe_1  (cost=0.42..15940.90 rows=3580 width=8) (actual time=0.015..0.056 rows=14 loops=1)
                    Index Cond: (((event_type)::text = 'PURCHASE'::text) AND (event_timestamp >= (now() - '14 days'::interval)))
                    Filter: (lower((event_payload ->> 'category'::text)) = 'electronics'::text)
                    Rows Removed by Filter: 33
                    Buffers: shared hit=53
              ->  Index Scan using events_2027_01_customer_id_event_type_event_timestamp_idx on events_2027_01 pe_2  (cost=0.15..9.97 rows=1 width=8) (actual time=0.011..0.011 rows=0 loops=1)
                    Index Cond: (((event_type)::text = 'PURCHASE'::text) AND (event_timestamp >= (now() - '14 days'::interval)))
                    Filter: (lower((event_payload ->> 'category'::text)) = 'electronics'::text)
                    Buffers: shared hit=1
              ->  Index Scan using events_2027_02_customer_id_event_type_event_timestamp_idx on events_2027_02 pe_3  (cost=0.15..9.97 rows=1 width=8) (actual time=0.007..0.007 rows=0 loops=1)
                    Index Cond: (((event_type)::text = 'PURCHASE'::text) AND (event_timestamp >= (now() - '14 days'::interval)))
                    Filter: (lower((event_payload ->> 'category'::text)) = 'electronics'::text)
                    Buffers: shared hit=1
              ->  Index Scan using events_default_customer_id_event_type_event_timestamp_idx on events_default pe_4  (cost=0.15..9.97 rows=1 width=8) (actual time=0.007..0.007 rows=0 loops=1)
                    Index Cond: (((event_type)::text = 'PURCHASE'::text) AND (event_timestamp >= (now() - '14 days'::interval)))
                    Filter: (lower((event_payload ->> 'category'::text)) = 'electronics'::text)
                    Buffers: shared hit=1
Planning:
  Buffers: shared hit=80
Planning Time: 2.116 ms
Execution Time: 1.420 ms
```

### Sequential Scan Baseline Plan (`enable_indexscan = off`, `enable_bitmapscan = off`)
```text
Limit  (cost=7309.70..40085.23 rows=20 width=54) (actual time=89.973..317.803 rows=20 loops=1)
  Buffers: shared hit=8868 read=4346
  ->  Nested Loop Semi Join  (cost=7309.70..10023509.65 rows=6112 width=54) (actual time=89.972..317.792 rows=20 loops=1)
        Join Filter: (c.id = e.customer_id)
        Rows Removed by Join Filter: 2759238
        Buffers: shared hit=8868 read=4346
        ->  Nested Loop Anti Join  (cost=6309.70..722361.99 rows=12224 width=54) (actual time=27.820..50.342 rows=64 loops=1)
              Join Filter: (pe.customer_id = c.id)
              Rows Removed by Join Filter: 237050
              Buffers: shared hit=4512 read=1448
              ->  Gather Merge  (cost=5309.70..6786.38 rows=12679 width=54) (actual time=11.831..16.390 rows=67 loops=1)
                    Workers Planned: 2
                    Workers Launched: 2
                    Buffers: shared hit=3432
                    ->  Sort  (cost=4309.68..4322.89 rows=5283 width=54) (actual time=8.715..8.743 rows=519 loops=3)
                          Sort Key: c.id
                          Sort Method: quicksort  Memory: 786kB
                          Buffers: shared hit=3432
                          Worker 0:  Sort Method: quicksort  Memory: 612kB
                          Worker 1:  Sort Method: quicksort  Memory: 611kB
                          ->  Parallel Seq Scan on customers c  (cost=0.00..3983.00 rows=5283 width=54) (actual time=1.069..7.534 rows=5556 loops=3)
                                Filter: ((consent_email IS TRUE) AND (lower((city)::text) = 'bengaluru'::text))
                                Rows Removed by Filter: 27778
                                Buffers: shared hit=3358
              ->  Materialize  (cost=1000.00..33010.62 rows=3589 width=8) (actual time=0.011..0.344 rows=3538 loops=67)
                    Buffers: shared hit=1080 read=1448
                    ->  Gather  (cost=1000.00..32992.67 rows=3589 width=8) (actual time=0.721..15.305 rows=3617 loops=1)
                          Workers Planned: 2
                          Workers Launched: 2
                          Buffers: shared hit=1080 read=1448
                          ->  Parallel Append  (cost=0.00..31633.77 rows=1501 width=8) (actual time=0.123..11.683 rows=1206 loops=3)
                                Buffers: shared hit=1080 read=1448
                                Subplans Removed: 6
                                ->  Parallel Seq Scan on events_2026_12 pe_1  (cost=0.00..4646.18 rows=2106 width=8) (actual time=0.122..11.590 rows=1206 loops=3)
                                      Filter: (((event_type)::text = 'PURCHASE'::text) AND (event_timestamp >= (now() - '14 days'::interval)) AND (lower((event_payload ->> 'category'::text)) = 'electronics'::text))
                                      Rows Removed by Filter: 42442
                                      Buffers: shared hit=1080 read=1448
                                ->  Parallel Seq Scan on events_2027_01 pe_2  (cost=0.00..12.91 rows=1 width=8) (actual time=0.000..0.001 rows=0 loops=1)
                                      Filter: (((event_type)::text = 'PURCHASE'::text) AND (event_timestamp >= (now() - '14 days'::interval)) AND (lower((event_payload ->> 'category'::text)) = 'electronics'::text))
                                ->  Parallel Seq Scan on events_2027_02 pe_3  (cost=0.00..12.91 rows=1 width=8) (actual time=0.000..0.000 rows=0 loops=1)
                                      Filter: (((event_type)::text = 'PURCHASE'::text) AND (event_timestamp >= (now() - '14 days'::interval)) AND (lower((event_payload ->> 'category'::text)) = 'electronics'::text))
                                ->  Parallel Seq Scan on events_default pe_4  (cost=0.00..12.91 rows=1 width=8) (actual time=0.001..0.001 rows=0 loops=1)
                                      Filter: (((event_type)::text = 'PURCHASE'::text) AND (event_timestamp >= (now() - '14 days'::interval)) AND (lower((event_payload ->> 'category'::text)) = 'electronics'::text))
        ->  Materialize  (cost=1000.00..38054.77 rows=50694 width=8) (actual time=0.010..2.218 rows=43113 loops=64)
              Buffers: shared hit=4356 read=2898
              ->  Gather  (cost=1000.00..37801.30 rows=50694 width=8) (actual time=0.610..49.870 rows=50005 loops=1)
                    Workers Planned: 2
                    Workers Launched: 2
                    Buffers: shared hit=4356 read=2898
                    ->  Parallel Append  (cost=0.00..31731.90 rows=21127 width=8) (actual time=0.108..49.734 rows=16668 loops=3)
                          Buffers: shared hit=4356 read=2898
                          Subplans Removed: 5
                          ->  Parallel Seq Scan on events_2026_11 e_1  (cost=0.00..7584.17 rows=10088 width=8) (actual time=0.103..31.492 rows=7950 loops=3)
                                Filter: (((event_type)::text = ANY ('{VIEW_PRODUCT,ADD_TO_CART}'::text[])) AND (event_timestamp >= (now() - '30 days'::interval)) AND (lower((event_payload ->> 'category'::text)) = 'electronics'::text))
                                Rows Removed by Filter: 75371
                                Buffers: shared hit=1825 read=2898
                          ->  Parallel Seq Scan on events_2026_12 e_2  (cost=0.00..4646.18 rows=15573 width=8) (actual time=0.044..25.759 rows=13078 loops=2)
                                Filter: (((event_type)::text = ANY ('{VIEW_PRODUCT,ADD_TO_CART}'::text[])) AND (event_timestamp >= (now() - '30 days'::interval)) AND (lower((event_payload ->> 'category'::text)) = 'electronics'::text))
                                Rows Removed by Filter: 52394
                                Buffers: shared hit=2531
                          ->  Parallel Seq Scan on events_2027_01 e_3  (cost=0.00..12.91 rows=1 width=8) (actual time=0.002..0.002 rows=0 loops=1)
                                Filter: (((event_type)::text = ANY ('{VIEW_PRODUCT,ADD_TO_CART}'::text[])) AND (event_timestamp >= (now() - '30 days'::interval)) AND (lower((event_payload ->> 'category'::text)) = 'electronics'::text))
                          ->  Parallel Seq Scan on events_2027_02 e_4  (cost=0.00..12.91 rows=1 width=8) (actual time=0.001..0.001 rows=0 loops=1)
                                Filter: (((event_type)::text = ANY ('{VIEW_PRODUCT,ADD_TO_CART}'::text[])) AND (event_timestamp >= (now() - '30 days'::interval)) AND (lower((event_payload ->> 'category'::text)) = 'electronics'::text))
                          ->  Parallel Seq Scan on events_default e_5  (cost=0.00..12.91 rows=1 width=8) (actual time=0.001..0.001 rows=0 loops=1)
                                Filter: (((event_type)::text = ANY ('{VIEW_PRODUCT,ADD_TO_CART}'::text[])) AND (event_timestamp >= (now() - '30 days'::interval)) AND (lower((event_payload ->> 'category'::text)) = 'electronics'::text))
Planning:
  Buffers: shared hit=1606
Planning Time: 10.992 ms
Execution Time: 318.526 ms
```

---

## 3. On-Disk Storage Footprint & Bytes-Per-Row Measurements

| Relation / Archive Layer | Row Count | Heap / Raw Size | Index Size | Total On-Disk Size | Bytes / Row |
|---|---:|---:|---:|---:|---:|
| PostgreSQL `events` (all `10` child partitions) | 1,000,000 | 155,590,656 B (148.38 MiB) | 198,623,232 B (189.42 MiB) | **354,213,888 B (337.8 MiB)** | **354.21 B/event** |
| PostgreSQL `event_dedup_keys` | 1,000,000 | — | — | 117,612,544 B (112.16 MiB) | 471.83 B/event (incl. `events`) |
| PostgreSQL `customers` | 100,000 | 27,549,696 B (26.27 MiB) | 16,187,392 B (15.44 MiB) | 43,737,088 B (41.71 MiB) | 437.37 B/customer |
| DuckDB + ZSTD Parquet Warehouse (`dt=YYYY-MM-DD`) | 11,000,000 | 2,603,035,273 B (2.424 GiB raw JSON) | Columnar stats | **176,568,985 B (168.39 MiB)** | **16.05 B/event** (236.64 B raw JSON) |

---

## 4. Columnar Warehouse & Reverse-ETL Breakdown

- **Total Archived Rows Scored:** `11,000,000` across `487` daily partitions (`dt=YYYY-MM-DD`)
- **OLTP Events Synced in ETL Run:** `1,000,000` (`31184.93 ms`)
- **DuckDB Columnar RFM / ML Scoring Duration:** `1007.9 ms` across `11,000,000` events
- **Customers Reverse-ETL Updated (`buy_score`, `churn_risk`):** `100,000` (`3282.4 ms` via PostgreSQL `UNNEST` array batches)
- **End-to-End Pipeline Duration:** `35509.13 ms`
- **Columnar Storage Compression:** **14.74x** vs raw JSON (`2,603,035,273` B -> `176,568,985` B) vs **22.07x** smaller per row than PostgreSQL `events` heap+indexes!
