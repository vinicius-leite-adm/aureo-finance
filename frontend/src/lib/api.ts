import type {
  AiCategorizationResult,
  DashboardPayload,
  FatorRAnalysis,
  GoalItem,
  MeMonthlyRecord,
  ProjectionAnalysis,
  Transaction,
  VaultDocument,
} from "../types/finance";
import {
  enqueueMutation,
  getPendingOutbox,
  loadDashboardSnapshot,
  type OutboxMutation,
  removeOutboxItems,
  saveAuthTokenMeta,
  saveDashboardSnapshot,
} from "./offlineDb";

const TOKEN_KEY = "aureo_jwt_token";

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string | null): void {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
  void saveAuthTokenMeta(token);
}

export function makeMutationId(prefix = "mut"): string {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getToken();
  const headers = new Headers(init.headers || {});
  if (!headers.has("Content-Type") && init.body) {
    headers.set("Content-Type", "application/json");
  }
  if (token && !headers.has("Authorization")) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  const resp = await fetch(path, { ...init, headers });
  if (resp.status === 401) {
    setToken(null);
    throw new Error("Sessão expirada. Entre novamente.");
  }
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok && resp.status !== 202) {
    throw new Error(data.detail || `Erro HTTP ${resp.status}`);
  }
  return data as T;
}

export async function login(email: string, password: string, rememberMe = false) {
  const res = await apiFetch<{ access_token: string; user: DashboardPayload["user"] }>("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ email, password, remember_me: rememberMe }),
  });
  setToken(res.access_token);
  return res;
}

export async function loginDemo() {
  const res = await apiFetch<{ access_token: string; user: DashboardPayload["user"] }>("/api/auth/demo", {
    method: "POST",
  });
  setToken(res.access_token);
  return res;
}

export async function registerAccount(payload: {
  email: string;
  password: string;
  name: string;
  company_name?: string;
}) {
  const res = await apiFetch<{ access_token: string; user: DashboardPayload["user"] }>("/api/auth/register", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  setToken(res.access_token);
  return res;
}

export async function fetchDashboard(): Promise<{ data: DashboardPayload; fromCache: boolean }> {
  try {
    const data = await apiFetch<DashboardPayload>("/api/dashboard");
    await saveDashboardSnapshot(data);
    return { data, fromCache: false };
  } catch (err) {
    const cached = await loadDashboardSnapshot();
    if (cached) {
      return { data: cached, fromCache: true };
    }
    throw err;
  }
}

export async function mutateWithOfflineQueue<T>(
  method: OutboxMutation["method"],
  path: string,
  entityType: OutboxMutation["entity_type"],
  payload: Record<string, unknown>,
): Promise<{ queued: boolean; response?: T; client_mutation_id: string }> {
  const client_mutation_id = String(payload.client_mutation_id || makeMutationId(entityType));
  const bodyPayload = { ...payload, client_mutation_id };
  const token = getToken();

  if (typeof navigator !== "undefined" && !navigator.onLine) {
    await enqueueMutation({
      client_mutation_id,
      method,
      path,
      entity_type: entityType,
      payload: bodyPayload,
      auth_header: token ? `Bearer ${token}` : "",
      created_at: new Date().toISOString(),
    });
    return { queued: true, client_mutation_id };
  }

  try {
    const res = await apiFetch<T & { queued?: boolean }>(path, {
      method,
      headers: { "X-Client-Mutation-Id": client_mutation_id },
      body: method === "DELETE" ? undefined : JSON.stringify(bodyPayload),
    });
    if (res && typeof res === "object" && "queued" in res && res.queued) {
      return { queued: true, client_mutation_id };
    }
    return { queued: false, response: res, client_mutation_id };
  } catch {
    await enqueueMutation({
      client_mutation_id,
      method,
      path,
      entity_type: entityType,
      payload: bodyPayload,
      auth_header: token ? `Bearer ${token}` : "",
      created_at: new Date().toISOString(),
    });
    return { queued: true, client_mutation_id };
  }
}

export async function flushPendingOutbox(): Promise<{ synced: number; remaining: number }> {
  const pending = await getPendingOutbox();
  if (!pending.length) return { synced: 0, remaining: 0 };
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    return { synced: 0, remaining: pending.length };
  }

  const res = await apiFetch<{
    processed: number;
    results: { client_mutation_id: string; status: string }[];
  }>("/api/sync/batch", {
    method: "POST",
    body: JSON.stringify({
      mutations: pending.map((m) => ({
        client_mutation_id: m.client_mutation_id,
        method: m.method,
        path: m.path,
        entity_type: m.entity_type,
        payload: m.payload,
        created_at: m.created_at,
      })),
    }),
  });

  const confirmedIds = (res.results || [])
    .filter((r) => r.status === "applied" || r.status === "already_synced")
    .map((r) => r.client_mutation_id);
  await removeOutboxItems(confirmedIds);
  const stillLeft = await getPendingOutbox();
  return { synced: confirmedIds.length, remaining: stillLeft.length };
}

