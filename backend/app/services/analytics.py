import calendar
from datetime import date, timedelta
from typing import Any, Optional

from .fator_r import calc_inss_pro_labore, calc_irrf_pro_labore

MONTHS_PT = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"]
MONTHS_LOWER = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"]


def _parse_date(val: Any) -> date:
    try:
        return date.fromisoformat(str(val)[:10])
    except Exception:
        return date.today()


def _acc_scope(acc: dict[str, Any]) -> str:
    if acc.get("scope") in ("PF", "PJ_ME"):
        return acc["scope"]
    return "PJ_ME" if acc.get("account_type") == "pj_me" else "PF"


def _effective_date_str(tx: dict[str, Any]) -> str:
    return str(tx.get("due_date") or tx.get("occurred_on") or date.today().isoformat())[:10]


def build_bento_data(
    snapshots: list[dict[str, Any]],
    transactions: list[dict[str, Any]],
    goals: list[dict[str, Any]],
    accounts: list[dict[str, Any]],
    scope: str = "PF",
) -> dict[str, Any]:
    scoped_snaps = [s for s in snapshots if (s.get("scope") or "PF") == scope]
    ordered_snaps = sorted(scoped_snaps, key=lambda s: s["snapshot_date"])
    if not ordered_snaps:
        today_str = date.today().replace(day=1).isoformat()
        if scope == "PJ_ME":
            ordered_snaps = [{"snapshot_date": today_str, "fiat": 11826.0, "stocks": 4800.0, "crypto": 1200.0}]
        else:
            ordered_snaps = [{"snapshot_date": today_str, "fiat": 14250.0, "stocks": 34680.0, "crypto": 15420.0}]

    scoped_accounts = [a for a in accounts if _acc_scope(a) == scope]
    fiat_acc = sum(float(a["balance"]) for a in scoped_accounts if a["account_type"] in ("checking", "savings", "pj_me"))
    stocks_acc = sum(float(a["balance"]) for a in scoped_accounts if a["account_type"] == "stocks")
    crypto_acc = sum(float(a["balance"]) for a in scoped_accounts if a["account_type"] == "crypto")

    history = []
    for idx, s in enumerate(ordered_snaps):
        is_last = idx == len(ordered_snaps) - 1
        if is_last and scoped_accounts:
            f = max(0.0, float(fiat_acc))
            st = max(0.0, float(stocks_acc))
            cr = max(0.0, float(crypto_acc))
            # Evita ponto zerado que quebra divisão de variação no Bento
            if f + st + cr == 0:
                f = 100.0
        else:
            f = max(0.0, float(s["fiat"]))
            st = max(0.0, float(s["stocks"]))
            cr = max(0.0, float(s["crypto"]))
        history.append({"date": str(s["snapshot_date"])[:10], "fiat": round(f, 2), "stocks": round(st, 2), "crypto": round(cr, 2)})

    free_cash = round(max(0.0, fiat_acc), 2)
    if not scoped_accounts:
        free_cash = round(history[-1]["fiat"], 2)

    scoped_txs = [
        t for t in transactions
        if not t.get("deleted_at") and t.get("cost_center") == scope
    ]
    expenses = [t for t in scoped_txs if t.get("tx_type") == "expense"]

    by_month_exp: dict[str, float] = {}
    by_month_inc: dict[str, float] = {}
    for t in scoped_txs:
        ym = _effective_date_str(t)[:7]
        amt = float(t["amount"])
        if t["tx_type"] == "expense":
            by_month_exp[ym] = by_month_exp.get(ym, 0.0) + amt
        elif t["tx_type"] == "income":
            by_month_inc[ym] = by_month_inc.get(ym, 0.0) + amt

    recent_exp_vals = [v for _, v in sorted(by_month_exp.items())[-3:]]
    raw_monthly_spend = sum(recent_exp_vals) / len(recent_exp_vals) if recent_exp_vals else (2500.0 if scope == "PJ_ME" else 3800.0)
    monthly_spend = round(max(100.0, raw_monthly_spend), 2)

    # Próximas contas a pagar (prioriza pendentes futuras, depois fixas do escopo)
    today = date.today()
    pending_exp = [
        t for t in expenses
        if t.get("status", "paid") == "pending"
    ]
    payments = []
    seen_names: set[str] = set()
    for t in sorted(pending_exp, key=lambda x: _effective_date_str(x)):
        nm = t["description"]
        if nm in seen_names:
            continue
        seen_names.add(nm)
        dt = _parse_date(_effective_date_str(t))
        payments.append({
            "name": nm,
            "date": f"{dt.day} {MONTHS_LOWER[dt.month - 1]}",
            "amount": round(float(t["amount"]), 2),
        })
        if len(payments) >= 3:
            break

    if len(payments) < 3:
        fixed_expenses = [t for t in expenses if t.get("is_fixed") or t.get("is_recurring")]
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
        if scope == "PJ_ME":
            payments = [
                {"name": "DAS Simples Nacional", "date": "20 dez", "amount": 1860.0},
                {"name": "Contabilidade Digital ME", "date": "8 jan", "amount": 389.0},
                {"name": "VPS Hostinger + Cloud", "date": "14 jan", "amount": 284.5},
            ]
        else:
            payments = [
                {"name": "Aluguel Apartamento", "date": "5 jan", "amount": 2650.0},
                {"name": "Condomínio + IPTU", "date": "10 jan", "amount": 680.0},
                {"name": "Plano de Saúde", "date": "12 jan", "amount": 890.0},
            ]

    scoped_goals = [g for g in goals if (g.get("scope") or "PF") == scope]
    ordered_goals = sorted(scoped_goals, key=lambda g: int(g.get("priority", 1)))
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
        bento_goals = [
            {"name": "Capital de Giro ME" if scope == "PJ_ME" else "Reserva de Emergência", "progress": 0.5, "target": 24000.0 if scope == "PJ_ME" else 48000.0}
        ]

    months_labels = []
    cur_inc = []
    cur_spn = []
    base_inc_def = 18500.0 if scope == "PJ_ME" else 12800.0
    base_exp_def = 4200.0 if scope == "PJ_ME" else 5900.0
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
        if inc_val <= 0 and not by_month_inc:
            inc_val = base_inc_def + ((5 - i) * 650.0) + (600.0 if i % 2 == 0 else -300.0)
        elif inc_val <= 0:
            inc_val = max(500.0, (sum(by_month_inc.values()) / max(1, len(by_month_inc))) * (0.88 + i * 0.02))
        if exp_val <= 0 and not by_month_exp:
            exp_val = base_exp_def + ((5 - i) * 220.0) + (320.0 if i % 2 == 1 else -180.0)
        elif exp_val <= 0:
            exp_val = max(250.0, (sum(by_month_exp.values()) / max(1, len(by_month_exp))) * (0.9 + i * 0.015))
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
        "target": "Reserva ME" if scope == "PJ_ME" else "Meta 50/30/20",
    }


