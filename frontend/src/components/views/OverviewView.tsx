import React, { useMemo } from "react";
import { AlertTriangle, ArrowUpRight, CheckCircle2, ShieldAlert, ShieldCheck, Wallet } from "lucide-react";
import FinanceBento, { type FinanceBentoCurrency } from "../ui/finance-bento";
import { formatBRL, formatPct } from "../../lib/format";
import type { AppTab, DashboardPayload, FinanceScope } from "../../types/finance";

interface OverviewViewProps {
  dashboard: DashboardPayload;
  scope: FinanceScope;
  onNavigate: (tab: AppTab) => void;
}

const CURRENCIES: FinanceBentoCurrency[] = [
  { code: "BRL", symbol: "R$", rate: 1 },
  { code: "USD", symbol: "US$", rate: 0.18 },
];

export function OverviewView({ dashboard, scope, onNavigate }: OverviewViewProps) {
  const bentoData = useMemo(() => dashboard.bento, [dashboard.bento]);
  const { fator_r: fr, commitment, emergency_fund: ef, pj_dre: dre, budgets } = dashboard;
  const isPj = scope === "PJ_ME";

  const alertBudgets = budgets.items.filter((b) => b.status !== "no_ritmo").length;

  return (
    <div className="space-y-4">
      {/* Faixa de Alertas Contextuais (PF ou PJ_ME estritamente separados) */}
      {isPj ? (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <button
            type="button"
            onClick={() => onNavigate("fator-r")}
            className="aureo-card flex items-center justify-between gap-4 px-4 py-3.5 sm:px-5 text-left transition-colors hover:border-white/25 cursor-pointer"
          >
            <div className="flex items-center gap-3 min-w-0">
              <div
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                  fr.current_annex === "III"
                    ? "bg-[#E8FF1F]/15 text-[#E8FF1F]"
                    : "bg-amber-400/15 text-amber-300"
                }`}
              >
                {fr.current_annex === "III" ? <CheckCircle2 className="h-4 w-4" /> : <AlertTriangle className="h-4 w-4" />}
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-white">
                  <span>Fator R (ME): {formatPct(fr.fator_r_pct, 2)}</span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                      fr.current_annex === "III"
                        ? "bg-[#E8FF1F]/15 text-[#E8FF1F]"
                        : "bg-amber-400/20 text-amber-200"
                    }`}
                  >
                    Anexo {fr.current_annex} · {formatPct(fr.effective_rate_pct, 2)}
                  </span>
                </div>
                <p className="mt-0.5 text-[11px] text-zinc-400 truncate">
                  {fr.current_annex === "V"
                    ? `Ajuste pró-labore p/ ${formatBRL(fr.min_pro_labore_this_month)} e economize ${formatBRL(fr.comparison.annual_savings)}/ano`
                    : `Folha 12M protegida acima de 28%. Economia anual de ${formatBRL(fr.comparison.annual_savings)}`}
                </p>
              </div>
            </div>
            <ArrowUpRight className="h-4 w-4 shrink-0 text-zinc-400" />
          </button>

          <button
            type="button"
            onClick={() => onNavigate("cashflow")}
            className="aureo-card flex items-center justify-between gap-4 px-4 py-3.5 sm:px-5 text-left transition-colors hover:border-white/25 cursor-pointer"
          >
            <div className="flex items-center gap-3 min-w-0">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-indigo-500/15 text-indigo-300">
                <ShieldCheck className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-white">
                  <span>Lucro Distribuível: {dre ? formatBRL(dre.distributable_profit) : "—"}</span>
                  <span className="rounded-full bg-indigo-500/20 px-2 py-0.5 text-[10px] text-indigo-200">
                    Provisão DAS {dre ? formatBRL(dre.total_tax_provision) : "—"}
                  </span>
                </div>
                <p className="mt-0.5 text-[11px] text-zinc-400 truncate">
                  {dre
                    ? `Caixa PJ livre pós-impostos: ${formatBRL(dre.free_cash_after_taxes)} · Runway ${ef.months_covered} meses`
                    : "Acesse o Fluxo de Caixa para ver a DRE completa"}
                </p>
              </div>
            </div>
            <ArrowUpRight className="h-4 w-4 shrink-0 text-zinc-400" />
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <button
            type="button"
            onClick={() => onNavigate("goals")}
            className="aureo-card flex items-center justify-between gap-4 px-4 py-3.5 sm:px-5 text-left transition-colors hover:border-white/25 cursor-pointer"
          >
            <div className="flex items-center gap-3 min-w-0">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#E8FF1F]/15 text-[#E8FF1F]">
                <Wallet className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-white">
                  <span>Reserva de Emergência: {ef.months_covered} meses cobertos</span>
                  <span className="rounded-full bg-[#E8FF1F]/15 px-2 py-0.5 text-[10px] font-semibold text-[#E8FF1F]">
                    Meta {ef.target_months}M ({formatPct(ef.progress_pct, 0)})
                  </span>
                </div>
                <p className="mt-0.5 text-[11px] text-zinc-400 truncate">
                  {formatBRL(ef.current_amount)} acumulados de {formatBRL(ef.effective_target)} · Custo essencial {formatBRL(ef.monthly_essential_cost)}/mês
                </p>
              </div>
            </div>
            <ArrowUpRight className="h-4 w-4 shrink-0 text-zinc-400" />
          </button>

          <button
            type="button"
            onClick={() => onNavigate("commitment")}
            className="aureo-card flex items-center justify-between gap-4 px-4 py-3.5 sm:px-5 text-left transition-colors hover:border-white/25 cursor-pointer"
          >
            <div className="flex items-center gap-3 min-w-0">
              <div
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                  commitment.health_band === "saudavel"
                    ? "bg-emerald-400/15 text-emerald-300"
                    : commitment.health_band === "atencao"
                      ? "bg-amber-400/15 text-amber-300"
                      : "bg-rose-400/15 text-rose-300"
                }`}
              >
                <ShieldAlert className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-white">
                  <span>Comprometimento PF: {formatPct(commitment.commitment_pct, 1)}</span>
                  <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] text-zinc-300">
                    {alertBudgets > 0 ? `${alertBudgets} alerta(s) orçamento` : "Orçamento no ritmo"}
                  </span>
                </div>
                <p className="mt-0.5 text-[11px] text-zinc-400 truncate">
                  {formatBRL(commitment.fixed_scope_total)} em fixas/parcelas · Margem livre {formatBRL(commitment.free_margin_brl)}
                </p>
              </div>
            </div>
            <ArrowUpRight className="h-4 w-4 shrink-0 text-zinc-400" />
          </button>
        </div>
      )}

      <FinanceBento
        data={bentoData}
        currencies={CURRENCIES}
        title={isPj ? "Visão geral · Empresa" : "Visão geral · Pessoal"}
        subtitle={
          isPj
            ? `${dashboard.user.company_name} · CNPJ ${dashboard.user.cnpj}`
            : `Olá, ${dashboard.user.name.split(" ")[0]} · Patrimônio e Caixa Pessoal`
        }
        avatar={dashboard.user.avatar_url || undefined}
        avatarAlt={dashboard.user.name}
      />
    </div>
  );
}
