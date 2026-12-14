import React, { useCallback, useEffect, useState } from "react";
import { SignInPage, type Testimonial } from "./components/ui/sign-in-page";
import { AppShell } from "./components/layout/AppShell";
import { QuickExpenseModal } from "./components/layout/QuickExpenseModal";
import { OverviewView } from "./components/views/OverviewView";
import { TransactionsView } from "./components/views/TransactionsView";
import { FatorRView } from "./components/views/FatorRView";
import { CommitmentView } from "./components/views/CommitmentView";
import { GoalsView } from "./components/views/GoalsView";
import { VaultView } from "./components/views/VaultView";
import { fetchDashboard, flushPendingOutbox, getToken, login, loginDemo, registerAccount, setToken } from "./lib/api";
import { getPendingOutbox } from "./lib/offlineDb";
import type { AppTab, DashboardPayload, Transaction } from "./types/finance";

const TESTIMONIALS: Testimonial[] = [
  {
    avatarSrc: "https://images.unsplash.com/photo-1494790108377-be9c29b29330?w=160&h=160&q=80&auto=format&fit=crop&crop=faces",
    name: "Marina Costa",
    handle: "@costastudio.me",
    text: "Economizei R$ 9.400 por ano no Simples ajustando o Fator R direto pelo simulador.",
  },
  {
    avatarSrc: "https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=160&h=160&q=80&auto=format&fit=crop&crop=faces",
    name: "Rafael Lima",
    handle: "@rafatech.dev",
    text: "Lanço despesas pelo WhatsApp, a Claude categoriza e o PWA sincroniza até sem internet.",
  },
  {
    avatarSrc: "https://images.unsplash.com/photo-1500648767791-00dcc994a43e?w=160&h=160&q=80&auto=format&fit=crop&crop=faces",
    name: "Diego Martins",
    handle: "@diegocria",
    text: "Visual impecável e controle real de PF e PJ no mesmo painel bento.",
  },
];

