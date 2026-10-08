import axios, { AxiosError, AxiosRequestConfig } from 'axios';
import i18n from './i18n';
import { getAccessToken, refreshSession, getHomeId } from './auth/store';

const BASE = process.env.EXPO_PUBLIC_BACKEND_URL;
export const api = axios.create({
  baseURL: `${BASE}/api`,
  timeout: 30000,
});

// Auth interceptor (Nov 2026): auto-attach Bearer + X-Home-Id from the auth
// store, and transparently refresh on 401. All user-scoped endpoints require
// a valid session — the middleware in the FastAPI backend rejects requests
// without a bearer with 401 and requests without matching home membership
// with 403.
api.interceptors.request.use((cfg) => {
  const at = getAccessToken();
  if (at) {
    cfg.headers = cfg.headers || {};
    (cfg.headers as any).Authorization = `Bearer ${at}`;
    const hid = getHomeId();
    if (hid) (cfg.headers as any)['X-Home-Id'] = hid;
  }
  return cfg;
});

// Automatic retry for transient gateway errors (520/502/503/504) and
// rate-limited responses (429). The 429 case is important for real-device
// release testing: upstream edge rate limiters (Kubernetes ingress, CDN)
// can occasionally reject the first `/auth/apple` request after a cold
// start even though the user did nothing abusive. Without client-side
// retry the user sees "Accesso rifiutato dal server (codice 429)" and
// has to re-tap. We honor the server's `Retry-After` header when present
// and cap the back-off at 4 s so the user never waits more than that.
// Only idempotent-ish endpoints are retried; read-only GETs get 2 retries, writes get 1.
type RetryConfig = AxiosRequestConfig & { _retryCount?: number };
const TRANSIENT_STATUSES = new Set([502, 503, 504, 520, 521, 522, 524]);
const MAX_RETRIES = 3;
const MAX_RETRY_AFTER_MS = 4000;

api.interceptors.response.use(
  (r) => r,
  async (error: AxiosError) => {
    const cfg = (error.config || {}) as RetryConfig & { _authRetried?: boolean };
    const status = error.response?.status;

    // Silent refresh on 401 (once per request).
    // refreshSession() is now module-level single-flight in auth/store.ts:
    // multiple concurrent 401s all coalesce onto the same promise, so the
    // backend receives EXACTLY ONE /api/auth/refresh call per token expiry.
    // This prevents the "second refresh sends already-rotated RT → clearSession()
    // race" that intermittently locked users out after ~1h of inactivity.
    if (status === 401 && !cfg._authRetried && cfg.url && !cfg.url.includes('/auth/')) {
      cfg._authRetried = true;
      const ok = await refreshSession();
      if (ok) {
        const newAt = getAccessToken();
        if (newAt && cfg.headers) (cfg.headers as any).Authorization = `Bearer ${newAt}`;
        return api.request(cfg);
      }
    }

    if (!cfg || cfg._retryCount === undefined) cfg._retryCount = 0;
    const isNetwork = !error.response;
    const transient =
      (status !== undefined && TRANSIENT_STATUSES.has(status)) || isNetwork;
    // 429 is retried with a shorter back-off that honors the server's
    // Retry-After. We never retry 429 on explicit AI-quota endpoints
    // (those encode a user-visible meaning), only on auth + default paths.
    const isAiQuotaUrl = !!cfg.url && (
      cfg.url.includes('/ai-chat') ||
      cfg.url.includes('/ai-vision') ||
      cfg.url.includes('/intelligence/insights/refresh')
    );
    const retryable429 = status === 429 && !isAiQuotaUrl;
    const shouldRetry = transient || retryable429;
    if (shouldRetry && cfg._retryCount < MAX_RETRIES) {
      cfg._retryCount++;
      let delay = 300 + cfg._retryCount * cfg._retryCount * 400;
      if (retryable429) {
        const retryAfterHeader = (error.response?.headers as any)?.['retry-after'];
        const retryAfterS = Number(retryAfterHeader);
        if (!Number.isNaN(retryAfterS) && retryAfterS > 0) {
          delay = Math.min(retryAfterS * 1000, MAX_RETRY_AFTER_MS);
        } else {
          // No explicit hint — brief back-off (edge limiters usually reset
          // on a ~1 s window). Keep it bounded so the user doesn't wait.
          delay = Math.min(600 + cfg._retryCount * 400, MAX_RETRY_AFTER_MS);
        }
      }
      await new Promise((res) => setTimeout(res, delay));
      return api.request(cfg);
    }
    return Promise.reject(error);
  },
);

export type RecurrenceRule = {
  frequency: 'daily' | 'weekly' | 'monthly' | 'yearly' | 'custom_days';
  interval: number;
};

export type ChecklistItem = { id: string; label: string; mandatory: boolean; key?: string | null };

export type TaskCategory = 'cleaning' | 'maintenance';

export type Task = {
  id: string;
  name: string;
  key?: string | null;
  room_id?: string | null;
  appliance_id?: string | null;
  category: TaskCategory;
  icon: string;
  frequency_label: string;
  recurrence: RecurrenceRule;
  estimated_duration_min: number;
  difficulty: 'easy' | 'medium' | 'hard';
  products: string[];
  tools: string[];
  safety_tips: string[];
  checklist: ChecklistItem[];
  notes?: string | null;
  next_due: string;
  last_completed_at?: string | null;
  robot_capability?: 'vacuum' | 'mop' | null;
  execution_mode?: 'manual' | 'robot' | 'both';
  postpone_count?: number | null;
  last_postponed_at?: string | null;
  // Semantic task type (Opzione 2 refactor, June 2026). Orthogonal to
  // `impact` and `category`. Every Task is exactly one of maintenance |
  // routine | inspection.
  task_type?: 'maintenance' | 'routine' | 'inspection' | null;
  auto_generated?: boolean | null;
  // Health score category (June 2026, v4). "core" tasks affect the score
  // when overdue; "optional" tasks never do (piante, siepi, arredo esterno,
  // camino, barbecue, piscina, garage extras).
  impact?: 'core' | 'optional' | null;
  requires?: string[] | null;
  created_at: string;
};

export type Room = { id: string; name: string; icon: string; color: string; key?: string; custom_name?: string | null; created_at: string };

export type Appliance = {
  id: string;
  name: string;
  category_key: string;
  brand?: string | null;
  model?: string | null;
  serial?: string | null;
  room_id?: string | null;
  purchase_date?: string | null;
  warranty_expiry?: string | null;
  manual_base64?: string | null;
  manual_filename?: string | null;
  invoice_base64?: string | null;
  invoice_filename?: string | null;
  photo_base64?: string | null;
  notes?: string | null;
  qr_token?: string;
  created_at: string;
};