export async function categorizeWithAI(rawText: string, amountHint?: number): Promise<AiCategorizationResult> {
  const res = await apiFetch<{ categorized: AiCategorizationResult }>("/api/ai/categorize", {
    method: "POST",
    body: JSON.stringify({ raw_text: rawText, amount_hint: amountHint, auto_save: false }),
  });
  return res.categorized;
}

export async function simulateFatorRApi(proLabore?: number, revenue?: number): Promise<FatorRAnalysis> {
  return apiFetch<FatorRAnalysis>("/api/me/fator-r/simulate", {
    method: "POST",
    body: JSON.stringify({ simulated_pro_labore: proLabore, simulated_revenue: revenue }),
  });
}

export async function upsertMeRecord(month: string, record: Omit<MeMonthlyRecord, "id" | "competence_month">) {
  return mutateWithOfflineQueue<{ record: MeMonthlyRecord; analysis: FatorRAnalysis }>(
    "PUT",
    `/api/me/records/${month}`,
    "me_record",
    { competence_month: month, ...record },
  );
}

export async function createTransaction(tx: Omit<Transaction, "id">) {
  return mutateWithOfflineQueue<{ transaction: Transaction }>(
    "POST",
    "/api/transactions",
    "transaction",
    tx as unknown as Record<string, unknown>,
  );
}

export async function deleteTransaction(id: string) {
  return mutateWithOfflineQueue("DELETE", `/api/transactions/${id}`, "transaction", { id });
}

export async function createGoal(goal: Omit<GoalItem, "id">) {
  return mutateWithOfflineQueue<{ goal: GoalItem }>(
    "POST",
    "/api/goals",
    "goal",
    goal as unknown as Record<string, unknown>,
  );
}

export async function updateGoal(id: string, patch: Partial<GoalItem>) {
  return mutateWithOfflineQueue<{ goal: GoalItem }>("PATCH", `/api/goals/${id}`, "goal", { id, ...patch });
}

export async function fetchProjection(params: {
  months?: number;
  expense_reduction_pct?: number;
  extra_contribution?: number;
  annual_yield_rate?: number;
}) {
  const qs = new URLSearchParams();
  if (params.months) qs.set("months", String(params.months));
  if (params.expense_reduction_pct !== undefined) qs.set("expense_reduction_pct", String(params.expense_reduction_pct));
  if (params.extra_contribution !== undefined) qs.set("extra_contribution", String(params.extra_contribution));
  if (params.annual_yield_rate !== undefined) qs.set("annual_yield_rate", String(params.annual_yield_rate));
  return apiFetch<ProjectionAnalysis>(`/api/analytics/projection?${qs.toString()}`);
}

export async function createVaultDoc(doc: Omit<VaultDocument, "id">) {
  return mutateWithOfflineQueue<{ document: VaultDocument }>(
    "POST",
    "/api/vault/documents",
    "vault_document",
    doc as unknown as Record<string, unknown>,
  );
}

export async function simulateWhatsAppWebhook(rawText: string) {
  return apiFetch<{ ok: boolean; transaction: Transaction; whatsapp_reply: string }>("/api/ai/whatsapp-simulate", {
    method: "POST",
    body: JSON.stringify({ raw_text: rawText, channel: "whatsapp" }),
  });
}
