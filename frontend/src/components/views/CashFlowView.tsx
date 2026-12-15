import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowRightLeft,
  CalendarClock,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  Edit3,
  LineChart,
  Plus,
  Repeat,
  RotateCcw,
  ShieldCheck,
  Table2,
  Trash2,
} from "lucide-react";
import {
  createCreditCard,
  deleteCreditCard,
  deleteTransaction,
  generateRecurring,
  payCardStatement,
  refundCardStatement,
  transferPjToPf,
  updateTransaction,
} from "../../lib/api";
import { formatBRL, formatBRLCompact, formatDateBR, formatMonthLabel, formatPct, maskMoney, pluralize } from "../../lib/format";
import type { Account, CashFlowAnalysis, CashFlowItem, FinanceScope, PjDreAnalysis, Transaction } from "../../types/finance";

interface CashFlowViewProps {
  scope: FinanceScope;
  month: string;
  onMonthChange: (nextMonth: string) => void;
  cashflow: CashFlowAnalysis;
  pjDre: PjDreAnalysis | null;
  accounts?: Account[];
  hideValues?: boolean;
  onEditTransaction: (tx: Transaction) => void;
  onOpenNewExpense: () => void;
  onRefresh: () => void;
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

export function CashFlowView({
  scope,
  month,
  onMonthChange,
  cashflow,
  pjDre,
  accounts = [],
  hideValues = false,
  onEditTransaction,
  onOpenNewExpense,
  onRefresh,
}: CashFlowViewProps) {
  const [itemFilter, setItemFilter] = useState<"all" | "pending" | "overdue" | "paid">("all");
  const [chartView, setChartView] = useState<"chart" | "table">("chart");
  const [hoverDayIdx, setHoverDayIdx] = useState<number | null>(null);
  const [busyMsg, setBusyMsg] = useState("");

  // Modal transferência PJ -> PF
  const [showTransfer, setShowTransfer] = useState(false);
  const [transferAmount, setTransferAmount] = useState("5400");
  const [transferType, setTransferType] = useState<"pro_labore" | "distribuicao_lucros">("pro_labore");

  // Novo cartão
  const [showNewCard, setShowNewCard] = useState(false);
  const [cardName, setCardName] = useState("");
  const [cardBrand, setCardBrand] = useState("Mastercard");
  const [cardClosing, setCardClosing] = useState("5");
  const [cardDue, setCardDue] = useState("12");
  const [cardLimit, setCardLimit] = useState("12000");

  // Pagamento parcial por cartão
  const [partialCardId, setPartialCardId] = useState<string | null>(null);
  const [partialAmount, setPartialAmount] = useState("");

  const monthLabel = formatMonthLabel(month, true);
  const pjCashAccBalance = useMemo(
    () => accounts.filter((a) => a.scope === "PJ_ME").reduce((s, a) => s + a.balance, 0),
    [accounts],
  );
  const pfCashAccBalance = useMemo(
    () => accounts.filter((a) => a.scope === "PF" && (a.account_type === "checking" || a.account_type === "savings")).reduce((s, a) => s + a.balance, 0),
    [accounts],
  );

  const filteredItems = useMemo(() => {
    return cashflow.items.filter((it) => {
      if (itemFilter === "all") return true;
      if (itemFilter === "pending") return it.status === "pending";
      if (itemFilter === "overdue") return it.effective_status === "overdue";
      return it.status === "paid";
    });
  }, [cashflow.items, itemFilter]);

  const handleToggleStatus = async (it: CashFlowItem) => {
    await updateTransaction(it.id, { status: it.status === "paid" ? "pending" : "paid" });
    onRefresh();
  };

  const handleGenerateRecurring = async () => {
    const res = await generateRecurring(scope, month);
    setBusyMsg(
      res.created_count > 0
        ? `${res.created_count} conta(s) recorrente(s) lançada(s) para ${monthLabel}.`
        : `Todas as fixas já estão lançadas em ${monthLabel}.`,
    );
    onRefresh();
  };

  const handleTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    const val = Number(transferAmount);
    if (!(val > 0)) return;
    await transferPjToPf({
      amount: val,
      transfer_type: transferType,
    });
    setShowTransfer(false);
    setBusyMsg(`Transferência atômica de ${formatBRL(val)} lançada (saída PJ + entrada PF vinculadas).`);
    onRefresh();
  };

