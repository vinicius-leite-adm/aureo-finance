import React, { useCallback, useEffect, useState } from "react";
import { SignInPage } from "./components/ui/sign-in-page";
import { AppShell } from "./components/layout/AppShell";
import { QuickExpenseModal } from "./components/layout/QuickExpenseModal";
import { SettingsModal } from "./components/layout/SettingsModal";
import { StatementImportModal } from "./components/layout/StatementImportModal";
import { OverviewView } from "./components/views/OverviewView";
import { CashFlowView } from "./components/views/CashFlowView";
import { TransactionsView } from "./components/views/TransactionsView";
import { FatorRView } from "./components/views/FatorRView";
import { CommitmentView } from "./components/views/CommitmentView";
import { BudgetSection } from "./components/views/BudgetSection";
import { GoalsView } from "./components/views/GoalsView";
import { VaultView } from "./components/views/VaultView";
import { fetchDashboard, flushPendingOutbox, getToken, login, setToken } from "./lib/api";
import { getPendingOutbox } from "./lib/offlineDb";
import type { AppTab, DashboardPayload, FinanceScope, Transaction } from "./types/finance";

const SCOPE_KEY = "aureo_active_scope";
const HIDE_KEY = "aureo_hide_values";

export default function App() {
  const [token, setTokenState] = useState<string | null>(() => getToken());
  const [scope, setScope] = useState<FinanceScope>(() =>
    localStorage.getItem(SCOPE_KEY) === "PJ_ME" ? "PJ_ME" : "PF",
  );
  const [hideValues, setHideValues] = useState<boolean>(() => localStorage.getItem(HIDE_KEY) === "1");
  const [selectedMonth, setSelectedMonth] = useState<string>(() => new Date().toISOString().slice(0, 7));
  const [dashboard, setDashboard] = useState<DashboardPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [authNotice, setAuthNotice] = useState("");
  const [activeTab, setActiveTab] = useState<AppTab>("overview");
  const [isOnline, setIsOnline] = useState(() => (typeof navigator !== "undefined" ? navigator.onLine : true));
  const [pendingCount, setPendingCount] = useState(0);
  const [syncing, setSyncing] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);

  const [quickOpen, setQuickOpen] = useState(false);
  const [editingTx, setEditingTx] = useState<Transaction | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<"security" | "accounts" | "preferences" | "data">("security");

  const stampNow = () =>
    new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });

  const refreshPending = useCallback(async () => {
    const items = await getPendingOutbox();
    setPendingCount(items.length);
  }, []);

  const loadData = useCallback(async () => {
    if (!getToken()) return;
    setLoading(true);
    try {
      const { data, fromCache } = await fetchDashboard(scope, selectedMonth);
      setDashboard(data);
      if (!fromCache) {
        setLastSyncedAt(stampNow());
        setSyncError(null);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Erro ao carregar painel.";
      setAuthNotice(msg);
      setSyncError(msg);
      if (!getToken()) setTokenState(null);
    } finally {
      setLoading(false);
    }
  }, [scope, selectedMonth]);

  const handleSyncNow = useCallback(async () => {
    if (!navigator.onLine) {
      await refreshPending();
      return;
    }
    setSyncing(true);
    setSyncError(null);
    try {
      await flushPendingOutbox();
      await refreshPending();
      await loadData();
      setLastSyncedAt(stampNow());
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : "Falha ao sincronizar.");
    } finally {
      setSyncing(false);
    }
  }, [loadData, refreshPending]);

  useEffect(() => {
    if (token) {
      void loadData();
      void refreshPending();
    }
  }, [token, loadData, refreshPending]);

  useEffect(() => {
    const onOnline = () => {
      setIsOnline(true);
      void handleSyncNow();
    };
    const onOffline = () => setIsOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);

    const onSwMessage = (ev: MessageEvent) => {
      if (ev.data?.type === "OUTBOX_UPDATED") {
        setPendingCount(ev.data.pendingCount ?? 0);
      } else if (ev.data?.type === "SYNC_COMPLETE") {
        setPendingCount(ev.data.remainingCount ?? 0);
        setLastSyncedAt(stampNow());
        setSyncError(null);
        void loadData();
      }
    };
    navigator.serviceWorker?.addEventListener("message", onSwMessage);

    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      navigator.serviceWorker?.removeEventListener("message", onSwMessage);
    };
  }, [handleSyncNow, loadData]);

  const handleScopeChange = (nextScope: FinanceScope) => {
    setScope(nextScope);
    localStorage.setItem(SCOPE_KEY, nextScope);
    if (nextScope === "PF" && activeTab === "fator-r") {
      setActiveTab("commitment");
    } else if (nextScope === "PJ_ME" && activeTab === "commitment") {
      setActiveTab("budgets");
    }
  };

  const handleToggleHideValues = () => {
    setHideValues((prev) => {
      const next = !prev;
      localStorage.setItem(HIDE_KEY, next ? "1" : "0");
      return next;
    });
  };

  const handleSignIn = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setAuthNotice("");
    const fd = new FormData(e.currentTarget);
    const email = String(fd.get("email") || "");
    const password = String(fd.get("password") || "");
    const rememberMe = fd.get("rememberMe") === "on";
    try {
      await login(email, password, rememberMe);
      setTokenState(getToken());
    } catch (err) {
      setAuthNotice(err instanceof Error ? err.message : "Credenciais inválidas.");
    }
  };

  const handleLogout = () => {
    setToken(null);
    setTokenState(null);
    setDashboard(null);
    setLastSyncedAt(null);
    setSyncError(null);
    setSettingsOpen(false);
  };

  if (!token) {
    return (
      <div className="relative min-h-screen bg-[#09090b]">
        <SignInPage
          theme="dark"
          title={<span className="sip-title__light">Áureo Finance</span>}
          description="Acesso privado · Finanças Pessoais & Empresariais"
          heroImageSrc="https://images.unsplash.com/photo-1519681393784-d120267933ba?w=1600&q=80&auto=format&fit=crop"
          testimonials={[]}
          showGoogleButton={false}
          showSignUp={false}
          showResetPassword={false}
          onSignIn={handleSignIn}
        />
        {authNotice && (
          <div className="fixed bottom-4 left-4 right-4 sm:right-auto z-50 rounded-xl border border-rose-500/40 bg-zinc-950/95 px-4 py-2.5 text-xs text-rose-200 shadow-2xl backdrop-blur-md">
            {authNotice}
          </div>
        )}
      </div>
    );
  }

  if (!dashboard && loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-black text-zinc-400 text-sm">
        Carregando painel financeiro e IndexedDB...
      </div>
    );
  }

  if (!dashboard) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-black p-6 text-center text-zinc-300">
        <p className="text-sm">{authNotice || "Não foi possível carregar os dados."}</p>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => void loadData()}
            className="rounded-xl bg-[#E8FF1F] px-4 py-2 text-xs font-semibold text-black cursor-pointer"
          >
            Tentar novamente
          </button>
          <button
            type="button"
            onClick={handleLogout}
            className="rounded-xl border border-white/15 px-4 py-2 text-xs text-zinc-300 cursor-pointer"
          >
            Voltar ao login
          </button>
        </div>
      </div>
    );
  }

  const handleTransactionSaved = (tx: Transaction, queuedOffline: boolean) => {
    setEditingTx(null);
    setDashboard((prev) => {
      if (!prev || tx.cost_center !== scope) return prev;
      const exists = prev.transactions.some((item) => item.id === tx.id);
      return {
        ...prev,
        transactions: exists
          ? prev.transactions.map((item) => (item.id === tx.id ? tx : item))
          : [tx, ...prev.transactions],
      };
    });
    if (queuedOffline) {
      void refreshPending();
    } else {
      void loadData();
    }
  };

  const handleLocalDelete = (id: string) => {
    setDashboard((prev) =>
      prev ? { ...prev, transactions: prev.transactions.filter((t) => t.id !== id) } : prev,
    );
  };

  const openEditModal = (tx: Transaction) => {
    setEditingTx(tx);
    setQuickOpen(true);
  };

  return (
    <AppShell
      user={dashboard.user}
      scope={scope}
      onScopeChange={handleScopeChange}
      month={selectedMonth}
      onMonthChange={setSelectedMonth}
      activeTab={activeTab}
      onTabChange={setActiveTab}
      isOnline={isOnline}
      pendingCount={pendingCount}
      syncing={syncing}
      lastSyncedAt={lastSyncedAt}
      syncError={syncError}
      hideValues={hideValues}
      onToggleHideValues={handleToggleHideValues}
      isDemoMode={dashboard.is_demo_mode}
      pendingReviewCount={dashboard.pending_review_count}
      onSyncNow={() => void handleSyncNow()}
      onOpenQuickExpense={() => {
        setEditingTx(null);
        setQuickOpen(true);
      }}
      onOpenImport={() => setImportOpen(true)}
      onOpenAccounts={() => {
        setSettingsTab("accounts");
        setSettingsOpen(true);
      }}
      onOpenSettings={() => {
        setSettingsTab("security");
        setSettingsOpen(true);
      }}
      onOpenDemoCleanup={() => {
        setSettingsTab("data");
        setSettingsOpen(true);
      }}
      onLogout={handleLogout}
    >
      {activeTab === "overview" && (
        <OverviewView
          dashboard={dashboard}
          scope={scope}
          hideValues={hideValues}
          onNavigate={setActiveTab}
          onRefresh={() => void loadData()}
          onOpenAccounts={() => {
            setSettingsTab("accounts");
            setSettingsOpen(true);
          }}
          onOpenImport={() => setImportOpen(true)}
          onOpenNewExpense={() => {
            setEditingTx(null);
            setQuickOpen(true);
          }}
        />
      )}
      {activeTab === "cashflow" && (
        <CashFlowView
          scope={scope}
          month={selectedMonth}
          onMonthChange={setSelectedMonth}
          cashflow={dashboard.cashflow}
          pjDre={dashboard.pj_dre}
          accounts={dashboard.all_accounts || dashboard.accounts}
          hideValues={hideValues}
          onEditTransaction={openEditModal}
          onOpenNewExpense={() => {
            setEditingTx(null);
            setQuickOpen(true);
          }}
          onRefresh={() => void loadData()}
        />
      )}
      {activeTab === "transactions" && (
        <TransactionsView
          scope={scope}
          month={selectedMonth}
          transactions={dashboard.transactions}
          accounts={dashboard.all_accounts || dashboard.accounts}
          folders={dashboard.vault_folders || []}
          hideValues={hideValues}
          onEditTransaction={openEditModal}
          onOpenImport={() => setImportOpen(true)}
          onRefresh={() => void loadData()}
          onLocalDelete={handleLocalDelete}
        />
      )}
      {activeTab === "fator-r" && scope === "PJ_ME" && (
        <FatorRView
          analysis={dashboard.fator_r}
          onOpenBudgets={() => setActiveTab("budgets")}
          onRefresh={() => void loadData()}
        />
      )}
      {activeTab === "budgets" && scope === "PJ_ME" && (
        <div className="space-y-4">
          <div className="aureo-card p-5 flex flex-wrap items-center justify-between gap-3">
            <div>
              <span className="text-[11px] font-semibold uppercase tracking-wider text-indigo-300">
                Orçamento Empresarial · {dashboard.user.company_name}
              </span>
              <h2 className="mt-1 text-lg font-semibold text-white">Tetos Operacionais & Despesas PJ/ME</h2>
            </div>
            <button
              type="button"
              onClick={() => setActiveTab("fator-r")}
              className="rounded-xl border border-indigo-400/35 bg-indigo-500/15 px-3 py-2 text-xs font-semibold text-indigo-200 hover:bg-indigo-500/25 cursor-pointer"
            >
              Ir para Fiscal (ME & Fator R) →
            </button>
          </div>
          <BudgetSection budgets={dashboard.budgets} scope="PJ_ME" onRefresh={() => void loadData()} />
        </div>
      )}
      {(activeTab === "commitment" || activeTab === "budgets") && scope === "PF" && (
        <CommitmentView
          commitment={dashboard.commitment}
          budgets={dashboard.budgets}
          hideValues={hideValues}
          onAddFixedExpense={() => {
            setEditingTx(null);
            setQuickOpen(true);
          }}
          onRefresh={() => void loadData()}
        />
      )}
      {activeTab === "goals" && (
        <GoalsView
          scope={scope}
          goals={dashboard.goals}
          accounts={dashboard.accounts}
          emergencyFund={dashboard.emergency_fund}
          goalsReconciliation={dashboard.goals_reconciliation}
          initialProjection={dashboard.projection}
          hideValues={hideValues}
          onRefresh={() => void loadData()}
        />
      )}
      {activeTab === "vault" && (
        <VaultView
          scope={scope}
          folders={dashboard.vault_folders || []}
          documents={dashboard.vault_documents}
          transactions={dashboard.transactions}
          onRefresh={() => void loadData()}
        />
      )}

      <QuickExpenseModal
        open={quickOpen}
        activeScope={scope}
        creditCards={dashboard.credit_cards}
        editingTx={editingTx}
        isOnline={isOnline}
        onClose={() => {
          setQuickOpen(false);
          setEditingTx(null);
        }}
        onSaved={handleTransactionSaved}
      />

      <StatementImportModal
        open={importOpen}
        activeScope={scope}
        accounts={dashboard.all_accounts || dashboard.accounts}
        onClose={() => setImportOpen(false)}
        onImported={() => void loadData()}
      />

      <SettingsModal
        open={settingsOpen}
        initialTab={settingsTab}
        user={dashboard.user}
        accountAdjustments={dashboard.account_adjustments}
        onClose={() => setSettingsOpen(false)}
        onUpdated={() => void loadData()}
        onLogout={handleLogout}
      />
    </AppShell>
  );
}
