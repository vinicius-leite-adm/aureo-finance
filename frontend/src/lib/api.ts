import type {
  Account,
  AiCategorizationResult,
  CategoryBudgetItem,
  CreditCardItem,
  DashboardPayload,
  EmergencyMode,
  FatorRAnalysis,
  FinanceScope,
  GoalContribution,
  GoalItem,
  MeMonthlyRecord,
  ProjectionAnalysis,
  StatementImportRow,
  StatementParseResult,
  Transaction,
  UserProfile,
  VaultDocument,
  VaultFolder,
} from "../types/finance";
import {
  clearDashboardSnapshots,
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
  const isFormData = typeof FormData !== "undefined" && init.body instanceof FormData;
  if (!isFormData && !headers.has("Content-Type") && init.body) {
    headers.set("Content-Type", "application/json");
  }
  if (token && !headers.has("Authorization")) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  const resp = await fetch(path, { ...init, headers });
  if (resp.status === 401 && !path.startsWith("/api/auth/login") && !path.startsWith("/api/auth/credentials")) {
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
  const res = await apiFetch<{ access_token: string; user: UserProfile }>("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ email, password, remember_me: rememberMe }),
  });
  setToken(res.access_token);
  return res;
}

export async function updateCredentials(payload: {
  current_password: string;
  new_email?: string;
  new_password?: string;
  name?: string;
  company_name?: string;
  cnpj?: string;
}) {
  const res = await apiFetch<{ access_token: string; user: UserProfile }>("/api/auth/credentials", {
    method: "PUT",
    body: JSON.stringify(payload),
  });
  setToken(res.access_token);
  await clearDashboardSnapshots();
  return res;
}

