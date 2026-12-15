import React, { useEffect, useState } from "react";
import { Building2, KeyRound, LogOut, Plus, ShieldAlert, Trash2, User, Wallet, X } from "lucide-react";
import {
  createAccount,
  deleteAccount,
  listAccounts,
  resetSampleData,
  updateAccount,
  updateCredentials,
  updateProfileSettings,
} from "../../lib/api";
import { formatBRL } from "../../lib/format";
import type { Account, FinanceScope, UserProfile } from "../../types/finance";

interface SettingsModalProps {
  open: boolean;
  user: UserProfile;
  onClose: () => void;
  onUpdated: () => void;
  onLogout: () => void;
}

export function SettingsModal({ open, user, onClose, onUpdated, onLogout }: SettingsModalProps) {
  const [tab, setTab] = useState<"security" | "accounts" | "data">("security");

  // Segurança & Login
  const [name, setName] = useState(user.name);
  const [companyName, setCompanyName] = useState(user.company_name);
  const [cnpj, setCnpj] = useState(user.cnpj);
  const [newEmail, setNewEmail] = useState(user.email);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [secMsg, setSecMsg] = useState("");
  const [secErr, setSecErr] = useState("");
  const [secSaving, setSecSaving] = useState(false);

  // Contas & Metas de Reserva
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [pfIncomeTarget, setPfIncomeTarget] = useState(String(user.monthly_income_target));
  const [pjRevTarget, setPjRevTarget] = useState(String(user.pj_monthly_revenue_target || 22000));
  const [emergPfMonths, setEmergPfMonths] = useState(String(user.emergency_months_pf || 6));
  const [emergPjMonths, setEmergPjMonths] = useState(String(user.emergency_months_pj || 4));
  const [accScope, setAccScope] = useState<FinanceScope>("PF");
  const [accName, setAccName] = useState("");
  const [accType, setAccType] = useState<Account["account_type"]>("checking");
  const [accBalance, setAccBalance] = useState("");
  const [accMsg, setAccMsg] = useState("");

  // Dados & Reset
  const [resetText, setResetText] = useState("");
  const [resetMsg, setResetMsg] = useState("");
  const [resetErr, setResetErr] = useState("");
  const [resetting, setResetting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName(user.name);
    setCompanyName(user.company_name);
    setCnpj(user.cnpj);
    setNewEmail(user.email);
    setPfIncomeTarget(String(user.monthly_income_target));
    setPjRevTarget(String(user.pj_monthly_revenue_target || 22000));
    setEmergPfMonths(String(user.emergency_months_pf || 6));
    setEmergPjMonths(String(user.emergency_months_pj || 4));
    listAccounts()
      .then((res) => setAccounts(res.items || []))
      .catch(() => undefined);
  }, [open, user]);

  if (!open) return null;

  const handleSaveCredentials = async (e: React.FormEvent) => {
    e.preventDefault();
    setSecErr("");
    setSecMsg("");
    setSecSaving(true);
    try {
      await updateCredentials({
        current_password: currentPassword,
        new_email: newEmail.trim(),
        new_password: newPassword.trim() || undefined,
        name: name.trim(),
        company_name: companyName.trim(),
        cnpj: cnpj.trim(),
      });
      setCurrentPassword("");
      setNewPassword("");
      setSecMsg("Credenciais e dados do perfil atualizados no PostgreSQL!");
      onUpdated();
    } catch (err) {
      setSecErr(err instanceof Error ? err.message : "Erro ao atualizar credenciais.");
    } finally {
      setSecSaving(false);
    }
  };

  const handleSaveTargets = async (e: React.FormEvent) => {
    e.preventDefault();
    setAccMsg("");
    await updateProfileSettings({
      monthly_income_target: Number(pfIncomeTarget) || 0,
      pj_monthly_revenue_target: Number(pjRevTarget) || 0,
      emergency_months_pf: Math.max(1, Math.min(36, Number(emergPfMonths) || 6)),
      emergency_months_pj: Math.max(1, Math.min(36, Number(emergPjMonths) || 4)),
    });
    setAccMsg("Metas de renda e reserva atualizadas.");
    onUpdated();
  };

  const handleAddAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!accName.trim()) return;
    await createAccount({
      scope: accScope,
      name: accName.trim(),
      account_type: accScope === "PJ_ME" && accType === "checking" ? "pj_me" : accType,
      balance: Number(accBalance) || 0,
      currency: "BRL",
    });
    setAccName("");
    setAccBalance("");
    const res = await listAccounts();
    setAccounts(res.items || []);
    onUpdated();
  };

  const handleUpdateBalance = async (acc: Account, newBalance: string) => {
    const val = Number(newBalance);
    if (!Number.isFinite(val)) return;
    await updateAccount(acc.id, { balance: val });
    const res = await listAccounts();
    setAccounts(res.items || []);
    onUpdated();
  };

  const handleDeleteAccount = async (id: string) => {
    await deleteAccount(id);
    const res = await listAccounts();
    setAccounts(res.items || []);
    onUpdated();
  };

  const handleResetAll = async (e: React.FormEvent) => {
    e.preventDefault();
    setResetErr("");
    setResetMsg("");
    setResetting(true);
    try {
      await resetSampleData(resetText);
      setResetText("");
      setResetMsg("Dados de exemplo apagados. Suas contas PF e PJ foram zeradas para uso real!");
      onUpdated();
    } catch (err) {
      setResetErr(err instanceof Error ? err.message : "Erro ao limpar dados.");
    } finally {
      setResetting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/80 p-0 sm:p-4 backdrop-blur-md">
      <div className="aureo-card-solid w-full max-w-2xl max-h-[92dvh] overflow-y-auto p-5 sm:p-6 text-zinc-100 shadow-2xl rounded-b-none sm:rounded-[28px]">
        <div className="flex items-center justify-between gap-4 border-b border-white/10 pb-4">
          <div>
            <h2 className="text-lg font-semibold text-white">Configurações & Conta</h2>
            <p className="text-xs text-zinc-400 truncate">{user.email} · {user.company_name}</p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onLogout}
              className="flex sm:hidden items-center gap-1 rounded-xl border border-white/10 bg-white/5 px-2.5 py-1.5 text-xs text-zinc-300"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Sair</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar configurações"
              className="flex h-8 w-8 items-center justify-center rounded-xl border border-white/10 bg-white/5 text-zinc-400 hover:text-white cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Sub-abas */}
        <div className="mt-4 grid grid-cols-3 gap-1 rounded-2xl border border-white/10 bg-white/[0.04] p-1">
          {[
            { id: "security", label: "Login & Senha", icon: KeyRound },
            { id: "accounts", label: "Contas & Metas", icon: Wallet },
            { id: "data", label: "Dados & API", icon: ShieldAlert },
          ].map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id as typeof tab)}
                className={`flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-semibold transition-colors cursor-pointer ${
                  active ? "bg-white text-black" : "text-zinc-400 hover:text-white"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </div>

        {/* Aba 1: Login & Segurança */}
        {tab === "security" && (
          <form onSubmit={handleSaveCredentials} className="mt-5 space-y-4">
            <div className="rounded-2xl border border-[#E8FF1F]/25 bg-[#E8FF1F]/[0.05] p-3.5 text-xs text-zinc-300">
              Defina aqui o <strong>seu e-mail e senha definitivos</strong> para proteger o acesso ao subdomínio{" "}
              <code className="aureo-mono text-[#E8FF1F]">vinileite.vexacode.com.br</code>. O cadastro público já está bloqueado.
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs text-zinc-400">Seu Nome</label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full rounded-xl border border-white/12 bg-black/50 px-3 py-2 text-sm text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-zinc-400">E-mail de Login</label>
                <input
                  type="email"
                  required
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                  className="w-full rounded-xl border border-white/12 bg-black/50 px-3 py-2 text-sm text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-zinc-400">Nome da Empresa (ME)</label>
                <input
                  type="text"
                  value={companyName}
                  onChange={(e) => setCompanyName(e.target.value)}
                  className="w-full rounded-xl border border-white/12 bg-black/50 px-3 py-2 text-sm text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-zinc-400">CNPJ</label>
                <input
                  type="text"
                  value={cnpj}
                  onChange={(e) => setCnpj(e.target.value)}
                  className="aureo-mono w-full rounded-xl border border-white/12 bg-black/50 px-3 py-2 text-sm text-white"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 border-t border-white/10 pt-4">
              <div>
                <label className="mb-1 block text-xs text-zinc-400">Senha Atual *</label>
                <input
                  type="password"
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  placeholder="Digite sua senha atual"
                  className="w-full rounded-xl border border-white/12 bg-black/50 px-3 py-2 text-sm text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-zinc-400">Nova Senha (opcional, mín. 6)</label>
                <input
                  type="password"
                  minLength={6}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Deixe vazio para manter"
                  className="w-full rounded-xl border border-white/12 bg-black/50 px-3 py-2 text-sm text-white"
                />
              </div>
            </div>

            {secErr && <p className="rounded-xl bg-rose-500/15 px-3 py-2 text-xs text-rose-200">{secErr}</p>}
            {secMsg && <p className="rounded-xl bg-emerald-500/15 px-3 py-2 text-xs text-emerald-200">{secMsg}</p>}

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={secSaving}
                className="rounded-xl bg-[#E8FF1F] px-5 py-2.5 text-xs font-semibold text-black disabled:opacity-50 cursor-pointer"
              >
                {secSaving ? "Salvando..." : "Atualizar Credenciais"}
              </button>
            </div>
          </form>
        )}

        {/* Aba 2: Contas Reais & Parâmetros */}
        {tab === "accounts" && (
          <div className="mt-5 space-y-5">
            <form onSubmit={handleSaveTargets} className="rounded-2xl border border-white/10 bg-white/[0.03] p-4 space-y-3">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                Parâmetros PF & PJ
              </h3>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div>
                  <label className="mb-1 block text-[11px] text-zinc-400">Renda Base PF (R$)</label>
                  <input
                    type="number"
                    value={pfIncomeTarget}
                    onChange={(e) => setPfIncomeTarget(e.target.value)}
                    className="aureo-mono w-full rounded-xl border border-white/12 bg-black/50 px-3 py-2 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-zinc-400">Meta Fat. PJ (R$)</label>
                  <input
                    type="number"
                    value={pjRevTarget}
                    onChange={(e) => setPjRevTarget(e.target.value)}
                    className="aureo-mono w-full rounded-xl border border-white/12 bg-black/50 px-3 py-2 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-zinc-400">Reserva PF (meses)</label>
                  <input
                    type="number"
                    min={1}
                    max={36}
                    value={emergPfMonths}
                    onChange={(e) => setEmergPfMonths(e.target.value)}
                    className="aureo-mono w-full rounded-xl border border-white/12 bg-black/50 px-3 py-2 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-zinc-400">Runway PJ (meses)</label>
                  <input
                    type="number"
                    min={1}
                    max={36}
                    value={emergPjMonths}
                    onChange={(e) => setEmergPjMonths(e.target.value)}
                    className="aureo-mono w-full rounded-xl border border-white/12 bg-black/50 px-3 py-2 text-xs text-white"
                  />
                </div>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-emerald-300">{accMsg}</span>
                <button type="submit" className="rounded-xl bg-white px-4 py-1.5 text-xs font-semibold text-black cursor-pointer">
                  Salvar Parâmetros
                </button>
              </div>
            </form>

            {/* Lista de Contas */}
            <div className="space-y-2.5">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                Minhas Contas & Corretoras (PF e PJ)
              </h3>
              {accounts.map((acc) => (
                <div
                  key={acc.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/10 bg-black/40 px-3.5 py-2.5"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${
                        acc.scope === "PJ_ME" ? "bg-indigo-500/20 text-indigo-200" : "bg-[#E8FF1F]/15 text-[#E8FF1F]"
                      }`}
                    >
                      {acc.scope === "PJ_ME" ? "PJ" : "PF"}
                    </span>
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-white truncate">{acc.name}</div>
                      <div className="text-[10px] text-zinc-500">{acc.account_type}</div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="aureo-mono text-xs text-zinc-300">{formatBRL(acc.balance)}</span>
                    <button
                      type="button"
                      onClick={() => {
                        const next = window.prompt(`Novo saldo para "${acc.name}" (R$):`, String(acc.balance));
                        if (next !== null) void handleUpdateBalance(acc, next);
                      }}
                      className="rounded-lg border border-white/12 bg-white/5 px-2 py-1 text-[10px] text-zinc-200 hover:bg-white/10 cursor-pointer"
                    >
                      Ajustar Saldo
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteAccount(acc.id)}
                      aria-label="Excluir conta"
                      className="rounded-lg p-1.5 text-zinc-500 hover:text-rose-300 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}

              <form onSubmit={handleAddAccount} className="grid grid-cols-1 gap-2 sm:grid-cols-4 pt-2">
                <select
                  value={accScope}
                  onChange={(e) => setAccScope(e.target.value as FinanceScope)}
                  className="rounded-xl border border-white/12 bg-zinc-900 px-3 py-2 text-xs text-white"
                >
                  <option value="PF">Pessoal (PF)</option>
                  <option value="PJ_ME">Empresarial (PJ)</option>
                </select>
                <input
                  type="text"
                  required
                  value={accName}
                  onChange={(e) => setAccName(e.target.value)}
                  placeholder="Nome (ex: Itaú, Inter)"
                  className="rounded-xl border border-white/12 bg-black/50 px-3 py-2 text-xs text-white"
                />
                <select
                  value={accType}
                  onChange={(e) => setAccType(e.target.value as Account["account_type"])}
                  className="rounded-xl border border-white/12 bg-zinc-900 px-3 py-2 text-xs text-white"
                >
                  <option value="checking">Conta Corrente</option>
                  <option value="savings">Reserva / CDB</option>
                  <option value="pj_me">Conta PJ / ME</option>
                  <option value="stocks">Ações & ETFs</option>
                  <option value="crypto">Cripto</option>
                </select>
                <div className="flex gap-2">
                  <input
                    type="number"
                    step="0.01"
                    value={accBalance}
                    onChange={(e) => setAccBalance(e.target.value)}
                    placeholder="Saldo"
                    className="aureo-mono w-full rounded-xl border border-white/12 bg-black/50 px-2.5 py-2 text-xs text-white"
                  />
                  <button
                    type="submit"
                    className="flex shrink-0 items-center justify-center rounded-xl bg-[#E8FF1F] px-3 text-black cursor-pointer"
                  >
                    <Plus className="h-4 w-4" />
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* Aba 3: Dados & Reset */}
        {tab === "data" && (
          <div className="mt-5 space-y-5">
            <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4 space-y-2 text-xs text-zinc-300">
              <div className="flex items-center gap-2 font-semibold text-white">
                <Building2 className="h-4 w-4 text-indigo-300" />
                <span>Webhook n8n & WhatsApp IA</span>
              </div>
              <p className="text-zinc-400">
                Quando enviar mensagens no WhatsApp indicando se o gasto é <code className="aureo-mono">PF</code> ou{" "}
                <code className="aureo-mono">PJ</code>, a IA separa automaticamente no centro de custo correto.
              </p>
              <div className="rounded-xl bg-black/60 p-2.5 aureo-mono text-[11px] text-zinc-300 break-all">
                Interno (Docker n8n): http://aureo-backend:8000/api/webhooks/n8n/transaction
                <br />
                Externo (HTTPS): https://vinileite.vexacode.com.br/api/webhooks/n8n/transaction
              </div>
            </div>

            <form onSubmit={handleResetAll} className="rounded-2xl border border-rose-500/30 bg-rose-500/[0.06] p-4 space-y-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-rose-200">
                <User className="h-4 w-4" />
                <span>Começar do Zero (Limpar Dados de Exemplo)</span>
              </div>
              <p className="text-xs text-zinc-300">
                Apaga transações, cartões, orçamentos, metas, histórico ME e documentos de demonstração, deixando apenas uma conta PF e uma conta PJ zeradas.
              </p>
              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  type="text"
                  value={resetText}
                  onChange={(e) => setResetText(e.target.value)}
                  placeholder='Digite ZERAR para confirmar'
                  className="aureo-mono flex-1 rounded-xl border border-rose-500/30 bg-black/50 px-3 py-2 text-xs text-white"
                />
                <button
                  type="submit"
                  disabled={resetting || resetText.trim().toUpperCase() !== "ZERAR"}
                  className="rounded-xl bg-rose-500 px-4 py-2 text-xs font-semibold text-white disabled:opacity-40 cursor-pointer"
                >
                  {resetting ? "Limpando..." : "Zerar Base de Exemplo"}
                </button>
              </div>
              {resetErr && <p className="text-xs text-rose-200">{resetErr}</p>}
              {resetMsg && <p className="text-xs text-emerald-300">{resetMsg}</p>}
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
