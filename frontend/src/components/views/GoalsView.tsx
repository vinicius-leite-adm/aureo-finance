import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Coins,
  Edit3,
  ImagePlus,
  Minus,
  Plus,
  ShieldCheck,
  Sparkles,
  Trash2,
  TrendingUp,
  Upload,
  Wallet,
  X,
} from "lucide-react";
import {
  contributeGoal,
  createGoal,
  deleteGoal,
  fetchProjection,
  updateGoal,
  updateProfileSettings,
} from "../../lib/api";
import { formatBRL, formatBRLCompact, formatDecimalBR, formatPct, maskMoney } from "../../lib/format";
import { compressImageFileToDataUrl } from "../../lib/imageUtils";
import type {
  Account,
  EmergencyFundAnalysis,
  FinanceScope,
  GoalItem,
  GoalsReconciliation,
  ProjectionAnalysis,
} from "../../types/finance";

interface GoalsViewProps {
  scope: FinanceScope;
  goals: GoalItem[];
  accounts?: Account[];
  emergencyFund: EmergencyFundAnalysis;
  goalsReconciliation?: GoalsReconciliation;
  initialProjection: ProjectionAnalysis;
  hideValues?: boolean;
  onRefresh: () => void;
}

const IMAGE_PRESETS = [
  {
    label: "Reserva & Segurança",
    url: "https://images.unsplash.com/photo-1579621970795-87facc2f976d?w=900&q=80&auto=format&fit=crop",
  },
  {
    label: "Liberdade & Praia",
    url: "https://images.unsplash.com/photo-1507525428034-b723cf961d3e?w=900&q=80&auto=format&fit=crop",
  },
  {
    label: "Imóvel / Casa",
    url: "https://images.unsplash.com/photo-1600585154340-be6161a56a0c?w=900&q=80&auto=format&fit=crop",
  },
  {
    label: "Viagem Internacional",
    url: "https://images.unsplash.com/photo-1469854523086-cc02fe5d8800?w=900&q=80&auto=format&fit=crop",
  },
  {
    label: "Setup & Equipamento",
    url: "https://images.unsplash.com/photo-1498050108023-c5249f4df085?w=900&q=80&auto=format&fit=crop",
  },
  {
    label: "Expansão Empresa",
    url: "https://images.unsplash.com/photo-1486406146926-c627a92ad1ab?w=900&q=80&auto=format&fit=crop",
  },
];

const ACCENT_COLORS = ["#E8FF1F", "#A9B2FF", "#34D399", "#60A5FA", "#FBBF24", "#FB7185"];

