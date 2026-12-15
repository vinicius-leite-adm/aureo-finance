import csv
import hashlib
import io
import re
from datetime import date, datetime
from typing import Any, Optional

from .ai_categorizer import _local_fallback_categorize, categorize_expense
from ..config import ANTHROPIC_API_KEY


def _parse_br_or_iso_date(raw: str) -> str:
    s = raw.strip()
    if not s:
        return date.today().isoformat()
    # Padrão OFX: YYYYMMDD ou YYYYMMDDHHMMSS
    m_ofx = re.match(r"^(\d{4})(\d{2})(\d{2})", s)
    if m_ofx:
        try:
            return date(int(m_ofx.group(1)), int(m_ofx.group(2)), int(m_ofx.group(3))).isoformat()
        except ValueError:
            pass
    # DD/MM/YYYY ou DD-MM-YYYY
    m_br = re.match(r"^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})", s)
    if m_br:
        d, m, y = int(m_br.group(1)), int(m_br.group(2)), int(m_br.group(3))
        if y < 100:
            y += 2000
        try:
            return date(y, m, d).isoformat()
        except ValueError:
            pass
    # ISO YYYY-MM-DD
    m_iso = re.match(r"^(\d{4})-(\d{2})-(\d{2})", s)
    if m_iso:
        try:
            return date(int(m_iso.group(1)), int(m_iso.group(2)), int(m_iso.group(3))).isoformat()
        except ValueError:
            pass
    return date.today().isoformat()


def _parse_amount(raw: str) -> Optional[float]:
    s = raw.strip().replace("R$", "").replace(" ", "")
    if not s:
        return None
    neg = False
    if s.startswith("(") and s.endswith(")"):
        neg = True
        s = s[1:-1]
    if s.startswith("-"):
        neg = True
        s = s[1:]
    elif s.startswith("+"):
        s = s[1:]

    if "," in s and "." in s:
        if s.rfind(",") > s.rfind("."):
            s = s.replace(".", "").replace(",", ".")
        else:
            s = s.replace(",", "")
    elif "," in s:
        s = s.replace(",", ".")

    try:
        val = float(s)
        return -val if neg else val
    except ValueError:
        return None


def _build_external_ref(occurred_on: str, amount: float, description: str, explicit_id: str = "") -> str:
    if explicit_id.strip():
        return f"ext-{explicit_id.strip()[:64]}"
    digest = hashlib.sha256(f"{occurred_on}|{amount:.2f}|{description.strip().lower()}".encode("utf-8")).hexdigest()[:16]
    return f"csv-{digest}"


def _parse_ofx(text: str) -> list[dict[str, Any]]:
    blocks = re.findall(r"<STMTTRN>(.*?)</STMTTRN>", text, flags=re.I | re.S)
    if not blocks:
        # OFX SGML sem fechamento </STMTTRN>
        parts = re.split(r"<STMTTRN>", text, flags=re.I)
        blocks = parts[1:] if len(parts) > 1 else []

    rows = []
    for blk in blocks:
        def tag(name: str) -> str:
            m = re.search(rf"<{name}>\s*([^<\r\n]+)", blk, flags=re.I)
            return m.group(1).strip() if m else ""

        dt_raw = tag("DTPOSTED") or tag("DTUSER")
        amt_raw = tag("TRNAMT")
        fitid = tag("FITID")
        memo = tag("MEMO") or tag("NAME") or "Movimento bancário OFX"
        trntype = tag("TRNTYPE").upper()

        amt_signed = _parse_amount(amt_raw)
        if amt_signed is None or amt_signed == 0:
            continue
        is_income = amt_signed > 0 or trntype == "CREDIT"
        occ = _parse_br_or_iso_date(dt_raw)
        rows.append({
            "occurred_on": occ,
            "description": re.sub(r"\s+", " ", memo).strip()[:160],
            "amount": round(abs(amt_signed), 2),
            "tx_type": "income" if is_income else "expense",
            "external_ref": _build_external_ref(occ, abs(amt_signed), memo, fitid),
        })
    return rows


