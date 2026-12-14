import hashlib
import json
import math
import secrets
import sqlite3
import threading
import uuid
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from pathlib import Path
from typing import Any, Optional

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
    avatar_url TEXT DEFAULT '',
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS accounts (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    account_type TEXT NOT NULL,
    balance REAL NOT NULL DEFAULT 0,
    currency TEXT NOT NULL DEFAULT 'BRL',
    updated_at TEXT NOT NULL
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
    name TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'reserva',
    target_amount REAL NOT NULL,
    current_amount REAL NOT NULL DEFAULT 0,
    monthly_contribution REAL NOT NULL DEFAULT 0,
    annual_yield_rate REAL NOT NULL DEFAULT 10.5,
    target_date TEXT,
    priority INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS balance_snapshots (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    snapshot_date TEXT NOT NULL,
    fiat REAL NOT NULL DEFAULT 0,
    stocks REAL NOT NULL DEFAULT 0,
    crypto REAL NOT NULL DEFAULT 0,
    UNIQUE (user_id, snapshot_date)
);

CREATE TABLE IF NOT EXISTS vault_documents (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    folder_key TEXT NOT NULL,
    name TEXT NOT NULL,
    meta TEXT NOT NULL DEFAULT '',
    amount REAL,
    competence TEXT DEFAULT '',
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
CREATE INDEX IF NOT EXISTS idx_me_user_month ON me_monthly_records (user_id, competence_month DESC);
CREATE INDEX IF NOT EXISTS idx_snap_user_date ON balance_snapshots (user_id, snapshot_date ASC);
CREATE INDEX IF NOT EXISTS idx_vault_user_folder ON vault_documents (user_id, folder_key);
"""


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
        elif k in ("is_fixed", "is_recurring", "is_deductible_me"):
            out[k] = bool(v)
        else:
            out[k] = v
    return out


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
        # SQLite uses ? placeholders and integer booleans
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

    def ensure_initialized(self) -> None:
        if self._initialized:
            return
        with self._lock:
            if self._initialized:
                return
            conn = self._connect()
            try:
                if self.is_postgres:
                    mig_path = Path(__file__).resolve().parent.parent / "migrations" / "001_init.sql"
                    raw_sql = mig_path.read_text(encoding="utf-8")
                    clean_lines = [ln for ln in raw_sql.splitlines() if not ln.strip().startswith("--")]
                    statements = [s.strip() for s in "\n".join(clean_lines).split(";") if s.strip()]
                    cur = conn.cursor()
                    for stmt in statements:
                        cur.execute(stmt)
                    conn.commit()
                else:
                    conn.executescript(SQLITE_SCHEMA)
                    conn.commit()
            finally:
                conn.close()
            self._initialized = True
        self.ensure_demo_user_seeded()

    def ensure_demo_user_seeded(self) -> dict[str, Any]:
        demo_email = "demo@aureo.app"
        existing = self.fetchone("SELECT id, email, name, company_name, cnpj, tax_regime, monthly_income_target, avatar_url, created_at FROM users WHERE email = %s", (demo_email,))
        if existing:
            return existing
        user_id = str(uuid.uuid4())
        now = _now_iso()
        self.execute(
            """
            INSERT INTO users (id, email, name, password_hash, company_name, cnpj, tax_regime, monthly_income_target, avatar_url, created_at)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
            """,
            (
                user_id,
                demo_email,
                "Marina Costa",
                _hash_password_seed("aureo123"),
                "Costa Studio Digital ME",
                "42.819.340/0001-12",
                "simples_anexo_v_fator_r",
                18500.00,
                "",
                now,
            ),
        )
        self.seed_user_sample_data(user_id)
        return self.fetchone("SELECT id, email, name, company_name, cnpj, tax_regime, monthly_income_target, avatar_url, created_at FROM users WHERE id = %s", (user_id,))  # type: ignore

    def seed_user_sample_data(self, user_id: str) -> None:
        now = _now_iso()
        today = date.today()

        # 1. Contas
        acc_checking = str(uuid.uuid4())
        acc_pj = str(uuid.uuid4())
        acc_stocks = str(uuid.uuid4())
        acc_crypto = str(uuid.uuid4())
        accounts = [
            (acc_checking, user_id, "Nubank PF & Reserva", "checking", 14250.00, "BRL", now),
            (acc_pj, user_id, "Cora PJ (ME)", "pj_me", 11826.00, "BRL", now),
            (acc_stocks, user_id, "BTG Ações & ETFs", "stocks", 34680.00, "BRL", now),
            (acc_crypto, user_id, "Ledger Cripto", "crypto", 15420.00, "BRL", now),
        ]
        for a in accounts:
            self.execute(
                "INSERT INTO accounts (id, user_id, name, account_type, balance, currency, updated_at) VALUES (%s, %s, %s, %s, %s, %s, %s)",
                a,
            )

        # 2. 18 meses de balance_snapshots (para o FinanceBento ter 12M e Tudo completos)
        for i in range(18):
            offset_months = 17 - i
            yr = today.year
            mo = today.month - offset_months
            while mo <= 0:
                mo += 12
                yr -= 1
            snap_dt = date(yr, mo, 1)
            t = i / 17.0
            fiat = round(16800 + t * 9276 + math.sin(i * 0.85) * 950, 2)
            stocks = round(18500 + t * 16180 + math.sin(i * 0.6) * 1400, 2)
            crypto = round(max(4200, 6800 + t * 8620 + math.cos(i * 0.7) * 1800), 2)
            self.execute(
                "INSERT INTO balance_snapshots (id, user_id, snapshot_date, fiat, stocks, crypto) VALUES (%s, %s, %s, %s, %s, %s)",
                (str(uuid.uuid4()), user_id, snap_dt.isoformat(), fiat, stocks, crypto),
            )

        # 3. 12 meses de registros da ME (Fator R ~ 26.4% -> oportunidade clara de otimização para 28%!)
        me_revenues = [16400, 17200, 18900, 17800, 19500, 20400, 18600, 21200, 19800, 22400, 20900, 21800]
        me_prolabores = [4100, 4100, 4400, 4400, 4600, 4800, 4800, 5000, 5000, 5200, 5200, 5400]
        for i in range(12):
            offset_months = 11 - i
            yr = today.year
            mo = today.month - offset_months
            while mo <= 0:
                mo += 12
                yr -= 1
            comp = f"{yr:04d}-{mo:02d}"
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

        # 4. Transações dos últimos 3 meses (PF e PJ_ME, fixas/recorrentes, IA/WhatsApp)
        def month_day(months_ago: int, day_num: int) -> str:
            yr = today.year
            mo = today.month - months_ago
            while mo <= 0:
                mo += 12
                yr -= 1
            d_clamped = min(day_num, 28)
            return date(yr, mo, d_clamped).isoformat()

        seed_txs = [
            # Mês atual
            ("Pró-labore ME · Competência", 5400.00, "income", "Pró-Labore", "Retirada Sócia", "PF", "pix", True, True, 5, False, "manual", None, "", month_day(0, 5)),
            ("Distribuição de Lucros ME", 7800.00, "income", "Distribuição de Lucros", "Isento IR", "PF", "pix", False, True, 10, False, "manual", None, "", month_day(0, 10)),
            ("NF-e #418 · Consultoria Produto", 14200.00, "income", "Faturamento Serviços", "B2B", "PJ_ME", "pix", False, False, None, False, "manual", None, "", month_day(0, 8)),
            ("NF-e #419 · Sprint Arquitetura", 7600.00, "income", "Faturamento Serviços", "B2B", "PJ_ME", "ted", False, False, None, False, "manual", None, "", month_day(0, 12)),
            ("Aluguel Apartamento", 2650.00, "expense", "Moradia", "Aluguel", "PF", "pix", True, True, 5, False, "manual", None, "", month_day(0, 5)),
            ("Condomínio + IPTU", 680.00, "expense", "Moradia", "Condomínio", "PF", "boleto", True, True, 10, False, "manual", None, "", month_day(0, 10)),
            ("Plano de Saúde Unimed", 890.00, "expense", "Saúde", "Plano Médico", "PF", "boleto", True, True, 12, False, "manual", None, "", month_day(0, 12)),
            ("Fibra Óptica + Celular", 219.90, "expense", "Utilidades", "Telecom", "PF", "cartao_credito", True, True, 15, False, "manual", None, "", month_day(0, 15)),
            ("Contabilidade Digital ME", 389.00, "expense", "Contabilidade & Tributos", "Honorários", "PJ_ME", "boleto", True, True, 8, True, "manual", None, "", month_day(0, 8)),
            ("VPS Hostinger + AWS Cloud", 284.50, "expense", "Software & Cloud", "Infraestrutura", "PJ_ME", "cartao_credito", True, True, 14, True, "whatsapp", 0.96, "Infraestrutura cloud recorrente alocada na PJ/ME e dedutível.", month_day(0, 14)),
            ("Anthropic Claude API + Cursor", 220.00, "expense", "Software & Cloud", "Ferramentas IA", "PJ_ME", "cartao_credito", True, True, 18, True, "ai_form", 0.98, "Assinatura de software para operação da ME.", month_day(0, 11)),
            ("Supermercado Pão de Açúcar", 642.80, "expense", "Alimentação", "Supermercado", "PF", "cartao_credito", False, False, None, False, "whatsapp", 0.94, "Compra recorrente de supermercado no cartão PF.", month_day(0, 9)),
            ("Almoço cliente café reuniões", 148.50, "expense", "Alimentação Corporativa", "Reunião Cliente", "PJ_ME", "pix", False, False, None, True, "whatsapp", 0.91, "Despesa comercial com cliente identificada no texto via WhatsApp.", month_day(0, 11)),
            ("Academia SmartFit", 139.90, "expense", "Bem-Estar", "Academia", "PF", "cartao_credito", True, True, 7, False, "manual", None, "", month_day(0, 7)),
            ("Uber aeroporto visita técnica", 86.40, "expense", "Transporte & Mobilidade", "Aplicativo", "PJ_ME", "cartao_credito", False, False, None, True, "n8n", 0.93, "Deslocamento profissional para atendimento PJ.", month_day(0, 13)),
            # Mês anterior
            ("Pró-labore ME · Competência", 5200.00, "income", "Pró-Labore", "Retirada Sócia", "PF", "pix", True, True, 5, False, "manual", None, "", month_day(1, 5)),
            ("Distribuição de Lucros ME", 7400.00, "income", "Distribuição de Lucros", "Isento IR", "PF", "pix", False, True, 10, False, "manual", None, "", month_day(1, 10)),
            ("Aluguel Apartamento", 2650.00, "expense", "Moradia", "Aluguel", "PF", "pix", True, True, 5, False, "manual", None, "", month_day(1, 5)),
            ("Supermercado Carrefour", 1120.40, "expense", "Alimentação", "Supermercado", "PF", "cartao_credito", False, False, None, False, "manual", None, "", month_day(1, 16)),
            ("Contabilidade Digital ME", 389.00, "expense", "Contabilidade & Tributos", "Honorários", "PJ_ME", "boleto", True, True, 8, True, "manual", None, "", month_day(1, 8)),
            # 2 meses atrás
            ("Pró-labore ME · Competência", 5200.00, "income", "Pró-Labore", "Retirada Sócia", "PF", "pix", True, True, 5, False, "manual", None, "", month_day(2, 5)),
            ("Distribuição de Lucros ME", 7100.00, "income", "Distribuição de Lucros", "Isento IR", "PF", "pix", False, True, 10, False, "manual", None, "", month_day(2, 10)),
            ("Aluguel Apartamento", 2650.00, "expense", "Moradia", "Aluguel", "PF", "pix", True, True, 5, False, "manual", None, "", month_day(2, 5)),
            ("Restaurante & Lazer", 790.00, "expense", "Lazer & Restaurantes", "Jantar", "PF", "cartao_credito", False, False, None, False, "manual", None, "", month_day(2, 20)),
        ]
        for desc, amt, ttype, cat, sub, cc, pm, fix, rec, rday, ded, src, conf, rat, occ in seed_txs:
            self.execute(
                """
                INSERT INTO transactions (
                    id, user_id, account_id, client_mutation_id, description, amount, tx_type,
                    category, subcategory, cost_center, payment_method, is_fixed, is_recurring,
                    recurrence_day, is_deductible_me, source, ai_confidence, ai_rationale,
                    occurred_on, created_at, updated_at
                ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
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
                    ded,
                    src,
                    conf,
                    rat,
                    occ,
                    now,
                    now,
                ),
            )

        # 5. Metas
        seed_goals = [
            ("Reserva de Emergência (6M)", "reserva", 48000.00, 26076.00, 1800.00, 11.2, (today + timedelta(days=365)).isoformat(), 1),
            ("Independência · Carteira ETFs", "investimentos", 120000.00, 50100.00, 2500.00, 12.4, (today + timedelta(days=900)).isoformat(), 2),
            ("Workstation & Setup ME", "equipamentos", 18000.00, 13680.00, 1100.00, 10.5, (today + timedelta(days=150)).isoformat(), 3),
        ]
        for gname, gcat, gtarg, gcurr, gmon, gyield, gdt, gprio in seed_goals:
            self.execute(
                """
                INSERT INTO goals (id, user_id, name, category, target_amount, current_amount, monthly_contribution, annual_yield_rate, target_date, priority, created_at, updated_at)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                """,
                (str(uuid.uuid4()), user_id, gname, gcat, gtarg, gcurr, gmon, gyield, gdt, gprio, now, now),
            )

        # 6. Cofre Fiscal (GlassFolder documents)
        comp_curr = f"{today.year:04d}-{today.month:02d}"
        seed_docs = [
            ("fiscal_me", f"DAS Simples · {comp_curr}", "Venc. dia 20 · R$ 3.379", 3379.00, comp_curr),
            ("fiscal_me", "NF-e #418 · Consultoria", "PDF · R$ 14.200", 14200.00, comp_curr),
            ("fiscal_me", "Contrato Social ME", "PDF · 840 KB", None, comp_curr),
            ("recibos_ia", "Almoço cliente café reuniões", "WhatsApp IA · R$ 148,50", 148.50, comp_curr),
            ("recibos_ia", "VPS Hostinger + AWS Cloud", "WhatsApp IA · R$ 284,50", 284.50, comp_curr),
            ("recibos_ia", "Uber aeroporto visita", "n8n Webhook · R$ 86,40", 86.40, comp_curr),
            ("irpf_prolabore", f"Recibo Pró-Labore {comp_curr}", "INSS 11% · R$ 5.400", 5400.00, comp_curr),
            ("irpf_prolabore", "Informe Lucros Isentos", "Contabilidade · Anual", None, f"{today.year:04d}"),
            ("irpf_prolabore", "Guia GPS / DARF INSS", "Comprovante · R$ 594", 594.00, comp_curr),
        ]
        for fkey, dname, dmeta, damt, dcomp in seed_docs:
            self.execute(
                """
                INSERT INTO vault_documents (id, user_id, folder_key, name, meta, amount, competence, created_at)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
                """,
                (str(uuid.uuid4()), user_id, fkey, dname, dmeta, damt, dcomp, now),
            )


_db_instance: Optional[Database] = None
_db_lock = threading.Lock()


def get_db() -> Database:
    global _db_instance
    if _db_instance is None:
        with _db_lock:
            if _db_instance is None:
                _db_instance = Database()
    return _db_instance
