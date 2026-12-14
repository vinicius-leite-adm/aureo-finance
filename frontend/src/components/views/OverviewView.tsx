import React, { useMemo } from "react";
import { AlertTriangle, ArrowUpRight, CheckCircle2, ShieldAlert } from "lucide-react";
import FinanceBento, { type FinanceBentoCurrency } from "../ui/finance-bento";
import { formatBRL, formatPct } from "../../lib/format";
import type { AppTab, DashboardPayload } from "../../types/finance";

interface OverviewViewProps {
  dashboard: DashboardPayload;
  onNavigate: (tab: AppTab) => void;
}

const CURRENCIES: FinanceBentoCurrency[] = [
  { code: "BRL", symbol: "R$", rate: 1 },
  { code: "USD", symbol: "US$", rate: 0.18 },
];

export function OverviewView({ dashboard, onNavigate }: OverviewViewProps) {
  const bentoData = useMemo(() => dashboard.bento, [dashboard.bento]);
  const { fator_r: fr, commitment } = dashboard;

  return (
    <div className="space-y-4">
      {/* Faixa de Alertas Inteligentes (ME Fator R + Comprometimento de Renda) */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <button
          type="button"
          onClick={() => onNavigate("fator-r")}
          className="aureo-card flex items-center justify-between gap-4 px-5 py-3.5 text-left transition-colors hover:border-white/25 cursor-pointer"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                fr.current_annex === "III"
                  ? "bg-[#E8FF1F]/15 text-[#E8FF1F]"
                  : "bg-amber-400/15 text-amber-300"
              }`}
            >
              {fr.current_annex === "III" ? <CheckCircle2 className="h-4 w-4" /> : <AlertTriangle className="h-4 w-4" />}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-xs font-semibold text-white">
                <span>Fator R (ME): {formatPct(fr.fator_r_pct, 2)}</span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                    fr.current_annex === "III"
                      ? "bg-[#E8FF1F]/15 text-[#E8FF1F]"
                      : "bg-amber-400/20 text-amber-200"
                  }`}
                >
                  Anexo {fr.current_annex} · {formatPct(fr.effective_rate_pct, 2)}
                </span>
              </div>
              <p className="mt-0.5 text-[11px] text-zinc-400 truncate">
                {fr.current_annex === "V"
                  ? `Ajuste pró-labore para ${formatBRL(fr.min_pro_labore_this_month)} e economize até ${formatBRL(fr.comparison.annual_savings)}/ano`
                  : `Folha 12M protegida acima de 28%. Economia anual de ${formatBRL(fr.comparison.annual_savings)}`}
              </p>
            </div>
          </div>
          <ArrowUpRight className="h-4 w-4 shrink-0 text-zinc-400" />
        </button>

        <button
          type="button"
          onClick={() => onNavigate("commitment")}
          className="aureo-card flex items-center justify-between gap-4 px-5 py-3.5 text-left transition-colors hover:border-white/25 cursor-pointer"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                commitment.health_band === "saudavel"
                  ? "bg-emerald-400/15 text-emerald-300"
                  : commitment.health_band === "atencao"
                    ? "bg-amber-400/15 text-amber-300"
                    : "bg-rose-400/15 text-rose-300"
              }`}
            >
              <ShieldAlert className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-xs font-semibold text-white">
                <span>Comprometimento de Renda: {formatPct(commitment.commitment_pct, 1)}</span>
                <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] text-zinc-300">
                  {commitment.health_band === "saudavel" ? "Saudável" : commitment.health_band === "atencao" ? "Atenção" : "Crítico"}
                </span>
              </div>
              <p className="mt-0.5 text-[11px] text-zinc-400 truncate">
                {formatBRL(commitment.fixed_pf_total)} em fixas PF de {formatBRL(commitment.monthly_income)} · Margem livre {formatBRL(commitment.free_margin_brl)}
              </p>
            </div>
          </div>
          <ArrowUpRight className="h-4 w-4 shrink-0 text-zinc-400" />
        </button>
      </div>

      {/* Finance Bento — Componente Verbatim com Dados Reais */}
      <FinanceBento
        data={bentoData}
        currencies={CURRENCIES}
        title="Visão geral"
        subtitle={`Olá, ${dashboard.user.name.split(" ")[0]} · ${dashboard.user.company_name}`}
        avatar={dashboard.user.avatar_url || undefined}
        avatarAlt={dashboard.user.name}
      />
    </div>
  );
}
