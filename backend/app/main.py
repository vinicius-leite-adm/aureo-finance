import hmac
import json
import uuid
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Any, Optional

from fastapi import Depends, FastAPI, Header, HTTPException, Query, Request, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from .auth import create_jwt, get_current_user, hash_password, verify_password
from .config import (
    ANTHROPIC_API_KEY,
    CORS_ORIGINS,
    FRONTEND_DIST_DIR,
    FRONTEND_PUBLIC_DIR,
    N8N_WEBHOOK_SECRET,
    STATIC_FALLBACK_DIR,
)
from .database import get_db
from .schemas import (
    AiCategorizeRequest,
    FatorRSimulateRequest,
    GoalCreate,
    GoalUpdate,
    LoginRequest,
    MeMonthlyRecordUpsert,
    N8nWebhookRequest,
    RegisterRequest,
    SyncBatchRequest,
    TransactionCreate,
    TransactionUpdate,
    VaultDocumentCreate,
)
from .services.ai_categorizer import categorize_expense
from .services.analytics import (
    build_bento_data,
    calc_income_commitment,
    calc_monthly_projection,
)
from .services.fator_r import INSS_RATE, analyze_fator_r

app = FastAPI(
    title="Áureo Finance API",
    version="1.0.0",
    description="API Financeira Offline-First com Fator R (ME), Projeções e Categorização IA Anthropic",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS if CORS_ORIGINS else ["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _is_valid_uuid(val: str) -> bool:
    try:
        uuid.UUID(str(val))
        return True
    except (ValueError, TypeError):
        return False


def _create_tx_for_user(db: Any, user_id: str, data: dict[str, Any]) -> tuple[dict[str, Any], bool]:
    mut_id = data.get("client_mutation_id") or f"srv-{uuid.uuid4()}"
    existing = db.fetchone(
        "SELECT * FROM transactions WHERE client_mutation_id = %s AND user_id = %s",
        (mut_id, user_id),
    )
    if existing:
        return existing, True

    tx_id = str(uuid.uuid4())
    now = _now_iso()
    occ = str(data.get("occurred_on") or date.today().isoformat())[:10]
    ai_raw = data.get("ai_raw")
    db.execute(
        """
        INSERT INTO transactions (
            id, user_id, client_mutation_id, description, amount, tx_type, category,
            subcategory, cost_center, payment_method, is_fixed, is_recurring,
            recurrence_day, is_deductible_me, source, ai_confidence, ai_rationale,
            ai_raw, occurred_on, created_at, updated_at
        ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
        """,
        (
            tx_id,
            user_id,
            mut_id,
            data["description"],
            round(float(data["amount"]), 2),
            data.get("tx_type", "expense"),
            data.get("category", "Outros"),
            data.get("subcategory", ""),
            data.get("cost_center", "PF"),
            data.get("payment_method", "pix"),
            bool(data.get("is_fixed", False)),
            bool(data.get("is_recurring", False)),
            data.get("recurrence_day"),
            bool(data.get("is_deductible_me", False)),
            data.get("source", "manual"),
            data.get("ai_confidence"),
            data.get("ai_rationale", ""),
            json.dumps(ai_raw, ensure_ascii=False) if ai_raw else None,
            occ,
            now,
            now,
        ),
    )
    # Atualiza saldo de conta associada
    acc_type = "pj_me" if data.get("cost_center") == "PJ_ME" else "checking"
    acc = db.fetchone(
        "SELECT id, balance FROM accounts WHERE user_id = %s AND account_type = %s LIMIT 1",
        (user_id, acc_type),
    )
    if acc:
        delta = float(data["amount"]) if data.get("tx_type") == "income" else -float(data["amount"])
        new_bal = round(float(acc["balance"]) + delta, 2)
        db.execute(
            "UPDATE accounts SET balance = %s, updated_at = %s WHERE id = %s",
            (new_bal, now, acc["id"]),
        )
    created = db.fetchone("SELECT * FROM transactions WHERE id = %s", (tx_id,))
    return created, False  # type: ignore


@app.get("/api/health")
def health():
    db = get_db()
    return {
        "status": "ok",
        "db_engine": db.engine_name,
        "anthropic_configured": bool(ANTHROPIC_API_KEY),
        "timestamp": _now_iso(),
    }


@app.post("/api/auth/register")
def register(req: RegisterRequest):
    db = get_db()
    email = req.email.strip().lower()
    if db.fetchone("SELECT id FROM users WHERE email = %s", (email,)):
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="E-mail já cadastrado")
    user_id = str(uuid.uuid4())
    now = _now_iso()
    db.execute(
        """
        INSERT INTO users (id, email, name, password_hash, company_name, cnpj, tax_regime, monthly_income_target, avatar_url, created_at)
        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
        """,
        (
            user_id,
            email,
            req.name.strip(),
            hash_password(req.password),
            req.company_name,
            req.cnpj,
            "simples_anexo_v_fator_r",
            req.monthly_income_target,
            "",
            now,
        ),
    )
    db.seed_user_sample_data(user_id)
    user = db.fetchone(
        "SELECT id, email, name, company_name, cnpj, tax_regime, monthly_income_target, avatar_url, created_at FROM users WHERE id = %s",
        (user_id,),
    )
    token = create_jwt(user_id, email)
    return {"access_token": token, "token_type": "bearer", "user": user}


@app.post("/api/auth/login")
def login(req: LoginRequest):
    db = get_db()
    email = req.email.strip().lower()
    user_row = db.fetchone("SELECT * FROM users WHERE email = %s", (email,))
    if not user_row or not verify_password(req.password, user_row["password_hash"]):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="E-mail ou senha inválidos")
    token = create_jwt(user_row["id"], email, remember_me=req.remember_me)
    safe_user = {k: v for k, v in user_row.items() if k != "password_hash"}
    return {"access_token": token, "token_type": "bearer", "user": safe_user}