def calc_income_commitment(
    transactions: list[dict[str, Any]],
    me_records: list[dict[str, Any]],
    user: dict[str, Any],
    scope: str = "PF",
    month: Optional[str] = None,
) -> dict[str, Any]:
    active = [t for t in transactions if not t.get("deleted_at") and t.get("cost_center") == scope]
    target_ym = month or date.today().strftime("%Y-%m")

    incomes_curr = [
        t for t in active
        if t["tx_type"] == "income" and _effective_date_str(t)[:7] == target_ym
    ]
    if not incomes_curr:
        incomes_curr = [t for t in active if t["tx_type"] == "income"]

    monthly_income = sum(float(t["amount"]) for t in incomes_curr)
    if monthly_income <= 0:
        if scope == "PJ_ME":
            monthly_income = float((me_records[-1]["gross_revenue"] if me_records else 0) or user.get("pj_monthly_revenue_target") or 22000.0)
        else:
            monthly_income = float(user.get("monthly_income_target") or 13200.0)

    fixed_map: dict[tuple[str, str], dict[str, Any]] = {}
    installments_curr: list[dict[str, Any]] = []
    for t in sorted(active, key=lambda x: _effective_date_str(x)):
        if t["tx_type"] != "expense":
            continue
        itot = int(t.get("installment_total") or 1)
        if itot > 1:
            if _effective_date_str(t)[:7] == target_ym:
                installments_curr.append(t)
        elif t.get("is_fixed") or t.get("is_recurring"):
            key = (t["description"].strip().lower(), t["cost_center"])
            fixed_map[key] = t

    fixed_items = []
    fixed_total = 0.0
    for item in list(fixed_map.values()) + installments_curr:
        amt = float(item["amount"])
        fixed_total += amt
        rday = item.get("recurrence_day") or _parse_date(_effective_date_str(item)).day
        fixed_items.append({
            "id": item["id"],
            "description": item["description"],
            "category": item["category"],
            "cost_center": item["cost_center"],
            "amount": round(amt, 2),
            "recurrence_day": rday,
            "is_installment": int(item.get("installment_total") or 1) > 1,
            "share_of_income_pct": round((amt / max(1.0, monthly_income)) * 100, 2),
        })

    fixed_items.sort(key=lambda x: x["amount"], reverse=True)
    fixed_total = round(fixed_total, 2)
    commitment_pct = round((fixed_total / max(1.0, monthly_income)) * 100, 2)

    if commitment_pct <= 50.0:
        health_band = "saudavel"
        health_label = "Saudável (abaixo de 50%)"
    elif commitment_pct <= 70.0:
        health_band = "atencao"
        health_label = "Zona de Atenção (50% a 70%)"
    else:
        health_band = "critico"
        health_label = "Crítico (acima de 70%)"

    var_total = sum(
        float(t["amount"])
        for t in active
        if t["tx_type"] == "expense"
        and not (t.get("is_fixed") or t.get("is_recurring"))
        and int(t.get("installment_total") or 1) <= 1
        and _effective_date_str(t)[:7] == target_ym
    )
    essenciais_pct = round((fixed_total / max(1.0, monthly_income)) * 100, 1)
    estilo_vida_pct = round((var_total / max(1.0, monthly_income)) * 100, 1)
    investimentos_pct = round(max(0.0, 100.0 - essenciais_pct - estilo_vida_pct), 1)

    return {
        "scope": scope,
        "monthly_income": round(monthly_income, 2),
        "fixed_pf_total": fixed_total if scope == "PF" else 0.0,
        "fixed_pj_total": fixed_total if scope == "PJ_ME" else 0.0,
        "fixed_scope_total": fixed_total,
        "total_fixed": fixed_total,
        "commitment_pct": commitment_pct,
        "commitment_consolidated_pct": commitment_pct,
        "free_margin_brl": round(monthly_income - fixed_total, 2),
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
    scope: str = "PF",
) -> dict[str, Any]:
    active = [t for t in transactions if not t.get("deleted_at") and t.get("cost_center") == scope]
    scoped_goals = [g for g in goals if (g.get("scope") or "PF") == scope]
    today = date.today()
    today_ym = today.strftime("%Y-%m")

    scoped_incomes = [
        float(t["amount"])
        for t in active
        if t["tx_type"] == "income" and _effective_date_str(t)[:7] == today_ym
    ]
    if scoped_incomes:
        base_income = sum(scoped_incomes)
    elif scope == "PJ_ME":
        base_income = float(user.get("pj_monthly_revenue_target") or 22000.0)
    else:
        base_income = float(user.get("monthly_income_target") or 13200.0)

    fixed_map: dict[str, float] = {}
    var_by_month: dict[str, float] = {}
    for t in active:
        if t["tx_type"] != "expense":
            continue
        amt = float(t["amount"])
        if t.get("is_fixed") or t.get("is_recurring"):
            fixed_map[t["description"].strip().lower()] = amt
        else:
            ym = _effective_date_str(t)[:7]
            var_by_month[ym] = var_by_month.get(ym, 0.0) + amt

    base_fixed = sum(fixed_map.values()) or (1200.0 if scope == "PJ_ME" else 4400.0)
    var_vals = list(var_by_month.values())
    base_variable = (sum(var_vals) / len(var_vals)) if var_vals else (900.0 if scope == "PJ_ME" else 1600.0)
    adjusted_variable = round(base_variable * max(0.2, 1.0 - expense_reduction_pct / 100.0), 2)
    projected_monthly_expense = round(base_fixed + adjusted_variable, 2)

    base_goal_contrib = sum(float(g.get("monthly_contribution", 0)) for g in scoped_goals)
    total_monthly_contrib = round(base_goal_contrib + max(0.0, extra_contribution), 2)
    monthly_rate = (1.0 + max(0.0, annual_yield_rate) / 100.0) ** (1.0 / 12.0) - 1.0

    accumulated_goals = sum(float(g.get("current_amount", 0)) for g in scoped_goals)
    total_targets = sum(float(g.get("target_amount", 0)) for g in scoped_goals)

    series = []
    running_wealth = accumulated_goals
    for i in range(1, months + 1):
        yr = today.year
        mo = today.month + i
        while mo > 12:
            mo -= 12
            yr += 1
        label = f"{MONTHS_PT[mo - 1]}/{str(yr)[2:]}"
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

    goal_forecasts = []
    extra_per_goal = extra_contribution / max(1, len(scoped_goals))
    for g in scoped_goals:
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
        "scope": scope,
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


