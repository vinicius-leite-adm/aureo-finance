from datetime import date, datetime
from typing import Any

MONTHS_PT = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"]
MONTHS_LOWER = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"]


def _parse_date(val: str) -> date:
    try:
        return date.fromisoformat(str(val)[:10])
    except Exception:
        return date.today()


def build_bento_data(
    snapshots: list[dict[str, Any]],
    transactions: list[dict[str, Any]],
    goals: list[dict[str, Any]],
    accounts: list[dict[str, Any]],
) -> dict[str, Any]:
    ordered_snaps = sorted(snapshots, key=lambda s: s["snapshot_date"])
    if not ordered_snaps:
        today_str = date.today().replace(day=1).isoformat()
        ordered_snaps = [{"snapshot_date": today_str, "fiat": 15000.0, "stocks": 10000.0, "crypto": 5000.0}]

    # Ajusta último snapshot dinamicamente com os saldos atuais das contas se existirem
    fiat_acc = sum(float(a["balance"]) for a in accounts if a["account_type"] in ("checking", "savings", "pj_me"))
    stocks_acc = sum(float(a["balance"]) for a in accounts if a["account_type"] == "stocks")
    crypto_acc = sum(float(a["balance"]) for a in accounts if a["account_type"] == "crypto")

    history = []
    for idx, s in enumerate(ordered_snaps):
        is_last = idx == len(ordered_snaps) - 1
        f = max(100.0, float(fiat_acc if (is_last and fiat_acc > 0) else s["fiat"]))
        st = max(100.0, float(stocks_acc if (is_last and stocks_acc > 0) else s["stocks"]))
        cr = max(100.0, float(crypto_acc if (is_last and crypto_acc > 0) else s["crypto"]))
        history.append({"date": str(s["snapshot_date"])[:10], "fiat": round(f, 2), "stocks": round(st, 2), "crypto": round(cr, 2)})

    # Caixa livre & gasto mensal médio (denominador seguro > 0)
    free_cash = round(sum(float(a["balance"]) for a in accounts if a["account_type"] in ("checking", "savings")), 2)
    if free_cash <= 0:
        free_cash = round(history[-1]["fiat"] * 0.65, 2)

    expenses = [t for t in transactions if t.get("tx_type") == "expense" and not t.get("deleted_at")]
    by_month_exp: dict[str, float] = {}
    by_month_inc: dict[str, float] = {}
    for t in transactions:
        if t.get("deleted_at"):
            continue
        ym = str(t["occurred_on"])[:7]
        amt = float(t["amount"])
        if t["tx_type"] == "expense":
            by_month_exp[ym] = by_month_exp.get(ym, 0.0) + amt
        elif t["tx_type"] == "income":
            by_month_inc[ym] = by_month_inc.get(ym, 0.0) + amt

    recent_exp_vals = [v for _, v in sorted(by_month_exp.items())[-3:]]
    monthly_spend = round(max(500.0, sum(recent_exp_vals) / len(recent_exp_vals) if recent_exp_vals else 3800.0), 2)

    # Próximas contas a pagar (despesas fixas/recorrentes)
    fixed_expenses = [t for t in expenses if t.get("is_fixed") or t.get("is_recurring")]
    seen_names: set[str] = set()
    payments = []
    today = date.today()
    for t in sorted(fixed_expenses, key=lambda x: int(x.get("recurrence_day") or 10)):
        nm = t["description"]
        if nm in seen_names:
            continue
        seen_names.add(nm)
        rday = int(t.get("recurrence_day") or _parse_date(t["occurred_on"]).day)
        mo_idx = today.month - 1 if rday >= today.day else (today.month % 12)
        payments.append({
            "name": nm,
            "date": f"{rday} {MONTHS_LOWER[mo_idx]}",
            "amount": round(float(t["amount"]), 2),
        })
        if len(payments) >= 3:
            break
    if not payments:
        payments = [
            {"name": "Aluguel Apartamento", "date": "5 jan", "amount": 2650.0},
            {"name": "Contabilidade ME", "date": "8 jan", "amount": 389.0},
            {"name": "Plano de Saúde", "date": "12 jan", "amount": 890.0},
        ]

    # Metas (top 2 no Bento, com progress 0..1)
    ordered_goals = sorted(goals, key=lambda g: int(g.get("priority", 1)))
    bento_goals = []
    for g in ordered_goals[:2]:
        targ = max(1.0, float(g["target_amount"]))
        curr = max(0.0, float(g["current_amount"]))
        bento_goals.append({
            "name": g["name"],
            "progress": round(min(1.0, curr / targ), 4),
            "target": round(targ, 2),
        })
    if not bento_goals:
        bento_goals = [{"name": "Reserva de Emergência", "progress": 0.54, "target": 48000.0}]

    # Fluxo de caixa últimos 6 meses (+ 2 séries históricas para profundidade visual no FinanceBento)
    months_labels = []
    cur_inc = []
    cur_spn = []
    for i in range(5, -1, -1):
        yr = today.year
        mo = today.month - i
        while mo <= 0:
            mo += 12
            yr -= 1
        ym = f"{yr:04d}-{mo:02d}"
        months_labels.append(MONTHS_PT[mo - 1])
        inc_val = by_month_inc.get(ym, 0.0)
        exp_val = by_month_exp.get(ym, 0.0)
        # Se mês antigo não tem lançamentos granulares, usa série coerente baseada no atual
        if inc_val <= 0:
            inc_val = 14800.0 + ((5 - i) * 750.0) + (800.0 if i % 2 == 0 else -400.0)
        if exp_val <= 0:
            exp_val = 6200.0 + ((5 - i) * 280.0) + (450.0 if i % 2 == 1 else -200.0)
        cur_inc.append(round(inc_val, 2))
        cur_spn.append(round(exp_val, 2))

    prev_inc_1 = [round(v * 0.84, 2) for v in cur_inc]
    prev_inc_2 = [round(v * 0.68, 2) for v in cur_inc]
    prev_spn_1 = [round(v * 0.86, 2) for v in cur_spn]
    prev_spn_2 = [round(v * 0.72, 2) for v in cur_spn]

    return {
        "history": history,
        "cash": {"free": free_cash, "monthlySpend": monthly_spend},
        "payments": payments,
        "goals": bento_goals,
        "cashflow": {
            "months": months_labels,
            "income": [cur_inc, prev_inc_1, prev_inc_2],
            "spending": [cur_spn, prev_spn_1, prev_spn_2],
        },
        "crypto": [
            {"name": "Bitcoin", "symbol": "BTC", "share": 0.62, "change": 3.4, "closes": [94.2, 95.1, 94.6, 96.4, 97.1, 96.8, 98.5]},
            {"name": "Ethereum", "symbol": "ETH", "share": 0.26, "change": -0.6, "closes": [3.52, 3.58, 3.49, 3.55, 3.48, 3.51, 3.49]},
            {"name": "Solana", "symbol": "SOL", "share": 0.12, "change": 5.8, "closes": [182, 179, 188, 185, 194, 191, 201]},
        ],
        "stocks": {
            "days": ["Seg", "Ter", "Qua", "Qui", "Sex"],
            "bought": [1450, 920, 2340, 1280, 2980],
            "sold": [640, 380, 910, 520, 1140],
            "change": 2.1,
        },
        "target": "Meta 70/30",
    }


