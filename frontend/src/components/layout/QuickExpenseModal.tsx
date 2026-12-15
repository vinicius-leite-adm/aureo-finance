import React, { useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, Bot, Check, CreditCard, Paperclip, Sparkles, WifiOff, X } from "lucide-react";
import { categorizeWithAI, createTransaction, updateTransaction, uploadVaultDoc } from "../../lib/api";
import { formatBRL, formatMonthLabel, parseBRLInput } from "../../lib/format";
import type { AiCategorizationResult, CreditCardItem, FinanceScope, Transaction } from "../../types/finance";

interface QuickExpenseModalProps {
  open: boolean;
  activeScope: FinanceScope;
  creditCards: CreditCardItem[];
  editingTx?: Transaction | null;
  isOnline: boolean;
  onClose: () => void;
  onSaved: (tx: Transaction, queuedOffline: boolean) => void;
}

const CATEGORIES_PF = [
  "Moradia",
  "Alimentação",
  "Transporte",
  "Saúde",
  "Utilidades",
  "Lazer & Restaurantes",
  "Bem-Estar",
  "Educação",
  "Pró-Labore",
  "Distribuição de Lucros",
  "Outros",
];

const CATEGORIES_PJ = [
  "Faturamento Serviços",
  "Software & Cloud",
  "Contabilidade & Tributos",
  "Alimentação Corporativa",
  "Transporte & Mobilidade",
  "Equipamentos",
  "Marketing & Tráfego",
  "Pró-Labore",
  "Distribuição de Lucros",
  "Outros",
];

function previewCardStatementMonth(purchaseIso: string, closingDay: number, dueDay: number): { month: string; dueDateLabel: string } {
  const parts = purchaseIso.slice(0, 10).split("-").map(Number);
  if (parts.length !== 3 || !parts[0]) return { month: "", dueDateLabel: "" };
  const [yr0, mo0, day0] = parts;
  let offset = 0;
  if (day0 >= closingDay) offset += 1;
  if (dueDay < closingDay) offset += 1;
  const total = yr0 * 12 + (mo0 - 1) + offset;
  const yr = Math.floor(total / 12);
  const mo = (total % 12) + 1;
  const ym = `${String(yr).padStart(4, "0")}-${String(mo).padStart(2, "0")}`;
  return { month: ym, dueDateLabel: `dia ${dueDay} de ${formatMonthLabel(ym)}` };
}