def calc_cashflow_live(
    transactions: list[dict[str, Any]],
    accounts: list[dict[str, Any]],
    cards: list[dict[str, Any]],
    month: str,
    scope: str = "PF",
) -> dict[str, Any]:
    today = date.today()
    today_str = today.isoformat()
    today_ym = today.strftime("%Y-%m")
    try:
        yr, mo = [int(x) for x in month.split("-")[:2]]
    except Exception:
        yr, mo = today.year, today.month
        month = today_ym
    days_in_month = calendar.monthrange(yr, mo)[1]

    liquid_accounts = [
        a for a in accounts
        if _acc_scope(a) == scope and a["account_type"] in ("checking", "savings", "pj_me")
    ]
    current_balance = round(sum(float(a["balance"]) for a in liquid_accounts), 2)

    scoped_txs = [
        t for t in transactions
        if not t.get("deleted_at") and t.get("cost_center") == scope
    ]

    month_txs = [t for t in scoped_txs if _effective_date_str(t)[:7] == month]

    realized_income = 0.0
    realized_expense = 0.0
    pending_income = 0.0
    pending_expense = 0.0
    overdue_count = 0
    overdue_amount = 0.0

    day_inflows: dict[int, float] = {d: 0.0 for d in range(1, days_in_month + 1)}
    day_outflows: dict[int, float] = {d: 0.0 for d in range(1, days_in_month + 1)}
    day_net: dict[int, float] = {d: 0.0 for d in range(1, days_in_month + 1)}
    realized_net_up_to_today = 0.0

    enriched_items = []
    for t in month_txs:
        amt = float(t["amount"])
        st = t.get("status") or "paid"
        ddt = _effective_date_str(t)
        d_obj = _parse_date(ddt)
        d_day = min(days_in_month, max(1, d_obj.day))
        is_overdue = st == "pending" and ddt < today_str

        if t["tx_type"] == "income":
            day_inflows[d_day] += amt
            day_net[d_day] += amt
            if st == "paid":
                realized_income += amt
                if ddt <= today_str:
                    realized_net_up_to_today += amt
            else:
                pending_income += amt
        elif t["tx_type"] == "expense":
            day_outflows[d_day] += amt
            day_net[d_day] -= amt
            if st == "paid":
                realized_expense += amt
                if ddt <= today_str:
                    realized_net_up_to_today -= amt
            else:
                pending_expense += amt
                if is_overdue:
                    overdue_count += 1
                    overdue_amount += amt

        enriched_items.append({
            **t,
            "due_date": ddt,
            "status": st,
            "effective_status": "overdue" if is_overdue else st,
        })

    # Reconstrução coerente do saldo diário
    if month == today_ym:
        opening_balance = round(current_balance - realized_net_up_to_today, 2)
    elif month > today_ym:
        month_start = f"{month}-01"
        pending_before = sum(
            float(t["amount"]) if t["tx_type"] == "income" else (-float(t["amount"]) if t["tx_type"] == "expense" else 0.0)
            for t in scoped_txs
            if (t.get("status") or "paid") == "pending" and _effective_date_str(t) < month_start
        )
        opening_balance = round(current_balance + pending_before, 2)
    else:
        opening_balance = round(current_balance - (realized_income - realized_expense), 2)

    daily_series = []
    running = opening_balance
    lowest_bal = running
    lowest_date = f"{month}-01"
    for d in range(1, days_in_month + 1):
        running = round(running + day_net[d], 2)
        d_str = f"{yr:04d}-{mo:02d}-{d:02d}"
        if running < lowest_bal:
            lowest_bal = running
            lowest_date = d_str
        daily_series.append({
            "day": d,
            "date": d_str,
            "label": f"{d:02d}/{mo:02d}",
            "inflow": round(day_inflows[d], 2),
            "outflow": round(day_outflows[d], 2),
            "balance": running,
            "is_projected": d_str > today_str,
        })

    # Fatura de Cartões do escopo no mês selecionado
    scoped_cards = [c for c in cards if (c.get("scope") or "PF") == scope]
    cards_summary = []
    for card in scoped_cards:
        cid = card["id"]
        c_month_txs = [
            t for t in enriched_items
            if t.get("credit_card_id") == cid and t["tx_type"] == "expense"
        ]
        statement_total = round(sum(float(t["amount"]) for t in c_month_txs), 2)
        statement_paid = round(sum(float(t["amount"]) for t in c_month_txs if t["status"] == "paid"), 2)
        statement_pending = round(sum(float(t["amount"]) for t in c_month_txs if t["status"] == "pending"), 2)
        total_committed_limit = round(
            sum(
                float(t["amount"])
                for t in scoped_txs
                if t.get("credit_card_id") == cid and t["tx_type"] == "expense" and (t.get("status") or "paid") == "pending"
            ),
            2,
        )
        lim = max(1.0, float(card["credit_limit"]))
        cards_summary.append({
            "card": card,
            "month": month,
            "statement_total": statement_total,
            "statement_paid": statement_paid,
            "statement_pending": statement_pending,
            "limit_used_brl": max(total_committed_limit, statement_pending),
            "limit_used_pct": round(min(100.0, (max(total_committed_limit, statement_pending) / lim) * 100), 1),
            "installments_count": sum(1 for t in c_month_txs if int(t.get("installment_total") or 1) > 1),
            "transactions": c_month_txs,
        })

    # Ordena: atrasados -> pendentes por data -> pagos mais recentes
    status_rank = {"overdue": 0, "pending": 1, "paid": 2}
    enriched_items.sort(key=lambda x: (status_rank.get(x["effective_status"], 2), x["due_date"]))

    projected_end_balance = daily_series[-1]["balance"] if daily_series else current_balance

    return {
        "scope": scope,
        "month": month,
        "opening_balance": opening_balance,
        "current_balance": current_balance,
        "realized_income": round(realized_income, 2),
        "realized_expense": round(realized_expense, 2),
        "pending_income": round(pending_income, 2),
        "pending_expense": round(pending_expense, 2),
        "overdue_count": overdue_count,
        "overdue_amount": round(overdue_amount, 2),
        "projected_end_balance": round(projected_end_balance, 2),
        "lowest_projected_balance": round(lowest_bal, 2),
        "lowest_balance_date": lowest_date,
        "negative_risk": lowest_bal < 0,
        "daily_series": daily_series,
        "cards_summary": cards_summary,
        "items": enriched_items,
    }