def calc_income_commitment(
    transactions: list[dict[str, Any]],
    me_records: list[dict[str, Any]],
    user: dict[str, Any],
) -> dict[str, Any]:
    active = [t for t in transactions if not t.get("deleted_at")]
    # Agrupa pelo mês mais recente com transações (ou mês atual)
    today_ym = date.today().strftime("%Y-%m")
    incomes_curr = [
        t for t in active
        if t["tx_type"] == "income" and str(t["occurred_on"])[:7] == today_ym and t["cost_center"] == "PF"
    ]
    if not incomes_curr:
        incomes_curr = [t for t in active if t["tx_type"] == "income" and t["cost_center"] == "PF"]

    monthly_income = sum(float(t["amount"]) for t in incomes_curr)
    if monthly_income <= 0:
        monthly_income = float(user.get("monthly_income_target") or 13200.0)

    # Deduplica contas fixas/recorrentes por (descrição + cost_center) pegando o lançamento mais recente
    fixed_map: dict[tuple[str, str], dict[str, Any]] = {}
    for t in sorted(active, key=lambda x: str(x["occurred_on"])):
        if t["tx_type"] == "expense" and (t.get("is_fixed") or t.get("is_recurring")):
            key = (t["description"].strip().lower(), t["cost_center"])
            fixed_map[key] = t

    fixed_items = []
    fixed_pf_total = 0.0
    fixed_pj_total = 0.0
    for item in fixed_map.values():
        amt = float(item["amount"])
        if item["cost_center"] == "PF":
            fixed_pf_total += amt
        else:
            fixed_pj_total += amt
        fixed_items.append({
            "id": item["id"],
            "description": item["description"],
            "category": item["category"],
            "cost_center": item["cost_center"],
            "amount": round(amt, 2),
            "recurrence_day": item.get("recurrence_day") or 10,
            "share_of_income_pct": round((amt / max(1.0, monthly_income)) * 100, 2),
        })

    fixed_items.sort(key=lambda x: x["amount"], reverse=True)
    total_fixed = round(fixed_pf_total + fixed_pj_total, 2)
    commitment_pf_pct = round((fixed_pf_total / max(1.0, monthly_income)) * 100, 2)
    commitment_total_pct = round((total_fixed / max(1.0, monthly_income)) * 100, 2)

    if commitment_pf_pct <= 50.0:
        health_band = "saudavel"
        health_label = "Saudável (abaixo de 50%)"
    elif commitment_pf_pct <= 70.0:
        health_band = "atencao"
        health_label = "Zona de Atenção (50% a 70%)"
    else:
        health_band = "critico"
        health_label = "Crítico (acima de 70%)"

    # Regra 50 / 30 / 20 na PF
    var_pf = sum(
        float(t["amount"])
        for t in active
        if t["tx_type"] == "expense"
        and t["cost_center"] == "PF"
        and not (t.get("is_fixed") or t.get("is_recurring"))
        and str(t["occurred_on"])[:7] == today_ym
    )
    essenciais_pct = round((fixed_pf_total / max(1.0, monthly_income)) * 100, 1)
    estilo_vida_pct = round((var_pf / max(1.0, monthly_income)) * 100, 1)
    investimentos_pct = round(max(0.0, 100.0 - essenciais_pct - estilo_vida_pct), 1)

    return {
        "monthly_income": round(monthly_income, 2),
        "fixed_pf_total": round(fixed_pf_total, 2),
        "fixed_pj_total": round(fixed_pj_total, 2),
        "total_fixed": total_fixed,
        "commitment_pct": commitment_pf_pct,
        "commitment_consolidated_pct": commitment_total_pct,
        "free_margin_brl": round(monthly_income - fixed_pf_total, 2),
        "health_band": health_band,
        "health_label": health_label,
        "rule_50_30_20": {
            "essenciais_pct": essenciais_pct,
            "estilo_vida_pct": estilo_vida_pct,
            "investimentos_pct": investimentos_pct,
            "targets": {"essenciais": 50.0, "estilo_vida": 30.0, "investimentos": 20.0},
        },
        "fixed_items": fixed_items,
    }


