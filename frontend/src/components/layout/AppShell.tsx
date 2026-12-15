import React from "react";
import {
  Activity,
  ArrowLeftRight,
  Building2,
  FolderLock,
  LayoutGrid,
  ListOrdered,
  LogOut,
  Plus,
  RefreshCw,
  Settings,
  Target,
  User,
  Wifi,
  WifiOff,
} from "lucide-react";
import type { AppTab, FinanceScope, UserProfile } from "../../types/finance";

interface AppShellProps {
  user: UserProfile;
  scope: FinanceScope;
  onScopeChange: (scope: FinanceScope) => void;
  activeTab: AppTab;
  onTabChange: (tab: AppTab) => void;
  isOnline: boolean;
  pendingCount: number;
  syncing: boolean;
  onSyncNow: () => void;
  onOpenQuickExpense: () => void;
  onOpenSettings: () => void;
  onLogout: () => void;
  children: React.ReactNode;
}

export function AppShell({
  user,
  scope,
  onScopeChange,
  activeTab,
  onTabChange,
  isOnline,
  pendingCount,
  syncing,
  onSyncNow,
  onOpenQuickExpense,
  onOpenSettings,
  onLogout,
  children,
}: AppShellProps) {
  const isPj = scope === "PJ_ME";

  const navItems: {
    id: AppTab;
    label: string;
    shortLabel: string;
    icon: React.ComponentType<{ className?: string }>;
  }[] = [
    { id: "overview", label: "Visão Geral", shortLabel: "Bento", icon: LayoutGrid },
    { id: "cashflow", label: "Fluxo de Caixa", shortLabel: "Caixa", icon: ArrowLeftRight },
    { id: "transactions", label: "Lançamentos", shortLabel: "Extrato", icon: ListOrdered },
    isPj
      ? { id: "fator-r", label: "ME & Fator R", shortLabel: "Fator R", icon: Building2 }
      : { id: "commitment", label: "Orçamento", shortLabel: "Renda", icon: Activity },
    { id: "goals", label: "Metas & Reserva", shortLabel: "Metas", icon: Target },
    { id: "vault", label: isPj ? "Cofre ME" : "Cofre PF", shortLabel: "Cofre", icon: FolderLock },
  ];

  // Mobile Bottom Dock exibe as 5 abas principais; Cofre fica no botão superior em mobile para conforto no polegar
  const mobileDockItems = navItems.filter((item) => item.id !== "vault");

  return (
    <div className="min-h-screen bg-black text-zinc-100 pb-24 md:pb-10">
      {/* Top Bar de Vidro Fosco */}
      <header className="sticky top-0 z-40 border-b border-white/10 bg-black/80 backdrop-blur-xl">
        <div className="mx-auto flex max-w-[1380px] items-center justify-between gap-2 px-3 py-2.5 sm:px-4 md:px-6 md:py-3">
          {/* Esquerda: Marca + Seletor PF / PJ */}
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <div className="hidden sm:flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/15 bg-zinc-950 shadow-inner">
              <span className="text-sm font-bold tracking-tight text-white">Á</span>
              <span
                className={`ml-0.5 h-1.5 w-1.5 rounded-full ${
                  isPj ? "bg-indigo-400" : "bg-[#E8FF1F]"
                }`}
              />
            </div>

            {/* Scope Switcher PF | PJ */}
            <div
              role="group"
              aria-label="Alternar contexto financeiro"
              className="flex items-center rounded-xl border border-white/12 bg-white/[0.04] p-0.5"
            >
              <button
                type="button"
                onClick={() => onScopeChange("PF")}
                className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold transition-all cursor-pointer ${
                  !isPj
                    ? "bg-[#E8FF1F] text-black shadow-sm"
                    : "text-zinc-400 hover:text-white"
                }`}
              >
                <User className="h-3 w-3" />
                <span>Pessoal</span>
              </button>
              <button
                type="button"
                onClick={() => onScopeChange("PJ_ME")}
                className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold transition-all cursor-pointer ${
                  isPj
                    ? "bg-indigo-400 text-zinc-950 shadow-sm"
                    : "text-zinc-400 hover:text-white"
                }`}
              >
                <Building2 className="h-3 w-3" />
                <span>Empresa</span>
              </button>
            </div>
          </div>

          {/* Navegação Desktop Pill */}
          <nav
            aria-label="Navegação principal"
            className="hidden lg:flex items-center gap-1 rounded-2xl border border-white/12 bg-white/[0.04] p-1"
          >
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onTabChange(item.id)}
                  className={`flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium transition-all cursor-pointer ${
                    active
                      ? "bg-white text-zinc-950 shadow-sm"
                      : "text-zinc-400 hover:text-white hover:bg-white/[0.06]"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Direita: Sync + Cofre Mobile + Nova Despesa + Configurações + Sair */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={onSyncNow}
              title={isOnline ? "Status da sincronização com PostgreSQL" : "Offline — salvando no IndexedDB"}
              className={`flex h-8 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium transition-colors cursor-pointer ${
                !isOnline
                  ? "border-amber-400/40 bg-amber-400/10 text-amber-200"
                  : pendingCount > 0
                    ? "border-[#E8FF1F]/40 bg-[#E8FF1F]/10 text-[#E8FF1F]"
                    : "border-white/12 bg-white/[0.05] text-zinc-300 hover:bg-white/[0.09]"
              }`}
            >
              {syncing ? (
                <RefreshCw className="h-3.5 w-3.5 animate-spin" />
              ) : isOnline ? (
                <Wifi className="h-3.5 w-3.5 text-emerald-400" />
              ) : (
                <WifiOff className="h-3.5 w-3.5 text-amber-300" />
              )}
              <span className="hidden xl:inline">
                {syncing
                  ? "Sync..."
                  : !isOnline
                    ? `Offline (${pendingCount})`
                    : pendingCount > 0
                      ? `${pendingCount} na fila`
                      : "Sync"}
              </span>
              {pendingCount > 0 && (
                <span className="xl:hidden aureo-mono text-[11px]">{pendingCount}</span>
              )}
            </button>

            <button
              type="button"
              onClick={() => onTabChange("vault")}
              aria-label="Abrir Cofre"
              title={isPj ? "Cofre Fiscal ME" : "Cofre Pessoal"}
              className={`flex md:hidden h-8 w-8 items-center justify-center rounded-xl border cursor-pointer ${
                activeTab === "vault"
                  ? "border-[#E8FF1F]/50 bg-[#E8FF1F]/15 text-[#E8FF1F]"
                  : "border-white/10 bg-white/[0.04] text-zinc-300"
              }`}
            >
              <FolderLock className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onClick={onOpenQuickExpense}
              className={`flex h-8 items-center gap-1.5 rounded-xl px-2.5 sm:px-3.5 text-xs font-semibold text-black shadow-sm transition-transform hover:scale-[1.02] active:scale-[0.98] cursor-pointer ${
                isPj ? "bg-indigo-300" : "bg-[#E8FF1F]"
              }`}
            >
              <Plus className="h-3.5 w-3.5 stroke-[2.5]" />
              <span className="hidden sm:inline">Novo Lançamento</span>
            </button>

            <button
              type="button"
              onClick={onOpenSettings}
              aria-label="Configurações"
              title={`Configurações · ${user.name}`}
              className="flex h-8 w-8 items-center justify-center rounded-xl border border-white/10 bg-white/[0.04] text-zinc-300 hover:text-white hover:bg-white/[0.08] cursor-pointer"
            >
              <Settings className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onClick={onLogout}
              aria-label="Sair da conta"
              title="Sair"
              className="hidden sm:flex h-8 w-8 items-center justify-center rounded-xl border border-white/10 bg-white/[0.04] text-zinc-400 hover:text-white hover:bg-white/[0.08] cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Tablet Sub-Nav (apenas md..lg; em mobile <md usamos somente a dock inferior) */}
        <div className="hidden md:flex lg:hidden items-center gap-1 overflow-x-auto no-scrollbar border-t border-white/[0.06] px-4 py-2">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onTabChange(item.id)}
                className={`flex shrink-0 items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                  active ? "bg-white text-black" : "text-zinc-400 hover:text-white"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </header>

      <main className="mx-auto max-w-[1380px] px-3 pt-4 md:px-6 md:pt-6">{children}</main>

      {/* Bottom Floating Dock (Mobile <md, estilo Mobbin Fintech, 5 botões confortáveis) */}
      <nav
        aria-label="Dock móvel"
        className="fixed inset-x-2.5 bottom-2.5 z-40 flex items-center justify-around rounded-2xl border border-white/15 bg-zinc-950/92 px-1.5 pt-1.5 pb-[max(0.45rem,env(safe-area-inset-bottom))] backdrop-blur-2xl md:hidden shadow-2xl"
      >
        {mobileDockItems.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onTabChange(item.id)}
              className={`flex min-h-[44px] flex-1 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1 text-[10px] font-medium transition-colors ${
                active
                  ? isPj
                    ? "text-indigo-300"
                    : "text-[#E8FF1F]"
                  : "text-zinc-400"
              }`}
            >
              <Icon className="h-4 w-4" />
              <span className="truncate max-w-full">{item.shortLabel}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
