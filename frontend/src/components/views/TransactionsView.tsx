import React, { useMemo, useState } from "react";
import { Bot, Clock, MessageSquareCode, Search, Trash2 } from "lucide-react";
import { deleteTransaction, simulateWhatsAppWebhook } from "../../lib/api";
import { formatBRL, formatDateBR } from "../../lib/format";
import type { Transaction } from "../../types/finance";

interface TransactionsViewProps {
  transactions: Transaction[];
  userEmail: string;
  onRefresh: () => void;
  onLocalDelete: (id: string) => void;
}

export function TransactionsView({ transactions, userEmail, onRefresh, onLocalDelete }: TransactionsViewProps) {
  const [filter, setFilter] = useState<"ALL" | "PF" | "PJ_ME" | "FIXED" | "AI">("ALL");
  const [query, setQuery] = useState("");
  const [waMessage, setWaMessage] = useState("Almoço cliente café reuniões 136,40 pix PJ");
  const [waLoading, setWaLoading] = useState(false);
  const [waReply, setWaReply] = useState("");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return transactions.filter((t) => {
      if (filter === "PF" && t.cost_center !== "PF") return false;
      if (filter === "PJ_ME" && t.cost_center !== "PJ_ME") return false;
      if (filter === "FIXED" && !t.is_fixed && !t.is_recurring) return false;
      if (filter === "AI" && !["whatsapp", "n8n", "ai_form"].includes(t.source)) return false;
      if (q) {
        return (
          t.description.toLowerCase().includes(q) ||
          t.category.toLowerCase().includes(q) ||
          (t.ai_rationale || "").toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [transactions, filter, query]);

  const totals = useMemo(() => {
    let income = 0;
    let expense = 0;
    let deductible = 0;
    for (const t of filtered) {
      if (t.tx_type === "income") income += t.amount;
      else if (t.tx_type === "expense") {
        expense += t.amount;
        if (t.is_deductible_me) deductible += t.amount;
      }
    }
    return { income, expense, deductible };
  }, [filtered]);

  const handleSimulateWebhook = async () => {
    if (!waMessage.trim()) return;
    setWaLoading(true);
    setWaReply("");
    try {
      const res = await simulateWhatsAppWebhook(waMessage.trim());
      setWaReply(res.whatsapp_reply);
      onRefresh();
    } catch (err) {
      setWaReply(err instanceof Error ? err.message : "Erro ao acionar simulador WhatsApp/IA.");
    } finally {
      setWaLoading(false);
    }
  };

  const handleDelete = async (id: string) => {
    onLocalDelete(id);
    await deleteTransaction(id);
    onRefresh();
  };

  return (
    <div className="space-y-5">
      {/* Resumo Rápido */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="aureo-card p-5">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">Entradas (Filtro)</div>
          <div className="aureo-mono mt-2 text-2xl font-light text-white">{formatBRL(totals.income)}</div>
        </div>
        <div className="aureo-card p-5">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">Saídas (Filtro)</div>
          <div className="aureo-mono mt-2 text-2xl font-light text-rose-200">{formatBRL(totals.expense)}</div>
        </div>
        <div className="aureo-card p-5">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">Dedutíveis ME</div>
          <div className="aureo-mono mt-2 text-2xl font-light text-[#E8FF1F]">{formatBRL(totals.deductible)}</div>
        </div>
      </div>

      {/* Simulador Webhook WhatsApp -> n8n -> Anthropic */}
      <div className="aureo-card p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#E8FF1F]/15 text-[#E8FF1F]">
              <MessageSquareCode className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-white">Simulador Webhook n8n · WhatsApp + Anthropic Claude</h3>
              <p className="text-xs text-zinc-400">
                Testa o mesmo endpoint <code className="aureo-mono text-zinc-300">POST /api/webhooks/n8n/transaction</code> usado pelo workflow n8n
              </p>
            </div>
          </div>
        </div>
        <div className="mt-3 flex flex-col gap-2 sm:flex-row">
          <input
            type="text"
            value={waMessage}
            onChange={(e) => setWaMessage(e.target.value)}
            className="flex-1 rounded-xl border border-white/12 bg-black/50 px-3.5 py-2.5 text-sm text-white placeholder-zinc-500 focus:border-[#E8FF1F]/60 focus:outline-none"
            placeholder="Envie uma mensagem como no WhatsApp..."
          />
          <button
            type="button"
            disabled={waLoading}
            onClick={handleSimulateWebhook}
            className="flex items-center justify-center gap-2 rounded-xl bg-[#E8FF1F] px-4 py-2.5 text-xs font-semibold text-black disabled:opacity-50 cursor-pointer"
          >
            <Bot className="h-3.5 w-3.5" />
            <span>{waLoading ? "Processando..." : "Simular Mensagem WhatsApp"}</span>
          </button>
        </div>
        {waReply && (
          <pre className="mt-3 whitespace-pre-wrap rounded-xl border border-emerald-400/25 bg-emerald-500/[0.08] p-3 text-xs text-emerald-100 aureo-mono">
            {waReply}
          </pre>
        )}
      </div>

      {/* Filtros e Busca */}
      <div className="aureo-card p-5">
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                ["ALL", "Todos"],
                ["PF", "PF · Pessoal"],
                ["PJ_ME", "PJ / ME"],
                ["FIXED", "Fixas & Recorrentes"],
                ["AI", "Via IA / WhatsApp"],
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

          <div className="relative w-full md:w-72">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-zinc-500" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar lançamento ou justificativa IA..."
              className="w-full rounded-xl border border-white/12 bg-black/40 py-2 pl-9 pr-3 text-xs text-white placeholder-zinc-500 focus:border-white/30 focus:outline-none"
            />
          </div>
        </div>

        {/* Lista de Transações */}
        <div className="mt-4 divide-y divide-white/[0.07]">
          {filtered.length === 0 ? (
            <div className="py-10 text-center text-sm text-zinc-500">Nenhum lançamento encontrado para este filtro.</div>
          ) : (
            filtered.map((tx) => (
              <div key={tx.id} className="flex items-center justify-between gap-3 py-3.5">
                <div className="flex items-center gap-3 min-w-0">
                  <div
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-xs font-semibold ${
                      tx.tx_type === "income"
                        ? "bg-emerald-400/15 text-emerald-300"
                        : tx.cost_center === "PJ_ME"
                          ? "bg-indigo-400/15 text-indigo-300"
                          : "bg-white/[0.08] text-zinc-200"
                    }`}
                  >
                    {tx.description.charAt(0).toUpperCase()}
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-sm font-medium text-white">{tx.description}</span>
                      <span
                        className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${
                          tx.cost_center === "PJ_ME"
                            ? "bg-indigo-500/20 text-indigo-200"
                            : "bg-white/10 text-zinc-300"
                        }`}
                      >
                        {tx.cost_center}
                      </span>
                      {(tx.is_fixed || tx.is_recurring) && (
                        <span className="rounded-md bg-white/10 px-1.5 py-0.5 text-[10px] text-zinc-300">Fixa</span>
                      )}
                      {["whatsapp", "n8n", "ai_form"].includes(tx.source) && (
                        <span className="rounded-md bg-[#E8FF1F]/15 px-1.5 py-0.5 text-[10px] font-medium text-[#E8FF1F]">
                          IA · {tx.source}
                        </span>
                      )}
                      {tx.offline_pending && (
                        <span className="inline-flex items-center gap-1 rounded-md bg-amber-400/20 px-1.5 py-0.5 text-[10px] text-amber-200">
                          <Clock className="h-2.5 w-2.5" /> Na fila offline
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 text-xs text-zinc-400 truncate">
                      {tx.category} · {formatDateBR(tx.occurred_on)} · {tx.payment_method}
                      {tx.ai_rationale ? ` — ${tx.ai_rationale}` : ""}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-3 shrink-0">
                  <div className="text-right">
                    <div
                      className={`aureo-mono text-sm font-semibold ${
                        tx.tx_type === "income" ? "text-[#E8FF1F]" : "text-white"
                      }`}
                    >
                      {tx.tx_type === "income" ? "+" : "−"} {formatBRL(tx.amount)}
                    </div>
                    {tx.is_deductible_me && (
                      <div className="text-[10px] text-indigo-300">Dedutível ME</div>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDelete(tx.id)}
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
