import calendar
from datetime import date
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


def _paid_date_str(tx: dict[str, Any]) -> str:
    return str(tx.get("paid_on") or tx.get("occurred_on") or _effective_date_str(tx))[:10]


def _add_months_date(d: date, delta_months: int) -> date:
    total = (d.year * 12 + (d.month - 1)) + delta_months
    yr = total // 12
    mo = (total % 12) + 1
    max_d = calendar.monthrange(yr, mo)[1]
    return date(yr, mo, min(d.day, max_d))


def compute_card_due_date(purchase_date: Any, closing_day: int, due_day: int) -> tuple[date, str]:
    """Regra brasileira padrão de cartão: compra no dia ou após o fechamento cai no próximo ciclo."""
    d_obj = purchase_date if isinstance(purchase_date, date) else _parse_date(purchase_date)
    c_day = max(1, min(28, int(closing_day)))
    d_day = max(1, min(28, int(due_day)))
    cycle_base = d_obj.replace(day=1)
    if d_obj.day >= c_day:
        cycle_base = _add_months_date(cycle_base, 1)
    due_base = _add_months_date(cycle_base, 1) if d_day <= c_day else cycle_base
    max_d = calendar.monthrange(due_base.year, due_base.month)[1]
    due_dt = date(due_base.year, due_base.month, min(d_day, max_d))
    return due_dt, f"{due_dt.year:04d}-{due_dt.month:02d}"


def split_installments_cents(total: float, n: int) -> list[float]:
    """Divide exatamente em centavos inteiros evitando diferença de arredondamento."""
    safe_n = max(1, int(n))
    total_cents = int(round(float(total) * 100))
    base_cents, rem_cents = divmod(total_cents, safe_n)
    parcels: list[float] = []
    for idx in range(safe_n):
        c = base_cents + (1 if idx >= safe_n - rem_cents else 0)
        parcels.append(round(c / 100.0, 2))
    return parcels


