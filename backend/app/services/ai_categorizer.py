import json
import re
import urllib.error
import urllib.request
from datetime import date
from typing import Any, Optional

from ..config import ANTHROPIC_API_KEY, ANTHROPIC_MODEL

ACCOUNTING_SYSTEM_PROMPT = """Você é um contador brasileiro sênior especializado em finanças pessoais (PF) e Microempresas (ME / Simples Nacional / Fator R).
Analise o texto de uma despesa ou receita enviado via WhatsApp ou formulário e retorne EXCLUSIVAMENTE um JSON válido (sem markdown, sem blocos ```json) com exatamente estas chaves:
{
  "description": "título curto e limpo do lançamento",
  "amount": 0.00,
  "tx_type": "expense" | "income",
  "category": "Moradia | Alimentação | Alimentação Corporativa | Transporte & Mobilidade | Saúde | Utilidades | Software & Cloud | Contabilidade & Tributos | Equipamentos ME | Marketing & Vendas | Pró-Labore | Faturamento Serviços | Lazer & Restaurantes | Educação | Outros",
  "subcategory": "subcategoria específica",
  "cost_center": "PF" | "PJ_ME",
  "payment_method": "pix" | "cartao_credito" | "cartao_debito" | "boleto" | "ted" | "dinheiro",
  "is_fixed": true | false,
  "is_recurring": true | false,
  "is_deductible_me": true | false,
  "confidence": 0.00,
  "rationale": "justificativa contábil objetiva em português (1 frase)"
}

Regras contábeis:
1. Classifique como "PJ_ME" e "is_deductible_me": true quando houver menção a cliente, reunião comercial, servidor, VPS, nuvem, software SaaS, contador, DAS, NF-e, escritório, equipamento de trabalho, ou siglas "PJ"/"ME".
2. Classifique como "PF" quando for gasto pessoal ou familiar (supermercado residencial, aluguel casa, academia, lazer, farmácia pessoal).
3. Se o valor estiver em formato brasileiro (ex: "1.250,90" ou "142,50"), converta para float (1250.90 / 142.50)."""


def _extract_amount(raw_text: str, amount_hint: Optional[float]) -> float:
    if amount_hint and amount_hint > 0:
        return round(float(amount_hint), 2)
    # Procura padrões como R$ 1.234,56 ou 142,90 ou 142.90
    m = re.search(r"(?:r\$\s*)?(\d{1,3}(?:\.\d{3})*,\d{1,2}|\d+,\d{1,2}|\d+\.\d{1,2}|\d{2,6})", raw_text, flags=re.I)
    if not m:
        return 100.0
    token = m.group(1)
    if "," in token:
        token = token.replace(".", "").replace(",", ".")
    try:
        val = float(token)
        return round(val if val > 0 else 100.0, 2)
    except ValueError:
        return 100.0