@app.post("/api/auth/demo")
def login_demo():
    db = get_db()
    demo_user = db.ensure_demo_user_seeded()
    token = create_jwt(demo_user["id"], demo_user["email"], remember_me=True)
    return {"access_token": token, "token_type": "bearer", "user": demo_user}


@app.get("/api/auth/me")
def get_me(user: dict[str, Any] = Depends(get_current_user)):
    return {"user": user}


@app.get("/api/dashboard")
def get_dashboard(user: dict[str, Any] = Depends(get_current_user)):
    db = get_db()
    uid = user["id"]
    accounts = db.fetchall("SELECT * FROM accounts WHERE user_id = %s", (uid,))
    snapshots = db.fetchall("SELECT * FROM balance_snapshots WHERE user_id = %s ORDER BY snapshot_date ASC", (uid,))
    txs = db.fetchall(
        "SELECT * FROM transactions WHERE user_id = %s AND deleted_at IS NULL ORDER BY occurred_on DESC, created_at DESC",
        (uid,),
    )
    goals = db.fetchall("SELECT * FROM goals WHERE user_id = %s ORDER BY priority ASC, created_at ASC", (uid,))
    me_records = db.fetchall("SELECT * FROM me_monthly_records WHERE user_id = %s ORDER BY competence_month ASC", (uid,))
    vault_docs = db.fetchall("SELECT * FROM vault_documents WHERE user_id = %s ORDER BY created_at DESC", (uid,))

    bento = build_bento_data(snapshots, txs, goals, accounts)
    fator_r = analyze_fator_r(me_records)
    commitment = calc_income_commitment(txs, me_records, user)
    projection = calc_monthly_projection(txs, goals, user)

    return {
        "user": user,
        "accounts": accounts,
        "bento": bento,
        "fator_r": fator_r,
        "commitment": commitment,
        "projection": projection,
        "goals": goals,
        "transactions": txs,
        "vault_documents": vault_docs,
    }


