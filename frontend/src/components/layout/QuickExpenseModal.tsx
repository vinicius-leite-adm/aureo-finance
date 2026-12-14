import React, { useState } from "react";
import { Bot, Check, Sparkles, WifiOff, X } from "lucide-react";
import { categorizeWithAI, createTransaction } from "../../lib/api";
import { formatBRL } from "../../lib/format";
import type { AiCategorizationResult, Transaction } from "../../types/finance";

interface QuickExpenseModalProps {
  open: boolean;
  isOnline: boolean;
  onClose: () => void;
  onCreated: (tx: Transaction, queuedOffline: boolean) => void;
}

const CATEGORIES = [
  "Moradia",
  "Alimentação",
  "Alimentação Corporativa",
  "Transporte & Mobilidade",
  "Saúde",
  "Utilidades",
  "Software & Cloud",
  "Contabilidade & Tributos",
  "Equipamentos ME",
  "Lazer & Restaurantes",
  "Pró-Labore",
  "Faturamento Serviços",
  "Outros",
];

export function QuickExpenseModal({ open, isOnline, onClose, onCreated }: QuickExpenseModalProps) {
  const [mode, setMode] = useState<"ai" | "manual">("ai");
  const [rawText, setRawText] = useState("");
  const [aiLoading, setAiLoading] = useState(false);
  const [aiPreview, setAiPreview] = useState<AiCategorizationResult | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  // Campos manuais / editáveis pós-IA
  const [description, setDescription] = useState("");
  const [amount, setAmount] = useState("");
  const [txType, setTxType] = useState<"expense" | "income">("expense");
  const [category, setCategory] = useState("Alimentação");
  const [costCenter, setCostCenter] = useState<"PF" | "PJ_ME">("PF");
  const [paymentMethod, setPaymentMethod] = useState("pix");
  const [isFixed, setIsFixed] = useState(false);
  const [isDeductibleMe, setIsDeductibleMe] = useState(false);
  const [occurredOn, setOccurredOn] = useState(() => new Date().toISOString().slice(0, 10));

  if (!open) return null;

  const handleAnalyzeAI = async () => {
    if (!rawText.trim()) return;
    setError("");
    setAiLoading(true);
    try {
      const result = await categorizeWithAI(rawText.trim());
      setAiPreview(result);
      setDescription(result.description);
      setAmount(String(result.amount));
      setTxType(result.tx_type);
      setCategory(result.category);
      setCostCenter(result.cost_center);
      setPaymentMethod(result.payment_method);
      setIsFixed(result.is_fixed);
      setIsDeductibleMe(result.is_deductible_me);
      setOccurredOn(result.occurred_on);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Não foi possível categorizar agora.");
    } finally {
      setAiLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const numericAmount = Number(String(amount).replace(",", "."));
    if (!description.trim() || !(numericAmount > 0)) {
      setError("Informe uma descrição e um valor válido.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const payload: Omit<Transaction, "id"> = {
        description: description.trim(),
        amount: numericAmount,
        tx_type: txType,
        category,
        subcategory: aiPreview?.subcategory || "",
        cost_center: costCenter,
        payment_method: paymentMethod,
        is_fixed: isFixed,
        is_recurring: isFixed,
        recurrence_day: isFixed ? Number(occurredOn.slice(8, 10)) || 10 : null,
        is_deductible_me: isDeductibleMe,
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
      onCreated(createdTx, res.queued);
      setRawText("");
      setAiPreview(null);
      setDescription("");
      setAmount("");
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao salvar lançamento.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-md">
      <div className="aureo-card-solid w-full max-w-xl p-6 text-zinc-100 shadow-2xl">
        <div className="flex items-center justify-between gap-4 border-b border-white/10 pb-4">
          <div>
            <h2 className="text-lg font-semibold tracking-tight text-white">Novo Lançamento Financeiro</h2>
            <p className="text-xs text-zinc-400">
              {isOnline ? "Sincronização imediata com PostgreSQL" : "Offline — será salvo no IndexedDB e sincronizado depois"}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar modal"
            className="flex h-8 w-8 items-center justify-center rounded-xl border border-white/10 bg-white/5 text-zinc-400 hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Seletor de Modo */}
        <div className="mt-4 grid grid-cols-2 gap-1 rounded-2xl border border-white/10 bg-white/[0.04] p-1">
          <button
            type="button"
            onClick={() => setMode("ai")}
            className={`flex items-center justify-center gap-2 rounded-xl py-2 text-xs font-semibold transition-colors cursor-pointer ${
              mode === "ai" ? "bg-white text-black" : "text-zinc-400 hover:text-white"
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>Texto Livre · IA Anthropic</span>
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

        {mode === "ai" && (
          <div className="mt-4 space-y-3 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
            <label className="block text-xs font-medium text-zinc-300">
              Descreva como enviaria no WhatsApp:
            </label>
            <div className="flex gap-2">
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
                className="flex items-center gap-1.5 rounded-xl bg-[#E8FF1F] px-4 py-2.5 text-xs font-semibold text-black disabled:opacity-40 cursor-pointer"
              >
                <Bot className="h-3.5 w-3.5" />
                <span>{aiLoading ? "Lendo..." : "Analisar"}</span>
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {[
                "AWS servidor cloud 284,50 credito PJ",
                "Supermercado 412,90 debito",
                "Recebi NF-e 420 cliente 5.800 pix PJ",
              ].map((ex) => (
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
                  <span className="aureo-mono">{Math.round(aiPreview.confidence * 100)}% confiança</span>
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
                className="w-full rounded-xl border border-white/12 bg-white/[0.04] px-3 py-2 text-sm text-white focus:border-white/40 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs text-zinc-400">Valor (R$)</label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="0,00"
                className="aureo-mono w-full rounded-xl border border-white/12 bg-white/[0.04] px-3 py-2 text-sm text-white focus:border-white/40 focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div>
              <label className="mb-1 block text-xs text-zinc-400">Tipo</label>
              <select
                value={txType}
                onChange={(e) => setTxType(e.target.value as "expense" | "income")}
                className="w-full rounded-xl border border-white/12 bg-zinc-900 px-3 py-2 text-xs text-white focus:outline-none"
              >
                <option value="expense">Saída / Despesa</option>
                <option value="income">Entrada / Receita</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs text-zinc-400">Centro</label>
              <select
                value={costCenter}
                onChange={(e) => setCostCenter(e.target.value as "PF" | "PJ_ME")}
                className="w-full rounded-xl border border-white/12 bg-zinc-900 px-3 py-2 text-xs text-white focus:outline-none"
              >
                <option value="PF">PF (Pessoal)</option>
                <option value="PJ_ME">PJ / ME</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs text-zinc-400">Categoria</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full rounded-xl border border-white/12 bg-zinc-900 px-3 py-2 text-xs text-white focus:outline-none"
              >
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs text-zinc-400">Data</label>
              <input
                type="date"
                value={occurredOn}
                onChange={(e) => setOccurredOn(e.target.value)}
                className="aureo-mono w-full rounded-xl border border-white/12 bg-zinc-900 px-3 py-2 text-xs text-white focus:outline-none"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-4 pt-1 text-xs text-zinc-300">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={isFixed}
                onChange={(e) => setIsFixed(e.target.checked)}
                className="h-4 w-4 rounded border-white/20 accent-[#E8FF1F]"
              />
              <span>Despesa fixa / recorrente mensal</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={isDeductibleMe}
                onChange={(e) => setIsDeductibleMe(e.target.checked)}
                className="h-4 w-4 rounded border-white/20 accent-[#E8FF1F]"
              />
              <span>Despesa operacional dedutível ME</span>
            </label>
          </div>

          {error && <p className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">{error}</p>}

          <div className="flex items-center justify-between border-t border-white/10 pt-4">
            <span className="text-xs text-zinc-400">
              {amount ? `Total: ${formatBRL(Number(amount) || 0)}` : "Preencha os campos acima"}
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
                <span>{saving ? "Salvando..." : isOnline ? "Salvar no Banco" : "Salvar na Fila Offline"}</span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