export function QuickExpenseModal({
  open,
  activeScope,
  creditCards,
  editingTx,
  isOnline,
  onClose,
  onSaved,
}: QuickExpenseModalProps) {
  const todayStr = () => new Date().toISOString().slice(0, 10);
  const isEditing = Boolean(editingTx);

  const [mode, setMode] = useState<"ai" | "manual">("ai");
  const [rawText, setRawText] = useState("");
  const [aiLoading, setAiLoading] = useState(false);
  const [aiPreview, setAiPreview] = useState<AiCategorizationResult | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const [description, setDescription] = useState("");
  const [amount, setAmount] = useState("");
  const [txType, setTxType] = useState<"expense" | "income">("expense");
  const [costCenter, setCostCenter] = useState<FinanceScope>(activeScope);
  const [category, setCategory] = useState(activeScope === "PJ_ME" ? "Software & Cloud" : "Alimentação");
  const [status, setStatus] = useState<"paid" | "pending">("paid");
  const [paymentMethod, setPaymentMethod] = useState("pix");
  const [creditCardId, setCreditCardId] = useState("");
  const [installmentTotal, setInstallmentTotal] = useState(1);
  const [isFixed, setIsFixed] = useState(false);
  const [isDeductibleMe, setIsDeductibleMe] = useState(activeScope === "PJ_ME");
  const [occurredOn, setOccurredOn] = useState(todayStr);
  const [dueDate, setDueDate] = useState(todayStr);
  const [applyToSeries, setApplyToSeries] = useState(false);
  const [attachFile, setAttachFile] = useState<File | null>(null);
  const [confirmFuturePaid, setConfirmFuturePaid] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const submittingRef = useRef(false);

  useEffect(() => {
    if (!open) return;
    setError("");
    setAiPreview(null);
    setRawText("");
    setApplyToSeries(false);
    setAttachFile(null);
    setConfirmFuturePaid(false);
    submittingRef.current = false;

    if (editingTx) {
      setMode("manual");
      setDescription(editingTx.description);
      setAmount(String(editingTx.amount).replace(".", ","));
      setTxType(editingTx.tx_type === "income" ? "income" : "expense");
      setCostCenter(editingTx.cost_center);
      setCategory(editingTx.category);
      setStatus(editingTx.status);
      setPaymentMethod(editingTx.payment_method || "pix");
      setCreditCardId(editingTx.credit_card_id || "");
      setInstallmentTotal(1);
      setIsFixed(Boolean(editingTx.is_fixed));
      setIsDeductibleMe(Boolean(editingTx.is_deductible_me) && editingTx.cost_center === "PJ_ME" && editingTx.tx_type === "expense");
      setOccurredOn(String(editingTx.occurred_on).slice(0, 10));
      setDueDate(String(editingTx.due_date || editingTx.occurred_on).slice(0, 10));
    } else {
      setMode("ai");
      setDescription("");
      setAmount("");
      setTxType("expense");
      setCostCenter(activeScope);
      setCategory(activeScope === "PJ_ME" ? "Software & Cloud" : "Alimentação");
      setIsDeductibleMe(activeScope === "PJ_ME");
      setCreditCardId("");
      setPaymentMethod("pix");
      setInstallmentTotal(1);
      setStatus("paid");
      const td = todayStr();
      setOccurredOn(td);
      setDueDate(td);
    }
  }, [open, activeScope, editingTx]);

  const scopedCards = useMemo(
    () => creditCards.filter((c) => c.scope === costCenter),
    [creditCards, costCenter],
  );

  const selectedCard = useMemo(
    () => scopedCards.find((c) => c.id === creditCardId) || null,
    [scopedCards, creditCardId],
  );

  if (!open) return null;

  const categories = costCenter === "PJ_ME" ? CATEGORIES_PJ : CATEGORIES_PF;
  const numericAmount = parseBRLInput(amount);
  const td = todayStr();
  const futurePaidWarning = status === "paid" && (dueDate || occurredOn) > td && !creditCardId;
  const cardCyclePreview = selectedCard
    ? previewCardStatementMonth(occurredOn, selectedCard.closing_day, selectedCard.due_day)
    : null;

  const handleSelectCard = (cid: string) => {
    setCreditCardId(cid);
    if (cid) {
      setPaymentMethod("cartao_credito");
      setStatus("pending");
    } else if (paymentMethod === "cartao_credito") {
      setPaymentMethod("pix");
    }
  };

  const handleAnalyzeAI = async () => {
    if (!rawText.trim()) return;
    setError("");
    setAiLoading(true);
    try {
      const result = await categorizeWithAI(rawText.trim());
      setAiPreview(result);
      setDescription(result.description);
      setAmount(String(result.amount).replace(".", ","));
      setTxType(result.tx_type);
      setCostCenter(result.cost_center);
      setCategory(result.category);
      setPaymentMethod(result.payment_method);
      setIsFixed(result.is_fixed);
      setIsDeductibleMe(Boolean(result.is_deductible_me) && result.cost_center === "PJ_ME" && result.tx_type === "expense");
      setOccurredOn(result.occurred_on);
      setDueDate(result.occurred_on);
      if (result.occurred_on > td) setStatus("pending");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Não foi possível categorizar agora.");
    } finally {
      setAiLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current || saving) return;
    if (!description.trim() || !(numericAmount > 0)) {
      setError("Informe uma descrição e um valor válido maior que zero.");
      return;
    }
    if (futurePaidWarning && !confirmFuturePaid) {
      setError("Data futura marcada como liquidada. Mude para Pendente ou marque a confirmação abaixo.");
      return;
    }
    submittingRef.current = true;
    setSaving(true);
    setError("");
    try {
      const canDeduct = costCenter === "PJ_ME" && txType === "expense" && isDeductibleMe;

      if (editingTx) {
        const res = await updateTransaction(editingTx.id, {
          description: description.trim(),
          amount: numericAmount,
          tx_type: txType,
          category,
          cost_center: costCenter,
          payment_method: creditCardId ? "cartao_credito" : paymentMethod,
          is_fixed: isFixed,
          is_recurring: isFixed,
          is_deductible_me: canDeduct,
          status,
          due_date: dueDate || occurredOn,
          occurred_on: occurredOn,
          credit_card_id: creditCardId || null,
          needs_review: false,
          apply_to_series: applyToSeries,
        });
        onSaved(res.transaction, false);
        onClose();
        return;
      }

      const payload: Omit<Transaction, "id"> & { installment_total?: number } = {
        description: description.trim(),
        amount: numericAmount,
        tx_type: txType,
        category,
        subcategory: aiPreview?.subcategory || "",
        cost_center: costCenter,
        payment_method: creditCardId ? "cartao_credito" : paymentMethod,
        is_fixed: isFixed,
        is_recurring: isFixed,
        recurrence_day: isFixed ? Number((dueDate || occurredOn).slice(8, 10)) || 10 : null,
        is_deductible_me: canDeduct,
        status,
        due_date: creditCardId ? occurredOn : dueDate || occurredOn,
        credit_card_id: creditCardId || null,
        installment_total: txType === "expense" ? installmentTotal : 1,
        source: aiPreview ? "ai_form" : "manual",
        ai_confidence: aiPreview?.confidence ?? null,
        ai_rationale: aiPreview?.rationale || "",
        occurred_on: occurredOn,
      };
      const res = await createTransaction(payload);
      const createdTx: Transaction = res.response?.transaction || {
        ...payload,
        id: res.client_mutation_id,
        client_mutation_id: res.client_mutation_id,
        offline_pending: res.queued,
      };

      if (attachFile && !res.queued && res.response?.transaction?.id) {
        const fd = new FormData();
        fd.append("file", attachFile);
        fd.append("scope", costCenter);
        fd.append("folder_key", costCenter === "PJ_ME" ? "recibos_ia" : "recibos_pf");
        fd.append("name", `Comprovante · ${description.trim()}`);
        fd.append("doc_type", "comprovante");
        fd.append("amount", String(numericAmount));
        fd.append("competence", occurredOn.slice(0, 7));
        fd.append("transaction_id", res.response.transaction.id);
        await uploadVaultDoc(fd).catch(() => undefined);
      }

      onSaved(createdTx, res.queued);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao salvar lançamento.");
    } finally {
      submittingRef.current = false;
      setSaving(false);
    }
  };

  const hasSeries = Boolean(editingTx && (editingTx.installment_group_id || editingTx.is_recurring || editingTx.is_fixed));

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/80 p-0 sm:p-4 backdrop-blur-md">
      <div className="aureo-card-solid w-full max-w-xl max-h-[92dvh] overflow-y-auto p-5 sm:p-6 text-zinc-100 shadow-2xl rounded-b-none sm:rounded-[28px]">
        <div className="flex items-center justify-between gap-4 border-b border-white/10 pb-3.5">
          <div>
            <h2 className="text-lg font-semibold tracking-tight text-white">
              {isEditing ? "Editar Lançamento" : "Novo Lançamento"}
            </h2>
            <p className="text-xs text-zinc-400">
              {isOnline ? "Sincronização imediata · Contexto " : "Offline (IndexedDB) · Contexto "}
              <strong className={costCenter === "PJ_ME" ? "text-indigo-300" : "text-[#E8FF1F]"}>
                {costCenter === "PJ_ME" ? "Empresarial PJ" : "Pessoal PF"}
              </strong>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar modal"
            className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 bg-white/5 text-zinc-400 hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {!isEditing && (
          <div className="mt-4 grid grid-cols-2 gap-1 rounded-2xl border border-white/10 bg-white/[0.04] p-1">
            <button
              type="button"
              onClick={() => setMode("ai")}
              className={`flex items-center justify-center gap-2 rounded-xl py-2 text-xs font-semibold transition-colors cursor-pointer ${
                mode === "ai" ? "bg-white text-black" : "text-zinc-400 hover:text-white"
              }`}
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>Texto Livre · IA</span>
            </button>
            <button
              type="button"
              onClick={() => setMode("manual")}
              className={`rounded-xl py-2 text-xs font-semibold transition-colors cursor-pointer ${
                mode === "manual" ? "bg-white text-black" : "text-zinc-400 hover:text-white"
              }`}
            >
              Formulário Completo
            </button>
          </div>
        )}

        {!isEditing && mode === "ai" && (
          <div className="mt-4 space-y-2.5 rounded-2xl border border-white/10 bg-white/[0.03] p-3.5">
            <label className="block text-xs font-medium text-zinc-300">
              Descreva como enviaria no WhatsApp:
            </label>
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                type="text"
                value={rawText}
                onChange={(e) => setRawText(e.target.value)}
                placeholder='Ex: "Almoço cliente restaurante 148,50 pix PJ"'
                className="flex-1 rounded-xl border border-white/12 bg-black/50 px-3.5 py-2.5 text-sm text-white placeholder-zinc-500 focus:border-[#E8FF1F]/60 focus:outline-none"
              />
              <button
                type="button"
                disabled={aiLoading || !rawText.trim()}
                onClick={handleAnalyzeAI}
                className="flex items-center justify-center gap-1.5 rounded-xl bg-[#E8FF1F] px-4 py-2.5 text-xs font-semibold text-black disabled:opacity-40 cursor-pointer"
              >
                <Bot className="h-3.5 w-3.5" />
                <span>{aiLoading ? "Lendo..." : "Analisar"}</span>
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {(costCenter === "PJ_ME"
                ? ["AWS servidor cloud 284,50 credito PJ", "Recebi NF-e 420 cliente 5.800 pix PJ"]
                : ["Supermercado 412,90 debito PF", "Consulta médica 350 pix PF"]
              ).map((ex) => (
                <button
                  key={ex}
                  type="button"
                  onClick={() => setRawText(ex)}
                  className="rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1 text-[11px] text-zinc-400 hover:text-white cursor-pointer"
                >
                  {ex}
                </button>
              ))}
            </div>
            {aiPreview && (
              <div className="rounded-xl border border-[#E8FF1F]/30 bg-[#E8FF1F]/[0.07] p-3 text-xs">
                <div className="flex items-center justify-between font-medium text-[#E8FF1F]">
                  <span>Análise Contábil ({aiPreview.engine === "anthropic_claude" ? "Anthropic Claude" : "Motor Local"})</span>
                  <span className="aureo-mono">{Math.round(aiPreview.confidence * 100)}%</span>
                </div>
                <p className="mt-1 text-zinc-300">{aiPreview.rationale}</p>
              </div>
            )}
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-4 space-y-3.5">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs text-zinc-400">Descrição</label>
              <input
                type="text"
                required
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Ex: Aluguel, Cloud AWS, Mercado..."
                className="w-full rounded-xl border border-white/12 bg-white/[0.04] px-3 py-2 text-sm text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-zinc-400">
                {installmentTotal > 1 && !isEditing ? "Valor Total (R$)" : "Valor (R$)"}
              </label>
              <input
                type="text"
                inputMode="decimal"
                required
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                onBlur={() => {
                  const v = parseBRLInput(amount);
                  if (v > 0) setAmount(v.toFixed(2).replace(".", ","));
                }}
                placeholder="0,00"
                className="aureo-mono w-full rounded-xl border border-white/12 bg-white/[0.04] px-3 py-2 text-sm text-white"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div>
              <label className="mb-1 block text-xs text-zinc-400">Tipo</label>
              <select
                value={txType}
                onChange={(e) => {
                  const next = e.target.value as "expense" | "income";
                  setTxType(next);
                  if (next === "income") {
                    setCreditCardId("");
                    setIsDeductibleMe(false);
                  }
                }}
                className="w-full rounded-xl border border-white/12 bg-zinc-900 px-2.5 py-2 text-xs text-white"
              >
                <option value="expense">Saída / Despesa</option>
                <option value="income">Entrada / Receita</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs text-zinc-400">Contexto</label>
              <select
                value={costCenter}
                onChange={(e) => {
                  const next = e.target.value as FinanceScope;
                  setCostCenter(next);
                  setCreditCardId("");
                  setIsDeductibleMe(next === "PJ_ME" && txType === "expense");
                }}
                className="w-full rounded-xl border border-white/12 bg-zinc-900 px-2.5 py-2 text-xs text-white"
              >
                <option value="PF">Pessoal (PF)</option>
                <option value="PJ_ME">Empresa (PJ)</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs text-zinc-400">Categoria</label>
              <select
                value={categories.includes(category) ? category : "Outros"}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full rounded-xl border border-white/12 bg-zinc-900 px-2.5 py-2 text-xs text-white"
              >
                {categories.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs text-zinc-400">Status</label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as "paid" | "pending")}
                className="w-full rounded-xl border border-white/12 bg-zinc-900 px-2.5 py-2 text-xs text-white"
              >
                <option value="paid">{txType === "income" ? "Recebido" : "Pago"}</option>
                <option value="pending">{txType === "income" ? "A Receber" : "A Pagar"}</option>
              </select>
            </div>
          </div>

          {/* Datas, Cartão e Parcelamento */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 rounded-2xl border border-white/10 bg-white/[0.025] p-3">
            <div>
              <label className="mb-1 block text-[11px] text-zinc-400">
                {creditCardId ? "Data da Compra" : "Vencimento / Data"}
              </label>
              <input
                type="date"
                value={dueDate}
                onChange={(e) => {
                  setDueDate(e.target.value);
                  setOccurredOn(e.target.value);
                }}
                className="aureo-mono w-full rounded-xl border border-white/12 bg-zinc-900 px-2.5 py-2 text-xs text-white"
              />
            </div>

            {txType === "expense" && (
              <div>
                <label className="mb-1 flex items-center gap-1 text-[11px] text-zinc-400">
                  <CreditCard className="h-3 w-3" /> Cartão (opcional)
                </label>
                <select
                  value={creditCardId}
                  onChange={(e) => handleSelectCard(e.target.value)}
                  className="w-full rounded-xl border border-white/12 bg-zinc-900 px-2.5 py-2 text-xs text-white"
                >
                  <option value="">À vista / Conta</option>
                  {scopedCards.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {!isEditing && txType === "expense" && (
              <div className="col-span-2 sm:col-span-1">
                <label className="mb-1 block text-[11px] text-zinc-400">Parcelas</label>
                <select
                  value={installmentTotal}
                  onChange={(e) => setInstallmentTotal(Number(e.target.value))}
                  className="aureo-mono w-full rounded-xl border border-white/12 bg-zinc-900 px-2.5 py-2 text-xs text-white"
                >
                  <option value={1}>1x (À vista)</option>
                  {[2, 3, 4, 5, 6, 8, 10, 12, 18, 24].map((n) => (
                    <option key={n} value={n}>
                      {n}x parcelas
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {!isEditing && cardCyclePreview && (
            <div className="rounded-xl border border-white/12 bg-white/[0.04] px-3 py-2 text-xs text-zinc-300">
              Ciclo {selectedCard?.name}: fecha dia {selectedCard?.closing_day} → entra na fatura de{" "}
              <strong className="text-white">{cardCyclePreview.dueDateLabel}</strong>.
            </div>
          )}

          {futurePaidWarning && (
            <div className="space-y-2 rounded-xl border border-amber-400/30 bg-amber-500/10 px-3 py-2.5 text-xs text-amber-200">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5">
                  <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                  Data futura marcada como já liquidada.
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setStatus("pending");
                    setConfirmFuturePaid(false);
                  }}
                  className="shrink-0 font-semibold underline cursor-pointer"
                >
                  Mudar para Pendente
                </button>
              </div>
              <label className="flex items-center gap-2 text-[11px] text-amber-100 cursor-pointer">
                <input
                  type="checkbox"
                  checked={confirmFuturePaid}
                  onChange={(e) => setConfirmFuturePaid(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-amber-300 accent-amber-400"
                />
                <span>Confirmar lançamento antecipado como já pago/recebido</span>
              </label>
            </div>
          )}

          {!isEditing && installmentTotal > 1 && numericAmount > 0 && (
            <div className="rounded-xl border border-indigo-400/25 bg-indigo-500/10 px-3 py-2 text-xs text-indigo-200 aureo-mono">
              Projeção automática: {installmentTotal}x de {formatBRL(numericAmount / installmentTotal)}/mês no Fluxo de Caixa
            </div>
          )}

          <div className="flex flex-wrap items-center gap-4 pt-1 text-xs text-zinc-300">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={isFixed}
                onChange={(e) => setIsFixed(e.target.checked)}
                className="h-4 w-4 rounded border-white/20 accent-[#E8FF1F]"
              />
              <span>{txType === "income" ? "Receita recorrente mensal" : "Despesa fixa / recorrente mensal"}</span>
            </label>
            {costCenter === "PJ_ME" && txType === "expense" && (
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isDeductibleMe}
                  onChange={(e) => setIsDeductibleMe(e.target.checked)}
                  className="h-4 w-4 rounded border-white/20 accent-indigo-400"
                />
                <span>Dedutível operacional ME</span>
              </label>
            )}
            {hasSeries && (
              <label className="flex items-center gap-2 cursor-pointer text-[#E8FF1F]">
                <input
                  type="checkbox"
                  checked={applyToSeries}
                  onChange={(e) => setApplyToSeries(e.target.checked)}
                  className="h-4 w-4 rounded border-white/20 accent-[#E8FF1F]"
                />
                <span>Aplicar às próximas parcelas/recorrências pendentes</span>
              </label>
            )}
          </div>

          {!isEditing && isOnline && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-white/[0.02] px-3 py-2 text-xs">
              <input
                ref={fileRef}
                type="file"
                accept=".pdf,.png,.jpg,.jpeg,.webp,.xml"
                onChange={(e) => {
                  setAttachFile(e.target.files?.[0] || null);
                  e.target.value = "";
                }}
                className="hidden"
              />
              <span className="text-zinc-400 truncate">
                {attachFile ? `Anexo pronto p/ Cofre: ${attachFile.name}` : "Anexar comprovante direto no Cofre (opcional)"}
              </span>
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="flex shrink-0 items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1 text-[11px] text-zinc-200 hover:bg-white/10 cursor-pointer"
              >
                <Paperclip className="h-3 w-3" />
                <span>{attachFile ? "Trocar" : "Anexar PDF/Foto"}</span>
              </button>
            </div>
          )}

          {error && <p className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">{error}</p>}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-3.5">
            <span className="text-xs text-zinc-400 aureo-mono">
              {numericAmount > 0 ? formatBRL(numericAmount) : "Preencha os campos"}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl border border-white/12 px-4 py-2 text-xs font-medium text-zinc-300 hover:bg-white/5 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={saving}
                className="flex items-center gap-1.5 rounded-xl bg-[#E8FF1F] px-4 py-2 text-xs font-semibold text-black disabled:opacity-50 cursor-pointer"
              >
                {!isOnline ? <WifiOff className="h-3.5 w-3.5" /> : <Check className="h-3.5 w-3.5" />}
                <span>
                  {saving
                    ? "Salvando..."
                    : isEditing
                      ? "Atualizar Lançamento"
                      : isOnline
                        ? "Salvar Lançamento"
                        : "Enfileirar Offline"}
                </span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