@app.get("/api/transactions")
def list_transactions(
    cost_center: Optional[str] = Query(default=None),
    tx_type: Optional[str] = Query(default=None),
    fixed_only: bool = Query(default=False),
    source: Optional[str] = Query(default=None),
    q: Optional[str] = Query(default=None),
    user: dict[str, Any] = Depends(get_current_user),
):
    db = get_db()
    rows = db.fetchall(
        "SELECT * FROM transactions WHERE user_id = %s AND deleted_at IS NULL ORDER BY occurred_on DESC, created_at DESC",
        (user["id"],),
    )
    if cost_center in ("PF", "PJ_ME"):
        rows = [r for r in rows if r["cost_center"] == cost_center]
    if tx_type in ("expense", "income", "transfer"):
        rows = [r for r in rows if r["tx_type"] == tx_type]
    if fixed_only:
        rows = [r for r in rows if r["is_fixed"] or r["is_recurring"]]
    if source:
        rows = [r for r in rows if r["source"] == source]
    if q:
        ql = q.strip().lower()
        rows = [
            r for r in rows
            if ql in r["description"].lower() or ql in r["category"].lower() or ql in (r.get("ai_rationale") or "").lower()
        ]
    return {"items": rows, "count": len(rows)}


@app.post("/api/transactions", status_code=status.HTTP_201_CREATED)
def create_transaction(req: TransactionCreate, user: dict[str, Any] = Depends(get_current_user)):
    db = get_db()
    tx, already = _create_tx_for_user(db, user["id"], req.model_dump())
    return {"transaction": tx, "already_synced": already}


