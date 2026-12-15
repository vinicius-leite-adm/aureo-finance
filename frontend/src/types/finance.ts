import type { FinanceBentoData } from "../components/ui/finance-bento";

export type FinanceScope = "PF" | "PJ_ME";

export type AppTab =
  | "overview"
  | "cashflow"
  | "transactions"
  | "fator-r"
  | "commitment"
  | "goals"
  | "vault";

export interface UserProfile {
  id: string;
  email: string;
  name: string;
  company_name: string;
  cnpj: string;
  tax_regime: string;
  monthly_income_target: number;
  pj_monthly_revenue_target: number;
  emergency_months_pf: number;
  emergency_months_pj: number;
  avatar_url?: string;
}

export interface Account {
  id: string;
  scope: FinanceScope;
  name: string;
  account_type: "checking" | "savings" | "stocks" | "crypto" | "pj_me";
  balance: number;
  currency: string;
}

export interface CreditCardItem {
  id: string;
  scope: FinanceScope;
  name: string;
  brand: string;
  closing_day: number;
  due_day: number;
  credit_limit: number;
  accent_color: string;
}

export interface Transaction {
  id: string;
  client_mutation_id?: string;
  description: string;
  amount: number;
  tx_type: "expense" | "income" | "transfer";
  category: string;
  subcategory: string;
  cost_center: FinanceScope;
  payment_method: string;
  is_fixed: boolean;
  is_recurring: boolean;
  recurrence_day?: number | null;
  is_deductible_me: boolean;
  status: "paid" | "pending";
  due_date?: string | null;
  credit_card_id?: string | null;
  installment_group_id?: string | null;
  installment_number?: number | null;
  installment_total?: number | null;
  installment_total_override?: number;
  source: "manual" | "whatsapp" | "n8n" | "ai_form" | "import";
  ai_confidence?: number | null;
  ai_rationale?: string;
  occurred_on: string;
  offline_pending?: boolean;
}

export interface CashFlowDailyPoint {
  day: number;
  date: string;
  label: string;
  inflow: number;
  outflow: number;
  balance: number;
  is_projected: boolean;
}

export interface CashFlowItem extends Transaction {
  effective_status: "paid" | "pending" | "overdue";
}

export interface CardStatementSummary {
  card: CreditCardItem;
  month: string;
  statement_total: number;
  statement_paid: number;
  statement_pending: number;
  limit_used_brl: number;
  limit_used_pct: number;
  installments_count: number;
  transactions: CashFlowItem[];
}

export interface CashFlowAnalysis {
  scope: FinanceScope;
  month: string;
  opening_balance: number;
  current_balance: number;
  realized_income: number;
  realized_expense: number;
  pending_income: number;
  pending_expense: number;
  overdue_count: number;
  overdue_amount: number;
  projected_end_balance: number;
  lowest_projected_balance: number;
  lowest_balance_date: string;
  negative_risk: boolean;
  daily_series: CashFlowDailyPoint[];
  cards_summary: CardStatementSummary[];
  items: CashFlowItem[];
}

export interface CategoryBudgetItem {
  id: string;
  scope: FinanceScope;
  category: string;
  monthly_limit: number;
  spent: number;
  remaining: number;
  used_pct: number;
  pace_ratio: number;
  projected_month_end: number;
  status: "no_ritmo" | "acelerado" | "estourado";
}

export interface BudgetsAnalysis {
  scope: FinanceScope;
  month: string;
  day_of_month: number;
  days_in_month: number;
  month_elapsed_pct: number;
  total_limit: number;
  total_spent: number;
  items: CategoryBudgetItem[];
  unbudgeted_categories: { category: string; spent: number }[];
}

export interface MeMonthlyRecord {
  id?: string;
  competence_month: string;
  gross_revenue: number;
  pro_labore: number;
  payroll_employees: number;
  payroll_charges: number;
  das_paid: number;
  notes?: string;
}

export interface FatorRBundle {
  annex: "III" | "V";
  effective_rate_pct: number;
  das: number;
  inss: number;
  irrf: number;
  total_tax: number;
  net_retained: number;
  pro_labore: number;
}

export interface FatorRAnalysis {
  rbt12: number;
  fs12: number;
  fator_r: number;
  fator_r_pct: number;
  threshold_pct: number;
  current_annex: "III" | "V";
  bracket: number;
  nominal_rate_pct: number;
  effective_rate_pct: number;
  current_month_revenue: number;
  current_month_pro_labore: number;
  estimated_monthly_das: number;
  status: "otimo" | "alerta_margem" | "anexo_v";
  min_pro_labore_this_month: number;
  steady_state_pro_labore: number;
  comparison: {
    anexo_iii: FatorRBundle;
    anexo_v_min_prolabore: FatorRBundle;
    monthly_savings: number;
    annual_savings: number;
    worth_switching: boolean;
  };
  guidance: string[];
  records: MeMonthlyRecord[];
}

