import React, { useMemo, useState } from "react";
import { FileText, X } from "lucide-react";
import GlassFolder, { type FolderFile } from "../ui/glass-folder";
import { createVaultDoc } from "../../lib/api";
import { formatBRL } from "../../lib/format";
import type { VaultDocument } from "../../types/finance";

interface VaultViewProps {
  documents: VaultDocument[];
  onRefresh: () => void;
}

export function VaultView({ documents, onRefresh }: VaultViewProps) {
  const [selectedDoc, setSelectedDoc] = useState<{ folder: string; file: FolderFile; doc?: VaultDocument } | null>(null);
  const [addingFolder, setAddingFolder] = useState<VaultDocument["folder_key"] | null>(null);
  const [docName, setDocName] = useState("");
  const [docMeta, setDocMeta] = useState("");
  const [docAmount, setDocAmount] = useState("");

  const grouped = useMemo(() => {
    const map: Record<VaultDocument["folder_key"], VaultDocument[]> = {
      fiscal_me: [],
      recibos_ia: [],
      irpf_prolabore: [],
    };
    for (const d of documents) {
      if (map[d.folder_key]) map[d.folder_key].push(d);
    }
    return map;
  }, [documents]);

  const toFolderFiles = (list: VaultDocument[], art?: "dusk" | "ember" | "verdant"): FolderFile[] =>
    list.map((d, idx) => ({
      name: d.name,
      meta: d.meta || (d.amount ? formatBRL(d.amount) : d.competence || "Documento"),
      art: idx === 0 && art ? art : undefined,
    }));

  const handleSaveDoc = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!addingFolder || !docName.trim()) return;
    const amt = docAmount ? Number(docAmount) : undefined;
    await createVaultDoc({
      folder_key: addingFolder,
      name: docName.trim(),
      meta: docMeta.trim() || (amt ? formatBRL(amt) : "Anexo digital"),
      amount: amt,
      competence: new Date().toISOString().slice(0, 7),
    });
    setDocName("");
    setDocMeta("");
    setDocAmount("");
    setAddingFolder(null);
    onRefresh();
  };

  return (
    <div
      className="relative overflow-hidden rounded-[28px] border border-white/10 px-6 py-12"
      style={{
        backgroundColor: "#0d0d0f",
        backgroundImage: "radial-gradient(rgba(244,244,245,0.13) 1.1px, transparent 1.4px)",
        backgroundSize: "22px 22px",
      }}
    >
      <div className="mx-auto max-w-[1180px]">
        <div className="mb-10 flex flex-wrap items-end justify-between gap-4">
          <div>
            <span className="text-[11px] font-semibold uppercase tracking-[0.18em] text-zinc-400 aureo-mono">
              Cofre Fiscal & Comprovantes
            </span>
            <h2 className="mt-1 text-2xl font-semibold tracking-tight text-white">
              Pastas de Vidro Fosco · PF & ME
            </h2>
          </div>
          <p className="text-xs text-zinc-400">
            Passe o mouse para inclinar · Clique na pasta para abrir o leque · Clique em + para arquivar documento
          </p>
        </div>

        <div className="grid grid-cols-1 items-end justify-items-center gap-12 md:grid-cols-2 xl:grid-cols-3">
          <GlassFolder
            label="Notas Fiscais & DAS"
            tone="dark"
            art="aurora"
            seed={3}
            action="add"
            appearDelay={0}
            files={toFolderFiles(grouped.fiscal_me, "dusk")}
            onAdd={() => {
              setAddingFolder("fiscal_me");
              return { name: "Novo Documento ME", meta: "Arquivado agora" };
            }}
            onFileSelect={(file, idx) =>
              setSelectedDoc({ folder: "Notas Fiscais & DAS (ME)", file, doc: grouped.fiscal_me[idx] })
            }
          />

          <GlassFolder
            label="Recibos IA · WhatsApp"
            tone="dark"
            art="ember"
            seed={11}
            action="more"
            labelPlacement="top-left"
            appearDelay={140}
            files={toFolderFiles(grouped.recibos_ia, "ember")}
            menu={[
              { label: "Novo comprovante", onSelect: () => setAddingFolder("recibos_ia") },
              { label: "Sincronizar n8n", onSelect: () => onRefresh() },
            ]}
            onFileSelect={(file, idx) =>
              setSelectedDoc({ folder: "Recibos IA · WhatsApp", file, doc: grouped.recibos_ia[idx] })
            }
          />

          <GlassFolder
            label="IRPF & Pró-Labore"
            tone="dark"
            art="verdant"
            seed={21}
            action="add"
            labelPlacement="top-right"
            appearDelay={280}
            files={toFolderFiles(grouped.irpf_prolabore, "verdant")}
            onAdd={() => {
              setAddingFolder("irpf_prolabore");
              return { name: "Recibo Pró-Labore", meta: "Competência atual" };
            }}
            onFileSelect={(file, idx) =>
              setSelectedDoc({ folder: "IRPF & Pró-Labore", file, doc: grouped.irpf_prolabore[idx] })
            }
          />
        </div>

        {/* Detalhe do Documento Aberto */}
        {selectedDoc && (
          <div className="mt-10 flex items-center justify-between gap-4 rounded-2xl border border-white/15 bg-black/75 p-4 backdrop-blur-xl">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#E8FF1F]/15 text-[#E8FF1F]">
                <FileText className="h-5 w-5" />
              </div>
              <div>
                <div className="text-xs text-zinc-400">{selectedDoc.folder}</div>
                <div className="text-sm font-semibold text-white">{selectedDoc.file.name}</div>
                <div className="text-xs text-zinc-300 aureo-mono">
                  {selectedDoc.file.meta} {selectedDoc.doc?.competence ? `· Comp. ${selectedDoc.doc.competence}` : ""}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSelectedDoc(null)}
              className="rounded-lg p-2 text-zinc-400 hover:bg-white/10 hover:text-white cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}
      </div>

      {/* Modal Adicionar Documento no Cofre */}
      {addingFolder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <form onSubmit={handleSaveDoc} className="aureo-card-solid w-full max-w-md space-y-4 p-6">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-white">Arquivar Documento Fiscal</h3>
              <button
                type="button"
                onClick={() => setAddingFolder(null)}
                className="text-zinc-400 hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div>
              <label className="mb-1 block text-xs text-zinc-400">Nome do documento</label>
              <input
                type="text"
                required
                value={docName}
                onChange={(e) => setDocName(e.target.value)}
                placeholder="Ex: DAS Simples · 2026-12"
                className="w-full rounded-xl border border-white/12 bg-black/50 px-3 py-2 text-sm text-white"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs text-zinc-400">Etiqueta / Meta</label>
                <input
                  type="text"
                  value={docMeta}
                  onChange={(e) => setDocMeta(e.target.value)}
                  placeholder="PDF · Pago"
                  className="w-full rounded-xl border border-white/12 bg-black/50 px-3 py-2 text-sm text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-zinc-400">Valor (R$, opcional)</label>
                <input
                  type="number"
                  step="0.01"
                  value={docAmount}
                  onChange={(e) => setDocAmount(e.target.value)}
                  className="aureo-mono w-full rounded-xl border border-white/12 bg-black/50 px-3 py-2 text-sm text-white"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setAddingFolder(null)}
                className="rounded-xl border border-white/12 px-4 py-2 text-xs text-zinc-300 cursor-pointer"
              >
                Cancelar
              </button>
              <button type="submit" className="rounded-xl bg-[#E8FF1F] px-4 py-2 text-xs font-semibold text-black cursor-pointer">
                Salvar no Cofre
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
