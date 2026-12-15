import React, { useMemo, useRef, useState } from "react";
import { AlertCircle, Check, FileSpreadsheet, Sparkles, Upload, X } from "lucide-react";
import { commitStatementImport, parseStatementFile } from "../../lib/api";
import { formatBRL, formatDateBR } from "../../lib/format";
import type { Account, FinanceScope, StatementImportRow, StatementParseResult } from "../../types/finance";

interface StatementImportModalProps {
  open: boolean;
  activeScope: FinanceScope;
  accounts: Account[];
  onClose: () => void;
  onImported: () => void;
}

export function StatementImportModal({
  open,
  activeScope,
  accounts,
  onClose,
  onImported,
}: StatementImportModalProps) {
  const [importScope, setImportScope] = useState<FinanceScope>(activeScope);
  const [accountId, setAccountId] = useState("");
  const [parsing, setParsing] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [error, setError] = useState("");
  const [parsed, setParsed] = useState<StatementParseResult | null>(null);
  const [rows, setRows] = useState<StatementImportRow[]>([]);
  const [resultMsg, setResultMsg] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  const scopedAccounts = useMemo(
    () => accounts.filter((a) => a.scope === importScope),
    [accounts, importScope],
  );

  if (!open) return null;

  const handleFile = async (file?: File) => {
    if (!file) return;
    setError("");
    setResultMsg("");
    setParsing(true);
    try {
      const res = await parseStatementFile(file, importScope);
      setParsed(res);
      setRows(res.rows || []);
      if (!accountId && scopedAccounts[0]) {
        setAccountId(scopedAccounts[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao interpretar extrato OFX/CSV.");
    } finally {
      setParsing(false);
    }
  };

  const toggleRow = (idx: number) => {
    setRows((prev) => prev.map((r) => (r.row_index === idx ? { ...r, selected: !r.selected } : r)));
  };

  const updateRowCategory = (idx: number, category: string) => {
    setRows((prev) => prev.map((r) => (r.row_index === idx ? { ...r, category } : r)));
  };

  const selectedCount = rows.filter((r) => r.selected).length;

  const handleCommit = async () => {
    const chosen = rows.filter((r) => r.selected);
    if (!chosen.length) {
      setError("Selecione ao menos um lançamento para importar.");
      return;
    }
    setCommitting(true);
    setError("");
    try {
      const res = await commitStatementImport({
        account_id: accountId || scopedAccounts[0]?.id || null,
        scope: importScope,
        rows: chosen,
      });
      setResultMsg(`${res.imported_count} lançamento(s) importado(s) e ${res.skipped_duplicates} duplicata(s) ignorada(s).`);
      onImported();
      setTimeout(() => {
        setParsed(null);
        setRows([]);
        setResultMsg("");
        onClose();
      }, 1100);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Falha ao gravar lançamentos importados.");
    } finally {
      setCommitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/80 p-0 sm:p-4 backdrop-blur-md">
      <div className="aureo-card-solid w-full max-w-3xl max-h-[92dvh] overflow-y-auto p-5 sm:p-6 text-zinc-100 shadow-2xl rounded-b-none sm:rounded-[28px] space-y-4">
        <div className="flex items-center justify-between border-b border-white/10 pb-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#E8FF1F]/15 text-[#E8FF1F]">
              <FileSpreadsheet className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-semibold text-white">Importar Extrato Bancário (OFX / CSV)</h2>
              <p className="text-xs text-zinc-400">
                Deduplicação automática e pré-classificação contábil com IA antes de gravar no banco
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar importador"
            className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 bg-white/5 text-zinc-400 hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Contexto + Conta Destino */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs text-zinc-400">Centro de Custo de Destino</label>
            <select
              value={importScope}
              onChange={(e) => {
                const sc = e.target.value as FinanceScope;
                setImportScope(sc);
                setAccountId("");
              }}
              className="w-full rounded-xl border border-white/12 bg-zinc-900 px-3 py-2.5 text-xs text-white"
            >
              <option value="PF">Pessoal (PF)</option>
              <option value="PJ_ME">Empresa (PJ / ME)</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs text-zinc-400">Conta Bancária para Reconciliação</label>
            <select
              value={accountId || scopedAccounts[0]?.id || ""}
              onChange={(e) => setAccountId(e.target.value)}
              className="w-full rounded-xl border border-white/12 bg-zinc-900 px-3 py-2.5 text-xs text-white"
            >
              {scopedAccounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} ({formatBRL(a.balance)})
                </option>
              ))}
              {scopedAccounts.length === 0 && <option value="">Conta padrão do contexto</option>}
            </select>
          </div>
        </div>

        {/* Área de Upload */}
        <div
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            void handleFile(e.dataTransfer.files?.[0]);
          }}
          className="rounded-2xl border border-dashed border-white/20 bg-white/[0.02] p-6 text-center space-y-2.5"
        >
          <input
            ref={fileRef}
            type="file"
            accept=".ofx,.qfx,.csv,.txt"
            onChange={(e) => {
              void handleFile(e.target.files?.[0]);
              e.target.value = "";
            }}
            className="hidden"
          />
          <Upload className="mx-auto h-6 w-6 text-[#E8FF1F]" />
          <div className="text-sm font-medium text-white">
            {parsing ? "Interpretando extrato e detectando duplicatas..." : "Arraste seu arquivo .OFX ou .CSV ou clique para selecionar"}
          </div>
          <p className="text-xs text-zinc-400">
            Compatível com extratos Nubank, Inter, Itaú, Bradesco, Cora e Banco do Brasil
          </p>
          <button
            type="button"
            disabled={parsing}
            onClick={() => fileRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-white/10 px-4 py-2 text-xs font-semibold text-white hover:bg-white/15 cursor-pointer"
          >
            <span>{parsing ? "Processando..." : "Escolher Arquivo"}</span>
          </button>
        </div>

        {error && (
          <div className="flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {resultMsg && (
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/15 px-3 py-2 text-xs text-emerald-200">
            {resultMsg}
          </div>
        )}

        {/* Prévia de Lançamentos Encontrados */}
        {parsed && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/10 bg-black/40 px-4 py-2.5 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-md bg-white/10 px-2 py-0.5 font-semibold text-white">{parsed.format}</span>
                <span className="text-zinc-300">{parsed.file_name}</span>
                <span className="aureo-mono text-emerald-300">{parsed.ready_count} novos</span>
                {parsed.duplicate_count > 0 && (
                  <span className="aureo-mono text-amber-300">{parsed.duplicate_count} duplicata(s) já no histórico</span>
                )}
              </div>
              <span className="aureo-mono font-semibold text-[#E8FF1F]">{selectedCount} selecionados</span>
            </div>

            <div className="max-h-72 overflow-y-auto divide-y divide-white/[0.06] rounded-2xl border border-white/10 bg-black/30">
              {rows.length === 0 ? (
                <div className="py-8 text-center text-xs text-zinc-500">Nenhuma transação encontrada neste arquivo.</div>
              ) : (
                rows.map((r) => (
                  <div key={r.row_index} className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs">
                    <label className="flex items-center gap-2.5 min-w-0 flex-1 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={r.selected}
                        onChange={() => toggleRow(r.row_index)}
                        className="h-4 w-4 accent-[#E8FF1F]"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate font-medium text-white">{r.description}</span>
                          {r.is_duplicate && (
                            <span className="rounded bg-amber-400/20 px-1.5 py-0.5 text-[10px] text-amber-200">
                              Já importada
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-2 text-[11px] text-zinc-400">
                          <span className="aureo-mono">{formatDateBR(r.occurred_on)}</span>
                          <span>·</span>
                          <span className="inline-flex items-center gap-1 text-zinc-300">
                            <Sparkles className="h-2.5 w-2.5 text-[#E8FF1F]" />
                            <input
                              type="text"
                              value={r.category}
                              onChange={(e) => updateRowCategory(r.row_index, e.target.value)}
                              className="bg-transparent border-b border-white/15 px-1 text-[11px] text-zinc-200 focus:border-[#E8FF1F] focus:outline-none w-32"
                            />
                          </span>
                        </div>
                      </div>
                    </label>
                    <span
                      className={`aureo-mono font-semibold shrink-0 ${
                        r.tx_type === "income" ? "text-[#E8FF1F]" : "text-white"
                      }`}
                    >
                      {r.tx_type === "income" ? "+" : "−"} {formatBRL(r.amount)}
                    </span>
                  </div>
                ))
              )}
            </div>

            <div className="flex justify-end gap-2 border-t border-white/10 pt-3">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl border border-white/12 px-4 py-2 text-xs text-zinc-300 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={committing || selectedCount === 0}
                onClick={() => void handleCommit()}
                className="flex items-center gap-1.5 rounded-xl bg-[#E8FF1F] px-5 py-2 text-xs font-semibold text-black disabled:opacity-40 cursor-pointer"
              >
                <Check className="h-3.5 w-3.5" />
                <span>{committing ? "Importando..." : `Importar ${selectedCount} lançamento(s)`}</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
