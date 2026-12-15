import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Download,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  FolderPlus,
  LayoutGrid,
  List,
  Palette,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import GlassFolder, { type ArtPreset, type FolderFile } from "../ui/glass-folder";
import {
  createVaultFolder,
  deleteVaultDoc,
  deleteVaultFolder,
  fetchVaultDocBlob,
  updateVaultFolder,
  uploadVaultDoc,
} from "../../lib/api";
import { formatBRL, formatDateBR, formatDocType, formatFileSize, pluralize } from "../../lib/format";
import type { FinanceScope, FolderArtPreset, Transaction, VaultDocument, VaultFolder } from "../../types/finance";

interface VaultViewProps {
  scope: FinanceScope;
  folders: VaultFolder[];
  documents: VaultDocument[];
  transactions?: Transaction[];
  onRefresh: () => void;
}

const ART_PRESETS: { id: FolderArtPreset; label: string; sample: string }[] = [
  { id: "aurora", label: "Aurora", sample: "linear-gradient(135deg,#08b8cf,#4f2bd9)" },
  { id: "ember", label: "Âmbar", sample: "linear-gradient(135deg,#f59e0b,#db2777)" },
  { id: "dusk", label: "Crepúsculo", sample: "linear-gradient(135deg,#7c3aed,#1e1b4b)" },
  { id: "glacier", label: "Glaciar", sample: "linear-gradient(135deg,#38bdf8,#1d4ed8)" },
  { id: "verdant", label: "Esmeralda", sample: "linear-gradient(135deg,#10b981,#065f46)" },
];

const CUSTOM_PALETTES: { label: string; colors: string }[] = [
  { label: "Padrao do Tema", colors: "" },
  { label: "Ouro & Obsidiana", colors: "#E8FF1F,#A3E635,#18181B" },
  { label: "Rubi Executivo", colors: "#FB7185,#BE123C,#1E1B4B" },
  { label: "Safira Fiscal", colors: "#38BDF8,#6366F1,#0F172A" },
  { label: "Verde Patrimônio", colors: "#34D399,#059669,#064E3B" },
  { label: "Pêssego Solar", colors: "#FBBF24,#EA580C,#431407" },
];