export type MaintenanceSuggestion = {
  name_key: string;
  default_name: string;
  recurrence: RecurrenceRule;
  duration: number;
  difficulty: 'easy' | 'medium' | 'hard';
  checklist: string[];
};

// ---------- Smart Suggestions (Opzione 2 refactor, June 2026) ----------
// A Suggestion is a *recommendation* generated by the deterministic rule
// engine. It has no next_due, no notifications, no Health Score impact.
// The user can voluntarily convert it into a Task via
// POST /api/suggestions/{id}/schedule.
export type SuggestionSource = 'algorithm' | 'ai';
export type SuggestionState = 'active' | 'dismissed' | 'scheduled';
export type SuggestionCategory =
  | 'cleaning' | 'maintenance' | 'inspection'
  | 'seasonal' | 'weather' | 'energy' | 'health' | 'safety';
export type SuggestionPriority = 'low' | 'medium' | 'high';

export type Suggestion = {
  id: string;
  source: SuggestionSource;
  key: string;
  title: string;
  body: string;
  category: SuggestionCategory;
  icon: string;
  priority: SuggestionPriority;
  room_id?: string | null;
  appliance_id?: string | null;
  context?: Record<string, any>;
  scheduling_hint?: RecurrenceRule | null;
  /** BLOCCO F — explicit "can be converted into a Task?" flag.
   *  Ephemeral suggestions (air-out, AQI, weather alerts) set this to
   *  false; the CTA "Programma" MUST be hidden for them. Legacy docs
   *  without the field are treated as schedulable=true. */
  schedulable?: boolean;
  state: SuggestionState;
  scheduled_task_id?: string | null;
  created_at: string;
  last_shown_at?: string | null;
  dismissed_at?: string | null;
};

export type TimelineEntry = {
  type: 'completion' | 'scheduled' | 'appliance_added';
  date: string;
  task_id?: string;
  task_name?: string;
  task_key?: string | null;
  task_icon?: string;
  task_category?: 'cleaning' | 'maintenance';
  appliance_id?: string | null;
  appliance_name?: string | null;
  appliance_category_key?: string | null;
  room_id?: string | null;
  notes?: string | null;
  time_spent_min?: number | null;
};

export type Completion = {
  id: string;
  task_id: string;
  completed_at: string;
  time_spent_min?: number | null;
  notes?: string | null;
  photo_base64?: string | null;
  completed_steps: string[];
  mode?: 'manual' | 'robot' | null;
};

export type HouseProfile = 'minimalist' | 'relaxed' | 'balanced' | 'impeccable' | 'relax' | 'premium';
export type DailyPace = 'minimum' | 'light' | 'steady' | 'intense';
export type RobotType = 'none' | 'vacuum' | 'vacuum_mop';

// Legacy → new mapping. Use this whenever the backend returns a legacy value
// so the UI always sees the canonical 4-level identifier.
export function normalizeHouseProfile(p?: string | null): 'minimalist' | 'relaxed' | 'balanced' | 'impeccable' {
  if (p === 'relax') return 'relaxed';
  if (p === 'premium') return 'impeccable';
  if (p === 'minimalist' || p === 'relaxed' || p === 'balanced' || p === 'impeccable') return p;
  return 'balanced';
}

export type Preferences = {
  house_profile: HouseProfile;
  daily_time_budget_min: number;
  daily_pace?: DailyPace | null;
  robot_type?: RobotType | null;
  location?: { lat: number; lon: number; label: string; country_code?: string } | null;
  onboarding_completed: boolean;
  updated_at: string;
  household_size?: number;
  has_pets?: boolean;
  pet_counts?: { cats: number; dogs: number };
  // Home features declared by the user (June 2026). Canonical keys:
  //   plants, garden, hedges, outdoor_furniture, car, fireplace, barbecue,
  //   pool, curtains, sofa_covers.
  home_features?: string[];
};

export type OnboardingApplyPayload = {
  house_profile: HouseProfile;
  daily_time_budget_min?: number;
  daily_pace?: DailyPace;
  robot_type?: RobotType;
  household_size: number;
  pet_counts?: { cats: number; dogs: number };
  has_pets?: boolean;
  room_counts?: Record<string, number>;
  room_keys?: string[];
  appliance_keys: string[];
  /** BLOCCO F — legacy appliance→room mapping (one room per whole
   *  category). Deprecated in favour of `appliance_instances` when the
   *  user has multiple instances of the same category. Kept for BC. */
  appliance_rooms?: Record<string, string>;
  /** NEO iter 44 — multi-instance appliance model. When set, drives
   *  `appliance_instances` interpretation. */
  appliance_counts?: Record<string, number>;
  appliance_instances?: Array<{
    category_key: string;
    index: number;
    room_key?: string;
    last_maintenance_choice?: 'recent' | 'never' | 'date' | 'skip';
    last_maintenance_date?: string;   // ISO-8601 when choice='date'
  }>;
  // Home features (June 2026, "Racconta la tua casa"). Optional; empty
  // list = no extras declared.
  home_features?: string[];
  // HomeTPM 1.1 (Oct 2026) — household composition.
  adults_count?: number;
  children_count?: number;
  children_age_bands?: string[];
  language?: string;
  location?: { lat: number; lon: number; label: string; country_code?: string } | null;
};

export type HealthReason = { key: string; n?: number };
export type HealthStatus = "learning" | "healthy" | "attention" | "critical";
export type HealthBreakdown = {
  // v5: `score` is nullable when the home is still "learning".
  score: number | null;
  score_null?: boolean;
  status?: HealthStatus;
  version?: string;
  // v4 compat — kept so old builds don't crash. New UI must NOT render these.
  weights?: { cleaning: number | null; maintenance: number | null; consistency: number | null };
  breakdown: {
    // v5 fields
    overdue?: {
      penalty: number;
      cap: number;
      deep_neglect_bump: number;
      count: number;
      by_severity: { "1d": number; "2_4d": number; "5_7d": number; "8_14d": number; "15plus": number };
    };
    insights?: {
      penalty: number;
      cap: number;
      count: number;
      by_priority: { high: number; medium: number; low: number };
      suppressed_by_overdue: number;
    };
    excluded?: Record<string, number>;
    // v4 compat (drained — always 0 in v5)
    cleaning?: { score: number; overdue: number; count: number };
    maintenance?: { score: number; overdue: number; count: number; defined: boolean };
    consistency?: { score: number; streak: number; completions_30d: number; expected_30d?: number };
  };
  reasons_up: HealthReason[];
  reasons_down: HealthReason[];
  tips: string[];
  is_new_user?: boolean;
};

