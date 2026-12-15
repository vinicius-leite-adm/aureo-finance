import calendar
import hmac
import json
import mimetypes
import re
import shutil
import uuid
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Any, Literal, Optional

from fastapi import Depends, FastAPI, File, Form, Header, HTTPException, Query, UploadFile, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse
from fastapi.staticfiles import StaticFiles

from .auth import create_jwt, get_current_user, hash_password, verify_password
from .config import (
    ALLOW_DEMO_SHORTCUT,
    ALLOW_PUBLIC_REGISTRATION,
    ANTHROPIC_API_KEY,
    CORS_ORIGINS,
    FRONTEND_DIST_DIR,
    FRONTEND_PUBLIC_DIR,
    MAX_UPLOAD_BYTES,
    N8N_WEBHOOK_SECRET,
    STATIC_FALLBACK_DIR,
    VAULT_STORAGE_DIR,
)
from .database import get_db
from .schemas import (
    AccountCreate,
    AccountUpdate,
    AiCategorizeRequest,
    CategoryBudgetUpsert,
    CredentialsUpdateRequest,
    CreditCardCreate,
    CreditCardUpdate,
    FatorRSimulateRequest,
    GenerateRecurringRequest,
    GoalContributeRequest,
    GoalCreate,
    GoalUpdate,
    LoginRequest,
    MeMonthlyRecordUpsert,
    N8nWebhookRequest,
    PayStatementRequest,
    ProfileSettingsUpdate,
    RegisterRequest,
    ResetSampleDataRequest,
    StatementImportCommitRequest,
    SyncBatchRequest,
    TransactionCreate,
    TransactionUpdate,
    TransferPjToPfRequest,
    VaultDocumentCreate,
    VaultFolderCreate,
    VaultFolderUpdate,
)
from .services.ai_categorizer import categorize_expense
from .services.analytics import (
    build_bento_data,
    calc_cashflow_live,
    calc_category_budgets,
    calc_emergency_fund,
    calc_goals_reconciliation,
    calc_income_commitment,
    calc_monthly_projection,
    calc_pj_dre_and_tax_provision,
    compute_card_due_date,
    split_installments_cents,
)
from .services.fator_r import INSS_RATE, analyze_fator_r
from .services.statement_importer import parse_bank_statement

