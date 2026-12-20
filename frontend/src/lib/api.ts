import type {
  ActivationDeliveryResponse,
  ApiKeyResponse,
  AuthSessionResponse,
  CampaignAudienceListResponse,
  CampaignCreateRequest,
  CampaignListResponse,
  CampaignResponse,
  CustomerCreateRequest,
  CustomerListResponse,
  CustomerResponse,
  CustomerUpdateRequest,
  DestinationResponse,
  EventCreateRequest,
  EventQueuedResponse,
  EventResponse,
  HealthResponse,
  RFMAnalyticsResponse,
  RealtimeAudienceCountRequest,
  RealtimeAudienceCountResponse,
  RealtimeFunnelResponse,
  SegmentPreviewRequest,
  SegmentPreviewResponse,
  SegmentPreviewResult,
  WarehouseBatchScoringResponse,
  WarehouseJobResponse,
  WarehouseStatusResponse,
  WorkspaceResponse,
} from "./types";

const API_BASE = "/api/v1";
const JWT_STORAGE_KEY = "pulsestack-jwt";

export function getStoredToken(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(JWT_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setStoredToken(token: string | null): void {
  if (typeof window === "undefined") return;
  try {
    if (token) {
      window.localStorage.setItem(JWT_STORAGE_KEY, token);
    } else {
      window.localStorage.removeItem(JWT_STORAGE_KEY);
    }
  } catch {
    // ignore storage limits
  }
}

export class ApiError extends Error {
  status: number;
  detail: string;

  constructor(status: number, detail: string) {
    super(detail);
    this.status = status;
    this.detail = detail;
  }
}

async function parseErrorDetail(res: Response): Promise<string> {
  try {
    const body = await res.json();
    if (typeof body?.detail === "string") return body.detail;
    if (body?.detail && typeof body.detail === "object" && !Array.isArray(body.detail)) {
      const d = body.detail as Record<string, unknown>;
      if (d.database === "unreachable") return "Database unreachable";
      if (typeof d.error === "string") return d.error;
      if (typeof d.status === "string") return `Cluster ${d.status}`;
    }
    if (Array.isArray(body?.detail) && body.detail[0]?.msg) {
      return `${body.detail[0].loc?.slice(-1)[0] ?? "field"}: ${body.detail[0].msg}`;
    }
    return `${res.status} ${res.statusText}`;
  } catch {
    return `${res.status} ${res.statusText}`;
  }
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const token = getStoredToken();
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init?.headers ?? {}),
    },
    cache: "no-store",
  });
  if (!res.ok) {
    throw new ApiError(res.status, await parseErrorDetail(res));
  }
  if (res.status === 204) {
    return undefined as T;
  }
  return (await res.json()) as T;
}

