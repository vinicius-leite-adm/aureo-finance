import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileSpreadsheet,
  HelpCircle,
  Plus,
  ShieldAlert,
  ShieldCheck,
  Target,
  Wallet,
} from "lucide-react";
import { updateTransaction } from "../../lib/api";
import FinanceBento, { type FinanceBentoCurrency } from "../ui/finance-bento";
import { formatBRL, formatDateBR, formatDecimalBR, formatMonthLabel, formatPct, maskMoney, pluralize } from "../../lib/format";
import type { AppTab, DashboardPayload, FinanceScope } from "../../types/finance";

interface OverviewViewProps {
  dashboard: DashboardPayload;
  scope: FinanceScope;
  hideValues?: boolean;
  onNavigate: (tab: AppTab) => void;
  onRefresh: () => void;
  onOpenAccounts: () => void;
  onOpenImport: () => void;
  onOpenNewExpense: () => void;
}

const CURRENCIES: FinanceBentoCurrency[] = [
  { code: "BRL", symbol: "R$", rate: 1 },
  { code: "USD", symbol: "US$", rate: 0.18 },
];

export function OverviewView({
  dashboard,
  scope,
  hideValues = false,
  onNavigate,
  onRefresh,
  onOpenAccounts,
  onOpenImport,
  onOpenNewExpense,
}: OverviewViewProps) {
  const bentoData = useMemo(() => dashboard.bento, [dashboard.bento]);
  const { fator_r: fr, commitment, emergency_fund: ef, pj_dre: dre, budgets, cashflow } = dashboard;
  const isPj = scope === "PJ_ME";
  const [showCalcMemory, setShowCalcMemory] = useState(false);
  const [pjDelayPct, setPjDelayPct] = useState(0);
  const [payingNext, setPayingNext] = useState(false);

  const alertBudgets = budgets.items.filter((b) => b.status !== "no_ritmo").length;
  const hiddenPaymentsCount = Math.max(0, (bentoData.payments_all_count || 0) - bentoData.payments.length);

  // Simulação de atraso de recebíveis PJ sem alterar dados reais
  const delayedCashImpact = dre ? Math.round((dre.pending_revenue * pjDelayPct) / 100 * 100) / 100 : 0;
  const simulatedFreeCashPj = dre ? Math.round((dre.free_cash_after_taxes - delayedCashImpact) * 100) / 100 : 0;
  const isEmptyRealWorkspace = !dashboard.is_demo_mode && dashboard.transactions.length === 0;
  const missingReserveSetup = !isPj && !ef.goal && cashflow.current_balance > 0;
  const pjNoNewInflows = Math.round((cashflow.current_balance - cashflow.pending_expense) * 100) / 100;

  const handlePayNextAction = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!cashflow.next_action?.id || payingNext) return;
    setPayingNext(true);
    try {
      await updateTransaction(cashflow.next_action.id, { status: "paid" });
      onRefresh();
    } finally {
      setPayingNext(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Início Guiado quando o usuário zerou os dados demo e ainda não lançou movimentações */}
      {isEmptyRealWorkspace && (
        <div className="aureo-card border-[#E8FF1F]/25 bg-[#E8FF1F]/[0.04] p-4 sm:p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[#E8FF1F]">
                Início guiado · Base real pronta
              </span>
              <h2 className="mt-0.5 text-base font-semibold text-white">
                Configure sua estrutura em 4 passos para acompanhar seus números reais
              </h2>
            </div>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4 text-xs">
            <button
              type="button"
              onClick={onOpenAccounts}
              className="flex min-h-[48px] items-center justify-between gap-2 rounded-2xl border border-white/12 bg-black/50 px-3.5 py-2.5 text-left hover:border-white/30 cursor-pointer"
            >
              <div>
                <div className="font-semibold text-white">1. Saldo inicial das Contas</div>
                <div className="text-[11px] text-zinc-400">Ajustar saldo e data inicial</div>
              </div>
              <Wallet className="h-4 w-4 shrink-0 text-[#E8FF1F]" />
            </button>
            <button
              type="button"
              onClick={onOpenNewExpense}
              className="flex min-h-[48px] items-center justify-between gap-2 rounded-2xl border border-white/12 bg-black/50 px-3.5 py-2.5 text-left hover:border-white/30 cursor-pointer"
            >
              <div>
                <div className="font-semibold text-white">2. Primeiro lançamento</div>
                <div className="text-[11px] text-zinc-400">Renda, despesa fixa ou IA</div>
              </div>
              <Plus className="h-4 w-4 shrink-0 text-[#E8FF1F]" />
            </button>
            <button
              type="button"
              onClick={onOpenImport}
              className="flex min-h-[48px] items-center justify-between gap-2 rounded-2xl border border-white/12 bg-black/50 px-3.5 py-2.5 text-left hover:border-white/30 cursor-pointer"
            >
              <div>
                <div className="font-semibold text-white">3. Importar OFX ou CSV</div>
                <div className="text-[11px] text-zinc-400">Trazer histórico bancário</div>
              </div>
              <FileSpreadsheet className="h-4 w-4 shrink-0 text-indigo-300" />
            </button>
            <button
              type="button"
              onClick={() => onNavigate("goals")}
              className="flex min-h-[48px] items-center justify-between gap-2 rounded-2xl border border-white/12 bg-black/50 px-3.5 py-2.5 text-left hover:border-white/30 cursor-pointer"
            >
              <div>
                <div className="font-semibold text-white">4. Reserva & Primeira Meta</div>
                <div className="text-[11px] text-zinc-400">Definir fôlego e objetivo</div>
              </div>
              <Target className="h-4 w-4 shrink-0 text-emerald-300" />
            </button>
          </div>
        </div>
      )}

      {/* Decisão em 10 segundos: 4 métricas de topo + Como foi calculado? */}
      <div className="aureo-card p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span
              className={`h-2 w-2 rounded-full ${isPj ? "bg-indigo-400" : "bg-[#E8FF1F]"}`}
            />
            <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
              Painel Executivo · {isPj ? dashboard.user.company_name : dashboard.user.name} · {formatMonthLabel(dashboard.month, true)}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setShowCalcMemory((v) => !v)}
            className="flex items-center gap-1 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1 text-[11px] text-zinc-300 hover:text-white cursor-pointer"
          >
            <HelpCircle className="h-3 w-3 text-[#E8FF1F]" />
            <span>Como foi calculado?</span>
            {showCalcMemory ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
          </button>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <button
            type="button"
            onClick={onOpenAccounts}
            className="rounded-2xl border border-white/8 bg-black/40 p-3.5 text-left transition-colors hover:border-white/25 cursor-pointer"
          >
            <div className="flex items-center justify-between text-[11px] text-zinc-400">
              <span>Saldo em Conta ({isPj ? "PJ" : "PF"})</span>
              <span className="text-[10px] text-zinc-500">Contas →</span>
            </div>
            <div className="aureo-mono mt-1 text-lg sm:text-xl font-light text-white">
              {maskMoney(formatBRL(cashflow.current_balance), hideValues)}
            </div>
            <div className="mt-0.5 text-[11px] text-zinc-500 truncate">
              Fechamento previsto: {maskMoney(formatBRL(cashflow.projected_end_balance), hideValues)}
            </div>
          </button>

          <button
            type="button"
            onClick={() => onNavigate(missingReserveSetup ? "goals" : "cashflow")}
            className="rounded-2xl border border-white/8 bg-black/40 p-3.5 text-left transition-colors hover:border-white/25 cursor-pointer"
          >
            <div className="text-[11px] text-zinc-400">
              {isPj
                ? "Caixa Livre Pós-Tributos"
                : missingReserveSetup
                  ? "Falta revisar sua reserva"
                  : (cashflow.safe_to_spend ?? 0) < 0
                    ? "Déficit previsto a cobrir"
                    : `Disponível no mês (${formatMonthLabel(dashboard.month)})`}
            </div>
            <div
              className={`aureo-mono mt-1 text-lg sm:text-xl font-light ${
                isPj
                  ? simulatedFreeCashPj >= 0
                    ? "text-[#E8FF1F]"
                    : "text-rose-300"
                  : (cashflow.safe_to_spend ?? 0) >= 0
                    ? "text-[#E8FF1F]"
                    : "text-rose-300"
              }`}
            >
              {isPj
                ? maskMoney(formatBRL(dre ? simulatedFreeCashPj : cashflow.safe_to_spend ?? 0), hideValues)
                : maskMoney(formatBRL(cashflow.safe_to_spend ?? 0), hideValues)}
            </div>
            <div className="mt-0.5 text-[11px] text-zinc-500 truncate">
              {isPj && dre
                ? `Provisão a guardar: ${maskMoney(formatBRL(dre.additional_tax_reserve_needed ?? dre.total_tax_provision), hideValues)}`
                : missingReserveSetup
                  ? "Vincule uma reserva em Metas →"
                  : `Reserva separada: ${maskMoney(formatBRL(cashflow.reserved_liquid_total ?? 0), hideValues)}`}
            </div>
          </button>

          <button
            type="button"
            onClick={() => onNavigate("goals")}
            className="rounded-2xl border border-white/8 bg-black/40 p-3.5 text-left transition-colors hover:border-white/25 cursor-pointer"
          >
            <div className="text-[11px] text-zinc-400">{isPj ? "Runway Operacional" : "Reserva de Emergência"}</div>
            <div className="aureo-mono mt-1 text-lg sm:text-xl font-light text-white">
              {formatDecimalBR(ef.months_covered, 1)}{" "}
              <span className="text-xs text-zinc-400">/ {ef.target_months} meses</span>
            </div>
            <div className="mt-0.5 text-[11px] text-zinc-500 truncate">
              {formatPct(ef.progress_pct, 0)} de {maskMoney(formatBRL(ef.effective_target), hideValues)}
            </div>
          </button>

          <div className="rounded-2xl border border-white/8 bg-black/40 p-3.5 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-400">
                <span>{cashflow.next_action ? cashflow.next_action.title : "Pendências no Mês"}</span>
                {cashflow.next_action?.id && (
                  <button
                    type="button"
                    disabled={payingNext}
                    onClick={(e) => void handlePayNextAction(e)}
                    className="inline-flex items-center gap-1 rounded-lg bg-[#E8FF1F]/15 px-2 py-0.5 text-[10px] font-semibold text-[#E8FF1F] hover:bg-[#E8FF1F]/25 disabled:opacity-50 cursor-pointer"
                  >
                    <Check className="h-2.5 w-2.5" />
                    <span>
                      {payingNext
                        ? "Salvando..."
                        : cashflow.next_action.tx_type === "income"
                          ? "Registrar recebimento"
                          : "Registrar pagamento"}
                    </span>
                  </button>
                )}
              </div>
              <div
                className={`aureo-mono mt-1 text-lg sm:text-xl font-light ${
                  cashflow.next_action
                    ? cashflow.next_action.severity === "danger"
                      ? "text-rose-300"
                      : "text-amber-200"
                    : "text-zinc-200"
                }`}
              >
                {maskMoney(formatBRL(cashflow.next_action?.amount ?? cashflow.pending_expense), hideValues)}
              </div>
            </div>
            <div className="mt-0.5 text-[11px] text-zinc-400">
              {cashflow.next_action?.detail ||
                (cashflow.overdue_count > 0 ? (
                  <span className="text-rose-300">
                    {pluralize(cashflow.overdue_count, "conta em atraso", "contas em atraso")}
                  </span>
                ) : (
                  <span className="text-zinc-400">Nenhuma conta em atraso</span>
                ))}
            </div>
          </div>
        </div>

        {/* Linha explicativa direta da conta do mês */}
        <button
          type="button"
          onClick={() => onNavigate("cashflow")}
          className="flex w-full flex-wrap items-center justify-between gap-2 rounded-xl border border-white/8 bg-white/[0.025] px-3.5 py-2 text-left text-[11px] text-zinc-300 hover:border-white/20 cursor-pointer"
        >
          {isPj ? (
            <span className="aureo-mono">
              {maskMoney(formatBRL(cashflow.current_balance), hideValues)} em conta −{" "}
              {maskMoney(formatBRL(cashflow.pending_expense), hideValues)} a pagar ={" "}
              <strong className="text-white">{maskMoney(formatBRL(pjNoNewInflows), hideValues)}</strong> sem novas entradas · +{" "}
              {maskMoney(formatBRL(cashflow.pending_income), hideValues)} previstos ={" "}
              <strong className="text-indigo-200">{maskMoney(formatBRL(cashflow.projected_end_balance), hideValues)}</strong>
            </span>
          ) : (
            <span className="aureo-mono">
              {maskMoney(formatBRL(cashflow.current_balance), hideValues)} em conta +{" "}
              {maskMoney(formatBRL(cashflow.pending_income), hideValues)} a receber −{" "}
              {maskMoney(formatBRL(cashflow.pending_expense), hideValues)} a pagar = Fechamento previsto{" "}
              <strong className="text-[#E8FF1F]">{maskMoney(formatBRL(cashflow.projected_end_balance), hideValues)}</strong>
            </span>
          )}
          <span className="text-[10px] font-semibold text-zinc-400">Ver fluxo completo →</span>
        </button>

        {/* Memória de cálculo transparente */}
        {showCalcMemory && (
          <div className="rounded-2xl border border-white/12 bg-black/60 p-4 text-xs text-zinc-300 space-y-2">
            {isPj && dre ? (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div>
                  <strong className="text-white">Provisão de Tributos (Comp. {dre.month}):</strong>
                  <p className="text-zinc-400 mt-0.5">
                    DAS ({formatPct(dre.effective_das_rate_pct, 2)} = {formatBRL(dre.das_provision)}) + INSS ({formatBRL(dre.inss_provision)}) + IRRF ({formatBRL(dre.irrf_provision)}) = <strong className="text-white">{formatBRL(dre.total_tax_provision)}</strong>.
                  </p>
                </div>
                <div>
                  <strong className="text-white">Falta Reservar vs Caixa Livre:</strong>
                  <p className="text-zinc-400 mt-0.5">
                    Já pago/agendado: {formatBRL(dre.das_already_scheduled_or_paid || 0)} → Reserva tributária adicional: <strong className="text-amber-200">{formatBRL(dre.additional_tax_reserve_needed ?? 0)}</strong>.
                  </p>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  <strong className="text-white">Disponível com segurança:</strong> Saldo atual ({formatBRL(cashflow.current_balance)}) − Despesas pendentes do mês ({formatBRL(cashflow.pending_expense)}) − Reservas de metas ({formatBRL(cashflow.reserved_liquid_total ?? 0)}) − Teto essencial restante ({formatBRL(cashflow.unspent_essential_budget ?? 0)}). Receitas previstas de {formatBRL(cashflow.pending_income)} seguem na projeção do mês.
                </span>
              </div>
            )}
          </div>
        )}

        {/* Simulador rápido de atraso de recebíveis PJ */}
        {isPj && dre && dre.pending_revenue > 0 && (
          <div className="flex flex-col gap-2 rounded-2xl border border-indigo-400/20 bg-indigo-500/[0.06] px-4 py-2.5 sm:flex-row sm:items-center sm:justify-between text-xs">
            <div className="text-zinc-300">
              <strong className="text-indigo-200">Simular atraso de recebimento PJ:</strong>{" "}
              {pjDelayPct === 0
                ? `Todo o pendente (${formatBRL(dre.pending_revenue)}) entra este mês.`
                : `${pjDelayPct}% atrasado (${formatBRL(delayedCashImpact)}) → Caixa livre cai para ${formatBRL(simulatedFreeCashPj)}.`}
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <input
                type="range"
                min={0}
                max={100}
                step={25}
                value={pjDelayPct}
                onChange={(e) => setPjDelayPct(Number(e.target.value))}
                aria-label="Percentual de atraso nos recebíveis PJ"
                className="w-28 accent-indigo-400 cursor-pointer"
              />
              <span className="aureo-mono w-10 text-right text-indigo-200">{pjDelayPct}%</span>
            </div>
          </div>
        )}
      </div>

      {/* Faixa de Alertas Contextuais (PF ou PJ_ME) */}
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
                  fr.current_annex === "III" ? "bg-[#E8FF1F]/15 text-[#E8FF1F]" : "bg-amber-400/15 text-amber-300"
                }`}
              >
                {fr.current_annex === "III" ? <CheckCircle2 className="h-4 w-4" /> : <AlertTriangle className="h-4 w-4" />}
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-white">
                  <span>Fator R (ME): {formatPct(fr.fator_r_pct, 2)}</span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                      fr.current_annex === "III" ? "bg-[#E8FF1F]/15 text-[#E8FF1F]" : "bg-amber-400/20 text-amber-200"
                    }`}
                  >
                    Anexo {fr.current_annex} · {formatPct(fr.effective_rate_pct, 2)}
                  </span>
                </div>
                <p className="mt-0.5 text-[11px] text-zinc-400 truncate">
                  {fr.current_annex === "V"
                    ? `Ajuste pró-labore p/ ${formatBRL(fr.min_pro_labore_this_month)} e economize ${formatBRL(fr.comparison.annual_savings)}/ano`
                    : `Folha 12M protegida acima de 28%. Economia anual estimada de ${formatBRL(fr.comparison.annual_savings)}`}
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
                  <span>Lucro Distribuível: {dre ? maskMoney(formatBRL(dre.distributable_profit), hideValues) : "—"}</span>
                  <span className="rounded-full bg-indigo-500/20 px-2 py-0.5 text-[10px] text-indigo-200">
                    Tributos (DAS+INSS+IRRF): {dre ? maskMoney(formatBRL(dre.total_tax_provision), hideValues) : "—"}
                  </span>
                </div>
                <p className="mt-0.5 text-[11px] text-zinc-400 truncate">
                  {hiddenPaymentsCount > 0
                    ? `+ ${pluralize(hiddenPaymentsCount, "pagamento pendente", "pagamentos pendentes")} além do resumo · Toque para abrir`
                    : dre
                      ? `Caixa PJ livre pós-impostos: ${maskMoney(formatBRL(dre.free_cash_after_taxes), hideValues)}`
                      : "Acesse o Fluxo de caixa para ver a DRE completa"}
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
                  <span>Reserva de Emergência: {formatDecimalBR(ef.months_covered, 1)} meses cobertos</span>
                  <span className="rounded-full bg-[#E8FF1F]/15 px-2 py-0.5 text-[10px] font-semibold text-[#E8FF1F]">
                    Meta {ef.target_months}M ({formatPct(ef.progress_pct, 0)})
                  </span>
                </div>
                <p className="mt-0.5 text-[11px] text-zinc-400 truncate">
                  {maskMoney(formatBRL(ef.current_amount), hideValues)} de {maskMoney(formatBRL(ef.effective_target), hideValues)} · Base {formatBRL(ef.monthly_essential_cost)}/mês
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
                    {alertBudgets > 0 ? pluralize(alertBudgets, "alerta de orçamento", "alertas de orçamento") : "Orçamento no ritmo"}
                  </span>
                </div>
                <p className="mt-0.5 text-[11px] text-zinc-400 truncate">
                  {hiddenPaymentsCount > 0
                    ? `+ ${pluralize(hiddenPaymentsCount, "pagamento no fluxo", "pagamentos no fluxo")} · Margem livre ${maskMoney(formatBRL(commitment.free_margin_brl), hideValues)}`
                    : `${maskMoney(formatBRL(commitment.fixed_scope_total), hideValues)} em fixas/parcelas · Margem livre ${maskMoney(formatBRL(commitment.free_margin_brl), hideValues)}`}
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
        hideValues={hideValues}
        onOpenCashflow={() => onNavigate("cashflow")}
        title={isPj ? "Visão geral · Empresa" : "Visão geral · Pessoal"}
        subtitle={
          isPj
            ? `${dashboard.user.company_name} · Caixa, obrigações e resultado ME`
            : `Olá, ${dashboard.user.name} · Patrimônio e Caixa Pessoal (${formatDateBR(new Date().toISOString())})`
        }
        avatar={dashboard.user.avatar_url || undefined}
        avatarAlt={dashboard.user.name}
      />
    </div>
  );
}
