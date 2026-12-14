import type { FatorRAnalysis, FatorRBundle, MeMonthlyRecord } from "../types/finance";

const ANEXO_III: [number, number, number][] = [
  [180000, 0.06, 0],
  [360000, 0.112, 9360],
  [720000, 0.135, 17640],
  [1800000, 0.16, 35640],
  [3600000, 0.21, 125640],
  [4800000, 0.33, 648000],
];

const ANEXO_V: [number, number, number][] = [
  [180000, 0.155, 0],
  [360000, 0.18, 4500],
  [720000, 0.195, 9900],
  [1800000, 0.205, 17100],
  [3600000, 0.23, 62100],
  [4800000, 0.305, 540000],
];

const IRRF_TABLE: [number, number, number][] = [
  [2428.8, 0, 0],
  [2826.65, 0.075, 182.16],
  [3751.05, 0.15, 394.16],
  [4664.68, 0.225, 675.49],
  [Infinity, 0.275, 908.73],
];

const INSS_CEILING = 8157.41;
const MIN_WAGE = 1518;

export function calcEffectiveRate(rbt12: number, annex: "III" | "V") {
  const table = annex === "III" ? ANEXO_III : ANEXO_V;
  const safe = Math.max(1, rbt12);
  let bracket = table.length;
  let nom = table[table.length - 1][1];
  let ded = table[table.length - 1][2];
  for (let i = 0; i < table.length; i++) {
    if (safe <= table[i][0]) {
      bracket = i + 1;
      nom = table[i][1];
      ded = table[i][2];
      break;
    }
  }
  const effective = Math.max(0, (safe * nom - ded) / safe);
  return { bracket, nominal_rate_pct: +(nom * 100).toFixed(2), effective_rate: effective, effective_rate_pct: +(effective * 100).toFixed(2) };
}

function calcTaxBundle(rev: number, proLabore: number, rbt12: number, annex: "III" | "V"): FatorRBundle {
  const eff = calcEffectiveRate(rbt12, annex);
  const das = +(rev * eff.effective_rate).toFixed(2);
  const inss = +(Math.min(Math.max(0, proLabore), INSS_CEILING) * 0.11).toFixed(2);
  const base = Math.max(0, proLabore - Math.max(inss, 607.2));
  let irrf = 0;
  for (const [limit, rate, parcel] of IRRF_TABLE) {
    if (base <= limit) {
      irrf = +Math.max(0, base * rate - parcel).toFixed(2);
      break;
    }
  }
  const total_tax = +(das + inss + irrf).toFixed(2);
  return {
    annex,
    effective_rate_pct: eff.effective_rate_pct,
    das,
    inss,
    irrf,
    total_tax,
    net_retained: +Math.max(0, rev - total_tax).toFixed(2),
    pro_labore: +proLabore.toFixed(2),
  };
}

export function simulateFatorRLocal(
  records: MeMonthlyRecord[],
  simulatedProLabore?: number,
  simulatedRevenue?: number,
): FatorRAnalysis {
  const ordered = [...records].sort((a, b) => a.competence_month.localeCompare(b.competence_month)).slice(-12);
  const working = ordered.map((r) => ({ ...r }));
  if (working.length > 0) {
    const last = working[working.length - 1];
    if (simulatedRevenue !== undefined) last.gross_revenue = simulatedRevenue;
    if (simulatedProLabore !== undefined) {
      last.pro_labore = simulatedProLabore;
      last.payroll_charges = +(simulatedProLabore * 0.11).toFixed(2);
    }
  }

  const rbt12 = working.reduce((s, r) => s + r.gross_revenue, 0) || 180000;
  const fs12 = working.reduce((s, r) => s + r.pro_labore + r.payroll_employees + r.payroll_charges, 0);
  const currentRev = working[working.length - 1]?.gross_revenue ?? 18000;
  const currentPro = working[working.length - 1]?.pro_labore ?? MIN_WAGE;
  const prev11Fs = working.slice(0, -1).reduce((s, r) => s + r.pro_labore + r.payroll_employees + r.payroll_charges, 0);

  const fator_r = fs12 / Math.max(1, rbt12);
  const fator_r_pct = +(fator_r * 100).toFixed(2);
  const current_annex: "III" | "V" = fator_r >= 0.28 ? "III" : "V";
  const eff = calcEffectiveRate(rbt12, current_annex);
  const estimated_monthly_das = +(currentRev * eff.effective_rate).toFixed(2);

  const status: FatorRAnalysis["status"] =
    fator_r_pct >= 29 ? "otimo" : fator_r_pct >= 28 ? "alerta_margem" : "anexo_v";

  const gapFs = Math.max(0, rbt12 * 0.281 - prev11Fs);
  const min_pro_labore_this_month = gapFs > 0 ? +Math.max(MIN_WAGE, gapFs / 1.11).toFixed(2) : +currentPro.toFixed(2);
  const steady_state_pro_labore = +Math.max(MIN_WAGE, (currentRev * 0.281) / 1.11).toFixed(2);

  const anexo_iii = calcTaxBundle(
    currentRev,
    Math.max(steady_state_pro_labore, current_annex === "III" ? currentPro : steady_state_pro_labore),
    rbt12,
    "III",
  );
  const anexo_v_min_prolabore = calcTaxBundle(currentRev, MIN_WAGE, rbt12, "V");
  const monthly_savings = +(anexo_v_min_prolabore.total_tax - anexo_iii.total_tax).toFixed(2);
  const annual_savings = +(monthly_savings * 12).toFixed(2);

  const guidance: string[] = [];
  if (current_annex === "V") {
    guidance.push(
      `Fator R em ${fator_r_pct.toFixed(2)}% (Anexo V). Faltam ${(28 - fator_r_pct).toFixed(2)} p.p. para migrar ao Anexo III.`,
    );
    guidance.push(
      `Ajuste o pró-labore deste mês para R$ ${min_pro_labore_this_month.toLocaleString("pt-BR")} (estável: R$ ${steady_state_pro_labore.toLocaleString("pt-BR")}).`,
    );
  } else if (status === "alerta_margem") {
    guidance.push(`Fator R em ${fator_r_pct.toFixed(2)}% — dentro do Anexo III, mas com margem curta (<1%).`);
  } else {
    guidance.push(`Fator R em ${fator_r_pct.toFixed(2)}% — enquadramento sólido no Anexo III.`);
  }

  return {
    rbt12: +rbt12.toFixed(2),
    fs12: +fs12.toFixed(2),
    fator_r: +fator_r.toFixed(4),
    fator_r_pct,
    threshold_pct: 28,
    current_annex,
    bracket: eff.bracket,
    nominal_rate_pct: eff.nominal_rate_pct,
    effective_rate_pct: eff.effective_rate_pct,
    current_month_revenue: +currentRev.toFixed(2),
    current_month_pro_labore: +currentPro.toFixed(2),
    estimated_monthly_das,
    status,
    min_pro_labore_this_month,
    steady_state_pro_labore,
    comparison: {
      anexo_iii,
      anexo_v_min_prolabore,
      monthly_savings,
      annual_savings,
      worth_switching: monthly_savings > 0,
    },
    guidance,
    records: ordered,
  };
}
