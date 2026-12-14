import type { FinanceBentoData } from "../components/ui/finance-bento";

export interface UserProfile {
  id: string;
  email: string;
  name: string;
  company_name: string;
  cnpj: string;
  tax_regime: string;
  monthly_income_target: number;
  avatar_url?: string;
}

export interface Account {
  id: string;
  name: string;
  account_type: "checking" | "savings" | "stocks" | "crypto" | "pj_me";
  balance: number;
  currency: string;
}

export interface Transaction {
  id: string;
  client_mutation_id?: string;
  description: string;
  amount: number;
  tx_type: "expense" | "income" | "transfer";
  category: string;
  subcategory: string;
  cost_center: "PF" | "PJ_ME";
  payment_method: string;
  is_fixed: boolean;
  is_recurring: boolean;
  recurrence_day?: number | null;
  is_deductible_me: boolean;
  source: "manual" | "whatsapp" | "n8n" | "ai_form" | "import";
  ai_confidence?: number | null;
  ai_rationale?: string;
  occurred_on: string;
  offline_pending?: boolean;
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

export interface CommitmentFixedItem {
  id: string;
  description: string;
  category: string;
  cost_center: "PF" | "PJ_ME";
  amount: number;
  recurrence_day: number;
  share_of_income_pct: number;
}

export interface CommitmentAnalysis {
  monthly_income: number;
  fixed_pf_total: number;
  fixed_pj_total: number;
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
  name: string;
  category: string;
  target_amount: number;
  current_amount: number;
  monthly_contribution: number;
  annual_yield_rate: number;
  target_date?: string | null;
  priority: number;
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
  folder_key: "fiscal_me" | "recibos_ia" | "irpf_prolabore";
  name: string;
  meta: string;
  amount?: number | null;
  competence?: string;
  transaction_id?: string | null;
}

export interface DashboardPayload {
  user: UserProfile;
  accounts: Account[];
  bento: FinanceBentoData;
  fator_r: FatorRAnalysis;
  commitment: CommitmentAnalysis;
  projection: ProjectionAnalysis;
  goals: GoalItem[];
  transactions: Transaction[];
  vault_documents: VaultDocument[];
}

export interface AiCategorizationResult {
  description: string;
  amount: number;
  tx_type: "expense" | "income";
  category: string;
  subcategory: string;
  cost_center: "PF" | "PJ_ME";
  payment_method: string;
  is_fixed: boolean;
  is_recurring: boolean;
  is_deductible_me: boolean;
  confidence: number;
  rationale: string;
  engine: string;
  occurred_on: string;
}

export type AppTab = "overview" | "transactions" | "fator-r" | "commitment" | "goals" | "vault";