export type Dashboard = {
  today: Task[];
  upcoming: Task[];
  overdue: Task[];
  counts: { today: number; upcoming: number; overdue: number; total_tasks: number; completed_last_7_days: number };
  // v5: nullable while learning.
  health_score: number | null;
  health_score_null?: boolean;
  health_status?: HealthStatus;
  is_new_user?: boolean;
  completion_pct: number;
};

export type Stats = {
  completed_last_30_days: number;
  completed_last_7_days: number;
  home_health_score: number | null;
  home_health_score_null?: boolean;
  home_health_status?: HealthStatus;
  is_new_user?: boolean;
};

export const HomeTPM = {
  dashboard: () => api.get<Dashboard>('/dashboard').then(r => r.data),
  healthScore: () => api.get<HealthBreakdown>('/health-score').then(r => r.data),
  stats: () => api.get<Stats>('/stats').then(r => r.data),
  // AI monthly quota (Sept 2026). Available to any authenticated user;
  // the server returns { tier, used, limit, remaining, reset_at, period }.
  // Callers show a discrete progress hint in the AI/settings area.
  aiQuota: () => api.get<{
    tier: 'free' | 'premium' | 'lifetime' | 'family' | 'business';
    used: number;
    limit: number;
    remaining: number;
    reset_at: string;    // ISO 8601 (first of next month, UTC)
    period: string;      // 'YYYY-MM'
  }>('/ai/quota').then(r => r.data),
  rooms: () => api.get<Room[]>('/rooms').then(r => r.data),
  createRoom: (data: Partial<Room>) => api.post<Room>('/rooms', data).then(r => r.data),
  updateRoom: (id: string, data: Partial<Room>) => api.patch<Room>(`/rooms/${id}`, data).then(r => r.data),
  deleteRoom: (id: string) => api.delete(`/rooms/${id}`),
  tasks: (opts?: { room_id?: string; appliance_id?: string; category?: string }) =>
    api.get<Task[]>('/tasks', { params: opts || {} }).then(r => r.data),
  task: (id: string) => api.get<Task>(`/tasks/${id}`).then(r => r.data),
  createTask: (data: any) => api.post<Task>('/tasks', data).then(r => r.data),
  updateTask: (id: string, data: any) => api.patch<Task>(`/tasks/${id}`, data).then(r => r.data),
  deleteTask: (id: string) => api.delete(`/tasks/${id}`),
  postponeTask: (id: string, payload: { days?: number; until?: string }) =>
    api.post<Task>(`/tasks/${id}/postpone`, payload).then(r => r.data),

  // Smart Suggestions (Opzione 2 · BLOCCO D · June 2026).
  // Deterministic rule-engine driven. Never invokes an LLM.
  // - `refreshSuggestions` runs the engine + persists dedup/cooldown-filtered drafts.
  // - `listSuggestions` reads the current persisted state (no engine run).
  // - `dismissSuggestion` marks a suggestion dismissed; the engine will
  //    not re-suggest the same key until `dismiss_cooldown_days` elapses.
  refreshSuggestions: () =>
    api.post<{ engine: any; suggestions: Suggestion[] }>('/suggestions/refresh').then(r => r.data),
  listSuggestions: (state: SuggestionState | 'all' = 'active', limit: number = 40) =>
    api.get<{ suggestions: Suggestion[] }>('/suggestions', { params: { state, limit } }).then(r => r.data),
  dismissSuggestion: (id: string) =>
    api.post<{ ok: boolean; id: string; state: SuggestionState }>(`/suggestions/${id}/dismiss`).then(r => r.data),
  scheduleSuggestion: (
    id: string,
    body?: {
      recurrence?: RecurrenceRule;
      task_type?: 'maintenance' | 'routine' | 'inspection';
      impact?: 'core' | 'optional';
      estimated_duration_min?: number;
    },
  ) => api.post<{ task: Task; suggestion: Suggestion; created: boolean }>(`/suggestions/${id}/schedule`, body || {}).then(r => r.data),

  appliances: (room_id?: string) => api.get<Appliance[]>('/appliances', { params: room_id ? { room_id } : {} }).then(r => r.data),
  appliance: (id: string) => api.get<Appliance>(`/appliances/${id}`).then(r => r.data),
  createAppliance: (data: any) => api.post<Appliance>('/appliances', data).then(r => r.data),
  updateAppliance: (id: string, data: any) => api.patch<Appliance>(`/appliances/${id}`, data).then(r => r.data),
  deleteAppliance: (id: string) => api.delete(`/appliances/${id}`),
  maintenanceSuggestions: (category_key: string) =>
    api.get<{ category_key: string; suggestions: MaintenanceSuggestion[] }>(`/maintenance-suggestions/${category_key}`).then(r => r.data),
  applySuggestions: (appId: string, indices: number[], last_done?: Record<string, string | null>) =>
    api.post<{ created_task_ids: string[]; count: number }>(`/appliances/${appId}/apply-suggestions`, { indices, last_done }).then(r => r.data),
  applianceByQr: (token: string) => api.get<Appliance>(`/appliances/by-qr/${token}`).then(r => r.data),
  regenerateQr: (appId: string) => api.post<{ qr_token: string }>(`/appliances/${appId}/qr/regenerate`).then(r => r.data),
  timeline: (opts?: { days_past?: number; days_future?: number; limit?: number }) =>
    api.get<TimelineEntry[]>('/timeline', { params: opts || {} }).then(r => r.data),
  completions: (task_id?: string) => api.get<Completion[]>('/completions', { params: task_id ? { task_id } : {} }).then(r => r.data),
  complete: (data: any) => api.post<Completion>('/completions', data).then(r => r.data),
  aiTips: (payload: { task_id?: string; task_name?: string; context?: string; floor_type?: string; language?: string }) =>
    api.post('/ai/tips', { ...payload, language: payload.language || i18n.language || 'en' }).then(r => r.data),
  floorRec: (t: string) => api.get(`/floor-recommendations/${t}`).then(r => r.data),
  resetDemo: () => api.post<{ ok: boolean; deleted?: Record<string, number>; reseeded?: boolean }>('/admin/reset-demo').then(r => r.data),
  resetHome: () => api.post<{ ok: boolean; deleted?: Record<string, number>; reseeded: false }>('/account/reset-home').then(r => r.data),
  preferences: () => api.get<Preferences>('/preferences').then(r => r.data),
  updatePreferences: (data: Partial<Preferences>) => api.put<Preferences>('/preferences', data).then(r => r.data),
  rescaleRecurrence: (house_profile: HouseProfile) =>
    api.post<{ ok: boolean; changed: number }>('/preferences/rescale-recurrence', { house_profile }).then(r => r.data),
  regeneratePlan: () =>
    api.post<{
      ok: boolean;
      deleted_auto: number;
      preserved_manual: number;
      room_tasks_created: number;
      appliance_tasks_created: number;
      total_tasks_created: number;
    }>('/plan/regenerate').then(r => r.data),
  applyOnboarding: (data: OnboardingApplyPayload) =>
    api.post<{ ok: boolean; preferences: Preferences; tasks_count: number; appliances_count: number }>('/onboarding/apply', data).then(r => r.data),
  skipOnboarding: () => api.post<{ ok: boolean }>('/onboarding/skip').then(r => r.data),
  // Appliance smart-input catalog (June 2026)
  applianceBrands: (category_key: string) =>
    api.get<{ category_key: string; brands: string[] }>(`/appliance-brands/${category_key}`).then(r => r.data.brands),
  applianceModels: (category_key: string, brand?: string) =>
    api.get<{ models: string[] }>(`/appliance-models/${category_key}`, { params: brand ? { brand } : {} }).then(r => r.data.models),
  applianceCategories: () =>
    api.get<{ categories: { key: string; shortcut: boolean; group: string }[] }>('/appliance-categories')
      .then(r => r.data.categories)
      .catch(() => [
        { key: 'ac', shortcut: true, group: 'climate' }, { key: 'washer', shortcut: true, group: 'laundry' },
        { key: 'dryer', shortcut: true, group: 'laundry' }, { key: 'fridge', shortcut: true, group: 'kitchen' },
        { key: 'oven', shortcut: true, group: 'kitchen' }, { key: 'dishwasher', shortcut: true, group: 'kitchen' },
        { key: 'coffee', shortcut: true, group: 'kitchen' }, { key: 'robot_vacuum', shortcut: true, group: 'cleaning' },
        { key: 'tv', shortcut: true, group: 'living' }, { key: 'boiler', shortcut: true, group: 'climate' },
        { key: 'microwave', shortcut: true, group: 'kitchen' }, { key: 'hood', shortcut: true, group: 'kitchen' },
        { key: 'air_purifier', shortcut: false, group: 'climate' }, { key: 'humidifier', shortcut: false, group: 'climate' },
        { key: 'dehumidifier', shortcut: false, group: 'climate' }, { key: 'fan', shortcut: false, group: 'climate' },
      ]),

  // Insights timeseries
  insightsTimeseries: (period: '7d' | '30d' | '1y') =>
    api.get<InsightsTimeseries>('/insights/timeseries', { params: { period } }).then(r => r.data),
  // Learning signals (Statistics V2 · Nov 2026). Half-open [from, to) UTC
  // window; counters are exact and never fabricated. See
  // backend/server.py @ GET /api/insights/learning.
  insightsLearning: (period: '7d' | '30d' | '1y') =>
    api.get<InsightsLearning>('/insights/learning', { params: { period } }).then(r => r.data),
  // Room presets — used by Room Detail "Suggested" section
  roomPresets: (room_key: string) =>
    api.get<{ presets: RoomPreset[] }>(`/room-presets/${room_key}`).then(r => r.data.presets),
  addPresetToRoom: (room_id: string, key: string) =>
    api.post<Task>(`/rooms/${room_id}/add-preset`, { key }).then(r => r.data),
  // Weather + AI (Block 8 — June 2026)
  weather: (lat?: number, lon?: number, lang: string = 'en') =>
    api.get<WeatherPayload>('/weather', { params: { lat, lon, lang } }).then(r => r.data),
  weatherSearch: (q: string, lang: string = 'en') =>
    api.get<{ results: GeoResult[] }>('/weather/search', { params: { q, lang } }).then(r => r.data.results),
  aiDailyAdvice: (language: string = 'en') =>
    api.get<AiDailyAdviceResponse>('/ai/daily-advice', { params: { language } }).then(r => r.data),
  aiDailyAdviceRefresh: (language: string = 'en') =>
    api.post<AiDailyAdviceResponse>('/ai/daily-advice/refresh', { language }).then(r => r.data),
  aiAdviceDismiss: (tip_id: string) =>
    api.post<{ ok: boolean }>(`/ai/advice/${tip_id}/dismiss`).then(r => r.data),
  aiAdviceSave: (tip_id: string, saved: boolean = true) =>
    api.post<{ ok: boolean; saved: boolean }>(`/ai/advice/${tip_id}/save`, { saved }).then(r => r.data),
  aiAdviceSaved: () =>
    api.get<{ tips: AiTip[] }>('/ai/advice/saved').then(r => r.data),
  userExport: () =>
    api.get<Record<string, any>>('/user/export').then(r => r.data),
  userDeleteAccount: () =>
    api.delete<{ ok: boolean }>('/user/account', { data: { confirm: true } }).then(r => r.data),

  aiVisionAnalyzeAppliance: (image_base64: string, language?: string) =>
    api.post<VisionApplianceResult>('/ai/vision/analyze-appliance', { image_base64, language }, {
      // Vision responses can be slow with big images — 45s tolerance.
      timeout: 45000,
    }).then(r => r.data),
  aiVisionLookupBarcode: (code: string, symbology?: string, language?: string) =>
    api.post<VisionApplianceResult & { code: string; symbology: string }>(
      '/ai/vision/lookup-barcode',
      { code, symbology, language },
      { timeout: 30000 },
    ).then(r => r.data),

  // ---- Appliance AI Vision enrichment (Phase 4 · HomeTPM 1.1, Nov 2026) ----
  // Preview = read-only diff. Apply = user-confirmed, null-protected write
  // on the SAME appliance record. Preserves id, qr_token, room, tasks,
  // timeline and maintenance history.
  applianceVisionPreview: (app_id: string, image_base64: string, language?: string) =>
    api.post<ApplianceVisionPreview>(
      `/appliances/${app_id}/ai-vision/preview`,
      { image_base64, language },
      { timeout: 45000 },
    ).then(r => r.data),
  applianceVisionApply: (
    app_id: string,
    fields: Partial<Record<ApplianceVisionField, string>>,
    accept_conflicts?: ApplianceVisionField[],
  ) =>
    api.post<ApplianceVisionApplyResult>(
      `/appliances/${app_id}/ai-vision/apply`,
      { fields, accept_conflicts: accept_conflicts || [] },
    ).then(r => r.data),

  // Consumables (filters, detergents, batteries…)
  consumables: (opts?: { appliance_id?: string; low_only?: boolean }) =>
    api.get<Consumable[]>('/consumables', { params: opts }).then(r => r.data),
  createConsumable: (body: Partial<Consumable> & { name: string }) =>
    api.post<Consumable>('/consumables', body).then(r => r.data),
  updateConsumable: (id: string, body: Partial<Consumable>) =>
    api.patch<Consumable>(`/consumables/${id}`, body).then(r => r.data),
  deleteConsumable: (id: string) =>
    api.delete<{ ok: boolean }>(`/consumables/${id}`).then(r => r.data),
  refillConsumable: (id: string, add: number = 1) =>
    api.post<Consumable>(`/consumables/${id}/refill`, { add }).then(r => r.data),
  consumeConsumable: (id: string, n: number = 1) =>
    api.post<Consumable>(`/consumables/${id}/consume`, { n }).then(r => r.data),
  aiChatHistory: (session_id?: string) =>
    api.get<{ session_id: string | null; messages: AiChatMsg[] }>('/ai/chat/history', { params: session_id ? { session_id } : {} }).then(r => r.data),
  aiChatNewSession: () =>
    api.post<{ session_id: string }>('/ai/chat/new-session').then(r => r.data),
  aiChatSessions: (limit: number = 40) =>
    api.get<{ sessions: Array<{ session_id: string; title: string; message_count: number; created_at: string; updated_at: string }> }>(
      '/ai/chat/sessions',
      { params: { limit } },
    ).then(r => r.data.sessions),
  aiChatDeleteSession: (session_id: string) =>
    api.delete<{ ok: boolean; deleted: number }>(`/ai/chat/sessions/${session_id}`).then(r => r.data),
  // FASE 6.2 — server-side reconciliation. Client passes app_user_id only.
  subscriptionRcSync: (app_user_id: string) =>
    api.post<any>('/subscription/rc-sync', { app_user_id }).then(r => r.data),
  aiChat: (message: string, session_id?: string, language: string = 'en') =>
    api.post<{ session_id: string; reply: string }>('/ai/chat', { message, session_id, language }, {
      // Chat can be slow when weather+LLM chain runs; give it enough headroom
      // so a 20-25s reply doesn't manifest as a generic axios timeout.
      timeout: 60000,
    }).then(r => r.data),
  // Premium subscription (Block 9 — August 2026)
  subscriptionStatus: () =>
    api.get<SubscriptionStatus>('/subscription/status').then(r => r.data),
  subscriptionDevToggle: (opts: { premium?: boolean; tier?: SubscriptionTier }) =>
    api.post<SubscriptionStatus>('/subscription/dev-toggle', opts).then(r => r.data),

  // ---- House type visual (2026 pivot from Digital Twin) ------------
  // The current user's chosen house typology (monolocale, bilocale, etc.)
  // drives which Hero image is shown on the "La tua casa" tab. It has
  // NO relation to the real rooms configured by the user — those are
  // still returned by `rooms()` above and drive all business logic.
  houseType: () =>
    api.get<{ house_type: string | null }>('/user/house-type').then(r => r.data.house_type),
  updateHouseType: (house_type: string) =>
    api.put<{ house_type: string }>('/user/house-type', { house_type }).then(r => r.data.house_type),

  // ---- Home Intelligence (Phase 3 · HomeTPM 1.1, Nov 2026) ----------
  // Deterministic-first engine with carefully-gated AI reasoning. All
  // calls are tenant-scoped by home_id on the backend; the client just
  // calls these — no home_id is ever sent from the client.
  //
  // Phase 2 (HARDENING PASS 3, Jun 2026) — "Casa Oggi" / Daily Home Action.
  // Single-slot deterministic resolver backing the new Home surface.
  // See /app/memory/HARDENING_PASS_3_REPORT.md § PART II.
  homeToday: () =>
    api.get<DailyAction>('/home/today').then(r => r.data),

  intelligenceInsights: (state: 'active' | 'answered' | 'dismissed' | 'snoozed' = 'active', limit = 20) =>
    api.get<{
      insights: HomeInsight[];
      primary: HomeInsight | null;
      secondary: HomeInsight[];
      hero_state: HeroState;
      state: string;
    }>('/intelligence/insights', { params: { state, limit } }).then(r => r.data),
  intelligenceRefresh: () =>
    api.post<{
      counters: { created: number; refreshed: number; skipped: number };
      candidates: number;
      fingerprint: string;
      gate: { allowed: boolean; reason: string; ai_outcome: string };
      ai_calls_today: number;
    }>('/intelligence/insights/refresh', {}, { timeout: 25000 }).then(r => r.data),
  intelligenceAnswer: (id: string, choice: 'yes' | 'no' | 'dont_remember' | 'later' | 'ok', followup?: Record<string, any>) =>
    api.post<{ insight: HomeInsight }>(`/intelligence/insights/${id}/answer`, { choice, followup }).then(r => r.data.insight),
  intelligenceDismiss: (id: string) =>
    api.post<{ insight: HomeInsight }>(`/intelligence/insights/${id}/dismiss`).then(r => r.data.insight),
  intelligenceState: () =>
    api.get<{
      last_fingerprint: string | null;
      last_ai_eval_at: string | null;
      last_ai_outcome: string | null;
      last_gate_reason: string | null;
      fingerprint_version: string | null;
      ai_calls_today: number;
      ai_cap_per_day: number;
    }>('/intelligence/state').then(r => r.data),
  intelligenceConfig: () =>
    api.get<{
      enabled: boolean;
      max_ai_insights_per_home_per_day: number;
      min_hours_between_ai_evaluations: number;
      max_candidates_per_ai_call: number;
      max_active_insights_per_home: number;
      fingerprint_version: string;
    }>('/intelligence/config').then(r => r.data),

  // B7 — Progressive Home Knowledge (June 2026).
  householdContextList: () =>
    api.get<{ fields: HouseholdContextField[] }>('/household-context').then(r => r.data),
  householdContextAnswer: (fieldKey: HouseholdFieldKey, value: any) =>
    api.post<HouseholdContextField>(`/household-context/${fieldKey}`, { action: 'answer', value }).then(r => r.data),
  householdContextDecline: (fieldKey: HouseholdFieldKey) =>
    api.post<HouseholdContextField>(`/household-context/${fieldKey}`, { action: 'decline' }).then(r => r.data),
  householdContextClear: (fieldKey: HouseholdFieldKey) =>
    api.delete<{ field_key: string; state: string }>(`/household-context/${fieldKey}`).then(r => r.data),
};