@app.patch("/api/transactions/{tx_id}")
def update_transaction(tx_id: str, req: TransactionUpdate, user: dict[str, Any] = Depends(get_current_user)):
    if not _is_valid_uuid(tx_id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Lançamento não encontrado")
    db = get_db()
    existing = db.fetchone(
        "SELECT * FROM transactions WHERE id = %s AND user_id = %s AND deleted_at IS NULL",
        (tx_id, user["id"]),
    )
    if not existing:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Lançamento não encontrado")
    updates = req.model_dump(exclude_unset=True)
    if not updates:
        return {"transaction": existing}
    updates["updated_at"] = _now_iso()
    sets = ", ".join(f"{k} = %s" for k in updates.keys())
    params = tuple(updates.values()) + (tx_id, user["id"])
    db.execute(f"UPDATE transactions SET {sets} WHERE id = %s AND user_id = %s", params)
    updated = db.fetchone("SELECT * FROM transactions WHERE id = %s", (tx_id,))
    return {"transaction": updated}


@app.delete("/api/transactions/{tx_id}")
def delete_transaction(tx_id: str, user: dict[str, Any] = Depends(get_current_user)):
    if not _is_valid_uuid(tx_id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Lançamento não encontrado")
    db = get_db()
    existing = db.fetchone(
        "SELECT id FROM transactions WHERE id = %s AND user_id = %s AND deleted_at IS NULL",
        (tx_id, user["id"]),
    )
    if not existing:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Lançamento não encontrado")
    now = _now_iso()
    db.execute(
        "UPDATE transactions SET deleted_at = %s, updated_at = %s WHERE id = %s AND user_id = %s",
        (now, now, tx_id, user["id"]),
    )
    return {"deleted": True, "id": tx_id}


@app.post("/api/sync/batch")
def sync_batch(req: SyncBatchRequest, user: dict[str, Any] = Depends(get_current_user)):
    db = get_db()
    uid = user["id"]
    results = []
    for item in req.mutations:
        mut_id = item.client_mutation_id
        logged = db.fetchone(
            "SELECT * FROM sync_log WHERE client_mutation_id = %s AND user_id = %s",
            (mut_id, uid),
        )
        if logged:
            results.append({
                "client_mutation_id": mut_id,
                "status": "already_synced",
                "entity_id": logged["entity_id"],
            })
            continue

        entity_id = None
        op_status = "applied"
        p = item.payload

        try:
            if item.entity_type == "transaction" and item.method == "POST":
                payload_with_id = {**p, "client_mutation_id": mut_id}
                tx, already = _create_tx_for_user(db, uid, payload_with_id)
                entity_id = tx["id"]
                if already:
                    op_status = "already_synced"
            elif item.entity_type == "transaction" and item.method == "DELETE":
                target_id = str(p.get("id") or item.path.rstrip("/").split("/")[-1])
                if _is_valid_uuid(target_id):
                    now = _now_iso()
                    db.execute(
                        "UPDATE transactions SET deleted_at = %s, updated_at = %s WHERE id = %s AND user_id = %s",
                        (now, now, target_id, uid),
                    )
                else:
                    tx_by_mut = db.fetchone(
                        "SELECT id FROM transactions WHERE client_mutation_id = %s AND user_id = %s",
                        (target_id, uid),
                    )
                    if tx_by_mut:
                        now = _now_iso()
                        db.execute(
                            "UPDATE transactions SET deleted_at = %s, updated_at = %s WHERE id = %s AND user_id = %s",
                            (now, now, tx_by_mut["id"], uid),
                        )
                entity_id = target_id
            elif item.entity_type == "goal" and item.method == "POST":
                gid = str(uuid.uuid4())
                now = _now_iso()
                db.execute(
                    """
                    INSERT INTO goals (id, user_id, name, category, target_amount, current_amount, monthly_contribution, annual_yield_rate, target_date, priority, created_at, updated_at)
                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                    """,
                    (
                        gid,
                        uid,
                        p.get("name", "Nova Meta"),
                        p.get("category", "reserva"),
                        float(p.get("target_amount", 10000)),
                        float(p.get("current_amount", 0)),
                        float(p.get("monthly_contribution", 500)),
                        float(p.get("annual_yield_rate", 10.5)),
                        p.get("target_date"),
                        int(p.get("priority", 1)),
                        now,
                        now,
                    ),
                )
                entity_id = gid
            elif item.entity_type == "goal" and item.method == "PATCH":
                gid = str(p.get("id") or item.path.rstrip("/").split("/")[-1])
                now = _now_iso()
                fields = {k: v for k, v in p.items() if k in ("name", "category", "target_amount", "current_amount", "monthly_contribution", "annual_yield_rate", "target_date", "priority")}
                if fields and _is_valid_uuid(gid):
                    fields["updated_at"] = now
                    sets = ", ".join(f"{k} = %s" for k in fields)
                    db.execute(f"UPDATE goals SET {sets} WHERE id = %s AND user_id = %s", tuple(fields.values()) + (gid, uid))
                entity_id = gid
            elif item.entity_type == "me_record" and item.method in ("PUT", "POST"):
                comp = p.get("competence_month") or item.path.rstrip("/").split("/")[-1]
                _upsert_me_record(db, uid, comp, p)
                entity_id = comp
            elif item.entity_type == "vault_document" and item.method == "POST":
                did = str(uuid.uuid4())
                now = _now_iso()
                db.execute(
                    """
                    INSERT INTO vault_documents (id, user_id, folder_key, name, meta, amount, competence, transaction_id, created_at)
                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
                    """,
                    (
                        did,
                        uid,
                        p.get("folder_key", "fiscal_me"),
                        p.get("name", "Documento"),
                        p.get("meta", ""),
                        p.get("amount"),
                        p.get("competence", ""),
                        p.get("transaction_id"),
                        now,
                    ),
                )
                entity_id = did
            else:
                op_status = "ignored_unknown_route"

            db.execute(
                """
                INSERT INTO sync_log (id, user_id, client_mutation_id, entity_type, operation, entity_id, status, processed_at)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
                """,
                (str(uuid.uuid4()), uid, mut_id, item.entity_type, item.method, entity_id, op_status, _now_iso()),
            )
            results.append({"client_mutation_id": mut_id, "status": op_status, "entity_id": entity_id})
        except Exception as exc:
            results.append({"client_mutation_id": mut_id, "status": "error", "detail": str(exc)})

    return {"processed": len(results), "results": results}


def _upsert_me_record(db: Any, user_id: str, competence_month: str, payload: dict[str, Any]) -> dict[str, Any]:
    now = _now_iso()
    existing = db.fetchone(
        "SELECT id FROM me_monthly_records WHERE user_id = %s AND competence_month = %s",
        (user_id, competence_month),
    )
    pro_labore = float(payload.get("pro_labore", 0))
    charges = float(payload.get("payroll_charges") if payload.get("payroll_charges") is not None else round(pro_labore * INSS_RATE, 2))
    if existing:
        db.execute(
            """
            UPDATE me_monthly_records
            SET gross_revenue = %s, pro_labore = %s, payroll_employees = %s, payroll_charges = %s, das_paid = %s, notes = %s, updated_at = %s
            WHERE id = %s
            """,
            (
                float(payload.get("gross_revenue", 0)),
                pro_labore,
                float(payload.get("payroll_employees", 0)),
                charges,
                float(payload.get("das_paid", 0)),
                payload.get("notes", ""),
                now,
                existing["id"],
            ),
        )
    else:
        db.execute(
            """
            INSERT INTO me_monthly_records (id, user_id, competence_month, gross_revenue, pro_labore, payroll_employees, payroll_charges, das_paid, notes, updated_at)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
            """,
            (
                str(uuid.uuid4()),
                user_id,
                competence_month,
                float(payload.get("gross_revenue", 0)),
                pro_labore,
                float(payload.get("payroll_employees", 0)),
                charges,
                float(payload.get("das_paid", 0)),
                payload.get("notes", ""),
                now,
            ),
        )
    return db.fetchone(
        "SELECT * FROM me_monthly_records WHERE user_id = %s AND competence_month = %s",
        (user_id, competence_month),
    )  # type: ignore


@app.get("/api/me/fator-r")
def get_fator_r(user: dict[str, Any] = Depends(get_current_user)):
    db = get_db()
    records = db.fetchall(
        "SELECT * FROM me_monthly_records WHERE user_id = %s ORDER BY competence_month ASC",
        (user["id"],),
    )
    return analyze_fator_r(records)


@app.put("/api/me/records/{competence_month}")
def upsert_me_record(
    competence_month: str,
    req: MeMonthlyRecordUpsert,
    user: dict[str, Any] = Depends(get_current_user),
):
    db = get_db()
    record = _upsert_me_record(db, user["id"], competence_month, req.model_dump())
    records = db.fetchall(
        "SELECT * FROM me_monthly_records WHERE user_id = %s ORDER BY competence_month ASC",
        (user["id"],),
    )
    return {"record": record, "analysis": analyze_fator_r(records)}


@app.post("/api/me/fator-r/simulate")
def simulate_fator_r(req: FatorRSimulateRequest, user: dict[str, Any] = Depends(get_current_user)):
    db = get_db()
    records = db.fetchall(
        "SELECT * FROM me_monthly_records WHERE user_id = %s ORDER BY competence_month ASC",
        (user["id"],),
    )
    return analyze_fator_r(
        records,
        simulated_pro_labore=req.simulated_pro_labore,
        simulated_revenue=req.simulated_revenue,
    )


@app.get("/api/analytics/commitment")
def get_commitment(user: dict[str, Any] = Depends(get_current_user)):
    db = get_db()
    txs = db.fetchall("SELECT * FROM transactions WHERE user_id = %s AND deleted_at IS NULL", (user["id"],))
    me_records = db.fetchall("SELECT * FROM me_monthly_records WHERE user_id = %s", (user["id"],))
    return calc_income_commitment(txs, me_records, user)


@app.get("/api/analytics/projection")
def get_projection(
    months: int = Query(default=12, ge=3, le=36),
    expense_reduction_pct: float = Query(default=0.0, ge=0.0, le=60.0),
    extra_contribution: float = Query(default=0.0, ge=0.0),
    annual_yield_rate: float = Query(default=10.5, ge=0.0, le=50.0),
    user: dict[str, Any] = Depends(get_current_user),
):
    db = get_db()
    txs = db.fetchall("SELECT * FROM transactions WHERE user_id = %s AND deleted_at IS NULL", (user["id"],))
    goals = db.fetchall("SELECT * FROM goals WHERE user_id = %s ORDER BY priority ASC", (user["id"],))
    return calc_monthly_projection(
        txs,
        goals,
        user,
        months=months,
        expense_reduction_pct=expense_reduction_pct,
        extra_contribution=extra_contribution,
        annual_yield_rate=annual_yield_rate,
    )


@app.get("/api/goals")
def list_goals(user: dict[str, Any] = Depends(get_current_user)):
    db = get_db()
    goals = db.fetchall("SELECT * FROM goals WHERE user_id = %s ORDER BY priority ASC, created_at ASC", (user["id"],))
    return {"items": goals}


@app.post("/api/goals", status_code=status.HTTP_201_CREATED)
def create_goal(req: GoalCreate, user: dict[str, Any] = Depends(get_current_user)):
    db = get_db()
    gid = str(uuid.uuid4())
    now = _now_iso()
    db.execute(
        """
        INSERT INTO goals (id, user_id, name, category, target_amount, current_amount, monthly_contribution, annual_yield_rate, target_date, priority, created_at, updated_at)
        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
        """,
        (
            gid,
            user["id"],
            req.name,
            req.category,
            req.target_amount,
            req.current_amount,
            req.monthly_contribution,
            req.annual_yield_rate,
            req.target_date,
            req.priority,
            now,
            now,
        ),
    )
    goal = db.fetchone("SELECT * FROM goals WHERE id = %s", (gid,))
    return {"goal": goal}


@app.patch("/api/goals/{goal_id}")
def update_goal(goal_id: str, req: GoalUpdate, user: dict[str, Any] = Depends(get_current_user)):
    if not _is_valid_uuid(goal_id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Meta não encontrada")
    db = get_db()
    existing = db.fetchone("SELECT * FROM goals WHERE id = %s AND user_id = %s", (goal_id, user["id"]))
    if not existing:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Meta não encontrada")
    updates = req.model_dump(exclude_unset=True)
    if not updates:
        return {"goal": existing}
    updates["updated_at"] = _now_iso()
    sets = ", ".join(f"{k} = %s" for k in updates)
    db.execute(f"UPDATE goals SET {sets} WHERE id = %s AND user_id = %s", tuple(updates.values()) + (goal_id, user["id"]))
    updated = db.fetchone("SELECT * FROM goals WHERE id = %s", (goal_id,))
    return {"goal": updated}


@app.delete("/api/goals/{goal_id}")
def delete_goal(goal_id: str, user: dict[str, Any] = Depends(get_current_user)):
    if not _is_valid_uuid(goal_id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Meta não encontrada")
    db = get_db()
    existing = db.fetchone("SELECT id FROM goals WHERE id = %s AND user_id = %s", (goal_id, user["id"]))
    if not existing:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Meta não encontrada")
    db.execute("DELETE FROM goals WHERE id = %s AND user_id = %s", (goal_id, user["id"]))
    return {"deleted": True, "id": goal_id}


@app.get("/api/vault/documents")
def list_vault_documents(user: dict[str, Any] = Depends(get_current_user)):
    db = get_db()
    docs = db.fetchall("SELECT * FROM vault_documents WHERE user_id = %s ORDER BY created_at DESC", (user["id"],))
    return {"items": docs}


@app.post("/api/vault/documents", status_code=status.HTTP_201_CREATED)
def create_vault_document(req: VaultDocumentCreate, user: dict[str, Any] = Depends(get_current_user)):
    db = get_db()
    did = str(uuid.uuid4())
    now = _now_iso()
    tx_ref = req.transaction_id if (req.transaction_id and _is_valid_uuid(req.transaction_id)) else None
    db.execute(
        """
        INSERT INTO vault_documents (id, user_id, folder_key, name, meta, amount, competence, transaction_id, created_at)
        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
        """,
        (did, user["id"], req.folder_key, req.name, req.meta, req.amount, req.competence, tx_ref, now),
    )
    doc = db.fetchone("SELECT * FROM vault_documents WHERE id = %s", (did,))
    return {"document": doc}


@app.delete("/api/vault/documents/{doc_id}")
def delete_vault_document(doc_id: str, user: dict[str, Any] = Depends(get_current_user)):
    if not _is_valid_uuid(doc_id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Documento não encontrado")
    db = get_db()
    existing = db.fetchone("SELECT id FROM vault_documents WHERE id = %s AND user_id = %s", (doc_id, user["id"]))
    if not existing:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Documento não encontrado")
    db.execute("DELETE FROM vault_documents WHERE id = %s AND user_id = %s", (doc_id, user["id"]))
    return {"deleted": True, "id": doc_id}


@app.post("/api/ai/categorize")
def ai_categorize(req: AiCategorizeRequest, user: dict[str, Any] = Depends(get_current_user)):
    result = categorize_expense(req.raw_text, amount_hint=req.amount_hint, occurred_on=req.occurred_on)
    saved_tx = None
    if req.auto_save:
        db = get_db()
        tx_payload = {
            "description": result["description"],
            "amount": result["amount"],
            "tx_type": result["tx_type"],
            "category": result["category"],
            "subcategory": result["subcategory"],
            "cost_center": result["cost_center"],
            "payment_method": result["payment_method"],
            "is_fixed": result["is_fixed"],
            "is_recurring": result["is_recurring"],
            "is_deductible_me": result["is_deductible_me"],
            "source": "ai_form",
            "ai_confidence": result["confidence"],
            "ai_rationale": result["rationale"],
            "ai_raw": result,
            "occurred_on": result["occurred_on"],
        }
        saved_tx, _ = _create_tx_for_user(db, user["id"], tx_payload)
    return {"categorized": result, "saved_transaction": saved_tx}


def _process_inbound_ai_message(db: Any, user_id: str, req: N8nWebhookRequest) -> dict[str, Any]:
    if req.categorized and isinstance(req.categorized, dict):
        cat = req.categorized
        parsed = {
            "description": str(cat.get("description") or req.raw_text or "Lançamento WhatsApp"),
            "amount": float(cat.get("amount") or 100.0),
            "tx_type": "income" if cat.get("tx_type") == "income" else "expense",
            "category": str(cat.get("category") or "Outros"),
            "subcategory": str(cat.get("subcategory") or ""),
            "cost_center": "PJ_ME" if cat.get("cost_center") == "PJ_ME" else "PF",
            "payment_method": str(cat.get("payment_method") or "pix"),
            "is_fixed": bool(cat.get("is_fixed", False)),
            "is_recurring": bool(cat.get("is_recurring", False)),
            "is_deductible_me": bool(cat.get("is_deductible_me", False)),
            "confidence": float(cat.get("confidence") or 0.95),
            "rationale": str(cat.get("rationale") or "Categorizado via Anthropic no workflow n8n."),
            "engine": "n8n_anthropic",
            "occurred_on": str(cat.get("occurred_on") or date.today().isoformat())[:10],
        }
    elif req.raw_text:
        parsed = categorize_expense(req.raw_text)
    else:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Informe raw_text ou categorized")

    src = "whatsapp" if req.channel == "whatsapp" else "n8n"
    tx_payload = {
        "client_mutation_id": req.client_mutation_id or f"n8n-{uuid.uuid4()}",
        "description": parsed["description"],
        "amount": parsed["amount"],
        "tx_type": parsed["tx_type"],
        "category": parsed["category"],
        "subcategory": parsed["subcategory"],
        "cost_center": parsed["cost_center"],
        "payment_method": parsed["payment_method"],
        "is_fixed": parsed["is_fixed"],
        "is_recurring": parsed["is_recurring"],
        "is_deductible_me": parsed["is_deductible_me"],
        "source": src,
        "ai_confidence": parsed["confidence"],
        "ai_rationale": parsed["rationale"],
        "ai_raw": parsed,
        "occurred_on": parsed["occurred_on"],
    }
    tx, already = _create_tx_for_user(db, user_id, tx_payload)

    if not already:
        comp = parsed["occurred_on"][:7]
        meta_str = f"{'WhatsApp IA' if src == 'whatsapp' else 'n8n IA'} · R$ {parsed['amount']:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")
        db.execute(
            """
            INSERT INTO vault_documents (id, user_id, folder_key, name, meta, amount, competence, transaction_id, created_at)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
            """,
            (str(uuid.uuid4()), user_id, "recibos_ia", parsed["description"], meta_str, parsed["amount"], comp, tx["id"], _now_iso()),
        )

    amt_br = f"R$ {parsed['amount']:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")
    reply = (
        f"Lançamento registrado no Áureo Finance:\n"
        f"• {parsed['description']} ({amt_br})\n"
        f"• Categoria: {parsed['category']} · Centro: {parsed['cost_center']}\n"
        f"• Dedutível ME: {'Sim' if parsed['is_deductible_me'] else 'Não'}\n"
        f"• Análise IA: {parsed['rationale']}"
    )
    return {"ok": True, "already_synced": already, "transaction": tx, "whatsapp_reply": reply}


@app.post("/api/ai/whatsapp-simulate")
def whatsapp_simulate(req: N8nWebhookRequest, user: dict[str, Any] = Depends(get_current_user)):
    db = get_db()
    return _process_inbound_ai_message(db, user["id"], req)


@app.post("/api/webhooks/n8n/transaction")
def n8n_webhook_transaction(
    req: N8nWebhookRequest,
    x_webhook_secret: Optional[str] = Header(default=None, alias="X-Webhook-Secret"),
):
    if not x_webhook_secret or not hmac.compare_digest(x_webhook_secret, N8N_WEBHOOK_SECRET):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="X-Webhook-Secret inválido")

    db = get_db()
    target_email = (req.user_email or "demo@aureo.app").strip().lower()
    user = db.fetchone("SELECT id, email, name FROM users WHERE email = %s", (target_email,))
    if not user:
        user = db.ensure_demo_user_seeded()
    return _process_inbound_ai_message(db, user["id"], req)


def _serve_public_asset(filename: str, media_type: str):
    for base in (FRONTEND_DIST_DIR, FRONTEND_PUBLIC_DIR, STATIC_FALLBACK_DIR):
        p = base / filename
        if p.is_file():
            return FileResponse(str(p), media_type=media_type)
    raise HTTPException(status_code=404, detail=f"{filename} not found")


@app.get("/manifest.webmanifest")
def manifest():
    return _serve_public_asset("manifest.webmanifest", "application/manifest+json")


@app.get("/sw.js")
def service_worker():
    resp = _serve_public_asset("sw.js", "application/javascript")
    resp.headers["Service-Worker-Allowed"] = "/"
    resp.headers["Cache-Control"] = "no-cache"
    return resp


@app.get("/icon-192.svg")
def icon_192():
    return _serve_public_asset("icon-192.svg", "image/svg+xml")


@app.get("/icon-512.svg")
def icon_512():
    return _serve_public_asset("icon-512.svg", "image/svg+xml")


if (FRONTEND_DIST_DIR / "assets").is_dir():
    app.mount("/assets", StaticFiles(directory=str(FRONTEND_DIST_DIR / "assets")), name="assets")


@app.get("/{full_path:path}")
def spa_fallback(full_path: str):
    if full_path.startswith("api/"):
        raise HTTPException(status_code=404, detail="Endpoint não encontrado")
    dist_index = FRONTEND_DIST_DIR / "index.html"
    if dist_index.is_file():
        return FileResponse(str(dist_index), media_type="text/html")
    fallback_index = STATIC_FALLBACK_DIR / "index.html"
    if fallback_index.is_file():
        return FileResponse(str(fallback_index), media_type="text/html")
    return HTMLResponse("<h1>Áureo Finance API</h1><p>Frontend ainda não compilado.</p>")
