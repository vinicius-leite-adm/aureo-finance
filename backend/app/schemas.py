from typing import Any, Literal, Optional
from pydantic import BaseModel, Field


class LoginRequest(BaseModel):
    email: str
    password: str
    remember_me: bool = False


class RegisterRequest(BaseModel):
    email: str
    password: str = Field(min_length=4)
    name: str = Field(min_length=2)
    company_name: str = "Minha ME Serviços Ltda"
    cnpj: str = "00.000.000/0001-00"
    monthly_income_target: float = 18500.0


class CredentialsUpdateRequest(BaseModel):
    current_password: str = Field(min_length=1)
    new_email: Optional[str] = None
    new_password: Optional[str] = Field(default=None, min_length=6)
    name: Optional[str] = Field(default=None, min_length=2)
    company_name: Optional[str] = None
    cnpj: Optional[str] = None


class ProfileSettingsUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=2)
    company_name: Optional[str] = None
    cnpj: Optional[str] = None
    monthly_income_target: Optional[float] = Field(default=None, ge=0)
    pj_monthly_revenue_target: Optional[float] = Field(default=None, ge=0)
    emergency_months_pf: Optional[int] = Field(default=None, ge=1, le=36)
    emergency_months_pj: Optional[int] = Field(default=None, ge=1, le=36)


class AccountCreate(BaseModel):
    scope: Literal["PF", "PJ_ME"] = "PF"
    name: str = Field(min_length=1, max_length=100)
    account_type: Literal["checking", "savings", "stocks", "crypto", "pj_me"] = "checking"
    balance: float = 0.0
    currency: str = "BRL"


class AccountUpdate(BaseModel):
    scope: Optional[Literal["PF", "PJ_ME"]] = None
    name: Optional[str] = Field(default=None, min_length=1, max_length=100)
    account_type: Optional[Literal["checking", "savings", "stocks", "crypto", "pj_me"]] = None
    balance: Optional[float] = None


class CreditCardCreate(BaseModel):
    scope: Literal["PF", "PJ_ME"] = "PF"
    name: str = Field(min_length=1, max_length=80)
    brand: str = "Mastercard"
    closing_day: int = Field(default=5, ge=1, le=28)
    due_day: int = Field(default=12, ge=1, le=28)
    credit_limit: float = Field(default=10000.0, gt=0)
    accent_color: str = "#A9B2FF"


class CreditCardUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=80)
    brand: Optional[str] = None
    closing_day: Optional[int] = Field(default=None, ge=1, le=28)
    due_day: Optional[int] = Field(default=None, ge=1, le=28)
    credit_limit: Optional[float] = Field(default=None, gt=0)
    accent_color: Optional[str] = None


class PayStatementRequest(BaseModel):
    month: str = Field(pattern=r"^\d{4}-\d{2}$")


class CategoryBudgetUpsert(BaseModel):
    scope: Literal["PF", "PJ_ME"] = "PF"
    category: str = Field(min_length=1, max_length=80)
    monthly_limit: float = Field(gt=0)


class TransactionCreate(BaseModel):
    client_mutation_id: Optional[str] = None
    description: str = Field(min_length=1, max_length=240)
    amount: float = Field(gt=0)
    tx_type: Literal["expense", "income", "transfer"] = "expense"
    category: str = "Outros"
    subcategory: str = ""
    cost_center: Literal["PF", "PJ_ME"] = "PF"
    payment_method: str = "pix"
    is_fixed: bool = False
    is_recurring: bool = False
    recurrence_day: Optional[int] = Field(default=None, ge=1, le=31)
    is_deductible_me: bool = False
    status: Literal["paid", "pending"] = "paid"
    due_date: Optional[str] = None
    credit_card_id: Optional[str] = None
    installment_total: int = Field(default=1, ge=1, le=24)
    source: Literal["manual", "whatsapp", "n8n", "ai_form", "import"] = "manual"
    ai_confidence: Optional[float] = None
    ai_rationale: str = ""
    occurred_on: Optional[str] = None


class TransactionUpdate(BaseModel):
    description: Optional[str] = None
    amount: Optional[float] = Field(default=None, gt=0)
    tx_type: Optional[Literal["expense", "income", "transfer"]] = None
    category: Optional[str] = None
    subcategory: Optional[str] = None
    cost_center: Optional[Literal["PF", "PJ_ME"]] = None
    payment_method: Optional[str] = None
    is_fixed: Optional[bool] = None
    is_recurring: Optional[bool] = None
    recurrence_day: Optional[int] = Field(default=None, ge=1, le=31)
    is_deductible_me: Optional[bool] = None
    status: Optional[Literal["paid", "pending"]] = None
    due_date: Optional[str] = None
    credit_card_id: Optional[str] = None
    occurred_on: Optional[str] = None