export default function App() {
  const [token, setTokenState] = useState<string | null>(() => getToken());
  const [dashboard, setDashboard] = useState<DashboardPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [authMode, setAuthMode] = useState<"login" | "register">("login");
  const [authNotice, setAuthNotice] = useState("");
  const [activeTab, setActiveTab] = useState<AppTab>("overview");
  const [isOnline, setIsOnline] = useState(() => (typeof navigator !== "undefined" ? navigator.onLine : true));
  const [pendingCount, setPendingCount] = useState(0);
  const [syncing, setSyncing] = useState(false);
  const [quickOpen, setQuickOpen] = useState(false);

  const refreshPending = useCallback(async () => {
    const items = await getPendingOutbox();
    setPendingCount(items.length);
  }, []);

  const loadData = useCallback(async () => {
    if (!getToken()) return;
    setLoading(true);
    try {
      const { data } = await fetchDashboard();
      setDashboard(data);
    } catch (err) {
      setAuthNotice(err instanceof Error ? err.message : "Erro ao carregar painel.");
      if (!getToken()) setTokenState(null);
    } finally {
      setLoading(false);
    }
  }, []);

  const handleSyncNow = useCallback(async () => {
    if (!navigator.onLine) {
      await refreshPending();
      return;
    }
    setSyncing(true);
    try {
      await flushPendingOutbox();
      await refreshPending();
      await loadData();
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

  const handleDemoLogin = async () => {
    setAuthNotice("");
    try {
      await loginDemo();
      setTokenState(getToken());
    } catch (err) {
      setAuthNotice(err instanceof Error ? err.message : "Falha ao entrar no modo demo.");
    }
  };

  const handleRegister = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setAuthNotice("");
    const fd = new FormData(e.currentTarget);
    try {
      await registerAccount({
        name: String(fd.get("name") || ""),
        email: String(fd.get("email") || ""),
        password: String(fd.get("password") || ""),
        company_name: String(fd.get("company_name") || "Minha ME Serviços"),
      });
      setTokenState(getToken());
    } catch (err) {
      setAuthNotice(err instanceof Error ? err.message : "Erro ao criar conta.");
    }
  };

  const handleLogout = () => {
    setToken(null);
    setTokenState(null);
    setDashboard(null);
  };

  if (!token) {
    if (authMode === "register") {
      return (
        <div className="min-h-screen bg-[#09090b] text-zinc-100 flex items-center justify-center p-6">
          <div className="w-full max-w-md space-y-6 rounded-3xl border border-zinc-800 bg-zinc-950/90 p-8">
            <div>
              <h1 className="text-3xl font-light tracking-tight text-white">Criar conta Áureo</h1>
              <p className="mt-1 text-sm text-zinc-400">Configure sua carteira pessoal e ME no PostgreSQL</p>
            </div>
            <form onSubmit={handleRegister} className="space-y-4">
              <div>
                <label className="mb-1 block text-xs text-zinc-400">Seu nome</label>
                <input name="name" required className="w-full rounded-2xl border border-zinc-800 bg-white/5 px-4 py-3 text-sm text-white" />
              </div>
              <div>
                <label className="mb-1 block text-xs text-zinc-400">Nome da ME / Empresa</label>
                <input name="company_name" defaultValue="Minha ME Serviços Ltda" className="w-full rounded-2xl border border-zinc-800 bg-white/5 px-4 py-3 text-sm text-white" />
              </div>
              <div>
                <label className="mb-1 block text-xs text-zinc-400">E-mail</label>
                <input name="email" type="email" required className="w-full rounded-2xl border border-zinc-800 bg-white/5 px-4 py-3 text-sm text-white" />
              </div>
              <div>
                <label className="mb-1 block text-xs text-zinc-400">Senha (mín. 4 caracteres)</label>
                <input name="password" type="password" minLength={4} required className="w-full rounded-2xl border border-zinc-800 bg-white/5 px-4 py-3 text-sm text-white" />
              </div>
              {authNotice && <p className="text-xs text-rose-300">{authNotice}</p>}
              <button type="submit" className="w-full rounded-2xl bg-white py-3.5 text-sm font-semibold text-black cursor-pointer">
                Criar conta e entrar
              </button>
            </form>
            <button type="button" onClick={() => setAuthMode("login")} className="w-full text-center text-xs text-violet-400 hover:underline cursor-pointer">
              Já tenho conta · Voltar ao login
            </button>
          </div>
        </div>
      );
    }

    return (
      <div className="relative min-h-screen bg-[#09090b]">
        <SignInPage
          theme="dark"
          title={<span className="sip-title__light">Áureo Finance</span>}
          description="Controle pessoal & ME, Fator R em tempo real e IA contábil offline-first"
          heroImageSrc="https://images.unsplash.com/photo-1519681393784-d120267933ba?w=1600&q=80&auto=format&fit=crop"
          testimonials={TESTIMONIALS}
          onSignIn={handleSignIn}
          onGoogleSignIn={handleDemoLogin}
          onResetPassword={() => setAuthNotice("Use demo@aureo.app / aureo123 ou o botão Acessar Demo.")}
          onCreateAccount={() => setAuthMode("register")}
        />
        <div className="fixed bottom-4 left-4 z-50 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleDemoLogin}
            className="rounded-xl border border-[#E8FF1F]/40 bg-[#E8FF1F] px-3.5 py-2 text-xs font-semibold text-black shadow-lg cursor-pointer"
          >
            Acessar Conta Demo (1 clique)
          </button>
          {authNotice && (
            <div className="rounded-xl border border-zinc-800 bg-zinc-900 px-3.5 py-2 text-xs text-zinc-200 shadow-lg">
              {authNotice}
            </div>
          )}
        </div>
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
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-black text-zinc-300">
        <p className="text-sm">{authNotice || "Não foi possível carregar os dados."}</p>
        <button type="button" onClick={() => void loadData()} className="rounded-xl bg-[#E8FF1F] px-4 py-2 text-xs font-semibold text-black">
          Tentar novamente
        </button>
      </div>
    );
  }

  const handleTransactionCreated = (tx: Transaction, queuedOffline: boolean) => {
    setDashboard((prev) =>
      prev
        ? {
            ...prev,
            transactions: [tx, ...prev.transactions],
          }
        : prev,
    );
    if (queuedOffline) {
      void refreshPending();
    } else {
      void loadData();
    }
  };

  const handleLocalDelete = (id: string) => {
    setDashboard((prev) =>
      prev
        ? {
            ...prev,
            transactions: prev.transactions.filter((t) => t.id !== id),
          }
        : prev,
    );
  };

  return (
    <AppShell
      user={dashboard.user}
      activeTab={activeTab}
      onTabChange={setActiveTab}
      isOnline={isOnline}
      pendingCount={pendingCount}
      syncing={syncing}
      onSyncNow={() => void handleSyncNow()}
      onOpenQuickExpense={() => setQuickOpen(true)}
      onLogout={handleLogout}
    >
      {activeTab === "overview" && <OverviewView dashboard={dashboard} onNavigate={setActiveTab} />}
      {activeTab === "transactions" && (
        <TransactionsView
          transactions={dashboard.transactions}
          userEmail={dashboard.user.email}
          onRefresh={() => void loadData()}
          onLocalDelete={handleLocalDelete}
        />
      )}
      {activeTab === "fator-r" && <FatorRView analysis={dashboard.fator_r} onRefresh={() => void loadData()} />}
      {activeTab === "commitment" && (
        <CommitmentView commitment={dashboard.commitment} onAddFixedExpense={() => setQuickOpen(true)} />
      )}
      {activeTab === "goals" && (
        <GoalsView goals={dashboard.goals} initialProjection={dashboard.projection} onRefresh={() => void loadData()} />
      )}
      {activeTab === "vault" && <VaultView documents={dashboard.vault_documents} onRefresh={() => void loadData()} />}

      <QuickExpenseModal
        open={quickOpen}
        isOnline={isOnline}
        onClose={() => setQuickOpen(false)}
        onCreated={handleTransactionCreated}
      />
    </AppShell>
  );
}
