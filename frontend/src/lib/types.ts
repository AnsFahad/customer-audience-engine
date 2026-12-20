export type SubsystemStatus = "connected" | "unreachable";

export interface HealthSubsystems {
  database?: { status: SubsystemStatus };
  warehouse?: { mode: "local_parquet" | "snowflake" | string };
  redis?: { status: SubsystemStatus };
  pinot?: { status: SubsystemStatus; ingestion_lag_ms: number | null };
}

export interface HealthResponse {
  status: string;
  app_name: string;
  environment: string;
  database: string;
  subsystems?: HealthSubsystems;
}

export interface SegmentPreviewRequest {
  city?: string | null;
  product_category: string;
  activity_days: number;
  exclude_purchase_days?: number | null;
  require_marketing_consent: boolean;
}

export interface SegmentCustomerSample {
  id: number;
  email: string;
  first_name: string;
  last_name: string;
  city: string | null;
  country: string;
  consent_email: boolean;
  buy_score: string | number;
  churn_risk: string | number;
  scores_updated_at: string | null;
}

export interface SegmentPreviewResponse {
  matching_count: number;
  sample_customers: SegmentCustomerSample[];
  applied_filters: SegmentPreviewRequest;
}

export interface SegmentPreviewResult {
  data: SegmentPreviewResponse;
  cacheStatus: "HIT" | "MISS" | "BYPASS" | string;
  queryTimeMs: string;
}

export interface CampaignCreateRequest {
  name: string;
  description?: string | null;
  segment_rules: SegmentPreviewRequest;
}

export interface CampaignResponse {
  id: number;
  name: string;
  description: string | null;
  status: string;
  segment_rules: SegmentPreviewRequest & Record<string, unknown>;
  audience_count: number;
  created_at: string;
  updated_at: string;
}

export interface CampaignListResponse {
  total_count: number;
  limit: number;
  offset: number;
  next_cursor: number | null;
  campaigns: CampaignResponse[];
}

export interface CampaignAudienceMember {
  customer_id: number;
  email: string;
  first_name: string;
  last_name: string;
  city: string | null;
  country: string;
  matched_at: string;
  status: string;
}

export interface CampaignAudienceListResponse {
  campaign_id: number;
  campaign_name: string;
  total_audience_count: number;
  limit: number;
  offset: number;
  next_cursor: number | null;
  members: CampaignAudienceMember[];
}

export interface RealtimeAudienceCountRequest {
  city?: string | null;
  product_category: string;
  activity_days: number;
  exclude_purchase_days?: number | null;
}

export interface RealtimeAudienceCountResponse {
  estimated_audience: number;
  matching_events: number;
  engine: string;
  algorithm: string;
  pinot_time_used_ms: number;
  num_docs_scanned: number;
  num_entries_scanned_in_filter: number;
}

export interface RealtimeFunnelResponse {
  category: string | null;
  window_minutes: number;
  counts: Record<string, number>;
  conversion_rates: {
    view_to_cart?: number;
    cart_to_purchase?: number;
    view_to_purchase?: number;
    [key: string]: number | undefined;
  };
  ingestion_lag_ms: number | null;
  pinot_time_used_ms: number;
}

export interface WarehouseStatusResponse {
  warehouse_mode: string;
  partition_count: number;
  total_archived_rows: number;
  raw_bytes: number;
  parquet_bytes: number;
  compression_multiplier: number;
  last_scored_at: string | null;
  last_customers_scored: number;
}

export interface WarehouseBatchScoringResponse {
  rows_offloaded: number;
  customers_scored: number;
  compression_ratio: number;
  raw_bytes: number;
  parquet_bytes: number;
  partition_count: number;
  duration_ms: number;
  warehouse_mode: string;
}

export interface CustomerResponse {
  id: number;
  email: string;
  first_name: string;
  last_name: string;
  country: string;
  city: string | null;
  consent_email: boolean;
  consent_sms: boolean;
  buy_score: string | number;
  churn_risk: string | number;
  scores_updated_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface CustomerCreateRequest {
  email: string;
  first_name: string;
  last_name: string;
  country: string;
  city?: string | null;
  consent_email: boolean;
  consent_sms: boolean;
}

export interface CustomerUpdateRequest {
  first_name?: string;
  last_name?: string;
  city?: string | null;
  consent_email?: boolean;
  consent_sms?: boolean;
}

export interface CustomerListResponse {
  total_count: number;
  limit: number;
  offset: number;
  next_cursor: number | null;
  customers: CustomerResponse[];
}

export interface CustomerRFMMetrics {
  customer_id: number;
  name: string;
  email: string;
  city: string | null;
  country: string;
  consent_email: boolean;
  total_events: number;
  total_spend: number;
  last_active_at: string | null;
  recency_days: number | null;
  last_purchase_at: string | null;
  segment_label: string;
}

export interface RFMAnalyticsResponse {
  total_customers: number;
  cohort_breakdown: Record<string, number>;
  total_revenue: number;
  customers: CustomerRFMMetrics[];
}

export type EventType = "VIEW_PRODUCT" | "ADD_TO_CART" | "PURCHASE" | "EMAIL_OPEN";

export interface EventCreateRequest {
  event_key: string;
  customer_id: number;
  event_type: EventType;
  event_timestamp: string;
  monetary_value: number;
  event_payload: Record<string, unknown>;
}

export interface EventResponse {
  id: number;
  event_key: string;
  customer_id: number;
  event_type: string;
  event_timestamp: string;
  monetary_value: string | number;
  event_payload: Record<string, unknown>;
  created_at: string;
}

export interface EventQueuedResponse {
  status: string;
  event_key: string;
  topic: string;
}

export interface ApiKeyResponse {
  id: number;
  label: string;
  kind: "publishable" | "secret" | string;
  key_prefix: string;
  is_active: boolean;
  last_used_at: string | null;
  created_at: string;
  plaintext_key?: string | null;
}

export interface WorkspaceResponse {
  id: number;
  name: string;
  slug: string;
  owner_email: string;
  plan: "sandbox" | "growth" | "enterprise" | string;
  monthly_event_quota: number;
  events_recorded: number;
  customers_total: number;
  campaigns_total: number;
  stripe_checkout_url?: string | null;
}

export interface AuthSessionResponse {
  access_token: string;
  token_type: string;
  workspace: WorkspaceResponse;
  initial_keys?: ApiKeyResponse[];
}

export interface DestinationResponse {
  id: number;
  name: string;
  kind: "webhook" | "slack" | "email_resend" | "meta_capi" | string;
  endpoint_url: string;
  is_active: boolean;
  config: Record<string, unknown>;
  created_at: string;
}

export interface ActivationDeliveryResponse {
  id: number;
  campaign_id: number;
  destination_id: number;
  delivered_count: number;
  suppressed_skipped: number;
  failed_count: number;
  status: string;
  response_summary: string;
  created_at: string;
}

export interface WarehouseJobResponse {
  id: number;
  status: "queued" | "running" | "completed" | "failed" | string;
  emit_outbox: boolean;
  rows_offloaded: number;
  customers_scored: number;
  compression_ratio: number;
  duration_ms: number;
  error_message?: string | null;
  created_at: string;
  completed_at?: string | null;
}