export const api = {
  getHealth: () => requestJson<HealthResponse>("/health"),

  // Auth, Workspaces & API Keys
  registerWorkspace: (payload: {
    workspace_name: string;
    email: string;
    password: string;
    plan?: "sandbox" | "growth" | "enterprise";
  }) =>
    requestJson<AuthSessionResponse>("/auth/register", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  loginWorkspace: (payload: { email: string; password: string }) =>
    requestJson<AuthSessionResponse>("/auth/login", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  getActiveWorkspace: () => requestJson<WorkspaceResponse>("/auth/me"),

  updateWorkspacePlan: (plan: "sandbox" | "growth" | "enterprise") =>
    requestJson<WorkspaceResponse>("/auth/plan", {
      method: "POST",
      body: JSON.stringify({ plan }),
    }),

  listApiKeys: () => requestJson<ApiKeyResponse[]>("/auth/api-keys"),

  createApiKey: (payload: { label: string; kind: "publishable" | "secret" }) =>
    requestJson<ApiKeyResponse>("/auth/api-keys", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  revokeApiKey: (keyId: number) =>
    requestJson<void>(`/auth/api-keys/${keyId}`, { method: "DELETE" }),

  // Segmentation & Cache
  previewSegment: async (
    payload: SegmentPreviewRequest,
    bypassCache: boolean
  ): Promise<SegmentPreviewResult> => {
    const token = getStoredToken();
    const res = await fetch(
      `${API_BASE}/segments/preview?bypass_cache=${bypassCache ? "true" : "false"}`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(payload),
        cache: "no-store",
      }
    );
    if (!res.ok) {
      throw new ApiError(res.status, await parseErrorDetail(res));
    }
    const data = (await res.json()) as SegmentPreviewResponse;
    return {
      data,
      cacheStatus: res.headers.get("X-Cache") ?? "MISS",
      queryTimeMs: res.headers.get("X-Query-Time-Ms") ?? "—",
    };
  },

  // Campaigns & Outbound Destinations
  createCampaignAsync: (payload: CampaignCreateRequest) =>
    requestJson<CampaignResponse>("/campaigns/async", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  createCampaignSync: (payload: CampaignCreateRequest) =>
    requestJson<CampaignResponse>("/campaigns", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  getCampaign: (campaignId: number) =>
    requestJson<CampaignResponse>(`/campaigns/${campaignId}`),

  listCampaigns: (options?: {
    limit?: number;
    afterId?: number | null;
    status?: string | null;
  }) => {
    const params = new URLSearchParams({ limit: String(options?.limit ?? 20) });
    if (options?.afterId !== undefined && options?.afterId !== null) {
      params.set("after_id", String(options.afterId));
    }
    if (options?.status && options.status !== "ALL") {
      params.set("status", options.status);
    }
    return requestJson<CampaignListResponse>(`/campaigns?${params.toString()}`);
  },

  updateCampaignStatus: (campaignId: number, status: "active" | "paused") =>
    requestJson<CampaignResponse>(`/campaigns/${campaignId}/status`, {
      method: "PATCH",
      body: JSON.stringify({ status }),
    }),

  getCampaignAudience: (campaignId: number, limit = 15, afterId?: number | null) => {
    const params = new URLSearchParams({ limit: String(limit) });
    if (afterId !== undefined && afterId !== null) {
      params.set("after_id", String(afterId));
    }
    return requestJson<CampaignAudienceListResponse>(
      `/campaigns/${campaignId}/audience?${params.toString()}`
    );
  },

  listDestinations: () => requestJson<DestinationResponse[]>("/destinations"),

  createDestination: (payload: {
    name: string;
    kind: "webhook" | "slack" | "email_resend" | "meta_capi";
    endpoint_url: string;
  }) =>
    requestJson<DestinationResponse>("/destinations", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  deleteDestination: (destinationId: number) =>
    requestJson<void>(`/destinations/${destinationId}`, { method: "DELETE" }),

  syncCampaignToDestination: (campaignId: number, destinationId: number) =>
    requestJson<ActivationDeliveryResponse>(`/campaigns/${campaignId}/sync`, {
      method: "POST",
      body: JSON.stringify({ destination_id: destinationId }),
    }),

  listCampaignDeliveries: (campaignId: number) =>
    requestJson<ActivationDeliveryResponse[]>(`/campaigns/${campaignId}/deliveries`),

  // Pinot & Warehouse Analytics
  getRealtimeAudienceCount: (payload: RealtimeAudienceCountRequest) =>
    requestJson<RealtimeAudienceCountResponse>("/analytics/realtime/audience-count", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  getRealtimeFunnel: (category?: string | null, windowMinutes = 1440) => {
    const params = new URLSearchParams({ window_minutes: String(windowMinutes) });
    if (category && category.trim()) {
      params.set("category", category.trim());
    }
    return requestJson<RealtimeFunnelResponse>(
      `/analytics/realtime/funnel?${params.toString()}`
    );
  },

  getWarehouseStatus: () => requestJson<WarehouseStatusResponse>("/analytics/warehouse/status"),

  runWarehouseBatchScoring: (emitOutbox = false) =>
    requestJson<WarehouseBatchScoringResponse>(
      `/analytics/warehouse/run-batch-scoring?emit_outbox=${emitOutbox ? "true" : "false"}`,
      { method: "POST" }
    ),

  runWarehouseBatchScoringAsync: (emitOutbox = false) =>
    requestJson<WarehouseJobResponse>(
      `/analytics/warehouse/run-batch-scoring-async?emit_outbox=${emitOutbox ? "true" : "false"}`,
      { method: "POST" }
    ),

  getWarehouseJob: (jobId: number) =>
    requestJson<WarehouseJobResponse>(`/analytics/warehouse/jobs/${jobId}`),

  // Customers & SDK / Webhook Collection
  listCustomers: (options?: {
    limit?: number;
    afterId?: number | null;
    search?: string | null;
    city?: string | null;
    consentEmail?: boolean | null;
  }) => {
    const params = new URLSearchParams({ limit: String(options?.limit ?? 20) });
    if (options?.afterId !== undefined && options?.afterId !== null) {
      params.set("after_id", String(options.afterId));
    }
    if (options?.search && options.search.trim()) {
      params.set("search", options.search.trim());
    }
    if (options?.city && options.city !== "ALL") {
      params.set("city", options.city);
    }
    if (options?.consentEmail !== undefined && options?.consentEmail !== null) {
      params.set("consent_email", options.consentEmail ? "true" : "false");
    }
    return requestJson<CustomerListResponse>(`/customers?${params.toString()}`);
  },

  createCustomer: (payload: CustomerCreateRequest) =>
    requestJson<CustomerResponse>("/customers", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  updateCustomer: (customerId: number, payload: CustomerUpdateRequest) =>
    requestJson<CustomerResponse>(`/customers/${customerId}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),

  getCustomerEvents: (customerId: number, limit = 50) =>
    requestJson<EventResponse[]>(`/customers/${customerId}/events?limit=${limit}`),

  getRfmAnalytics: (options?: { minSpend?: number; segment?: string; limit?: number }) => {
    const params = new URLSearchParams({ limit: String(options?.limit ?? 25) });
    if (options?.minSpend !== undefined && !Number.isNaN(options.minSpend)) {
      params.set("min_spend", String(options.minSpend));
    }
    if (options?.segment && options.segment !== "ALL") {
      params.set("segment", options.segment);
    }
    return requestJson<RFMAnalyticsResponse>(`/customers/analytics/rfm?${params.toString()}`);
  },

  ingestEventSync: (payload: EventCreateRequest) =>
    requestJson<EventResponse>("/events", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  ingestEventAsync: (payload: EventCreateRequest) =>
    requestJson<EventQueuedResponse>("/events/async", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  collectTrackTest: (apiKey: string, payload: Record<string, unknown>) =>
    requestJson<{
      status: string;
      workspace: string;
      customer_id: number;
      event_id: number;
      event_key: string;
      event_type: string;
    }>("/collect/track", {
      method: "POST",
      headers: { "X-API-Key": apiKey },
      body: JSON.stringify(payload),
    }),

  webhookOrderTest: (apiKey: string, payload: Record<string, unknown>) =>
    requestJson<{
      status: string;
      workspace: string;
      customer_id: number;
      event_id: number;
      event_key: string;
      event_type: string;
    }>("/webhooks/ecommerce", {
      method: "POST",
      headers: { "X-API-Key": apiKey },
      body: JSON.stringify(payload),
    }),
};