export function GoalsView({
  scope,
  goals,
  accounts = [],
  emergencyFund,
  goalsReconciliation,
  initialProjection,
  hideValues = false,
  onRefresh,
}: GoalsViewProps) {
  const [reductionPct, setReductionPct] = useState(0);
  const [extraContrib, setExtraContrib] = useState(0);
  const [yieldRate, setYieldRate] = useState(10.5);
  const [projection, setProjection] = useState<ProjectionAnalysis>(initialProjection);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [showFormulaDetail, setShowFormulaDetail] = useState(false);

  // Modal Criar / Editar Meta Personalizável
  const [modalOpen, setModalOpen] = useState(false);
  const [editingGoal, setEditingGoal] = useState<GoalItem | null>(null);
  const [name, setName] = useState("");
  const [category, setCategory] = useState("reserva");
  const [targetAmount, setTargetAmount] = useState("");
  const [currentAmount, setCurrentAmount] = useState("0");
  const [monthlyContribution, setMonthlyContribution] = useState("1000");
  const [annualYield, setAnnualYield] = useState("11.0");
  const [targetDate, setTargetDate] = useState("");
  const [imageUrl, setImageUrl] = useState(IMAGE_PRESETS[1].url);
  const [accentColor, setAccentColor] = useState("#E8FF1F");
  const [notes, setNotes] = useState("");
  const [isEmergencyFund, setIsEmergencyFund] = useState(false);
  const [fundingMode, setFundingMode] = useState<"reserved" | "external">("reserved");
  const [linkedAccountId, setLinkedAccountId] = useState("");
  const [imgLoading, setImgLoading] = useState(false);
  const [formErr, setFormErr] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Modal Unificado de Aporte com Reconciliação Bancária
  const [contribGoal, setContribGoal] = useState<GoalItem | null>(null);
  const [contribAmount, setContribAmount] = useState("500");
  const [contribMode, setContribMode] = useState<"transfer" | "external">("transfer");
  const [contribAccId, setContribAccId] = useState("");
  const [contribNotes, setContribNotes] = useState("");
  const [contribSaving, setContribSaving] = useState(false);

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
        scope,
      })
        .then((res) => {
          if (active) setProjection(res);
        })
        .catch(() => undefined);
    }, 180);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [reductionPct, extraContrib, yieldRate, scope]);

  const openNewGoal = (emergencyPreset = false) => {
    setEditingGoal(null);
    setName(emergencyPreset ? (scope === "PJ_ME" ? "Capital de Giro ME" : "Reserva de Emergência") : "");
    setCategory(emergencyPreset ? "reserva" : "objetivo");
    setTargetAmount(emergencyPreset ? String(Math.round(emergencyFund.recommended_target)) : "");
    setCurrentAmount("0");
    setMonthlyContribution("1000");
    setAnnualYield("11.0");
    setTargetDate("");
    setImageUrl(emergencyPreset ? IMAGE_PRESETS[0].url : IMAGE_PRESETS[1].url);
    setAccentColor(scope === "PJ_ME" ? "#34D399" : "#E8FF1F");
    setNotes("");
    setIsEmergencyFund(emergencyPreset);
    setFundingMode("reserved");
    setLinkedAccountId(accounts[0]?.id || "");
    setFormErr("");
    setModalOpen(true);
  };

  const openEditGoal = (g: GoalItem) => {
    setEditingGoal(g);
    setName(g.name);
    setCategory(g.category);
    setTargetAmount(String(g.target_amount));
    setCurrentAmount(String(g.current_amount));
    setMonthlyContribution(String(g.monthly_contribution));
    setAnnualYield(String(g.annual_yield_rate));
    setTargetDate(g.target_date ? String(g.target_date).slice(0, 10) : "");
    setImageUrl(g.image_url || "");
    setAccentColor(g.accent_color || "#E8FF1F");
    setNotes(g.notes || "");
    setIsEmergencyFund(Boolean(g.is_emergency_fund));
    setFundingMode(g.funding_mode || "reserved");
    setLinkedAccountId(g.linked_account_id || "");
    setFormErr("");
    setModalOpen(true);
  };

  const openContributeModal = (g: GoalItem, suggested = 500) => {
    setContribGoal(g);
    setContribAmount(String(suggested));
    setContribMode(g.funding_mode === "external" ? "external" : "transfer");
    setContribAccId(g.linked_account_id || accounts[0]?.id || "");
    setContribNotes("");
  };

  const handleCommitContribution = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!contribGoal) return;
    const val = Number(contribAmount);
    if (!(val > 0)) return;
    setContribSaving(true);
    try {
      await contributeGoal(contribGoal.id, {
        amount: val,
        entry_type: contribMode,
        account_id: contribMode === "transfer" ? contribAccId || null : null,
        notes: contribNotes.trim(),
      });
      setContribGoal(null);
      onRefresh();
    } finally {
      setContribSaving(false);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImgLoading(true);
    setFormErr("");
    try {
      const dataUrl = await compressImageFileToDataUrl(file);
      setImageUrl(dataUrl);
    } catch (err) {
      setFormErr(err instanceof Error ? err.message : "Erro ao processar imagem.");
    } finally {
      setImgLoading(false);
      e.target.value = "";
    }
  };

  const handleSaveGoal = async (e: React.FormEvent) => {
    e.preventDefault();
    const targ = Number(targetAmount);
    if (!name.trim() || !(targ > 0)) {
      setFormErr("Informe nome e valor alvo válido.");
      return;
    }
    const payload = {
      scope,
      is_emergency_fund: isEmergencyFund,
      name: name.trim(),
      category: category.trim() || "objetivo",
      target_amount: targ,
      current_amount: Number(currentAmount) || 0,
      monthly_contribution: Number(monthlyContribution) || 0,
      annual_yield_rate: Number(annualYield) || 10.5,
      target_date: targetDate || null,
      priority: editingGoal ? editingGoal.priority : goals.length + 1,
      image_url: imageUrl.trim(),
      accent_color: accentColor,
      notes: notes.trim(),
      funding_mode: fundingMode,
      linked_account_id: linkedAccountId || null,
    };
    if (editingGoal) {
      await updateGoal(editingGoal.id, payload);
    } else {
      await createGoal(payload);
    }
    setModalOpen(false);
    onRefresh();
  };

  const handleDeleteGoal = async (id: string) => {
    await deleteGoal(id);
    onRefresh();
  };

  const handleAdjustTargetMonths = async (delta: number) => {
    const next = Math.max(1, Math.min(36, emergencyFund.target_months + delta));
    if (scope === "PJ_ME") {
      await updateProfileSettings({ emergency_months_pj: next });
    } else {
      await updateProfileSettings({ emergency_months_pf: next });
    }
    onRefresh();
  };

  const handleToggleEmergencyMode = async (mode: "months" | "manual") => {
    if (scope === "PJ_ME") {
      await updateProfileSettings({ emergency_mode_pj: mode });
    } else {
      await updateProfileSettings({ emergency_mode_pf: mode });
    }
    onRefresh();
  };

  const handleSyncEmergencyGoal = async () => {
    if (emergencyFund.goal) {
      await updateGoal(emergencyFund.goal.id, {
        target_amount: emergencyFund.recommended_target,
        is_emergency_fund: true,
      });
      onRefresh();
    } else {
      openNewGoal(true);
    }
  };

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
  const isPj = scope === "PJ_ME";
  const targetMode = emergencyFund.target_mode || "months";

  return (
    <div className="space-y-5">
      {/* Reserva de Emergência / Runway + Composição Essencial */}
      <div className="aureo-card p-5 sm:p-6 space-y-4">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-[#E8FF1F]">
              <ShieldCheck className="h-4 w-4" />
              <span>{isPj ? "Reserva Operacional & Runway da Empresa" : "Reserva de Emergência Pessoal"}</span>
              <div className="ml-1 inline-flex rounded-lg border border-white/15 bg-black/50 p-0.5 text-[10px]">
                <button
                  type="button"
                  onClick={() => void handleToggleEmergencyMode("months")}
                  className={`rounded-md px-2 py-0.5 cursor-pointer ${
                    targetMode === "months" ? "bg-[#E8FF1F] text-black font-semibold" : "text-zinc-400"
                  }`}
                >
                  Por Meses
                </button>
                <button
                  type="button"
                  onClick={() => void handleToggleEmergencyMode("manual")}
                  className={`rounded-md px-2 py-0.5 cursor-pointer ${
                    targetMode === "manual" ? "bg-[#E8FF1F] text-black font-semibold" : "text-zinc-400"
                  }`}
                >
                  Alvo Manual
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-baseline gap-3">
              <h2 className="text-2xl sm:text-3xl font-light text-white aureo-mono">
                {formatDecimalBR(emergencyFund.months_covered, 1)} <span className="text-base text-zinc-300">meses cobertos</span>
              </h2>
              <span className="rounded-full bg-white/10 px-2.5 py-1 text-xs font-medium text-zinc-200 aureo-mono">
                Alvo ativo: {maskMoney(formatBRLCompact(emergencyFund.effective_target), hideValues)}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
              <span>
                Base mensal essencial:{" "}
                <strong className="text-zinc-200 aureo-mono">{formatBRL(emergencyFund.monthly_essential_cost)}/mês</strong>
                {" · "}Fórmula {emergencyFund.target_months}M:{" "}
                <strong className="text-white aureo-mono">{formatBRL(emergencyFund.recommended_target)}</strong>
              </span>
              <button
                type="button"
                onClick={() => setShowFormulaDetail((v) => !v)}
                className="inline-flex items-center gap-1 text-[11px] text-[#E8FF1F] hover:underline cursor-pointer"
              >
                <span>Ver composição</span>
                {showFormulaDetail ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex items-center gap-1 rounded-xl border border-white/12 bg-black/50 p-1">
              <button
                type="button"
                onClick={() => void handleAdjustTargetMonths(-1)}
                aria-label="Reduzir meses de reserva"
                className="flex h-7 w-7 items-center justify-center rounded-lg text-zinc-300 hover:bg-white/10 cursor-pointer"
              >
                <Minus className="h-3.5 w-3.5" />
              </button>
              <span className="px-2 text-xs font-semibold aureo-mono text-white">{emergencyFund.target_months}M</span>
              <button
                type="button"
                onClick={() => void handleAdjustTargetMonths(1)}
                aria-label="Aumentar meses de reserva"
                className="flex h-7 w-7 items-center justify-center rounded-lg text-zinc-300 hover:bg-white/10 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>

            <button
              type="button"
              onClick={() => void handleSyncEmergencyGoal()}
              className="rounded-xl border border-white/15 bg-white/[0.06] px-3 py-2 text-xs font-medium text-white hover:bg-white/12 cursor-pointer"
            >
              {emergencyFund.goal ? "Sincronizar Meta c/ Fórmula" : "Criar Meta de Reserva"}
            </button>

            {emergencyFund.goal && (
              <button
                type="button"
                onClick={() => openContributeModal(emergencyFund.goal!, 1000)}
                className="flex items-center gap-1.5 rounded-xl bg-[#E8FF1F] px-3.5 py-2 text-xs font-semibold text-black cursor-pointer"
              >
                <Coins className="h-3.5 w-3.5" />
                <span>Aportar Reserva</span>
              </button>
            )}
          </div>
        </div>

        {showFormulaDetail && emergencyFund.essential_breakdown && emergencyFund.essential_breakdown.length > 0 && (
          <div className="rounded-2xl border border-white/10 bg-black/50 p-3.5 text-xs text-zinc-300 space-y-2">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
              Itens considerados no custo essencial ({emergencyFund.target_months} meses recomendados)
            </div>
            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
              {emergencyFund.essential_breakdown.map((item, idx) => (
                <div key={idx} className="flex items-center justify-between gap-2 rounded-xl bg-white/[0.03] px-3 py-1.5">
                  <span className="truncate text-zinc-200">{item.description}</span>
                  <span className="aureo-mono shrink-0 text-white">{formatBRL(item.amount)}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        <div>
          <div className="flex justify-between text-xs aureo-mono text-zinc-300 mb-1.5">
            <span>Atual: {maskMoney(formatBRL(emergencyFund.current_amount), hideValues)}</span>
            <span>
              {formatPct(emergencyFund.progress_pct, 1)} · Faltam {maskMoney(formatBRL(emergencyFund.gap_brl), hideValues)}
            </span>
          </div>
          <div className="h-2.5 w-full overflow-hidden rounded-full bg-white/10">
            <div
              className="h-full rounded-full transition-all duration-700"
              style={{
                width: `${emergencyFund.progress_pct}%`,
                backgroundColor: isPj ? "#34D399" : "#E8FF1F",
              }}
            />
          </div>
        </div>
      </div>

      {/* Reconciliação Bancária das Metas */}
      {goalsReconciliation && (
        <div
          className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-xs ${
            goalsReconciliation.is_over_allocated
              ? "border-amber-400/35 bg-amber-500/10 text-amber-100"
              : "border-white/10 bg-white/[0.03] text-zinc-300"
          }`}
        >
          <div className="flex items-center gap-2">
            {goalsReconciliation.is_over_allocated ? (
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-300" />
            ) : (
              <Wallet className="h-4 w-4 shrink-0 text-[#E8FF1F]" />
            )}
            <span>
              Metas reservadas em conta:{" "}
              <strong className="aureo-mono text-white">{maskMoney(formatBRL(goalsReconciliation.reserved_liquid_total), hideValues)}</strong>
              {" vs "}Saldo líquido em conta:{" "}
              <strong className="aureo-mono text-white">{maskMoney(formatBRL(goalsReconciliation.total_liquid_accounts), hideValues)}</strong>
              {goalsReconciliation.external_goals_total > 0 && (
                <>
                  {" · "}Externas: <strong className="aureo-mono">{formatBRL(goalsReconciliation.external_goals_total)}</strong>
                </>
              )}
            </span>
          </div>
          <span className="aureo-mono font-semibold">
            {goalsReconciliation.is_over_allocated
              ? "Alocação acima do saldo em conta!"
              : `Livre não alocado: ${maskMoney(formatBRL(goalsReconciliation.unassigned_liquid_cash), hideValues)}`}
          </span>
        </div>
      )}

      {/* Cabeçalho Vision Board */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
        <div>
          <h2 className="text-xl font-semibold text-white">
            Vision Board · Metas {isPj ? "Empresariais (PJ)" : "Pessoais (PF)"}
          </h2>
          <p className="text-xs text-zinc-400">
            Personalize imagem de referência, vínculo com conta ou patrimônio externo e aporte reconciliado
          </p>
        </div>
        <button
          type="button"
          onClick={() => openNewGoal(false)}
          className="flex items-center gap-1.5 rounded-xl bg-[#E8FF1F] px-4 py-2 text-xs font-semibold text-black cursor-pointer"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>Nova Meta Personalizada</span>
        </button>
      </div>

      {/* Grid Vision Board de Metas */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {goals.map((g) => {
          const frac = Math.min(1, g.current_amount / Math.max(1, g.target_amount));
          const forecast = projection.goal_forecasts.find((f) => f.id === g.id);
          const ticksCount = 36;
          const accent = g.accent_color || "#E8FF1F";

          return (
            <div key={g.id} className="aureo-card overflow-hidden flex flex-col justify-between">
              <div className="relative h-36 sm:h-40 w-full bg-zinc-900 overflow-hidden">
                {g.image_url ? (
                  <img src={g.image_url} alt={g.name} className="h-full w-full object-cover" loading="lazy" />
                ) : (
                  <div
                    className="h-full w-full"
                    style={{ background: `radial-gradient(circle at 20% 20%, ${accent}33, #09090b 75%)` }}
                  />
                )}
                <div className="absolute inset-0 bg-gradient-to-t from-[#0b0b0e] via-black/35 to-black/15" />

                <div className="absolute top-3 left-3 right-3 flex items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="rounded-full bg-black/70 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-zinc-200 backdrop-blur-md">
                      {g.category}
                    </span>
                    <span className="rounded-full bg-black/65 px-2 py-0.5 text-[10px] text-zinc-300 backdrop-blur-md">
                      {g.funding_mode === "external" ? "Saldo Externo" : "Em Conta"}
                    </span>
                    {g.is_emergency_fund && (
                      <span className="rounded-full px-2 py-0.5 text-[10px] font-semibold text-black" style={{ backgroundColor: accent }}>
                        Reserva
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => openEditGoal(g)}
                      aria-label={`Editar ${g.name}`}
                      className="flex h-7 w-7 items-center justify-center rounded-lg bg-black/65 text-zinc-200 hover:bg-black/90 cursor-pointer"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteGoal(g.id)}
                      aria-label={`Excluir ${g.name}`}
                      className="flex h-7 w-7 items-center justify-center rounded-lg bg-black/65 text-zinc-300 hover:text-rose-300 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                <div className="absolute bottom-2.5 left-4 right-4 flex items-end justify-between gap-2">
                  <h3 className="text-base font-semibold text-white truncate">{g.name}</h3>
                  <span className="aureo-mono text-xs font-bold shrink-0" style={{ color: accent }}>
                    {Math.round(frac * 100)}%
                  </span>
                </div>
              </div>

              <div className="p-5 flex flex-1 flex-col justify-between gap-3">
                <div>
                  <div className="flex items-baseline justify-between">
                    <span className="aureo-mono text-2xl font-light text-white">
                      {maskMoney(formatBRL(g.current_amount, 0), hideValues)}
                    </span>
                    <span className="aureo-mono text-xs text-zinc-400">
                      de {maskMoney(formatBRLCompact(g.target_amount), hideValues)}
                    </span>
                  </div>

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
                          stroke={on ? accent : "rgba(255,255,255,0.24)"}
                          strokeWidth="2.2"
                          strokeLinecap="round"
                        />
                      );
                    })}
                  </svg>

                  {g.notes && <p className="mt-2.5 text-xs text-zinc-400 line-clamp-2">{g.notes}</p>}
                </div>

                <div className="space-y-2 border-t border-white/10 pt-3">
                  <div className="flex items-center justify-between text-[11px] text-zinc-400">
                    <span>
                      Aporte {formatBRL(g.monthly_contribution)}/mês · {g.annual_yield_rate}% a.a.
                    </span>
                    <span className="text-zinc-200 font-medium">{forecast?.eta_label || "—"}</span>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => openContributeModal(g, 500)}
                      className="flex-1 rounded-xl bg-white/[0.08] py-1.5 text-[11px] font-semibold text-white hover:bg-white/[0.14] cursor-pointer"
                    >
                      + Registrar Aporte
                    </button>
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Modal de Aporte Reconciliado */}
      {contribGoal && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/80 p-0 sm:p-4 backdrop-blur-md">
          <form
            onSubmit={handleCommitContribution}
            className="aureo-card-solid w-full max-w-md space-y-4 p-5 sm:p-6 text-zinc-100 rounded-b-none sm:rounded-[28px]"
          >
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <div>
                <h3 className="text-base font-semibold text-white">Aportar em {contribGoal.name}</h3>
                <p className="text-xs text-zinc-400">Escolha se o valor sai de uma conta cadastrada ou vem de saldo externo</p>
              </div>
              <button type="button" onClick={() => setContribGoal(null)} className="text-zinc-400 hover:text-white cursor-pointer">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setContribMode("transfer")}
                className={`rounded-xl border p-2.5 text-left text-xs cursor-pointer ${
                  contribMode === "transfer" ? "border-[#E8FF1F] bg-[#E8FF1F]/10 text-white" : "border-white/12 text-zinc-400"
                }`}
              >
                <div className="font-semibold">Transferir da Conta</div>
                <div className="text-[10px] opacity-80">Debita conta e soma na meta</div>
              </button>
              <button
                type="button"
                onClick={() => setContribMode("external")}
                className={`rounded-xl border p-2.5 text-left text-xs cursor-pointer ${
                  contribMode === "external" ? "border-[#E8FF1F] bg-[#E8FF1F]/10 text-white" : "border-white/12 text-zinc-400"
                }`}
              >
                <div className="font-semibold">Rendimento / Externo</div>
                <div className="text-[10px] opacity-80">Não altera conta corrente</div>
              </button>
            </div>

            <div>
              <label className="mb-1 block text-xs text-zinc-400">Valor do Aporte (R$)</label>
              <input
                type="number"
                step="0.01"
                min="1"
                required
                value={contribAmount}
                onChange={(e) => setContribAmount(e.target.value)}
                className="aureo-mono w-full rounded-xl border border-white/12 bg-black/50 px-3 py-2 text-sm text-white"
              />
            </div>

            {contribMode === "transfer" && accounts.length > 0 && (
              <div>
                <label className="mb-1 block text-xs text-zinc-400">Conta de Origem</label>
                <select
                  value={contribAccId}
                  onChange={(e) => setContribAccId(e.target.value)}
                  className="w-full rounded-xl border border-white/12 bg-zinc-900 px-3 py-2 text-xs text-white"
                >
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} ({formatBRL(a.balance)})
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label className="mb-1 block text-xs text-zinc-400">Observação (opcional)</label>
              <input
                type="text"
                value={contribNotes}
                onChange={(e) => setContribNotes(e.target.value)}
                placeholder="Ex: Aporte mensal CDB 105%"
                className="w-full rounded-xl border border-white/12 bg-black/50 px-3 py-2 text-xs text-white"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setContribGoal(null)} className="rounded-xl border border-white/12 px-4 py-2 text-xs text-zinc-300 cursor-pointer">
                Cancelar
              </button>
              <button type="submit" disabled={contribSaving} className="rounded-xl bg-[#E8FF1F] px-5 py-2 text-xs font-semibold text-black cursor-pointer">
                {contribSaving ? "Aplicando..." : "Confirmar Aporte"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal Criar / Editar Meta */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/80 p-0 sm:p-4 backdrop-blur-md">
          <form
            onSubmit={handleSaveGoal}
            className="aureo-card-solid w-full max-w-xl max-h-[92dvh] overflow-y-auto p-5 sm:p-6 text-zinc-100 space-y-4 rounded-b-none sm:rounded-[28px]"
          >
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <div>
                <h3 className="text-base font-semibold text-white">
                  {editingGoal ? "Editar Meta" : "Nova Meta Personalizada"}
                </h3>
                <p className="text-xs text-zinc-400">Contexto: {isPj ? "Empresarial (PJ)" : "Pessoal (PF)"}</p>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="flex h-8 w-8 items-center justify-center rounded-xl border border-white/10 bg-white/5 text-zinc-400 hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-2.5">
              <div className="relative h-36 w-full overflow-hidden rounded-2xl border border-white/12 bg-zinc-900">
                {imageUrl ? (
                  <img src={imageUrl} alt="Prévia da meta" className="h-full w-full object-cover" />
                ) : (
                  <div className="flex h-full items-center justify-center gap-2 text-xs text-zinc-500">
                    <ImagePlus className="h-4 w-4" /> Sem imagem de capa
                  </div>
                )}
                <div className="absolute bottom-2.5 right-2.5 flex gap-2">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    onChange={(e) => void handleFileUpload(e)}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={imgLoading}
                    onClick={() => fileInputRef.current?.click()}
                    className="flex items-center gap-1.5 rounded-xl bg-black/80 px-3 py-1.5 text-xs font-medium text-white border border-white/20 backdrop-blur-md cursor-pointer"
                  >
                    <Upload className="h-3.5 w-3.5 text-[#E8FF1F]" />
                    <span>{imgLoading ? "Comprimindo..." : "Enviar Foto"}</span>
                  </button>
                </div>
              </div>

              <input
                type="text"
                value={imageUrl.startsWith("data:") ? "" : imageUrl}
                onChange={(e) => setImageUrl(e.target.value)}
                placeholder={imageUrl.startsWith("data:") ? "Foto enviada do dispositivo (ou cole URL aqui)" : "Ou cole URL de uma imagem de referência..."}
                className="w-full rounded-xl border border-white/12 bg-black/50 px-3 py-2 text-xs text-white"
              />

              <div className="flex flex-wrap gap-1.5">
                {IMAGE_PRESETS.map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    onClick={() => setImageUrl(p.url)}
                    className="rounded-lg border border-white/10 bg-white/[0.04] px-2 py-1 text-[10px] text-zinc-300 hover:bg-white/10 cursor-pointer"
                  >
                    <Sparkles className="mr-1 inline h-2.5 w-2.5 text-[#E8FF1F]" />
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs text-zinc-400">Nome da Meta *</label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Ex: Apartamento na Praia, Mac Studio..."
                  className="w-full rounded-xl border border-white/12 bg-black/50 px-3 py-2 text-sm text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-zinc-400">Categoria</label>
                <input
                  type="text"
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  placeholder="Ex: reserva, imovel, viagem"
                  className="w-full rounded-xl border border-white/12 bg-black/50 px-3 py-2 text-sm text-white"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div>
                <label className="mb-1 block text-xs text-zinc-400">Alvo (R$) *</label>
                <input
                  type="number"
                  required
                  min="1"
                  value={targetAmount}
                  onChange={(e) => setTargetAmount(e.target.value)}
                  className="aureo-mono w-full rounded-xl border border-white/12 bg-black/50 px-3 py-2 text-xs text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-zinc-400">Atual (R$)</label>
                <input
                  type="number"
                  min="0"
                  value={currentAmount}
                  onChange={(e) => setCurrentAmount(e.target.value)}
                  className="aureo-mono w-full rounded-xl border border-white/12 bg-black/50 px-3 py-2 text-xs text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-zinc-400">Aporte/mês</label>
                <input
                  type="number"
                  min="0"
                  value={monthlyContribution}
                  onChange={(e) => setMonthlyContribution(e.target.value)}
                  className="aureo-mono w-full rounded-xl border border-white/12 bg-black/50 px-3 py-2 text-xs text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-zinc-400">Rendimento % a.a.</label>
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  max="60"
                  value={annualYield}
                  onChange={(e) => setAnnualYield(e.target.value)}
                  className="aureo-mono w-full rounded-xl border border-white/12 bg-black/50 px-3 py-2 text-xs text-white"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs text-zinc-400">Origem dos Recursos</label>
                <select
                  value={fundingMode}
                  onChange={(e) => setFundingMode(e.target.value as "reserved" | "external")}
                  className="w-full rounded-xl border border-white/12 bg-zinc-900 px-3 py-2 text-xs text-white"
                >
                  <option value="reserved">Reservada dentro do saldo em conta</option>
                  <option value="external">Patrimônio / corretora externa</option>
                </select>
              </div>
              {accounts.length > 0 && (
                <div>
                  <label className="mb-1 block text-xs text-zinc-400">Conta Vinculada (opcional)</label>
                  <select
                    value={linkedAccountId}
                    onChange={(e) => setLinkedAccountId(e.target.value)}
                    className="w-full rounded-xl border border-white/12 bg-zinc-900 px-3 py-2 text-xs text-white"
                  >
                    <option value="">Sem vínculo específico</option>
                    {accounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 items-center">
              <div>
                <label className="mb-1 block text-xs text-zinc-400">Cor de Destaque</label>
                <div className="flex gap-2">
                  {ACCENT_COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setAccentColor(c)}
                      className={`h-7 w-7 rounded-full border-2 cursor-pointer ${
                        accentColor === c ? "border-white scale-110" : "border-transparent"
                      }`}
                      style={{ backgroundColor: c }}
                    />
                  ))}
                </div>
              </div>
              <div>
                <label className="mb-1 block text-xs text-zinc-400">Data Alvo (opcional)</label>
                <input
                  type="date"
                  value={targetDate}
                  onChange={(e) => setTargetDate(e.target.value)}
                  className="aureo-mono w-full rounded-xl border border-white/12 bg-black/50 px-3 py-2 text-xs text-white"
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs text-zinc-400">Motivação / Notas</label>
              <textarea
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Onde pretende investir ou detalhes dessa conquista..."
                className="w-full rounded-xl border border-white/12 bg-black/50 px-3 py-2 text-xs text-white"
              />
            </div>

            <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer">
              <input
                type="checkbox"
                checked={isEmergencyFund}
                onChange={(e) => setIsEmergencyFund(e.target.checked)}
                className="h-4 w-4 accent-[#E8FF1F]"
              />
              <span>Definir como Reserva de Emergência principal deste contexto</span>
            </label>

            {formErr && <p className="text-xs text-rose-300">{formErr}</p>}

            <div className="flex justify-end gap-2 border-t border-white/10 pt-3">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-xl border border-white/12 px-4 py-2 text-xs text-zinc-300 cursor-pointer"
              >
                Cancelar
              </button>
              <button type="submit" className="rounded-xl bg-[#E8FF1F] px-5 py-2 text-xs font-semibold text-black cursor-pointer">
                {editingGoal ? "Salvar Alterações" : "Criar Meta"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Gráfico de Projeção 12 Meses */}
      <div className="aureo-card p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
              <TrendingUp className="h-3.5 w-3.5 text-[#E8FF1F]" />
              <span>Projeção 12 Meses · {isPj ? "Empresa (PJ)" : "Pessoal (PF)"}</span>
            </div>
            <h3 className="mt-1 text-lg font-semibold text-white">
              Patrimônio em Metas Projetado:{" "}
              <span className="aureo-mono text-[#E8FF1F]">
                {activePoint ? maskMoney(formatBRL(activePoint.projected_goals_balance), hideValues) : "—"}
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
              <i className="h-2 w-2 rounded-full bg-[#E8FF1F]" /> Metas Acumuladas
            </span>
            <span className="flex items-center gap-1.5">
              <i className="h-2 w-2 rounded-full bg-[#FFD0E6]" /> Gastos Previstos
            </span>
          </div>
        </div>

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
              <span className="text-zinc-400">Rentabilidade anual (CDI)</span>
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

        {chart && (
          <div className="mt-5 overflow-x-auto no-scrollbar">
            <svg viewBox={`0 0 ${chart.W} ${chart.H}`} className="w-full min-w-[520px]" aria-label="Gráfico de projeção 12 meses">
              <defs>
                <linearGradient id="aureo-proj-fill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#E8FF1F" stopOpacity="0.28" />
                  <stop offset="100%" stopColor="#E8FF1F" stopOpacity="0" />
                </linearGradient>
              </defs>
              {chart.gridTicks.map((gt, idx) => (
                <g key={idx}>
                  <line x1={chart.padL} x2={chart.W - chart.padR} y1={gt.y} y2={gt.y} stroke="rgba(255,255,255,0.08)" />
                  <text x={chart.padL - 10} y={gt.y + 4} textAnchor="end" fill="rgba(255,255,255,0.42)" fontSize="10" className="aureo-mono">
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
                  <g
                    key={p.month}
                    onMouseEnter={() => setHoverIdx(i)}
                    onTouchStart={() => setHoverIdx(i)}
                    onMouseLeave={() => setHoverIdx(null)}
                  >
                    <text x={cx} y={chart.H - 10} textAnchor="middle" fill={hoverIdx === i ? "#fff" : "rgba(255,255,255,0.5)"} fontSize="10" className="aureo-mono">
                      {p.label}
                    </text>
                    <circle cx={cx} cy={cy} r={hoverIdx === i ? 5 : 3} fill="#E8FF1F" stroke="#000" strokeWidth="1.5" />
                    <rect x={cx - 24} y={chart.padT} width="48" height={chart.H - chart.padT - chart.padB} fill="transparent" className="cursor-crosshair" />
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
