-- Áureo Finance V3 Upgrade Migration (Idempotente para PostgreSQL 16)

ALTER TABLE users ADD COLUMN IF NOT EXISTS emergency_mode_pf TEXT NOT NULL DEFAULT 'months';
ALTER TABLE users ADD COLUMN IF NOT EXISTS emergency_mode_pj TEXT NOT NULL DEFAULT 'months';
ALTER TABLE users ADD COLUMN IF NOT EXISTS include_pro_labore_in_runway BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS is_demo_mode BOOLEAN NOT NULL DEFAULT TRUE;

ALTER TABLE transactions ADD COLUMN IF NOT EXISTS competence_month TEXT;
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS paid_on DATE;
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS transfer_group_id TEXT;
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS card_statement_month TEXT;
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS needs_review BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS is_adjustment BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS external_ref TEXT;
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS budget_bucket TEXT NOT NULL DEFAULT '';

UPDATE transactions SET is_deductible_me = FALSE WHERE tx_type != 'expense' OR cost_center != 'PJ_ME';
UPDATE transactions SET competence_month = to_char(occurred_on, 'YYYY-MM') WHERE competence_month IS NULL;
UPDATE transactions SET paid_on = occurred_on WHERE status = 'paid' AND paid_on IS NULL;

ALTER TABLE goals ADD COLUMN IF NOT EXISTS funding_mode TEXT NOT NULL DEFAULT 'reserved';
ALTER TABLE goals ADD COLUMN IF NOT EXISTS linked_account_id UUID REFERENCES accounts(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS vault_folders (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    scope TEXT NOT NULL DEFAULT 'PF' CHECK (scope IN ('PF', 'PJ_ME')),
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
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (user_id, scope, slug)
);

ALTER TABLE vault_documents ADD COLUMN IF NOT EXISTS folder_id UUID REFERENCES vault_folders(id) ON DELETE SET NULL;
ALTER TABLE vault_documents ADD COLUMN IF NOT EXISTS doc_type TEXT NOT NULL DEFAULT 'comprovante';
ALTER TABLE vault_documents ADD COLUMN IF NOT EXISTS due_date DATE;
ALTER TABLE vault_documents ADD COLUMN IF NOT EXISTS notes TEXT NOT NULL DEFAULT '';
ALTER TABLE vault_documents ADD COLUMN IF NOT EXISTS file_name TEXT NOT NULL DEFAULT '';
ALTER TABLE vault_documents ADD COLUMN IF NOT EXISTS mime_type TEXT NOT NULL DEFAULT '';
ALTER TABLE vault_documents ADD COLUMN IF NOT EXISTS file_size INTEGER NOT NULL DEFAULT 0;
ALTER TABLE vault_documents ADD COLUMN IF NOT EXISTS storage_path TEXT NOT NULL DEFAULT '';

UPDATE vault_documents SET scope = 'PF', folder_key = 'pessoal_docs' WHERE folder_key = 'irpf_prolabore';

CREATE TABLE IF NOT EXISTS goal_contributions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    goal_id UUID NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
    account_id UUID REFERENCES accounts(id) ON DELETE SET NULL,
    amount NUMERIC(14,2) NOT NULL,
    entry_type TEXT NOT NULL DEFAULT 'transfer',
    occurred_on DATE NOT NULL DEFAULT CURRENT_DATE,
    notes TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS account_adjustments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    previous_balance NUMERIC(14,2) NOT NULL,
    new_balance NUMERIC(14,2) NOT NULL,
    delta NUMERIC(14,2) NOT NULL,
    reason TEXT NOT NULL DEFAULT 'Ajuste manual',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_vault_folders_user_scope ON vault_folders (user_id, scope, sort_order);
CREATE INDEX IF NOT EXISTS idx_vault_docs_scope_folder ON vault_documents (user_id, scope, folder_id);
CREATE INDEX IF NOT EXISTS idx_tx_external_ref ON transactions (user_id, external_ref);
CREATE INDEX IF NOT EXISTS idx_tx_transfer_group ON transactions (user_id, transfer_group_id);
