import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRightLeft,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  Edit3,
  FileSpreadsheet,
  Paperclip,
  RotateCcw,
  Search,
  Trash2,
} from "lucide-react";
import { createTransaction, deleteTransaction, updateTransaction, uploadVaultDoc } from "../../lib/api";
import {
  formatBRL,
  formatDateBR,
  formatMonthLabel,
  formatPaymentMethod,
  formatSourceLabel,
  maskMoney,
  pluralize,
} from "../../lib/format";
import type { Account, FinanceScope, Transaction, VaultFolder } from "../../types/finance";

interface TransactionsViewProps {
  scope: FinanceScope;
  month: string;
  transactions: Transaction[];
  accounts?: Account[];
  folders?: VaultFolder[];
  hideValues?: boolean;
  onEditTransaction: (tx: Transaction) => void;
  onOpenImport: () => void;
  onRefresh: () => void;
  onLocalDelete: (id: string) => void;
}

function localTodayIso(offsetDays = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function TransactionsView({
  scope,
  month,
  transactions,
  accounts = [],
  folders = [],
  hideValues = false,
  onEditTransaction,
  onOpenImport,
  onRefresh,
  onLocalDelete,
}: TransactionsViewProps) {
  const [filter, setFilter] = useState<"ALL" | "PENDING" | "FIXED" | "INSTALLMENT" | "AI" | "IMPORT" | "REVIEW">("ALL");
  const [onlySelectedMonth, setOnlySelectedMonth] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState("ALL");
  const [accountFilter, setAccountFilter] = useState("ALL");
  const [paymentFilter, setPaymentFilter] = useState("ALL");
  const [statusFilter, setStatusFilter] = useState<"ALL" | "paid" | "pending">("ALL");
  const [query, setQuery] = useState("");
  const [futuresOpen, setFuturesOpen] = useState(true);
  const [feedbackMsg, setFeedbackMsg] = useState("");

  // Estado para anexar comprovante direto de um lançamento
  const attachInputRef = useRef<HTMLInputElement>(null);
  const [attachTargetTx, setAttachTargetTx] = useState<Transaction | null>(null);
  const [attachingId, setAttachingId] = useState<string | null>(null);

  // Estado para "Desfazer exclusão" (5,5s)
  const [pendingUndoIds, setPendingUndoIds] = useState<string[]>([]);
  const [undoToast, setUndoToast] = useState<{ tx: Transaction } | null>(null);
  const pendingTimersRef = useRef<Map<string, number>>(new Map());
  const pendingTxsRef = useRef<Map<string, Transaction>>(new Map());

  useEffect(() => {
    const timers = pendingTimersRef.current;
    const txsMap = pendingTxsRef.current;
    return () => {
      timers.forEach((timerId, txId) => {
        window.clearTimeout(timerId);
        if (txsMap.has(txId)) {
          void deleteTransaction(txId, false);
        }
      });
      timers.clear();
      txsMap.clear();
    };
  }, []);

  const todayIso = useMemo(() => localTodayIso(0), []);
  const yesterdayIso = useMemo(() => localTodayIso(-1), []);

  const accountNames = useMemo(() => {
    const map = new Map<string, string>();
    for (const a of accounts) map.set(a.id, a.name);
    return map;
  }, [accounts]);

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const t of transactions) {
      if (t.category) set.add(t.category);
    }
    return Array.from(set).sort();
  }, [transactions]);

  const paymentMethods = useMemo(() => {
    const set = new Set<string>();
    for (const t of transactions) {
      if (t.payment_method) set.add(t.payment_method);
    }
    return Array.from(set).sort();
  }, [transactions]);

  const reviewCount = useMemo(
    () => transactions.filter((t) => Boolean(t.needs_review) && !pendingUndoIds.includes(t.id)).length,
    [transactions, pendingUndoIds],
  );

  const hasExtraFilters =
    filter !== "ALL" ||
    onlySelectedMonth ||
    categoryFilter !== "ALL" ||
    accountFilter !== "ALL" ||
    paymentFilter !== "ALL" ||
    statusFilter !== "ALL" ||
    query.trim() !== "";

  const clearAllFilters = () => {
    setFilter("ALL");
    setOnlySelectedMonth(false);
    setCategoryFilter("ALL");
    setAccountFilter("ALL");
    setPaymentFilter("ALL");
    setStatusFilter("ALL");
    setQuery("");
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return transactions.filter((t) => {
      if (pendingUndoIds.includes(t.id)) return false;
      if (onlySelectedMonth) {
        const refYm = String(t.due_date || t.occurred_on).slice(0, 7);
        if (refYm !== month) return false;
      }
      if (categoryFilter !== "ALL" && t.category !== categoryFilter) return false;
      if (accountFilter !== "ALL" && t.account_id !== accountFilter) return false;
      if (paymentFilter !== "ALL" && (t.payment_method || "") !== paymentFilter) return false;
      if (statusFilter !== "ALL" && t.status !== statusFilter) return false;
      if (filter === "PENDING" && t.status !== "pending") return false;
      if (filter === "FIXED" && !t.is_fixed && !t.is_recurring) return false;
      if (filter === "INSTALLMENT" && !(t.installment_total && t.installment_total > 1)) return false;
      if (filter === "AI" && !["whatsapp", "n8n", "ai_form"].includes(t.source)) return false;
      if (filter === "IMPORT" && !["import", "ofx_import"].includes(t.source)) return false;
      if (filter === "REVIEW" && !t.needs_review) return false;
      if (q) {
        const accName = t.account_id ? (accountNames.get(t.account_id) || "").toLowerCase() : "";
        return (
          t.description.toLowerCase().includes(q) ||
          t.category.toLowerCase().includes(q) ||
          (t.ai_rationale || "").toLowerCase().includes(q) ||
          accName.includes(q)
        );
      }
      return true;
    });
  }, [
    transactions,
    pendingUndoIds,
    filter,
    onlySelectedMonth,
    month,
    categoryFilter,
    accountFilter,
    paymentFilter,
    statusFilter,
    query,
    accountNames,
  ]);

  const totals = useMemo(() => {
    let income = 0;
    let incomePaid = 0;
    let incomePending = 0;
    let expense = 0;
    let expensePaid = 0;
    let expensePending = 0;
    let third = 0;
    for (const t of filtered) {
      if (t.tx_type === "income") {
        income += t.amount;
        if (t.status === "paid") incomePaid += t.amount;
        else incomePending += t.amount;
      } else if (t.tx_type === "expense") {
        expense += t.amount;
        if (t.status === "paid") expensePaid += t.amount;
        else expensePending += t.amount;
        if (scope === "PJ_ME" && t.is_deductible_me) third += t.amount;
        if (scope === "PF" && t.status === "pending") third += t.amount;
      }
    }
    return { income, incomePaid, incomePending, expense, expensePaid, expensePending, third };
  }, [filtered, scope]);

  const { futureTxs, futureSum, dateGroups } = useMemo(() => {
    const futures: Transaction[] = [];
    const currentAndPast: Transaction[] = [];
    for (const tx of filtered) {
      const dStr = String(tx.due_date || tx.occurred_on).slice(0, 10);
      if (dStr > todayIso) futures.push(tx);
      else currentAndPast.push(tx);
    }
    futures.sort((a, b) => String(a.due_date || a.occurred_on).localeCompare(String(b.due_date || b.occurred_on)));
    currentAndPast.sort((a, b) => String(b.due_date || b.occurred_on).localeCompare(String(a.due_date || a.occurred_on)));

    const groupsMap = new Map<string, Transaction[]>();
    for (const tx of currentAndPast) {
      const dStr = String(tx.due_date || tx.occurred_on).slice(0, 10);
      const arr = groupsMap.get(dStr) || [];
      arr.push(tx);
      groupsMap.set(dStr, arr);
    }

    const groups = Array.from(groupsMap.entries()).map(([dateKey, items]) => {
      const net = items.reduce((acc, it) => acc + (it.tx_type === "income" ? it.amount : -it.amount), 0);
      const label =
        dateKey === todayIso
          ? `Hoje · ${formatDateBR(dateKey)}`
          : dateKey === yesterdayIso
            ? `Ontem · ${formatDateBR(dateKey)}`
            : formatDateBR(dateKey);
      return { dateKey, label, items, net };
    });

    const fSum = futures.reduce((acc, it) => acc + (it.tx_type === "income" ? it.amount : -it.amount), 0);
    return { futureTxs: futures, futureSum: fSum, dateGroups: groups };
  }, [filtered, todayIso, yesterdayIso]);

  const handleTogglePaid = async (tx: Transaction) => {
    if (tx.offline_pending) return;
    await updateTransaction(tx.id, { status: tx.status === "paid" ? "pending" : "paid" });
    onRefresh();
  };

  const handleApproveReview = async (tx: Transaction) => {
    if (tx.offline_pending) return;
    await updateTransaction(tx.id, { needs_review: false });
    setFeedbackMsg(`Classificação de "${tx.description}" aprovada.`);
    onRefresh();
  };

  const handleDuplicate = async (tx: Transaction) => {
    if (tx.offline_pending) return;
    await createTransaction({
      description: tx.description,
      amount: tx.amount,
      tx_type: tx.tx_type,
      category: tx.category,
      subcategory: tx.subcategory || "",
      cost_center: tx.cost_center,
      payment_method: tx.payment_method || "pix",
      account_id: tx.account_id || undefined,
      is_fixed: tx.is_fixed,
      is_recurring: tx.is_recurring,
      recurrence_day: tx.recurrence_day ?? null,
      is_deductible_me: tx.is_deductible_me,
      status: "pending",
      due_date: todayIso,
      credit_card_id: tx.credit_card_id || null,
      source: "manual",
      occurred_on: todayIso,
    });
    setFeedbackMsg(`Lançamento "${tx.description}" duplicado para ${formatDateBR(todayIso)}.`);
    onRefresh();
  };

  const handleDelete = async (tx: Transaction) => {
    if (tx.transfer_group_id) {
      const ok = window.confirm("Esta movimentação faz parte de uma transferência PJ ↔ PF. Excluir ambos os lados vinculados?");
      if (!ok) return;
      onLocalDelete(tx.id);
      await deleteTransaction(tx.id, true);
      onRefresh();
      return;
    }

    pendingTxsRef.current.set(tx.id, tx);
    setPendingUndoIds((prev) => [...prev, tx.id]);
    setUndoToast({ tx });

    const timerId = window.setTimeout(async () => {
      pendingTimersRef.current.delete(tx.id);
      pendingTxsRef.current.delete(tx.id);
      setPendingUndoIds((prev) => prev.filter((id) => id !== tx.id));
      setUndoToast((cur) => (cur?.tx.id === tx.id ? null : cur));
      onLocalDelete(tx.id);
      await deleteTransaction(tx.id, false);
      onRefresh();
    }, 5500);
    pendingTimersRef.current.set(tx.id, timerId);
  };

  const handleUndoDelete = () => {
    if (!undoToast) return;
    const id = undoToast.tx.id;
    const timer = pendingTimersRef.current.get(id);
    if (timer) window.clearTimeout(timer);
    pendingTimersRef.current.delete(id);
    pendingTxsRef.current.delete(id);
    setPendingUndoIds((prev) => prev.filter((x) => x !== id));
    setUndoToast(null);
  };

  const handleTriggerAttach = (tx: Transaction) => {
    setAttachTargetTx(tx);
    attachInputRef.current?.click();
  };

  const handleFileChosen = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const targetTx = attachTargetTx;
    e.target.value = "";
    if (!file || !targetTx) return;
    setAttachingId(targetTx.id);
    try {
      const defaultSlug = targetTx.cost_center === "PJ_ME" ? "recibos_ia" : "recibos_pf";
      const targetFolder = folders.find((f) => f.scope === targetTx.cost_center && f.slug === defaultSlug)
        || folders.find((f) => f.scope === targetTx.cost_center);

      const fd = new FormData();
      fd.append("file", file);
      fd.append("scope", targetTx.cost_center);
      if (targetFolder) fd.append("folder_id", targetFolder.id);
      else fd.append("folder_key", defaultSlug);
      fd.append("name", `Comprovante · ${targetTx.description}`);
      fd.append("doc_type", "comprovante");
      fd.append("amount", String(targetTx.amount));
      fd.append("competence", String(targetTx.due_date || targetTx.occurred_on).slice(0, 7));
      fd.append("transaction_id", targetTx.id);
      await uploadVaultDoc(fd);
      setFeedbackMsg(`Comprovante anexado ao Cofre para "${targetTx.description}".`);
      onRefresh();
    } catch (err) {
      setFeedbackMsg(err instanceof Error ? err.message : "Erro ao anexar comprovante.");
    } finally {
      setAttachingId(null);
      setAttachTargetTx(null);
    }
  };

  const renderTransactionRow = (tx: Transaction) => {
    const accLabel = tx.account_id ? accountNames.get(tx.account_id) : "";
    return (
      <div key={tx.id} className="flex flex-col gap-2 py-3.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start sm:items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={() => void handleTogglePaid(tx)}
            title={tx.status === "pending" ? "Confirmar pagamento/recebimento" : "Liquidado (clique para reabrir)"}
            aria-label={tx.status === "pending" ? "Confirmar pagamento" : "Marcar como pendente"}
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
              <span className="text-sm font-medium text-white break-words">{tx.description}</span>
              {tx.status === "pending" && (
                <span className="rounded-md bg-amber-400/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-200">
                  Previsto
                </span>
              )}
              {tx.needs_review && (
                <span className="rounded-md bg-rose-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-rose-200">
                  Revisar IA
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
            <div className="mt-0.5 text-xs text-zinc-400">
              {tx.category}
              {accLabel ? ` · ${accLabel}` : ""}
              {` · ${formatDateBR(String(tx.due_date || tx.occurred_on))} · ${formatPaymentMethod(tx.payment_method)}`}
              {tx.ai_rationale ? ` — ${tx.ai_rationale}` : ""}
            </div>
          </div>
        </div>

        <div className="flex items-center justify-end gap-1 sm:gap-1.5 shrink-0">
          <div className="text-right mr-1.5">
            <div
              className={`aureo-mono text-sm font-semibold ${
                tx.tx_type === "income" ? "text-[#E8FF1F]" : "text-white"
              }`}
            >
              {tx.tx_type === "income" ? "+" : "−"} {maskMoney(formatBRL(tx.amount), hideValues)}
            </div>
            {tx.is_deductible_me && tx.cost_center === "PJ_ME" && tx.tx_type === "expense" && (
              <div className="text-[10px] text-indigo-300">Gerencial ME</div>
            )}
          </div>
          {!tx.offline_pending && tx.needs_review && (
            <button
              type="button"
              onClick={() => void handleApproveReview(tx)}
              title="Aprovar classificação da IA"
              className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/20 px-2 py-1.5 text-[11px] font-semibold text-emerald-200 hover:bg-emerald-500/30 cursor-pointer"
            >
              <Check className="h-3 w-3" />
              <span>Aprovar</span>
            </button>
          )}
          {!tx.offline_pending && (
            <>
              <button
                type="button"
                onClick={() => handleTriggerAttach(tx)}
                disabled={attachingId === tx.id}
                aria-label="Anexar comprovante no Cofre"
                title="Anexar comprovante"
                className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white disabled:opacity-50 cursor-pointer"
              >
                <Paperclip className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => void handleDuplicate(tx)}
                aria-label="Duplicar lançamento"
                title="Duplicar para hoje"
                className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white cursor-pointer"
              >
                <Copy className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onEditTransaction(tx)}
                aria-label="Editar lançamento"
                title="Editar lançamento"
                className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/10 hover:text-white cursor-pointer"
              >
                <Edit3 className="h-3.5 w-3.5" />
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => void handleDelete(tx)}
            aria-label="Excluir lançamento"
            title="Excluir"
            className="rounded-lg p-1.5 text-zinc-500 hover:bg-white/10 hover:text-rose-300 cursor-pointer"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-5">
      <input
        ref={attachInputRef}
        type="file"
        accept=".pdf,.png,.jpg,.jpeg,.webp,.xml,.csv,.txt"
        className="hidden"
        onChange={(e) => void handleFileChosen(e)}
      />

      {feedbackMsg && (
        <div className="flex items-center justify-between rounded-2xl border border-emerald-400/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-200">
          <span>{feedbackMsg}</span>
          <button type="button" onClick={() => setFeedbackMsg("")} className="underline cursor-pointer">
            OK
          </button>
        </div>
      )}

      {/* Resumo Rápido com Realizado vs Previsto */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="aureo-card p-5">
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
            <span>Entradas ({scope === "PJ_ME" ? "Empresa PJ" : "Pessoal PF"})</span>
            <span className="aureo-mono text-zinc-500">{pluralize(filtered.filter((t) => t.tx_type === "income").length, "item", "itens")}</span>
          </div>
          <div className="aureo-mono mt-2 text-2xl font-light text-white">
            {maskMoney(formatBRL(totals.income), hideValues)}
          </div>
          <div className="mt-1 text-[11px] text-zinc-400 aureo-mono">
            Realizado {maskMoney(formatBRL(totals.incomePaid), hideValues)} · Previsto {maskMoney(formatBRL(totals.incomePending), hideValues)}
          </div>
        </div>
        <div className="aureo-card p-5">
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
            <span>Saídas ({scope === "PJ_ME" ? "Empresa PJ" : "Pessoal PF"})</span>
            <span className="aureo-mono text-zinc-500">{pluralize(filtered.filter((t) => t.tx_type === "expense").length, "item", "itens")}</span>
          </div>
          <div className="aureo-mono mt-2 text-2xl font-light text-rose-200">
            {maskMoney(formatBRL(totals.expense), hideValues)}
          </div>
          <div className="mt-1 text-[11px] text-zinc-400 aureo-mono">
            Pago {maskMoney(formatBRL(totals.expensePaid), hideValues)} · Previsto {maskMoney(formatBRL(totals.expensePending), hideValues)}
          </div>
        </div>
        <div className="aureo-card p-5">
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
            <span>{scope === "PJ_ME" ? "Despesas Gerenciais ME" : "A Pagar (Pendente PF)"}</span>
            <span className="aureo-mono text-zinc-500">{pluralize(filtered.length, "lançamento", "lançamentos")}</span>
          </div>
          <div className="aureo-mono mt-2 text-2xl font-light text-[#E8FF1F]">
            {maskMoney(formatBRL(totals.third), hideValues)}
          </div>
          <div className="mt-1 text-[11px] text-zinc-400">
            {scope === "PJ_ME" ? "Totais do filtro atual (revisar com contador)" : "Saldo líquido das contas filtradas"}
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

        {/* Barra de Busca + Filtros combináveis de Conta, Categoria, Pagamento e Status */}
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-12">
          <div className="relative lg:col-span-4">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-zinc-500" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar descrição, conta, categoria ou IA..."
              className="w-full rounded-xl border border-white/12 bg-black/40 py-2 pl-9 pr-3 text-xs text-white placeholder-zinc-500 focus:border-white/30 focus:outline-none"
            />
          </div>

          <select
            aria-label="Filtrar por categoria"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="lg:col-span-2 rounded-xl border border-white/12 bg-zinc-900 px-3 py-2 text-xs text-white"
          >
            <option value="ALL">Todas categorias</option>
            {categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>

          <select
            aria-label="Filtrar por conta"
            value={accountFilter}
            onChange={(e) => setAccountFilter(e.target.value)}
            className="lg:col-span-2 rounded-xl border border-white/12 bg-zinc-900 px-3 py-2 text-xs text-white"
          >
            <option value="ALL">Todas contas</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Filtrar por forma de pagamento"
            value={paymentFilter}
            onChange={(e) => setPaymentFilter(e.target.value)}
            className="lg:col-span-2 rounded-xl border border-white/12 bg-zinc-900 px-3 py-2 text-xs text-white"
          >
            <option value="ALL">Todos meios</option>
            {paymentMethods.map((pm) => (
              <option key={pm} value={pm}>
                {formatPaymentMethod(pm)}
              </option>
            ))}
          </select>

          <select
            aria-label="Filtrar por status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as "ALL" | "paid" | "pending")}
            className="lg:col-span-2 rounded-xl border border-white/12 bg-zinc-900 px-3 py-2 text-xs text-white"
          >
            <option value="ALL">Qualquer situação</option>
            <option value="paid">Realizados (Pagos)</option>
            <option value="pending">Previstos (Pendentes)</option>
          </select>
        </div>

        {hasExtraFilters && (
          <div className="flex items-center justify-between text-[11px] text-zinc-400">
            <span>{pluralize(filtered.length, "lançamento encontrado", "lançamentos encontrados")}</span>
            <button
              type="button"
              onClick={clearAllFilters}
              className="text-[#E8FF1F] hover:underline cursor-pointer"
            >
              Limpar filtros
            </button>
          </div>
        )}

        {/* Agendamentos futuros recolhíveis */}
        {futureTxs.length > 0 && (
          <div className="rounded-2xl border border-indigo-400/20 bg-indigo-500/[0.04] overflow-hidden">
            <button
              type="button"
              onClick={() => setFuturesOpen((v) => !v)}
              className="flex w-full items-center justify-between px-4 py-2.5 text-left text-xs font-semibold text-indigo-200 hover:bg-white/[0.03] cursor-pointer"
            >
              <span className="flex items-center gap-1.5">
                {futuresOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                <span>Agendamentos e parcelas futuras ({futureTxs.length})</span>
              </span>
              <span className="aureo-mono">
                {futureSum >= 0 ? "+" : "−"} {maskMoney(formatBRL(Math.abs(futureSum)), hideValues)}
              </span>
            </button>
            {futuresOpen && (
              <div className="divide-y divide-white/[0.07] border-t border-white/10 px-4">
                {futureTxs.map(renderTransactionRow)}
              </div>
            )}
          </div>
        )}

        {/* Agrupamento por data */}
        {dateGroups.length === 0 && futureTxs.length === 0 ? (
          <div className="py-10 text-center text-sm text-zinc-500">
            Nenhum lançamento encontrado para este filtro.
          </div>
        ) : (
          <div className="space-y-4">
            {dateGroups.map((group) => (
              <div key={group.dateKey}>
                <div className="flex items-center justify-between border-b border-white/10 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                  <span>{group.label}</span>
                  <span className="aureo-mono text-zinc-300">
                    {group.net >= 0 ? "+" : "−"} {maskMoney(formatBRL(Math.abs(group.net)), hideValues)}
                  </span>
                </div>
                <div className="divide-y divide-white/[0.07]">{group.items.map(renderTransactionRow)}</div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Toast flutuante para Desfazer Exclusão */}
      {undoToast && (
        <div className="fixed bottom-24 md:bottom-6 right-4 left-4 sm:left-auto z-50 flex items-center justify-between gap-4 rounded-2xl border border-white/15 bg-zinc-950/95 px-4 py-3 text-xs text-white shadow-2xl backdrop-blur-xl">
          <span>
            Excluído: <strong className="text-zinc-200">{undoToast.tx.description}</strong>
          </span>
          <button
            type="button"
            onClick={handleUndoDelete}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#E8FF1F] px-3 py-1.5 font-semibold text-black cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Desfazer</span>
          </button>
        </div>
      )}
    </div>
  );
}
