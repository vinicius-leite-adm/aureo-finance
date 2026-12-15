import React, { useMemo, useState } from "react";
import { ArrowRightLeft, CheckCircle2, Clock, Edit3, FileSpreadsheet, Search, Trash2 } from "lucide-react";
import { deleteTransaction, updateTransaction } from "../../lib/api";
import { formatBRL, formatDateBR, formatMonthLabel, formatPaymentMethod, formatSourceLabel, maskMoney } from "../../lib/format";
import type { FinanceScope, Transaction } from "../../types/finance";

interface TransactionsViewProps {
  scope: FinanceScope;
  month: string;
  transactions: Transaction[];
  hideValues?: boolean;
  onEditTransaction: (tx: Transaction) => void;
  onOpenImport: () => void;
  onRefresh: () => void;
  onLocalDelete: (id: string) => void;
}

export function TransactionsView({
  scope,
  month,
  transactions,
  hideValues = false,
  onEditTransaction,
  onOpenImport,
  onRefresh,
  onLocalDelete,
}: TransactionsViewProps) {
  const [filter, setFilter] = useState<"ALL" | "PENDING" | "FIXED" | "INSTALLMENT" | "AI" | "REVIEW" | "IMPORT">("ALL");
  const [onlySelectedMonth, setOnlySelectedMonth] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState("ALL");
  const [query, setQuery] = useState("");

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const t of transactions) {
      if (t.category) set.add(t.category);
    }
    return Array.from(set).sort();
  }, [transactions]);

  const reviewCount = useMemo(
    () => transactions.filter((t) => Boolean(t.needs_review)).length,
    [transactions],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return transactions.filter((t) => {
      if (onlySelectedMonth) {
        const refYm = String(t.due_date || t.occurred_on).slice(0, 7);
        if (refYm !== month) return false;
      }
      if (categoryFilter !== "ALL" && t.category !== categoryFilter) return false;
      if (filter === "PENDING" && t.status !== "pending") return false;
      if (filter === "FIXED" && !t.is_fixed && !t.is_recurring) return false;
      if (filter === "INSTALLMENT" && !(t.installment_total && t.installment_total > 1)) return false;
      if (filter === "AI" && !["whatsapp", "n8n", "ai_form"].includes(t.source)) return false;
      if (filter === "IMPORT" && !["import", "ofx_import"].includes(t.source)) return false;
      if (filter === "REVIEW" && !t.needs_review) return false;
      if (q) {
        return (
          t.description.toLowerCase().includes(q) ||
          t.category.toLowerCase().includes(q) ||
          (t.ai_rationale || "").toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [transactions, filter, onlySelectedMonth, month, categoryFilter, query]);

  const totals = useMemo(() => {
    let income = 0;
    let expense = 0;
    let third = 0;
    for (const t of filtered) {
      if (t.tx_type === "income") income += t.amount;
      else if (t.tx_type === "expense") {
        expense += t.amount;
        if (scope === "PJ_ME" && t.is_deductible_me) third += t.amount;
        if (scope === "PF" && t.status === "pending") third += t.amount;
      }
    }
    return { income, expense, third };
  }, [filtered, scope]);

  const handleTogglePaid = async (tx: Transaction) => {
    if (tx.offline_pending) return;
    await updateTransaction(tx.id, { status: tx.status === "paid" ? "pending" : "paid" });
    onRefresh();
  };

  const handleDelete = async (tx: Transaction) => {
    if (tx.transfer_group_id) {
      const ok = window.confirm("Esta movimentação faz parte de uma transferência PJ ↔ PF. Excluir ambos os lados vinculados?");
      if (!ok) return;
    }
    onLocalDelete(tx.id);
    await deleteTransaction(tx.id, true);
    onRefresh();
  };

  return (
    <div className="space-y-5">
      {/* Resumo Rápido */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="aureo-card p-5">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
            Entradas ({scope === "PJ_ME" ? "Empresa PJ" : "Pessoal PF"})
          </div>
          <div className="aureo-mono mt-2 text-2xl font-light text-white">
            {maskMoney(formatBRL(totals.income), hideValues)}
          </div>
        </div>
        <div className="aureo-card p-5">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
            Saídas ({scope === "PJ_ME" ? "Empresa PJ" : "Pessoal PF"})
          </div>
          <div className="aureo-mono mt-2 text-2xl font-light text-rose-200">
            {maskMoney(formatBRL(totals.expense), hideValues)}
          </div>
        </div>
        <div className="aureo-card p-5">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
            {scope === "PJ_ME" ? "Dedutíveis ME" : "A Pagar (Pendente PF)"}
          </div>
          <div className="aureo-mono mt-2 text-2xl font-light text-[#E8FF1F]">
            {maskMoney(formatBRL(totals.third), hideValues)}
          </div>
        </div>
      </div>

      {/* Filtros e Busca (Extrato Limpo e Editável) */}
      <div className="aureo-card p-5 space-y-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                ["ALL", "Todos"],
                ["PENDING", "Pendentes"],
                ["FIXED", "Fixas"],
                ["INSTALLMENT", "Parceladas"],
                ["AI", "Via IA"],
                ["IMPORT", "Extrato OFX"],
                ["REVIEW", `Revisar${reviewCount > 0 ? ` (${reviewCount})` : ""}`],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className={`rounded-xl px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                  filter === key ? "bg-white text-black" : "bg-white/[0.05] text-zinc-400 hover:text-white"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setOnlySelectedMonth((v) => !v)}
              className={`rounded-xl border px-3 py-2 text-xs font-medium cursor-pointer ${
                onlySelectedMonth
                  ? "border-[#E8FF1F]/50 bg-[#E8FF1F]/15 text-[#E8FF1F]"
                  : "border-white/12 bg-black/40 text-zinc-300"
              }`}
            >
              {onlySelectedMonth ? `Mês: ${formatMonthLabel(month)}` : "Todos os meses"}
            </button>

            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="rounded-xl border border-white/12 bg-zinc-900 px-3 py-2 text-xs text-white"
            >
              <option value="ALL">Todas categorias</option>
              {categories.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={onOpenImport}
              className="flex items-center gap-1.5 rounded-xl border border-white/12 bg-white/[0.05] px-3 py-2 text-xs font-medium text-zinc-200 hover:bg-white/10 cursor-pointer"
            >
              <FileSpreadsheet className="h-3.5 w-3.5 text-[#E8FF1F]" />
              <span>Importar OFX/CSV</span>
            </button>
          </div>
        </div>

        <div className="relative w-full">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-zinc-500" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar descrição, categoria ou observação da IA..."
            className="w-full rounded-xl border border-white/12 bg-black/40 py-2 pl-9 pr-3 text-xs text-white placeholder-zinc-500 focus:border-white/30 focus:outline-none"
          />
        </div>

        <div className="divide-y divide-white/[0.07]">
          {filtered.length === 0 ? (
            <div className="py-10 text-center text-sm text-zinc-500">Nenhum lançamento encontrado para este filtro.</div>
          ) : (
            filtered.map((tx) => (
              <div key={tx.id} className="flex items-center justify-between gap-3 py-3.5">
                <div className="flex items-center gap-3 min-w-0">
                  <button
                    type="button"
                    onClick={() => void handleTogglePaid(tx)}
                    title={tx.status === "pending" ? "Confirmar pagamento" : "Pago"}
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-xs font-semibold cursor-pointer ${
                      tx.status === "pending"
                        ? "border border-amber-400/40 bg-amber-400/10 text-amber-300"
                        : tx.tx_type === "income"
                          ? "bg-emerald-400/15 text-emerald-300"
                          : "bg-white/[0.08] text-zinc-200"
                    }`}
                  >
                    {tx.status === "pending" ? <Clock className="h-4 w-4" /> : <CheckCircle2 className="h-4 w-4" />}
                  </button>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate text-sm font-medium text-white">{tx.description}</span>
                      {tx.status === "pending" && (
                        <span className="rounded-md bg-amber-400/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-200">
                          Pendente
                        </span>
                      )}
                      {tx.needs_review && (
                        <span className="rounded-md bg-rose-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-rose-200">
                          Revisar
                        </span>
                      )}
                      {tx.transfer_group_id && (
                        <span className="inline-flex items-center gap-1 rounded-md bg-indigo-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-200">
                          <ArrowRightLeft className="h-2.5 w-2.5" /> Vinculado PJ↔PF
                        </span>
                      )}
                      {tx.installment_total && tx.installment_total > 1 && (
                        <span className="rounded-md bg-indigo-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-200">
                          {tx.installment_number}/{tx.installment_total}
                        </span>
                      )}
                      {(tx.is_fixed || tx.is_recurring) && (
                        <span className="rounded-md bg-white/10 px-1.5 py-0.5 text-[10px] text-zinc-300">Fixa</span>
                      )}
                      {tx.source !== "manual" && (
                        <span className="rounded-md bg-[#E8FF1F]/15 px-1.5 py-0.5 text-[10px] font-medium text-[#E8FF1F]">
                          {formatSourceLabel(tx.source)}
                        </span>
                      )}
                      {tx.offline_pending && (
                        <span className="inline-flex items-center gap-1 rounded-md bg-amber-400/20 px-1.5 py-0.5 text-[10px] text-amber-200">
                          <Clock className="h-2.5 w-2.5" /> Fila offline
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 text-xs text-zinc-400 truncate">
                      {tx.category} · {formatDateBR(String(tx.due_date || tx.occurred_on))} ·{" "}
                      {formatPaymentMethod(tx.payment_method)}
                      {tx.ai_rationale ? ` — ${tx.ai_rationale}` : ""}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                  <div className="text-right mr-1">
                    <div
                      className={`aureo-mono text-sm font-semibold ${
                        tx.tx_type === "income" ? "text-[#E8FF1F]" : "text-white"
                      }`}
                    >
                      {tx.tx_type === "income" ? "+" : "−"} {maskMoney(formatBRL(tx.amount), hideValues)}
                    </div>
                    {tx.is_deductible_me && tx.cost_center === "PJ_ME" && tx.tx_type === "expense" && (
                      <div className="text-[10px] text-indigo-300">Dedutível ME</div>
                    )}
                  </div>
                  {!tx.offline_pending && (
                    <button
                      type="button"
                      onClick={() => onEditTransaction(tx)}
                      aria-label="Editar lançamento"
                      title="Editar lançamento"
                      className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white cursor-pointer"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleDelete(tx)}
                    aria-label="Excluir lançamento"
                    className="rounded-lg p-1.5 text-zinc-500 hover:bg-white/10 hover:text-rose-300 cursor-pointer"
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
