export function formatBRL(value: number, decimals = 2): string {
  const num = Number.isFinite(value) ? value : 0;
  return num.toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export function formatBRLCompact(value: number): string {
  const abs = Math.abs(value);
  const sign = value < 0 ? "−" : "";
  if (abs >= 1_000_000) {
    return `${sign}R$ ${(abs / 1_000_000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} mi`;
  }
  if (abs >= 1_000) {
    return `${sign}R$ ${(abs / 1_000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} mil`;
  }
  return formatBRL(value, 0);
}

export function formatDateBR(isoDate?: string | null): string {
  if (!isoDate) return "";
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(isoDate));
  if (!m) return String(isoDate);
  return `${m[3]}/${m[2]}/${m[1]}`;
}

export function formatPct(value: number, decimals = 1): string {
  const num = Number.isFinite(value) ? value : 0;
  return `${num.toLocaleString("pt-BR", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}%`;
}

export function formatMonthLabel(ym?: string | null, full = false): string {
  if (!ym || !/^\d{4}-\d{2}$/.test(ym)) return ym || "";
  const [yrStr, moStr] = ym.split("-");
  const yr = Number(yrStr);
  const mo = Number(moStr) - 1;
  const shortMonths = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];
  const fullMonths = [
    "Janeiro",
    "Fevereiro",
    "Março",
    "Abril",
    "Maio",
    "Junho",
    "Julho",
    "Agosto",
    "Setembro",
    "Outubro",
    "Novembro",
    "Dezembro",
  ];
  const label = (full ? fullMonths[mo] : shortMonths[mo]) || moStr;
  return `${label}${full ? " de " : "/"}${yr}`;
}

export function formatAccountType(accType: string): string {
  const map: Record<string, string> = {
    checking: "Conta Corrente",
    savings: "Reserva / Poupança",
    stocks: "Ações & FIIs",
    crypto: "Criptoativos",
    pj_me: "Conta PJ / ME",
  };
  return map[accType] || accType;
}

export function formatPaymentMethod(method?: string | null): string {
  const map: Record<string, string> = {
    pix: "Pix",
    cartao_credito: "Cartão de Crédito",
    cartao_debito: "Cartão de Débito",
    boleto: "Boleto",
    transferencia: "Transferência / TED",
    dinheiro: "Dinheiro",
    debito_automatico: "Débito Automático",
  };
  if (!method) return "Pix";
  return map[method] || method.replace(/_/g, " ").replace(/\b\w/g, (l) => l.toUpperCase());
}

export function formatSourceLabel(source?: string | null): string {
  const map: Record<string, string> = {
    manual: "Manual",
    whatsapp: "WhatsApp IA",
    n8n: "Automação n8n",
    ai_form: "Categorização IA",
    import: "Importação",
    ofx_import: "Extrato OFX/CSV",
  };
  if (!source) return "Manual";
  return map[source] || source;
}

export function formatDocType(docType?: string | null): string {
  const map: Record<string, string> = {
    nfse: "Nota Fiscal (NFS-e / NF-e)",
    das: "Guia DAS / Imposto",
    comprovante: "Comprovante",
    contrato: "Contrato",
    recibo: "Recibo",
    garantia: "Garantia / Apólice",
    irpf: "IRPF / Informe",
    extrato: "Extrato Bancário",
    outro: "Outro Documento",
  };
  if (!docType) return "Comprovante";
  return map[docType] || docType;
}

export function formatFileSize(bytes?: number | null): string {
  const b = Number(bytes || 0);
  if (b <= 0) return "";
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${Math.round(b / 1024)} KB`;
  return `${(b / (1024 * 1024)).toFixed(1).replace(".", ",")} MB`;
}

export function maskMoney(formatted: string, hideValues: boolean): string {
  return hideValues ? "R$ •••••" : formatted;
}

export function formatDecimalBR(value: number, decimals = 1): string {
  const num = Number.isFinite(value) ? value : 0;
  return num.toLocaleString("pt-BR", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export function pluralize(count: number, singular: string, plural: string): string {
  return `${count} ${Math.abs(count) === 1 ? singular : plural}`;
}

export function parseBRLInput(raw: string): number {
  const cleaned = String(raw || "")
    .trim()
    .replace(/R\$/gi, "")
    .replace(/\s+/g, "")
    .replace(/[^0-9.,-]/g, "");
  if (!cleaned) return 0;
  const lastComma = cleaned.lastIndexOf(",");
  const lastDot = cleaned.lastIndexOf(".");
  let normalized = cleaned;
  if (lastComma > -1 && lastDot > -1) {
    normalized =
      lastComma > lastDot
        ? cleaned.replace(/\./g, "").replace(",", ".")
        : cleaned.replace(/,/g, "");
  } else if (lastComma > -1) {
    const parts = cleaned.split(",");
    if (parts.length === 2 && parts[1].length <= 2) {
      normalized = parts[0].replace(/,/g, "") + "." + parts[1];
    } else if (parts[parts.length - 1].length === 3) {
      normalized = cleaned.replace(/,/g, "");
    } else {
      normalized = cleaned.replace(",", ".");
    }
  } else if (lastDot > -1) {
    const parts = cleaned.split(".");
    if (parts.length > 2) {
      normalized = cleaned.replace(/\./g, "");
    }
  }
  const num = Number(normalized);
  return Number.isFinite(num) && num > 0 ? Math.round(num * 100) / 100 : 0;
}