def calc_category_budgets(
    transactions: list[dict[str, Any]],
    budgets: list[dict[str, Any]],
    month: str,
    scope: str = "PF",
) -> dict[str, Any]:
    today = date.today()
    today_ym = today.strftime("%Y-%m")
    try:
        yr, mo = [int(x) for x in month.split("-")[:2]]
    except Exception:
        yr, mo = today.year, today.month
        month = today_ym
    days_in_month = calendar.monthrange(yr, mo)[1]
    if month < today_ym:
        day_of_month = days_in_month
    elif month > today_ym:
        day_of_month = 1
    else:
        day_of_month = min(days_in_month, today.day)

    month_elapsed_pct = round((day_of_month / max(1, days_in_month)) * 100, 1)

    spent_by_cat: dict[str, float] = {}
    for t in transactions:
        if t.get("deleted_at") or t.get("cost_center") != scope or t.get("tx_type") != "expense":
            continue
        if _effective_date_str(t)[:7] != month:
            continue
        cat = t["category"]
        spent_by_cat[cat] = spent_by_cat.get(cat, 0.0) + float(t["amount"])

    scoped_budgets = [b for b in budgets if (b.get("scope") or "PF") == scope]
    items = []
    budgeted_cats: set[str] = set()
    total_limit = 0.0
    total_spent = 0.0

    for b in scoped_budgets:
        cat = b["category"]
        budgeted_cats.add(cat)
        limit = max(1.0, float(b["monthly_limit"]))
        spent = round(spent_by_cat.get(cat, 0.0), 2)
        total_limit += limit
        total_spent += spent
        used_pct = round((spent / limit) * 100, 1)
        remaining = round(limit - spent, 2)
        elapsed_frac = max(0.05, month_elapsed_pct / 100.0)
        projected_end = round(spent / elapsed_frac, 2) if month == today_ym else spent
        pace_ratio = round((used_pct / max(1.0, month_elapsed_pct)), 2)

        if used_pct >= 100.0:
            b_status = "estourado"
        elif month == today_ym and month_elapsed_pct >= 12.0 and used_pct > (month_elapsed_pct + 12.0):
            b_status = "acelerado"
        else:
            b_status = "no_ritmo"

        items.append({
            "id": b["id"],
            "scope": scope,
            "category": cat,
            "monthly_limit": round(limit, 2),
            "spent": spent,
            "remaining": remaining,
            "used_pct": used_pct,
            "pace_ratio": pace_ratio,
            "projected_month_end": projected_end,
            "status": b_status,
        })

    items.sort(key=lambda x: x["used_pct"], reverse=True)
    unbudgeted = [
        {"category": cat, "spent": round(val, 2)}
        for cat, val in sorted(spent_by_cat.items(), key=lambda kv: kv[1], reverse=True)
        if cat not in budgeted_cats and val > 0
    ]

    return {
        "scope": scope,
        "month": month,
        "day_of_month": day_of_month,
        "days_in_month": days_in_month,
        "month_elapsed_pct": month_elapsed_pct,
        "total_limit": round(total_limit, 2),
        "total_spent": round(total_spent, 2),
        "items": items,
        "unbudgeted_categories": unbudgeted,
    }