def _parse_csv(text: str) -> list[dict[str, Any]]:
    clean = text.lstrip("\ufeff").strip()
    if not clean:
        return []
    sample_lines = "\n".join(clean.splitlines()[:5])
    delimiter = ";" if sample_lines.count(";") >= sample_lines.count(",") else ","
    reader = csv.DictReader(io.StringIO(clean), delimiter=delimiter)
    if not reader.fieldnames:
        return []

    norm_map = {col.strip().lower(): col for col in reader.fieldnames if col}

    def pick(row: dict[str, Any], candidates: list[str]) -> str:
        for cand in candidates:
            for k, orig in norm_map.items():
                if cand in k:
                    val = str(row.get(orig) or "").strip()
                    if val:
                        return val
        return ""

    rows = []
    for raw_row in reader:
        dt_val = pick(raw_row, ["data", "date", "dt", "vencimento"])
        desc_val = pick(raw_row, ["descri", "historic", "memo", "title", "lancamento", "estabelecimento"])
        amt_val = pick(raw_row, ["valor", "amount", "value", "vlr", "quantia"])
        type_val = pick(raw_row, ["tipo", "type", "natureza", "dc"]).lower()
        fit_val = pick(raw_row, ["identificador", "fitid", "id", "nsu"])

        amt_signed = _parse_amount(amt_val)
        if amt_signed is None or amt_signed == 0:
            continue

        is_income = amt_signed > 0
        type_tokens = set(re.findall(r"[a-zÀ-ÿ]+", type_val))
        if type_tokens & {"debito", "débito", "saida", "saída", "despesa", "d", "deb"} or any(k in type_val for k in ("debito", "débito", "saida", "saída", "despesa")):
            is_income = False
        elif (type_tokens & {"credito", "crédito", "entrada", "receita", "c", "cred"} or any(k in type_val for k in ("credito", "crédito", "entrada", "receita"))) and "cartao" not in type_val:
            is_income = True

        occ = _parse_br_or_iso_date(dt_val)
        clean_desc = re.sub(r"\s+", " ", desc_val or "Lançamento CSV").strip()[:160]
        rows.append({
            "occurred_on": occ,
            "description": clean_desc,
            "amount": round(abs(amt_signed), 2),
            "tx_type": "income" if is_income else "expense",
            "external_ref": _build_external_ref(occ, abs(amt_signed), clean_desc, fit_val),
        })
    return rows


def parse_bank_statement(
    filename: str,
    raw_bytes: bytes,
    default_scope: str,
    existing_txs: list[dict[str, Any]],
) -> dict[str, Any]:
    text = raw_bytes.decode("utf-8", errors="ignore")
    low_name = (filename or "").lower()
    is_ofx = low_name.endswith(".ofx") or low_name.endswith(".qfx") or "<OFX>" in text.upper() or "<STMTTRN>" in text.upper()
    parsed_rows = _parse_ofx(text) if is_ofx else _parse_csv(text)
    file_format = "OFX" if is_ofx else "CSV"

    existing_refs = {str(t.get("external_ref") or "") for t in existing_txs if t.get("external_ref")}
    existing_sigs = {
        (str(t.get("occurred_on") or "")[:10], round(float(t.get("amount") or 0), 2), str(t.get("description") or "").strip().lower())
        for t in existing_txs
        if not t.get("deleted_at")
    }

    use_llm = bool(ANTHROPIC_API_KEY) and len(parsed_rows) <= 8
    enriched = []
    duplicate_count = 0
    for idx, row in enumerate(parsed_rows):
        hint_text = f"{row['description']} {row['amount']:.2f} {'PJ' if default_scope == 'PJ_ME' else 'PF'}"
        if use_llm:
            cat_res = categorize_expense(hint_text, amount_hint=row["amount"], occurred_on=row["occurred_on"])
        else:
            cat_res = _local_fallback_categorize(hint_text, amount_hint=row["amount"])
            cat_res["occurred_on"] = row["occurred_on"]

        sig = (row["occurred_on"], row["amount"], row["description"].strip().lower())
        is_dup = (row["external_ref"] in existing_refs) or (sig in existing_sigs)
        if is_dup:
            duplicate_count += 1

        enriched.append({
            "row_index": idx,
            "external_ref": row["external_ref"],
            "occurred_on": row["occurred_on"],
            "description": row["description"],
            "amount": row["amount"],
            "tx_type": row["tx_type"],
            "cost_center": default_scope,
            "category": "Faturamento Serviços" if row["tx_type"] == "income" and default_scope == "PJ_ME" else cat_res["category"],
            "payment_method": cat_res.get("payment_method", "pix"),
            "is_fixed": bool(cat_res.get("is_fixed", False)),
            "is_deductible_me": bool(default_scope == "PJ_ME" and row["tx_type"] == "expense" and cat_res.get("is_deductible_me", False)),
            "ai_rationale": cat_res.get("rationale", "Importado de extrato bancário."),
            "is_duplicate": is_dup,
            "selected": not is_dup,
        })

    return {
        "file_name": filename,
        "format": file_format,
        "total_parsed": len(enriched),
        "duplicate_count": duplicate_count,
        "ready_count": len(enriched) - duplicate_count,
        "rows": enriched,
    }
