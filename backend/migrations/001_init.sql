-- Áureo Finance PWA — Migration inicial para PostgreSQL 16 (VPS)
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    company_name TEXT DEFAULT 'Minha ME Serviços Ltda',
    cnpj TEXT DEFAULT '00.000.000/0001-00',
    tax_regime TEXT DEFAULT 'simples_anexo_v_fator_r',
    monthly_income_target NUMERIC(14,2) DEFAULT 18500.00,
    avatar_url TEXT DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS accounts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    account_type TEXT NOT NULL CHECK (account_type IN ('checking', 'savings', 'stocks', 'crypto', 'pj_me')),
    balance NUMERIC(14,2) NOT NULL DEFAULT 0,
    currency TEXT NOT NULL DEFAULT 'BRL',
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS transactions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    account_id UUID REFERENCES accounts(id) ON DELETE SET NULL,
    client_mutation_id TEXT UNIQUE,
    description TEXT NOT NULL,
    amount NUMERIC(14,2) NOT NULL,
    tx_type TEXT NOT NULL CHECK (tx_type IN ('expense', 'income', 'transfer')),
    category TEXT NOT NULL,
    subcategory TEXT DEFAULT '',
    cost_center TEXT NOT NULL DEFAULT 'PF' CHECK (cost_center IN ('PF', 'PJ_ME')),
    payment_method TEXT DEFAULT 'pix',
    is_fixed BOOLEAN NOT NULL DEFAULT FALSE,
    is_recurring BOOLEAN NOT NULL DEFAULT FALSE,
    recurrence_day INTEGER,
    is_deductible_me BOOLEAN NOT NULL DEFAULT FALSE,
    source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'whatsapp', 'n8n', 'ai_form', 'import')),
    ai_confidence NUMERIC(4,3),
    ai_rationale TEXT DEFAULT '',
    ai_raw JSONB,
    occurred_on DATE NOT NULL DEFAULT CURRENT_DATE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    deleted_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS me_monthly_records (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    competence_month TEXT NOT NULL,
    gross_revenue NUMERIC(14,2) NOT NULL DEFAULT 0,
    pro_labore NUMERIC(14,2) NOT NULL DEFAULT 0,
    payroll_employees NUMERIC(14,2) NOT NULL DEFAULT 0,
    payroll_charges NUMERIC(14,2) NOT NULL DEFAULT 0,
    das_paid NUMERIC(14,2) NOT NULL DEFAULT 0,
    notes TEXT DEFAULT '',
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (user_id, competence_month)
);

CREATE TABLE IF NOT EXISTS goals (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'reserva',
    target_amount NUMERIC(14,2) NOT NULL,
    current_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
    monthly_contribution NUMERIC(14,2) NOT NULL DEFAULT 0,
    annual_yield_rate NUMERIC(6,3) NOT NULL DEFAULT 10.500,
    target_date DATE,
    priority INTEGER NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS balance_snapshots (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    snapshot_date DATE NOT NULL,
    fiat NUMERIC(14,2) NOT NULL DEFAULT 0,
    stocks NUMERIC(14,2) NOT NULL DEFAULT 0,
    crypto NUMERIC(14,2) NOT NULL DEFAULT 0,
    UNIQUE (user_id, snapshot_date)
);

CREATE TABLE IF NOT EXISTS vault_documents (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    folder_key TEXT NOT NULL CHECK (folder_key IN ('fiscal_me', 'recibos_ia', 'irpf_prolabore')),
    name TEXT NOT NULL,
    meta TEXT NOT NULL DEFAULT '',
    amount NUMERIC(14,2),
    competence TEXT DEFAULT '',
    transaction_id UUID REFERENCES transactions(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS sync_log (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    client_mutation_id TEXT UNIQUE NOT NULL,
    entity_type TEXT NOT NULL,
    operation TEXT NOT NULL,
    entity_id TEXT,
    status TEXT NOT NULL DEFAULT 'applied',
    processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_tx_user_date ON transactions (user_id, occurred_on DESC) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_tx_user_cost_center ON transactions (user_id, cost_center) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_tx_client_mutation ON transactions (client_mutation_id);
CREATE INDEX IF NOT EXISTS idx_me_user_month ON me_monthly_records (user_id, competence_month DESC);
CREATE INDEX IF NOT EXISTS idx_snapshots_user_date ON balance_snapshots (user_id, snapshot_date ASC);
CREATE INDEX IF NOT EXISTS idx_vault_user_folder ON vault_documents (user_id, folder_key);