// B7 types
export type HouseholdFieldKey =
  | 'most_used_room_id'
  | 'outdoor_spaces'
  | 'daytime_home_presence'
  | 'winter_target_temp'
  | 'home_ventilation_habit'
  | 'heating_type';
export type HouseholdFieldState = 'unknown' | 'answered' | 'declined' | 'cleared';
export type HouseholdContextField = {
  field_key: HouseholdFieldKey;
  display_name: string;
  value: any;
  display_value: string;
  state: HouseholdFieldState;
  last_answered_at: string | null;
};

// ---- Home Intelligence types (Phase 3) ----
export type ApplianceVisionField = 'brand' | 'model' | 'category_key' | 'name';
export type ApplianceVisionAction =
  | 'fill'
  | 'fill_low_confidence'
  | 'conflict'
  | 'conflict_low_confidence'
  | 'match'
  | 'skip';
export type ApplianceVisionFieldDiff = {
  action: ApplianceVisionAction;
  existing_value: string | null;
  detected_value: string | null;
  confidence: number;
};
export type ApplianceVisionPreview = {
  appliance_id: string;
  detected: boolean;
  confidence: number;
  fields: Partial<Record<ApplianceVisionField, ApplianceVisionFieldDiff>>;
  hints: string[];
  preserves: { id: string; qr_token?: string; room_id?: string | null; created_at?: string | null };
};
export type ApplianceVisionApplyResult = {
  applied: boolean;
  appliance_id: string;
  updated_fields: ApplianceVisionField[];
  rejected: Partial<Record<ApplianceVisionField, 'empty_value' | 'conflict_not_accepted'>>;
  preserved: { id: string; qr_token?: string; room_id?: string | null; created_at?: string | null };
  appliance?: Appliance;
};
export type HeroState = 'calm' | 'maintenance' | 'attention' | 'observation' | 'question';