def build_bento_data(
    snapshots: list[dict[str, Any]],
    transactions: list[dict[str, Any]],
    goals: list[dict[str, Any]],
    accounts: list[dict[str, Any]],
    scope: str = "PF",
    month: Optional[str] = None,
) -> dict[str, Any]:
    today = date.today()
    target_month = month or today.strftime("%Y-%m")
    scoped_snaps = [s for s in snapshots if (s.get("scope") or "PF") == scope]
    ordered_snaps = sorted(scoped_snaps, key=lambda s: s["snapshot_date"])

    scoped_accounts = [a for a in accounts if _acc_scope(a) == scope]
    fiat_acc = sum(float(a["balance"]) for a in scoped_accounts if a["account_type"] in ("checking", "savings", "pj_me"))
    stocks_acc = sum(float(a["balance"]) for a in scoped_accounts if a["account_type"] == "stocks")
    crypto_acc = sum(float(a["balance"]) for a in scoped_accounts if a["account_type"] == "crypto")
    has_investments = stocks_acc > 0 or crypto_acc > 0

    if not ordered_snaps:
        today_str = today.replace(day=1).isoformat()
        ordered_snaps = [{"snapshot_date": today_str, "fiat": max(0.0, fiat_acc), "stocks": max(0.0, stocks_acc), "crypto": max(0.0, crypto_acc)}]

    history = []
    for idx, s in enumerate(ordered_snaps):
        is_last = idx == len(ordered_snaps) - 1
        if is_last and scoped_accounts:
            f = max(0.0, float(fiat_acc))
            st = max(0.0, float(stocks_acc))
            cr = max(0.0, float(crypto_acc))
        else:
            f = max(0.0, float(s["fiat"]))
            st = max(0.0, float(s["stocks"])) if has_investments else 0.0
            cr = max(0.0, float(s["crypto"])) if has_investments else 0.0
        history.append({"date": str(s["snapshot_date"])[:10], "fiat": round(f, 2), "stocks": round(st, 2), "crypto": round(cr, 2)})

    free_cash = round(max(0.0, fiat_acc), 2)

    scoped_txs = [t for t in transactions if not t.get("deleted_at") and t.get("cost_center") == scope]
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
    monthly_spend = round(sum(recent_exp_vals) / len(recent_exp_vals), 2) if recent_exp_vals else 0.0

    # Contas a pagar estritamente dentro de target_month (soma total ANTES de truncar para 3 itens!)
    month_pending_exp = [
        t for t in expenses
        if (t.get("status") or "paid") == "pending" and _effective_date_str(t)[:7] == target_month
    ]
    month_pending_sorted = sorted(month_pending_exp, key=lambda x: _effective_date_str(x))
    payments_all_count = len(month_pending_sorted)
    payments_all_total = round(sum(float(t["amount"]) for t in month_pending_sorted), 2)

    payments = []
    for t in month_pending_sorted[:3]:
        dt = _parse_date(_effective_date_str(t))
        payments.append({
            "name": t["description"],
            "date": f"{dt.day} {MONTHS_LOWER[dt.month - 1]}",
            "amount": round(float(t["amount"]), 2),
        })

    scoped_goals = [g for g in goals if (g.get("scope") or "PF") == scope]
    ordered_goals = sorted(scoped_goals, key=lambda g: (0 if g.get("is_emergency_fund") else 1, int(g.get("priority", 1))))
    bento_goals = []
    for g in ordered_goals[:2]:
        targ = max(1.0, float(g["target_amount"]))
        curr = max(0.0, float(g["current_amount"]))
        bento_goals.append({
            "name": g["name"],
            "progress": round(min(1.0, curr / targ), 4),
            "target": round(targ, 2),
        })

    months_labels = []
    cur_inc = []
    cur_spn = []
    for i in range(5, -1, -1):
        dt = _add_months_date(today.replace(day=1), -i)
        ym = f"{dt.year:04d}-{dt.month:02d}"
        months_labels.append(MONTHS_PT[dt.month - 1])
        cur_inc.append(round(by_month_inc.get(ym, 0.0), 2))
        cur_spn.append(round(by_month_exp.get(ym, 0.0), 2))

    # Sem inventar séries históricas artificiais quando não houver dados anteriores
    empty_series = [0.0] * 6

    crypto_list = (
        [
            {"name": "Bitcoin", "symbol": "BTC", "share": 0.62, "change": 3.4, "closes": [94.2, 95.1, 94.6, 96.4, 97.1, 96.8, 98.5]},
            {"name": "Ethereum", "symbol": "ETH", "share": 0.26, "change": -0.6, "closes": [3.52, 3.58, 3.49, 3.55, 3.48, 3.51, 3.49]},
            {"name": "Solana", "symbol": "SOL", "share": 0.12, "change": 5.8, "closes": [182, 179, 188, 185, 194, 191, 201]},
        ]
        if crypto_acc > 0
        else []
    )
    stocks_block = (
        {
            "days": ["Seg", "Ter", "Qua", "Qui", "Sex"],
            "bought": [1450, 920, 2340, 1280, 2980],
            "sold": [640, 380, 910, 520, 1140],
            "change": 2.1,
        }
        if stocks_acc > 0
        else {"days": [], "bought": [], "sold": [], "change": 0.0}
    )

    return {
        "history": history,
        "has_investments": has_investments,
        "cash": {"free": free_cash, "monthlySpend": monthly_spend},
        "payments": payments,
        "payments_all_count": payments_all_count,
        "payments_all_total": payments_all_total,
        "goals": bento_goals,
        "cashflow": {
            "months": months_labels,
            "income": [cur_inc, empty_series, empty_series],
            "spending": [cur_spn, empty_series, empty_series],
        },
        "crypto": crypto_list,
        "stocks": stocks_block,
        "target": "",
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
    monthly_income = sum(float(t["amount"]) for t in incomes_curr)
    income_is_estimated = False
    if monthly_income <= 0:
        income_is_estimated = True
        if scope == "PJ_ME":
            monthly_income = float(user.get("pj_monthly_revenue_target") or 0.0)
        else:
            monthly_income = float(user.get("monthly_income_target") or 0.0)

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
            "share_of_income_pct": round((amt / monthly_income) * 100, 2) if monthly_income > 0 else 0.0,
        })

    fixed_items.sort(key=lambda x: x["amount"], reverse=True)
    fixed_total = round(fixed_total, 2)
    commitment_pct = round((fixed_total / monthly_income) * 100, 2) if monthly_income > 0 else (100.0 if fixed_total > 0 else 0.0)

    if monthly_income <= 0 and fixed_total > 0:
        health_band = "critico"
        health_label = "Sem receita registrada no período"
    elif commitment_pct <= 50.0:
        health_band = "saudavel"
        health_label = "Saudável (abaixo de 50%)"
    elif commitment_pct <= 70.0:
        health_band = "atencao"
        health_label = "Zona de atenção (50% a 70%)"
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
    if monthly_income > 0:
        essenciais_pct = round((fixed_total / monthly_income) * 100, 1)
        estilo_vida_pct = round((var_total / monthly_income) * 100, 1)
        investimentos_pct = round(max(0.0, 100.0 - essenciais_pct - estilo_vida_pct), 1)
    else:
        essenciais_pct = 0.0
        estilo_vida_pct = 0.0
        investimentos_pct = 0.0

    return {
        "scope": scope,
        "month": target_ym,
        "monthly_income": round(monthly_income, 2),
        "income_is_estimated": income_is_estimated,
        "fixed_pf_total": fixed_total if scope == "PF" else 0.0,
        "fixed_pj_total": fixed_total if scope == "PJ_ME" else 0.0,
        "fixed_scope_total": fixed_total,
        "total_fixed": fixed_total,
        "commitment_pct": commitment_pct,
        "commitment_consolidated_pct": commitment_pct,
        "free_margin_brl": round(monthly_income - fixed_total, 2),
        "potential_savings_brl": round(max(0.0, monthly_income - fixed_total - var_total), 2),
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
        base_income = float(user.get("pj_monthly_revenue_target") or 0.0)
    else:
        base_income = float(user.get("monthly_income_target") or 0.0)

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

    base_fixed = sum(fixed_map.values())
    var_vals = list(var_by_month.values())
    base_variable = (sum(var_vals) / len(var_vals)) if var_vals else 0.0
    adjusted_variable = round(base_variable * max(0.2, 1.0 - expense_reduction_pct / 100.0), 2)
    projected_monthly_expense = round(base_fixed + adjusted_variable, 2)

    base_goal_contrib = sum(
        float(g.get("monthly_contribution", 0))
        for g in scoped_goals
        if (g.get("funding_mode") or "reserved") != "tracking"
    )
    total_monthly_contrib = round(base_goal_contrib + max(0.0, extra_contribution), 2)
    monthly_rate = (1.0 + max(0.0, annual_yield_rate) / 100.0) ** (1.0 / 12.0) - 1.0

    accumulated_goals = sum(float(g.get("current_amount", 0)) for g in scoped_goals)
    total_targets = sum(float(g.get("target_amount", 0)) for g in scoped_goals)

    series = []
    running_wealth = accumulated_goals
    for i in range(1, months + 1):
        dt = _add_months_date(today.replace(day=1), i)
        label = f"{MONTHS_PT[dt.month - 1]}/{str(dt.year)[2:]}"
        seasonal = 1.04 if dt.month in (1, 12) else 1.0
        month_exp = round(base_fixed + adjusted_variable * seasonal, 2)
        month_surplus = round(base_income - month_exp, 2)
        effective_contrib = min(max(0.0, month_surplus), total_monthly_contrib) if month_surplus > 0 else 0.0
        running_wealth = round(running_wealth * (1.0 + monthly_rate) + effective_contrib, 2)
        series.append({
            "month_index": i,
            "month": f"{dt.year:04d}-{dt.month:02d}",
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
        dt_eta = _add_months_date(today.replace(day=1), months_to_reach)
        eta_label = "Concluída" if curr >= targ else (f"{MONTHS_PT[dt_eta.month - 1]}/{dt_eta.year}" if months_to_reach < 240 else "Sem aporte")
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
    reserved_liquid_total: float = 0.0,
    unspent_essential_budget: float = 0.0,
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
    month_start = f"{yr:04d}-{mo:02d}-01"
    month_end = f"{yr:04d}-{mo:02d}-{days_in_month:02d}"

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

    enriched_items = []
    unidentified_card_items = []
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
            else:
                pending_income += amt
        elif t["tx_type"] == "expense":
            day_outflows[d_day] += amt
            day_net[d_day] -= amt
            if st == "paid":
                realized_expense += amt
            else:
                pending_expense += amt
                if is_overdue:
                    overdue_count += 1
                    overdue_amount += amt

        if t.get("payment_method") == "cartao_credito" and not t.get("credit_card_id"):
            unidentified_card_items.append(t["id"])

        enriched_items.append({
            **t,
            "due_date": ddt,
            "status": st,
            "effective_status": "overdue" if is_overdue else st,
        })

    # Reconstrução cronológica exata: fechamento de novembro === abertura de dezembro
    is_closed_month = month < today_ym
    is_future_month = month > today_ym
    has_historical_gaps = False

    if month == today_ym:
        net_realized_up_to_today = 0.0
        for t in month_txs:
            if (t.get("status") or "paid") == "paid" and _paid_date_str(t) <= today_str:
                amt = float(t["amount"])
                if t["tx_type"] == "income":
                    net_realized_up_to_today += amt
                elif t["tx_type"] == "expense":
                    net_realized_up_to_today -= amt
        opening_balance = round(current_balance - net_realized_up_to_today, 2)
    elif is_closed_month:
        # Subtrai movimentos realizados estritamente APÓS o fim deste mês até hoje
        net_after_month_end = 0.0
        for t in scoped_txs:
            if (t.get("status") or "paid") != "paid":
                continue
            pdt = _paid_date_str(t)
            if month_end < pdt <= today_str:
                amt = float(t["amount"])
                if t["tx_type"] == "income":
                    net_after_month_end += amt
                elif t["tx_type"] == "expense":
                    net_after_month_end -= amt
        closing_balance = round(current_balance - net_after_month_end, 2)
        opening_balance = round(closing_balance - (realized_income - realized_expense), 2)
        if not month_txs:
            has_historical_gaps = True
    else:
        # Mês futuro: carrega saldo atual + pendências entre hoje e início deste mês
        pending_before_month = sum(
            float(t["amount"]) if t["tx_type"] == "income" else (-float(t["amount"]) if t["tx_type"] == "expense" else 0.0)
            for t in scoped_txs
            if (t.get("status") or "paid") == "pending" and _effective_date_str(t) < month_start
        )
        opening_balance = round(current_balance + pending_before_month, 2)

    daily_series = []
    running = opening_balance
    lowest_future_bal: Optional[float] = None
    lowest_future_date = month_start

    for d in range(1, days_in_month + 1):
        running = round(running + day_net[d], 2)
        d_str = f"{yr:04d}-{mo:02d}-{d:02d}"
        is_proj = d_str > today_str
        if not is_closed_month and d_str >= today_str:
            if lowest_future_bal is None or running < lowest_future_bal:
                lowest_future_bal = running
                lowest_future_date = d_str
        daily_series.append({
            "day": d,
            "date": d_str,
            "label": f"{d:02d}/{mo:02d}",
            "inflow": round(day_inflows[d], 2),
            "outflow": round(day_outflows[d], 2),
            "balance": running,
            "is_projected": is_proj,
        })

    if lowest_future_bal is None:
        lowest_future_bal = daily_series[-1]["balance"] if daily_series else current_balance
        lowest_future_date = daily_series[-1]["date"] if daily_series else month_end

    projected_end_balance = daily_series[-1]["balance"] if daily_series else current_balance
    if month == today_ym:
        projected_end_balance = round(current_balance + pending_income - pending_expense, 2)
    projected_without_pending_income = round(projected_end_balance - pending_income, 2)
    negative_risk = (not is_closed_month) and (lowest_future_bal < 0)

    # Pendentes de meses posteriores (nunca misturados ao saldo do mês atual!)
    future_after_month_exp = [
        t for t in scoped_txs
        if t["tx_type"] == "expense" and (t.get("status") or "paid") == "pending" and _effective_date_str(t) > month_end
    ]
    pending_future_months_expense = round(sum(float(t["amount"]) for t in future_after_month_exp), 2)
    pending_future_months_count = len(future_after_month_exp)

    # Cartões de Crédito do escopo no mês selecionado
    scoped_cards = [c for c in cards if (c.get("scope") or "PF") == scope]
    cards_summary = []
    for card in scoped_cards:
        cid = card["id"]
        c_month_txs = [t for t in enriched_items if t.get("credit_card_id") == cid and t["tx_type"] == "expense"]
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

    status_rank = {"overdue": 0, "pending": 1, "paid": 2}
    enriched_items.sort(key=lambda x: (status_rank.get(x["effective_status"], 2), x["due_date"]))

    next_pending = next(
        (it for it in enriched_items if it["tx_type"] == "expense" and it["status"] == "pending"),
        None,
    )
    next_action = (
        {
            "id": next_pending["id"],
            "tx_type": next_pending.get("tx_type", "expense"),
            "title": "Conta em atraso" if next_pending["effective_status"] == "overdue" else "Próximo vencimento",
            "detail": f"{next_pending['description']} · venc. {next_pending['due_date'][8:10]}/{next_pending['due_date'][5:7]}",
            "severity": "danger" if next_pending["effective_status"] == "overdue" else "warning",
            "amount": round(float(next_pending["amount"]), 2),
            "due_date": next_pending["due_date"],
        }
        if next_pending
        else None
    )

    safe_to_spend_val = round(current_balance - pending_expense - reserved_liquid_total - unspent_essential_budget, 2)
    safe_to_spend_detail = {
        "amount": safe_to_spend_val,
        "is_deficit": safe_to_spend_val < 0,
        "current_balance": current_balance,
        "pending_expense": round(pending_expense, 2),
        "reserved_liquid": round(reserved_liquid_total, 2),
        "unspent_essential_budget": round(unspent_essential_budget, 2),
        "formula": "Saldo líquido em conta − Contas a pagar no mês − Valores protegidos em reserva − Orçamento essencial restante",
    }

    return {
        "scope": scope,
        "month": month,
        "is_closed_month": is_closed_month,
        "has_historical_gaps": has_historical_gaps,
        "opening_balance": opening_balance,
        "current_balance": current_balance,
        "realized_income": round(realized_income, 2),
        "realized_expense": round(realized_expense, 2),
        "pending_income": round(pending_income, 2),
        "pending_expense": round(pending_expense, 2),
        "pending_future_months_expense": pending_future_months_expense,
        "pending_future_months_amount": pending_future_months_expense,
        "pending_future_months_count": pending_future_months_count,
        "overdue_count": overdue_count,
        "overdue_amount": round(overdue_amount, 2),
        "projected_end_balance": projected_end_balance,
        "projected_without_pending_income": projected_without_pending_income,
        "lowest_projected_balance": round(lowest_future_bal, 2),
        "lowest_balance_date": lowest_future_date,
        "negative_risk": negative_risk,
        "next_action": next_action,
        "safe_to_spend": safe_to_spend_val,
        "safe_to_spend_detail": safe_to_spend_detail,
        "reserved_liquid_total": round(reserved_liquid_total, 2),
        "unspent_essential_budget": round(unspent_essential_budget, 2),
        "unidentified_card_count": len(unidentified_card_items),
        "calc_memory": {
            "accounts_count": len(liquid_accounts),
            "accounts_names": [a["name"] for a in liquid_accounts],
            "month_start": month_start,
            "month_end": month_end,
            "formula": "Abertura + Realizado + Previsto (Pendente no mês) = Fechamento previsto",
        },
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

    cat_stats: dict[str, dict[str, float]] = {}
    for t in transactions:
        if t.get("deleted_at") or t.get("cost_center") != scope or t.get("tx_type") != "expense":
            continue
        if _effective_date_str(t)[:7] != month:
            continue
        cat = t["category"]
        bucket = cat_stats.setdefault(cat, {"fixed_paid": 0.0, "fixed_pending": 0.0, "var_paid": 0.0, "var_pending": 0.0})
        amt = float(t["amount"])
        is_committed_schedule = bool(t.get("is_fixed") or t.get("is_recurring") or int(t.get("installment_total") or 1) > 1)
        is_paid = (t.get("status") or "paid") == "paid"
        if is_committed_schedule:
            bucket["fixed_paid" if is_paid else "fixed_pending"] += amt
        else:
            bucket["var_paid" if is_paid else "var_pending"] += amt

    scoped_budgets = [b for b in budgets if (b.get("scope") or "PF") == scope]
    essential_cats = {
        "moradia",
        "alimentação",
        "alimentacao",
        "saúde",
        "saude",
        "transporte",
        "utilidades",
        "contabilidade & tributos",
        "software & cloud",
    }
    items = []
    budgeted_cats: set[str] = set()
    total_limit = 0.0
    total_spent = 0.0
    total_fixed_committed = 0.0
    total_var_spent = 0.0
    total_projected = 0.0
    unspent_essential_budget = 0.0

    for b in scoped_budgets:
        cat = b["category"]
        budgeted_cats.add(cat)
        limit = max(1.0, float(b["monthly_limit"]))
        st = cat_stats.get(cat, {"fixed_paid": 0.0, "fixed_pending": 0.0, "var_paid": 0.0, "var_pending": 0.0})

        already_paid = round(st["fixed_paid"] + st["var_paid"], 2)
        committed_pending = round(st["fixed_pending"] + st["var_pending"], 2)
        spent = round(already_paid + committed_pending, 2)
        fixed_total_cat = round(st["fixed_paid"] + st["fixed_pending"], 2)
        var_total_cat = round(st["var_paid"] + st["var_pending"], 2)
        is_fixed_heavy = fixed_total_cat > 0 and fixed_total_cat >= var_total_cat

        total_limit += limit
        total_spent += spent
        total_fixed_committed += fixed_total_cat
        total_var_spent += var_total_cat
        used_pct = round((spent / limit) * 100, 1)
        remaining = round(limit - spent, 2)
        if cat.strip().lower() in essential_cats:
            unspent_essential_budget += max(0.0, limit - spent)

        # NUNCA extrapolar fixas/parcelas! Apenas parcela variável no mês corrente após o dia 5.
        low_confidence = False
        if month == today_ym and st["var_paid"] > 0:
            if day_of_month < 5:
                low_confidence = True
                projected_var_paid = st["var_paid"]
            else:
                elapsed_frac = max(0.05, day_of_month / days_in_month)
                projected_var_paid = st["var_paid"] / elapsed_frac
        else:
            projected_var_paid = st["var_paid"]

        projected_end = round(st["fixed_paid"] + st["fixed_pending"] + st["var_pending"] + projected_var_paid, 2)
        total_projected += projected_end
        projected_excess_brl = round(max(0.0, projected_end - limit), 2)
        pace_ratio = round((used_pct / max(1.0, month_elapsed_pct)), 2)

        if spent > limit:
            b_status = "estourado"
        elif month == today_ym and projected_end > limit:
            b_status = "acelerado"
        else:
            b_status = "no_ritmo"

        items.append({
            "id": b["id"],
            "scope": scope,
            "category": cat,
            "monthly_limit": round(limit, 2),
            "already_paid": already_paid,
            "committed_pending": committed_pending,
            "spent": spent,
            "remaining": remaining,
            "used_pct": used_pct,
            "pace_ratio": pace_ratio,
            "projected_month_end": projected_end,
            "projected_excess_brl": projected_excess_brl,
            "low_confidence": low_confidence,
            "is_fixed_heavy": is_fixed_heavy,
            "status": b_status,
        })

    items.sort(key=lambda x: x["used_pct"], reverse=True)
    unbudgeted = [
        {"category": cat, "spent": round(sum(v.values()), 2)}
        for cat, v in sorted(cat_stats.items(), key=lambda kv: sum(kv[1].values()), reverse=True)
        if cat not in budgeted_cats and sum(v.values()) > 0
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
        "summary": {
            "fixed_committed": round(total_fixed_committed, 2),
            "variable_spent": round(total_var_spent, 2),
            "unspent_essential_budget": round(unspent_essential_budget, 2),
            "projected_total": round(total_projected, 2),
        },
    }


def calc_emergency_fund(
    transactions: list[dict[str, Any]],
    goals: list[dict[str, Any]],
    accounts: list[dict[str, Any]],
    me_records: list[dict[str, Any]],
    user: dict[str, Any],
    scope: str = "PF",
) -> dict[str, Any]:
    target_months = int((user.get("emergency_months_pf") or 6) if scope == "PF" else (user.get("emergency_months_pj") or 4))
    target_mode = (user.get("emergency_mode_pf") or "months") if scope == "PF" else (user.get("emergency_mode_pj") or "months")
    if target_mode not in ("months", "manual"):
        target_mode = "months"

    active = [t for t in transactions if not t.get("deleted_at") and t.get("cost_center") == scope and t.get("tx_type") == "expense"]

    fixed_map: dict[str, dict[str, Any]] = {}
    for t in sorted(active, key=lambda x: _effective_date_str(x)):
        if t.get("is_fixed") or t.get("is_recurring"):
            fixed_map[t["description"].strip().lower()] = {
                "description": t["description"],
                "category": t["category"],
                "amount": round(float(t["amount"]), 2),
            }

    essential_breakdown = list(fixed_map.values())
    if scope == "PJ_ME" and user.get("include_pro_labore_in_runway", True):
        has_pro_already = any("pró-labore" in x["description"].lower() or "pro-labore" in x["description"].lower() for x in essential_breakdown)
        if not has_pro_already and me_records:
            last_pro = float(me_records[-1].get("pro_labore") or 0.0)
            if last_pro > 0:
                essential_breakdown.append({
                    "description": "Pró-labore mensal (base folha ME)",
                    "category": "Pró-Labore",
                    "amount": round(last_pro, 2),
                })

    monthly_essential = sum(float(x["amount"]) for x in essential_breakdown)
    if monthly_essential <= 0:
        by_mo: dict[str, float] = {}
        for t in active:
            ym = _effective_date_str(t)[:7]
            by_mo[ym] = by_mo.get(ym, 0.0) + float(t["amount"])
        vals = list(by_mo.values())[-3:]
        monthly_essential = (sum(vals) / len(vals)) if vals else 0.0

    scoped_goals = [g for g in goals if (g.get("scope") or "PF") == scope]
    emerg_goal = next((g for g in scoped_goals if g.get("is_emergency_fund")), None)

    if emerg_goal:
        current_amount = float(emerg_goal.get("current_amount") or 0.0)
        manual_target_brl = float(emerg_goal.get("target_amount") or 0.0)
    else:
        current_amount = sum(
            float(a["balance"]) for a in accounts
            if _acc_scope(a) == scope and a["account_type"] in ("checking", "savings", "pj_me")
        )
        manual_target_brl = 0.0

    months_target_brl = round(monthly_essential * target_months, 2)
    if target_mode == "manual" and manual_target_brl > 0:
        effective_target = manual_target_brl
        secondary_target = months_target_brl
    else:
        effective_target = months_target_brl if months_target_brl > 0 else manual_target_brl
        secondary_target = manual_target_brl

    months_covered = round(current_amount / monthly_essential, 1) if monthly_essential > 0 else 0.0
    progress_pct = round(min(100.0, (current_amount / effective_target) * 100), 1) if effective_target > 0 else 0.0
    secondary_progress_pct = round(min(100.0, (current_amount / secondary_target) * 100), 1) if secondary_target > 0 else 0.0
    gap_brl = round(max(0.0, effective_target - current_amount), 2)

    return {
        "scope": scope,
        "target_mode": target_mode,
        "monthly_essential_cost": round(monthly_essential, 2),
        "essential_breakdown": sorted(essential_breakdown, key=lambda x: x["amount"], reverse=True),
        "target_months": target_months,
        "recommended_target": months_target_brl,
        "months_target_brl": months_target_brl,
        "manual_target_brl": round(manual_target_brl, 2),
        "effective_target": round(effective_target, 2),
        "secondary_target": round(secondary_target, 2),
        "secondary_progress_pct": secondary_progress_pct,
        "current_amount": round(current_amount, 2),
        "months_covered": months_covered,
        "progress_pct": progress_pct,
        "gap_brl": gap_brl,
        "goal": emerg_goal,
    }


def calc_goals_reconciliation(
    goals: list[dict[str, Any]],
    accounts: list[dict[str, Any]],
    scope: str = "PF",
) -> dict[str, Any]:
    scoped_goals = [g for g in goals if (g.get("scope") or "PF") == scope]
    scoped_accounts = [a for a in accounts if _acc_scope(a) == scope]

    reserved_total = 0.0
    tracking_total = 0.0
    simulation_total = 0.0
    for g in scoped_goals:
        mode = g.get("funding_mode") or "reserved"
        curr = float(g.get("current_amount") or 0.0)
        if mode in ("tracking", "external"):
            tracking_total += curr
        elif mode == "simulation":
            simulation_total += curr
        else:
            reserved_total += curr

    liquid_accounts_total = round(
        sum(float(a["balance"]) for a in scoped_accounts if a["account_type"] in ("checking", "savings", "pj_me")),
        2,
    )
    total_accounts_patrimony = round(sum(float(a["balance"]) for a in scoped_accounts), 2)
    unreconciled_gap_brl = round(max(0.0, reserved_total - liquid_accounts_total), 2)

    return {
        "scope": scope,
        "reserved_total": round(reserved_total, 2),
        "reserved_liquid_total": round(reserved_total, 2),
        "tracking_total": round(tracking_total, 2),
        "external_goals_total": round(tracking_total, 2),
        "simulation_total": round(simulation_total, 2),
        "liquid_accounts_total": liquid_accounts_total,
        "total_liquid_accounts": liquid_accounts_total,
        "total_accounts_patrimony": total_accounts_patrimony,
        "unassigned_liquid_cash": round(liquid_accounts_total - reserved_total, 2),
        "unreconciled_gap_brl": unreconciled_gap_brl,
        "is_over_allocated": unreconciled_gap_brl > 0.01,
        "has_backing_warning": unreconciled_gap_brl > 0.01,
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
    revenue_source = "transactions"
    if tx_gross > 0:
        gross_revenue = tx_gross
    elif rec_for_month:
        gross_revenue = float(rec_for_month.get("gross_revenue") or 0.0)
        realized_rev = gross_revenue
        revenue_source = "me_record"
    else:
        gross_revenue = 0.0
        revenue_source = "empty"

    pro_labore = float(
        (rec_for_month.get("pro_labore") if rec_for_month else None)
        or (fator_r.get("current_month_pro_labore") if me_records else 0.0)
        or 0.0
    )

    eff_rate_pct = float(fator_r.get("effective_rate_pct") or 15.5)
    das_provision = round(gross_revenue * (eff_rate_pct / 100.0), 2)
    inss_provision = calc_inss_pro_labore(pro_labore)
    irrf_provision = calc_irrf_pro_labore(pro_labore, inss_provision)
    total_tax_provision = round(das_provision + inss_provision + irrf_provision, 2)

    operating_expenses_pj = 0.0
    deductible_expenses_pj = 0.0
    das_already_scheduled_or_paid = 0.0
    pending_non_tax_obligations = 0.0

    for t in pj_txs:
        if t["tx_type"] != "expense":
            continue
        desc_l = t["description"].lower()
        amt = float(t["amount"])
        if desc_l.startswith("das ") or "simples nacional" in desc_l:
            das_already_scheduled_or_paid += amt
            continue
        if t.get("category") in ("Pró-Labore", "Distribuição de Lucros"):
            continue
        operating_expenses_pj += amt
        if t.get("is_deductible_me"):
            deductible_expenses_pj += amt
        if (t.get("status") or "paid") == "pending":
            pending_non_tax_obligations += amt

    das_already_scheduled_or_paid = round(das_already_scheduled_or_paid, 2)
    additional_tax_reserve_needed = round(max(0.0, total_tax_provision - das_already_scheduled_or_paid), 2)

    operating_expenses_pj = round(operating_expenses_pj, 2)
    deductible_expenses_pj = round(deductible_expenses_pj, 2)
    distributable_profit = round(gross_revenue - operating_expenses_pj - pro_labore - total_tax_provision, 2)

    pj_cash_balance = round(sum(float(a["balance"]) for a in accounts if _acc_scope(a) == "PJ_ME"), 2)
    # Sem dupla contagem: obrigações pendentes + reserva tributária líquida do que já foi agendado como DAS
    free_cash_after_taxes = round(pj_cash_balance - pending_non_tax_obligations - das_already_scheduled_or_paid - additional_tax_reserve_needed, 2)

    return {
        "month": month,
        "revenue_source": revenue_source,
        "current_annex": fator_r.get("current_annex", "V"),
        "effective_das_rate_pct": round(eff_rate_pct, 2),
        "gross_revenue": round(gross_revenue, 2),
        "revenue_cash_basis": round(realized_rev, 2),
        "revenue_pending_receivables": round(pending_rev, 2),
        "revenue_accrual_basis": round(gross_revenue, 2),
        "realized_revenue": round(realized_rev, 2),
        "pending_revenue": round(pending_rev, 2),
        "das_provision": das_provision,
        "das_already_scheduled_or_paid": das_already_scheduled_or_paid,
        "additional_tax_reserve_needed": additional_tax_reserve_needed,
        "pro_labore": round(pro_labore, 2),
        "inss_provision": inss_provision,
        "irrf_provision": irrf_provision,
        "total_tax_provision": total_tax_provision,
        "operating_expenses_pj": operating_expenses_pj,
        "pending_non_tax_obligations": round(pending_non_tax_obligations, 2),
        "deductible_expenses_pj": deductible_expenses_pj,
        "distributable_profit": distributable_profit,
        "pj_cash_balance": pj_cash_balance,
        "free_cash_after_taxes": free_cash_after_taxes,
        "tax_coverage_ok": free_cash_after_taxes >= 0,
    }