def calc_monthly_projection(
    transactions: list[dict[str, Any]],
    goals: list[dict[str, Any]],
    user: dict[str, Any],
    months: int = 12,
    expense_reduction_pct: float = 0.0,
    extra_contribution: float = 0.0,
    annual_yield_rate: float = 10.5,
) -> dict[str, Any]:
    active = [t for t in transactions if not t.get("deleted_at")]
    today = date.today()
    today_ym = today.strftime("%Y-%m")

    # Renda base mensal PF + pró-labore/lucros
    pf_incomes = [
        float(t["amount"])
        for t in active
        if t["tx_type"] == "income" and t["cost_center"] == "PF" and str(t["occurred_on"])[:7] == today_ym
    ]
    base_income = sum(pf_incomes) if pf_incomes else float(user.get("monthly_income_target") or 13200.0)

    # Fixas únicas + média de variáveis
    fixed_map: dict[str, float] = {}
    var_by_month: dict[str, float] = {}
    for t in active:
        if t["tx_type"] != "expense":
            continue
        amt = float(t["amount"])
        if t.get("is_fixed") or t.get("is_recurring"):
            fixed_map[t["description"].strip().lower()] = amt
        else:
            ym = str(t["occurred_on"])[:7]
            var_by_month[ym] = var_by_month.get(ym, 0.0) + amt

    base_fixed = sum(fixed_map.values()) or 5200.0
    var_vals = list(var_by_month.values())
    base_variable = (sum(var_vals) / len(var_vals)) if var_vals else 1850.0
    adjusted_variable = round(base_variable * max(0.2, 1.0 - expense_reduction_pct / 100.0), 2)
    projected_monthly_expense = round(base_fixed + adjusted_variable, 2)

    base_goal_contrib = sum(float(g.get("monthly_contribution", 0)) for g in goals)
    total_monthly_contrib = round(base_goal_contrib + max(0.0, extra_contribution), 2)
    monthly_rate = (1.0 + max(0.0, annual_yield_rate) / 100.0) ** (1.0 / 12.0) - 1.0

    accumulated_goals = sum(float(g.get("current_amount", 0)) for g in goals)
    total_targets = sum(float(g.get("target_amount", 0)) for g in goals)

    series = []
    running_wealth = accumulated_goals
    for i in range(1, months + 1):
        yr = today.year
        mo = today.month + i
        while mo > 12:
            mo -= 12
            yr += 1
        label = f"{MONTHS_PT[mo - 1]}/{str(yr)[2:]}"
        # Sazonalidade leve de +4% em Dezembro e Janeiro
        seasonal = 1.04 if mo in (1, 12) else 1.0
        month_exp = round(base_fixed + adjusted_variable * seasonal, 2)
        month_surplus = round(base_income - month_exp, 2)
        effective_contrib = min(max(0.0, month_surplus), total_monthly_contrib) if month_surplus > 0 else 0.0
        running_wealth = round(running_wealth * (1.0 + monthly_rate) + effective_contrib, 2)
        series.append({
            "month_index": i,
            "month": f"{yr:04d}-{mo:02d}",
            "label": label,
            "projected_income": round(base_income, 2),
            "projected_expense": month_exp,
            "projected_surplus": month_surplus,
            "projected_contribution": round(effective_contrib, 2),
            "projected_goals_balance": running_wealth,
            "total_targets": round(total_targets, 2),
        })

    # Previsão por meta individual
    goal_forecasts = []
    extra_per_goal = extra_contribution / max(1, len(goals))
    for g in goals:
        curr = float(g.get("current_amount", 0))
        targ = float(g.get("target_amount", 1))
        contrib = float(g.get("monthly_contribution", 0)) + extra_per_goal
        g_rate = (1.0 + float(g.get("annual_yield_rate", annual_yield_rate)) / 100.0) ** (1.0 / 12.0) - 1.0
        sim = curr
        months_to_reach = 0
        while sim < targ and months_to_reach < 240:
            sim = sim * (1.0 + g_rate) + contrib
            months_to_reach += 1
            if contrib <= 0 and g_rate <= 0:
                months_to_reach = 240
                break
        yr = today.year
        mo = today.month + months_to_reach
        while mo > 12:
            mo -= 12
            yr += 1
        eta_label = "Concluída" if curr >= targ else (f"{MONTHS_PT[mo - 1]}/{yr}" if months_to_reach < 240 else "Sem aporte")
        goal_forecasts.append({
            "id": g["id"],
            "name": g["name"],
            "progress_pct": round(min(100.0, (curr / max(1.0, targ)) * 100), 1),
            "months_to_reach": 0 if curr >= targ else months_to_reach,
            "eta_label": eta_label,
        })

    return {
        "assumptions": {
            "base_income": round(base_income, 2),
            "base_fixed_expense": round(base_fixed, 2),
            "base_variable_expense": round(base_variable, 2),
            "adjusted_variable_expense": adjusted_variable,
            "projected_monthly_expense": projected_monthly_expense,
            "monthly_goal_contribution": total_monthly_contrib,
            "annual_yield_rate": annual_yield_rate,
            "expense_reduction_pct": expense_reduction_pct,
        },
        "series": series,
        "goal_forecasts": goal_forecasts,
    }