export function VaultView({ scope, folders, documents, transactions = [], onRefresh }: VaultViewProps) {
  const isPj = scope === "PJ_ME";
  const [viewMode, setViewMode] = useState<"folders" | "list">("folders");
  const [search, setSearch] = useState("");
  const [activeFolderFilter, setActiveFolderFilter] = useState<string>("ALL");

  // Documento selecionado + preview autenticado
  const [selectedDoc, setSelectedDoc] = useState<{ folderName: string; doc: VaultDocument } | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string>("");
  const [previewMime, setPreviewMime] = useState<string>("");
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState("");

  // Modal Criar / Personalizar Pasta
  const [folderModalOpen, setFolderModalOpen] = useState(false);
  const [editingFolder, setEditingFolder] = useState<VaultFolder | null>(null);
  const [fName, setFName] = useState("");
  const [fDesc, setFDesc] = useState("");
  const [fBadge, setFBadge] = useState("");
  const [fPreset, setFPreset] = useState<FolderArtPreset>("aurora");
  const [fCustomColors, setFCustomColors] = useState("");
  const [fArtStyle, setFArtStyle] = useState<"marble" | "streak">("marble");
  const [fSeed, setFSeed] = useState(14);
  const [fPlacement, setFPlacement] = useState<"bottom-left" | "top-left" | "top-right">("bottom-left");
  const [folderSaving, setFolderSaving] = useState(false);

  // Modal Upload Real de Documento
  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const [upFolderId, setUpFolderId] = useState("");
  const [upFile, setUpFile] = useState<File | null>(null);
  const [upName, setUpName] = useState("");
  const [upDocType, setUpDocType] = useState("comprovante");
  const [upCompetence, setUpCompetence] = useState(() => new Date().toISOString().slice(0, 7));
  const [upAmount, setUpAmount] = useState("");
  const [upDueDate, setUpDueDate] = useState("");
  const [upTxId, setUpTxId] = useState("");
  const [upNotes, setUpNotes] = useState("");
  const [upSaving, setUpSaving] = useState(false);
  const [upErr, setUpErr] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Carrega preview binário autenticado quando usuário abre um documento que possui arquivo
  useEffect(() => {
    let active = true;
    let objectUrl = "";
    setPreviewUrl("");
    setPreviewMime("");
    setPreviewError("");

    const doc = selectedDoc?.doc;
    if (doc && doc.has_file) {
      setPreviewLoading(true);
      fetchVaultDocBlob(doc.id, false)
        .then((res) => {
          if (!active) {
            URL.revokeObjectURL(res.url);
            return;
          }
          objectUrl = res.url;
          setPreviewUrl(res.url);
          setPreviewMime(res.mimeType);
        })
        .catch((err) => {
          if (active) setPreviewError(err instanceof Error ? err.message : "Erro ao carregar anexo.");
        })
        .finally(() => {
          if (active) setPreviewLoading(false);
        });
    }

    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [selectedDoc?.doc?.id, selectedDoc?.doc?.has_file]);

  const filteredDocs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return documents.filter((d) => {
      if (activeFolderFilter !== "ALL") {
        const matchesId = d.folder_id === activeFolderFilter;
        const folderObj = folders.find((f) => f.id === activeFolderFilter);
        const matchesSlug = folderObj ? d.folder_key === folderObj.slug : false;
        if (!matchesId && !matchesSlug) return false;
      }
      if (!q) return true;
      return (
        d.name.toLowerCase().includes(q) ||
        (d.meta || "").toLowerCase().includes(q) ||
        (d.file_name || "").toLowerCase().includes(q) ||
        (d.notes || "").toLowerCase().includes(q) ||
        (d.competence || "").toLowerCase().includes(q)
      );
    });
  }, [documents, folders, search, activeFolderFilter]);

  const docsForFolder = (folder: VaultFolder): VaultDocument[] =>
    filteredDocs.filter(
      (d) => d.folder_id === folder.id || (!d.folder_id && d.folder_key === folder.slug),
    );

  const resolveFolderArt = (
    artPreset: FolderArtPreset,
    customColors: string,
    artStyle: "marble" | "streak",
  ): ArtPreset | { style: "marble" | "streak"; colors: string[]; gloss: number; veins: number } => {
    const palette = customColors
      .split(",")
      .map((c) => c.trim())
      .filter((c) => /^#[0-9a-fA-F]{3,8}$/.test(c));
    if (palette.length >= 2) {
      return { style: artStyle, colors: palette, gloss: 0.72, veins: 0.36 };
    }
    return artPreset;
  };

  const openNewFolderModal = () => {
    setEditingFolder(null);
    setFName("");
    setFDesc("");
    setFBadge(isPj ? "PJ" : "PF");
    setFPreset("aurora");
    setFCustomColors(CUSTOM_PALETTES[1].colors);
    setFArtStyle("marble");
    setFSeed(Math.floor(Math.random() * 80) + 5);
    setFPlacement("bottom-left");
    setFolderModalOpen(true);
  };

  const openEditFolderModal = (folder: VaultFolder) => {
    setEditingFolder(folder);
    setFName(folder.name);
    setFDesc(folder.description || "");
    setFBadge(folder.badge_tag || "");
    setFPreset(folder.art_preset || "aurora");
    setFCustomColors(folder.custom_colors || "");
    setFArtStyle(folder.art_style || "marble");
    setFSeed(folder.seed || 7);
    setFPlacement(folder.label_placement || "bottom-left");
    setFolderModalOpen(true);
  };

  const handleSaveFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fName.trim()) return;
    setFolderSaving(true);
    try {
      const payload = {
        name: fName.trim(),
        description: fDesc.trim(),
        badge_tag: fBadge.trim(),
        art_preset: fPreset,
        custom_colors: fCustomColors.trim(),
        art_style: fArtStyle,
        seed: Number(fSeed) || 7,
        label_placement: fPlacement,
      };
      if (editingFolder) {
        await updateVaultFolder(editingFolder.id, payload);
      } else {
        await createVaultFolder({ scope, ...payload });
      }
      setFolderModalOpen(false);
      onRefresh();
    } finally {
      setFolderSaving(false);
    }
  };

  const handleDeleteFolder = async (folder: VaultFolder) => {
    if (!window.confirm(`Excluir a pasta "${folder.name}"? Os arquivos serão preservados em outra pasta.`)) return;
    await deleteVaultFolder(folder.id);
    if (activeFolderFilter === folder.id) setActiveFolderFilter("ALL");
    onRefresh();
  };

  const openUploadModal = (targetFolder?: VaultFolder) => {
    setUpFolderId(targetFolder?.id || folders[0]?.id || "");
    setUpFile(null);
    setUpName("");
    setUpDocType(isPj ? "nfse" : "comprovante");
    setUpCompetence(new Date().toISOString().slice(0, 7));
    setUpAmount("");
    setUpDueDate("");
    setUpTxId("");
    setUpNotes("");
    setUpErr("");
    setUploadModalOpen(true);
  };

  const handlePickUploadFile = (file?: File) => {
    if (!file) return;
    if (file.size > 15 * 1024 * 1024) {
      setUpErr("O arquivo excede o limite de 15 MB.");
      return;
    }
    setUpErr("");
    setUpFile(file);
    if (!upName.trim()) {
      setUpName(file.name.replace(/\.[^.]+$/, ""));
    }
  };

  const handleUploadSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!upFile) {
      setUpErr("Selecione ou arraste um arquivo real (PDF, imagem, XML, OFX/CSV ou Office).");
      return;
    }
    setUpSaving(true);
    setUpErr("");
    try {
      const fd = new FormData();
      fd.append("file", upFile);
      fd.append("scope", scope);
      if (upFolderId) fd.append("folder_id", upFolderId);
      fd.append("name", upName.trim() || upFile.name);
      fd.append("doc_type", upDocType);
      fd.append("competence", upCompetence);
      if (upAmount.trim()) fd.append("amount", upAmount.trim());
      if (upDueDate) fd.append("due_date", upDueDate);
      if (upTxId) fd.append("transaction_id", upTxId);
      fd.append("notes", upNotes.trim());

      const res = await uploadVaultDoc(fd);
      const targetFolder = folders.find((f) => f.id === (res.document.folder_id || upFolderId));
      setUploadModalOpen(false);
      onRefresh();
      setSelectedDoc({ folderName: targetFolder?.name || "Cofre", doc: res.document });
    } catch (err) {
      setUpErr(err instanceof Error ? err.message : "Erro ao enviar documento.");
    } finally {
      setUpSaving(false);
    }
  };

  const handleDownloadDoc = async (doc: VaultDocument) => {
    const res = await fetchVaultDocBlob(doc.id, true);
    const a = document.createElement("a");
    a.href = res.url;
    a.download = doc.file_name || res.fileName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(res.url), 1500);
  };

  const handleDeleteDoc = async (docId: string) => {
    await deleteVaultDoc(docId);
    if (selectedDoc?.doc.id === docId) setSelectedDoc(null);
    onRefresh();
  };

  const previewFolderArt = resolveFolderArt(fPreset, fCustomColors, fArtStyle);

  return (
    <div
      className="relative overflow-hidden rounded-[24px] sm:rounded-[28px] border border-white/10 px-4 py-6 sm:px-6 sm:py-9 space-y-6"
      style={{
        backgroundColor: "#0d0d0f",
        backgroundImage: "radial-gradient(rgba(244,244,245,0.11) 1.1px, transparent 1.4px)",
        backgroundSize: "22px 22px",
      }}
    >
      {/* Cabeçalho e Controles */}
      <div className="mx-auto max-w-[1220px] space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <span className="text-[11px] font-semibold uppercase tracking-[0.18em] text-zinc-400 aureo-mono">
              {isPj ? "Cofre Fiscal ME · Empresarial" : "Cofre Pessoal · PF"}
            </span>
            <h2 className="mt-1 text-xl sm:text-2xl font-semibold tracking-tight text-white">
              {isPj ? "Notas Fiscais, Guias DAS & Contratos PJ" : "IRPF, Comprovantes & Documentos PF"}
            </h2>
            <p className="mt-0.5 text-xs text-zinc-400">
              {pluralize(folders.length, "pasta personalizada", "pastas personalizadas")} · {pluralize(documents.length, "documento armazenado", "documentos armazenados")} com segurança
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center rounded-xl border border-white/12 bg-black/50 p-0.5">
              <button
                type="button"
                onClick={() => setViewMode("folders")}
                className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium cursor-pointer ${
                  viewMode === "folders" ? "bg-white text-black" : "text-zinc-400 hover:text-white"
                }`}
              >
                <LayoutGrid className="h-3.5 w-3.5" />
                <span>Pastas</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode("list")}
                className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium cursor-pointer ${
                  viewMode === "list" ? "bg-white text-black" : "text-zinc-400 hover:text-white"
                }`}
              >
                <List className="h-3.5 w-3.5" />
                <span>Lista</span>
              </button>
            </div>

            <button
              type="button"
              onClick={openNewFolderModal}
              className="flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.07] px-3 py-2 text-xs font-semibold text-white hover:bg-white/12 cursor-pointer"
            >
              <FolderPlus className="h-3.5 w-3.5 text-[#E8FF1F]" />
              <span>Nova Pasta</span>
            </button>

            <button
              type="button"
              onClick={() => openUploadModal()}
              className="flex items-center gap-1.5 rounded-xl bg-[#E8FF1F] px-3.5 py-2 text-xs font-semibold text-black hover:opacity-95 cursor-pointer"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>Anexar Documento</span>
            </button>
          </div>
        </div>

        {/* Barra de Busca e Filtro por Pasta */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setActiveFolderFilter("ALL")}
              className={`rounded-xl px-3 py-1.5 text-xs font-medium cursor-pointer ${
                activeFolderFilter === "ALL" ? "bg-white text-black" : "bg-white/[0.05] text-zinc-400 hover:text-white"
              }`}
            >
              Todas ({documents.length})
            </button>
            {folders.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setActiveFolderFilter(f.id)}
                className={`rounded-xl px-3 py-1.5 text-xs font-medium cursor-pointer ${
                  activeFolderFilter === f.id ? "bg-white text-black" : "bg-white/[0.05] text-zinc-400 hover:text-white"
                }`}
              >
                {f.name}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-72">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-zinc-500" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar arquivo, nota ou competência..."
              className="w-full rounded-xl border border-white/12 bg-black/50 py-2 pl-9 pr-3 text-xs text-white placeholder-zinc-500 focus:border-white/30 focus:outline-none"
            />
          </div>
        </div>

        {/* Grade de Pastas GlassFolder Customizáveis */}
        {viewMode === "folders" ? (
          folders.length === 0 ? (
            <div className="rounded-3xl border border-dashed border-white/15 bg-black/40 p-12 text-center space-y-3">
              <p className="text-sm text-zinc-300">Nenhuma pasta neste contexto.</p>
              <button
                type="button"
                onClick={openNewFolderModal}
                className="inline-flex items-center gap-2 rounded-xl bg-[#E8FF1F] px-4 py-2 text-xs font-semibold text-black cursor-pointer"
              >
                <FolderPlus className="h-4 w-4" /> Criar primeira pasta
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 items-start justify-items-center gap-8 pt-2 md:grid-cols-2 xl:grid-cols-3">
              {folders
                .filter((f) => activeFolderFilter === "ALL" || activeFolderFilter === f.id)
                .map((folder, idx) => {
                  const fDocs = docsForFolder(folder);
                  const folderArt = resolveFolderArt(folder.art_preset, folder.custom_colors || "", folder.art_style || "marble");
                  const filesProp: FolderFile[] = fDocs.map((d, dIdx) => ({
                    name: d.name,
                    meta:
                      d.meta ||
                      (d.file_name
                        ? `${formatFileSize(d.file_size) || "Anexo"} · ${d.competence || formatDocType(d.doc_type)}`
                        : d.amount
                          ? formatBRL(d.amount)
                          : d.competence || "Documento"),
                    art: dIdx === 0 ? (typeof folderArt === "string" ? folderArt : folder.art_preset || "dusk") : undefined,
                  }));

                  return (
                    <div key={folder.id} className="flex flex-col items-center gap-3 w-full max-w-[330px]">
                      <div className="flex w-full items-center justify-between px-1 text-[11px]">
                        <div className="flex items-center gap-1.5 min-w-0">
                          {folder.badge_tag && (
                            <span className="rounded-full border border-white/15 bg-white/[0.08] px-2.5 py-0.5 font-semibold text-zinc-200 truncate max-w-[140px]">
                              {folder.badge_tag}
                            </span>
                          )}
                          <span className="aureo-mono text-zinc-400">{fDocs.length} arq.</span>
                        </div>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => openEditFolderModal(folder)}
                            title="Personalizar pasta"
                            aria-label={`Personalizar pasta ${folder.name}`}
                            className="flex h-7 w-7 items-center justify-center rounded-lg border border-white/10 bg-black/50 text-zinc-400 hover:text-white cursor-pointer"
                          >
                            <Palette className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteFolder(folder)}
                            title="Excluir pasta"
                            aria-label={`Excluir pasta ${folder.name}`}
                            className="flex h-7 w-7 items-center justify-center rounded-lg border border-white/10 bg-black/50 text-zinc-500 hover:text-rose-300 cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>

                      <GlassFolder
                        key={`${folder.id}-${fDocs.length}-${fDocs[0]?.id || "empty"}-${folder.art_preset}-${folder.custom_colors}-${folder.art_style}-${folder.seed}`}
                        label={folder.name}
                        tone="dark"
                        art={folderArt}
                        seed={folder.seed}
                        labelPlacement={folder.label_placement || "bottom-left"}
                        action="add"
                        appearDelay={Math.min(350, idx * 80)}
                        files={filesProp}
                        onAdd={() => {
                          openUploadModal(folder);
                        }}
                        onFileSelect={(_file, fileIdx) => {
                          const doc = fDocs[fileIdx];
                          if (doc) setSelectedDoc({ folderName: folder.name, doc });
                        }}
                      />

                      {folder.description && (
                        <p className="text-center text-[11px] text-zinc-500 px-3 line-clamp-1">
                          {folder.description}
                        </p>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setActiveFolderFilter(folder.id);
                          setViewMode("list");
                        }}
                        className="rounded-xl border border-white/10 bg-white/[0.04] px-3 py-1.5 text-[11px] font-medium text-zinc-300 hover:bg-white/[0.09] hover:text-white cursor-pointer"
                      >
                        Ver documentos ({fDocs.length})
                      </button>
                    </div>
                  );
                })}
            </div>
          )
        ) : (
          /* Modo Tabela / Auditoria */
          <div className="rounded-2xl border border-white/10 bg-black/55 overflow-x-auto no-scrollbar">
            <table className="w-full min-w-[640px] text-left text-xs">
              <thead>
                <tr className="border-b border-white/10 text-[10px] uppercase tracking-wider text-zinc-400">
                  <th className="px-4 py-3">Documento / Arquivo</th>
                  <th className="px-4 py-3">Pasta</th>
                  <th className="px-4 py-3">Tipo</th>
                  <th className="px-4 py-3">Competência</th>
                  <th className="px-4 py-3 text-right">Valor</th>
                  <th className="px-4 py-3 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {filteredDocs.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-zinc-500">
                      Nenhum documento encontrado para os filtros atuais.
                    </td>
                  </tr>
                ) : (
                  filteredDocs.map((doc) => {
                    const folderObj = folders.find((f) => f.id === doc.folder_id || f.slug === doc.folder_key);
                    return (
                      <tr
                        key={doc.id}
                        onClick={() => setSelectedDoc({ folderName: folderObj?.name || doc.folder_key, doc })}
                        className="hover:bg-white/[0.04] cursor-pointer"
                      >
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2">
                            <FileText className="h-4 w-4 shrink-0 text-[#E8FF1F]" />
                            <div>
                              <div className="font-medium text-white">{doc.name}</div>
                              <div className="text-[11px] text-zinc-400 aureo-mono">
                                {doc.file_name
                                  ? `${doc.file_name} (${formatFileSize(doc.file_size)})`
                                  : doc.meta || "Registro digital"}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3 text-zinc-300">{folderObj?.name || doc.folder_key}</td>
                        <td className="px-4 py-3 text-zinc-400">{formatDocType(doc.doc_type)}</td>
                        <td className="px-4 py-3 aureo-mono text-zinc-300">{doc.competence || "—"}</td>
                        <td className="px-4 py-3 text-right aureo-mono text-white">
                          {doc.amount ? formatBRL(doc.amount) : "—"}
                        </td>
                        <td className="px-4 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                          <div className="inline-flex items-center gap-1">
                            {doc.has_file && (
                              <button
                                type="button"
                                onClick={() => void handleDownloadDoc(doc)}
                                title="Baixar arquivo"
                                className="rounded-lg p-1.5 text-zinc-300 hover:bg-white/10 cursor-pointer"
                              >
                                <Download className="h-3.5 w-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => void handleDeleteDoc(doc.id)}
                              title="Excluir"
                              className="rounded-lg p-1.5 text-zinc-500 hover:bg-white/10 hover:text-rose-300 cursor-pointer"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        )}

        {/* Painel de Visualização & Preview do Documento Selecionado */}
        {selectedDoc && (
          <div className="rounded-2xl border border-white/15 bg-black/80 p-4 sm:p-5 backdrop-blur-xl space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-3 min-w-0">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#E8FF1F]/15 text-[#E8FF1F]">
                  <FileText className="h-5 w-5" />
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5 text-xs text-zinc-400">
                    <span>{selectedDoc.folderName}</span>
                    <span>·</span>
                    <span>{formatDocType(selectedDoc.doc.doc_type)}</span>
                    {selectedDoc.doc.competence && (
                      <>
                        <span>·</span>
                        <span className="aureo-mono">Comp. {selectedDoc.doc.competence}</span>
                      </>
                    )}
                  </div>
                  <h3 className="text-base font-semibold text-white truncate">{selectedDoc.doc.name}</h3>
                  <p className="text-xs text-zinc-300 aureo-mono">
                    {selectedDoc.doc.file_name
                      ? `${selectedDoc.doc.file_name} (${formatFileSize(selectedDoc.doc.file_size)})`
                      : selectedDoc.doc.meta}
                    {selectedDoc.doc.amount ? ` · ${formatBRL(selectedDoc.doc.amount)}` : ""}
                    {selectedDoc.doc.due_date ? ` · Venc. ${formatDateBR(selectedDoc.doc.due_date)}` : ""}
                  </p>
                  {selectedDoc.doc.notes && (
                    <p className="mt-1 text-xs text-zinc-400">{selectedDoc.doc.notes}</p>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {selectedDoc.doc.has_file && (
                  <>
                    {previewUrl && (
                      <a
                        href={previewUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-3 py-1.5 text-xs text-zinc-200 hover:bg-white/10"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        <span>Abrir Guia</span>
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleDownloadDoc(selectedDoc.doc)}
                      className="flex items-center gap-1.5 rounded-xl bg-[#E8FF1F] px-3 py-1.5 text-xs font-semibold text-black cursor-pointer"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>Baixar</span>
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => void handleDeleteDoc(selectedDoc.doc.id)}
                  aria-label="Excluir documento"
                  className="rounded-xl border border-white/10 p-2 text-zinc-400 hover:bg-white/10 hover:text-rose-300 cursor-pointer"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedDoc(null)}
                  className="rounded-xl border border-white/10 p-2 text-zinc-400 hover:bg-white/10 hover:text-white cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {selectedDoc.doc.has_file && (
              <div className="rounded-xl border border-white/10 bg-zinc-950/90 p-2">
                {previewLoading ? (
                  <div className="py-10 text-center text-xs text-zinc-400">Carregando pré-visualização segura...</div>
                ) : previewError ? (
                  <div className="py-6 text-center text-xs text-rose-300">{previewError}</div>
                ) : previewUrl && previewMime.startsWith("image/") ? (
                  <img
                    src={previewUrl}
                    alt={selectedDoc.doc.name}
                    className="mx-auto max-h-96 rounded-lg object-contain"
                  />
                ) : previewUrl && previewMime.includes("pdf") ? (
                  <iframe
                    src={previewUrl}
                    title={selectedDoc.doc.name}
                    className="h-96 w-full rounded-lg border-0 bg-white"
                  />
                ) : previewUrl ? (
                  <div className="flex items-center justify-between px-4 py-6 text-xs text-zinc-300">
                    <span className="flex items-center gap-2">
                      <FileSpreadsheet className="h-4 w-4 text-[#E8FF1F]" />
                      Arquivo pronto para download seguro ({selectedDoc.doc.file_name}).
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleDownloadDoc(selectedDoc.doc)}
                      className="rounded-lg bg-white/10 px-3 py-1.5 text-white cursor-pointer"
                    >
                      Baixar agora
                    </button>
                  </div>
                ) : null}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Modal Criar / Personalizar Pasta */}
      {folderModalOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/80 p-0 sm:p-4 backdrop-blur-md">
          <form
            onSubmit={handleSaveFolder}
            className="aureo-card-solid w-full max-w-2xl max-h-[92dvh] overflow-y-auto p-5 sm:p-6 text-zinc-100 rounded-b-none sm:rounded-[28px] space-y-4"
          >
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <div>
                <h3 className="text-base font-semibold text-white">
                  {editingFolder ? "Personalizar Pasta do Cofre" : "Nova Pasta Elegante no Cofre"}
                </h3>
                <p className="text-xs text-zinc-400">
                  Diferencie cada pasta com arte, paleta de cores, textura e etiqueta
                </p>
              </div>
              <button
                type="button"
                onClick={() => setFolderModalOpen(false)}
                className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 bg-white/5 text-zinc-400 hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 gap-5 md:grid-cols-12 items-center">
              {/* Preview ao Vivo do GlassFolder */}
              <div className="md:col-span-5 flex flex-col items-center justify-center rounded-2xl border border-white/10 bg-[#0d0d0f] p-4">
                <div className="scale-[0.82] origin-center -my-4">
                  <GlassFolder
                    key={`preview-${fPreset}-${fCustomColors}-${fArtStyle}-${fSeed}-${fPlacement}`}
                    label={fName.trim() || "Minha Pasta"}
                    tone="dark"
                    art={previewFolderArt}
                    seed={fSeed}
                    labelPlacement={fPlacement}
                    action="none"
                    files={[{ name: "Exemplo Anexo.pdf", meta: fBadge || "Novo" }]}
                  />
                </div>
                <span className="mt-1 text-[10px] text-zinc-500">Prévia em tempo real</span>
              </div>

              <div className="md:col-span-7 space-y-3">
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-xs text-zinc-400">Nome da Pasta *</label>
                    <input
                      type="text"
                      required
                      value={fName}
                      onChange={(e) => setFName(e.target.value)}
                      placeholder="Ex: Contratos Clientes, Imóvel..."
                      className="w-full rounded-xl border border-white/12 bg-black/50 px-3 py-2 text-sm text-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs text-zinc-400">Etiqueta (Tag)</label>
                    <input
                      type="text"
                      maxLength={18}
                      value={fBadge}
                      onChange={(e) => setFBadge(e.target.value)}
                      placeholder="Ex: Contratos"
                      className="w-full rounded-xl border border-white/12 bg-black/50 px-3 py-2 text-sm text-white"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-xs text-zinc-400">Descrição curta</label>
                  <input
                    type="text"
                    value={fDesc}
                    onChange={(e) => setFDesc(e.target.value)}
                    placeholder="O que fica arquivado aqui..."
                    className="w-full rounded-xl border border-white/12 bg-black/50 px-3 py-2 text-xs text-white"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs text-zinc-400">Preset de Arte Base</label>
                  <div className="flex flex-wrap gap-1.5">
                    {ART_PRESETS.map((ap) => (
                      <button
                        key={ap.id}
                        type="button"
                        onClick={() => {
                          setFPreset(ap.id);
                          setFCustomColors("");
                        }}
                        className={`flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-[11px] cursor-pointer ${
                          !fCustomColors && fPreset === ap.id
                            ? "border-white bg-white/15 text-white font-semibold"
                            : "border-white/10 bg-white/[0.03] text-zinc-400"
                        }`}
                      >
                        <span className="h-3 w-3 rounded-full" style={{ background: ap.sample }} />
                        <span>{ap.label}</span>
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-xs text-zinc-400">Paleta Diferenciadora (opcional)</label>
                  <div className="flex flex-wrap gap-1.5">
                    {CUSTOM_PALETTES.map((cp) => (
                      <button
                        key={cp.label}
                        type="button"
                        onClick={() => setFCustomColors(cp.colors)}
                        className={`rounded-xl border px-2.5 py-1 text-[11px] cursor-pointer ${
                          fCustomColors === cp.colors
                            ? "border-[#E8FF1F] bg-[#E8FF1F]/15 text-[#E8FF1F]"
                            : "border-white/10 bg-black/40 text-zinc-400"
                        }`}
                      >
                        {cp.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="mb-1 block text-[11px] text-zinc-400">Textura</label>
                    <select
                      value={fArtStyle}
                      onChange={(e) => setFArtStyle(e.target.value as "marble" | "streak")}
                      className="w-full rounded-xl border border-white/12 bg-zinc-900 px-2.5 py-1.5 text-xs text-white"
                    >
                      <option value="marble">Mármore</option>
                      <option value="streak">Feixes</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] text-zinc-400">Posição Rótulo</label>
                    <select
                      value={fPlacement}
                      onChange={(e) => setFPlacement(e.target.value as typeof fPlacement)}
                      className="w-full rounded-xl border border-white/12 bg-zinc-900 px-2.5 py-1.5 text-xs text-white"
                    >
                      <option value="bottom-left">Inferior Esq.</option>
                      <option value="top-left">Superior Esq.</option>
                      <option value="top-right">Superior Dir.</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] text-zinc-400">Variação</label>
                    <button
                      type="button"
                      onClick={() => setFSeed((s) => (s + 13) % 97 + 1)}
                      className="flex w-full items-center justify-center gap-1 rounded-xl border border-white/12 bg-white/5 px-2.5 py-1.5 text-xs text-zinc-200 hover:bg-white/10 cursor-pointer"
                    >
                      <Sparkles className="h-3 w-3 text-[#E8FF1F]" />
                      <span>#{fSeed}</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 border-t border-white/10 pt-3">
              <button
                type="button"
                onClick={() => setFolderModalOpen(false)}
                className="rounded-xl border border-white/12 px-4 py-2 text-xs text-zinc-300 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={folderSaving}
                className="rounded-xl bg-[#E8FF1F] px-5 py-2 text-xs font-semibold text-black disabled:opacity-50 cursor-pointer"
              >
                {folderSaving ? "Salvando..." : editingFolder ? "Salvar Aparência" : "Criar Pasta no Cofre"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal Anexar Arquivo Real */}
      {uploadModalOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/80 p-0 sm:p-4 backdrop-blur-md">
          <form
            onSubmit={handleUploadSubmit}
            className="aureo-card-solid w-full max-w-lg max-h-[92dvh] overflow-y-auto space-y-4 p-5 sm:p-6 text-zinc-100 rounded-b-none sm:rounded-[28px]"
          >
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <div>
                <h3 className="text-base font-semibold text-white">
                  Anexar Documento Real ({isPj ? "Cofre PJ" : "Cofre PF"})
                </h3>
                <p className="text-xs text-zinc-400">PDF, PNG, JPG, XML, OFX, CSV ou Office (até 15 MB)</p>
              </div>
              <button
                type="button"
                onClick={() => setUploadModalOpen(false)}
                className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 bg-white/5 text-zinc-400 hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Dropzone Arquivo Real */}
            <div
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                handlePickUploadFile(e.dataTransfer.files?.[0]);
              }}
              onClick={() => fileInputRef.current?.click()}
              className="rounded-2xl border border-dashed border-white/25 bg-black/40 p-5 text-center space-y-1.5 cursor-pointer hover:border-[#E8FF1F]/60 transition-colors"
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".pdf,.png,.jpg,.jpeg,.webp,.xml,.csv,.ofx,.qfx,.txt,.doc,.docx,.xls,.xlsx"
                onChange={(e) => {
                  handlePickUploadFile(e.target.files?.[0]);
                  e.target.value = "";
                }}
                className="hidden"
              />
              <Upload className="mx-auto h-5 w-5 text-[#E8FF1F]" />
              <div className="text-xs font-medium text-white">
                {upFile ? `${upFile.name} (${formatFileSize(upFile.size)})` : "Clique ou arraste o arquivo aqui"}
              </div>
              <div className="text-[11px] text-zinc-500">Armazenamento protegido vinculado à sua conta</div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs text-zinc-400">Pasta de Destino</label>
                <select
                  value={upFolderId}
                  onChange={(e) => setUpFolderId(e.target.value)}
                  className="w-full rounded-xl border border-white/12 bg-zinc-900 px-3 py-2 text-xs text-white"
                >
                  {folders.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs text-zinc-400">Tipo de Documento</label>
                <select
                  value={upDocType}
                  onChange={(e) => setUpDocType(e.target.value)}
                  className="w-full rounded-xl border border-white/12 bg-zinc-900 px-3 py-2 text-xs text-white"
                >
                  <option value="nfse">Nota Fiscal (NFS-e / NF-e)</option>
                  <option value="das">Guia DAS / Imposto</option>
                  <option value="comprovante">Comprovante</option>
                  <option value="contrato">Contrato</option>
                  <option value="recibo">Recibo</option>
                  <option value="garantia">Garantia / Apólice</option>
                  <option value="irpf">IRPF / Informe</option>
                  <option value="extrato">Extrato Bancário</option>
                  <option value="outro">Outro</option>
                </select>
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs text-zinc-400">Título de Identificação *</label>
              <input
                type="text"
                required
                value={upName}
                onChange={(e) => setUpName(e.target.value)}
                placeholder="Ex: NF-e #425 Cliente Alfa ou Contrato Locação"
                className="w-full rounded-xl border border-white/12 bg-black/50 px-3 py-2 text-sm text-white"
              />
            </div>

            <div className="grid grid-cols-3 gap-2.5">
              <div>
                <label className="mb-1 block text-xs text-zinc-400">Competência</label>
                <input
                  type="month"
                  value={upCompetence}
                  onChange={(e) => setUpCompetence(e.target.value)}
                  className="aureo-mono w-full rounded-xl border border-white/12 bg-black/50 px-2.5 py-2 text-xs text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-zinc-400">Valor (R$, opc.)</label>
                <input
                  type="number"
                  step="0.01"
                  value={upAmount}
                  onChange={(e) => setUpAmount(e.target.value)}
                  placeholder="0,00"
                  className="aureo-mono w-full rounded-xl border border-white/12 bg-black/50 px-2.5 py-2 text-xs text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-zinc-400">Venc. (opcional)</label>
                <input
                  type="date"
                  value={upDueDate}
                  onChange={(e) => setUpDueDate(e.target.value)}
                  className="aureo-mono w-full rounded-xl border border-white/12 bg-black/50 px-2 py-2 text-xs text-white"
                />
              </div>
            </div>

            {transactions.length > 0 && (
              <div>
                <label className="mb-1 block text-xs text-zinc-400">Vincular a Lançamento (opcional)</label>
                <select
                  value={upTxId}
                  onChange={(e) => setUpTxId(e.target.value)}
                  className="w-full rounded-xl border border-white/12 bg-zinc-900 px-3 py-2 text-xs text-white"
                >
                  <option value="">Sem vínculo</option>
                  {transactions.slice(0, 25).map((t) => (
                    <option key={t.id} value={t.id}>
                      {formatDateBR(t.occurred_on)} · {t.description} ({formatBRL(t.amount)})
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label className="mb-1 block text-xs text-zinc-400">Observações</label>
              <input
                type="text"
                value={upNotes}
                onChange={(e) => setUpNotes(e.target.value)}
                placeholder="Notas internas de auditoria..."
                className="w-full rounded-xl border border-white/12 bg-black/50 px-3 py-2 text-xs text-white"
              />
            </div>

            {upErr && <p className="rounded-xl bg-rose-500/15 px-3 py-2 text-xs text-rose-200">{upErr}</p>}

            <div className="flex justify-end gap-2 border-t border-white/10 pt-3">
              <button
                type="button"
                onClick={() => setUploadModalOpen(false)}
                className="rounded-xl border border-white/12 px-4 py-2 text-xs text-zinc-300 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={upSaving}
                className="rounded-xl bg-[#E8FF1F] px-5 py-2 text-xs font-semibold text-black disabled:opacity-50 cursor-pointer"
              >
                {upSaving ? "Enviando..." : "Arquivar no Cofre"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