def _local_fallback_categorize(raw_text: str, amount_hint: Optional[float] = None) -> dict[str, Any]:
    low = raw_text.lower()
    amount = _extract_amount(raw_text, amount_hint)

    tx_type = "income" if any(k in low for k in ["recebi", "recebimento", "nf-e", "nfe", "fatura paga", "entrada", "venda", "cliente pagou", "pró-labore", "pro-labore"]) else "expense"

    payment_method = "pix"
    if any(k in low for k in ["crédito", "credito", "cartão", "cartao", "nubank", "inter"]):
        payment_method = "cartao_credito"
    elif "débito" in low or "debito" in low:
        payment_method = "cartao_debito"
    elif re.search(r"\b(?:boleto|das)\b", low):
        payment_method = "boleto"
    elif re.search(r"\b(?:ted|doc)\b", low):
        payment_method = "ted"

    pj_word_tokens = (
        r"\b(?:pj|me|das|aws|vps|saas|nf-?e|cloud|servidor|software|empresa|cliente|"
        r"reuni[aã]o|contabil|contador|escrit[oó]rio|anthropic|openai|hosting|dom[ií]nio|comercial|trabalho)\b"
    )
    has_explicit_pf = bool(re.search(r"\b(?:pf|pessoal)\b", low))
    is_pj = bool(re.search(pj_word_tokens, low)) and not (
        has_explicit_pf and not re.search(r"\b(?:pj|me|pj_me)\b", low)
    )
    cost_center = "PJ_ME" if is_pj else "PF"

    category = "Outros"
    subcategory = "Geral"
    is_fixed = False
    is_deductible = False
    rationale = "Classificado pelo motor local de regras contábeis (modo offline / sem chave Anthropic)."

    if tx_type == "income":
        if "pró-labore" in low or "pro-labore" in low:
            category, subcategory, cost_center, is_fixed = "Pró-Labore", "Retirada Sócia", "PF", True
            rationale = "Receita de pró-labore identificada; compõe base do Fator R."
        else:
            category, subcategory, cost_center = "Faturamento Serviços", "Receita Bruta ME", "PJ_ME"
            rationale = "Entrada de receita operacional vinculada ao faturamento da ME."
    elif re.search(r"\b(?:aws|vps|cloud|servidor|saas|anthropic|cursor|figma|github|hostinger)\b", low):
        category, subcategory, is_fixed, is_deductible = "Software & Cloud", "Infraestrutura Digital", True, True
        rationale = "Despesa tecnológica operacional da ME classificada como dedutível no centro PJ_ME."
    elif re.search(r"\b(?:contador|contabil|das|imposto|tributo|inss)\b", low):
        category, subcategory, is_fixed, is_deductible = "Contabilidade & Tributos", "Obrigações ME", True, True
        rationale = "Obrigação contábil/fiscal recorrente da ME."
    elif any(k in low for k in ["aluguel", "condomínio", "condominio", "iptu"]):
        category, subcategory, is_fixed = "Moradia", "Habitação Fixa", True
        rationale = "Despesa fixa mensal de moradia considerada no comprometimento de renda."
    elif any(k in low for k in ["almoço", "almoco", "jantar", "café", "cafe", "restaurante", "ifood", "mercado", "supermercado"]):
        if is_pj:
            category, subcategory, is_deductible = "Alimentação Corporativa", "Reunião Comercial", True
            rationale = "Alimentação em contexto comercial/cliente alocada na PJ_ME."
        else:
            category, subcategory = "Alimentação", "Supermercado / Refeição"
            rationale = "Gasto pessoal de alimentação classificado em PF."
    elif any(k in low for k in ["uber", "99", "combustível", "combustivel", "gasolina", "aeroporto", "estacionamento"]):
        category, subcategory = "Transporte & Mobilidade", "Deslocamento"
        is_deductible = is_pj
        rationale = "Despesa de mobilidade urbana" + (" em deslocamento profissional PJ_ME." if is_pj else " pessoal.")
    elif any(k in low for k in ["internet", "fibra", "celular", "energia", "luz", "água", "agua"]):
        category, subcategory, is_fixed = "Utilidades", "Serviço Essencial", True
        is_deductible = is_pj
        rationale = "Conta recorrente de utilidade essencial."
    elif any(k in low for k in ["farmácia", "farmacia", "médico", "medico", "saúde", "saude", "plano", "unimed"]):
        category, subcategory = "Saúde", "Assistência Médica"
        is_fixed = "plano" in low or "unimed" in low
        rationale = "Gasto com saúde e bem-estar PF."

    # Limpa título removendo valores numéricos soltos no fim
    clean_desc = re.sub(r"\b(?:r\$\s*)?\d{1,3}(?:\.\d{3})*[.,]\d{1,2}\b", "", raw_text, flags=re.I)
    clean_desc = re.sub(r"\s+", " ", clean_desc).strip(" -·,")
    if len(clean_desc) < 3:
        clean_desc = raw_text.strip()[:80]
    clean_desc = clean_desc[0].upper() + clean_desc[1:79] if clean_desc else "Lançamento via IA"

    return {
        "description": clean_desc,
        "amount": amount,
        "tx_type": tx_type,
        "category": category,
        "subcategory": subcategory,
        "cost_center": cost_center,
        "payment_method": payment_method,
        "is_fixed": is_fixed,
        "is_recurring": is_fixed,
        "is_deductible_me": is_deductible,
        "confidence": 0.91,
        "rationale": rationale,
        "engine": "local_rules_fallback",
    }


def categorize_expense(
    raw_text: str,
    amount_hint: Optional[float] = None,
    occurred_on: Optional[str] = None,
) -> dict[str, Any]:
    occ = occurred_on or date.today().isoformat()
    if not ANTHROPIC_API_KEY:
        res = _local_fallback_categorize(raw_text, amount_hint)
        res["occurred_on"] = occ
        return res

    payload = {
        "model": ANTHROPIC_MODEL,
        "max_tokens": 500,
        "temperature": 0.1,
        "system": ACCOUNTING_SYSTEM_PROMPT,
        "messages": [
            {
                "role": "user",
                "content": f"Data: {occ}\nDica de valor: {amount_hint or 'extrair do texto'}\nTexto recebido: {raw_text}",
            }
        ],
    }

    req = urllib.request.Request(
        "https://api.anthropic.com/v1/messages",
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "x-api-key": ANTHROPIC_API_KEY,
            "anthropic-version": "2023-06-01",
            "content-type": "application/json",
        },
        method="POST",
    )

    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            body = json.loads(resp.read().decode("utf-8"))
        text_blocks = [b.get("text", "") for b in body.get("content", []) if b.get("type") == "text"]
        raw_json = "\n".join(text_blocks).strip()
        # Remove eventuais cercas markdown
        raw_json = re.sub(r"^```(?:json)?\s*|\s*```$", "", raw_json, flags=re.S).strip()
        parsed = json.loads(raw_json)
        return {
            "description": str(parsed.get("description") or raw_text[:60]),
            "amount": round(float(parsed.get("amount") or _extract_amount(raw_text, amount_hint)), 2),
            "tx_type": "income" if parsed.get("tx_type") == "income" else "expense",
            "category": str(parsed.get("category") or "Outros"),
            "subcategory": str(parsed.get("subcategory") or ""),
            "cost_center": "PJ_ME" if parsed.get("cost_center") == "PJ_ME" else "PF",
            "payment_method": str(parsed.get("payment_method") or "pix"),
            "is_fixed": bool(parsed.get("is_fixed", False)),
            "is_recurring": bool(parsed.get("is_recurring", False)),
            "is_deductible_me": bool(parsed.get("is_deductible_me", False)),
            "confidence": float(parsed.get("confidence") or 0.94),
            "rationale": str(parsed.get("rationale") or "Categorizado via Anthropic Claude."),
            "engine": "anthropic_claude",
            "occurred_on": occ,
        }
    except (urllib.error.URLError, urllib.error.HTTPError, json.JSONDecodeError, ValueError, TimeoutError):
        res = _local_fallback_categorize(raw_text, amount_hint)
        res["occurred_on"] = occ
        return res
