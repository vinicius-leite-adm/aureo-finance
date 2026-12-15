import React, { useState } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowLeftRight,
  Building2,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  FileSpreadsheet,
  FolderLock,
  LayoutGrid,
  ListOrdered,
  LogOut,
  Menu,
  Plus,
  RefreshCw,
  Settings,
  Target,
  User,
  Wallet,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import { formatMonthLabel } from "../../lib/format";
import type { AppTab, FinanceScope, UserProfile } from "../../types/finance";

interface AppShellProps {
  user: UserProfile;
  scope: FinanceScope;
  onScopeChange: (scope: FinanceScope) => void;
  month: string;
  onMonthChange: (nextMonth: string) => void;
  activeTab: AppTab;
  onTabChange: (tab: AppTab) => void;
  isOnline: boolean;
  pendingCount: number;
  syncing: boolean;
  lastSyncedAt?: string | null;
  syncError?: string | null;
  hideValues: boolean;
  onToggleHideValues: () => void;
  isDemoMode?: boolean;
  pendingReviewCount?: number;
  onSyncNow: () => void;
  onOpenQuickExpense: () => void;
  onOpenImport: () => void;
  onOpenSettings: () => void;
  onOpenAccounts?: () => void;
  onOpenDemoCleanup?: () => void;
  onLogout: () => void;
  children: React.ReactNode;
}

function shiftMonth(ym: string, delta: number): string {
  const [yStr, mStr] = ym.split("-");
  let yr = Number(yStr) || new Date().getFullYear();
  let mo = (Number(mStr) || new Date().getMonth() + 1) + delta;
  while (mo <= 0) {
    mo += 12;
    yr -= 1;
  }
  while (mo > 12) {
    mo -= 12;
    yr += 1;
  }
  return `${String(yr).padStart(4, "0")}-${String(mo).padStart(2, "0")}`;
}

