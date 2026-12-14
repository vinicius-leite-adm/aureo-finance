import React, { useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, Save, SlidersHorizontal, Sparkles } from "lucide-react";
import { upsertMeRecord } from "../../lib/api";
import { simulateFatorRLocal } from "../../lib/fatorR";
import { formatBRL, formatPct } from "../../lib/format";
import type { FatorRAnalysis, MeMonthlyRecord } from "../../types/finance";

interface FatorRViewProps {
  analysis: FatorRAnalysis;
  onRefresh: () => void;
}

export function FatorRView({ analysis, onRefresh }: FatorRViewProps) {
  const [simProLabore, setSimProLabore] = useState<number>(analysis.current_month_pro_labore);
  const [simRevenue, setSimRevenue] = useState<number>(analysis.current_month_revenue);
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState("");

  const simulated = useMemo(
    () => simulateFatorRLocal(analysis.records, simProLabore, simRevenue),
    [analysis.records, simProLabore, simRevenue],
  );

  const latestMonth = analysis.records[analysis.records.length - 1]?.competence_month || new Date().toISOString().slice(0, 7);

  const handleApplyCurrentMonth = async (targetPro: number, targetRev: number) => {
    setSaving(true);
    setSavedMsg("");
    try {
      const eff = simulated.effective_rate_pct / 100;
      await upsertMeRecord(latestMonth, {
        gross_revenue: targetRev,
        pro_labore: targetPro,
        payroll_employees: 0,
        payroll_charges: +(targetPro * 0.11).toFixed(2),
        das_paid: +(targetRev * eff).toFixed(2),
        notes: "Atualizado pelo Simulador Fator R",
      });
      setSimProLabore(targetPro);
      setSimRevenue(targetRev);
      setSavedMsg(`Competência ${latestMonth} atualizada com sucesso.`);
      onRefresh();
    } finally {
      setSaving(false);
    }
  };

  // Semicírculo de 56 tracinhos com marca em 28% (escala visual 0%..50%)
  const ticks = useMemo(() => {
    const n = 56;
    const pct = Math.min(50, Math.max(0, simulated.fator_r_pct));
    const fillRatio = pct / 50;
    const thresholdRatio = 28 / 50;
    return Array.from({ length: n + 1 }, (_, i) => {
      const f = i / n;
      const angle = 180 + f * 180;
      const rad = (angle * Math.PI) / 180;
      const isThreshold = Math.abs(f - thresholdRatio) < 0.012;
      const rOuter = 136;
      const rInner = isThreshold ? 104 : i % 7 === 0 ? 114 : 120;
      const on = f <= fillRatio;
      const color = isThreshold
        ? "#FFFFFF"
        : on
          ? simulated.current_annex === "III"
            ? "#E8FF1F"
            : "#FBBF24"
          : "rgba(255,255,255,0.22)";
      return {
        x1: rOuter * Math.cos(rad),
        y1: rOuter * Math.sin(rad),
        x2: rInner * Math.cos(rad),
        y2: rInner * Math.sin(rad),
        color,
        width: isThreshold ? 4 : 3,
      };
    });
  }, [simulated.fator_r_pct, simulated.current_annex]);

  const { anexo_iii: a3, anexo_v_min_prolabore: a5 } = simulated.comparison;

  return (
    <div className="space-y-5">
      {/* Linha Superior Bento: Mostrador Fator R + Diagnóstico & Economia */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Mostrador Fator R */}
        <div className="aureo-card relative overflow-hidden p-6 lg:col-span-5">
          <div className="flex items-center justify-between">
            <div>
              <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                Termômetro Fator R (12 Meses)
              </span>
              <h2 className="mt-1 text-lg font-semibold text-white">Enquadramento Simples Nacional</h2>
            </div>
            <span
              className={`rounded-full px-3 py-1 text-xs font-semibold ${
                simulated.current_annex === "III"
                  ? "bg-[#E8FF1F] text-black"
                  : "bg-amber-400/20 text-amber-200 border border-amber-400/40"
              }`}
            >
              Anexo {simulated.current_annex} · {formatPct(simulated.effective_rate_pct, 2)}
            </span>
          </div>

          <div className="mt-4 flex justify-center">
            <svg width="300" height="175" viewBox="-150 -150 300 175" aria-label="Medidor Fator R">
              {ticks.map((t, idx) => (
                <line
                  key={idx}
                  x1={t.x1.toFixed(1)}
                  y1={t.y1.toFixed(1)}
                  x2={t.x2.toFixed(1)}
                  y2={t.y2.toFixed(1)}
                  stroke={t.color}
                  strokeWidth={t.width}
                  strokeLinecap="round"
                />
              ))}
              <text y="-28" textAnchor="middle" fill="#fff" fontSize="44" fontWeight="200" letterSpacing="-2">
                {simulated.fator_r_pct.toFixed(1).replace(".", ",")}
                <tspan fontSize="18" dy="-16" fill="rgba(255,255,255,0.6)">
                  %
                </tspan>
              </text>
              <text y="-4" textAnchor="middle" fill="rgba(255,255,255,0.5)" fontSize="11" fontWeight="500">
                Trava legal: 28,0% (FS12 ÷ RBT12)
              </text>
            </svg>
          </div>

          <div className="mt-2 grid grid-cols-2 gap-3 border-t border-white/10 pt-4 text-xs">
            <div>
              <div className="text-zinc-400">Folha Salarial 12M (FS12)</div>
              <div className="aureo-mono mt-0.5 text-base font-medium text-white">{formatBRL(simulated.fs12)}</div>
            </div>
            <div className="text-right">
              <div className="text-zinc-400">Receita Bruta 12M (RBT12)</div>
              <div className="aureo-mono mt-0.5 text-base font-medium text-white">{formatBRL(simulated.rbt12)}</div>
            </div>
          </div>
        </div>

        {/* Diagnóstico, Comparativo Anexo III vs V & Sliders */}
        <div className="aureo-card p-6 lg:col-span-7 flex flex-col justify-between gap-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-zinc-400">
                <SlidersHorizontal className="h-3.5 w-3.5 text-[#E8FF1F]" />
                <span>Simulador de Pró-Labore & Impacto na ME</span>
              </div>
              <h3 className="mt-1 text-xl font-semibold text-white">
                {simulated.comparison.worth_switching ? (
                  <>
                    Economia estimada de{" "}
                    <span className="text-[#E8FF1F] aureo-mono">
                      {formatBRL(simulated.comparison.annual_savings)}/ano
                    </span>
                  </>
                ) : (
                  "Comparativo de Carga Tributária (DAS + INSS + IRRF)"
                )}
              </h3>
            </div>
            <button
              type="button"
              onClick={() => {
                setSimProLabore(simulated.min_pro_labore_this_month);
              }}
              className="flex items-center gap-1.5 rounded-xl border border-[#E8FF1F]/40 bg-[#E8FF1F]/10 px-3 py-1.5 text-xs font-semibold text-[#E8FF1F] hover:bg-[#E8FF1F]/20 cursor-pointer"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>Simular Pró-Labore Ótimo ({formatBRL(simulated.min_pro_labore_this_month)})</span>
            </button>
          </div>

          {/* Sliders em Tempo Real */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 rounded-2xl border border-white/10 bg-black/40 p-4">
            <div>
              <div className="flex justify-between text-xs">
                <span className="text-zinc-400">Pró-labore ({latestMonth})</span>
                <span className="aureo-mono font-semibold text-white">{formatBRL(simProLabore)}</span>
              </div>
              <input
                type="range"
                min={1518}
                max={15000}
                step={100}
                value={simProLabore}
                onChange={(e) => setSimProLabore(Number(e.target.value))}
                className="mt-2 w-full accent-[#E8FF1F] cursor-pointer"
              />
            </div>
            <div>
              <div className="flex justify-between text-xs">
                <span className="text-zinc-400">Faturamento Bruto ({latestMonth})</span>
                <span className="aureo-mono font-semibold text-white">{formatBRL(simRevenue)}</span>
              </div>
              <input
                type="range"
                min={5000}
                max={45000}
                step={250}
                value={simRevenue}
                onChange={(e) => setSimRevenue(Number(e.target.value))}
                className="mt-2 w-full accent-[#E8FF1F] cursor-pointer"
              />
            </div>
          </div>

          {/* Comparativo Side-by-Side Anexo III vs Anexo V */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="rounded-2xl border border-[#E8FF1F]/30 bg-[#E8FF1F]/[0.06] p-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#E8FF1F]">Cenário Anexo III (Fator R ≥ 28%)</span>
                <span className="aureo-mono text-xs text-zinc-300">{formatPct(a3.effective_rate_pct, 2)}</span>
              </div>
              <div className="mt-3 space-y-1 text-xs text-zinc-300">
                <div className="flex justify-between">
                  <span>Pró-labore sugerido</span>
                  <span className="aureo-mono">{formatBRL(a3.pro_labore)}</span>
                </div>
                <div className="flex justify-between">
                  <span>DAS + INSS (11%) + IRRF</span>
                  <span className="aureo-mono">
                    {formatBRL(a3.das)} + {formatBRL(a3.inss)} + {formatBRL(a3.irrf)}
                  </span>
                </div>
                <div className="flex justify-between border-t border-white/10 pt-2 font-semibold text-white">
                  <span>Carga Tributária Total</span>
                  <span className="aureo-mono text-[#E8FF1F]">{formatBRL(a3.total_tax)}/mês</span>
                </div>
              </div>
            </div>

            <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-zinc-300">Cenário Anexo V (1 salário mín.)</span>
                <span className="aureo-mono text-xs text-zinc-400">{formatPct(a5.effective_rate_pct, 2)}</span>
              </div>
              <div className="mt-3 space-y-1 text-xs text-zinc-400">
                <div className="flex justify-between">
                  <span>Pró-labore mínimo</span>
                  <span className="aureo-mono">{formatBRL(a5.pro_labore)}</span>
                </div>
                <div className="flex justify-between">
                  <span>DAS + INSS (11%) + IRRF</span>
                  <span className="aureo-mono">
                    {formatBRL(a5.das)} + {formatBRL(a5.inss)} + {formatBRL(a5.irrf)}
                  </span>
                </div>
                <div className="flex justify-between border-t border-white/10 pt-2 font-semibold text-zinc-200">
                  <span>Carga Tributária Total</span>
                  <span className="aureo-mono">{formatBRL(a5.total_tax)}/mês</span>
                </div>
              </div>
            </div>
          </div>

          {/* Recomendações e Persistência */}
          <div className="space-y-1.5 text-xs text-zinc-300">
            {simulated.guidance.map((g, i) => (
              <div key={i} className="flex items-start gap-2">
                {simulated.current_annex === "III" ? (
                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#E8FF1F]" />
                ) : (
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-300" />
                )}
                <span>{g}</span>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <span className="text-xs text-emerald-300">{savedMsg}</span>
            <button
              type="button"
              disabled={saving}
              onClick={() => handleApplyCurrentMonth(simProLabore, simRevenue)}
              className="flex items-center gap-2 rounded-xl bg-white px-4 py-2 text-xs font-semibold text-black hover:bg-zinc-200 disabled:opacity-50 cursor-pointer"
            >
              <Save className="h-3.5 w-3.5" />
              <span>{saving ? "Salvando..." : `Salvar ${latestMonth} no Banco`}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Tabela dos Últimos 12 Meses */}
      <div className="aureo-card p-6">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h3 className="text-base font-semibold text-white">Histórico Fiscal 12 Meses (RBT12 × FS12)</h3>
            <p className="text-xs text-zinc-400">Base móvel usada pela Receita Federal para apuração mensal do Fator R</p>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-white/10 text-zinc-400 uppercase tracking-wider text-[10px]">
                <th className="py-2.5 pr-4">Competência</th>
                <th className="py-2.5 pr-4 text-right">Faturamento Bruto</th>
                <th className="py-2.5 pr-4 text-right">Pró-Labore</th>
                <th className="py-2.5 pr-4 text-right">Encargos / Folha</th>
                <th className="py-2.5 pr-4 text-right">Fator R Mês</th>
                <th className="py-2.5 text-right">DAS Pago</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {[...analysis.records].reverse().map((r) => {
                const ratio = ((r.pro_labore + r.payroll_employees + r.payroll_charges) / Math.max(1, r.gross_revenue)) * 100;
                return (
                  <tr key={r.competence_month} className="hover:bg-white/[0.03]">
                    <td className="py-2.5 pr-4 aureo-mono font-medium text-white">{r.competence_month}</td>
                    <td className="py-2.5 pr-4 text-right aureo-mono text-zinc-200">{formatBRL(r.gross_revenue)}</td>
                    <td className="py-2.5 pr-4 text-right aureo-mono text-zinc-200">{formatBRL(r.pro_labore)}</td>
                    <td className="py-2.5 pr-4 text-right aureo-mono text-zinc-400">
                      {formatBRL(r.payroll_employees + r.payroll_charges)}
                    </td>
                    <td
                      className={`py-2.5 pr-4 text-right aureo-mono font-semibold ${
                        ratio >= 28 ? "text-[#E8FF1F]" : "text-amber-300"
                      }`}
                    >
                      {formatPct(ratio, 1)}
                    </td>
                    <td className="py-2.5 text-right aureo-mono text-zinc-400">{formatBRL(r.das_paid)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
