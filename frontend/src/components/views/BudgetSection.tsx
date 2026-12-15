import React, { useState } from "react";
import { Flame, Plus, Trash2 } from "lucide-react";
import { deleteBudget, upsertBudget } from "../../lib/api";
import { formatBRL, formatPct } from "../../lib/format";
import type { BudgetsAnalysis, FinanceScope } from "../../types/finance";

interface BudgetSectionProps {
  budgets: BudgetsAnalysis;
  scope: FinanceScope;
  onRefresh: () => void;
}

const DEFAULT_CATS_PF = ["Alimentação", "Moradia", "Transporte", "Saúde", "Lazer & Restaurantes", "Utilidades", "Bem-Estar"];
const DEFAULT_CATS_PJ = ["Software & Cloud", "Contabilidade & Tributos", "Alimentação Corporativa", "Transporte & Mobilidade", "Equipamentos", "Marketing & Tráfego"];

export function BudgetSection({ budgets, scope, onRefresh }: BudgetSectionProps) {
  const [showAdd, setShowAdd] = useState(false);
  const [cat, setCat] = useState(scope === "PJ_ME" ? DEFAULT_CATS_PJ[0] : DEFAULT_CATS_PF[0]);
  const [limit, setLimit] = useState("1000");
  const [saving, setSaving] = useState(false);

  const catOptions = scope === "PJ_ME" ? DEFAULT_CATS_PJ : DEFAULT_CATS_PF;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const num = Number(limit);
    if (!cat.trim() || !(num > 0)) return;
    setSaving(true);
    try {
      await upsertBudget({ scope, category: cat.trim(), monthly_limit: num });
      setShowAdd(false);
      onRefresh();
    } finally {
      setSaving(false);
    }
  };

  const handleQuickCreate = async (categoryName: string, spentSoFar: number) => {
    const suggested = Math.max(300, Math.ceil((spentSoFar * 1.25) / 100) * 100);
    await upsertBudget({ scope, category: categoryName, monthly_limit: suggested });
    onRefresh();
  };

  const handleDelete = async (id: string) => {
    await deleteBudget(id);
    onRefresh();
  };

  return (
    <div className="aureo-card p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
            <Flame className="h-3.5 w-3.5 text-[#E8FF1F]" />
            <span>Orçamento Mensal & Ritmo (Burn Rate) · {budgets.month}</span>
          </div>
          <h3 className="mt-1 text-lg font-semibold text-white">
            Dia {budgets.day_of_month} de {budgets.days_in_month} ({formatPct(budgets.month_elapsed_pct, 0)} do mês)
          </h3>
          <p className="text-xs text-zinc-400">
            A linha vertical branca indica o ponto proporcional do calendário para evitar estourar o teto antes do dia 30.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowAdd((v) => !v)}
          className="flex items-center gap-1.5 rounded-xl bg-white/10 px-3 py-2 text-xs font-semibold text-white hover:bg-white/15 cursor-pointer"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>Definir Teto</span>
        </button>
      </div>

      {showAdd && (
        <form onSubmit={handleSave} className="mt-4 grid grid-cols-1 gap-2.5 rounded-2xl border border-white/10 bg-black/40 p-4 sm:grid-cols-3 items-end">
          <div>
            <label className="mb-1 block text-xs text-zinc-400">Categoria</label>
            <select
              value={cat}
              onChange={(e) => setCat(e.target.value)}
              className="w-full rounded-xl border border-white/12 bg-zinc-900 px-3 py-2 text-xs text-white"
            >
              {catOptions.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs text-zinc-400">Teto Mensal (R$)</label>
            <input
              type="number"
              min="1"
              step="50"
              required
              value={limit}
              onChange={(e) => setLimit(e.target.value)}
              className="aureo-mono w-full rounded-xl border border-white/12 bg-zinc-900 px-3 py-2 text-xs text-white"
            />
          </div>
          <button
            type="submit"
            disabled={saving}
            className="rounded-xl bg-[#E8FF1F] py-2 text-xs font-semibold text-black disabled:opacity-50 cursor-pointer"
          >
            {saving ? "Salvando..." : "Salvar Orçamento"}
          </button>
        </form>
      )}

      <div className="mt-5 grid grid-cols-1 gap-3.5 md:grid-cols-2">
        {budgets.items.length === 0 ? (
          <div className="col-span-full py-6 text-center text-xs text-zinc-500">
            Nenhum teto definido para este contexto. Clique em "Definir Teto" acima.
          </div>
        ) : (
          budgets.items.map((b) => {
            const barColor =
              b.status === "estourado" ? "#FB7185" : b.status === "acelerado" ? "#FBBF24" : "#E8FF1F";
            return (
              <div key={b.id} className="rounded-2xl border border-white/10 bg-black/35 p-4 space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-white truncate">{b.category}</span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          b.status === "estourado"
                            ? "bg-rose-500/20 text-rose-200"
                            : b.status === "acelerado"
                              ? "bg-amber-400/20 text-amber-200"
                              : "bg-emerald-400/15 text-emerald-300"
                        }`}
                      >
                        {b.status === "estourado" ? "Estourado" : b.status === "acelerado" ? "Ritmo Alto" : "No Ritmo"}
                      </span>
                    </div>
                    <div className="mt-0.5 text-[11px] text-zinc-400 aureo-mono">
                      Gasto {formatBRL(b.spent)} de {formatBRL(b.monthly_limit)} ({formatPct(b.used_pct, 0)})
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleDelete(b.id)}
                    aria-label={`Remover orçamento ${b.category}`}
                    className="rounded-lg p-1 text-zinc-500 hover:text-rose-300 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>

                <div className="relative h-2.5 w-full overflow-hidden rounded-full bg-white/10">
                  <div
                    className="h-full rounded-full transition-all duration-500"
                    style={{ width: `${Math.min(100, b.used_pct)}%`, backgroundColor: barColor }}
                  />
                  <div
                    className="absolute top-0 bottom-0 w-0.5 bg-white/90"
                    style={{ left: `${Math.min(99, budgets.month_elapsed_pct)}%` }}
                    title={`Calendário: ${budgets.month_elapsed_pct}%`}
                  />
                </div>

                <div className="flex items-center justify-between text-[11px] text-zinc-400 aureo-mono">
                  <span>
                    {b.remaining >= 0 ? `Resta ${formatBRL(b.remaining)}` : `Excedeu ${formatBRL(Math.abs(b.remaining))}`}
                  </span>
                  <span>Projeção mês: {formatBRL(b.projected_month_end)}</span>
                </div>
              </div>
            );
          })
        )}
      </div>

      {budgets.unbudgeted_categories.length > 0 && (
        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-white/10 pt-3.5">
          <span className="text-[11px] text-zinc-400">Gastos sem teto este mês:</span>
          {budgets.unbudgeted_categories.slice(0, 4).map((uc) => (
            <button
              key={uc.category}
              type="button"
              onClick={() => void handleQuickCreate(uc.category, uc.spent)}
              className="rounded-xl border border-white/12 bg-white/[0.04] px-2.5 py-1 text-[11px] text-zinc-200 hover:bg-white/[0.1] cursor-pointer"
            >
              + {uc.category} ({formatBRL(uc.spent, 0)})
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
