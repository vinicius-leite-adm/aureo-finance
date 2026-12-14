import React from "react";
import {
  Activity,
  Building2,
  FolderLock,
  LayoutGrid,
  ListOrdered,
  LogOut,
  Plus,
  RefreshCw,
  Target,
  Wifi,
  WifiOff,
} from "lucide-react";
import type { AppTab, UserProfile } from "../../types/finance";

interface AppShellProps {
  user: UserProfile;
  activeTab: AppTab;
  onTabChange: (tab: AppTab) => void;
  isOnline: boolean;
  pendingCount: number;
  syncing: boolean;
  onSyncNow: () => void;
  onOpenQuickExpense: () => void;
  onLogout: () => void;
  children: React.ReactNode;
}

const NAV_ITEMS: { id: AppTab; label: string; shortLabel: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: "overview", label: "Visão Geral", shortLabel: "Bento", icon: LayoutGrid },
  { id: "transactions", label: "Lançamentos & IA", shortLabel: "Extrato", icon: ListOrdered },
  { id: "fator-r", label: "ME & Fator R", shortLabel: "Fator R", icon: Building2 },
  { id: "commitment", label: "Comprometimento", shortLabel: "Renda", icon: Activity },
  { id: "goals", label: "Metas & Projeção", shortLabel: "Metas", icon: Target },
  { id: "vault", label: "Cofre Fiscal", shortLabel: "Cofre", icon: FolderLock },
];

export function AppShell({
  user,
  activeTab,
  onTabChange,
  isOnline,
  pendingCount,
  syncing,
  onSyncNow,
  onOpenQuickExpense,
  onLogout,
  children,
}: AppShellProps) {
  return (
    <div className="min-h-screen bg-black text-zinc-100 pb-24 md:pb-10">
      {/* Top Bar de Vidro Fosco */}
      <header className="sticky top-0 z-40 border-b border-white/10 bg-black/75 backdrop-blur-xl">
        <div className="mx-auto flex max-w-[1360px] items-center justify-between gap-3 px-4 py-3 md:px-6">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/15 bg-zinc-950 shadow-inner">
              <span className="text-sm font-bold tracking-tight text-white">Á</span>
              <span className="ml-0.5 h-1.5 w-1.5 rounded-full bg-[#E8FF1F]" />
            </div>
            <div className="hidden sm:block min-w-0">
              <div className="text-sm font-semibold tracking-tight text-white truncate">Áureo Finance</div>
              <div className="text-[11px] text-zinc-400 truncate">{user.company_name}</div>
            </div>
          </div>

          {/* Navegação Desktop Pill */}
          <nav
            aria-label="Navegação principal"
            className="hidden lg:flex items-center gap-1 rounded-2xl border border-white/12 bg-white/[0.04] p-1"
          >
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onTabChange(item.id)}
                  className={`flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-medium transition-all cursor-pointer ${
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

          {/* Status Offline/Sync + CTA + Sair */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onSyncNow}
              title={isOnline ? "Status da sincronização com PostgreSQL" : "Offline — salvando no IndexedDB"}
              className={`flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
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
              <span className="hidden sm:inline">
                {syncing
                  ? "Sincronizando..."
                  : !isOnline
                    ? `Offline (${pendingCount})`
                    : pendingCount > 0
                      ? `${pendingCount} na fila · Sync`
                      : "Sincronizado"}
              </span>
              {pendingCount > 0 && (
                <span className="sm:hidden aureo-mono text-[11px]">{pendingCount}</span>
              )}
            </button>

            <button
              type="button"
              onClick={onOpenQuickExpense}
              className="flex items-center gap-1.5 rounded-xl bg-[#E8FF1F] px-3.5 py-2 text-xs font-semibold text-black shadow-sm transition-transform hover:scale-[1.02] active:scale-[0.98] cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5 stroke-[2.5]" />
              <span>Nova Despesa</span>
            </button>

            <button
              type="button"
              onClick={onLogout}
              aria-label="Sair da conta"
              title="Sair"
              className="flex h-8 w-8 items-center justify-center rounded-xl border border-white/10 bg-white/[0.04] text-zinc-400 hover:text-white hover:bg-white/[0.08] cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Tablet Sub-Nav */}
        <div className="flex lg:hidden items-center gap-1 overflow-x-auto border-t border-white/[0.06] px-4 py-2">
          {NAV_ITEMS.map((item) => {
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

      <main className="mx-auto max-w-[1360px] px-3 pt-4 md:px-6 md:pt-6">{children}</main>

      {/* Bottom Floating Dock (Mobile, estilo Mobbin Fintech) */}
      <nav
        aria-label="Dock móvel"
        className="fixed inset-x-3 bottom-3 z-40 flex items-center justify-around rounded-2xl border border-white/15 bg-zinc-950/90 px-2 py-2 backdrop-blur-2xl md:hidden shadow-2xl"
      >
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onTabChange(item.id)}
              className={`flex flex-col items-center gap-1 rounded-xl px-2.5 py-1.5 text-[10px] font-medium transition-colors ${
                active ? "text-[#E8FF1F]" : "text-zinc-400"
              }`}
            >
              <Icon className="h-4 w-4" />
              <span>{item.shortLabel}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