class TransferPjToPfRequest(BaseModel):
    amount: float = Field(gt=0)
    transfer_type: Literal["pro_labore", "distribuicao_lucros"] = "pro_labore"
    occurred_on: Optional[str] = None
    notes: str = ""


class GenerateRecurringRequest(BaseModel):
    scope: Literal["PF", "PJ_ME"] = "PF"
    target_month: str = Field(pattern=r"^\d{4}-\d{2}$")


class SyncMutationItem(BaseModel):
    client_mutation_id: str
    method: Literal["POST", "PUT", "PATCH", "DELETE"] = "POST"
    path: str
    entity_type: str = "transaction"
    payload: dict[str, Any] = Field(default_factory=dict)
    created_at: Optional[str] = None


class SyncBatchRequest(BaseModel):
    mutations: list[SyncMutationItem] = Field(default_factory=list)


class MeMonthlyRecordUpsert(BaseModel):
    gross_revenue: float = Field(ge=0)
    pro_labore: float = Field(ge=0)
    payroll_employees: float = Field(default=0, ge=0)
    payroll_charges: float = Field(default=0, ge=0)
    das_paid: float = Field(default=0, ge=0)
    notes: str = ""


class FatorRSimulateRequest(BaseModel):
    simulated_pro_labore: Optional[float] = Field(default=None, ge=0)
    simulated_revenue: Optional[float] = Field(default=None, ge=0)


class GoalCreate(BaseModel):
    scope: Literal["PF", "PJ_ME"] = "PF"
    is_emergency_fund: bool = False
    name: str = Field(min_length=1, max_length=120)
    category: str = "reserva"
    target_amount: float = Field(gt=0)
    current_amount: float = Field(default=0, ge=0)
    monthly_contribution: float = Field(default=0, ge=0)
    annual_yield_rate: float = Field(default=10.5, ge=0, le=60)
    target_date: Optional[str] = None
    priority: int = Field(default=1, ge=1, le=10)
    image_url: str = Field(default="", max_length=460000)
    accent_color: str = Field(default="#E8FF1F", max_length=24)
    notes: str = Field(default="", max_length=400)


class GoalUpdate(BaseModel):
    scope: Optional[Literal["PF", "PJ_ME"]] = None
    is_emergency_fund: Optional[bool] = None
    name: Optional[str] = None
    category: Optional[str] = None
    target_amount: Optional[float] = Field(default=None, gt=0)
    current_amount: Optional[float] = Field(default=None, ge=0)
    monthly_contribution: Optional[float] = Field(default=None, ge=0)
    annual_yield_rate: Optional[float] = Field(default=None, ge=0, le=60)
    target_date: Optional[str] = None
    priority: Optional[int] = Field(default=None, ge=1, le=10)
    image_url: Optional[str] = Field(default=None, max_length=460000)
    accent_color: Optional[str] = Field(default=None, max_length=24)
    notes: Optional[str] = Field(default=None, max_length=400)


class VaultDocumentCreate(BaseModel):
    scope: Literal["PF", "PJ_ME"] = "PJ_ME"
    folder_key: Literal[
        "fiscal_me",
        "recibos_ia",
        "irpf_prolabore",
        "pessoal_docs",
        "recibos_pf",
        "garantias_pf",
    ] = "fiscal_me"
    name: str = Field(min_length=1, max_length=140)
    meta: str = ""
    amount: Optional[float] = None
    competence: str = ""
    transaction_id: Optional[str] = None


class ResetSampleDataRequest(BaseModel):
    confirm_text: str


class AiCategorizeRequest(BaseModel):
    raw_text: str = Field(min_length=2, max_length=1000)
    amount_hint: Optional[float] = None
    occurred_on: Optional[str] = None
    auto_save: bool = False


class N8nWebhookRequest(BaseModel):
    user_email: Optional[str] = None
    raw_text: Optional[str] = None
    sender: Optional[str] = None
    channel: str = "whatsapp"
    client_mutation_id: Optional[str] = None
    categorized: Optional[dict[str, Any]] = None