def calc_emergency_fund(
    transactions: list[dict[str, Any]],
    goals: list[dict[str, Any]],
    accounts: list[dict[str, Any]],
    user: dict[str, Any],
    scope: str = "PF",
) -> dict[str, Any]:
    target_months = int(
        (user.get("emergency_months_pf") or 6) if scope == "PF" else (user.get("emergency_months_pj") or 4)
    )
    active = [t for t in transactions if not t.get("deleted_at") and t.get("cost_center") == scope and t.get("tx_type") == "expense"]

    fixed_map: dict[str, float] = {}
    for t in active:
        if t.get("is_fixed") or t.get("is_recurring"):
            fixed_map[t["description"].strip().lower()] = float(t["amount"])

    monthly_essential = sum(fixed_map.values())
    if monthly_essential <= 0:
        by_mo: dict[str, float] = {}
        for t in active:
            ym = _effective_date_str(t)[:7]
            by_mo[ym] = by_mo.get(ym, 0.0) + float(t["amount"])
        vals = list(by_mo.values())[-3:]
        monthly_essential = (sum(vals) / len(vals)) if vals else (2500.0 if scope == "PJ_ME" else 4400.0)

    scoped_goals = [g for g in goals if (g.get("scope") or "PF") == scope]
    emerg_goal = next((g for g in scoped_goals if g.get("is_emergency_fund")), None)

    if emerg_goal:
        current_amount = float(emerg_goal.get("current_amount") or 0.0)
        goal_target = float(emerg_goal.get("target_amount") or 0.0)
    else:
        current_amount = sum(
            float(a["balance"]) for a in accounts
            if _acc_scope(a) == scope and a["account_type"] in ("checking", "savings", "pj_me")
        )
        goal_target = 0.0

    recommended_target = round(monthly_essential * target_months, 2)
    effective_target = goal_target if goal_target > 0 else recommended_target
    months_covered = round(current_amount / max(1.0, monthly_essential), 1)
    progress_pct = round(min(100.0, (current_amount / max(1.0, effective_target)) * 100), 1)
    gap_brl = round(max(0.0, effective_target - current_amount), 2)

    return {
        "scope": scope,
        "monthly_essential_cost": round(monthly_essential, 2),
        "target_months": target_months,
        "recommended_target": recommended_target,
        "effective_target": round(effective_target, 2),
        "current_amount": round(current_amount, 2),
        "months_covered": months_covered,
        "progress_pct": progress_pct,
        "gap_brl": gap_brl,
        "goal": emerg_goal,
    }


