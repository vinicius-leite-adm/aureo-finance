-- Áureo Finance V2 Upgrade Migration (Idempotente para PostgreSQL 16)

ALTER TABLE users ADD COLUMN IF NOT EXISTS emergency_months_pf INTEGER NOT NULL DEFAULT 6;
ALTER TABLE users ADD COLUMN IF NOT EXISTS emergency_months_pj INTEGER NOT NULL DEFAULT 4;
ALTER TABLE users ADD COLUMN IF NOT EXISTS pj_monthly_revenue_target NUMERIC(14,2) NOT NULL DEFAULT 22000.00;

ALTER TABLE accounts ADD COLUMN IF NOT EXISTS scope TEXT NOT NULL DEFAULT 'PF';
UPDATE accounts SET scope = 'PJ_ME' WHERE account_type = 'pj_me';

ALTER TABLE balance_snapshots ADD COLUMN IF NOT EXISTS scope TEXT NOT NULL DEFAULT 'PF';
ALTER TABLE balance_snapshots DROP CONSTRAINT IF EXISTS balance_snapshots_user_id_snapshot_date_key;
CREATE UNIQUE INDEX IF NOT EXISTS uq_balance_snapshots_user_scope_date ON balance_snapshots (user_id, scope, snapshot_date);

CREATE TABLE IF NOT EXISTS credit_cards (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    scope TEXT NOT NULL DEFAULT 'PF' CHECK (scope IN ('PF', 'PJ_ME')),
    name TEXT NOT NULL,
    brand TEXT NOT NULL DEFAULT 'Mastercard',
    closing_day INTEGER NOT NULL DEFAULT 5,
    due_day INTEGER NOT NULL DEFAULT 12,
    credit_limit NUMERIC(14,2) NOT NULL DEFAULT 10000.00,
    accent_color TEXT NOT NULL DEFAULT '#A9B2FF',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS category_budgets (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    scope TEXT NOT NULL DEFAULT 'PF' CHECK (scope IN ('PF', 'PJ_ME')),
    category TEXT NOT NULL,
    monthly_limit NUMERIC(14,2) NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (user_id, scope, category)
);

ALTER TABLE transactions ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'paid';
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS due_date DATE;
UPDATE transactions SET due_date = occurred_on WHERE due_date IS NULL;
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS credit_card_id UUID REFERENCES credit_cards(id) ON DELETE SET NULL;
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS installment_group_id TEXT;
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS installment_number INTEGER;
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS installment_total INTEGER;

ALTER TABLE goals ADD COLUMN IF NOT EXISTS scope TEXT NOT NULL DEFAULT 'PF';
ALTER TABLE goals ADD COLUMN IF NOT EXISTS is_emergency_fund BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE goals ADD COLUMN IF NOT EXISTS image_url TEXT NOT NULL DEFAULT '';
ALTER TABLE goals ADD COLUMN IF NOT EXISTS accent_color TEXT NOT NULL DEFAULT '#E8FF1F';
ALTER TABLE goals ADD COLUMN IF NOT EXISTS notes TEXT NOT NULL DEFAULT '';
UPDATE goals SET scope = 'PJ_ME' WHERE (lower(name) LIKE '% me%' OR lower(name) LIKE '%me)%' OR lower(category) = 'equipamentos') AND scope = 'PF';
UPDATE goals SET is_emergency_fund = TRUE WHERE lower(category) = 'reserva' OR lower(name) LIKE '%emergência%' OR lower(name) LIKE '%emergencia%';

ALTER TABLE vault_documents ADD COLUMN IF NOT EXISTS scope TEXT NOT NULL DEFAULT 'PJ_ME';
ALTER TABLE vault_documents DROP CONSTRAINT IF EXISTS vault_documents_folder_key_check;
UPDATE vault_documents SET scope = 'PF' WHERE folder_key IN ('irpf_prolabore', 'pessoal_docs', 'recibos_pf', 'garantias_pf');

CREATE INDEX IF NOT EXISTS idx_tx_user_due_date ON transactions (user_id, due_date DESC) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_cards_user_scope ON credit_cards (user_id, scope);
CREATE INDEX IF NOT EXISTS idx_budgets_user_scope ON category_budgets (user_id, scope);
CREATE INDEX IF NOT EXISTS idx_goals_user_scope ON goals (user_id, scope);