app = FastAPI(
    title="Áureo Finance API",
    version="3.0.0",
    description="API Financeira Offline-First com Separação PF/PJ, Fluxo Vivo, Cofre Real com Upload, OFX/CSV e IA Anthropic",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS if CORS_ORIGINS else ["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

_USER_PUBLIC_COLS = (
    "id, email, name, company_name, cnpj, tax_regime, monthly_income_target, "
    "emergency_months_pf, emergency_months_pj, pj_monthly_revenue_target, avatar_url, "
    "emergency_mode_pf, emergency_mode_pj, include_pro_labore_in_runway, is_demo_mode, created_at"
)

ALLOWED_VAULT_EXTENSIONS = {
    ".pdf", ".png", ".jpg", ".jpeg", ".webp", ".xml", ".csv",
    ".ofx", ".qfx", ".txt", ".doc", ".docx", ".xls", ".xlsx",
}

PF_DEFAULT_FOLDER_KEYS = {"irpf_prolabore", "pessoal_docs", "recibos_pf", "garantias_pf"}


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _is_valid_uuid(val: str) -> bool:
    try:
        uuid.UUID(str(val))
        return True
    except (ValueError, TypeError):
        return False


def _add_months(d: date, delta_months: int) -> date:
    total = (d.year * 12 + (d.month - 1)) + delta_months
    yr = total // 12
    mo = (total % 12) + 1
    max_d = calendar.monthrange(yr, mo)[1]
    return date(yr, mo, min(d.day, max_d))


def _slugify(value: str) -> str:
    cleaned = re.sub(r"[^a-z0-9]+", "_", (value or "").strip().lower()).strip("_")
    return cleaned[:40] or "pasta"


def _human_file_size(size_bytes: int) -> str:
    if size_bytes < 1024:
        return f"{size_bytes} B"
    if size_bytes < 1024 * 1024:
        return f"{round(size_bytes / 1024)} KB"
    return f"{size_bytes / (1024 * 1024):.1f} MB".replace(".", ",")


def _safe_vault_path(storage_path: str) -> Optional[Path]:
    if not storage_path:
        return None
    root = VAULT_STORAGE_DIR.resolve()
    candidate = (root / storage_path).resolve()
    if root not in candidate.parents and candidate != root:
        return None
    return candidate


def _infer_doc_scope(doc: dict[str, Any], folder_scope_map: dict[str, str]) -> str:
    if doc.get("scope") in ("PF", "PJ_ME"):
        return doc["scope"]
    fid = doc.get("folder_id")
    if fid and str(fid) in folder_scope_map:
        return folder_scope_map[str(fid)]
    return "PF" if doc.get("folder_key") in PF_DEFAULT_FOLDER_KEYS else "PJ_ME"


def _adjust_account_balance(db: Any, user_id: str, cost_center: str, account_id: Optional[str], delta: float, now: str) -> Optional[str]:
    acc = None
    if account_id and _is_valid_uuid(account_id):
        acc = db.fetchone("SELECT id, balance FROM accounts WHERE id = %s AND user_id = %s", (account_id, user_id))
    if not acc:
        acc_type = "pj_me" if cost_center == "PJ_ME" else "checking"
        acc = db.fetchone(
            "SELECT id, balance FROM accounts WHERE user_id = %s AND scope = %s AND account_type = %s LIMIT 1",
            (user_id, cost_center, acc_type),
        )
    if not acc:
        acc = db.fetchone(
            "SELECT id, balance FROM accounts WHERE user_id = %s AND scope = %s LIMIT 1",
            (user_id, cost_center),
        )
    if not acc:
        return None
    new_bal = round(float(acc["balance"]) + delta, 2)
    db.execute("UPDATE accounts SET balance = %s, updated_at = %s WHERE id = %s", (new_bal, now, acc["id"]))
    return acc["id"]


def _create_tx_for_user(db: Any, user_id: str, data: dict[str, Any]) -> tuple[dict[str, Any], bool]:
    mut_id = data.get("client_mutation_id") or f"srv-{uuid.uuid4()}"
    existing = db.fetchone(
        "SELECT * FROM transactions WHERE client_mutation_id = %s AND user_id = %s",
        (mut_id, user_id),
    )
    if existing:
        return existing, True

    ext_ref = str(data.get("external_ref") or "").strip() or None
    if ext_ref:
        existing_ext = db.fetchone(
            "SELECT * FROM transactions WHERE external_ref = %s AND user_id = %s AND deleted_at IS NULL",
            (ext_ref, user_id),
        )
        if existing_ext:
            return existing_ext, True

    now = _now_iso()
    occ_str = str(data.get("occurred_on") or date.today().isoformat())[:10]
    try:
        occ_date = date.fromisoformat(occ_str)
    except Exception:
        occ_date = date.today()
        occ_str = occ_date.isoformat()

    raw_due = data.get("due_date")
    due_str = str(raw_due)[:10] if raw_due else occ_str
    raw_card_id = data.get("credit_card_id")
    card_id = raw_card_id if (raw_card_id and _is_valid_uuid(raw_card_id)) else None
    card_row = db.fetchone("SELECT * FROM credit_cards WHERE id = %s AND user_id = %s", (card_id, user_id)) if card_id else None
    if not card_row:
        card_id = None

    computed_stmt_month = None
    if card_row and (not raw_due or str(raw_due)[:10] == occ_str):
        due_dt, computed_stmt_month = compute_card_due_date(
            occ_date, int(card_row.get("closing_day") or 20), int(card_row.get("due_day") or 28)
        )
        due_str = due_dt.isoformat()

    try:
        base_due = date.fromisoformat(due_str)
    except Exception:
        base_due = occ_date
        due_str = base_due.isoformat()

    installment_total = max(1, min(24, int(data.get("installment_total") or 1)))
    cost_center = "PJ_ME" if data.get("cost_center") == "PJ_ME" else "PF"
    tx_type = data.get("tx_type", "expense")
    total_amount = round(float(data["amount"]), 2)
    ai_raw = data.get("ai_raw")

    # Dedutibilidade fiscal ME só se aplica a despesas reais da PJ_ME
    is_deductible_me = bool(data.get("is_deductible_me", False)) and cost_center == "PJ_ME" and tx_type == "expense"
    budget_bucket = str(data.get("budget_bucket") or "")[:32]
    transfer_group_id = str(data.get("transfer_group_id") or "") or None
    needs_review = bool(data.get("needs_review", False))
    is_adjustment = bool(data.get("is_adjustment", False))

    if installment_total == 1:
        tx_id = str(uuid.uuid4())
        tx_status = "pending" if data.get("status") == "pending" else "paid"
        if card_id and data.get("status") is None:
            tx_status = "pending"

        paid_on = (str(data.get("paid_on") or occ_str)[:10]) if tx_status == "paid" else None
        comp_month = str(data.get("competence_month") or occ_str[:7])[:7]
        stmt_month = (str(data.get("card_statement_month") or computed_stmt_month or due_str[:7])[:7]) if card_id else None

        acc_id = None
        if tx_status == "paid":
            delta = total_amount if tx_type == "income" else (-total_amount if tx_type == "expense" else 0.0)
            acc_id = _adjust_account_balance(db, user_id, cost_center, data.get("account_id"), delta, now)
        elif data.get("account_id") and _is_valid_uuid(data["account_id"]):
            acc_id = data["account_id"]
        else:
            acc = db.fetchone("SELECT id FROM accounts WHERE user_id = %s AND scope = %s LIMIT 1", (user_id, cost_center))
            acc_id = acc["id"] if acc else None

        db.execute(
            """
            INSERT INTO transactions (
                id, user_id, account_id, client_mutation_id, description, amount, tx_type, category,
                subcategory, cost_center, payment_method, is_fixed, is_recurring, recurrence_day,
                is_deductible_me, status, due_date, credit_card_id, installment_group_id,
                installment_number, installment_total, source, ai_confidence, ai_rationale,
                ai_raw, occurred_on, competence_month, paid_on, transfer_group_id,
                card_statement_month, needs_review, is_adjustment, external_ref, budget_bucket,
                created_at, updated_at
            ) VALUES (
                %s, %s, %s, %s, %s, %s, %s, %s,
                %s, %s, %s, %s, %s, %s,
                %s, %s, %s, %s, %s,
                %s, %s, %s, %s, %s,
                %s, %s, %s, %s, %s,
                %s, %s, %s, %s, %s,
                %s, %s
            )
            """,
            (
                tx_id,
                user_id,
                acc_id,
                mut_id,
                data["description"],
                total_amount,
                tx_type,
                data.get("category", "Outros"),
                data.get("subcategory", ""),
                cost_center,
                data.get("payment_method", "cartao_credito" if card_id else "pix"),
                bool(data.get("is_fixed", False)),
                bool(data.get("is_recurring", False)),
                data.get("recurrence_day"),
                is_deductible_me,
                tx_status,
                due_str,
                card_id,
                None,
                None,
                None,
                data.get("source", "manual"),
                data.get("ai_confidence"),
                data.get("ai_rationale", ""),
                json.dumps(ai_raw, ensure_ascii=False) if ai_raw else None,
                occ_str,
                comp_month,
                paid_on,
                transfer_group_id,
                stmt_month,
                needs_review,
                is_adjustment,
                ext_ref,
                budget_bucket,
                now,
                now,
            ),
        )
        created = db.fetchone("SELECT * FROM transactions WHERE id = %s", (tx_id,))
        return created, False  # type: ignore

    # Compra parcelada (installment_total > 1): divide em centavos exatos garantindo soma == total_amount
    group_id = str(uuid.uuid4())
    parcels = split_installments_cents(total_amount, installment_total)
    first_tx_id = None

    for idx, parcel_amt in enumerate(parcels, start=1):
        parcel_due = _add_months(base_due, idx - 1).isoformat()
        parcel_status = (
            "paid"
            if (idx == 1 and data.get("status") == "paid" and not card_id)
            else "pending"
        )
        tx_id = str(uuid.uuid4())
        if idx == 1:
            first_tx_id = tx_id
        acc_id = None
        if parcel_status == "paid":
            delta = parcel_amt if tx_type == "income" else (-parcel_amt if tx_type == "expense" else 0.0)
            acc_id = _adjust_account_balance(db, user_id, cost_center, data.get("account_id"), delta, now)
        elif data.get("account_id") and _is_valid_uuid(data["account_id"]):
            acc_id = data["account_id"]

        parcel_mut = mut_id if idx == 1 else f"{mut_id}-p{idx}"
        parcel_ext = ext_ref if (idx == 1 and ext_ref) else None
        desc_label = f"{data['description']} ({idx}/{installment_total})"
        parcel_occ = occ_str if idx == 1 else parcel_due
        parcel_paid_on = parcel_occ if parcel_status == "paid" else None
        parcel_stmt = parcel_due[:7] if card_id else None

        db.execute(
            """
            INSERT INTO transactions (
                id, user_id, account_id, client_mutation_id, description, amount, tx_type, category,
                subcategory, cost_center, payment_method, is_fixed, is_recurring, recurrence_day,
                is_deductible_me, status, due_date, credit_card_id, installment_group_id,
                installment_number, installment_total, source, ai_confidence, ai_rationale,
                ai_raw, occurred_on, competence_month, paid_on, transfer_group_id,
                card_statement_month, needs_review, is_adjustment, external_ref, budget_bucket,
                created_at, updated_at
            ) VALUES (
                %s, %s, %s, %s, %s, %s, %s, %s,
                %s, %s, %s, %s, %s, %s,
                %s, %s, %s, %s, %s,
                %s, %s, %s, %s, %s,
                %s, %s, %s, %s, %s,
                %s, %s, %s, %s, %s,
                %s, %s
            )
            """,
            (
                tx_id,
                user_id,
                acc_id,
                parcel_mut,
                desc_label,
                parcel_amt,
                tx_type,
                data.get("category", "Outros"),
                data.get("subcategory", "Parcelado"),
                cost_center,
                data.get("payment_method", "cartao_credito"),
                False,
                False,
                base_due.day,
                is_deductible_me,
                parcel_status,
                parcel_due,
                card_id,
                group_id,
                idx,
                installment_total,
                data.get("source", "manual"),
                data.get("ai_confidence"),
                data.get("ai_rationale", ""),
                json.dumps(ai_raw, ensure_ascii=False) if ai_raw else None,
                parcel_occ,
                parcel_due[:7],
                parcel_paid_on,
                transfer_group_id,
                parcel_stmt,
                needs_review,
                is_adjustment,
                parcel_ext,
                budget_bucket,
                now,
                now,
            ),
        )

    created_first = db.fetchone("SELECT * FROM transactions WHERE id = %s", (first_tx_id,))
    return created_first, False  # type: ignore


@app.get("/api/health")
def health():
    db = get_db()
    return {
        "status": "ok",
        "version": "3.0.0",
        "db_engine": db.engine_name,
        "anthropic_configured": bool(ANTHROPIC_API_KEY),
        "timestamp": _now_iso(),
    }


@app.post("/api/auth/register")
def register(req: RegisterRequest):
    if not ALLOW_PUBLIC_REGISTRATION:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Cadastro público desabilitado nesta instância privada.",
        )
    db = get_db()
    email = req.email.strip().lower()
    if db.fetchone("SELECT id FROM users WHERE email = %s", (email,)):
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="E-mail já cadastrado")
    user_id = str(uuid.uuid4())
    now = _now_iso()
    db.execute(
        """
        INSERT INTO users (
            id, email, name, password_hash, company_name, cnpj, tax_regime,
            monthly_income_target, emergency_months_pf, emergency_months_pj,
            pj_monthly_revenue_target, avatar_url, emergency_mode_pf, emergency_mode_pj,
            include_pro_labore_in_runway, is_demo_mode, created_at
        ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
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
            6,
            4,
            22000.0,
            "",
            "months",
            "months",
            True,
            True,
            now,
        ),
    )
    db.seed_user_sample_data(user_id)
    user = db.fetchone(f"SELECT {_USER_PUBLIC_COLS} FROM users WHERE id = %s", (user_id,))
    token = create_jwt(user_id, email)
    return {"access_token": token, "token_type": "bearer", "user": user}


@app.post("/api/auth/login")
def login(req: LoginRequest):
    db = get_db()
    email = req.email.strip().lower()
    user_row = db.fetchone("SELECT * FROM users WHERE email = %s", (email,))
    if not user_row or not verify_password(req.password, user_row["password_hash"]):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="E-mail ou senha inválidos")
    db.ensure_v3_vault_folders(user_row["id"])
    token = create_jwt(user_row["id"], email, remember_me=req.remember_me)
    safe_user = {k: v for k, v in user_row.items() if k != "password_hash"}
    return {"access_token": token, "token_type": "bearer", "user": safe_user}


@app.post("/api/auth/demo")
def login_demo():
    if not ALLOW_DEMO_SHORTCUT:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Acesso demo em 1 clique desabilitado. Faça login com suas credenciais.",
        )
    db = get_db()
    demo_user = db.ensure_demo_user_seeded()
    token = create_jwt(demo_user["id"], demo_user["email"], remember_me=True)
    return {"access_token": token, "token_type": "bearer", "user": demo_user}


@app.get("/api/auth/me")
def get_me(user: dict[str, Any] = Depends(get_current_user)):
    return {"user": user}


@app.put("/api/auth/credentials")
def update_credentials(req: CredentialsUpdateRequest, user: dict[str, Any] = Depends(get_current_user)):
    db = get_db()
    row = db.fetchone("SELECT * FROM users WHERE id = %s", (user["id"],))
    if not row or not verify_password(req.current_password, row["password_hash"]):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Senha atual incorreta")

    new_email = req.new_email.strip().lower() if req.new_email else row["email"]
    if new_email != row["email"]:
        taken = db.fetchone("SELECT id FROM users WHERE email = %s AND id != %s", (new_email, user["id"]))
        if taken:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Este e-mail já está em uso")

    new_hash = hash_password(req.new_password) if req.new_password else row["password_hash"]
    new_name = req.name.strip() if req.name else row["name"]
    new_company = req.company_name.strip() if req.company_name is not None else row["company_name"]
    new_cnpj = req.cnpj.strip() if req.cnpj is not None else row["cnpj"]

    db.execute(
        """
        UPDATE users
        SET email = %s, password_hash = %s, name = %s, company_name = %s, cnpj = %s
        WHERE id = %s
        """,
        (new_email, new_hash, new_name, new_company, new_cnpj, user["id"]),
    )
    updated_user = db.fetchone(f"SELECT {_USER_PUBLIC_COLS} FROM users WHERE id = %s", (user["id"],))
    new_token = create_jwt(user["id"], new_email, remember_me=True)
    return {"access_token": new_token, "token_type": "bearer", "user": updated_user}


@app.patch("/api/profile/settings")
def update_profile_settings(req: ProfileSettingsUpdate, user: dict[str, Any] = Depends(get_current_user)):
    db = get_db()
    updates = req.model_dump(exclude_unset=True)
    if updates:
        sets = ", ".join(f"{k} = %s" for k in updates.keys())
        db.execute(f"UPDATE users SET {sets} WHERE id = %s", tuple(updates.values()) + (user["id"],))
    updated_user = db.fetchone(f"SELECT {_USER_PUBLIC_COLS} FROM users WHERE id = %s", (user["id"],))
    return {"user": updated_user}


@app.get("/api/profile/export")
def export_profile_json(user: dict[str, Any] = Depends(get_current_user)):
    db = get_db()
    uid = user["id"]
    vault_docs = db.fetchall("SELECT * FROM vault_documents WHERE user_id = %s ORDER BY created_at DESC", (uid,))
    for d in vault_docs:
        d.pop("storage_path", None)
    return {
        "exported_at": _now_iso(),
        "version": "3.0.0",
        "user": user,
        "accounts": db.fetchall("SELECT * FROM accounts WHERE user_id = %s ORDER BY scope ASC, name ASC", (uid,)),
        "credit_cards": db.fetchall("SELECT * FROM credit_cards WHERE user_id = %s ORDER BY created_at ASC", (uid,)),
        "transactions": db.fetchall("SELECT * FROM transactions WHERE user_id = %s AND deleted_at IS NULL ORDER BY occurred_on DESC", (uid,)),
        "goals": db.fetchall("SELECT * FROM goals WHERE user_id = %s ORDER BY priority ASC", (uid,)),
        "goal_contributions": db.fetchall("SELECT * FROM goal_contributions WHERE user_id = %s ORDER BY created_at DESC", (uid,)),
        "category_budgets": db.fetchall("SELECT * FROM category_budgets WHERE user_id = %s ORDER BY category ASC", (uid,)),
        "me_monthly_records": db.fetchall("SELECT * FROM me_monthly_records WHERE user_id = %s ORDER BY competence_month ASC", (uid,)),
        "vault_folders": db.fetchall("SELECT * FROM vault_folders WHERE user_id = %s ORDER BY scope ASC, sort_order ASC", (uid,)),
        "vault_documents": vault_docs,
        "account_adjustments": db.fetchall("SELECT * FROM account_adjustments WHERE user_id = %s ORDER BY created_at DESC", (uid,)),
    }


@app.post("/api/profile/reset-sample-data")
def reset_sample_data(req: ResetSampleDataRequest, user: dict[str, Any] = Depends(get_current_user)):
    if req.confirm_text.strip().upper() != "ZERAR":
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Digite ZERAR para confirmar a limpeza.")
    db = get_db()
    uid = user["id"]
    with db.transaction() as tx_db:
        for tbl in (
            "goal_contributions",
            "account_adjustments",
            "vault_documents",
            "vault_folders",
            "transactions",
            "credit_cards",
            "category_budgets",
            "goals",
            "me_monthly_records",
            "balance_snapshots",
            "accounts",
        ):
            tx_db.execute(f"DELETE FROM {tbl} WHERE user_id = %s", (uid,))

        now = _now_iso()
        tx_db.execute(
            "INSERT INTO accounts (id, user_id, scope, name, account_type, balance, currency, updated_at) VALUES (%s, %s, %s, %s, %s, %s, %s, %s)",
            (str(uuid.uuid4()), uid, "PF", "Conta Principal PF", "checking", 0.0, "BRL", now),
        )
        tx_db.execute(
            "INSERT INTO accounts (id, user_id, scope, name, account_type, balance, currency, updated_at) VALUES (%s, %s, %s, %s, %s, %s, %s, %s)",
            (str(uuid.uuid4()), uid, "PJ_ME", "Conta Principal PJ/ME", "pj_me", 0.0, "BRL", now),
        )
        tx_db.execute("UPDATE users SET is_demo_mode = %s WHERE id = %s", (False, uid))

    # Remove uploads binários do usuário no disco e recria pastas vazias padrão
    user_dir = (VAULT_STORAGE_DIR / uid).resolve()
    if VAULT_STORAGE_DIR.resolve() in user_dir.parents and user_dir.exists():
        shutil.rmtree(user_dir, ignore_errors=True)
    db.ensure_v3_vault_folders(uid, force=True)
    return {"ok": True, "is_demo_mode": False}


@app.get("/api/dashboard")
def get_dashboard(
    scope: Literal["PF", "PJ_ME"] = Query(default="PF"),
    month: Optional[str] = Query(default=None),
    user: dict[str, Any] = Depends(get_current_user),
):
    db = get_db()
    uid = user["id"]
    target_month = month if (month and len(month) == 7 and month[4] == "-") else date.today().strftime("%Y-%m")

    all_accounts = db.fetchall("SELECT * FROM accounts WHERE user_id = %s ORDER BY scope ASC, name ASC", (uid,))
    scoped_accounts = [
        a for a in all_accounts
        if (a.get("scope") or ("PJ_ME" if a["account_type"] == "pj_me" else "PF")) == scope
    ]
    snapshots = db.fetchall("SELECT * FROM balance_snapshots WHERE user_id = %s ORDER BY snapshot_date ASC", (uid,))
    all_txs = db.fetchall(
        "SELECT * FROM transactions WHERE user_id = %s AND deleted_at IS NULL ORDER BY COALESCE(due_date, occurred_on) DESC, created_at DESC",
        (uid,),
    )
    scoped_txs = [t for t in all_txs if t["cost_center"] == scope]
    all_goals = db.fetchall("SELECT * FROM goals WHERE user_id = %s ORDER BY is_emergency_fund DESC, priority ASC, created_at ASC", (uid,))
    scoped_goals = [g for g in all_goals if (g.get("scope") or "PF") == scope]
    me_records = db.fetchall("SELECT * FROM me_monthly_records WHERE user_id = %s ORDER BY competence_month ASC", (uid,))
    all_cards = db.fetchall("SELECT * FROM credit_cards WHERE user_id = %s ORDER BY created_at ASC", (uid,))
    scoped_cards = [c for c in all_cards if (c.get("scope") or "PF") == scope]
    all_budgets = db.fetchall("SELECT * FROM category_budgets WHERE user_id = %s ORDER BY category ASC", (uid,))

    all_folders = db.fetchall("SELECT * FROM vault_folders WHERE user_id = %s ORDER BY sort_order ASC, created_at ASC", (uid,))
    folder_scope_map = {str(f["id"]): f["scope"] for f in all_folders}
    all_vault_docs = db.fetchall("SELECT * FROM vault_documents WHERE user_id = %s ORDER BY created_at DESC", (uid,))
    scoped_vault_docs = [
        {**{k: v for k, v in d.items() if k != "storage_path"}, "has_file": bool(d.get("storage_path"))}
        for d in all_vault_docs
        if _infer_doc_scope(d, folder_scope_map) == scope
    ]
    doc_counts_by_folder: dict[str, int] = {}
    doc_counts_by_slug: dict[str, int] = {}
    for d in scoped_vault_docs:
        if d.get("folder_id"):
            doc_counts_by_folder[str(d["folder_id"])] = doc_counts_by_folder.get(str(d["folder_id"]), 0) + 1
        fk = str(d.get("folder_key") or "")
        if fk:
            doc_counts_by_slug[fk] = doc_counts_by_slug.get(fk, 0) + 1

    scoped_folders = []
    for f in all_folders:
        if f["scope"] == scope:
            fid_str = str(f["id"])
            item = dict(f)
            item["doc_count"] = doc_counts_by_folder.get(fid_str, doc_counts_by_slug.get(f["slug"], 0))
            scoped_folders.append(item)

    budgets = calc_category_budgets(scoped_txs, all_budgets, month=target_month, scope=scope)
    emergency_fund = calc_emergency_fund(scoped_txs, scoped_goals, scoped_accounts, me_records, user, scope=scope)
    goals_reconciliation = calc_goals_reconciliation(scoped_goals, scoped_accounts, scope=scope)
    reserved_liquid = float(goals_reconciliation.get("reserved_liquid_total") or 0.0)
    unspent_essential = float((budgets.get("summary") or {}).get("unspent_essential_budget") or 0.0)

    cashflow = calc_cashflow_live(
        scoped_txs,
        scoped_accounts,
        scoped_cards,
        month=target_month,
        scope=scope,
        reserved_liquid_total=reserved_liquid,
        unspent_essential_budget=unspent_essential,
    )
    bento = build_bento_data(snapshots, scoped_txs, scoped_goals, scoped_accounts, scope=scope, month=target_month)
    fator_r = analyze_fator_r(me_records)
    commitment = calc_income_commitment(scoped_txs, me_records, user, scope=scope, month=target_month)
    projection = calc_monthly_projection(scoped_txs, scoped_goals, user, scope=scope)
    pj_dre = calc_pj_dre_and_tax_provision(all_txs, me_records, fator_r, all_accounts, month=target_month) if scope == "PJ_ME" else None
    acc_adjustments = db.fetchall("SELECT * FROM account_adjustments WHERE user_id = %s ORDER BY created_at DESC LIMIT 20", (uid,))
    pending_review_count = sum(1 for t in scoped_txs if t.get("needs_review"))

    return {
        "scope": scope,
        "month": target_month,
        "user": user,
        "is_demo_mode": bool(user.get("is_demo_mode", True)),
        "pending_review_count": pending_review_count,
        "accounts": scoped_accounts,
        "all_accounts": all_accounts,
        "account_adjustments": acc_adjustments,
        "bento": bento,
        "cashflow": cashflow,
        "budgets": budgets,
        "emergency_fund": emergency_fund,
        "goals_reconciliation": goals_reconciliation,
        "pj_dre": pj_dre,
        "fator_r": fator_r,
        "commitment": commitment,
        "projection": projection,
        "goals": scoped_goals,
        "transactions": scoped_txs,
        "credit_cards": scoped_cards,
        "vault_folders": scoped_folders,
        "vault_documents": scoped_vault_docs,
    }


@app.get("/api/accounts")
def list_accounts(
    scope: Optional[Literal["PF", "PJ_ME"]] = Query(default=None),
    user: dict[str, Any] = Depends(get_current_user),
):
    db = get_db()
    rows = db.fetchall("SELECT * FROM accounts WHERE user_id = %s ORDER BY scope ASC, name ASC", (user["id"],))
    if scope:
        rows = [a for a in rows if (a.get("scope") or ("PJ_ME" if a["account_type"] == "pj_me" else "PF")) == scope]
    adjustments = db.fetchall("SELECT * FROM account_adjustments WHERE user_id = %s ORDER BY created_at DESC LIMIT 30", (user["id"],))
    return {"items": rows, "adjustments": adjustments}


@app.post("/api/accounts", status_code=status.HTTP_201_CREATED)
def create_account(req: AccountCreate, user: dict[str, Any] = Depends(get_current_user)):
    db = get_db()
    aid = str(uuid.uuid4())
    now = _now_iso()
    db.execute(
        "INSERT INTO accounts (id, user_id, scope, name, account_type, balance, currency, updated_at) VALUES (%s, %s, %s, %s, %s, %s, %s, %s)",
        (aid, user["id"], req.scope, req.name.strip(), req.account_type, round(req.balance, 2), req.currency, now),
    )
    return {"account": db.fetchone("SELECT * FROM accounts WHERE id = %s", (aid,))}


@app.patch("/api/accounts/{acc_id}")
def update_account(acc_id: str, req: AccountUpdate, user: dict[str, Any] = Depends(get_current_user)):
    if not _is_valid_uuid(acc_id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Conta não encontrada")
    db = get_db()
    existing = db.fetchone("SELECT * FROM accounts WHERE id = %s AND user_id = %s", (acc_id, user["id"]))
    if not existing:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Conta não encontrada")
    updates = req.model_dump(exclude_unset=True)
    reason = str(updates.pop("adjustment_reason", None) or "Ajuste manual de saldo")[:160]
    if updates:
        now = _now_iso()
        updates["updated_at"] = now
        with db.transaction() as tx_db:
            if "balance" in updates:
                prev_bal = round(float(existing["balance"]), 2)
                new_bal = round(float(updates["balance"]), 2)
                updates["balance"] = new_bal
                delta = round(new_bal - prev_bal, 2)
                if delta != 0:
                    tx_db.execute(
                        """
                        INSERT INTO account_adjustments (id, user_id, account_id, previous_balance, new_balance, delta, reason, created_at)
                        VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
                        """,
                        (str(uuid.uuid4()), user["id"], acc_id, prev_bal, new_bal, delta, reason, now),
                    )
            sets = ", ".join(f"{k} = %s" for k in updates)
            tx_db.execute(f"UPDATE accounts SET {sets} WHERE id = %s AND user_id = %s", tuple(updates.values()) + (acc_id, user["id"]))
    return {"account": db.fetchone("SELECT * FROM accounts WHERE id = %s", (acc_id,))}


@app.delete("/api/accounts/{acc_id}")
def delete_account(acc_id: str, user: dict[str, Any] = Depends(get_current_user)):
    if not _is_valid_uuid(acc_id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Conta não encontrada")
    db = get_db()
    existing = db.fetchone("SELECT id FROM accounts WHERE id = %s AND user_id = %s", (acc_id, user["id"]))
    if not existing:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Conta não encontrada")
    db.execute("UPDATE transactions SET account_id = NULL WHERE account_id = %s AND user_id = %s", (acc_id, user["id"]))
    db.execute("UPDATE goals SET linked_account_id = NULL WHERE linked_account_id = %s AND user_id = %s", (acc_id, user["id"]))
    db.execute("DELETE FROM accounts WHERE id = %s AND user_id = %s", (acc_id, user["id"]))
    return {"deleted": True, "id": acc_id}


@app.get("/api/credit-cards")
def list_credit_cards(
    scope: Optional[Literal["PF", "PJ_ME"]] = Query(default=None),
    user: dict[str, Any] = Depends(get_current_user),
):
    db = get_db()
    rows = db.fetchall("SELECT * FROM credit_cards WHERE user_id = %s ORDER BY created_at ASC", (user["id"],))
    if scope:
        rows = [c for c in rows if c["scope"] == scope]
    return {"items": rows}


@app.post("/api/credit-cards", status_code=status.HTTP_201_CREATED)
def create_credit_card(req: CreditCardCreate, user: dict[str, Any] = Depends(get_current_user)):
    db = get_db()
    cid = str(uuid.uuid4())
    now = _now_iso()
    db.execute(
        """
        INSERT INTO credit_cards (id, user_id, scope, name, brand, closing_day, due_day, credit_limit, accent_color, created_at)
        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
        """,
        (cid, user["id"], req.scope, req.name.strip(), req.brand.strip(), req.closing_day, req.due_day, round(req.credit_limit, 2), req.accent_color, now),
    )
    return {"card": db.fetchone("SELECT * FROM credit_cards WHERE id = %s", (cid,))}


@app.patch("/api/credit-cards/{card_id}")
def update_credit_card(card_id: str, req: CreditCardUpdate, user: dict[str, Any] = Depends(get_current_user)):
    if not _is_valid_uuid(card_id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Cartão não encontrado")
    db = get_db()
    existing = db.fetchone("SELECT * FROM credit_cards WHERE id = %s AND user_id = %s", (card_id, user["id"]))
    if not existing:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Cartão não encontrado")
    updates = req.model_dump(exclude_unset=True)
    if updates:
        sets = ", ".join(f"{k} = %s" for k in updates)
        db.execute(f"UPDATE credit_cards SET {sets} WHERE id = %s AND user_id = %s", tuple(updates.values()) + (card_id, user["id"]))
    return {"card": db.fetchone("SELECT * FROM credit_cards WHERE id = %s", (card_id,))}


@app.delete("/api/credit-cards/{card_id}")
def delete_credit_card(card_id: str, user: dict[str, Any] = Depends(get_current_user)):
    if not _is_valid_uuid(card_id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Cartão não encontrado")
    db = get_db()
    existing = db.fetchone("SELECT id FROM credit_cards WHERE id = %s AND user_id = %s", (card_id, user["id"]))
    if not existing:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Cartão não encontrado")
    db.execute("UPDATE transactions SET credit_card_id = NULL WHERE credit_card_id = %s AND user_id = %s", (card_id, user["id"]))
    db.execute("DELETE FROM credit_cards WHERE id = %s AND user_id = %s", (card_id, user["id"]))
    return {"deleted": True, "id": card_id}


@app.post("/api/credit-cards/{card_id}/pay-statement")
def pay_card_statement(card_id: str, req: PayStatementRequest, user: dict[str, Any] = Depends(get_current_user)):
    if not _is_valid_uuid(card_id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Cartão não encontrado")
    db = get_db()
    card = db.fetchone("SELECT * FROM credit_cards WHERE id = %s AND user_id = %s", (card_id, user["id"]))
    if not card:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Cartão não encontrado")

    txs = db.fetchall(
        "SELECT * FROM transactions WHERE user_id = %s AND credit_card_id = %s AND status = %s AND deleted_at IS NULL ORDER BY COALESCE(due_date, occurred_on) ASC, created_at ASC",
        (user["id"], card_id, "pending"),
    )
    to_pay = [t for t in txs if str(t.get("card_statement_month") or t.get("due_date") or t["occurred_on"])[:7] == req.month]
    total_open = round(sum(float(t["amount"]) for t in to_pay), 2)
    req_amount = getattr(req, "amount", None)
    target_pay = round(min(float(req_amount), total_open), 2) if (req_amount is not None and float(req_amount) > 0) else total_open
    if target_pay <= 0 or total_open <= 0:
        return {"paid_count": 0, "paid_amount": 0.0, "remaining_amount": total_open, "month": req.month}

    now = _now_iso()
    today_iso = date.today().isoformat()
    remaining_to_pay = target_pay
    paid_count = 0
    actual_paid = 0.0

    with db.transaction() as tx_db:
        for t in to_pay:
            if remaining_to_pay <= 0.009:
                break
            amt = round(float(t["amount"]), 2)
            if amt <= remaining_to_pay + 0.009:
                tx_db.execute(
                    "UPDATE transactions SET status = %s, paid_on = %s, updated_at = %s WHERE id = %s",
                    ("paid", today_iso, now, t["id"]),
                )
                actual_paid = round(actual_paid + amt, 2)
                remaining_to_pay = round(remaining_to_pay - amt, 2)
                paid_count += 1
            else:
                # Pagamento parcial: divide item sem duplicar despesa nem distorcer orçamento
                paid_part = round(remaining_to_pay, 2)
                rest_part = round(amt - paid_part, 2)
                tx_db.execute(
                    "UPDATE transactions SET amount = %s, status = %s, paid_on = %s, updated_at = %s WHERE id = %s",
                    (paid_part, "paid", today_iso, now, t["id"]),
                )
                rest_id = str(uuid.uuid4())
                tx_db.execute(
                    """
                    INSERT INTO transactions (
                        id, user_id, account_id, client_mutation_id, description, amount, tx_type, category,
                        subcategory, cost_center, payment_method, is_fixed, is_recurring, recurrence_day,
                        is_deductible_me, status, due_date, credit_card_id, installment_group_id,
                        installment_number, installment_total, source, ai_confidence, ai_rationale,
                        ai_raw, occurred_on, competence_month, paid_on, transfer_group_id,
                        card_statement_month, needs_review, is_adjustment, external_ref, budget_bucket,
                        created_at, updated_at
                    ) VALUES (
                        %s, %s, %s, %s, %s, %s, %s, %s,
                        %s, %s, %s, %s, %s, %s,
                        %s, %s, %s, %s, %s,
                        %s, %s, %s, %s, %s,
                        %s, %s, %s, %s, %s,
                        %s, %s, %s, %s, %s,
                        %s, %s
                    )
                    """,
                    (
                        rest_id,
                        user["id"],
                        t.get("account_id"),
                        f"part-{uuid.uuid4()}",
                        t["description"],
                        rest_part,
                        t["tx_type"],
                        t["category"],
                        "Saldo remanescente da fatura",
                        t["cost_center"],
                        t["payment_method"],
                        t.get("is_fixed", False),
                        t.get("is_recurring", False),
                        t.get("recurrence_day"),
                        t.get("is_deductible_me", False),
                        "pending",
                        t.get("due_date"),
                        t.get("credit_card_id"),
                        t.get("installment_group_id"),
                        t.get("installment_number"),
                        t.get("installment_total"),
                        t.get("source", "manual"),
                        t.get("ai_confidence"),
                        t.get("ai_rationale", ""),
                        None,
                        t["occurred_on"],
                        t.get("competence_month") or str(t["occurred_on"])[:7],
                        None,
                        None,
                        t.get("card_statement_month") or req.month,
                        bool(t.get("needs_review", False)),
                        False,
                        None,
                        t.get("budget_bucket", ""),
                        now,
                        now,
                    ),
                )
                actual_paid = round(actual_paid + paid_part, 2)
                remaining_to_pay = 0.0
                paid_count += 1

        if actual_paid > 0:
            _adjust_account_balance(tx_db, user["id"], card["scope"], getattr(req, "account_id", None), -actual_paid, now)

    return {
        "paid_count": paid_count,
        "paid_amount": round(actual_paid, 2),
        "remaining_amount": round(max(0.0, total_open - actual_paid), 2),
        "month": req.month,
    }


@app.post("/api/credit-cards/{card_id}/refund-statement")
def refund_card_statement(card_id: str, req: PayStatementRequest, user: dict[str, Any] = Depends(get_current_user)):
    if not _is_valid_uuid(card_id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Cartão não encontrado")
    db = get_db()
    card = db.fetchone("SELECT * FROM credit_cards WHERE id = %s AND user_id = %s", (card_id, user["id"]))
    if not card:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Cartão não encontrado")

    txs = db.fetchall(
        "SELECT * FROM transactions WHERE user_id = %s AND credit_card_id = %s AND status = %s AND deleted_at IS NULL",
        (user["id"], card_id, "paid"),
    )
    to_refund = [t for t in txs if str(t.get("card_statement_month") or t.get("due_date") or t["occurred_on"])[:7] == req.month]
    if not to_refund:
        return {"refunded_count": 0, "refunded_amount": 0.0, "month": req.month}

    now = _now_iso()
    refunded_amount = round(sum(float(t["amount"]) for t in to_refund), 2)
    with db.transaction() as tx_db:
        for t in to_refund:
            tx_db.execute(
                "UPDATE transactions SET status = %s, paid_on = %s, updated_at = %s WHERE id = %s",
                ("pending", None, now, t["id"]),
            )
        if refunded_amount > 0:
            _adjust_account_balance(tx_db, user["id"], card["scope"], getattr(req, "account_id", None), refunded_amount, now)

    return {"refunded_count": len(to_refund), "refunded_amount": refunded_amount, "month": req.month}


@app.get("/api/budgets")
def list_budgets(
    scope: Optional[Literal["PF", "PJ_ME"]] = Query(default=None),
    month: Optional[str] = Query(default=None),
    user: dict[str, Any] = Depends(get_current_user),
):
    db = get_db()
    sc = scope or "PF"
    target_month = month or date.today().strftime("%Y-%m")
    txs = db.fetchall("SELECT * FROM transactions WHERE user_id = %s AND deleted_at IS NULL", (user["id"],))
    budgets = db.fetchall("SELECT * FROM category_budgets WHERE user_id = %s ORDER BY category ASC", (user["id"],))
    return calc_category_budgets(txs, budgets, target_month, sc)


@app.put("/api/budgets")
def upsert_budget(req: CategoryBudgetUpsert, user: dict[str, Any] = Depends(get_current_user)):
    db = get_db()
    now = _now_iso()
    cat = req.category.strip()
    existing = db.fetchone(
        "SELECT id FROM category_budgets WHERE user_id = %s AND scope = %s AND category = %s",
        (user["id"], req.scope, cat),
    )
    if existing:
        db.execute(
            "UPDATE category_budgets SET monthly_limit = %s, updated_at = %s WHERE id = %s",
            (round(req.monthly_limit, 2), now, existing["id"]),
        )
        bid = existing["id"]
    else:
        bid = str(uuid.uuid4())
        db.execute(
            "INSERT INTO category_budgets (id, user_id, scope, category, monthly_limit, updated_at) VALUES (%s, %s, %s, %s, %s, %s)",
            (bid, user["id"], req.scope, cat, round(req.monthly_limit, 2), now),
        )
    return {"budget": db.fetchone("SELECT * FROM category_budgets WHERE id = %s", (bid,))}


@app.delete("/api/budgets/{budget_id}")
def delete_budget(budget_id: str, user: dict[str, Any] = Depends(get_current_user)):
    if not _is_valid_uuid(budget_id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Orçamento não encontrado")
    db = get_db()
    existing = db.fetchone("SELECT id FROM category_budgets WHERE id = %s AND user_id = %s", (budget_id, user["id"]))
    if not existing:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Orçamento não encontrado")
    db.execute("DELETE FROM category_budgets WHERE id = %s AND user_id = %s", (budget_id, user["id"]))
    return {"deleted": True, "id": budget_id}


@app.get("/api/transactions")
def list_transactions(
    cost_center: Optional[str] = Query(default=None),
    tx_type: Optional[str] = Query(default=None),
    fixed_only: bool = Query(default=False),
    tx_status: Optional[str] = Query(default=None, alias="status"),
    source: Optional[str] = Query(default=None),
    needs_review: Optional[bool] = Query(default=None),
    q: Optional[str] = Query(default=None),
    user: dict[str, Any] = Depends(get_current_user),
):
    db = get_db()
    rows = db.fetchall(
        "SELECT * FROM transactions WHERE user_id = %s AND deleted_at IS NULL ORDER BY COALESCE(due_date, occurred_on) DESC, created_at DESC",
        (user["id"],),
    )
    if cost_center in ("PF", "PJ_ME"):
        rows = [r for r in rows if r["cost_center"] == cost_center]
    if tx_type in ("expense", "income", "transfer"):
        rows = [r for r in rows if r["tx_type"] == tx_type]
    if tx_status in ("paid", "pending"):
        rows = [r for r in rows if (r.get("status") or "paid") == tx_status]
    if fixed_only:
        rows = [r for r in rows if r["is_fixed"] or r["is_recurring"]]
    if source:
        rows = [r for r in rows if r["source"] == source]
    if needs_review is not None:
        rows = [r for r in rows if bool(r.get("needs_review")) == needs_review]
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
    with db.transaction() as tx_db:
        tx, already = _create_tx_for_user(tx_db, user["id"], req.model_dump())
    return {"transaction": tx, "already_synced": already}


@app.post("/api/transactions/transfer-pj-to-pf", status_code=status.HTTP_201_CREATED)
def transfer_pj_to_pf(req: TransferPjToPfRequest, user: dict[str, Any] = Depends(get_current_user)):
    db = get_db()
    occ = str(req.occurred_on or date.today().isoformat())[:10]
    is_pro = req.transfer_type == "pro_labore"
    label_pj = "Transferência Pró-Labore → PF" if is_pro else "Distribuição de Lucros → PF"
    label_pf = "Pró-Labore Recebido (ME)" if is_pro else "Distribuição de Lucros Recebida (ME)"
    cat = "Pró-Labore" if is_pro else "Distribuição de Lucros"
    group_id = str(uuid.uuid4())
    rday = date.fromisoformat(occ).day

    with db.transaction() as tx_db:
        pj_tx, _ = _create_tx_for_user(
            tx_db,
            user["id"],
            {
                "description": label_pj,
                "amount": req.amount,
                "tx_type": "expense",
                "category": cat,
                "subcategory": req.notes or "Retirada Sócia",
                "cost_center": "PJ_ME",
                "payment_method": "pix",
                "is_fixed": is_pro,
                "is_recurring": True,
                "recurrence_day": rday,
                "is_deductible_me": is_pro,
                "status": "paid",
                "due_date": occ,
                "occurred_on": occ,
                "paid_on": occ,
                "transfer_group_id": group_id,
                "source": "manual",
            },
        )
        pf_tx, _ = _create_tx_for_user(
            tx_db,
            user["id"],
            {
                "description": label_pf,
                "amount": req.amount,
                "tx_type": "income",
                "category": cat,
                "subcategory": req.notes or ("Isento IR" if not is_pro else "Salário Sócio"),
                "cost_center": "PF",
                "payment_method": "pix",
                "is_fixed": is_pro,
                "is_recurring": True,
                "recurrence_day": rday,
                "is_deductible_me": False,
                "status": "paid",
                "due_date": occ,
                "occurred_on": occ,
                "paid_on": occ,
                "transfer_group_id": group_id,
                "source": "manual",
            },
        )
    return {"ok": True, "transfer_group_id": group_id, "pj_transaction": pj_tx, "pf_transaction": pf_tx}


@app.post("/api/transactions/generate-recurring")
def generate_recurring(req: GenerateRecurringRequest, user: dict[str, Any] = Depends(get_current_user)):
    db = get_db()
    yr, mo = [int(x) for x in req.target_month.split("-")]
    days_in_mo = calendar.monthrange(yr, mo)[1]
    all_txs = db.fetchall(
        "SELECT * FROM transactions WHERE user_id = %s AND cost_center = %s AND deleted_at IS NULL ORDER BY occurred_on DESC",
        (user["id"], req.scope),
    )
    existing_in_month = {
        t["description"].strip().lower()
        for t in all_txs
        if str(t.get("competence_month") or t.get("due_date") or t["occurred_on"])[:7] == req.target_month
    }
    templates: dict[str, dict[str, Any]] = {}
    for t in all_txs:
        if (t.get("is_fixed") or t.get("is_recurring")) and int(t.get("installment_total") or 1) <= 1 and not t.get("transfer_group_id"):
            k = t["description"].strip().lower()
            if k not in templates:
                templates[k] = t

    created = []
    with db.transaction() as tx_db:
        for k, tmpl in templates.items():
            if k in existing_in_month:
                continue
            rday = min(days_in_mo, max(1, int(tmpl.get("recurrence_day") or 10)))
            ddt = date(yr, mo, rday).isoformat()
            new_tx, _ = _create_tx_for_user(
                tx_db,
                user["id"],
                {
                    "description": tmpl["description"],
                    "amount": tmpl["amount"],
                    "tx_type": tmpl["tx_type"],
                    "category": tmpl["category"],
                    "subcategory": tmpl.get("subcategory", ""),
                    "cost_center": req.scope,
                    "account_id": tmpl.get("account_id"),
                    "payment_method": tmpl.get("payment_method", "boleto"),
                    "is_fixed": tmpl.get("is_fixed", True),
                    "is_recurring": True,
                    "recurrence_day": rday,
                    "is_deductible_me": bool(tmpl.get("is_deductible_me", False)) and req.scope == "PJ_ME" and tmpl["tx_type"] == "expense",
                    "budget_bucket": tmpl.get("budget_bucket", ""),
                    "status": "pending",
                    "due_date": ddt,
                    "occurred_on": ddt,
                    "competence_month": req.target_month,
                    "source": "manual",
                },
            )
            created.append(new_tx)
    return {"created_count": len(created), "items": created}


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
    apply_to_series = bool(updates.pop("apply_to_series", False))
    if not updates:
        return {"transaction": existing, "series_updated": 0}

    now = _now_iso()
    old_status = existing.get("status") or "paid"
    old_amt = round(float(existing["amount"]), 2)
    old_ttype = existing["tx_type"]
    old_cc = existing["cost_center"]
    old_acc = existing.get("account_id")

    new_status = updates.get("status", old_status)
    amt = round(float(updates.get("amount", old_amt)), 2)
    ttype = updates.get("tx_type", old_ttype)
    cc = updates.get("cost_center", old_cc)
    new_acc = updates.get("account_id", old_acc)

    if "is_deductible_me" in updates or "cost_center" in updates or "tx_type" in updates:
        updates["is_deductible_me"] = bool(updates.get("is_deductible_me", existing.get("is_deductible_me"))) and cc == "PJ_ME" and ttype == "expense"

    if "credit_card_id" in updates and updates["credit_card_id"] and not _is_valid_uuid(updates["credit_card_id"]):
        updates["credit_card_id"] = None

    if "status" in updates:
        if old_status == "pending" and new_status == "paid":
            updates.setdefault("paid_on", date.today().isoformat())
        elif new_status == "pending":
            updates["paid_on"] = None

    series_updated = 0
    with db.transaction() as tx_db:
        old_impact = (old_amt if old_ttype == "income" else (-old_amt if old_ttype == "expense" else 0.0)) if old_status == "paid" else 0.0
        new_impact = (amt if ttype == "income" else (-amt if ttype == "expense" else 0.0)) if new_status == "paid" else 0.0

        if old_acc == new_acc and old_cc == cc:
            net_delta = round(new_impact - old_impact, 2)
            if net_delta != 0:
                applied_acc = _adjust_account_balance(tx_db, user["id"], cc, new_acc, net_delta, now)
                if applied_acc and "account_id" not in updates:
                    updates["account_id"] = applied_acc
        else:
            if old_impact != 0:
                _adjust_account_balance(tx_db, user["id"], old_cc, old_acc, -old_impact, now)
            if new_impact != 0:
                applied_acc = _adjust_account_balance(tx_db, user["id"], cc, new_acc, new_impact, now)
                if applied_acc:
                    updates["account_id"] = applied_acc

        updates["updated_at"] = now
        sets = ", ".join(f"{k} = %s" for k in updates.keys())
        params = tuple(updates.values()) + (tx_id, user["id"])
        tx_db.execute(f"UPDATE transactions SET {sets} WHERE id = %s AND user_id = %s", params)

        if apply_to_series:
            series_fields = {
                k: v for k, v in updates.items()
                if k in ("amount", "category", "subcategory", "is_deductible_me", "is_fixed", "payment_method", "budget_bucket")
            }
            if series_fields:
                series_fields["updated_at"] = now
                ref_dt = str(existing.get("due_date") or existing["occurred_on"])[:10]
                s_sets = ", ".join(f"{k} = %s" for k in series_fields.keys())
                s_vals = tuple(series_fields.values())
                if existing.get("installment_group_id"):
                    siblings = tx_db.fetchall(
                        "SELECT id FROM transactions WHERE user_id = %s AND installment_group_id = %s AND id != %s AND status = %s AND deleted_at IS NULL AND COALESCE(due_date, occurred_on) >= %s",
                        (user["id"], existing["installment_group_id"], tx_id, "pending", ref_dt),
                    )
                else:
                    siblings = tx_db.fetchall(
                        "SELECT id FROM transactions WHERE user_id = %s AND cost_center = %s AND LOWER(description) = LOWER(%s) AND id != %s AND status = %s AND deleted_at IS NULL AND COALESCE(due_date, occurred_on) > %s",
                        (user["id"], existing["cost_center"], existing["description"], tx_id, "pending", ref_dt),
                    )
                for sib in siblings:
                    tx_db.execute(f"UPDATE transactions SET {s_sets} WHERE id = %s AND user_id = %s", s_vals + (sib["id"], user["id"]))
                    series_updated += 1

    updated = db.fetchone("SELECT * FROM transactions WHERE id = %s", (tx_id,))
    return {"transaction": updated, "series_updated": series_updated}


@app.delete("/api/transactions/{tx_id}")
def delete_transaction(
    tx_id: str,
    cascade_transfer: bool = Query(default=True),
    user: dict[str, Any] = Depends(get_current_user),
):
    if not _is_valid_uuid(tx_id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Lançamento não encontrado")
    db = get_db()
    existing = db.fetchone(
        "SELECT * FROM transactions WHERE id = %s AND user_id = %s AND deleted_at IS NULL",
        (tx_id, user["id"]),
    )
    if not existing:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Lançamento não encontrado")

    now = _now_iso()
    targets = [existing]
    if cascade_transfer and existing.get("transfer_group_id"):
        targets = db.fetchall(
            "SELECT * FROM transactions WHERE user_id = %s AND transfer_group_id = %s AND deleted_at IS NULL",
            (user["id"], existing["transfer_group_id"]),
        ) or [existing]

    deleted_ids = []
    with db.transaction() as tx_db:
        for t in targets:
            if (t.get("status") or "paid") == "paid":
                amt = float(t["amount"])
                ttype = t["tx_type"]
                delta = -amt if ttype == "income" else (amt if ttype == "expense" else 0.0)
                _adjust_account_balance(tx_db, user["id"], t["cost_center"], t.get("account_id"), delta, now)
            tx_db.execute(
                "UPDATE transactions SET deleted_at = %s, updated_at = %s WHERE id = %s AND user_id = %s",
                (now, now, t["id"], user["id"]),
            )
            deleted_ids.append(t["id"])

    return {"deleted": True, "id": tx_id, "deleted_ids": deleted_ids}


@app.post("/api/imports/parse")
async def parse_statement_upload(
    file: UploadFile = File(...),
    scope: Literal["PF", "PJ_ME"] = Form("PF"),
    user: dict[str, Any] = Depends(get_current_user),
):
    raw_bytes = await file.read()
    if not raw_bytes:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Arquivo vazio.")
    if len(raw_bytes) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, detail="Arquivo excede o limite de 15 MB.")
    db = get_db()
    existing_txs = db.fetchall("SELECT * FROM transactions WHERE user_id = %s AND deleted_at IS NULL", (user["id"],))
    return parse_bank_statement(file.filename or "extrato.csv", raw_bytes, scope, existing_txs)


@app.post("/api/imports/commit", status_code=status.HTTP_201_CREATED)
def commit_statement_import(req: StatementImportCommitRequest, user: dict[str, Any] = Depends(get_current_user)):
    db = get_db()
    created_items = []
    skipped_duplicates = 0
    rows = req.rows
    with db.transaction() as tx_db:
        for row in rows:
            if getattr(row, "selected", True) is False:
                continue
            ext_ref = getattr(row, "external_ref", None) or None
            if ext_ref:
                dup = tx_db.fetchone(
                    "SELECT id FROM transactions WHERE user_id = %s AND external_ref = %s AND deleted_at IS NULL",
                    (user["id"], ext_ref),
                )
                if dup:
                    skipped_duplicates += 1
                    continue
            row_scope = row.cost_center if row.cost_center in ("PF", "PJ_ME") else req.scope
            tx, already = _create_tx_for_user(
                tx_db,
                user["id"],
                {
                    "client_mutation_id": f"imp-{ext_ref or uuid.uuid4()}",
                    "description": row.description,
                    "amount": row.amount,
                    "tx_type": row.tx_type,
                    "category": row.category,
                    "cost_center": row_scope,
                    "account_id": req.account_id,
                    "payment_method": row.payment_method,
                    "is_fixed": row.is_fixed,
                    "is_deductible_me": bool(row.is_deductible_me) and row_scope == "PJ_ME" and row.tx_type == "expense",
                    "status": "paid",
                    "due_date": row.occurred_on,
                    "occurred_on": row.occurred_on,
                    "paid_on": row.occurred_on,
                    "external_ref": ext_ref,
                    "ai_rationale": row.ai_rationale or "Importado via extrato OFX/CSV.",
                    "source": "ofx_import",
                },
            )
            if already:
                skipped_duplicates += 1
            else:
                created_items.append(tx)

    return {
        "imported_count": len(created_items),
        "skipped_duplicates": skipped_duplicates,
        "items": created_items,
    }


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
            with db.transaction() as tx_db:
                if item.entity_type == "transaction" and item.method == "POST":
                    payload_with_id = {**p, "client_mutation_id": mut_id}
                    tx, already = _create_tx_for_user(tx_db, uid, payload_with_id)
                    entity_id = tx["id"]
                    if already:
                        op_status = "already_synced"
                elif item.entity_type == "transaction" and item.method == "DELETE":
                    target_id = str(p.get("id") or item.path.rstrip("/").split("/")[-1])
                    now = _now_iso()
                    target_row = None
                    if _is_valid_uuid(target_id):
                        target_row = tx_db.fetchone(
                            "SELECT * FROM transactions WHERE id = %s AND user_id = %s AND deleted_at IS NULL",
                            (target_id, uid),
                        )
                    else:
                        target_row = tx_db.fetchone(
                            "SELECT * FROM transactions WHERE client_mutation_id = %s AND user_id = %s AND deleted_at IS NULL",
                            (target_id, uid),
                        )
                    if target_row:
                        if (target_row.get("status") or "paid") == "paid":
                            amt = float(target_row["amount"])
                            ttype = target_row["tx_type"]
                            delta = -amt if ttype == "income" else (amt if ttype == "expense" else 0.0)
                            _adjust_account_balance(tx_db, uid, target_row["cost_center"], target_row.get("account_id"), delta, now)
                        tx_db.execute(
                            "UPDATE transactions SET deleted_at = %s, updated_at = %s WHERE id = %s AND user_id = %s",
                            (now, now, target_row["id"], uid),
                        )
                    entity_id = target_id
                elif item.entity_type == "goal" and item.method == "POST":
                    gid = str(uuid.uuid4())
                    now = _now_iso()
                    tx_db.execute(
                        """
                        INSERT INTO goals (
                            id, user_id, scope, is_emergency_fund, name, category, target_amount, current_amount,
                            monthly_contribution, annual_yield_rate, target_date, priority, image_url, accent_color,
                            notes, funding_mode, linked_account_id, created_at, updated_at
                        ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                        """,
                        (
                            gid,
                            uid,
                            "PJ_ME" if p.get("scope") == "PJ_ME" else "PF",
                            bool(p.get("is_emergency_fund", False)),
                            p.get("name", "Nova Meta"),
                            p.get("category", "reserva"),
                            float(p.get("target_amount", 10000)),
                            float(p.get("current_amount", 0)),
                            float(p.get("monthly_contribution", 500)),
                            float(p.get("annual_yield_rate", 10.5)),
                            p.get("target_date"),
                            int(p.get("priority", 1)),
                            str(p.get("image_url", ""))[:460000],
                            str(p.get("accent_color", "#E8FF1F"))[:24],
                            str(p.get("notes", ""))[:400],
                            p.get("funding_mode", "reserved"),
                            p.get("linked_account_id") if _is_valid_uuid(str(p.get("linked_account_id") or "")) else None,
                            now,
                            now,
                        ),
                    )
                    entity_id = gid
                elif item.entity_type == "goal" and item.method == "PATCH":
                    gid = str(p.get("id") or item.path.rstrip("/").split("/")[-1])
                    now = _now_iso()
                    fields = {
                        k: v
                        for k, v in p.items()
                        if k in ("scope", "is_emergency_fund", "name", "category", "target_amount", "current_amount", "monthly_contribution", "annual_yield_rate", "target_date", "priority", "image_url", "accent_color", "notes", "funding_mode", "linked_account_id")
                    }
                    if fields and _is_valid_uuid(gid):
                        fields["updated_at"] = now
                        sets = ", ".join(f"{k} = %s" for k in fields)
                        tx_db.execute(f"UPDATE goals SET {sets} WHERE id = %s AND user_id = %s", tuple(fields.values()) + (gid, uid))
                    entity_id = gid
                elif item.entity_type == "me_record" and item.method in ("PUT", "POST"):
                    comp = p.get("competence_month") or item.path.rstrip("/").split("/")[-1]
                    _upsert_me_record(tx_db, uid, comp, p)
                    entity_id = comp
                elif item.entity_type == "vault_document" and item.method == "POST":
                    did = str(uuid.uuid4())
                    now = _now_iso()
                    fk = p.get("folder_key", "fiscal_me")
                    sc = p.get("scope") or ("PF" if fk in PF_DEFAULT_FOLDER_KEYS else "PJ_ME")
                    tx_db.execute(
                        """
                        INSERT INTO vault_documents (id, user_id, scope, folder_key, folder_id, name, meta, amount, competence, transaction_id, doc_type, notes, created_at)
                        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                        """,
                        (
                            did,
                            uid,
                            sc,
                            fk,
                            p.get("folder_id") if _is_valid_uuid(str(p.get("folder_id") or "")) else None,
                            p.get("name", "Documento"),
                            p.get("meta", ""),
                            p.get("amount"),
                            p.get("competence", ""),
                            p.get("transaction_id"),
                            p.get("doc_type", "comprovante"),
                            p.get("notes", ""),
                            now,
                        ),
                    )
                    entity_id = did
                else:
                    op_status = "ignored_unknown_route"

                tx_db.execute(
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
def get_commitment(
    scope: Literal["PF", "PJ_ME"] = Query(default="PF"),
    month: Optional[str] = Query(default=None),
    user: dict[str, Any] = Depends(get_current_user),
):
    db = get_db()
    txs = db.fetchall("SELECT * FROM transactions WHERE user_id = %s AND deleted_at IS NULL", (user["id"],))
    me_records = db.fetchall("SELECT * FROM me_monthly_records WHERE user_id = %s", (user["id"],))
    return calc_income_commitment(txs, me_records, user, scope=scope, month=month)


@app.get("/api/analytics/projection")
def get_projection(
    months: int = Query(default=12, ge=3, le=36),
    expense_reduction_pct: float = Query(default=0.0, ge=0.0, le=60.0),
    extra_contribution: float = Query(default=0.0, ge=0.0),
    annual_yield_rate: float = Query(default=10.5, ge=0.0, le=50.0),
    scope: Literal["PF", "PJ_ME"] = Query(default="PF"),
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
        scope=scope,
    )


@app.get("/api/goals")
def list_goals(
    scope: Optional[Literal["PF", "PJ_ME"]] = Query(default=None),
    user: dict[str, Any] = Depends(get_current_user),
):
    db = get_db()
    goals = db.fetchall("SELECT * FROM goals WHERE user_id = %s ORDER BY is_emergency_fund DESC, priority ASC, created_at ASC", (user["id"],))
    if scope:
        goals = [g for g in goals if (g.get("scope") or "PF") == scope]
    return {"items": goals}


@app.post("/api/goals", status_code=status.HTTP_201_CREATED)
def create_goal(req: GoalCreate, user: dict[str, Any] = Depends(get_current_user)):
    db = get_db()
    gid = str(uuid.uuid4())
    now = _now_iso()
    linked_acc = getattr(req, "linked_account_id", None)
    if linked_acc and not _is_valid_uuid(linked_acc):
        linked_acc = None
    funding_mode = getattr(req, "funding_mode", "reserved") or "reserved"
    db.execute(
        """
        INSERT INTO goals (
            id, user_id, scope, is_emergency_fund, name, category, target_amount, current_amount,
            monthly_contribution, annual_yield_rate, target_date, priority, image_url, accent_color,
            notes, funding_mode, linked_account_id, created_at, updated_at
        ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
        """,
        (
            gid,
            user["id"],
            req.scope,
            req.is_emergency_fund,
            req.name,
            req.category,
            req.target_amount,
            req.current_amount,
            req.monthly_contribution,
            req.annual_yield_rate,
            req.target_date,
            req.priority,
            req.image_url,
            req.accent_color,
            req.notes,
            funding_mode,
            linked_acc,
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
    if "linked_account_id" in updates and updates["linked_account_id"] and not _is_valid_uuid(updates["linked_account_id"]):
        updates["linked_account_id"] = None
    if not updates:
        return {"goal": existing}
    updates["updated_at"] = _now_iso()
    sets = ", ".join(f"{k} = %s" for k in updates)
    db.execute(f"UPDATE goals SET {sets} WHERE id = %s AND user_id = %s", tuple(updates.values()) + (goal_id, user["id"]))
    updated = db.fetchone("SELECT * FROM goals WHERE id = %s", (goal_id,))
    return {"goal": updated}


@app.post("/api/goals/{goal_id}/contribute")
def contribute_goal(goal_id: str, req: GoalContributeRequest, user: dict[str, Any] = Depends(get_current_user)):
    if not _is_valid_uuid(goal_id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Meta não encontrada")
    db = get_db()
    existing = db.fetchone("SELECT * FROM goals WHERE id = %s AND user_id = %s", (goal_id, user["id"]))
    if not existing:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Meta não encontrada")

    amt = round(float(req.amount), 2)
    entry_type = getattr(req, "entry_type", "transfer") or "transfer"
    now = _now_iso()
    occ = str(getattr(req, "occurred_on", None) or date.today().isoformat())[:10]
    notes = str(getattr(req, "notes", "") or "")[:300]
    new_curr = round(max(0.0, float(existing["current_amount"]) + amt), 2)
    cid = str(uuid.uuid4())
    used_acc_id = None

    with db.transaction() as tx_db:
        if entry_type == "transfer":
            pref_acc = getattr(req, "account_id", None) or existing.get("linked_account_id")
            used_acc_id = _adjust_account_balance(tx_db, user["id"], existing.get("scope") or "PF", pref_acc, -amt, now)
        tx_db.execute(
            "UPDATE goals SET current_amount = %s, updated_at = %s WHERE id = %s AND user_id = %s",
            (new_curr, now, goal_id, user["id"]),
        )
        tx_db.execute(
            """
            INSERT INTO goal_contributions (id, user_id, goal_id, account_id, amount, entry_type, occurred_on, notes, created_at)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
            """,
            (cid, user["id"], goal_id, used_acc_id, amt, entry_type, occ, notes, now),
        )

    return {
        "goal": db.fetchone("SELECT * FROM goals WHERE id = %s", (goal_id,)),
        "contribution": db.fetchone("SELECT * FROM goal_contributions WHERE id = %s", (cid,)),
    }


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


@app.get("/api/vault/folders")
def list_vault_folders(
    scope: Optional[Literal["PF", "PJ_ME"]] = Query(default=None),
    user: dict[str, Any] = Depends(get_current_user),
):
    db = get_db()
    folders = db.fetchall("SELECT * FROM vault_folders WHERE user_id = %s ORDER BY sort_order ASC, created_at ASC", (user["id"],))
    docs = db.fetchall("SELECT id, scope, folder_id, folder_key FROM vault_documents WHERE user_id = %s", (user["id"],))
    folder_scope_map = {str(f["id"]): f["scope"] for f in folders}

    counts_by_id: dict[str, int] = {}
    counts_by_slug: dict[tuple[str, str], int] = {}
    for d in docs:
        sc = _infer_doc_scope(d, folder_scope_map)
        if d.get("folder_id"):
            counts_by_id[str(d["folder_id"])] = counts_by_id.get(str(d["folder_id"]), 0) + 1
        fk = str(d.get("folder_key") or "")
        if fk:
            counts_by_slug[(sc, fk)] = counts_by_slug.get((sc, fk), 0) + 1

    items = []
    for f in folders:
        if scope and f["scope"] != scope:
            continue
        row = dict(f)
        row["doc_count"] = counts_by_id.get(str(f["id"]), counts_by_slug.get((f["scope"], f["slug"]), 0))
        items.append(row)
    return {"items": items}


@app.post("/api/vault/folders", status_code=status.HTTP_201_CREATED)
def create_vault_folder(req: VaultFolderCreate, user: dict[str, Any] = Depends(get_current_user)):
    db = get_db()
    fid = str(uuid.uuid4())
    now = _now_iso()
    base_slug = _slugify(req.slug or req.name)
    slug = base_slug
    existing = db.fetchone(
        "SELECT id FROM vault_folders WHERE user_id = %s AND scope = %s AND slug = %s",
        (user["id"], req.scope, slug),
    )
    if existing:
        slug = f"{base_slug}_{fid[:6]}"

    existing_in_scope = db.fetchall("SELECT sort_order FROM vault_folders WHERE user_id = %s AND scope = %s", (user["id"], req.scope))
    next_sort = req.sort_order if req.sort_order is not None else (max([int(f.get("sort_order") or 0) for f in existing_in_scope], default=-1) + 1)

    db.execute(
        """
        INSERT INTO vault_folders (
            id, user_id, scope, slug, name, description, badge_tag, art_preset,
            custom_colors, art_style, seed, label_placement, sort_order, created_at
        ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
        """,
        (
            fid,
            user["id"],
            req.scope,
            slug,
            req.name.strip(),
            req.description.strip(),
            req.badge_tag.strip(),
            req.art_preset,
            req.custom_colors.strip(),
            req.art_style,
            req.seed,
            req.label_placement,
            next_sort,
            now,
        ),
    )
    created = dict(db.fetchone("SELECT * FROM vault_folders WHERE id = %s", (fid,)) or {})
    created["doc_count"] = 0
    return {"folder": created}


@app.patch("/api/vault/folders/{folder_id}")
def update_vault_folder(folder_id: str, req: VaultFolderUpdate, user: dict[str, Any] = Depends(get_current_user)):
    if not _is_valid_uuid(folder_id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Pasta não encontrada")
    db = get_db()
    existing = db.fetchone("SELECT * FROM vault_folders WHERE id = %s AND user_id = %s", (folder_id, user["id"]))
    if not existing:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Pasta não encontrada")
    updates = req.model_dump(exclude_unset=True)
    if updates:
        sets = ", ".join(f"{k} = %s" for k in updates.keys())
        db.execute(f"UPDATE vault_folders SET {sets} WHERE id = %s AND user_id = %s", tuple(updates.values()) + (folder_id, user["id"]))
    return {"folder": db.fetchone("SELECT * FROM vault_folders WHERE id = %s", (folder_id,))}


@app.delete("/api/vault/folders/{folder_id}")
def delete_vault_folder(folder_id: str, user: dict[str, Any] = Depends(get_current_user)):
    if not _is_valid_uuid(folder_id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Pasta não encontrada")
    db = get_db()
    existing = db.fetchone("SELECT * FROM vault_folders WHERE id = %s AND user_id = %s", (folder_id, user["id"]))
    if not existing:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Pasta não encontrada")

    fallback = db.fetchone(
        "SELECT id, slug FROM vault_folders WHERE user_id = %s AND scope = %s AND id != %s ORDER BY sort_order ASC LIMIT 1",
        (user["id"], existing["scope"], folder_id),
    )
    with db.transaction() as tx_db:
        if fallback:
            tx_db.execute(
                "UPDATE vault_documents SET folder_id = %s, folder_key = %s WHERE user_id = %s AND (folder_id = %s OR (scope = %s AND folder_key = %s))",
                (fallback["id"], fallback["slug"], user["id"], folder_id, existing["scope"], existing["slug"]),
            )
        else:
            tx_db.execute(
                "UPDATE vault_documents SET folder_id = NULL WHERE user_id = %s AND folder_id = %s",
                (user["id"], folder_id),
            )
        tx_db.execute("DELETE FROM vault_folders WHERE id = %s AND user_id = %s", (folder_id, user["id"]))
    return {"deleted": True, "id": folder_id}


@app.get("/api/vault/documents")
def list_vault_documents(
    scope: Optional[Literal["PF", "PJ_ME"]] = Query(default=None),
    folder_id: Optional[str] = Query(default=None),
    folder_key: Optional[str] = Query(default=None),
    q: Optional[str] = Query(default=None),
    user: dict[str, Any] = Depends(get_current_user),
):
    db = get_db()
    folders = db.fetchall("SELECT id, scope, slug FROM vault_folders WHERE user_id = %s", (user["id"],))
    folder_scope_map = {str(f["id"]): f["scope"] for f in folders}
    docs = db.fetchall("SELECT * FROM vault_documents WHERE user_id = %s ORDER BY created_at DESC", (user["id"],))

    filtered = []
    ql = (q or "").strip().lower()
    for d in docs:
        doc_scope = _infer_doc_scope(d, folder_scope_map)
        if scope and doc_scope != scope:
            continue
        if folder_id and str(d.get("folder_id") or "") != folder_id:
            continue
        if folder_key and str(d.get("folder_key") or "") != folder_key:
            continue
        if ql:
            hay = " ".join(str(d.get(k) or "") for k in ("name", "meta", "notes", "file_name", "competence", "doc_type")).lower()
            if ql not in hay:
                continue
        clean = {k: v for k, v in d.items() if k != "storage_path"}
        clean["has_file"] = bool(d.get("storage_path"))
        filtered.append(clean)
    return {"items": filtered}


@app.post("/api/vault/documents", status_code=status.HTTP_201_CREATED)
def create_vault_document(req: VaultDocumentCreate, user: dict[str, Any] = Depends(get_current_user)):
    db = get_db()
    did = str(uuid.uuid4())
    now = _now_iso()
    tx_ref = req.transaction_id if (req.transaction_id and _is_valid_uuid(req.transaction_id)) else None
    req_folder_id = getattr(req, "folder_id", None)
    folder_id = req_folder_id if (req_folder_id and _is_valid_uuid(req_folder_id)) else None
    folder_key = req.folder_key
    doc_scope = req.scope

    if folder_id:
        f_row = db.fetchone("SELECT id, scope, slug FROM vault_folders WHERE id = %s AND user_id = %s", (folder_id, user["id"]))
        if f_row:
            doc_scope = f_row["scope"]
            folder_key = f_row["slug"]
    else:
        f_row = db.fetchone(
            "SELECT id, slug FROM vault_folders WHERE user_id = %s AND scope = %s AND slug = %s",
            (user["id"], doc_scope, folder_key),
        )
        if f_row:
            folder_id = f_row["id"]

    db.execute(
        """
        INSERT INTO vault_documents (
            id, user_id, scope, folder_key, folder_id, name, meta, amount, competence,
            transaction_id, doc_type, due_date, notes, created_at
        ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
        """,
        (
            did,
            user["id"],
            doc_scope,
            folder_key,
            folder_id,
            req.name,
            req.meta,
            req.amount,
            req.competence,
            tx_ref,
            getattr(req, "doc_type", "comprovante") or "comprovante",
            getattr(req, "due_date", None),
            getattr(req, "notes", "") or "",
            now,
        ),
    )
    doc = dict(db.fetchone("SELECT * FROM vault_documents WHERE id = %s", (did,)) or {})
    doc.pop("storage_path", None)
    doc["has_file"] = False
    return {"document": doc}


@app.post("/api/vault/documents/upload", status_code=status.HTTP_201_CREATED)
async def upload_vault_document(
    file: UploadFile = File(...),
    scope: Literal["PF", "PJ_ME"] = Form("PF"),
    folder_id: Optional[str] = Form(None),
    folder_key: Optional[str] = Form(None),
    name: str = Form(""),
    doc_type: str = Form("comprovante"),
    competence: str = Form(""),
    amount: Optional[str] = Form(None),
    due_date: Optional[str] = Form(None),
    transaction_id: Optional[str] = Form(None),
    notes: str = Form(""),
    meta: str = Form(""),
    user: dict[str, Any] = Depends(get_current_user),
):
    orig_name = Path(file.filename or "documento.pdf").name
    ext = Path(orig_name).suffix.lower()
    if ext not in ALLOWED_VAULT_EXTENSIONS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Formato não permitido ({ext or 'sem extensão'}). Use PDF, imagem, XML, CSV, OFX ou Office.",
        )

    raw_bytes = await file.read()
    if not raw_bytes:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="O arquivo enviado está vazio.")
    if len(raw_bytes) > MAX_UPLOAD_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="Arquivo excede o limite de 15 MB.",
        )

    db = get_db()
    uid = user["id"]
    resolved_scope = scope
    resolved_folder_id = None
    resolved_folder_key = folder_key or ("pessoal_docs" if scope == "PF" else "fiscal_me")

    if folder_id and _is_valid_uuid(folder_id):
        f_row = db.fetchone("SELECT * FROM vault_folders WHERE id = %s AND user_id = %s", (folder_id, uid))
        if not f_row:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Pasta de destino não encontrada")
        resolved_folder_id = f_row["id"]
        resolved_scope = f_row["scope"]
        resolved_folder_key = f_row["slug"]
    else:
        f_row = db.fetchone(
            "SELECT * FROM vault_folders WHERE user_id = %s AND scope = %s AND slug = %s",
            (uid, resolved_scope, resolved_folder_key),
        )
        if not f_row:
            f_row = db.fetchone(
                "SELECT * FROM vault_folders WHERE user_id = %s AND scope = %s ORDER BY sort_order ASC LIMIT 1",
                (uid, resolved_scope),
            )
        if f_row:
            resolved_folder_id = f_row["id"]
            resolved_folder_key = f_row["slug"]

    did = str(uuid.uuid4())
    rel_storage = f"{uid}/{did}{ext}"
    target_path = _safe_vault_path(rel_storage)
    if not target_path:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Caminho de armazenamento inválido.")
    target_path.parent.mkdir(parents=True, exist_ok=True)
    target_path.write_bytes(raw_bytes)

    parsed_amount: Optional[float] = None
    if amount is not None and amount.strip():
        cleaned_amt = amount.strip().replace("R$", "").replace(" ", "")
        if "," in cleaned_amt and "." in cleaned_amt:
            cleaned_amt = cleaned_amt.replace(".", "").replace(",", ".")
        elif "," in cleaned_amt:
            cleaned_amt = cleaned_amt.replace(",", ".")
        try:
            parsed_amount = round(float(cleaned_amt), 2)
        except ValueError:
            parsed_amount = None

    tx_ref = transaction_id if (transaction_id and _is_valid_uuid(transaction_id)) else None
    clean_due = due_date.strip()[:10] if (due_date and due_date.strip()) else None
    guessed_mime = file.content_type or mimetypes.guess_type(orig_name)[0] or "application/octet-stream"
    display_name = name.strip() or Path(orig_name).stem or "Documento"
    size_label = _human_file_size(len(raw_bytes))
    doc_meta = meta.strip() or f"{doc_type.upper()} · {size_label}"
    now = _now_iso()

    try:
        db.execute(
            """
            INSERT INTO vault_documents (
                id, user_id, scope, folder_key, folder_id, name, meta, amount, competence,
                transaction_id, doc_type, due_date, notes, file_name, mime_type, file_size, storage_path, created_at
            ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
            """,
            (
                did,
                uid,
                resolved_scope,
                resolved_folder_key,
                resolved_folder_id,
                display_name,
                doc_meta,
                parsed_amount,
                competence.strip(),
                tx_ref,
                doc_type.strip() or "comprovante",
                clean_due,
                notes.strip(),
                orig_name,
                guessed_mime,
                len(raw_bytes),
                rel_storage,
                now,
            ),
        )
    except Exception:
        target_path.unlink(missing_ok=True)
        raise

    doc = dict(db.fetchone("SELECT * FROM vault_documents WHERE id = %s", (did,)) or {})
    doc.pop("storage_path", None)
    doc["has_file"] = True
    return {"document": doc}


@app.get("/api/vault/documents/{doc_id}/file")
def download_vault_document_file(
    doc_id: str,
    download: bool = Query(default=False),
    user: dict[str, Any] = Depends(get_current_user),
):
    if not _is_valid_uuid(doc_id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Documento não encontrado")
    db = get_db()
    doc = db.fetchone("SELECT * FROM vault_documents WHERE id = %s AND user_id = %s", (doc_id, user["id"]))
    if not doc or not doc.get("storage_path"):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Arquivo anexo não encontrado para este documento")
    file_path = _safe_vault_path(str(doc["storage_path"]))
    if not file_path or not file_path.is_file():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Arquivo físico ausente no armazenamento")

    safe_fname = re.sub(r'["\\\r\n]', "_", doc.get("file_name") or f"{doc['name']}{file_path.suffix}")
    disp = "attachment" if download else "inline"
    return FileResponse(
        str(file_path),
        media_type=doc.get("mime_type") or "application/octet-stream",
        headers={"Content-Disposition": f'{disp}; filename="{safe_fname}"'},
    )


@app.delete("/api/vault/documents/{doc_id}")
def delete_vault_document(doc_id: str, user: dict[str, Any] = Depends(get_current_user)):
    if not _is_valid_uuid(doc_id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Documento não encontrado")
    db = get_db()
    existing = db.fetchone("SELECT * FROM vault_documents WHERE id = %s AND user_id = %s", (doc_id, user["id"]))
    if not existing:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Documento não encontrado")
    db.execute("DELETE FROM vault_documents WHERE id = %s AND user_id = %s", (doc_id, user["id"]))
    if existing.get("storage_path"):
        f_path = _safe_vault_path(str(existing["storage_path"]))
        if f_path:
            f_path.unlink(missing_ok=True)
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
            "is_deductible_me": bool(result["is_deductible_me"]) and result["cost_center"] == "PJ_ME" and result["tx_type"] == "expense",
            "status": "paid",
            "due_date": result["occurred_on"],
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
    is_ded = bool(parsed["is_deductible_me"]) and parsed["cost_center"] == "PJ_ME" and parsed["tx_type"] == "expense"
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
        "is_deductible_me": is_ded,
        "status": "paid",
        "due_date": parsed["occurred_on"],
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
        doc_scope = parsed["cost_center"]
        folder_key = "recibos_ia" if doc_scope == "PJ_ME" else "recibos_pf"
        f_row = db.fetchone("SELECT id FROM vault_folders WHERE user_id = %s AND scope = %s AND slug = %s", (user_id, doc_scope, folder_key))
        db.execute(
            """
            INSERT INTO vault_documents (id, user_id, scope, folder_key, folder_id, name, meta, amount, competence, transaction_id, doc_type, created_at)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
            """,
            (
                str(uuid.uuid4()),
                user_id,
                doc_scope,
                folder_key,
                f_row["id"] if f_row else None,
                parsed["description"],
                meta_str,
                parsed["amount"],
                comp,
                tx["id"],
                "recibo",
                _now_iso(),
            ),
        )

    amt_br = f"R$ {parsed['amount']:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")
    reply = (
        f"Lançamento registrado no Áureo Finance:\n"
        f"• {parsed['description']} ({amt_br})\n"
        f"• Categoria: {parsed['category']} · Centro: {parsed['cost_center']}\n"
        f"• Dedutível ME: {'Sim' if is_ded else 'Não'}\n"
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
    x_aureo_webhook_secret: Optional[str] = Header(default=None, alias="X-Aureo-Webhook-Secret"),
):
    secret = x_webhook_secret or x_aureo_webhook_secret
    if not secret or not hmac.compare_digest(secret, N8N_WEBHOOK_SECRET):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="X-Webhook-Secret inválido")

    db = get_db()
    if req.user_email:
        user = db.fetchone("SELECT id, email, name FROM users WHERE email = %s", (req.user_email.strip().lower(),))
    else:
        user = None
    if not user:
        user = db.fetchone("SELECT id, email, name FROM users ORDER BY created_at ASC LIMIT 1")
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