// HARDENING PASS 3 (Jun 2026) · Phase 2 — Casa Oggi types.
export type DailyFamily =
  | 'safety' | 'important_maintenance' | 'weather' | 'quick_action'
  | 'check' | 'optimize' | 'progressive_knowledge' | 'discover' | 'nothing';

export type DailyActionCtaType =
  | 'open_task' | 'open_appliance' | 'open_insight'
  | 'open_intelligence' | 'open_knowledge_question'
  | 'answer_question' | 'none';

export type DailyAction = {
  family: DailyFamily;
  priority_rank: number;
  reason_code: string;
  title: string;
  subtitle: string;
  cta_label: string;
  cta_action: { type: DailyActionCtaType; target_id: string | null };
  duration_min: number | null;
  source_task_id: string | null;
  /** i18n PRIMARY ROUTING (Jun 2026) — stable preset key for the task
   * whose human name is embedded in `subtitle`. When present, the UI
   * should re-resolve the localized task name from
   * `presets.tasks.<key>.name` or `presets.maintenance.<key>.name`
   * BEFORE composing the subtitle so EN preset labels never leak
   * into the IT UI. Falls back to `dynamicLocalization` otherwise. */
  source_task_key?: string | null;
  source_insight_id: string | null;
  source_appliance_id: string | null;
};

