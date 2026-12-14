import React, { useEffect, useMemo, useState } from "react";
import { Plus, TrendingUp } from "lucide-react";
import { createGoal, fetchProjection, updateGoal } from "../../lib/api";
import { formatBRL, formatBRLCompact } from "../../lib/format";
import type { GoalItem, ProjectionAnalysis } from "../../types/finance";

interface GoalsViewProps {
  goals: GoalItem[];
  initialProjection: ProjectionAnalysis;
  onRefresh: () => void;
}

export function GoalsView({ goals, initialProjection, onRefresh }: GoalsViewProps) {
  const [reductionPct, setReductionPct] = useState(0);
  const [extraContrib, setExtraContrib] = useState(0);
  const [yieldRate, setYieldRate] = useState(10.5);
  const [projection, setProjection] = useState<ProjectionAnalysis>(initialProjection);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  // Form nova meta
  const [showNew, setShowNew] = useState(false);
  const [name, setName] = useState("");
  const [targetAmount, setTargetAmount] = useState("");
  const [currentAmount, setCurrentAmount] = useState("0");
  const [monthlyContribution, setMonthlyContribution] = useState("1000");

  useEffect(() => {
    setProjection(initialProjection);
  }, [initialProjection]);

  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => {
      fetchProjection({
        months: 12,
        expense_reduction_pct: reductionPct,
        extra_contribution: extraContrib,
        annual_yield_rate: yieldRate,
      })
        .then((res) => {
          if (active) setProjection(res);
        })
        .catch(() => {
          // Mantém projeção local quando offline
        });
    }, 180);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [reductionPct, extraContrib, yieldRate]);

  const handleCreateGoal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !(Number(targetAmount) > 0)) return;
    await createGoal({
      name: name.trim(),
      category: "reserva",
      target_amount: Number(targetAmount),
      current_amount: Number(currentAmount) || 0,
      monthly_contribution: Number(monthlyContribution) || 0,
      annual_yield_rate: yieldRate,
      priority: goals.length + 1,
    });
    setName("");
    setTargetAmount("");
    setShowNew(false);
    onRefresh();
  };

  const handleQuickDeposit = async (goal: GoalItem, delta: number) => {
    await updateGoal(goal.id, { current_amount: +(goal.current_amount + delta).toFixed(2) });
    onRefresh();
  };

  // Gráfico SVG desenhado à mão (Curva de Projeção 12M)
  const chart = useMemo(() => {
    const W = 760;
    const H = 260;
    const padL = 68;
    const padR = 24;
    const padT = 22;
    const padB = 34;
    const pts = projection.series;
    if (!pts.length) return null;

    const vals = pts.flatMap((p) => [p.projected_goals_balance, p.projected_expense, p.projected_income]);
    const maxVal = Math.max(1000, ...vals) * 1.1;
    const xAt = (i: number) => padL + (i / Math.max(1, pts.length - 1)) * (W - padL - padR);
    const yAt = (v: number) => H - padB - (v / maxVal) * (H - padT - padB);

    const smooth = (coords: [number, number][]) => {
      let d = `M${coords[0][0]},${coords[0][1]}`;
      for (let i = 0; i < coords.length - 1; i++) {
        const p0 = coords[i - 1] || coords[i];
        const p1 = coords[i];
        const p2 = coords[i + 1];
        const p3 = coords[i + 2] || p2;
        const k = 0.18;
        d += ` C${p1[0] + (p2[0] - p0[0]) * k},${p1[1] + (p2[1] - p0[1]) * k} ${p2[0] - (p3[0] - p1[0]) * k},${p2[1] - (p3[1] - p1[1]) * k} ${p2[0]},${p2[1]}`;
      }
      return d;
    };

    const wealthCoords = pts.map((p, i): [number, number] => [xAt(i), yAt(p.projected_goals_balance)]);
    const expCoords = pts.map((p, i): [number, number] => [xAt(i), yAt(p.projected_expense)]);
    const wealthPath = smooth(wealthCoords);
    const wealthArea = `${wealthPath} L${wealthCoords[wealthCoords.length - 1][0]},${H - padB} L${wealthCoords[0][0]},${H - padB} Z`;
    const expPath = smooth(expCoords);

    const gridTicks = [0.25, 0.5, 0.75, 1].map((f) => ({
      val: maxVal * f,
      y: yAt(maxVal * f),
    }));

    return { W, H, padL, padR, padT, padB, pts, xAt, yAt, wealthPath, wealthArea, expPath, gridTicks };
  }, [projection.series]);

  const activePoint = hoverIdx !== null ? projection.series[hoverIdx] : projection.series[projection.series.length - 1];

  return (
    <div className="space-y-5">
      {/* Metas com Régua de Tracinhos (identidade FinanceBento) */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-white">Planejamento & Metas Financeiras</h2>
          <p className="text-xs text-zinc-400">Reserva de emergência, carteira de investimentos e projeção composta</p>
        </div>
        <button
          type="button"
          onClick={() => setShowNew((v) => !v)}
          className="flex items-center gap-1.5 rounded-xl bg-[#E8FF1F] px-3.5 py-2 text-xs font-semibold text-black cursor-pointer"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>Nova Meta</span>
        </button>
      </div>

      {showNew && (
        <form onSubmit={handleCreateGoal} className="aureo-card grid grid-cols-1 gap-3 p-5 sm:grid-cols-5 items-end">
          <div className="sm:col-span-2">
            <label className="mb-1 block text-xs text-zinc-400">Nome da Meta</label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ex: Reserva de Emergência 12M"
              className="w-full rounded-xl border border-white/12 bg-black/50 px-3 py-2 text-sm text-white"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-zinc-400">Alvo (R$)</label>
            <input
              type="number"
              required
              min="1"
              value={targetAmount}
              onChange={(e) => setTargetAmount(e.target.value)}
              className="aureo-mono w-full rounded-xl border border-white/12 bg-black/50 px-3 py-2 text-sm text-white"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-zinc-400">Aporte/mês (R$)</label>
            <input
              type="number"
              min="0"
              value={monthlyContribution}
              onChange={(e) => setMonthlyContribution(e.target.value)}
              className="aureo-mono w-full rounded-xl border border-white/12 bg-black/50 px-3 py-2 text-sm text-white"
            />
          </div>
          <div className="flex gap-2">
            <button type="submit" className="flex-1 rounded-xl bg-[#E8FF1F] py-2 text-xs font-semibold text-black cursor-pointer">
              Criar
            </button>
          </div>
        </form>
      )}

      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {goals.map((g) => {
          const frac = Math.min(1, g.current_amount / Math.max(1, g.target_amount));
          const forecast = projection.goal_forecasts.find((f) => f.id === g.id);
          const ticksCount = 36;
          return (
            <div key={g.id} className="aureo-card p-5 flex flex-col justify-between gap-4">
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-sm font-semibold text-white">{g.name}</div>
                    <div className="mt-0.5 text-[11px] text-zinc-400">
                      Aporte {formatBRL(g.monthly_contribution)}/mês · Previsão:{" "}
                      <span className="text-zinc-200">{forecast?.eta_label || "—"}</span>
                    </div>
                  </div>
                  <span className="aureo-mono text-xs font-semibold text-[#E8FF1F]">
                    {Math.round(frac * 100)}%
                  </span>
                </div>

                <div className="mt-4 flex items-baseline justify-between">
                  <span className="aureo-mono text-2xl font-light text-white">{formatBRL(g.current_amount, 0)}</span>
                  <span className="aureo-mono text-xs text-zinc-400">de {formatBRLCompact(g.target_amount)}</span>
                </div>

                {/* Régua de 36 tracinhos idêntica ao FinanceBento */}
                <svg className="mt-3 w-full h-3.5" viewBox="0 0 320 14" preserveAspectRatio="none" aria-hidden="true">
                  {Array.from({ length: ticksCount }, (_, i) => {
                    const x = 2 + (i * 316) / (ticksCount - 1);
                    const on = i / (ticksCount - 1) <= frac;
                    return (
                      <line
                        key={i}
                        x1={x}
                        x2={x}
                        y1={i % 6 === 0 ? 1 : 5}
                        y2={13}
                        stroke={on ? "#E8FF1F" : "rgba(255,255,255,0.24)"}
                        strokeWidth="2.2"
                        strokeLinecap="round"
                      />
                    );
                  })}
                </svg>
              </div>

              <div className="flex items-center justify-between border-t border-white/10 pt-3">
                <span className="text-[11px] text-zinc-500">Taxa {g.annual_yield_rate}% a.a.</span>
                <button
                  type="button"
                  onClick={() => handleQuickDeposit(g, 500)}
                  className="rounded-lg border border-white/15 bg-white/[0.06] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-white/[0.12] cursor-pointer"
                >
                  + R$ 500
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Gráfico de Projeção Mensal de Gastos & Acúmulo de Metas (12M) */}
      <div className="aureo-card p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
              <TrendingUp className="h-3.5 w-3.5 text-[#E8FF1F]" />
              <span>Projeção 12 Meses · Histórico + Metas</span>
            </div>
            <h3 className="mt-1 text-lg font-semibold text-white">
              Patrimônio em Metas Projetado:{" "}
              <span className="aureo-mono text-[#E8FF1F]">
                {activePoint ? formatBRL(activePoint.projected_goals_balance) : "—"}
              </span>
            </h3>
            {activePoint && (
              <p className="mt-0.5 text-xs text-zinc-400">
                {activePoint.label}: Gasto previsto {formatBRL(activePoint.projected_expense)} · Sobra estimada{" "}
                {formatBRL(activePoint.projected_surplus)} · Aporte metas {formatBRL(activePoint.projected_contribution)}
              </p>
            )}
          </div>

          <div className="flex items-center gap-4 text-xs text-zinc-400">
            <span className="flex items-center gap-1.5">
              <i className="h-2 w-2 rounded-full bg-[#E8FF1F]" /> Saldo Acumulado Metas
            </span>
            <span className="flex items-center gap-1.5">
              <i className="h-2 w-2 rounded-full bg-[#FFD0E6]" /> Gastos Mensais Projetados
            </span>
          </div>
        </div>

        {/* Sliders What-If */}
        <div className="mt-4 grid grid-cols-1 gap-4 rounded-2xl border border-white/10 bg-black/40 p-4 sm:grid-cols-3">
          <div>
            <div className="flex justify-between text-xs">
              <span className="text-zinc-400">Corte em gastos variáveis</span>
              <span className="aureo-mono text-white">{reductionPct}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={40}
              step={5}
              value={reductionPct}
              onChange={(e) => setReductionPct(Number(e.target.value))}
              className="mt-2 w-full accent-[#E8FF1F] cursor-pointer"
            />
          </div>
          <div>
            <div className="flex justify-between text-xs">
              <span className="text-zinc-400">Aporte extra mensal</span>
              <span className="aureo-mono text-white">{formatBRL(extraContrib, 0)}</span>
            </div>
            <input
              type="range"
              min={0}
              max={5000}
              step={250}
              value={extraContrib}
              onChange={(e) => setExtraContrib(Number(e.target.value))}
              className="mt-2 w-full accent-[#E8FF1F] cursor-pointer"
            />
          </div>
          <div>
            <div className="flex justify-between text-xs">
              <span className="text-zinc-400">Rentabilidade anual (CDI/Carteira)</span>
              <span className="aureo-mono text-white">{yieldRate}% a.a.</span>
            </div>
            <input
              type="range"
              min={6}
              max={18}
              step={0.5}
              value={yieldRate}
              onChange={(e) => setYieldRate(Number(e.target.value))}
              className="mt-2 w-full accent-[#E8FF1F] cursor-pointer"
            />
          </div>
        </div>

        {/* SVG Curvas Suaves */}
        {chart && (
          <div className="mt-5 overflow-x-auto">
            <svg viewBox={`0 0 ${chart.W} ${chart.H}`} className="w-full min-w-[540px]" aria-label="Gráfico de projeção 12 meses">
              <defs>
                <linearGradient id="aureo-proj-fill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#E8FF1F" stopOpacity="0.28" />
                  <stop offset="100%" stopColor="#E8FF1F" stopOpacity="0" />
                </linearGradient>
              </defs>
              {chart.gridTicks.map((gt, idx) => (
                <g key={idx}>
                  <line
                    x1={chart.padL}
                    x2={chart.W - chart.padR}
                    y1={gt.y}
                    y2={gt.y}
                    stroke="rgba(255,255,255,0.08)"
                  />
                  <text
                    x={chart.padL - 10}
                    y={gt.y + 4}
                    textAnchor="end"
                    fill="rgba(255,255,255,0.42)"
                    fontSize="10"
                    className="aureo-mono"
                  >
                    {formatBRLCompact(gt.val).replace("R$ ", "")}
                  </text>
                </g>
              ))}
              <path d={chart.wealthArea} fill="url(#aureo-proj-fill)" />
              <path d={chart.wealthPath} fill="none" stroke="#E8FF1F" strokeWidth="2.5" strokeLinecap="round" />
              <path d={chart.expPath} fill="none" stroke="#FFD0E6" strokeWidth="2" strokeDasharray="4 4" strokeLinecap="round" />
              {chart.pts.map((p, i) => {
                const cx = chart.xAt(i);
                const cy = chart.yAt(p.projected_goals_balance);
                return (
                  <g key={p.month} onMouseEnter={() => setHoverIdx(i)} onMouseLeave={() => setHoverIdx(null)}>
                    <text
                      x={cx}
                      y={chart.H - 10}
                      textAnchor="middle"
                      fill={hoverIdx === i ? "#fff" : "rgba(255,255,255,0.5)"}
                      fontSize="10"
                      className="aureo-mono"
                    >
                      {p.label}
                    </text>
                    <circle
                      cx={cx}
                      cy={cy}
                      r={hoverIdx === i ? 5 : 3}
                      fill="#E8FF1F"
                      stroke="#000"
                      strokeWidth="1.5"
                    />
                    <rect
                      x={cx - 24}
                      y={chart.padT}
                      width="48"
                      height={chart.H - chart.padT - chart.padB}
                      fill="transparent"
                      className="cursor-crosshair"
                    />
                  </g>
                );
              })}
            </svg>
          </div>
        )}
      </div>
    </div>
  );
}