def calc_pj_dre_and_tax_provision(
    transactions: list[dict[str, Any]],
    me_records: list[dict[str, Any]],
    fator_r: dict[str, Any],
    accounts: list[dict[str, Any]],
    month: str,
) -> dict[str, Any]:
    pj_txs = [
        t for t in transactions
        if not t.get("deleted_at") and t.get("cost_center") == "PJ_ME" and _effective_date_str(t)[:7] == month
    ]
    realized_rev = sum(float(t["amount"]) for t in pj_txs if t["tx_type"] == "income" and (t.get("status") or "paid") == "paid")
    pending_rev = sum(float(t["amount"]) for t in pj_txs if t["tx_type"] == "income" and (t.get("status") or "paid") == "pending")
    tx_gross = realized_rev + pending_rev

    rec_for_month = next((r for r in me_records if r["competence_month"] == month), None)
    if tx_gross > 0:
        gross_revenue = tx_gross
    elif rec_for_month:
        gross_revenue = float(rec_for_month.get("gross_revenue") or 0.0)
        realized_rev = gross_revenue
    else:
        gross_revenue = float(fator_r.get("current_month_revenue") or 0.0)
        realized_rev = gross_revenue

    pro_labore = float(
        (rec_for_month.get("pro_labore") if rec_for_month else None)
        or fator_r.get("current_month_pro_labore")
        or 0.0
    )

    eff_rate_pct = float(fator_r.get("effective_rate_pct") or 15.5)
    das_provision = round(gross_revenue * (eff_rate_pct / 100.0), 2)
    inss_provision = calc_inss_pro_labore(pro_labore)
    irrf_provision = calc_irrf_pro_labore(pro_labore, inss_provision)
    total_tax_provision = round(das_provision + inss_provision + irrf_provision, 2)

    operating_expenses_pj = 0.0
    deductible_expenses_pj = 0.0
    for t in pj_txs:
        if t["tx_type"] != "expense":
            continue
        desc_l = t["description"].lower()
        # Evita contar DAS previsto/pago junto da provisão tributária e exclui retiradas/pró-labore transferidos
        if desc_l.startswith("das ") or "simples nacional" in desc_l:
            continue
        if t.get("category") in ("Pró-Labore", "Distribuição de Lucros"):
            continue
        amt = float(t["amount"])
        operating_expenses_pj += amt
        if t.get("is_deductible_me"):
            deductible_expenses_pj += amt

    operating_expenses_pj = round(operating_expenses_pj, 2)
    deductible_expenses_pj = round(deductible_expenses_pj, 2)
    distributable_profit = round(gross_revenue - operating_expenses_pj - pro_labore - total_tax_provision, 2)

    pj_cash_balance = round(
        sum(float(a["balance"]) for a in accounts if _acc_scope(a) == "PJ_ME"),
        2,
    )
    free_cash_after_taxes = round(pj_cash_balance - total_tax_provision, 2)

    return {
        "month": month,
        "current_annex": fator_r.get("current_annex", "V"),
        "effective_das_rate_pct": round(eff_rate_pct, 2),
        "gross_revenue": round(gross_revenue, 2),
        "realized_revenue": round(realized_rev, 2),
        "pending_revenue": round(pending_rev, 2),
        "das_provision": das_provision,
        "pro_labore": round(pro_labore, 2),
        "inss_provision": inss_provision,
        "irrf_provision": irrf_provision,
        "total_tax_provision": total_tax_provision,
        "operating_expenses_pj": operating_expenses_pj,
        "deductible_expenses_pj": deductible_expenses_pj,
        "distributable_profit": distributable_profit,
        "pj_cash_balance": pj_cash_balance,
        "free_cash_after_taxes": free_cash_after_taxes,
        "tax_coverage_ok": free_cash_after_taxes >= 0,
    }