export type HomeInsightType =
  | 'maintenance_question'
  | 'missing_information'
  | 'seasonal_preparation'
  | 'schedule_suggestion'
  | 'frequency_review'
  | 'appliance_enrichment'
  | 'home_observation';
export type HomeInsightPriority = 'low' | 'medium' | 'high';
export type HomeInsightState = 'active' | 'answered' | 'dismissed' | 'snoozed' | 'expired';
export type HomeInsightSource = 'rule' | 'ai';
export type HomeInsightAnswerChoice = 'yes' | 'no' | 'dont_remember' | 'later' | 'ok';
export type HomeInsight = {
  id: string;
  home_id: string;
  user_id?: string;
  identity?: string;
  type: HomeInsightType;
  reason_code: string;
  priority: HomeInsightPriority;
  state: HomeInsightState;
  source: HomeInsightSource;
  title_key: string;                                  // '' when source=ai
  body_key: string;                                   // '' when source=ai
  body_vars?: Record<string, any> & {
    ai_title?: string;                                // populated when source=ai
    ai_body?: string;
  };
  recommended_action?: null | {
    type?: 'ask_user' | 'propose_frequency_change' | 'ai_vision_enrichment' | 'info_only';
    options?: HomeInsightAnswerChoice[];
    task_id?: string | null;
    appliance_id?: string | null;
  };
  appliance_id?: string | null;
  room_id?: string | null;
  task_id?: string | null;
  context_snapshot?: Record<string, any> | null;
  cooldown_days?: number;
  created_at?: string;
  updated_at?: string;
  expires_at?: string | null;
  answered_at?: string | null;
  dismissed_at?: string | null;
  snoozed_until?: string | null;
};

export type SubscriptionTier = 'free' | 'premium' | 'lifetime' | 'family' | 'business';

export type Consumable = {
  id: string;
  name: string;
  category: 'filter' | 'detergent' | 'battery' | 'cartridge' | 'bag' | 'bulb' | 'cleaner' | 'descaler' | 'cloth' | 'sponge' | 'other' | string;
  appliance_id?: string | null;
  room_id?: string | null;
  quantity: number;
  unit: 'piece' | 'pack' | 'bottle' | 'roll' | 'kg' | 'g' | 'l' | 'ml' | string;
  threshold_low: number;
  refill_frequency_days?: number | null;
  notes?: string | null;
  low_stock?: boolean;
  last_refilled_at?: string | null;
  next_due_at?: string | null;
  created_at?: string;
  updated_at?: string;
};

// Result envelope shared by /ai/vision/analyze-appliance and
// /ai/vision/lookup-barcode. When detected=false the caller should
// keep the manual-entry form pre-filled with whatever hints came back.
export type VisionApplianceResult = {
  detected: boolean;
  category: string;
  brand: string;
  model: string;
  name_suggestion: string;
  confidence: number;      // 0..1
  hints: string[];
};

