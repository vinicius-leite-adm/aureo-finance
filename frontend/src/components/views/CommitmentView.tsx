import React from "react";
import { Plus, ShieldCheck } from "lucide-react";
import { formatBRL, formatPct } from "../../lib/format";
import type { BudgetsAnalysis, CommitmentAnalysis } from "../../types/finance";
import { BudgetSection } from "./BudgetSection";

interface CommitmentViewProps {
  commitment: CommitmentAnalysis;
  budgets: BudgetsAnalysis;
  onAddFixedExpense: () => void;
  onRefresh: () => void;
}

export function CommitmentView({ commitment, budgets, onAddFixedExpense, onRefresh }: CommitmentViewProps) {
  const { rule_50_30_20: rule } = commitment;
  const pct = Math.min(100, commitment.commitment_pct);

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="aureo-card p-5 sm:p-6 lg:col-span-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                Comprometimento Mensal PF
              </span>
              <span
                className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                  commitment.health_band === "saudavel"
                    ? "bg-[#E8FF1F]/15 text-[#E8FF1F]"
                    : commitment.health_band === "atencao"
                      ? "bg-amber-400/20 text-amber-200"
                      : "bg-rose-500/20 text-rose-200"
                }`}
              >
                {commitment.health_label}
              </span>
            </div>

            <div className="mt-5 flex items-baseline gap-2">
              <span className="aureo-mono text-4xl sm:text-5xl font-extralight tracking-tight text-white">
                {formatPct(commitment.commitment_pct, 1)}
              </span>
              <span className="text-xs text-zinc-400">da renda comprometida</span>
            </div>

            <div className="mt-6">
              <div className="flex h-3 w-full overflow-hidden rounded-full bg-white/10 p-0.5">
                <div
                  className="h-full rounded-full transition-all duration-700"
                  style={{
                    width: `${pct}%`,
                    backgroundColor:
                      commitment.health_band === "saudavel"
                        ? "#E8FF1F"
                        : commitment.health_band === "atencao"
                          ? "#FBBF24"
                          : "#FB7185",
                  }}
                />
              </div>
              <div className="mt-2 flex justify-between text-[11px] text-zinc-400 aureo-mono">
                <span>0%</span>
                <span>Ideal ≤ 50%</span>
                <span>Alerta 70%</span>
                <span>100%</span>
              </div>
            </div>
          </div>

          <div className="mt-6 grid grid-cols-3 gap-2 sm:gap-3 border-t border-white/10 pt-4 text-xs">
            <div>
              <div className="text-zinc-400">Renda PF</div>
              <div className="aureo-mono mt-1 text-sm font-semibold text-white">
                {formatBRL(commitment.monthly_income)}
              </div>
            </div>
            <div>
              <div className="text-zinc-400">Fixas + Parc.</div>
              <div className="aureo-mono mt-1 text-sm font-semibold text-rose-200">
                {formatBRL(commitment.fixed_scope_total)}
              </div>
            </div>
            <div>
              <div className="text-zinc-400">Margem Livre</div>
              <div className="aureo-mono mt-1 text-sm font-semibold text-[#E8FF1F]">
                {formatBRL(commitment.free_margin_brl)}
              </div>
            </div>
          </div>
        </div>

        {/* Regra 50 / 30 / 20 Real vs Ideal */}
        <div className="aureo-card p-5 sm:p-6 lg:col-span-7 flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <div>
              <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                Alocação Orçamentária (PF)
              </span>
              <h3 className="mt-1 text-lg font-semibold text-white">Regra 50 / 30 / 20 · Real vs Ideal</h3>
            </div>
            <ShieldCheck className="h-5 w-5 text-[#E8FF1F]" />
          </div>

          <div className="mt-5 space-y-5">
            {[
              {
                label: "Essenciais, Fixas & Parcelas",
                actual: rule.essenciais_pct,
                target: rule.targets.essenciais,
                color: "#FFFFFF",
                hint: "Moradia, saúde, utilidades e parcelas ativas",
              },
              {
                label: "Estilo de Vida & Variáveis",
                actual: rule.estilo_vida_pct,
                target: rule.targets.estilo_vida,
                color: "#A9B2FF",
                hint: "Restaurantes, lazer e compras à vista",
              },
              {
                label: "Poupança, Reserva & Metas",
                actual: rule.investimentos_pct,
                target: rule.targets.investimentos,
                color: "#E8FF1F",
                hint: "Margem livre para investir e bater metas",
              },
            ].map((row) => (
              <div key={row.label}>
                <div className="flex items-baseline justify-between text-xs gap-2">
                  <div className="min-w-0">
                    <span className="font-semibold text-white">{row.label}</span>
                    <span className="ml-2 text-zinc-500 hidden sm:inline">{row.hint}</span>
                  </div>
                  <div className="aureo-mono shrink-0">
                    <span className="font-semibold text-white">{formatPct(row.actual, 1)}</span>
                    <span className="text-zinc-500"> / {row.target}%</span>
                  </div>
                </div>
                <div className="relative mt-2 h-2.5 w-full rounded-full bg-white/10 overflow-hidden">
                  <div
                    className="h-full rounded-full transition-all duration-700"
                    style={{ width: `${Math.min(100, row.actual)}%`, backgroundColor: row.color }}
                  />
                  <div
                    className="absolute top-0 bottom-0 w-0.5 bg-white/70"
                    style={{ left: `${row.target}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Orçamentos por Categoria com Burn Rate */}
      <BudgetSection budgets={budgets} scope="PF" onRefresh={onRefresh} />

      {/* Lista de Despesas Fixas e Parceladas PF */}
      <div className="aureo-card p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <h3 className="text-base font-semibold text-white">Compromissos Fixos & Parcelas Ativas (PF)</h3>
            <p className="text-xs text-zinc-400">Ordenados por impacto na sua renda pessoal</p>
          </div>
          <button
            type="button"
            onClick={onAddFixedExpense}
            className="flex items-center gap-1.5 rounded-xl bg-[#E8FF1F] px-3.5 py-2 text-xs font-semibold text-black cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Adicionar Conta Fixa</span>
          </button>
        </div>

        <div className="divide-y divide-white/[0.07]">
          {commitment.fixed_items.length === 0 ? (
            <div className="py-6 text-center text-xs text-zinc-500">Nenhuma conta fixa ou parcelamento ativo na PF.</div>
          ) : (
            commitment.fixed_items.map((item) => (
              <div key={item.id} className="flex items-center justify-between gap-4 py-3.5">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium text-white truncate">{item.description}</span>
                    {item.is_installment && (
                      <span className="rounded-md bg-indigo-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-200">
                        Parcela
                      </span>
                    )}
                  </div>
                  <div className="mt-1 flex items-center gap-2 text-xs text-zinc-400">
                    <span>{item.category}</span>
                    <span>·</span>
                    <span>Dia {item.recurrence_day}</span>
                  </div>
                </div>

                <div className="w-32 hidden sm:block">
                  <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-[#E8FF1F]"
                      style={{ width: `${Math.min(100, item.share_of_income_pct * 2.5)}%` }}
                    />
                  </div>
                  <div className="mt-1 text-right text-[10px] aureo-mono text-zinc-400">
                    {formatPct(item.share_of_income_pct, 1)} da renda
                  </div>
                </div>

                <div className="aureo-mono text-sm font-semibold text-white text-right shrink-0">
                  {formatBRL(item.amount)}
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