export interface PjDreAnalysis {
  month: string;
  current_annex: "III" | "V";
  effective_das_rate_pct: number;
  gross_revenue: number;
  realized_revenue: number;
  pending_revenue: number;
  das_provision: number;
  pro_labore: number;
  inss_provision: number;
  irrf_provision: number;
  total_tax_provision: number;
  operating_expenses_pj: number;
  deductible_expenses_pj: number;
  distributable_profit: number;
  pj_cash_balance: number;
  free_cash_after_taxes: number;
  tax_coverage_ok: boolean;
}

export interface CommitmentFixedItem {
  id: string;
  description: string;
  category: string;
  cost_center: FinanceScope;
  amount: number;
  recurrence_day: number;
  is_installment?: boolean;
  share_of_income_pct: number;
}

export interface CommitmentAnalysis {
  scope: FinanceScope;
  monthly_income: number;
  fixed_pf_total: number;
  fixed_pj_total: number;
  fixed_scope_total: number;
  total_fixed: number;
  commitment_pct: number;
  commitment_consolidated_pct: number;
  free_margin_brl: number;
  health_band: "saudavel" | "atencao" | "critico";
  health_label: string;
  rule_50_30_20: {
    essenciais_pct: number;
    estilo_vida_pct: number;
    investimentos_pct: number;
    targets: { essenciais: number; estilo_vida: number; investimentos: number };
  };
  fixed_items: CommitmentFixedItem[];
}

export interface GoalItem {
  id: string;
  scope: FinanceScope;
  is_emergency_fund: boolean;
  name: string;
  category: string;
  target_amount: number;
  current_amount: number;
  monthly_contribution: number;
  annual_yield_rate: number;
  target_date?: string | null;
  priority: number;
  image_url: string;
  accent_color: string;
  notes: string;
}

export interface EmergencyFundAnalysis {
  scope: FinanceScope;
  monthly_essential_cost: number;
  target_months: number;
  recommended_target: number;
  effective_target: number;
  current_amount: number;
  months_covered: number;
  progress_pct: number;
  gap_brl: number;
  goal?: GoalItem | null;
}

export interface ProjectionSeriesPoint {
  month_index: number;
  month: string;
  label: string;
  projected_income: number;
  projected_expense: number;
  projected_surplus: number;
  projected_contribution: number;
  projected_goals_balance: number;
  total_targets: number;
}

export interface ProjectionAnalysis {
  scope: FinanceScope;
  assumptions: {
    base_income: number;
    base_fixed_expense: number;
    base_variable_expense: number;
    adjusted_variable_expense: number;
    projected_monthly_expense: number;
    monthly_goal_contribution: number;
    annual_yield_rate: number;
    expense_reduction_pct: number;
  };
  series: ProjectionSeriesPoint[];
  goal_forecasts: {
    id: string;
    name: string;
    progress_pct: number;
    months_to_reach: number;
    eta_label: string;
  }[];
}

export interface VaultDocument {
  id: string;
  scope: FinanceScope;
  folder_key:
    | "fiscal_me"
    | "recibos_ia"
    | "irpf_prolabore"
    | "pessoal_docs"
    | "recibos_pf"
    | "garantias_pf";
  name: string;
  meta: string;
  amount?: number | null;
  competence?: string;
  transaction_id?: string | null;
}

export interface DashboardPayload {
  scope: FinanceScope;
  month: string;
  user: UserProfile;
  accounts: Account[];
  bento: FinanceBentoData;
  cashflow: CashFlowAnalysis;
  budgets: BudgetsAnalysis;
  emergency_fund: EmergencyFundAnalysis;
  pj_dre: PjDreAnalysis | null;
  fator_r: FatorRAnalysis;
  commitment: CommitmentAnalysis;
  projection: ProjectionAnalysis;
  goals: GoalItem[];
  transactions: Transaction[];
  credit_cards: CreditCardItem[];
  vault_documents: VaultDocument[];
}

export interface AiCategorizationResult {
  description: string;
  amount: number;
  tx_type: "expense" | "income";
  category: string;
  subcategory: string;
  cost_center: FinanceScope;
  payment_method: string;
  is_fixed: boolean;
  is_recurring: boolean;
  is_deductible_me: boolean;
  confidence: number;
  rationale: string;
  occurred_on: string;
  engine: string;
}