export type SubscriptionStatus = {
  tier: SubscriptionTier;
  plan: 'free' | 'premium';        // legacy alias
  is_premium: boolean;              // legacy alias
  platform: 'ios' | 'android' | 'manual' | 'trial' | 'dev' | null;
  store?: string | null;
  environment?: string | null;
  product_id?: string | null;
  /** Product ID scheduled for the NEXT renewal. Differs from product_id
   *  when the user has scheduled a monthly↔annual switch. `null` (or equal
   *  to product_id) means the current plan simply renews as-is. */
  auto_renew_product_id?: string | null;
  started_at: string | null;
  expires_at: string | null;
  will_renew?: boolean;
  source?: 'revenuecat' | 'dev' | 'default';
  app_user_id?: string | null;
  features: Record<string, boolean>;
  tier_hierarchy?: Record<string, number>;
  feature_matrix?: Record<string, SubscriptionTier>;
};

export type GeoResult = {
  name: string; lat: number; lon: number;
  country?: string; country_code?: string;
  admin1?: string; admin2?: string; timezone?: string;
};

export type WeatherCurrent = {
  time?: string; temp: number; feels_like: number; humidity: number;
  precip: number; wind_kmh: number; wind_deg: number; code: number; is_day: boolean;
};

export type WeatherDaily = {
  date: string; tmax: number; tmin: number; precip_mm: number;
  precip_prob: number; code: number; uv_index_max: number;
  sunrise: string; sunset: string;
};

export type WeatherHourly = {
  time: string; temp: number; precip: number; precip_prob: number; code: number;
};

export type WeatherAir = {
  pm2_5?: number | null; pm10?: number | null;
  aqi_eu?: number | null; aqi_us?: number | null;
  ozone?: number | null; uv_index?: number | null;
};

export type WeatherPayload = {
  current: WeatherCurrent;
  hourly: WeatherHourly[];
  daily: WeatherDaily[];
  air: WeatherAir;
  timezone: string;
  timezone_abbreviation: string;
};

export type AiTip = {
  tip_id?: string;
  title: string; body: string;
  category: 'weather' | 'maintenance' | 'energy' | 'health' | 'safety' | string;
  priority: 'low' | 'medium' | 'high';
  icon: string;
  saved?: boolean;
  saved_at?: string | null;
};

export type AiDailyAdviceResponse = {
  tips: AiTip[];
  weather_available: boolean;
  language: string;
  generated_at: string | null;
  last_refresh_at: string | null;
};

export type AiChatMsg = {
  id: string; session_id: string;
  role: 'user' | 'assistant'; content: string;
  created_at: string;
};

export type RoomPreset = {
  key: string;
  name: string;
  category: string;
  icon: string;
  estimated_duration_min: number;
  difficulty: 'easy' | 'medium' | 'hard';
  robot_capability?: 'vacuum' | 'mop' | null;
  checklist: { key?: string; label: string; mandatory: boolean }[];
};

export type InsightsTimeseries = {
  period: '7d' | '30d' | '1y';
  bucket_size_days: number;
  buckets: { date: string; completions: number; minutes: number }[];
  streak_current: number;
  streak_best: number;
  top_rooms: { room_id: string; name: string; key?: string | null; completions: number }[];
  attention_rooms: { room_id: string; name: string; key?: string | null; overdue: number }[];
  totals: { completions: number; minutes: number; active_days: number };
};

// Statistics V2 — Learning signals (Nov 2026). Contract defined by
// backend/server.py @ GET /api/insights/learning. Every counter is a
// precise count with `exact: true`; we never fabricate a percentage.
export type InsightsLearningCounter = {
  count: number;
  exact: boolean;
  method?: string;
  note?: string;
};
export type InsightsLearning = {
  period: '7d' | '30d' | '1y';
  from: string;    // ISO 8601, inclusive
  to: string;      // ISO 8601, exclusive
  learning: {
    knowledge_answered:    InsightsLearningCounter;
    insights_answered:     InsightsLearningCounter;
    insights_dismissed:    InsightsLearningCounter;
    suggestions_scheduled: InsightsLearningCounter;
    appliances_enriched:   InsightsLearningCounter;
  };
  upcoming: {
    warranty_upcoming_60d: InsightsLearningCounter & { scope: string; window_days: number };
  };
};

// Translate a preset appliance-category key (e.g. "robot_vacuum") to a localized label.
export function translateApplianceCategory(categoryKey: string | undefined | null): string {
  if (!categoryKey) return '';
  return i18n.t(`appliance.categories.${categoryKey}`, { defaultValue: categoryKey });
}