export async function updateProfileSettings(
  payload: Partial<{
    name: string;
    company_name: string;
    cnpj: string;
    monthly_income_target: number;
    pj_monthly_revenue_target: number;
    emergency_months_pf: number;
    emergency_months_pj: number;
    emergency_mode_pf: EmergencyMode;
    emergency_mode_pj: EmergencyMode;
    include_pro_labore_in_runway: boolean;
    is_demo_mode: boolean;
  }>,
) {
  return apiFetch<{ user: UserProfile }>("/api/profile/settings", {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export async function exportProfileBackup(): Promise<Record<string, unknown>> {
  return apiFetch<Record<string, unknown>>("/api/profile/export");
}

export async function resetSampleData(confirmText: string) {
  const res = await apiFetch<{ ok: boolean }>("/api/profile/reset-sample-data", {
    method: "POST",
    body: JSON.stringify({ confirm_text: confirmText }),
  });
  await clearDashboardSnapshots();
  return res;
}

export async function fetchDashboard(
  scope: FinanceScope,
  month?: string,
): Promise<{ data: DashboardPayload; fromCache: boolean }> {
  const qs = new URLSearchParams({ scope });
  if (month) qs.set("month", month);
  try {
    const data = await apiFetch<DashboardPayload>(`/api/dashboard?${qs.toString()}`);
    await saveDashboardSnapshot(data, scope);
    return { data, fromCache: false };
  } catch (err) {
    const cached = await loadDashboardSnapshot(scope);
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
  } catch (err) {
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
    throw err;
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

export async function createTransaction(
  tx: Omit<Transaction, "id"> & { installment_total?: number },
) {
  return mutateWithOfflineQueue<{ transaction: Transaction }>(
    "POST",
    "/api/transactions",
    "transaction",
    tx as unknown as Record<string, unknown>,
  );
}

export async function updateTransaction(
  id: string,
  patch: Partial<Transaction> & { apply_to_series?: boolean },
) {
  return apiFetch<{ transaction: Transaction; series_updated?: number }>(`/api/transactions/${id}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

export async function deleteTransaction(id: string, cascadeTransfer = true) {
  return mutateWithOfflineQueue(
    "DELETE",
    `/api/transactions/${id}?cascade_transfer=${cascadeTransfer ? "true" : "false"}`,
    "transaction",
    { id },
  );
}

export async function transferPjToPf(payload: {
  amount: number;
  transfer_type: "pro_labore" | "distribuicao_lucros";
  occurred_on?: string;
  notes?: string;
}) {
  return apiFetch<{ ok: boolean; transfer_group_id?: string; pj_transaction: Transaction; pf_transaction: Transaction }>(
    "/api/transactions/transfer-pj-to-pf",
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
  );
}

export async function generateRecurring(scope: FinanceScope, targetMonth: string) {
  return apiFetch<{ created_count: number; items: Transaction[] }>("/api/transactions/generate-recurring", {
    method: "POST",
    body: JSON.stringify({ scope, target_month: targetMonth }),
  });
}

export async function listAccounts() {
  return apiFetch<{ items: Account[] }>("/api/accounts");
}

export async function createAccount(payload: Omit<Account, "id">) {
  return apiFetch<{ account: Account }>("/api/accounts", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function updateAccount(id: string, patch: Partial<Account> & { adjustment_reason?: string }) {
  return apiFetch<{ account: Account }>(`/api/accounts/${id}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

export async function deleteAccount(id: string) {
  return apiFetch<{ deleted: boolean }>(`/api/accounts/${id}`, { method: "DELETE" });
}

export async function createCreditCard(payload: Omit<CreditCardItem, "id">) {
  return apiFetch<{ card: CreditCardItem }>("/api/credit-cards", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function deleteCreditCard(id: string) {
  return apiFetch<{ deleted: boolean }>(`/api/credit-cards/${id}`, { method: "DELETE" });
}

export async function payCardStatement(cardId: string, month: string, amount?: number, accountId?: string) {
  return apiFetch<{ paid_count: number; paid_amount: number; remaining_amount?: number; month: string }>(
    `/api/credit-cards/${cardId}/pay-statement`,
    {
      method: "POST",
      body: JSON.stringify({ month, ...(amount && amount > 0 ? { amount } : {}), ...(accountId ? { account_id: accountId } : {}) }),
    },
  );
}

export async function refundCardStatement(cardId: string, month: string, accountId?: string) {
  return apiFetch<{ refunded_count: number; refunded_amount: number; month: string }>(
    `/api/credit-cards/${cardId}/refund-statement`,
    {
      method: "POST",
      body: JSON.stringify({ month, ...(accountId ? { account_id: accountId } : {}) }),
    },
  );
}

export async function upsertBudget(payload: { scope: FinanceScope; category: string; monthly_limit: number }) {
  return apiFetch<{ budget: CategoryBudgetItem }>("/api/budgets", {
    method: "PUT",
    body: JSON.stringify(payload),
  });
}

export async function deleteBudget(budgetId: string) {
  return apiFetch<{ deleted: boolean }>(`/api/budgets/${budgetId}`, { method: "DELETE" });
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

export async function contributeGoal(
  goalId: string,
  payload: { amount: number; entry_type: "transfer" | "external"; account_id?: string | null; occurred_on?: string; notes?: string },
) {
  return apiFetch<{ goal: GoalItem; contribution: GoalContribution }>(`/api/goals/${goalId}/contribute`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function deleteGoal(id: string) {
  return apiFetch<{ deleted: boolean }>(`/api/goals/${id}`, { method: "DELETE" });
}

export async function fetchProjection(params: {
  months?: number;
  expense_reduction_pct?: number;
  extra_contribution?: number;
  annual_yield_rate?: number;
  scope?: FinanceScope;
}) {
  const qs = new URLSearchParams();
  if (params.months) qs.set("months", String(params.months));
  if (params.expense_reduction_pct !== undefined) qs.set("expense_reduction_pct", String(params.expense_reduction_pct));
  if (params.extra_contribution !== undefined) qs.set("extra_contribution", String(params.extra_contribution));
  if (params.annual_yield_rate !== undefined) qs.set("annual_yield_rate", String(params.annual_yield_rate));
  if (params.scope) qs.set("scope", params.scope);
  return apiFetch<ProjectionAnalysis>(`/api/analytics/projection?${qs.toString()}`);
}

export async function fetchVaultFolders(scope?: FinanceScope) {
  const qs = scope ? `?scope=${scope}` : "";
  return apiFetch<{ items: VaultFolder[] }>(`/api/vault/folders${qs}`);
}

export async function createVaultFolder(payload: {
  scope: FinanceScope;
  name: string;
  description?: string;
  badge_tag?: string;
  art_preset?: string;
  custom_colors?: string;
  art_style?: "marble" | "streak";
  seed?: number;
  label_placement?: "bottom-left" | "top-left" | "top-right";
}) {
  return apiFetch<{ folder: VaultFolder }>("/api/vault/folders", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function updateVaultFolder(
  id: string,
  patch: Partial<Omit<VaultFolder, "id" | "scope" | "slug" | "doc_count">>,
) {
  return apiFetch<{ folder: VaultFolder }>(`/api/vault/folders/${id}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

export async function deleteVaultFolder(id: string) {
  return apiFetch<{ deleted: boolean }>(`/api/vault/folders/${id}`, { method: "DELETE" });
}

export async function createVaultDoc(doc: Omit<VaultDocument, "id">) {
  return mutateWithOfflineQueue<{ document: VaultDocument }>(
    "POST",
    "/api/vault/documents",
    "vault_document",
    doc as unknown as Record<string, unknown>,
  );
}

export async function uploadVaultDoc(formData: FormData) {
  return apiFetch<{ document: VaultDocument }>("/api/vault/documents/upload", {
    method: "POST",
    body: formData,
  });
}

export async function fetchVaultDocBlob(
  docId: string,
  download = false,
): Promise<{ blob: Blob; url: string; mimeType: string; fileName: string }> {
  const token = getToken();
  const headers = new Headers();
  if (token) headers.set("Authorization", `Bearer ${token}`);
  const resp = await fetch(`/api/vault/documents/${docId}/file${download ? "?download=true" : ""}`, { headers });
  if (!resp.ok) {
    const err = await resp.json().catch(() => ({}));
    throw new Error(err.detail || `Erro ao carregar anexo (${resp.status})`);
  }
  const blob = await resp.blob();
  const disp = resp.headers.get("Content-Disposition") || "";
  const match = /filename="([^"]+)"/.exec(disp);
  const fileName = match ? match[1] : `documento-${docId}`;
  const url = URL.createObjectURL(blob);
  return { blob, url, mimeType: blob.type || "application/octet-stream", fileName };
}

export async function deleteVaultDoc(id: string) {
  return apiFetch<{ deleted: boolean }>(`/api/vault/documents/${id}`, { method: "DELETE" });
}

export async function parseStatementFile(file: File, scope: FinanceScope): Promise<StatementParseResult> {
  const form = new FormData();
  form.append("file", file);
  form.append("scope", scope);
  return apiFetch<StatementParseResult>("/api/imports/parse", {
    method: "POST",
    body: form,
  });
}

export async function commitStatementImport(payload: {
  account_id?: string | null;
  scope: FinanceScope;
  rows: StatementImportRow[];
}) {
  return apiFetch<{ imported_count: number; skipped_duplicates: number }>("/api/imports/commit", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function simulateWhatsAppWebhook(rawText: string) {
  return apiFetch<{ ok: boolean; whatsapp_reply: string; transaction: Transaction }>("/api/ai/whatsapp-simulate", {
    method: "POST",
    body: JSON.stringify({
      raw_text: rawText,
      channel: "whatsapp",
    }),
  });
}
