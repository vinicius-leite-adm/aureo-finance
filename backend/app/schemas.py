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
    occurred_on: Optional[str] = None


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
    name: str = Field(min_length=1, max_length=120)
    category: str = "reserva"
    target_amount: float = Field(gt=0)
    current_amount: float = Field(default=0, ge=0)
    monthly_contribution: float = Field(default=0, ge=0)
    annual_yield_rate: float = Field(default=10.5, ge=0, le=60)
    target_date: Optional[str] = None
    priority: int = Field(default=1, ge=1, le=10)


class GoalUpdate(BaseModel):
    name: Optional[str] = None
    category: Optional[str] = None
    target_amount: Optional[float] = Field(default=None, gt=0)
    current_amount: Optional[float] = Field(default=None, ge=0)
    monthly_contribution: Optional[float] = Field(default=None, ge=0)
    annual_yield_rate: Optional[float] = Field(default=None, ge=0, le=60)
    target_date: Optional[str] = None
    priority: Optional[int] = Field(default=None, ge=1, le=10)


class VaultDocumentCreate(BaseModel):
    folder_key: Literal["fiscal_me", "recibos_ia", "irpf_prolabore"] = "fiscal_me"
    name: str = Field(min_length=1, max_length=140)
    meta: str = ""
    amount: Optional[float] = None
    competence: str = ""
    transaction_id: Optional[str] = None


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