// Compute the best display name for an appliance:
//   1. If the user set a custom name that differs from the raw category_key,   → use it verbatim
//   2. Else if brand+model are known                                            → "Brand Model"
//   3. Else if brand alone is known                                             → "Category · Brand"
//   4. Else                                                                     → translated category (+ numeric suffix if present)
//
// Multi-instance handling (June 2026 fix): the onboarding backend stores
//   name = `${cat_key}${suffix}` for multi-instance appliances (e.g. "ac 1",
//   "tv 2"). We must never let these raw category-prefixed names reach the UI
//   — instead we detect the pattern and localise the base while preserving
//   the numeric suffix. Backend UUIDs and category_keys are untouched.
export function getApplianceDisplayName(a: Pick<Appliance, 'name' | 'category_key' | 'brand' | 'model'>): string {
  if (!a) return '';
  const brand = (a.brand || '').trim();
  const model = (a.model || '').trim();
  const rawName = (a.name || '').trim();
  const cat = (a.category_key || '').trim();

  // Detect onboarding-generated names: either `${cat}` or `${cat} N` (multi-instance).
  // We treat any of these as "no user-authored name" and localise the category.
  const looksLikeCategoryOrIndexed = !!rawName && !!cat && (
    rawName === cat ||
    new RegExp('^' + cat.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*\\d+$').test(rawName)
  );
  const hasCustomName = !!rawName && !looksLikeCategoryOrIndexed;

  if (brand && model) return `${brand} ${model}`.trim();
  if (hasCustomName) return rawName;

  const localizedCategory = translateApplianceCategory(cat);
  // Preserve the numeric suffix ("1", "2", ...) if present in the stored name.
  const suffixMatch = rawName.match(/\s+(\d+)$/);
  const suffix = suffixMatch ? ` ${suffixMatch[1]}` : '';
  const localizedWithSuffix = `${localizedCategory}${suffix}`;
  if (brand) return `${localizedWithSuffix} · ${brand}`;
  return localizedWithSuffix || rawName;
}

// Translate a room name: if room has an i18n `key`, use it; otherwise show the raw name.
// Rename semantics (June 2026): when the user renames a preset room, the
// backend now stores the override in `custom_name` and PRESERVES `key`.
// custom_name always wins if present; otherwise we localize via `key`.
export function translateRoomName(room: Pick<Room, 'name' | 'key'> | undefined | null): string {
  if (!room) return '';
  const key = (room as any).key as string | undefined;
  const customName = (room as any).custom_name as string | undefined;
  if (customName && customName.trim()) return customName;
  if (key) {
    // "Bedroom 2" → localise base name and append the numeric suffix as-is.
    const raw = room.name || '';
    const m = raw.match(/\s(\d+)$/);
    const suffix = m ? m[0] : '';
    const localizedBase = i18n.t(`rooms.${key}`, { defaultValue: raw });
    return `${localizedBase}${suffix}`;
  }
  return room.name;
}

// Build a localized frequency label from a recurrence rule. Falls back to the stored label.
export function localizedFrequencyLabel(rec: RecurrenceRule | undefined | null, fallback?: string): string {
  if (!rec) return fallback || '';
  const int = Math.max(1, rec.interval || 1);
  const f = rec.frequency;
  // Custom-days with interval 1 is semantically identical to "daily".
  // Without this normalisation the frontend would render the literal
  // "Ogni X giorni" template string as a label.
  if (int === 1 && f === 'custom_days') {
    return i18n.t('tasks.freq.daily', { defaultValue: fallback || '' });
  }
  if (int === 1) return i18n.t(`tasks.freq.${f}`, { defaultValue: fallback || '' });
  if (f === 'daily' || f === 'custom_days') return i18n.t('tasks.freq.every_n_days', { n: int });
  if (f === 'weekly') return i18n.t('tasks.freq.every_n_weeks', { n: int });
  if (f === 'monthly') return i18n.t('tasks.freq.every_n_months', { n: int });
  if (f === 'yearly') return i18n.t('tasks.freq.every_n_years', { n: int });
  return fallback || '';
}

// Translate a preset task's name. User-created tasks (no key) return their raw name.
export function translateTaskName(task: Pick<Task, 'name' | 'key'> | null | undefined): string {
  if (!task) return '';
  if (!task.key) return task.name;
  // Handle "maintenance.<preset>" convention for appliance-linked tasks
  if (task.key.startsWith('maintenance.')) {
    const preset = task.key.slice('maintenance.'.length);
    return i18n.t(`presets.maintenance.${preset}.name`, { defaultValue: task.name });
  }
  // Pet tasks: backend prefixes semantic keys with "pet_" (e.g.
  // "pet_cat_litter_full_maintenance"), but the localisation table lives at
  // `presets.tasks.cat_litter_full_maintenance.name` (without the pet_ prefix).
  // Try with the prefix stripped first, and fall back to the raw key so we
  // never miss a translation that was authored under either convention.
  if (task.key.startsWith('pet_')) {
    const stripped = task.key.slice('pet_'.length);
    const localized = i18n.t(`presets.tasks.${stripped}.name`, { defaultValue: '' });
    if (localized) return localized;
  }
  // UNPREFIXED PRESET KEY (Oct 2026 polish v4) — the engine persists
  // maintenance task keys as the BARE preset key (e.g. `empty_robot_bin`)
  // without the `maintenance.` prefix. The previous implementation only
  // tried `presets.tasks.<key>.name` and fell back to the EN raw name,
  // which was the root cause of "Empty & wash robot dust bin" leaking
  // into Italian UI even on supposedly-localized screens. We now try
  // `presets.tasks.<key>` first (user-created tasks were authored
  // under this namespace), then `presets.maintenance.<key>` BEFORE
  // returning the raw backend string.
  const asTask = i18n.t(`presets.tasks.${task.key}.name`, { defaultValue: '' });
  if (asTask) return String(asTask);
  const asMaint = i18n.t(`presets.maintenance.${task.key}.name`, { defaultValue: '' });
  if (asMaint) return String(asMaint);
  return task.name;
}

// Translate a checklist item label. If it has a key, look it up.
export function translateChecklistLabel(taskKey: string | null | undefined, item: ChecklistItem): string {
  if (!item.key) return item.label;
  // Maintenance preset step keys like "maintenance.clean_ac_filters.step_0"
  if (item.key.startsWith('maintenance.')) {
    const parts = item.key.split('.');
    if (parts.length === 3 && parts[2].startsWith('step_')) {
      const idx = parseInt(parts[2].slice('step_'.length), 10);
      const arr = i18n.t(`presets.maintenance.${parts[1]}.checklist`, { returnObjects: true, defaultValue: [] }) as any;
      if (Array.isArray(arr) && arr[idx]) return String(arr[idx]);
    }
    return item.label;
  }
  return i18n.t(`presets.checklist.${item.key}`, { defaultValue: item.label });
}

// Translate one of the string lists (products/tools/safety_tips) for a preset task.
// HARDENING PASS 2 (Jun 2026) — maintenance.* keys are now routed to
// `presets.maintenance.<preset>.<field>` so the UI can show tools/products/
// safety_tips for appliance maintenance tasks. Before this change the
// function returned the raw fallback (which was `[]` because the backend
// didn't persist those fields on the Task doc), silently stripping the
// mini-SOP down to just the checklist.
export function translatePresetStringList(task: Pick<Task, 'key'>, listKey: 'products' | 'tools' | 'safety_tips', fallback: string[]): string[] {
  if (!task.key) return fallback;
  if (task.key.startsWith('maintenance.')) {
    const preset = task.key.slice('maintenance.'.length);
    const val = i18n.t(`presets.maintenance.${preset}.${listKey}`, { returnObjects: true, defaultValue: fallback }) as any;
    return Array.isArray(val) ? val.map(String) : (Array.isArray(fallback) ? fallback : []);
  }
  // Pet tasks: backend prefixes with "pet_"; the i18n table uses the raw key.
  if (task.key.startsWith('pet_')) {
    const stripped = task.key.slice('pet_'.length);
    const val = i18n.t(`presets.tasks.${stripped}.${listKey}`, { returnObjects: true, defaultValue: fallback }) as any;
    return Array.isArray(val) ? val.map(String) : (Array.isArray(fallback) ? fallback : []);
  }
  const val = i18n.t(`presets.tasks.${task.key}.${listKey}`, { returnObjects: true, defaultValue: fallback }) as any;
  return Array.isArray(val) ? val.map(String) : (Array.isArray(fallback) ? fallback : []);
}
