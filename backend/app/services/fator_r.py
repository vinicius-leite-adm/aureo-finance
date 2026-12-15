from typing import Any, Optional

# Tabelas oficiais Simples Nacional (LC 123/2006)
ANEXO_III_TABLE = [
    (180_000.00, 0.0600, 0.00),
    (360_000.00, 0.1120, 9_360.00),
    (720_000.00, 0.1350, 17_640.00),
    (1_800_000.00, 0.1600, 35_640.00),
    (3_600_000.00, 0.2100, 125_640.00),
    (4_800_000.00, 0.3300, 648_000.00),
]

ANEXO_V_TABLE = [
    (180_000.00, 0.1550, 0.00),
    (360_000.00, 0.1800, 4_500.00),
    (720_000.00, 0.1950, 9_900.00),
    (1_800_000.00, 0.2050, 17_100.00),
    (3_600_000.00, 0.2300, 62_100.00),
    (4_800_000.00, 0.3050, 540_000.00),
]

INSS_CEILING = 8_157.41
INSS_RATE = 0.11
MIN_WAGE = 1_518.00

IRRF_TABLE = [
    (2_428.80, 0.000, 0.00),
    (2_826.65, 0.075, 182.16),
    (3_751.05, 0.150, 394.16),
    (4_664.68, 0.225, 675.49),
    (float("inf"), 0.275, 908.73),
]
IRRF_SIMPLIFIED_DISCOUNT = 607.20


def calc_effective_rate(rbt12: float, annex: str) -> dict[str, Any]:
    table = ANEXO_III_TABLE if annex == "III" else ANEXO_V_TABLE
    safe_rbt12 = max(1.0, float(rbt12))
    bracket_idx = len(table)
    nominal_rate, deduction = table[-1][1], table[-1][2]
    for idx, (limit, nom, ded) in enumerate(table, start=1):
        if safe_rbt12 <= limit:
            bracket_idx = idx
            nominal_rate, deduction = nom, ded
            break
    effective = max(0.0, (safe_rbt12 * nominal_rate - deduction) / safe_rbt12)
    return {
        "bracket": bracket_idx,
        "nominal_rate_pct": round(nominal_rate * 100, 2),
        "deduction_brl": round(deduction, 2),
        "effective_rate": effective,
        "effective_rate_pct": round(effective * 100, 2),
    }


def calc_inss_pro_labore(pro_labore: float) -> float:
    return round(min(max(0.0, pro_labore), INSS_CEILING) * INSS_RATE, 2)


def calc_irrf_pro_labore(pro_labore: float, inss: float) -> float:
    ded = max(inss, IRRF_SIMPLIFIED_DISCOUNT)
    base = max(0.0, pro_labore - ded)
    for limit, rate, parcel in IRRF_TABLE:
        if base <= limit:
            return round(max(0.0, base * rate - parcel), 2)
    return 0.0


def _month_tax_bundle(monthly_revenue: float, pro_labore: float, rbt12: float, annex: str) -> dict[str, Any]:
    eff = calc_effective_rate(rbt12, annex)
    das = round(monthly_revenue * eff["effective_rate"], 2)
    inss = calc_inss_pro_labore(pro_labore)
    irrf = calc_irrf_pro_labore(pro_labore, inss)
    total_tax = round(das + inss + irrf, 2)
    net_retained = round(max(0.0, monthly_revenue - total_tax), 2)
    return {
        "annex": annex,
        "effective_rate_pct": eff["effective_rate_pct"],
        "das": das,
        "inss": inss,
        "irrf": irrf,
        "total_tax": total_tax,
        "net_retained": net_retained,
        "pro_labore": round(pro_labore, 2),
    }