export function AppShell({
  user,
  scope,
  onScopeChange,
  month,
  onMonthChange,
  activeTab,
  onTabChange,
  isOnline,
  pendingCount,
  syncing,
  lastSyncedAt,
  syncError,
  hideValues,
  onToggleHideValues,
  isDemoMode,
  pendingReviewCount = 0,
  onSyncNow,
  onOpenQuickExpense,
  onOpenImport,
  onOpenSettings,
  onOpenAccounts,
  onOpenDemoCleanup,
  onLogout,
  children,
}: AppShellProps) {
  const isPj = scope === "PJ_ME";
  const [moreOpen, setMoreOpen] = useState(false);
  const currentMonth = new Date().toISOString().slice(0, 7);
  const isCurrentMonth = month === currentMonth;

  const navItems: {
    id: AppTab;
    label: string;
    shortLabel: string;
    icon: React.ComponentType<{ className?: string }>;
  }[] = [
    { id: "overview", label: "Início", shortLabel: "Início", icon: LayoutGrid },
    { id: "cashflow", label: "Fluxo de caixa", shortLabel: "Caixa", icon: ArrowLeftRight },
    { id: "transactions", label: "Lançamentos", shortLabel: "Extrato", icon: ListOrdered },
    isPj
      ? { id: "budgets", label: "Orçamento", shortLabel: "Orçam.", icon: Activity }
      : { id: "commitment", label: "Orçamento", shortLabel: "Orçam.", icon: Activity },
    ...(isPj ? [{ id: "fator-r" as AppTab, label: "Fiscal (ME)", shortLabel: "Fiscal", icon: Building2 }] : []),
    { id: "goals", label: "Metas", shortLabel: "Metas", icon: Target },
    { id: "vault", label: "Documentos", shortLabel: "Docs.", icon: FolderLock },
  ];

  // Dock mobile de 5 botões confortáveis (>=44px): Início, Caixa, Extrato, Docs. e Mais
  const mobileDockTabs: AppTab[] = ["overview", "cashflow", "transactions", "vault"];
  const mobilePrimaryItems = mobileDockTabs
    .map((id) => navItems.find((item) => item.id === id))
    .filter((x): x is (typeof navItems)[number] => Boolean(x));

  const isMoreTabActive = activeTab === "goals" || activeTab === "commitment" || activeTab === "fator-r" || activeTab === "budgets";

  return (
    <div className="min-h-screen bg-black text-zinc-100 pb-24 md:pb-10">
      {/* Top Bar de Vidro Fosco */}
      <header className="sticky top-0 z-40 border-b border-white/10 bg-black/85 backdrop-blur-xl">
        <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-2 px-3 py-2.5 sm:px-4 md:px-6 md:py-3">
          {/* Esquerda: Marca + Seletor PF/PJ + Mês */}
          <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
            <div className="hidden sm:flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/15 bg-zinc-950 shadow-inner">
              <span className="text-sm font-bold tracking-tight text-white">Á</span>
              <span
                className={`ml-0.5 h-1.5 w-1.5 rounded-full ${
                  isPj ? "bg-indigo-400" : "bg-[#E8FF1F]"
                }`}
              />
            </div>

            <div
              role="group"
              aria-label="Alternar contexto financeiro"
              className="flex items-center rounded-xl border border-white/12 bg-white/[0.04] p-0.5"
            >
              <button
                type="button"
                onClick={() => onScopeChange("PF")}
                className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold transition-all cursor-pointer ${
                  !isPj ? "bg-[#E8FF1F] text-black shadow-sm" : "text-zinc-400 hover:text-white"
                }`}
              >
                <User className="h-3 w-3" />
                <span>Pessoal</span>
              </button>
              <button
                type="button"
                onClick={() => onScopeChange("PJ_ME")}
                className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold transition-all cursor-pointer ${
                  isPj ? "bg-indigo-400 text-zinc-950 shadow-sm" : "text-zinc-400 hover:text-white"
                }`}
              >
                <Building2 className="h-3 w-3" />
                <span>Empresa</span>
              </button>
            </div>

            {/* Seletor Global de Competência */}
            <div className="hidden md:flex items-center gap-1 rounded-xl border border-white/12 bg-white/[0.04] px-1 py-0.5">
              <button
                type="button"
                onClick={() => onMonthChange(shiftMonth(month, -1))}
                aria-label="Mês anterior"
                className="flex h-7 w-6 items-center justify-center rounded-lg text-zinc-400 hover:text-white cursor-pointer"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <span className="aureo-mono px-1 text-[11px] font-medium text-zinc-200 min-w-[66px] text-center">
                {formatMonthLabel(month)}
              </span>
              <button
                type="button"
                onClick={() => onMonthChange(shiftMonth(month, 1))}
                aria-label="Próximo mês"
                className="flex h-7 w-6 items-center justify-center rounded-lg text-zinc-400 hover:text-white cursor-pointer"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
              {!isCurrentMonth && (
                <button
                  type="button"
                  onClick={() => onMonthChange(currentMonth)}
                  className="rounded-lg bg-white/10 px-2 py-1 text-[10px] font-semibold text-[#E8FF1F] hover:bg-white/20 cursor-pointer"
                >
                  Hoje
                </button>
              )}
            </div>
          </div>

          {/* Navegação Desktop Pill */}
          <nav
            aria-label="Navegação principal"
            className="hidden lg:flex items-center gap-0.5 rounded-2xl border border-white/12 bg-white/[0.04] p-1"
          >
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id || (!isPj && item.id === "commitment" && activeTab === "budgets");
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onTabChange(item.id)}
                  className={`relative flex items-center gap-1.5 rounded-xl px-2 xl:px-2.5 py-1.5 text-xs font-medium whitespace-nowrap transition-all cursor-pointer ${
                    active ? "bg-white text-zinc-950 shadow-sm" : "text-zinc-400 hover:text-white hover:bg-white/[0.06]"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" />
                  <span>{item.label}</span>
                  {item.id === "transactions" && pendingReviewCount > 0 && (
                    <span className="ml-0.5 rounded-full bg-amber-400 px-1.5 text-[9px] font-bold text-black">
                      {pendingReviewCount}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Direita: Importar OFX/CSV + Privacidade + Sync + Novo Lançamento + Configurações */}
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={onOpenImport}
              title="Importar Extrato OFX ou CSV"
              aria-label="Importar extrato OFX ou CSV"
              className="hidden sm:flex h-8 items-center gap-1.5 rounded-xl border border-white/12 bg-white/[0.04] px-2.5 text-xs font-medium text-zinc-300 hover:text-white hover:bg-white/[0.08] cursor-pointer"
            >
              <FileSpreadsheet className="h-3.5 w-3.5 text-[#E8FF1F]" />
              <span className="hidden xl:inline">Importar</span>
            </button>

            <button
              type="button"
              onClick={onToggleHideValues}
              title={hideValues ? "Mostrar valores" : "Ocultar valores"}
              aria-label={hideValues ? "Mostrar valores" : "Ocultar valores"}
              className="hidden sm:flex h-8 w-8 items-center justify-center rounded-xl border border-white/10 bg-white/[0.04] text-zinc-300 hover:text-white hover:bg-white/[0.08] cursor-pointer"
            >
              {hideValues ? <EyeOff className="h-3.5 w-3.5 text-amber-300" /> : <Eye className="h-3.5 w-3.5" />}
            </button>

            <button
              type="button"
              onClick={onSyncNow}
              title={
                syncing
                  ? "Salvando e sincronizando..."
                  : !isOnline
                    ? "Sem conexão — alterações salvas no IndexedDB"
                    : syncError
                      ? `Falha ao salvar: ${syncError}. Clique para tentar novamente.`
                      : lastSyncedAt
                        ? `Sincronizado às ${lastSyncedAt}`
                        : "Status da sincronização com PostgreSQL"
              }
              aria-label="Sincronizar dados"
              className={`flex h-8 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium transition-colors cursor-pointer ${
                syncError
                  ? "border-rose-400/40 bg-rose-500/15 text-rose-200"
                  : !isOnline
                    ? "border-amber-400/40 bg-amber-400/10 text-amber-200"
                    : pendingCount > 0
                      ? "border-[#E8FF1F]/40 bg-[#E8FF1F]/10 text-[#E8FF1F]"
                      : "border-white/12 bg-white/[0.05] text-zinc-300 hover:bg-white/[0.09]"
              }`}
            >
              {syncing ? (
                <RefreshCw className="h-3.5 w-3.5 animate-spin" />
              ) : syncError ? (
                <AlertTriangle className="h-3.5 w-3.5 text-rose-300" />
              ) : isOnline ? (
                <Wifi className="h-3.5 w-3.5 text-emerald-400" />
              ) : (
                <WifiOff className="h-3.5 w-3.5 text-amber-300" />
              )}
              <span className="hidden xl:inline text-[11px]">
                {syncing
                  ? "Salvando"
                  : syncError
                    ? "Falha ao salvar"
                    : !isOnline
                      ? "Sem conexão"
                      : lastSyncedAt
                        ? `Sincronizado às ${lastSyncedAt}`
                        : "Sincronizado"}
              </span>
              {pendingCount > 0 && <span className="aureo-mono text-[11px]">{pendingCount}</span>}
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

        {/* Barra Tablet + Mobile Competência */}
        <div className="flex items-center justify-between gap-2 border-t border-white/[0.06] px-3 py-1.5 lg:hidden">
          <div className="hidden md:flex items-center gap-1 overflow-x-auto no-scrollbar">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id || (!isPj && item.id === "commitment" && activeTab === "budgets");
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

          <div className="flex md:hidden w-full items-center justify-between text-xs gap-2">
            <span className="text-[11px] text-zinc-400 truncate">
              {isPj ? user.company_name : `PF · ${user.name}`}
            </span>
            <div className="flex items-center gap-1 rounded-lg border border-white/10 bg-white/[0.04] px-1 shrink-0">
              <button
                type="button"
                onClick={() => onMonthChange(shiftMonth(month, -1))}
                aria-label="Mês anterior"
                className="flex h-7 w-7 items-center justify-center text-zinc-400"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <span className="aureo-mono text-[11px] text-white px-1">{formatMonthLabel(month)}</span>
              <button
                type="button"
                onClick={() => onMonthChange(shiftMonth(month, 1))}
                aria-label="Próximo mês"
                className="flex h-7 w-7 items-center justify-center text-zinc-400"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
              {!isCurrentMonth && (
                <button
                  type="button"
                  onClick={() => onMonthChange(currentMonth)}
                  className="rounded-md bg-white/10 px-1.5 py-0.5 text-[10px] font-semibold text-[#E8FF1F]"
                >
                  Hoje
                </button>
              )}
            </div>
          </div>
        </div>
      </header>

      {/* Banner discreto Modo Demonstração */}
      {isDemoMode && (
        <div className="border-b border-amber-400/20 bg-amber-500/[0.07] px-3 py-1.5 text-center text-[11px] text-amber-200">
          <span>
            Painel demo de <strong className="text-amber-100">{user.name}</strong> ({isPj ? user.company_name : "PF/PJ"}) — você está visualizando dados de demonstração.
          </span>{" "}
          {onOpenDemoCleanup && (
            <button
              type="button"
              onClick={onOpenDemoCleanup}
              className="ml-1 font-semibold underline text-amber-100 hover:text-white cursor-pointer"
            >
              Zerar e começar com meus dados reais →
            </button>
          )}
        </div>
      )}

      <main className="mx-auto max-w-[1440px] px-3 pt-4 md:px-6 md:pt-6">{children}</main>

      {/* Bottom Sheet "Mais" em Mobile */}
      {moreOpen && (
        <div className="fixed inset-0 z-50 flex items-end bg-black/75 backdrop-blur-sm md:hidden" onClick={() => setMoreOpen(false)}>
          <div
            className="aureo-card-solid w-full rounded-t-[28px] rounded-b-none p-5 pb-8 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <div>
                <h3 className="text-sm font-semibold text-white">Mais Opções · {isPj ? "Empresa (PJ)" : "Pessoal (PF)"}</h3>
                <p className="text-[11px] text-zinc-400">{formatMonthLabel(month, true)}</p>
              </div>
              <button
                type="button"
                onClick={() => setMoreOpen(false)}
                className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 bg-white/5 text-zinc-300"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => {
                  onTabChange("goals");
                  setMoreOpen(false);
                }}
                className="flex min-h-[48px] items-center gap-2.5 rounded-2xl border border-white/12 bg-white/[0.05] px-3.5 py-2.5 text-left text-xs font-medium text-white"
              >
                <Target className="h-4 w-4 text-[#E8FF1F]" />
                <span>Metas & Reserva</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  onTabChange(isPj ? "budgets" : "commitment");
                  setMoreOpen(false);
                }}
                className="flex min-h-[48px] items-center gap-2.5 rounded-2xl border border-white/12 bg-white/[0.05] px-3.5 py-2.5 text-left text-xs font-medium text-white"
              >
                <Activity className="h-4 w-4 text-emerald-300" />
                <span>Orçamento</span>
              </button>

              {isPj && (
                <button
                  type="button"
                  onClick={() => {
                    onTabChange("fator-r");
                    setMoreOpen(false);
                  }}
                  className="flex min-h-[48px] items-center gap-2.5 rounded-2xl border border-white/12 bg-white/[0.05] px-3.5 py-2.5 text-left text-xs font-medium text-white"
                >
                  <Building2 className="h-4 w-4 text-indigo-300" />
                  <span>Fiscal (ME & Fator R)</span>
                </button>
              )}

              {onOpenAccounts && (
                <button
                  type="button"
                  onClick={() => {
                    setMoreOpen(false);
                    onOpenAccounts();
                  }}
                  className="flex min-h-[48px] items-center gap-2.5 rounded-2xl border border-white/12 bg-white/[0.05] px-3.5 py-2.5 text-left text-xs font-medium text-white"
                >
                  <Wallet className="h-4 w-4 text-[#E8FF1F]" />
                  <span>Gerenciar Contas</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setMoreOpen(false);
                  onOpenImport();
                }}
                className="flex min-h-[48px] items-center gap-2.5 rounded-2xl border border-white/12 bg-white/[0.05] px-3.5 py-2.5 text-left text-xs font-medium text-white"
              >
                <FileSpreadsheet className="h-4 w-4 text-[#E8FF1F]" />
                <span>Importar OFX / CSV</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  onToggleHideValues();
                  setMoreOpen(false);
                }}
                className="flex min-h-[48px] items-center gap-2.5 rounded-2xl border border-white/12 bg-white/[0.05] px-3.5 py-2.5 text-left text-xs font-medium text-white"
              >
                {hideValues ? <Eye className="h-4 w-4 text-amber-300" /> : <EyeOff className="h-4 w-4 text-zinc-300" />}
                <span>{hideValues ? "Mostrar Valores" : "Ocultar Valores"}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setMoreOpen(false);
                  onOpenSettings();
                }}
                className="flex min-h-[48px] items-center gap-2.5 rounded-2xl border border-white/12 bg-white/[0.05] px-3.5 py-2.5 text-left text-xs font-medium text-white"
              >
                <Settings className="h-4 w-4 text-zinc-300" />
                <span>Configurações</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setMoreOpen(false);
                  onLogout();
                }}
                className="flex min-h-[48px] items-center gap-2.5 rounded-2xl border border-rose-500/25 bg-rose-500/10 px-3.5 py-2.5 text-left text-xs font-medium text-rose-200"
              >
                <LogOut className="h-4 w-4" />
                <span>Sair da Conta</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bottom Floating Dock (Mobile <md, 5 botões ≥44px) */}
      <nav
        aria-label="Dock móvel"
        className="fixed inset-x-2.5 bottom-2.5 z-40 flex items-center justify-around rounded-2xl border border-white/15 bg-zinc-950/92 px-1.5 pt-1.5 pb-[max(0.45rem,env(safe-area-inset-bottom))] backdrop-blur-2xl md:hidden shadow-2xl"
      >
        {mobilePrimaryItems.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onTabChange(item.id)}
              className={`flex min-h-[46px] flex-1 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1 text-[10px] font-medium transition-colors ${
                active ? (isPj ? "text-indigo-300" : "text-[#E8FF1F]") : "text-zinc-400"
              }`}
            >
              <Icon className="h-4 w-4" />
              <span className="truncate max-w-full">{item.shortLabel}</span>
            </button>
          );
        })}

        <button
          type="button"
          onClick={() => setMoreOpen(true)}
          className={`flex min-h-[46px] flex-1 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1 text-[10px] font-medium transition-colors ${
            isMoreTabActive ? (isPj ? "text-indigo-300" : "text-[#E8FF1F]") : "text-zinc-400"
          }`}
        >
          <Menu className="h-4 w-4" />
          <span>Mais</span>
        </button>
      </nav>
    </div>
  );
}
