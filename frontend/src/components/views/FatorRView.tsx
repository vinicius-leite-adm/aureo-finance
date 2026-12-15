import React, { useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, Edit3, Info, Save, SlidersHorizontal, Sparkles } from "lucide-react";
import { upsertMeRecord } from "../../lib/api";
import { simulateFatorRLocal } from "../../lib/fatorR";
import { formatBRL, formatPct } from "../../lib/format";
import type { FatorRAnalysis, MeMonthlyRecord } from "../../types/finance";

interface FatorRViewProps {
  analysis: FatorRAnalysis;
  onRefresh: () => void;
  onOpenBudgets?: () => void;
}

export function FatorRView({ analysis, onRefresh, onOpenBudgets }: FatorRViewProps) {
  const [simProLabore, setSimProLabore] = useState<number>(analysis.current_month_pro_labore);
  const [simRevenue, setSimRevenue] = useState<number>(analysis.current_month_revenue);
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState("");
  const [editingRec, setEditingRec] = useState<MeMonthlyRecord | null>(null);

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

  const handleSaveRowEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingRec) return;
    await upsertMeRecord(editingRec.competence_month, {
      gross_revenue: Number(editingRec.gross_revenue) || 0,
      pro_labore: Number(editingRec.pro_labore) || 0,
      payroll_employees: Number(editingRec.payroll_employees) || 0,
      payroll_charges: Number(editingRec.payroll_charges) || 0,
      das_paid: Number(editingRec.das_paid) || 0,
      notes: editingRec.notes || "Edição manual histórico 12M",
    });
    setEditingRec(null);
    onRefresh();
  };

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
  const serverActual = analysis.comparison.current_actual;
  const savingsVsActual = analysis.comparison.monthly_savings_vs_actual ?? simulated.comparison.monthly_savings;

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="aureo-card relative overflow-hidden p-5 sm:p-6 lg:col-span-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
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
            <svg viewBox="-150 -150 300 175" className="w-full max-w-[300px] h-auto" aria-label="Medidor Fator R">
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

        <div className="aureo-card p-5 sm:p-6 lg:col-span-7 flex flex-col justify-between gap-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-zinc-400">
                <SlidersHorizontal className="h-3.5 w-3.5 text-[#E8FF1F]" />
                <span>Simulador de Pró-Labore & Impacto na ME</span>
              </div>
              <h3 className="mt-1 text-xl font-semibold text-white">
                {analysis.current_annex === "V" && savingsVsActual > 0 ? (
                  <>
                    Economia potencial de{" "}
                    <span className="text-[#E8FF1F] aureo-mono">{formatBRL(savingsVsActual * 12)}/ano</span>
                  </>
                ) : (
                  <>
                    Anexo III ativo · Economizando{" "}
                    <span className="text-[#E8FF1F] aureo-mono">{formatBRL(simulated.comparison.annual_savings)}/ano</span> vs Anexo V
                  </>
                )}
              </h3>
            </div>
            <button
              type="button"
              onClick={() => setSimProLabore(simulated.min_pro_labore_this_month)}
              className="flex items-center gap-1.5 rounded-xl border border-[#E8FF1F]/40 bg-[#E8FF1F]/10 px-3 py-1.5 text-xs font-semibold text-[#E8FF1F] hover:bg-[#E8FF1F]/20 cursor-pointer"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>Simular Mínimo Anexo III ({formatBRL(simulated.min_pro_labore_this_month)})</span>
            </button>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 rounded-2xl border border-white/10 bg-black/40 p-4">
            <div>
              <div className="flex justify-between text-xs">
                <span className="text-zinc-400">Pró-labore ({latestMonth})</span>
                <span className="aureo-mono font-semibold text-white">{formatBRL(simProLabore)}</span>
              </div>
              <input
                type="range"
                min={1518}
                max={18000}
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
                max={55000}
                step={250}
                value={simRevenue}
                onChange={(e) => setSimRevenue(Number(e.target.value))}
                className="mt-2 w-full accent-[#E8FF1F] cursor-pointer"
              />
            </div>
          </div>

          {/* 3 colunas comparativas quando cenário atual disponível: Atual vs Anexo III vs Anexo V */}
          <div className={`grid grid-cols-1 gap-3 ${serverActual ? "md:grid-cols-3" : "sm:grid-cols-2"}`}>
            {serverActual && (
              <div className="rounded-2xl border border-indigo-400/25 bg-indigo-500/[0.06] p-3.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-indigo-200">Cenário Atual Real</span>
                  <span className="aureo-mono text-zinc-300">{formatPct(serverActual.effective_rate_pct, 2)}</span>
                </div>
                <div className="mt-2.5 space-y-1 text-[11px] text-zinc-300">
                  <div className="flex justify-between">
                    <span>Pró-labore</span>
                    <span className="aureo-mono">{formatBRL(serverActual.pro_labore)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>DAS / INSS / IR</span>
                    <span className="aureo-mono">{formatBRL(serverActual.das + serverActual.inss + serverActual.irrf)}</span>
                  </div>
                  <div className="flex justify-between border-t border-white/10 pt-1.5 font-semibold text-white">
                    <span>Total/mês</span>
                    <span className="aureo-mono">{formatBRL(serverActual.total_tax)}</span>
                  </div>
                </div>
              </div>
            )}

            <div className="rounded-2xl border border-[#E8FF1F]/30 bg-[#E8FF1F]/[0.06] p-3.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-[#E8FF1F]">Anexo III (Fator R ≥ 28%)</span>
                <span className="aureo-mono text-zinc-300">{formatPct(a3.effective_rate_pct, 2)}</span>
              </div>
              <div className="mt-2.5 space-y-1 text-[11px] text-zinc-300">
                <div className="flex justify-between">
                  <span>Pró-labore</span>
                  <span className="aureo-mono">{formatBRL(a3.pro_labore)}</span>
                </div>
                <div className="flex justify-between">
                  <span>DAS + INSS + IR</span>
                  <span className="aureo-mono">{formatBRL(a3.das)} + {formatBRL(a3.inss + a3.irrf)}</span>
                </div>
                <div className="flex justify-between border-t border-white/10 pt-1.5 font-semibold text-white">
                  <span>Total/mês</span>
                  <span className="aureo-mono text-[#E8FF1F]">{formatBRL(a3.total_tax)}</span>
                </div>
              </div>
            </div>

            <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-3.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-zinc-300">Anexo V (Mínimo)</span>
                <span className="aureo-mono text-zinc-400">{formatPct(a5.effective_rate_pct, 2)}</span>
              </div>
              <div className="mt-2.5 space-y-1 text-[11px] text-zinc-400">
                <div className="flex justify-between">
                  <span>Pró-labore</span>
                  <span className="aureo-mono">{formatBRL(a5.pro_labore)}</span>
                </div>
                <div className="flex justify-between">
                  <span>DAS + INSS + IR</span>
                  <span className="aureo-mono">{formatBRL(a5.das)} + {formatBRL(a5.inss + a5.irrf)}</span>
                </div>
                <div className="flex justify-between border-t border-white/10 pt-1.5 font-semibold text-zinc-200">
                  <span>Total/mês</span>
                  <span className="aureo-mono">{formatBRL(a5.total_tax)}</span>
                </div>
              </div>
            </div>
          </div>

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
              onClick={() => void handleApplyCurrentMonth(simProLabore, simRevenue)}
              className="flex items-center gap-2 rounded-xl bg-white px-4 py-2 text-xs font-semibold text-black hover:bg-zinc-200 disabled:opacity-50 cursor-pointer"
            >
              <Save className="h-3.5 w-3.5" />
              <span>{saving ? "Salvando..." : `Salvar ${latestMonth} no Banco`}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Disclaimer Gerencial */}
      <div className="flex items-start gap-2.5 rounded-2xl border border-white/10 bg-white/[0.025] px-4 py-3 text-xs text-zinc-400">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-indigo-300" />
        <span>
          {analysis.disclaimer ||
            "Simulação gerencial baseada na Lei Complementar 123/2006 (Fator R = FS12 / RBT12). Valide a apuração mensal do DAS e guias trabalhistas com seu contador antes do fechamento fiscal."}
        </span>
      </div>

      {/* Separação clara Fiscal vs Orçamento PJ */}
      {onOpenBudgets && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-indigo-400/20 bg-indigo-500/[0.05] px-4 py-3 text-xs">
          <span className="text-zinc-300">
            Os tetos de categorias empresariais (Software, Contabilidade, Marketing) ficam na aba exclusiva de Orçamento PJ.
          </span>
          <button
            type="button"
            onClick={onOpenBudgets}
            className="rounded-xl border border-indigo-400/35 bg-indigo-500/15 px-3 py-1.5 font-semibold text-indigo-200 hover:bg-indigo-500/25 cursor-pointer"
          >
            Abrir Orçamento PJ →
          </button>
        </div>
      )}

      {/* Tabela dos Últimos 12 Meses Editável */}
      <div className="aureo-card p-5 sm:p-6 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-base font-semibold text-white">Histórico Fiscal 12 Meses (RBT12 × FS12)</h3>
            <p className="text-xs text-zinc-400">Clique no lápis de qualquer competência para corrigir faturamento, pró-labore ou DAS</p>
          </div>
        </div>

        {editingRec && (
          <form onSubmit={handleSaveRowEdit} className="grid grid-cols-2 gap-2.5 rounded-2xl border border-[#E8FF1F]/35 bg-[#E8FF1F]/[0.05] p-3.5 sm:grid-cols-6 items-end text-xs">
            <div>
              <div className="text-[11px] text-zinc-400 mb-1">Competência</div>
              <div className="aureo-mono font-semibold text-white py-1.5">{editingRec.competence_month}</div>
            </div>
            <div>
              <label className="block text-[11px] text-zinc-400 mb-1">Fat. Bruto</label>
              <input
                type="number"
                step="0.01"
                value={editingRec.gross_revenue}
                onChange={(e) => setEditingRec({ ...editingRec, gross_revenue: Number(e.target.value) })}
                className="aureo-mono w-full rounded-lg border border-white/15 bg-black/60 px-2 py-1.5 text-white"
              />
            </div>
            <div>
              <label className="block text-[11px] text-zinc-400 mb-1">Pró-Labore</label>
              <input
                type="number"
                step="0.01"
                value={editingRec.pro_labore}
                onChange={(e) => setEditingRec({ ...editingRec, pro_labore: Number(e.target.value) })}
                className="aureo-mono w-full rounded-lg border border-white/15 bg-black/60 px-2 py-1.5 text-white"
              />
            </div>
            <div>
              <label className="block text-[11px] text-zinc-400 mb-1">Encargos</label>
              <input
                type="number"
                step="0.01"
                value={editingRec.payroll_charges}
                onChange={(e) => setEditingRec({ ...editingRec, payroll_charges: Number(e.target.value) })}
                className="aureo-mono w-full rounded-lg border border-white/15 bg-black/60 px-2 py-1.5 text-white"
              />
            </div>
            <div>
              <label className="block text-[11px] text-zinc-400 mb-1">DAS Pago</label>
              <input
                type="number"
                step="0.01"
                value={editingRec.das_paid}
                onChange={(e) => setEditingRec({ ...editingRec, das_paid: Number(e.target.value) })}
                className="aureo-mono w-full rounded-lg border border-white/15 bg-black/60 px-2 py-1.5 text-white"
              />
            </div>
            <div className="flex gap-1.5">
              <button type="submit" className="flex-1 rounded-lg bg-[#E8FF1F] py-1.5 font-semibold text-black cursor-pointer">
                Salvar
              </button>
              <button type="button" onClick={() => setEditingRec(null)} className="rounded-lg border border-white/15 px-2.5 py-1.5 text-zinc-300 cursor-pointer">
                ✕
              </button>
            </div>
          </form>
        )}

        <div className="overflow-x-auto no-scrollbar">
          <table className="w-full min-w-[600px] text-left text-xs">
            <thead>
              <tr className="border-b border-white/10 text-zinc-400 uppercase tracking-wider text-[10px]">
                <th className="py-2.5 pr-4">Competência</th>
                <th className="py-2.5 pr-4 text-right">Faturamento Bruto</th>
                <th className="py-2.5 pr-4 text-right">Pró-Labore</th>
                <th className="py-2.5 pr-4 text-right">Encargos / Folha</th>
                <th className="py-2.5 pr-4 text-right">Fator R Mês</th>
                <th className="py-2.5 pr-3 text-right">DAS Pago</th>
                <th className="py-2.5 text-right">Editar</th>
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
                    <td className="py-2.5 pr-3 text-right aureo-mono text-zinc-400">{formatBRL(r.das_paid)}</td>
                    <td className="py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => setEditingRec(r)}
                        aria-label={`Editar ${r.competence_month}`}
                        className="rounded-lg p-1 text-zinc-400 hover:bg-white/10 hover:text-white cursor-pointer"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                      </button>
                    </td>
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