def analyze_fator_r(
    monthly_records: list[dict[str, Any]],
    simulated_pro_labore: Optional[float] = None,
    simulated_revenue: Optional[float] = None,
) -> dict[str, Any]:
    ordered = sorted(monthly_records, key=lambda r: r["competence_month"])
    last_12 = ordered[-12:] if ordered else []

    if not last_12:
        rbt12 = 180_000.0
        fs12 = 0.0
        current_rev = simulated_revenue if simulated_revenue is not None else 15_000.0
        current_pro = simulated_pro_labore if simulated_pro_labore is not None else MIN_WAGE
        prev_11_fs = 0.0
    else:
        working = [dict(r) for r in last_12]
        if simulated_revenue is not None:
            working[-1]["gross_revenue"] = float(simulated_revenue)
        if simulated_pro_labore is not None:
            working[-1]["pro_labore"] = float(simulated_pro_labore)
            working[-1]["payroll_charges"] = round(float(simulated_pro_labore) * INSS_RATE, 2)

        rbt12 = sum(float(r.get("gross_revenue", 0)) for r in working)
        fs12 = sum(
            float(r.get("pro_labore", 0))
            + float(r.get("payroll_employees", 0))
            + float(r.get("payroll_charges", 0))
            for r in working
        )
        current_rev = float(working[-1].get("gross_revenue", 0))
        current_pro = float(working[-1].get("pro_labore", 0))
        prev_11 = working[:-1]
        prev_11_fs = sum(
            float(r.get("pro_labore", 0))
            + float(r.get("payroll_employees", 0))
            + float(r.get("payroll_charges", 0))
            for r in prev_11
        )

    safe_rbt12 = max(1.0, rbt12)
    fator_r = fs12 / safe_rbt12
    fator_r_pct = round(fator_r * 100, 2)
    current_annex = "III" if fator_r >= 0.28 else "V"

    eff = calc_effective_rate(safe_rbt12, current_annex)
    estimated_monthly_das = round(current_rev * eff["effective_rate"], 2)

    if fator_r_pct >= 29.0:
        status = "otimo"
    elif fator_r_pct >= 28.0:
        status = "alerta_margem"
    else:
        status = "anexo_v"

    # Diferencia claramente ajuste pontual no mês (para recuperar 12M acumulados) vs regime estável mensal
    target_fs12 = safe_rbt12 * 0.281
    gap_fs = max(0.0, target_fs12 - prev_11_fs)
    min_pro_labore_this_month = round(max(MIN_WAGE, gap_fs / 1.11), 2) if gap_fs > 0 else round(current_pro, 2)
    steady_state_pro_labore = round(max(MIN_WAGE, (current_rev * 0.281) / 1.11), 2)

    scenario_actual = _month_tax_bundle(current_rev, current_pro, safe_rbt12, current_annex)
    scenario_iii_steady = _month_tax_bundle(
        current_rev,
        max(steady_state_pro_labore, current_pro if current_annex == "III" else steady_state_pro_labore),
        safe_rbt12,
        "III",
    )
    scenario_iii_adjust = _month_tax_bundle(current_rev, min_pro_labore_this_month, safe_rbt12, "III")
    scenario_v = _month_tax_bundle(current_rev, MIN_WAGE, safe_rbt12, "V")

    monthly_savings_vs_actual = round(scenario_actual["total_tax"] - scenario_iii_steady["total_tax"], 2)
    monthly_savings = round(scenario_v["total_tax"] - scenario_iii_steady["total_tax"], 2)
    annual_savings = round(monthly_savings * 12, 2)

    disclaimer = (
        "Simulação gerencial baseada na tabela referencial LC 123/2006 (FS12 ÷ RBT12 ≥ 28%). "
        "Simular parâmetros não altera lançamentos históricos. Valide alíquotas vigentes, CPP e retenções com sua contabilidade."
    )

    guidance: list[str] = []
    if current_annex == "V":
        guidance.append(
            f"Cenário atual no mês: Fator R em {fator_r_pct:.2f}% (Anexo V, alíquota efetiva {eff['effective_rate_pct']:.2f}%). Faltam {max(0.0, 28.0 - fator_r_pct):.2f} p.p. nos últimos 12 meses."
        )
        guidance.append(
            f"Ajuste pontual para fechar 12M ≥ 28,1% neste mês: R$ {min_pro_labore_this_month:,.2f} (impacto tributário total no mês: R$ {scenario_iii_adjust['total_tax']:,.2f})."
        )
        guidance.append(
            f"Cenário estável nos próximos meses: R$ {steady_state_pro_labore:,.2f}/mês (28,1% do faturamento do mês) com carga estimada de R$ {scenario_iii_steady['total_tax']:,.2f}/mês."
        )
    elif status == "alerta_margem":
        guidance.append(
            f"Margem estreita: Fator R em {fator_r_pct:.2f}% (Anexo III com folga inferior a 1 p.p. acima de 28%). Monitore novas notas fiscais antes de fechar a folha."
        )
    else:
        guidance.append(
            f"Cenário atual protegido: Fator R acumulado em {fator_r_pct:.2f}% (Anexo III, alíquota efetiva {eff['effective_rate_pct']:.2f}%)."
        )

    if monthly_savings_vs_actual > 0:
        guidance.append(
            f"Diferença estimada vs cenário atual: {monthly_savings_vs_actual:,.2f}/mês considerando DAS + INSS + IRRF no cenário estável."
        )

    return {
        "rbt12": round(rbt12, 2),
        "fs12": round(fs12, 2),
        "fator_r": round(fator_r, 4),
        "fator_r_pct": fator_r_pct,
        "threshold_pct": 28.0,
        "current_annex": current_annex,
        "bracket": eff["bracket"],
        "nominal_rate_pct": eff["nominal_rate_pct"],
        "effective_rate_pct": eff["effective_rate_pct"],
        "current_month_revenue": round(current_rev, 2),
        "current_month_pro_labore": round(current_pro, 2),
        "estimated_monthly_das": estimated_monthly_das,
        "status": status,
        "min_pro_labore_this_month": min_pro_labore_this_month,
        "steady_state_pro_labore": steady_state_pro_labore,
        "disclaimer": disclaimer,
        "comparison": {
            "current_actual": scenario_actual,
            "anexo_iii": scenario_iii_steady,
            "anexo_iii_adjust": scenario_iii_adjust,
            "anexo_v_min_prolabore": scenario_v,
            "monthly_savings_vs_actual": monthly_savings_vs_actual,
            "monthly_savings": monthly_savings,
            "annual_savings": annual_savings,
            "worth_switching": monthly_savings_vs_actual > 0 or monthly_savings > 0,
        },
        "guidance": guidance,
        "records": ordered,
    }