  const handleAddCard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cardName.trim()) return;
    await createCreditCard({
      scope,
      name: cardName.trim(),
      brand: cardBrand,
      closing_day: Math.max(1, Math.min(28, Number(cardClosing) || 5)),
      due_day: Math.max(1, Math.min(28, Number(cardDue) || 12)),
      credit_limit: Number(cardLimit) || 10000,
      accent_color: scope === "PJ_ME" ? "#34D399" : "#A9B2FF",
    });
    setCardName("");
    setShowNewCard(false);
    onRefresh();
  };

  const handlePayStatement = async (cardId: string, customAmount?: number) => {
    const res = await payCardStatement(cardId, month, customAmount);
    setPartialCardId(null);
    setPartialAmount("");
    setBusyMsg(
      `Fatura paga: ${formatBRL(res.paid_amount)} (${pluralize(res.paid_count, "item", "itens")})` +
        (res.remaining_amount && res.remaining_amount > 0 ? ` · Restante aberto: ${formatBRL(res.remaining_amount)}` : "."),
    );
    onRefresh();
  };

  const handleRefundStatement = async (cardId: string) => {
    const res = await refundCardStatement(cardId, month);
    setBusyMsg(`Estorno realizado: ${formatBRL(res.refunded_amount)} devolvido para a conta (${pluralize(res.refunded_count, "item", "itens")}).`);
    onRefresh();
  };

  // Gráfico SVG com linha sólida (realizado) e tracejada (projetado) + marcador Hoje
  const chart = useMemo(() => {
    const pts = cashflow.daily_series;
    if (!pts.length) return null;
    const W = 780;
    const H = 225;
    const padL = 64;
    const padR = 16;
    const padT = 20;
    const padB = 30;
    const vals = pts.map((p) => p.balance);
    const minVal = Math.min(0, ...vals) * 1.1;
    const maxVal = Math.max(1000, ...vals) * 1.1;
    const span = Math.max(100, maxVal - minVal);

    const xAt = (i: number) => padL + (i / Math.max(1, pts.length - 1)) * (W - padL - padR);
    const yAt = (v: number) => H - padB - ((v - minVal) / span) * (H - padT - padB);

    const coords = pts.map((p, i): [number, number] => [xAt(i), yAt(p.balance)]);
    const pathAll = coords.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
    const firstProjIdx = pts.findIndex((p) => p.is_projected);
    const splitIdx = firstProjIdx === -1 ? pts.length - 1 : Math.max(0, firstProjIdx - 1);

    const realizedCoords = coords.slice(0, splitIdx + 1);
    const projectedCoords = coords.slice(splitIdx);
    const realizedPath =
      realizedCoords.length > 1
        ? realizedCoords.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ")
        : "";
    const projectedPath =
      projectedCoords.length > 1
        ? projectedCoords.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ")
        : "";

    const zeroY = yAt(0);
    const areaAll = `${pathAll} L${coords[coords.length - 1][0].toFixed(1)},${Math.min(H - padB, zeroY).toFixed(1)} L${coords[0][0].toFixed(1)},${Math.min(H - padB, zeroY).toFixed(1)} Z`;
    const todayIso = new Date().toISOString().slice(0, 10);
    const todayIdx = pts.findIndex((p) => p.date === todayIso);

    return {
      W,
      H,
      padL,
      padR,
      padT,
      padB,
      pts,
      xAt,
      yAt,
      realizedPath,
      projectedPath,
      areaAll,
      zeroY,
      todayIdx,
      minVal,
      maxVal,
    };
  }, [cashflow.daily_series]);

  const activeDay =
    hoverDayIdx !== null
      ? cashflow.daily_series[hoverDayIdx]
      : cashflow.daily_series[cashflow.daily_series.length - 1];

  const numericTransfer = Number(transferAmount) || 0;

  return (
    <div className="space-y-5">
      {/* Cabeçalho Fluxo + Ações */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onMonthChange(shiftMonth(month, -1))}
            aria-label="Mês anterior"
            className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/12 bg-white/[0.04] text-zinc-300 hover:text-white cursor-pointer"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <div className="min-w-[148px] text-center">
            <div className="text-sm font-semibold text-white">{monthLabel}</div>
            <div className="text-[11px] text-zinc-400">
              {scope === "PJ_ME" ? "Caixa Empresarial (PJ)" : "Caixa Pessoal (PF)"}
            </div>
          </div>
          <button
            type="button"
            onClick={() => onMonthChange(shiftMonth(month, 1))}
            aria-label="Próximo mês"
            className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/12 bg-white/[0.04] text-zinc-300 hover:text-white cursor-pointer"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
          {month !== new Date().toISOString().slice(0, 7) && (
            <button
              type="button"
              onClick={() => onMonthChange(new Date().toISOString().slice(0, 7))}
              className="rounded-xl border border-white/12 bg-white/[0.06] px-2.5 py-2 text-xs font-semibold text-[#E8FF1F] hover:bg-white/[0.12] cursor-pointer"
            >
              Hoje
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleGenerateRecurring()}
            className="flex items-center gap-1.5 rounded-xl border border-white/14 bg-white/[0.05] px-3 py-2 text-xs font-medium text-zinc-200 hover:bg-white/[0.1] cursor-pointer"
          >
            <Repeat className="h-3.5 w-3.5" />
            <span>Gerar Fixas do Mês</span>
          </button>
          {scope === "PJ_ME" && (
            <button
              type="button"
              onClick={() => setShowTransfer((v) => !v)}
              className="flex items-center gap-1.5 rounded-xl border border-indigo-400/40 bg-indigo-500/15 px-3 py-2 text-xs font-semibold text-indigo-200 hover:bg-indigo-500/25 cursor-pointer"
            >
              <ArrowRightLeft className="h-3.5 w-3.5" />
              <span>Transferir PJ → PF</span>
            </button>
          )}
          <button
            type="button"
            onClick={onOpenNewExpense}
            className="flex items-center gap-1.5 rounded-xl bg-[#E8FF1F] px-3.5 py-2 text-xs font-semibold text-black cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Novo Lançamento</span>
          </button>
        </div>
      </div>

      {busyMsg && (
        <div className="flex items-center justify-between rounded-2xl border border-emerald-400/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-200">
          <span>{busyMsg}</span>
          <button type="button" onClick={() => setBusyMsg("")} className="text-emerald-300 underline cursor-pointer">
            OK
          </button>
        </div>
      )}

      {/* Aviso de Cartões sem vínculo ou Parcelas futuras */}
      {((cashflow.pending_future_months_count || 0) > 0 || (cashflow.unidentified_card_count || 0) > 0) && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-2.5 text-xs text-zinc-300">
          {(cashflow.pending_future_months_count || 0) > 0 && (
            <span>
              Parcelas e agendamentos futuros fora deste mês:{" "}
              <strong className="aureo-mono text-white">
                {pluralize(cashflow.pending_future_months_count || 0, "item", "itens")} ({formatBRL(cashflow.pending_future_months_amount || 0)})
              </strong>
            </span>
          )}
          {(cashflow.unidentified_card_count || 0) > 0 && (
            <span className="text-amber-300">
              {pluralize(cashflow.unidentified_card_count || 0, "compra no crédito", "compras no crédito")} sem cartão vinculado — edite para associar ao ciclo de fatura.
            </span>
          )}
        </div>
      )}

      {/* Transferência PJ -> PF com Preview de Impacto */}
      {showTransfer && scope === "PJ_ME" && (
        <form onSubmit={handleTransfer} className="aureo-card p-5 space-y-3 border-indigo-400/30">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 items-end">
            <div>
              <label className="mb-1 block text-xs text-zinc-400">Modalidade da Retirada</label>
              <select
                value={transferType}
                onChange={(e) => setTransferType(e.target.value as typeof transferType)}
                className="w-full rounded-xl border border-white/12 bg-zinc-900 px-3 py-2 text-xs text-white"
              >
                <option value="pro_labore">Pró-Labore (Conta para Fator R)</option>
                <option value="distribuicao_lucros">Distribuição de Lucros (Isento IR)</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs text-zinc-400">Valor (R$)</label>
              <input
                type="number"
                min="1"
                step="100"
                required
                value={transferAmount}
                onChange={(e) => setTransferAmount(e.target.value)}
                className="aureo-mono w-full rounded-xl border border-white/12 bg-black/50 px-3 py-2 text-sm text-white"
              />
            </div>
            <div className="flex gap-2">
              <button type="submit" className="flex-1 rounded-xl bg-indigo-400 py-2 text-xs font-semibold text-black cursor-pointer">
                Confirmar Transferência
              </button>
              <button type="button" onClick={() => setShowTransfer(false)} className="rounded-xl border border-white/15 px-3 py-2 text-xs text-zinc-300 cursor-pointer">
                Cancelar
              </button>
            </div>
          </div>
          {numericTransfer > 0 && (
            <div className="flex flex-wrap items-center gap-4 text-[11px] text-zinc-300 border-t border-white/10 pt-2.5 aureo-mono">
              <span>Caixa PJ após: {formatBRL(pjCashAccBalance - numericTransfer)}</span>
              <span>·</span>
              <span>Saldo PF após: {formatBRL(pfCashAccBalance + numericTransfer)}</span>
              {pjCashAccBalance - numericTransfer < 0 && (
                <span className="text-rose-300 font-sans">Atenção: saldo da conta PJ ficará negativo!</span>
              )}
            </div>
          )}
        </form>
      )}

      {/* 4 KPIs Previsto x Realizado */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="aureo-card p-4 sm:p-5">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">Saldo Atual em Conta</div>
          <div className="aureo-mono mt-1.5 text-xl sm:text-2xl font-light text-white">
            {maskMoney(formatBRL(cashflow.current_balance), hideValues)}
          </div>
          <div className="mt-1 text-[11px] text-zinc-500">
            Realizado mês: +{formatBRLCompact(cashflow.realized_income)} / −{formatBRLCompact(cashflow.realized_expense)}
          </div>
        </div>

        <div className="aureo-card p-4 sm:p-5">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">A Receber (Mês)</div>
          <div className="aureo-mono mt-1.5 text-xl sm:text-2xl font-light text-emerald-300">
            {maskMoney(formatBRL(cashflow.pending_income), hideValues)}
          </div>
          <div className="mt-1 text-[11px] text-zinc-500">Abertura mês: {formatBRLCompact(cashflow.opening_balance)}</div>
        </div>

        <div className="aureo-card p-4 sm:p-5">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">A Pagar (Mês)</div>
          <div className="aureo-mono mt-1.5 text-xl sm:text-2xl font-light text-rose-200">
            {maskMoney(formatBRL(cashflow.pending_expense), hideValues)}
          </div>
          <div className="mt-1 text-[11px] text-amber-300">
            {cashflow.overdue_count > 0
              ? `${cashflow.overdue_count} vencida(s): ${formatBRL(cashflow.overdue_amount)}`
              : "Nenhuma conta em atraso"}
          </div>
        </div>

        <div className="aureo-card p-4 sm:p-5">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">Saldo Projetado Fim Mês</div>
          <div
            className={`aureo-mono mt-1.5 text-xl sm:text-2xl font-light ${
              cashflow.projected_end_balance < 0 ? "text-rose-300" : "text-[#E8FF1F]"
            }`}
          >
            {maskMoney(formatBRL(cashflow.projected_end_balance), hideValues)}
          </div>
          <div className="mt-1 text-[11px] text-zinc-400">
            {cashflow.negative_risk
              ? `Risco futuro negativo em ${formatDateBR(cashflow.lowest_balance_date)}`
              : `Mínimo futuro: ${formatBRLCompact(cashflow.lowest_projected_balance)}`}
          </div>
        </div>
      </div>

      {/* Curva Diária com Alternância Gráfico <-> Tabela */}
      {chart && (
        <div className="aureo-card p-5 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                <span>Curva de Saldo Diário · Realizado (sólido) × Projetado (tracejado)</span>
              </div>
              <h3 className="mt-1 text-base sm:text-lg font-semibold text-white">
                {activeDay ? (
                  <>
                    Dia {activeDay.label}:{" "}
                    <span className="aureo-mono text-[#E8FF1F]">
                      {maskMoney(formatBRL(activeDay.balance), hideValues)}
                    </span>
                  </>
                ) : (
                  "Evolução Diária"
                )}
              </h3>
              {activeDay && (
                <p className="text-xs text-zinc-400 aureo-mono">
                  Entradas: +{formatBRL(activeDay.inflow)} · Saídas: −{formatBRL(activeDay.outflow)} ·{" "}
                  {activeDay.is_projected ? "Projetado" : "Realizado"}
                </p>
              )}
            </div>

            <div className="flex items-center gap-2">
              {cashflow.negative_risk && (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-rose-500/20 px-3 py-1 text-xs font-semibold text-rose-200">
                  <AlertTriangle className="h-3.5 w-3.5" /> Risco futuro negativo
                </span>
              )}
              <div className="flex items-center rounded-xl border border-white/12 bg-black/50 p-0.5">
                <button
                  type="button"
                  onClick={() => setChartView("chart")}
                  className={`flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs cursor-pointer ${
                    chartView === "chart" ? "bg-white text-black font-medium" : "text-zinc-400"
                  }`}
                >
                  <LineChart className="h-3.5 w-3.5" />
                  <span>Curva</span>
                </button>
                <button
                  type="button"
                  onClick={() => setChartView("table")}
                  className={`flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs cursor-pointer ${
                    chartView === "table" ? "bg-white text-black font-medium" : "text-zinc-400"
                  }`}
                >
                  <Table2 className="h-3.5 w-3.5" />
                  <span>Tabela</span>
                </button>
              </div>
            </div>
          </div>

          {chartView === "chart" ? (
            <div className="mt-4 w-full overflow-x-auto no-scrollbar">
              <svg
                viewBox={`0 0 ${chart.W} ${chart.H}`}
                className="w-full min-w-[460px] h-52 select-none"
                onMouseLeave={() => setHoverDayIdx(null)}
              >
                <defs>
                  <linearGradient id="cashGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={scope === "PJ_ME" ? "#818CF8" : "#E8FF1F"} stopOpacity="0.25" />
                    <stop offset="100%" stopColor={scope === "PJ_ME" ? "#818CF8" : "#E8FF1F"} stopOpacity="0.0" />
                  </linearGradient>
                </defs>

                {chart.minVal < 0 && (
                  <line
                    x1={chart.padL}
                    x2={chart.W - chart.padR}
                    y1={chart.zeroY}
                    y2={chart.zeroY}
                    stroke="rgba(251,113,133,0.45)"
                    strokeDasharray="4 4"
                  />
                )}

                {chart.todayIdx >= 0 && (
                  <g>
                    <line
                      x1={chart.xAt(chart.todayIdx)}
                      x2={chart.xAt(chart.todayIdx)}
                      y1={chart.padT}
                      y2={chart.H - chart.padB}
                      stroke="rgba(255,255,255,0.45)"
                      strokeDasharray="3 3"
                    />
                    <text
                      x={chart.xAt(chart.todayIdx)}
                      y={chart.padT - 5}
                      textAnchor="middle"
                      fill="#fff"
                      fontSize="9"
                    >
                      Hoje
                    </text>
                  </g>
                )}

                <path d={chart.areaAll} fill="url(#cashGrad)" />
                {chart.realizedPath && (
                  <path
                    d={chart.realizedPath}
                    fill="none"
                    stroke={scope === "PJ_ME" ? "#818CF8" : "#E8FF1F"}
                    strokeWidth="2.8"
                    strokeLinejoin="round"
                  />
                )}
                {chart.projectedPath && (
                  <path
                    d={chart.projectedPath}
                    fill="none"
                    stroke={scope === "PJ_ME" ? "#A5B4FC" : "#E8FF1F"}
                    strokeWidth="2.4"
                    strokeDasharray="6 5"
                    strokeOpacity="0.82"
                    strokeLinejoin="round"
                  />
                )}

                {chart.pts.map((p, i) => {
                  const cx = chart.xAt(i);
                  const cy = chart.yAt(p.balance);
                  const showTick = i === 0 || i === chart.pts.length - 1 || p.day % 5 === 0;
                  return (
                    <g key={p.day}>
                      {showTick && (
                        <text x={cx} y={chart.H - 8} textAnchor="middle" fill="rgba(255,255,255,0.42)" fontSize="10">
                          {p.day}
                        </text>
                      )}
                      {hoverDayIdx === i && <circle cx={cx} cy={cy} r="5" fill="#fff" stroke="#000" strokeWidth="2" />}
                      <rect
                        x={cx - 10}
                        y={chart.padT}
                        width="20"
                        height={chart.H - chart.padT - chart.padB}
                        fill="transparent"
                        onMouseEnter={() => setHoverDayIdx(i)}
                        onTouchStart={() => setHoverDayIdx(i)}
                      />
                    </g>
                  );
                })}

                <text x={4} y={chart.padT + 10} fill="rgba(255,255,255,0.45)" fontSize="10">
                  {formatBRLCompact(chart.maxVal)}
                </text>
                <text x={4} y={chart.H - chart.padB} fill="rgba(255,255,255,0.45)" fontSize="10">
                  {formatBRLCompact(chart.minVal)}
                </text>
              </svg>
            </div>
          ) : (
            <div className="mt-4 max-h-64 overflow-y-auto rounded-2xl border border-white/10 bg-black/40">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 bg-zinc-950 text-[10px] uppercase text-zinc-400">
                  <tr>
                    <th className="px-3 py-2">Dia</th>
                    <th className="px-3 py-2 text-right">Entradas</th>
                    <th className="px-3 py-2 text-right">Saídas</th>
                    <th className="px-3 py-2 text-right">Saldo Final</th>
                    <th className="px-3 py-2 text-right">Tipo</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06] aureo-mono">
                  {cashflow.daily_series
                    .filter((d, idx) => idx === 0 || idx === cashflow.daily_series.length - 1 || d.inflow > 0 || d.outflow > 0)
                    .map((d) => (
                      <tr key={d.date}>
                        <td className="px-3 py-2 text-zinc-200">{d.label}</td>
                        <td className="px-3 py-2 text-right text-emerald-300">{d.inflow > 0 ? `+${formatBRL(d.inflow)}` : "—"}</td>
                        <td className="px-3 py-2 text-right text-rose-300">{d.outflow > 0 ? `−${formatBRL(d.outflow)}` : "—"}</td>
                        <td className={`px-3 py-2 text-right font-semibold ${d.balance < 0 ? "text-rose-300" : "text-white"}`}>
                          {formatBRL(d.balance)}
                        </td>
                        <td className="px-3 py-2 text-right font-sans text-[11px] text-zinc-400">
                          {d.is_projected ? "Projetado" : "Realizado"}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* DRE Gerencial & Provisão Tributária sem dupla contagem */}
      {scope === "PJ_ME" && pjDre && (
        <div className="aureo-card p-5 sm:p-6 border-indigo-400/25 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-indigo-300">
                <ShieldCheck className="h-3.5 w-3.5" />
                <span>DRE Gerencial ME & Provisão Tributária (Sem Dupla Contagem)</span>
              </div>
              <h3 className="mt-1 text-lg font-semibold text-white">
                Lucro Líquido Distribuível:{" "}
                <span className="aureo-mono text-[#E8FF1F]">
                  {maskMoney(formatBRL(pjDre.distributable_profit), hideValues)}
                </span>
              </h3>
            </div>
            <span className="rounded-full bg-indigo-500/20 px-3 py-1 text-xs font-semibold text-indigo-200 aureo-mono">
              Anexo {pjDre.current_annex} · DAS {formatPct(pjDre.effective_das_rate_pct, 2)}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6 text-xs">
            <div className="rounded-2xl bg-black/40 p-3">
              <div className="text-zinc-400">Faturamento Mês</div>
              <div className="aureo-mono mt-1 font-semibold text-white">{formatBRL(pjDre.gross_revenue)}</div>
            </div>
            <div className="rounded-2xl bg-black/40 p-3">
              <div className="text-zinc-400">(-) DAS Estimado</div>
              <div className="aureo-mono mt-1 font-semibold text-amber-300">{formatBRL(pjDre.das_provision)}</div>
            </div>
            <div className="rounded-2xl bg-black/40 p-3">
              <div className="text-zinc-400">(-) INSS + IRRF</div>
              <div className="aureo-mono mt-1 font-semibold text-amber-200">
                {formatBRL(pjDre.inss_provision + pjDre.irrf_provision)}
              </div>
            </div>
            <div className="rounded-2xl bg-black/40 p-3">
              <div className="text-zinc-400">(-) Despesas PJ</div>
              <div className="aureo-mono mt-1 font-semibold text-rose-200">{formatBRL(pjDre.operating_expenses_pj)}</div>
            </div>
            <div className="rounded-2xl bg-black/40 p-3">
              <div className="text-zinc-400">(-) Pró-Labore</div>
              <div className="aureo-mono mt-1 font-semibold text-zinc-200">{formatBRL(pjDre.pro_labore)}</div>
            </div>
            <div className="rounded-2xl border border-white/12 bg-white/[0.04] p-3">
              <div className="text-zinc-400">Caixa Livre Pós-Tributos</div>
              <div className={`aureo-mono mt-1 font-semibold ${pjDre.tax_coverage_ok ? "text-emerald-300" : "text-rose-300"}`}>
                {formatBRL(pjDre.free_cash_after_taxes)}
              </div>
              {(pjDre.das_already_scheduled_or_paid || 0) > 0 && (
                <div className="mt-0.5 text-[10px] text-zinc-400">
                  Já pago/agend.: {formatBRLCompact(pjDre.das_already_scheduled_or_paid!)}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Cartões de Crédito: Pagamento Integral, Parcial e Estorno */}
      <div className="aureo-card p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-zinc-400">
              <CreditCard className="h-3.5 w-3.5 text-[#E8FF1F]" />
              <span>Cartões de Crédito & Faturas ({scope === "PJ_ME" ? "PJ" : "PF"})</span>
            </div>
            <p className="text-xs text-zinc-400 mt-0.5">
              Faturas de {monthLabel} com pagamento integral, parcial ou estorno seguro
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowNewCard((v) => !v)}
            className="flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.06] px-3 py-1.5 text-xs font-medium text-white hover:bg-white/10 cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Novo Cartão</span>
          </button>
        </div>

        {showNewCard && (
          <form onSubmit={handleAddCard} className="mb-4 grid grid-cols-2 gap-2.5 rounded-2xl border border-white/10 bg-black/40 p-4 sm:grid-cols-5 items-end">
            <div className="col-span-2 sm:col-span-2">
              <label className="mb-1 block text-[11px] text-zinc-400">Nome do Cartão</label>
              <input
                type="text"
                required
                value={cardName}
                onChange={(e) => setCardName(e.target.value)}
                placeholder="Ex: Inter Black"
                className="w-full rounded-xl border border-white/12 bg-zinc-900 px-3 py-2 text-xs text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-zinc-400">Fech. / Venc.</label>
              <div className="flex gap-1.5">
                <input
                  type="number"
                  min={1}
                  max={28}
                  value={cardClosing}
                  onChange={(e) => setCardClosing(e.target.value)}
                  className="aureo-mono w-full rounded-xl border border-white/12 bg-zinc-900 px-2 py-2 text-xs text-white"
                />
                <input
                  type="number"
                  min={1}
                  max={28}
                  value={cardDue}
                  onChange={(e) => setCardDue(e.target.value)}
                  className="aureo-mono w-full rounded-xl border border-white/12 bg-zinc-900 px-2 py-2 text-xs text-white"
                />
              </div>
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-zinc-400">Limite (R$)</label>
              <input
                type="number"
                min="100"
                value={cardLimit}
                onChange={(e) => setCardLimit(e.target.value)}
                className="aureo-mono w-full rounded-xl border border-white/12 bg-zinc-900 px-2.5 py-2 text-xs text-white"
              />
            </div>
            <div className="col-span-2 sm:col-span-1 flex gap-2">
              <button type="submit" className="flex-1 rounded-xl bg-[#E8FF1F] py-2 text-xs font-semibold text-black cursor-pointer">
                Criar
              </button>
              <button
                type="button"
                onClick={() => setCardBrand(cardBrand === "Visa" ? "Mastercard" : "Visa")}
                className="rounded-xl border border-white/12 px-2 py-2 text-[10px] text-zinc-300 cursor-pointer"
              >
                {cardBrand}
              </button>
            </div>
          </form>
        )}

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {cashflow.cards_summary.length === 0 ? (
            <div className="col-span-full py-6 text-center text-xs text-zinc-500">
              Nenhum cartão cadastrado neste contexto.
            </div>
          ) : (
            cashflow.cards_summary.map((cs) => (
              <div key={cs.card.id} className="rounded-2xl border border-white/12 bg-black/45 p-4 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: cs.card.accent_color }} />
                      <span className="text-sm font-semibold text-white">{cs.card.name}</span>
                      <span className="text-[10px] text-zinc-500">{cs.card.brand}</span>
                    </div>
                    <div className="mt-0.5 text-[11px] text-zinc-400 aureo-mono">
                      Fecha dia {cs.card.closing_day} · Vence dia {cs.card.due_day}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {cs.statement_pending > 0 && (
                      <>
                        <button
                          type="button"
                          onClick={() => void handlePayStatement(cs.card.id)}
                          className="rounded-xl bg-[#E8FF1F] px-2.5 py-1 text-[11px] font-semibold text-black cursor-pointer"
                        >
                          Pagar {formatBRL(cs.statement_pending)}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setPartialCardId(partialCardId === cs.card.id ? null : cs.card.id);
                            setPartialAmount(String(cs.statement_pending));
                          }}
                          className="rounded-xl border border-white/15 bg-white/5 px-2 py-1 text-[11px] text-zinc-300 hover:text-white cursor-pointer"
                        >
                          Parcial
                        </button>
                      </>
                    )}
                    {cs.statement_paid > 0 && (
                      <button
                        type="button"
                        onClick={() => void handleRefundStatement(cs.card.id)}
                        title="Estornar pagamento desta fatura"
                        className="flex items-center gap-1 rounded-xl border border-white/12 bg-white/5 px-2 py-1 text-[11px] text-zinc-300 hover:text-amber-200 cursor-pointer"
                      >
                        <RotateCcw className="h-3 w-3" /> Estornar
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void deleteCreditCard(cs.card.id).then(onRefresh)}
                      aria-label="Excluir cartão"
                      className="rounded-lg p-1 text-zinc-500 hover:text-rose-300 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {partialCardId === cs.card.id && (
                  <div className="flex items-center gap-2 rounded-xl border border-white/10 bg-zinc-900/90 p-2">
                    <input
                      type="number"
                      step="0.01"
                      min="1"
                      max={cs.statement_pending}
                      value={partialAmount}
                      onChange={(e) => setPartialAmount(e.target.value)}
                      className="aureo-mono w-full rounded-lg border border-white/15 bg-black/50 px-2.5 py-1.5 text-xs text-white"
                      placeholder="Valor parcial"
                    />
                    <button
                      type="button"
                      onClick={() => void handlePayStatement(cs.card.id, Number(partialAmount))}
                      className="shrink-0 rounded-lg bg-[#E8FF1F] px-3 py-1.5 text-[11px] font-semibold text-black cursor-pointer"
                    >
                      Confirmar
                    </button>
                  </div>
                )}

                <div className="flex items-baseline justify-between">
                  <div>
                    <div className="text-[10px] uppercase text-zinc-500">Fatura {monthLabel}</div>
                    <div className="aureo-mono text-xl font-light text-white">{formatBRL(cs.statement_total)}</div>
                  </div>
                  <div className="text-right text-[11px] text-zinc-400 aureo-mono">
                    Limite usado: {formatBRLCompact(cs.limit_used_brl)} / {formatBRLCompact(cs.card.credit_limit)}
                  </div>
                </div>

                <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                  <div
                    className="h-full rounded-full"
                    style={{ width: `${cs.limit_used_pct}%`, backgroundColor: cs.card.accent_color }}
                  />
                </div>

                {cs.transactions.length > 0 && (
                  <div className="space-y-1 border-t border-white/10 pt-2.5 text-xs">
                    {cs.transactions.slice(0, 4).map((t) => (
                      <div key={t.id} className="flex items-center justify-between gap-2 text-zinc-300">
                        <span className="truncate">{t.description}</span>
                        <span className="aureo-mono shrink-0">
                          {formatBRL(t.amount)}{" "}
                          <span className={t.status === "paid" ? "text-emerald-400" : "text-amber-300"}>
                            · {t.status === "paid" ? "Pago" : "Aberto"}
                          </span>
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      </div>

      {/* Contas a Pagar e Receber */}
      <div className="aureo-card p-5 sm:p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between mb-4">
          <div className="flex items-center gap-2">
            <CalendarClock className="h-4 w-4 text-[#E8FF1F]" />
            <h3 className="text-base font-semibold text-white">Contas a Pagar & Receber · {monthLabel}</h3>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                ["all", "Todas"],
                ["pending", "Pendentes"],
                ["overdue", "Atrasadas"],
                ["paid", "Efetivadas"],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setItemFilter(k)}
                className={`rounded-xl px-3 py-1.5 text-xs font-medium cursor-pointer ${
                  itemFilter === k ? "bg-white text-black" : "bg-white/[0.05] text-zinc-400 hover:text-white"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="divide-y divide-white/[0.07]">
          {filteredItems.length === 0 ? (
            <div className="py-8 text-center text-xs text-zinc-500">
              Nenhum lançamento neste filtro para {monthLabel}.
            </div>
          ) : (
            filteredItems.map((it) => (
              <div key={it.id} className="flex items-center justify-between gap-3 py-3">
                <div className="flex items-center gap-3 min-w-0">
                  <button
                    type="button"
                    onClick={() => void handleToggleStatus(it)}
                    title={it.status === "paid" ? "Marcar como pendente" : "Confirmar pagamento/recebimento"}
                    className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border transition-colors cursor-pointer ${
                      it.status === "paid"
                        ? "border-emerald-400/40 bg-emerald-400/15 text-emerald-300"
                        : it.effective_status === "overdue"
                          ? "border-rose-400/50 bg-rose-500/15 text-rose-300"
                          : "border-amber-400/40 bg-amber-400/10 text-amber-300"
                    }`}
                  >
                    <CheckCircle2 className="h-4 w-4" />
                  </button>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate text-sm font-medium text-white">{it.description}</span>
                      <span
                        className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${
                          it.effective_status === "paid"
                            ? "bg-emerald-400/15 text-emerald-300"
                            : it.effective_status === "overdue"
                              ? "bg-rose-500/20 text-rose-200"
                              : "bg-amber-400/20 text-amber-200"
                        }`}
                      >
                        {it.effective_status === "paid"
                          ? it.tx_type === "income"
                            ? "Recebido"
                            : "Pago"
                          : it.effective_status === "overdue"
                            ? "Atrasado"
                            : "Pendente"}
                      </span>
                    </div>
                    <div className="mt-0.5 text-xs text-zinc-400 truncate">
                      Venc. {formatDateBR(String(it.due_date || it.occurred_on))} · {it.category}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <span
                    className={`aureo-mono text-sm font-semibold mr-1 ${
                      it.tx_type === "income" ? "text-[#E8FF1F]" : "text-white"
                    }`}
                  >
                    {it.tx_type === "income" ? "+" : "−"} {maskMoney(formatBRL(it.amount), hideValues)}
                  </span>
                  <button
                    type="button"
                    onClick={() => onEditTransaction(it)}
                    aria-label="Editar lançamento"
                    className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white cursor-pointer"
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void deleteTransaction(it.id).then(onRefresh)}
                    aria-label="Excluir lançamento"
                    className="rounded-lg p-1.5 text-zinc-500 hover:text-rose-300 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
