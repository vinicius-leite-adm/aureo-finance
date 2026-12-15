import hashlib
import json
import math
import secrets
import sqlite3
import threading
import uuid
from contextlib import contextmanager
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from pathlib import Path
from typing import Any, Iterator, Optional

from .config import DATABASE_URL, SQLITE_PATH

SQLITE_SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    company_name TEXT DEFAULT 'Minha ME Serviços Ltda',
    cnpj TEXT DEFAULT '00.000.000/0001-00',
    tax_regime TEXT DEFAULT 'simples_anexo_v_fator_r',
    monthly_income_target REAL DEFAULT 18500.00,
    emergency_months_pf INTEGER NOT NULL DEFAULT 6,
    emergency_months_pj INTEGER NOT NULL DEFAULT 4,
    pj_monthly_revenue_target REAL NOT NULL DEFAULT 22000.00,
    emergency_mode_pf TEXT NOT NULL DEFAULT 'months',
    emergency_mode_pj TEXT NOT NULL DEFAULT 'months',
    include_pro_labore_in_runway INTEGER NOT NULL DEFAULT 1,
    is_demo_mode INTEGER NOT NULL DEFAULT 1,
    avatar_url TEXT DEFAULT '',
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS accounts (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    scope TEXT NOT NULL DEFAULT 'PF',
    name TEXT NOT NULL,
    account_type TEXT NOT NULL,
    balance REAL NOT NULL DEFAULT 0,
    currency TEXT NOT NULL DEFAULT 'BRL',
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS account_adjustments (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    previous_balance REAL NOT NULL,
    new_balance REAL NOT NULL,
    delta REAL NOT NULL,
    reason TEXT NOT NULL DEFAULT 'Ajuste manual',
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS credit_cards (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    scope TEXT NOT NULL DEFAULT 'PF',
    name TEXT NOT NULL,
    brand TEXT NOT NULL DEFAULT 'Mastercard',
    closing_day INTEGER NOT NULL DEFAULT 5,
    due_day INTEGER NOT NULL DEFAULT 12,
    credit_limit REAL NOT NULL DEFAULT 10000.0,
    accent_color TEXT NOT NULL DEFAULT '#A9B2FF',
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS category_budgets (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    scope TEXT NOT NULL DEFAULT 'PF',
    category TEXT NOT NULL,
    monthly_limit REAL NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (user_id, scope, category)
);

CREATE TABLE IF NOT EXISTS transactions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    account_id TEXT,
    client_mutation_id TEXT UNIQUE,
    description TEXT NOT NULL,
    amount REAL NOT NULL,
    tx_type TEXT NOT NULL,
    category TEXT NOT NULL,
    subcategory TEXT DEFAULT '',
    cost_center TEXT NOT NULL DEFAULT 'PF',
    payment_method TEXT DEFAULT 'pix',
    is_fixed INTEGER NOT NULL DEFAULT 0,
    is_recurring INTEGER NOT NULL DEFAULT 0,
    recurrence_day INTEGER,
    is_deductible_me INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'paid',
    due_date TEXT,
    competence_month TEXT,
    paid_on TEXT,
    credit_card_id TEXT,
    installment_group_id TEXT,
    installment_number INTEGER,
    installment_total INTEGER,
    transfer_group_id TEXT,
    card_statement_month TEXT,
    needs_review INTEGER NOT NULL DEFAULT 0,
    is_adjustment INTEGER NOT NULL DEFAULT 0,
    external_ref TEXT,
    budget_bucket TEXT NOT NULL DEFAULT '',
    source TEXT NOT NULL DEFAULT 'manual',
    ai_confidence REAL,
    ai_rationale TEXT DEFAULT '',
    ai_raw TEXT,
    occurred_on TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT
);

CREATE TABLE IF NOT EXISTS me_monthly_records (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    competence_month TEXT NOT NULL,
    gross_revenue REAL NOT NULL DEFAULT 0,
    pro_labore REAL NOT NULL DEFAULT 0,
    payroll_employees REAL NOT NULL DEFAULT 0,
    payroll_charges REAL NOT NULL DEFAULT 0,
    das_paid REAL NOT NULL DEFAULT 0,
    notes TEXT DEFAULT '',
    updated_at TEXT NOT NULL,
    UNIQUE (user_id, competence_month)
);

CREATE TABLE IF NOT EXISTS goals (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    scope TEXT NOT NULL DEFAULT 'PF',
    is_emergency_fund INTEGER NOT NULL DEFAULT 0,
    funding_mode TEXT NOT NULL DEFAULT 'reserved',
    linked_account_id TEXT,
    name TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'reserva',
    target_amount REAL NOT NULL,
    current_amount REAL NOT NULL DEFAULT 0,
    monthly_contribution REAL NOT NULL DEFAULT 0,
    annual_yield_rate REAL NOT NULL DEFAULT 10.5,
    target_date TEXT,
    priority INTEGER NOT NULL DEFAULT 1,
    image_url TEXT NOT NULL DEFAULT '',
    accent_color TEXT NOT NULL DEFAULT '#E8FF1F',
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS goal_contributions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    goal_id TEXT NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
    account_id TEXT,
    amount REAL NOT NULL,
    entry_type TEXT NOT NULL DEFAULT 'transfer',
    occurred_on TEXT NOT NULL,
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS balance_snapshots (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    scope TEXT NOT NULL DEFAULT 'PF',
    snapshot_date TEXT NOT NULL,
    fiat REAL NOT NULL DEFAULT 0,
    stocks REAL NOT NULL DEFAULT 0,
    crypto REAL NOT NULL DEFAULT 0,
    UNIQUE (user_id, scope, snapshot_date)
);

CREATE TABLE IF NOT EXISTS vault_folders (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    scope TEXT NOT NULL DEFAULT 'PF',
    slug TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    badge_tag TEXT NOT NULL DEFAULT '',
    art_preset TEXT NOT NULL DEFAULT 'aurora',
    custom_colors TEXT NOT NULL DEFAULT '',
    art_style TEXT NOT NULL DEFAULT 'marble',
    seed INTEGER NOT NULL DEFAULT 7,
    label_placement TEXT NOT NULL DEFAULT 'bottom-left',
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    UNIQUE (user_id, scope, slug)
);

CREATE TABLE IF NOT EXISTS vault_documents (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    scope TEXT NOT NULL DEFAULT 'PJ_ME',
    folder_id TEXT,
    folder_key TEXT NOT NULL,
    doc_type TEXT NOT NULL DEFAULT 'comprovante',
    name TEXT NOT NULL,
    meta TEXT NOT NULL DEFAULT '',
    amount REAL,
    competence TEXT DEFAULT '',
    due_date TEXT,
    notes TEXT NOT NULL DEFAULT '',
    file_name TEXT NOT NULL DEFAULT '',
    mime_type TEXT NOT NULL DEFAULT '',
    file_size INTEGER NOT NULL DEFAULT 0,
    storage_path TEXT NOT NULL DEFAULT '',
    transaction_id TEXT,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sync_log (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    client_mutation_id TEXT UNIQUE NOT NULL,
    entity_type TEXT NOT NULL,
    operation TEXT NOT NULL,
    entity_id TEXT,
    status TEXT NOT NULL DEFAULT 'applied',
    processed_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_tx_user_date ON transactions (user_id, occurred_on DESC);
CREATE INDEX IF NOT EXISTS idx_tx_user_cc ON transactions (user_id, cost_center);
CREATE INDEX IF NOT EXISTS idx_cards_user_scope ON credit_cards (user_id, scope);
CREATE INDEX IF NOT EXISTS idx_budgets_user_scope ON category_budgets (user_id, scope);
CREATE INDEX IF NOT EXISTS idx_me_user_month ON me_monthly_records (user_id, competence_month DESC);
CREATE INDEX IF NOT EXISTS idx_vault_user_folder ON vault_documents (user_id, folder_key);
"""

_BOOL_COLS = {
    "is_fixed",
    "is_recurring",
    "is_deductible_me",
    "is_emergency_fund",
    "include_pro_labore_in_runway",
    "is_demo_mode",
    "needs_review",
    "is_adjustment",
}

DEFAULT_VAULT_FOLDERS = [
    # PF (3 pastas exclusivas)
    ("PF", "pessoal_docs", "IRPF & Pessoal", "Declarações, informes de rendimentos e documentos fiscais pessoais", "PF", "glacier", "", "streak", 7, "bottom-left", 1),
    ("PF", "recibos_pf", "Recibos IA · PF", "Comprovantes pessoais categorizados via WhatsApp ou lançamento rápido", "Recibos", "ember", "", "marble", 17, "top-left", 2),
    ("PF", "garantias_pf", "Garantias & Apólices", "Seguros, apólices, notas de garantia e contratos residenciais", "Patrimônio", "verdant", "", "marble", 29, "top-right", 3),
    # PJ_ME (3 pastas exclusivas)
    ("PJ_ME", "fiscal_me", "Notas Fiscais & DAS", "Guias DAS do Simples Nacional, XMLs/PDFs de NF-e e NFS-e", "Fiscal ME", "aurora", "", "streak", 3, "bottom-left", 1),
    ("PJ_ME", "recibos_ia", "Recibos IA · PJ", "Despesas operacionais e recibos corporativos enviados por WhatsApp", "Operacional", "ember", "", "marble", 11, "top-left", 2),
    ("PJ_ME", "contratos_me", "Contratos & Societário", "Contrato social, CNPJ, contratos de clientes B2B e certidões", "Societário", "dusk", "", "marble", 21, "top-right", 3),
]


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _hash_password_seed(password: str) -> str:
    salt = secrets.token_hex(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), 120_000)
    return f"pbkdf2_sha256$120000${salt}${dk.hex()}"


def _normalize_row(row: dict[str, Any]) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for k, v in row.items():
        if isinstance(v, Decimal):
            out[k] = float(v)
        elif isinstance(v, (datetime, date)):
            out[k] = v.isoformat()
        elif isinstance(v, uuid.UUID):
            out[k] = str(v)
        elif k in _BOOL_COLS:
            out[k] = bool(v)
        else:
            out[k] = v
    return out


def _add_months(d: date, delta_months: int) -> date:
    total = (d.year * 12 + (d.month - 1)) + delta_months
    yr = total // 12
    mo = (total % 12) + 1
    day = min(d.day, 28)
    return date(yr, mo, day)


class TxSession:
    """Sessão atômica dentro de Database.transaction() sem commit intermediário."""

    def __init__(self, conn: Any, db: "Database"):
        self._conn = conn
        self._db = db

    def fetchall(self, sql: str, params: tuple[Any, ...] = ()) -> list[dict[str, Any]]:
        q, p = self._db._adapt_query(sql, params)
        cur = self._conn.cursor()
        cur.execute(q, p)
        rows = cur.fetchall()
        return [_normalize_row(dict(r)) for r in rows]

    def fetchone(self, sql: str, params: tuple[Any, ...] = ()) -> Optional[dict[str, Any]]:
        rows = self.fetchall(sql, params)
        return rows[0] if rows else None

    def execute(self, sql: str, params: tuple[Any, ...] = ()) -> None:
        q, p = self._db._adapt_query(sql, params)
        cur = self._conn.cursor()
        cur.execute(q, p)


class Database:
    def __init__(self, database_url: str = "", sqlite_path: str = ""):
        self.database_url = database_url or DATABASE_URL
        self.sqlite_path = sqlite_path or SQLITE_PATH
        self.is_postgres = self.database_url.startswith("postgres://") or self.database_url.startswith("postgresql://")
        self.engine_name = "postgresql" if self.is_postgres else "sqlite"
        self._lock = threading.Lock()
        self._pg_driver = None
        self._initialized = False

        if self.is_postgres:
            try:
                import psycopg  # type: ignore
                from psycopg.rows import dict_row  # type: ignore
                self._pg_driver = ("psycopg", psycopg, dict_row)
            except ImportError:
                try:
                    import psycopg2  # type: ignore
                    import psycopg2.extras  # type: ignore
                    self._pg_driver = ("psycopg2", psycopg2, psycopg2.extras.RealDictCursor)
                except ImportError as exc:
                    raise RuntimeError(
                        "DATABASE_URL configurada para PostgreSQL, mas psycopg/psycopg2 não está instalado."
                    ) from exc
        else:
            Path(self.sqlite_path).parent.mkdir(parents=True, exist_ok=True)

        self.ensure_initialized()

    def _connect(self):
        if self.is_postgres:
            import time
            name, mod, extra = self._pg_driver
            last_err = None
            for _ in range(5):
                try:
                    if name == "psycopg":
                        return mod.connect(self.database_url, row_factory=extra)
                    return mod.connect(self.database_url, cursor_factory=extra)
                except Exception as exc:
                    last_err = exc
                    time.sleep(2)
            raise last_err  # type: ignore
        conn = sqlite3.connect(self.sqlite_path, check_same_thread=False)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON;")
        return conn

    def _adapt_query(self, sql: str, params: tuple[Any, ...]) -> tuple[str, tuple[Any, ...]]:
        if self.is_postgres:
            adapted_params = tuple(
                json.dumps(p) if isinstance(p, (dict, list)) else p
                for p in params
            )
            return sql, adapted_params
        adapted_sql = sql.replace("%s", "?")
        adapted_params_list = []
        for p in params:
            if isinstance(p, bool):
                adapted_params_list.append(1 if p else 0)
            elif isinstance(p, (dict, list)):
                adapted_params_list.append(json.dumps(p, ensure_ascii=False))
            else:
                adapted_params_list.append(p)
        return adapted_sql, tuple(adapted_params_list)

    @contextmanager
    def transaction(self) -> Iterator[TxSession]:
        with self._lock:
            conn = self._connect()
            try:
                session = TxSession(conn, self)
                yield session
                conn.commit()
            except Exception:
                conn.rollback()
                raise
            finally:
                conn.close()

    def fetchall(self, sql: str, params: tuple[Any, ...] = ()) -> list[dict[str, Any]]:
        q, p = self._adapt_query(sql, params)
        with self._lock:
            conn = self._connect()
            try:
                cur = conn.cursor()
                cur.execute(q, p)
                rows = cur.fetchall()
                return [_normalize_row(dict(r)) for r in rows]
            finally:
                conn.close()

    def fetchone(self, sql: str, params: tuple[Any, ...] = ()) -> Optional[dict[str, Any]]:
        rows = self.fetchall(sql, params)
        return rows[0] if rows else None

    def execute(self, sql: str, params: tuple[Any, ...] = ()) -> None:
        q, p = self._adapt_query(sql, params)
        with self._lock:
            conn = self._connect()
            try:
                cur = conn.cursor()
                cur.execute(q, p)
                conn.commit()
            finally:
                conn.close()

    def _sqlite_columns(self, conn: sqlite3.Connection, table: str) -> set[str]:
        cur = conn.execute(f"PRAGMA table_info({table})")
        return {row[1] for row in cur.fetchall()}

    def _upgrade_sqlite_if_needed(self, conn: sqlite3.Connection) -> None:
        alters = {
            "users": [
                ("emergency_months_pf", "INTEGER NOT NULL DEFAULT 6"),
                ("emergency_months_pj", "INTEGER NOT NULL DEFAULT 4"),
                ("pj_monthly_revenue_target", "REAL NOT NULL DEFAULT 22000.00"),
                ("emergency_mode_pf", "TEXT NOT NULL DEFAULT 'months'"),
                ("emergency_mode_pj", "TEXT NOT NULL DEFAULT 'months'"),
                ("include_pro_labore_in_runway", "INTEGER NOT NULL DEFAULT 1"),
                ("is_demo_mode", "INTEGER NOT NULL DEFAULT 1"),
            ],
            "accounts": [
                ("scope", "TEXT NOT NULL DEFAULT 'PF'"),
            ],
            "transactions": [
                ("status", "TEXT NOT NULL DEFAULT 'paid'"),
                ("due_date", "TEXT"),
                ("competence_month", "TEXT"),
                ("paid_on", "TEXT"),
                ("credit_card_id", "TEXT"),
                ("installment_group_id", "TEXT"),
                ("installment_number", "INTEGER"),
                ("installment_total", "INTEGER"),
                ("transfer_group_id", "TEXT"),
                ("card_statement_month", "TEXT"),
                ("needs_review", "INTEGER NOT NULL DEFAULT 0"),
                ("is_adjustment", "INTEGER NOT NULL DEFAULT 0"),
                ("external_ref", "TEXT"),
                ("budget_bucket", "TEXT NOT NULL DEFAULT ''"),
            ],
            "goals": [
                ("scope", "TEXT NOT NULL DEFAULT 'PF'"),
                ("is_emergency_fund", "INTEGER NOT NULL DEFAULT 0"),
                ("funding_mode", "TEXT NOT NULL DEFAULT 'reserved'"),
                ("linked_account_id", "TEXT"),
                ("image_url", "TEXT NOT NULL DEFAULT ''"),
                ("accent_color", "TEXT NOT NULL DEFAULT '#E8FF1F'"),
                ("notes", "TEXT NOT NULL DEFAULT ''"),
            ],
            "vault_documents": [
                ("scope", "TEXT NOT NULL DEFAULT 'PJ_ME'"),
                ("folder_id", "TEXT"),
                ("doc_type", "TEXT NOT NULL DEFAULT 'comprovante'"),
                ("due_date", "TEXT"),
                ("notes", "TEXT NOT NULL DEFAULT ''"),
                ("file_name", "TEXT NOT NULL DEFAULT ''"),
                ("mime_type", "TEXT NOT NULL DEFAULT ''"),
                ("file_size", "INTEGER NOT NULL DEFAULT 0"),
                ("storage_path", "TEXT NOT NULL DEFAULT ''"),
            ],
        }
        for table, cols in alters.items():
            existing = self._sqlite_columns(conn, table)
            for col_name, col_def in cols:
                if col_name not in existing:
                    conn.execute(f"ALTER TABLE {table} ADD COLUMN {col_name} {col_def}")

        snap_cols = self._sqlite_columns(conn, "balance_snapshots")
        if "scope" not in snap_cols:
            conn.execute(
                """
                CREATE TABLE balance_snapshots_v2 (
                    id TEXT PRIMARY KEY,
                    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                    scope TEXT NOT NULL DEFAULT 'PF',
                    snapshot_date TEXT NOT NULL,
                    fiat REAL NOT NULL DEFAULT 0,
                    stocks REAL NOT NULL DEFAULT 0,
                    crypto REAL NOT NULL DEFAULT 0,
                    UNIQUE (user_id, scope, snapshot_date)
                )
                """
            )
            conn.execute(
                """
                INSERT INTO balance_snapshots_v2 (id, user_id, scope, snapshot_date, fiat, stocks, crypto)
                SELECT id, user_id, 'PF', snapshot_date, fiat, stocks, crypto FROM balance_snapshots
                """
            )
            conn.execute("DROP TABLE balance_snapshots")
            conn.execute("ALTER TABLE balance_snapshots_v2 RENAME TO balance_snapshots")

        conn.execute("UPDATE accounts SET scope = 'PJ_ME' WHERE account_type = 'pj_me'")
        conn.execute("UPDATE transactions SET due_date = occurred_on WHERE due_date IS NULL")
        conn.execute("UPDATE transactions SET competence_month = substr(occurred_on, 1, 7) WHERE competence_month IS NULL")
        conn.execute("UPDATE transactions SET paid_on = occurred_on WHERE status = 'paid' AND paid_on IS NULL")
        conn.execute("UPDATE transactions SET is_deductible_me = 0 WHERE tx_type != 'expense' OR cost_center != 'PJ_ME'")
        conn.execute("UPDATE goals SET scope = 'PJ_ME' WHERE (lower(name) LIKE '% me%' OR lower(name) LIKE '%me)%' OR lower(category) = 'equipamentos') AND scope = 'PF'")
        conn.execute("UPDATE goals SET is_emergency_fund = 1 WHERE lower(category) = 'reserva' OR lower(name) LIKE '%emergência%' OR lower(name) LIKE '%emergencia%'")
        conn.execute("UPDATE vault_documents SET scope = 'PF', folder_key = 'pessoal_docs' WHERE folder_key = 'irpf_prolabore'")
        conn.execute("UPDATE vault_documents SET scope = 'PF' WHERE folder_key IN ('pessoal_docs', 'recibos_pf', 'garantias_pf')")

        conn.execute("CREATE INDEX IF NOT EXISTS idx_tx_user_due ON transactions (user_id, due_date DESC)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_goals_user_scope ON goals (user_id, scope)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_snap_user_date ON balance_snapshots (user_id, scope, snapshot_date ASC)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_vault_folders_user_scope ON vault_folders (user_id, scope, sort_order)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_vault_docs_scope_folder ON vault_documents (user_id, scope, folder_id)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_tx_external_ref ON transactions (user_id, external_ref)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_tx_transfer_group ON transactions (user_id, transfer_group_id)")

    def ensure_initialized(self) -> None:
        if self._initialized:
            return
        with self._lock:
            if self._initialized:
                return
            conn = self._connect()
            try:
                if self.is_postgres:
                    mig_dir = Path(__file__).resolve().parent.parent / "migrations"
                    for filename in ("001_init.sql", "002_v2_upgrade.sql", "003_v3_upgrade.sql"):
                        mig_path = mig_dir / filename
                        if mig_path.is_file():
                            raw_sql = mig_path.read_text(encoding="utf-8")
                            clean_lines = [ln for ln in raw_sql.splitlines() if not ln.strip().startswith("--")]
                            statements = [s.strip() for s in "\n".join(clean_lines).split(";") if s.strip()]
                            cur = conn.cursor()
                            for stmt in statements:
                                cur.execute(stmt)
                    conn.commit()
                else:
                    conn.executescript(SQLITE_SCHEMA)
                    self._upgrade_sqlite_if_needed(conn)
                    conn.commit()
            finally:
                conn.close()
            self._initialized = True
        demo = self.ensure_demo_user_seeded()
        users = self.fetchall("SELECT id FROM users")
        for u in users:
            self.ensure_v2_data_seeded(u["id"])
            self.ensure_v3_vault_folders(u["id"])
            self.ensure_v3_audit_fixes(u["id"])
        if demo and not any(u["id"] == demo["id"] for u in users):
            self.ensure_v2_data_seeded(demo["id"])
            self.ensure_v3_vault_folders(demo["id"])
            self.ensure_v3_audit_fixes(demo["id"])

    def ensure_demo_user_seeded(self) -> dict[str, Any]:
        demo_email = "demo@aureo.app"
        cols = (
            "id, email, name, company_name, cnpj, tax_regime, monthly_income_target, "
            "emergency_months_pf, emergency_months_pj, pj_monthly_revenue_target, "
            "emergency_mode_pf, emergency_mode_pj, include_pro_labore_in_runway, is_demo_mode, "
            "avatar_url, created_at"
        )
        existing_any = self.fetchone(f"SELECT {cols} FROM users ORDER BY created_at ASC LIMIT 1")
        if existing_any:
            self.execute("UPDATE users SET name = %s WHERE name = %s", ("Vinicius Leite", "Marina Costa"))
            self.execute("UPDATE users SET company_name = %s WHERE company_name = %s", ("Vexacode ME", "Costa Studio Digital ME"))
            self.execute("UPDATE transactions SET subcategory = %s WHERE subcategory = %s", ("Retirada Sócio", "Retirada Sócia"))
            existing_any = self.fetchone(f"SELECT {cols} FROM users WHERE id = %s", (existing_any["id"],)) or existing_any
            return existing_any
        user_id = str(uuid.uuid4())
        now = _now_iso()
        self.execute(
            """
            INSERT INTO users (
                id, email, name, password_hash, company_name, cnpj, tax_regime,
                monthly_income_target, emergency_months_pf, emergency_months_pj,
                pj_monthly_revenue_target, emergency_mode_pf, emergency_mode_pj,
                include_pro_labore_in_runway, is_demo_mode, avatar_url, created_at
            ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
            """,
            (
                user_id,
                demo_email,
                "Vinicius Leite",
                _hash_password_seed("aureo123"),
                "Vexacode ME",
                "42.819.340/0001-12",
                "simples_anexo_v_fator_r",
                13200.00,
                6,
                4,
                22000.00,
                "months",
                "months",
                True,
                True,
                "",
                now,
            ),
        )
        self.seed_user_sample_data(user_id)
        return self.fetchone(f"SELECT {cols} FROM users WHERE id = %s", (user_id,))  # type: ignore

    def ensure_v3_vault_folders(self, user_id: str, force: bool = False) -> None:
        marker_id = f"v3-folders-{user_id}"
        already = self.fetchone(
            "SELECT id FROM sync_log WHERE user_id = %s AND client_mutation_id = %s",
            (user_id, marker_id),
        )
        now = _now_iso()
        existing = self.fetchall("SELECT id, scope, slug FROM vault_folders WHERE user_id = %s", (user_id,))
        by_key = {(f["scope"], f["slug"]): f["id"] for f in existing}

        if force or not already:
            for sc, slug, name, desc, badge, preset, colors, style, seed, placement, order in DEFAULT_VAULT_FOLDERS:
                if (sc, slug) not in by_key:
                    fid = str(uuid.uuid4())
                    self.execute(
                        """
                        INSERT INTO vault_folders (
                            id, user_id, scope, slug, name, description, badge_tag,
                            art_preset, custom_colors, art_style, seed, label_placement, sort_order, created_at
                        ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                        """,
                        (fid, user_id, sc, slug, name, desc, badge, preset, colors, style, seed, placement, order, now),
                    )
                    by_key[(sc, slug)] = fid

            if not already:
                self.execute(
                    """
                    INSERT INTO sync_log (id, user_id, client_mutation_id, entity_type, operation, entity_id, status, processed_at)
                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
                    """,
                    (str(uuid.uuid4()), user_id, marker_id, "system", "BOOTSTRAP_V3_FOLDERS", user_id, "applied", now),
                )

        # Vincula documentos órfãos sem folder_id e garante isolamento estrito
        docs = self.fetchall("SELECT * FROM vault_documents WHERE user_id = %s", (user_id,))
        for d in docs:
            fk = d.get("folder_key") or "fiscal_me"
            sc = d.get("scope") or "PF"
            if fk in ("irpf_prolabore", "pessoal_docs", "recibos_pf", "garantias_pf"):
                sc = "PF"
                if fk == "irpf_prolabore":
                    fk = "pessoal_docs"
            elif fk in ("fiscal_me", "recibos_ia", "contratos_me"):
                sc = "PJ_ME"
            if "contrato social" in (d.get("name") or "").lower():
                sc = "PJ_ME"
                fk = "contratos_me"

            fid = d.get("folder_id") or by_key.get((sc, fk))
            if not fid:
                fid = next((v for (s, _), v in by_key.items() if s == sc), None)
            if d.get("scope") != sc or d.get("folder_key") != fk or not d.get("folder_id"):
                self.execute(
                    "UPDATE vault_documents SET scope = %s, folder_key = %s, folder_id = %s WHERE id = %s",
                    (sc, fk, fid, d["id"]),
                )

    def ensure_v3_audit_fixes(self, user_id: str) -> None:
        marker_id = f"v3-audit-fixes-{user_id}"
        if self.fetchone("SELECT id FROM sync_log WHERE user_id = %s AND client_mutation_id = %s", (user_id, marker_id)):
            return

        now = _now_iso()
        # 1. Nunca marcar receitas como dedutíveis ME
        self.execute(
            "UPDATE transactions SET is_deductible_me = %s WHERE user_id = %s AND (tx_type != %s OR cost_center != %s)",
            (False, user_id, "expense", "PJ_ME"),
        )
        # 2. Corrige lastro das metas de exemplo para não inflar valores comprometidos
        self.execute(
            "UPDATE goals SET funding_mode = %s WHERE user_id = %s AND lower(category) = %s AND is_emergency_fund = %s",
            ("tracking", user_id, "investimentos", False),
        )
        self.execute(
            "UPDATE goals SET funding_mode = %s WHERE user_id = %s AND lower(category) = %s AND scope = %s",
            ("simulation", user_id, "equipamentos", "PJ_ME"),
        )
        # 3. Vincula meta de acompanhamento ETFs à conta de ações/ETFs quando existir
        acc_stocks = self.fetchone(
            "SELECT id FROM accounts WHERE user_id = %s AND account_type = %s LIMIT 1",
            (user_id, "stocks"),
        )
        if acc_stocks:
            self.execute(
                "UPDATE goals SET linked_account_id = %s WHERE user_id = %s AND funding_mode = %s AND linked_account_id IS NULL",
                (acc_stocks["id"], user_id, "tracking"),
            )

        self.execute(
            """
            INSERT INTO sync_log (id, user_id, client_mutation_id, entity_type, operation, entity_id, status, processed_at)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
            """,
            (str(uuid.uuid4()), user_id, marker_id, "system", "AUDIT_FIXES_V3", user_id, "applied", now),
        )

    def ensure_v2_data_seeded(self, user_id: str) -> None:
        marker_id = f"v2-bootstrap-{user_id}"
        already = self.fetchone(
            "SELECT id FROM sync_log WHERE user_id = %s AND client_mutation_id = %s",
            (user_id, marker_id),
        )
        if already:
            return

        now = _now_iso()
        today = date.today()
        comp_curr = f"{today.year:04d}-{today.month:02d}"

        # 1. Histórico de snapshots PJ_ME (sem ações/cripto fictícias)
        pj_snaps = self.fetchone("SELECT id FROM balance_snapshots WHERE user_id = %s AND scope = %s LIMIT 1", (user_id, "PJ_ME"))
        if not pj_snaps:
            for i in range(18):
                offset_months = 17 - i
                snap_dt = _add_months(today.replace(day=1), -offset_months)
                t = i / 17.0
                fiat = round(6400 + t * 5426 + math.sin(i * 0.7) * 650, 2)
                self.execute(
                    "INSERT INTO balance_snapshots (id, user_id, scope, snapshot_date, fiat, stocks, crypto) VALUES (%s, %s, %s, %s, %s, %s, %s)",
                    (str(uuid.uuid4()), user_id, "PJ_ME", snap_dt.isoformat(), fiat, 0.0, 0.0),
                )

        # 2. Cartões PF e PJ
        existing_cards = self.fetchall("SELECT * FROM credit_cards WHERE user_id = %s", (user_id,))
        pf_card = next((c for c in existing_cards if c.get("scope") == "PF"), None)
        pj_card = next((c for c in existing_cards if c.get("scope") == "PJ_ME"), None)
        if not pf_card:
            pf_card_id = str(uuid.uuid4())
            self.execute(
                """
                INSERT INTO credit_cards (id, user_id, scope, name, brand, closing_day, due_day, credit_limit, accent_color, created_at)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                """,
                (pf_card_id, user_id, "PF", "Nubank Ultravioleta", "Mastercard", 4, 11, 16000.0, "#A9B2FF", now),
            )
            pf_card = {"id": pf_card_id}
        if not pj_card:
            pj_card_id = str(uuid.uuid4())
            self.execute(
                """
                INSERT INTO credit_cards (id, user_id, scope, name, brand, closing_day, due_day, credit_limit, accent_color, created_at)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                """,
                (pj_card_id, user_id, "PJ_ME", "Cora Black ME", "Visa", 10, 17, 22000.0, "#34D399", now),
            )
            pj_card = {"id": pj_card_id}

        # 3. Orçamentos por Categoria PF e PJ
        existing_budgets = self.fetchall("SELECT id FROM category_budgets WHERE user_id = %s LIMIT 1", (user_id,))
        if not existing_budgets:
            starter_budgets = [
                ("PF", "Moradia", 3500.00),
                ("PF", "Alimentação", 1800.00),
                ("PF", "Saúde", 1100.00),
                ("PF", "Lazer & Restaurantes", 950.00),
                ("PF", "Transporte", 650.00),
                ("PJ_ME", "Software & Cloud", 950.00),
                ("PJ_ME", "Contabilidade & Tributos", 600.00),
                ("PJ_ME", "Alimentação Corporativa", 500.00),
                ("PJ_ME", "Transporte & Mobilidade", 400.00),
            ]
            for sc, cat, lim in starter_budgets:
                self.execute(
                    """
                    INSERT INTO category_budgets (id, user_id, scope, category, monthly_limit, updated_at)
                    VALUES (%s, %s, %s, %s, %s, %s)
                    """,
                    (str(uuid.uuid4()), user_id, sc, cat, lim, now),
                )

        # 4. Contas pendentes & parcelamentos de demonstração no fluxo de caixa vivo
        pending_tx = self.fetchone(
            "SELECT id FROM transactions WHERE user_id = %s AND status = %s AND deleted_at IS NULL LIMIT 1",
            (user_id, "pending"),
        )
        if not pending_tx:
            acc_pf = self.fetchone("SELECT id FROM accounts WHERE user_id = %s AND scope = %s LIMIT 1", (user_id, "PF"))
            acc_pj = self.fetchone("SELECT id FROM accounts WHERE user_id = %s AND scope = %s LIMIT 1", (user_id, "PJ_ME"))
            pf_acc_id = acc_pf["id"] if acc_pf else None
            pj_acc_id = acc_pj["id"] if acc_pj else None

            due_20 = date(today.year, today.month, 20).isoformat()
            due_22 = date(today.year, today.month, 22).isoformat()
            due_25 = date(today.year, today.month, 25).isoformat()
            pending_seeds = [
                ("NF-e #420 · Retainer Mensal (A Receber)", 6400.00, "income", "Faturamento Serviços", "PJ_ME", "pix", False, "pending", due_25, None, None, None, None, pj_acc_id, False),
                ("DAS Simples Nacional (Previsto)", 1860.00, "expense", "Contabilidade & Tributos", "PJ_ME", "boleto", True, "pending", due_20, None, None, None, None, pj_acc_id, True),
                ("Energia Elétrica + Gás", 345.00, "expense", "Utilidades", "PF", "boleto", True, "pending", due_22, None, None, None, None, pf_acc_id, False),
            ]
            grp_pf = str(uuid.uuid4())
            for n in range(1, 4):
                d_inst = _add_months(date(today.year, today.month, 11), n - 1)
                pending_seeds.append(
                    (f"Passagem & Hotel Férias ({n}/3)", 480.00, "expense", "Lazer & Restaurantes", "PF", "cartao_credito", False, "paid" if n == 1 and today.day >= 11 else "pending", d_inst.isoformat(), pf_card["id"], grp_pf, n, 3, pf_acc_id, False)
                )
            grp_pj = str(uuid.uuid4())
            for n in range(1, 5):
                d_inst = _add_months(date(today.year, today.month, 17), n - 1)
                pending_seeds.append(
                    (f"MacBook Pro M4 Estúdio ({n}/4)", 1150.00, "expense", "Equipamentos", "PJ_ME", "cartao_credito", False, "paid" if n == 1 and today.day >= 17 else "pending", d_inst.isoformat(), pj_card["id"], grp_pj, n, 4, pj_acc_id, True)
                )

            for desc, amt, ttype, cat, cc, pm, fix, st, ddt, card_id, grp, inum, itot, aid, ded in pending_seeds:
                self.execute(
                    """
                    INSERT INTO transactions (
                        id, user_id, account_id, client_mutation_id, description, amount, tx_type, category,
                        subcategory, cost_center, payment_method, is_fixed, is_recurring, recurrence_day,
                        is_deductible_me, status, due_date, competence_month, paid_on, credit_card_id,
                        installment_group_id, installment_number, installment_total, card_statement_month,
                        source, ai_confidence, ai_rationale, occurred_on, created_at, updated_at
                    ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                    """,
                    (
                        str(uuid.uuid4()),
                        user_id,
                        aid,
                        f"seed-v2-{uuid.uuid4()}",
                        desc,
                        amt,
                        ttype,
                        cat,
                        "Parcelado" if itot else "",
                        cc,
                        pm,
                        fix,
                        fix,
                        date.fromisoformat(ddt).day,
                        bool(ded and ttype == "expense" and cc == "PJ_ME"),
                        st,
                        ddt,
                        ddt[:7],
                        ddt if st == "paid" else None,
                        card_id,
                        grp,
                        inum,
                        itot,
                        ddt[:7] if card_id else None,
                        "manual",
                        None,
                        "",
                        ddt,
                        now,
                        now,
                    ),
                )

        # 5. Reserva de Emergência PJ
        pj_emerg = self.fetchone(
            "SELECT id FROM goals WHERE user_id = %s AND scope = %s AND is_emergency_fund = %s LIMIT 1",
            (user_id, "PJ_ME", True),
        )
        if not pj_emerg:
            self.execute(
                """
                INSERT INTO goals (
                    id, user_id, scope, is_emergency_fund, funding_mode, name, category, target_amount, current_amount,
                    monthly_contribution, annual_yield_rate, target_date, priority, image_url, accent_color,
                    notes, created_at, updated_at
                ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                """,
                (
                    str(uuid.uuid4()),
                    user_id,
                    "PJ_ME",
                    True,
                    "reserved",
                    "Capital de Giro & Runway",
                    "reserva",
                    24000.00,
                    11826.00,
                    1500.00,
                    10.8,
                    (today + timedelta(days=240)).isoformat(),
                    1,
                    "https://images.unsplash.com/photo-1486406146926-c627a92ad1ab?w=900&q=80&auto=format&fit=crop",
                    "#34D399",
                    "Reserva operacional para cobrir custos essenciais e obrigações da ME.",
                    now,
                    now,
                ),
            )

        # 6. Documentos PF iniciais sem mistura
        pf_doc = self.fetchone(
            "SELECT id FROM vault_documents WHERE user_id = %s AND scope = %s LIMIT 1",
            (user_id, "PF"),
        )
        if not pf_doc:
            pf_docs = [
                ("PF", "pessoal_docs", "declaracao", f"Declaração IRPF {today.year - 1}", "Recibo Receita Federal · PDF", None, str(today.year - 1)),
                ("PF", "recibos_pf", "recibo", "Supermercado Pão de Açúcar", "WhatsApp IA · R$ 642,80", 642.80, comp_curr),
                ("PF", "garantias_pf", "contrato", "Apólice Seguro Residencial", "Vigência Anual · R$ 1.180", 1180.00, str(today.year)),
            ]
            for sc, fk, dt, nm, mt, am, cp in pf_docs:
                self.execute(
                    """
                    INSERT INTO vault_documents (id, user_id, scope, folder_key, doc_type, name, meta, amount, competence, created_at)
                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                    """,
                    (str(uuid.uuid4()), user_id, sc, fk, dt, nm, mt, am, cp, now),
                )

        self.execute(
            """
            INSERT INTO sync_log (id, user_id, client_mutation_id, entity_type, operation, entity_id, status, processed_at)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
            """,
            (str(uuid.uuid4()), user_id, marker_id, "system", "BOOTSTRAP", user_id, "applied", now),
        )

    def seed_user_sample_data(self, user_id: str) -> None:
        now = _now_iso()
        today = date.today()

        acc_checking = str(uuid.uuid4())
        acc_pj = str(uuid.uuid4())
        acc_stocks = str(uuid.uuid4())
        acc_crypto = str(uuid.uuid4())
        accounts = [
            (acc_checking, user_id, "PF", "Nubank PF & Reserva", "checking", 14250.00, "BRL", now),
            (acc_pj, user_id, "PJ_ME", "Cora PJ (ME)", "pj_me", 11826.00, "BRL", now),
            (acc_stocks, user_id, "PF", "BTG Ações & ETFs", "stocks", 34680.00, "BRL", now),
            (acc_crypto, user_id, "PF", "Ledger Cripto", "crypto", 15420.00, "BRL", now),
        ]
        for a in accounts:
            self.execute(
                "INSERT INTO accounts (id, user_id, scope, name, account_type, balance, currency, updated_at) VALUES (%s, %s, %s, %s, %s, %s, %s, %s)",
                a,
            )

        for i in range(18):
            offset_months = 17 - i
            snap_dt = _add_months(today.replace(day=1), -offset_months)
            t = i / 17.0
            fiat = round(10800 + t * 3450 + math.sin(i * 0.85) * 650, 2)
            stocks = round(18500 + t * 16180 + math.sin(i * 0.6) * 1400, 2)
            crypto = round(max(4200, 6800 + t * 8620 + math.cos(i * 0.7) * 1800), 2)
            self.execute(
                "INSERT INTO balance_snapshots (id, user_id, scope, snapshot_date, fiat, stocks, crypto) VALUES (%s, %s, %s, %s, %s, %s, %s)",
                (str(uuid.uuid4()), user_id, "PF", snap_dt.isoformat(), fiat, stocks, crypto),
            )

        me_revenues = [16400, 17200, 18900, 17800, 19500, 20400, 18600, 21200, 19800, 22400, 20900, 21800]
        me_prolabores = [4100, 4100, 4400, 4400, 4600, 4800, 4800, 5000, 5000, 5200, 5200, 5400]
        for i in range(12):
            offset_months = 11 - i
            comp_dt = _add_months(today.replace(day=1), -offset_months)
            comp = f"{comp_dt.year:04d}-{comp_dt.month:02d}"
            rev = float(me_revenues[i])
            pro = float(me_prolabores[i])
            charges = round(pro * 0.11, 2)
            das = round(rev * 0.155, 2)
            self.execute(
                """
                INSERT INTO me_monthly_records (id, user_id, competence_month, gross_revenue, pro_labore, payroll_employees, payroll_charges, das_paid, notes, updated_at)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                """,
                (str(uuid.uuid4()), user_id, comp, rev, pro, 0.0, charges, das, "Competência consolidada", now),
            )

        def month_day(months_ago: int, day_num: int) -> str:
            d = _add_months(today.replace(day=1), -months_ago)
            return date(d.year, d.month, min(day_num, 28)).isoformat()

        seed_txs = [
            ("Pró-labore ME · Competência", 5400.00, "income", "Pró-Labore", "Retirada Sócio", "PF", "pix", True, True, 5, False, "manual", None, "", month_day(0, 5)),
            ("Distribuição de Lucros ME", 7800.00, "income", "Distribuição de Lucros", "Isento IR", "PF", "pix", False, True, 10, False, "manual", None, "", month_day(0, 10)),
            ("NF-e #418 · Consultoria Produto", 14200.00, "income", "Faturamento Serviços", "B2B", "PJ_ME", "pix", False, False, None, False, "manual", None, "", month_day(0, 8)),
            ("NF-e #419 · Sprint Arquitetura", 7600.00, "income", "Faturamento Serviços", "B2B", "PJ_ME", "ted", False, False, None, False, "manual", None, "", month_day(0, 12)),
            ("Aluguel Apartamento", 2650.00, "expense", "Moradia", "Aluguel", "PF", "pix", True, True, 5, False, "manual", None, "", month_day(0, 5)),
            ("Condomínio + IPTU", 680.00, "expense", "Moradia", "Condomínio", "PF", "boleto", True, True, 10, False, "manual", None, "", month_day(0, 10)),
            ("Plano de Saúde Unimed", 890.00, "expense", "Saúde", "Plano Médico", "PF", "boleto", True, True, 12, False, "manual", None, "", month_day(0, 12)),
            ("Fibra Óptica + Celular", 219.90, "expense", "Utilidades", "Telecom", "PF", "pix", True, True, 15, False, "manual", None, "", month_day(0, 15)),
            ("Contabilidade Digital ME", 389.00, "expense", "Contabilidade & Tributos", "Honorários", "PJ_ME", "boleto", True, True, 8, True, "manual", None, "", month_day(0, 8)),
            ("VPS Hostinger + AWS Cloud", 284.50, "expense", "Software & Cloud", "Infraestrutura", "PJ_ME", "pix", True, True, 14, True, "whatsapp", 0.96, "Infraestrutura cloud recorrente alocada na PJ/ME.", month_day(0, 14)),
            ("Anthropic Claude API + Cursor", 220.00, "expense", "Software & Cloud", "Ferramentas IA", "PJ_ME", "pix", True, True, 18, True, "ai_form", 0.98, "Assinatura de software para operação da ME.", month_day(0, 11)),
            ("Supermercado Pão de Açúcar", 642.80, "expense", "Alimentação", "Supermercado", "PF", "pix", False, False, None, False, "whatsapp", 0.94, "Compra pessoal de supermercado.", month_day(0, 9)),
            ("Almoço cliente café reuniões", 148.50, "expense", "Alimentação Corporativa", "Reunião Cliente", "PJ_ME", "pix", False, False, None, True, "whatsapp", 0.91, "Despesa comercial com cliente alocada na PJ/ME.", month_day(0, 11)),
            ("Academia SmartFit", 139.90, "expense", "Bem-Estar", "Academia", "PF", "pix", True, True, 7, False, "manual", None, "", month_day(0, 7)),
            ("Uber aeroporto visita técnica", 86.40, "expense", "Transporte & Mobilidade", "Aplicativo", "PJ_ME", "pix", False, False, None, True, "n8n", 0.93, "Deslocamento profissional para atendimento PJ.", month_day(0, 13)),
            ("Pró-labore ME · Competência", 5200.00, "income", "Pró-Labore", "Retirada Sócio", "PF", "pix", True, True, 5, False, "manual", None, "", month_day(1, 5)),
            ("Distribuição de Lucros ME", 7400.00, "income", "Distribuição de Lucros", "Isento IR", "PF", "pix", False, True, 10, False, "manual", None, "", month_day(1, 10)),
            ("Aluguel Apartamento", 2650.00, "expense", "Moradia", "Aluguel", "PF", "pix", True, True, 5, False, "manual", None, "", month_day(1, 5)),
            ("Supermercado Carrefour", 1120.40, "expense", "Alimentação", "Supermercado", "PF", "pix", False, False, None, False, "manual", None, "", month_day(1, 16)),
            ("Contabilidade Digital ME", 389.00, "expense", "Contabilidade & Tributos", "Honorários", "PJ_ME", "boleto", True, True, 8, True, "manual", None, "", month_day(1, 8)),
            ("Pró-labore ME · Competência", 5200.00, "income", "Pró-Labore", "Retirada Sócio", "PF", "pix", True, True, 5, False, "manual", None, "", month_day(2, 5)),
            ("Distribuição de Lucros ME", 7100.00, "income", "Distribuição de Lucros", "Isento IR", "PF", "pix", False, True, 10, False, "manual", None, "", month_day(2, 10)),
            ("Aluguel Apartamento", 2650.00, "expense", "Moradia", "Aluguel", "PF", "pix", True, True, 5, False, "manual", None, "", month_day(2, 5)),
            ("Restaurante & Lazer", 790.00, "expense", "Lazer & Restaurantes", "Jantar", "PF", "pix", False, False, None, False, "manual", None, "", month_day(2, 20)),
        ]
        for desc, amt, ttype, cat, sub, cc, pm, fix, rec, rday, ded, src, conf, rat, occ in seed_txs:
            self.execute(
                """
                INSERT INTO transactions (
                    id, user_id, account_id, client_mutation_id, description, amount, tx_type,
                    category, subcategory, cost_center, payment_method, is_fixed, is_recurring,
                    recurrence_day, is_deductible_me, status, due_date, competence_month, paid_on,
                    source, ai_confidence, ai_rationale, occurred_on, created_at, updated_at
                ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                """,
                (
                    str(uuid.uuid4()),
                    user_id,
                    acc_pj if cc == "PJ_ME" else acc_checking,
                    f"seed-{uuid.uuid4()}",
                    desc,
                    amt,
                    ttype,
                    cat,
                    sub,
                    cc,
                    pm,
                    fix,
                    rec,
                    rday,
                    bool(ded and ttype == "expense" and cc == "PJ_ME"),
                    "paid",
                    occ,
                    occ[:7],
                    occ,
                    src,
                    conf,
                    rat,
                    occ,
                    now,
                    now,
                ),
            )

        seed_goals = [
            ("PF", True, "reserved", acc_checking, "Reserva de Emergência (6M)", "reserva", 48000.00, 14250.00, 1800.00, 11.2, (today + timedelta(days=365)).isoformat(), 1, "https://images.unsplash.com/photo-1579621970795-87facc2f976d?w=900&q=80&auto=format&fit=crop", "#E8FF1F", "Lastreada na conta líquida PF e reserva de liquidez diária."),
            ("PF", False, "tracking", acc_stocks, "Independência · Carteira ETFs", "investimentos", 120000.00, 50100.00, 2500.00, 12.4, (today + timedelta(days=900)).isoformat(), 2, "https://images.unsplash.com/photo-1507525428034-b723cf961d3e?w=900&q=80&auto=format&fit=crop", "#A9B2FF", "Acompanha a soma da carteira de ações + cripto (BTG + Ledger)."),
            ("PJ_ME", False, "simulation", acc_pj, "Workstation & Setup ME", "equipamentos", 18000.00, 13680.00, 1100.00, 10.5, (today + timedelta(days=150)).isoformat(), 2, "https://images.unsplash.com/photo-1498050108023-c5249f4df085?w=900&q=80&auto=format&fit=crop", "#60A5FA", "Simulação de reserva futura para atualização de equipamentos."),
        ]
        for sc, is_em, fmode, lacc, gname, gcat, gtarg, gcurr, gmon, gyield, gdt, gprio, gimg, gacc, gnotes in seed_goals:
            self.execute(
                """
                INSERT INTO goals (
                    id, user_id, scope, is_emergency_fund, funding_mode, linked_account_id, name, category, target_amount, current_amount,
                    monthly_contribution, annual_yield_rate, target_date, priority, image_url, accent_color,
                    notes, created_at, updated_at
                ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                """,
                (str(uuid.uuid4()), user_id, sc, is_em, fmode, lacc, gname, gcat, gtarg, gcurr, gmon, gyield, gdt, gprio, gimg, gacc, gnotes, now, now),
            )

        comp_curr = f"{today.year:04d}-{today.month:02d}"
        seed_docs = [
            ("PJ_ME", "fiscal_me", "guia_das", f"DAS Simples · {comp_curr}", "Venc. dia 20 · R$ 3.379", 3379.00, comp_curr),
            ("PJ_ME", "fiscal_me", "nota_fiscal", "NF-e #418 · Consultoria", "PDF · R$ 14.200", 14200.00, comp_curr),
            ("PJ_ME", "contratos_me", "contrato", "Contrato Social ME", "Documento societário · PDF", None, comp_curr),
            ("PJ_ME", "recibos_ia", "recibo", "Almoço cliente café reuniões", "WhatsApp IA · R$ 148,50", 148.50, comp_curr),
            ("PJ_ME", "recibos_ia", "recibo", "VPS Hostinger + AWS Cloud", "WhatsApp IA · R$ 284,50", 284.50, comp_curr),
            ("PJ_ME", "recibos_ia", "recibo", "Uber aeroporto visita", "n8n Webhook · R$ 86,40", 86.40, comp_curr),
            ("PF", "pessoal_docs", "comprovante", f"Recibo Pró-Labore {comp_curr}", "INSS 11% · R$ 5.400", 5400.00, comp_curr),
            ("PF", "pessoal_docs", "declaracao", "Informe Lucros Isentos", "Contabilidade · Anual", None, f"{today.year:04d}"),
            ("PF", "pessoal_docs", "guia_inss", "Guia GPS / DARF INSS", "Comprovante · R$ 594", 594.00, comp_curr),
        ]
        for sc, fkey, dtype, dname, dmeta, damt, dcomp in seed_docs:
            self.execute(
                """
                INSERT INTO vault_documents (id, user_id, scope, folder_key, doc_type, name, meta, amount, competence, created_at)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                """,
                (str(uuid.uuid4()), user_id, sc, fkey, dtype, dname, dmeta, damt, dcomp, now),
            )

        self.ensure_v2_data_seeded(user_id)
        self.ensure_v3_vault_folders(user_id)
        self.ensure_v3_audit_fixes(user_id)


_db_instance: Optional[Database] = None
_db_lock = threading.Lock()


def get_db() -> Database:
    global _db_instance
    if _db_instance is None:
        with _db_lock:
            if _db_instance is None:
                _db_instance = Database()
    return _db_instance
