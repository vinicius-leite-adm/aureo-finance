import json
import os
import shutil
import socket
import sqlite3
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.error
import urllib.request
from pathlib import Path

from app.database import Database
from app.services.analytics import calc_category_budgets, compute_card_due_date, split_installments_cents
from app.services.fator_r import calc_effective_rate


def _find_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def _encode_multipart(fields: dict[str, str], files: list[tuple[str, str, str, bytes]]) -> tuple[bytes, str]:
    boundary = "----AureoBoundary7d9f2a"
    chunks: list[bytes] = []
    for k, v in fields.items():
        chunks.append(
            f"--{boundary}\r\nContent-Disposition: form-data; name=\"{k}\"\r\n\r\n{v}\r\n".encode("utf-8")
        )
    for field_name, filename, content_type, data in files:
        chunks.append(
            (
                f"--{boundary}\r\n"
                f"Content-Disposition: form-data; name=\"{field_name}\"; filename=\"{filename}\"\r\n"
                f"Content-Type: {content_type}\r\n\r\n"
            ).encode("utf-8")
        )
        chunks.append(data)
        chunks.append(b"\r\n")
    chunks.append(f"--{boundary}--\r\n".encode("utf-8"))
    return b"".join(chunks), f"multipart/form-data; boundary={boundary}"


class AureoApiV3Tests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls._tmp_dir = tempfile.mkdtemp(prefix="aureo_v3_test_")
        cls._vault_dir = Path(cls._tmp_dir) / "vault_storage"
        cls._vault_dir.mkdir(parents=True, exist_ok=True)
        cls.port = _find_free_port()
        cls.base_url = f"http://127.0.0.1:{cls.port}"

        env = os.environ.copy()
        env["SQLITE_PATH"] = str(Path(cls._tmp_dir) / "test_aureo_v3.db")
        env["DATABASE_URL"] = ""
        env["VAULT_STORAGE_DIR"] = str(cls._vault_dir)
        env["N8N_WEBHOOK_SECRET"] = "test-n8n-secret"
        env["ALLOW_PUBLIC_REGISTRATION"] = "false"
        env["ALLOW_DEMO_SHORTCUT"] = "false"
        env["PYTHONPATH"] = str(Path(__file__).resolve().parent.parent)

        cls.proc = subprocess.Popen(
            [sys.executable, "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", str(cls.port)],
            env=env,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )

        for _ in range(45):
            try:
                st, _ = cls._req("GET", "/api/health")
                if st == 200:
                    return
            except Exception:
                time.sleep(0.15)
        raise RuntimeError("Uvicorn test server failed to start")

    @classmethod
    def tearDownClass(cls):
        if cls.proc:
            cls.proc.terminate()
            cls.proc.wait(timeout=5)
        shutil.rmtree(cls._tmp_dir, ignore_errors=True)

    @classmethod
    def _req(cls, method: str, path: str, body=None, headers=None, raw_bytes=False):
        hdrs: dict[str, str] = {}
        if body is not None:
            hdrs["Content-Type"] = "application/json"
        if headers:
            hdrs.update(headers)
        data = json.dumps(body).encode("utf-8") if body is not None else None
        req = urllib.request.Request(cls.base_url + path, data=data, headers=hdrs, method=method)
        try:
            with urllib.request.urlopen(req, timeout=8) as resp:
                raw = resp.read()
                if raw_bytes:
                    return resp.status, raw, {k.lower(): v for k, v in resp.headers.items()}
                txt = raw.decode("utf-8")
                parsed = json.loads(txt) if txt.startswith("{") or txt.startswith("[") else txt
                return resp.status, parsed
        except urllib.error.HTTPError as e:
            raw = e.read()
            if raw_bytes:
                return e.code, raw, {k.lower(): v for k, v in e.headers.items()}
            txt = raw.decode("utf-8", errors="ignore")
            try:
                parsed = json.loads(txt)
            except Exception:
                parsed = txt
            return e.code, parsed

    @classmethod
    def _req_multipart(cls, path: str, fields: dict[str, str], files: list[tuple[str, str, str, bytes]], headers=None):
        payload, content_type = _encode_multipart(fields, files)
        hdrs = {"Content-Type": content_type}
        if headers:
            hdrs.update(headers)
        req = urllib.request.Request(cls.base_url + path, data=payload, headers=hdrs, method="POST")
        try:
            with urllib.request.urlopen(req, timeout=8) as resp:
                raw = resp.read().decode("utf-8")
                return resp.status, json.loads(raw)
        except urllib.error.HTTPError as e:
            raw = e.read().decode("utf-8", errors="ignore")
            try:
                return e.code, json.loads(raw)
            except Exception:
                return e.code, raw

    def _auth_headers(self, email: str = "demo@aureo.app", password: str = "aureo123") -> dict[str, str]:
        st, body = self._req("POST", "/api/auth/login", {"email": email, "password": password})
        self.assertEqual(st, 200, f"Login failed: {body}")
        return {"Authorization": f"Bearer {body['access_token']}"}

    def test_01_health_and_private_auth_guards(self):
        st, body = self._req("GET", "/api/health")
        self.assertEqual(st, 200)
        self.assertEqual(body["version"], "3.0.0")
        self.assertEqual(body["db_engine"], "sqlite")

        st_me, _ = self._req("GET", "/api/auth/me")
        self.assertEqual(st_me, 401)
        st_demo, _ = self._req("POST", "/api/auth/demo")
        self.assertEqual(st_demo, 403)
        st_reg, _ = self._req("POST", "/api/auth/register", {"email": "x@y.com", "password": "secret123", "name": "Intruder"})
        self.assertEqual(st_reg, 403)

        headers = self._auth_headers()
        st_ok, me = self._req("GET", "/api/auth/me", headers=headers)
        self.assertEqual(st_ok, 200)
        self.assertEqual(me["user"]["name"], "Vinicius Leite")
        self.assertEqual(me["user"]["company_name"], "Vexacode ME")
        self.assertIn("emergency_mode_pf", me["user"])
        self.assertIn("include_pro_labore_in_runway", me["user"])

    def test_02_strict_pf_vs_pj_isolation_and_no_leakage(self):
        headers = self._auth_headers()
        st_pf, pf = self._req("GET", "/api/dashboard?scope=PF", headers=headers)
        self.assertEqual(st_pf, 200)
        self.assertIsNone(pf["pj_dre"])
        self.assertTrue(all(t["cost_center"] == "PF" for t in pf["transactions"]))
        self.assertTrue(all(g["scope"] == "PF" for g in pf["goals"]))
        self.assertTrue(all(a["scope"] == "PF" for a in pf["accounts"]))
        self.assertTrue(all(f["scope"] == "PF" for f in pf["vault_folders"]))
        self.assertTrue(all(d["scope"] == "PF" for d in pf["vault_documents"]))
        # Nenhuma despesa/receita PF deve vir marcada como dedutivel ME
        self.assertTrue(all(not t["is_deductible_me"] for t in pf["transactions"]))
        if pf["cashflow"].get("next_action"):
            self.assertIn(pf["cashflow"]["next_action"]["tx_type"], ("expense", "income"))

        st_pj, pj = self._req("GET", "/api/dashboard?scope=PJ_ME", headers=headers)
        self.assertEqual(st_pj, 200)
        self.assertIsNotNone(pj["pj_dre"])
        self.assertTrue(all(t["cost_center"] == "PJ_ME" for t in pj["transactions"]))
        self.assertTrue(all(g["scope"] == "PJ_ME" for g in pj["goals"]))
        self.assertTrue(all(f["scope"] == "PJ_ME" for f in pj["vault_folders"]))
        self.assertTrue(all(d["scope"] == "PJ_ME" for d in pj["vault_documents"]))
        # Receitas PJ nunca sao dedutiveis e DRE nao duplica DAS ja agendado
        self.assertTrue(all(not (t["tx_type"] == "income" and t["is_deductible_me"]) for t in pj["transactions"]))
        self.assertIn("das_already_scheduled_or_paid", pj["pj_dre"])
        self.assertIn("additional_tax_reserve_needed", pj["pj_dre"])
        # PJ nao retorna investimentos estaticos falsos
        self.assertFalse(pj["bento"].get("has_investments", False))
        self.assertEqual(len(pj["bento"].get("crypto", [])), 0)

    def test_03_card_closing_day_installment_cents_and_partial_pay_refund(self):
        # Valida ciclo de fechamento e divisão em centavos exatos
        d1, m1 = compute_card_due_date("2026-08-03", closing_day=5, due_day=12)
        d2, m2 = compute_card_due_date("2026-08-06", closing_day=5, due_day=12)
        d3, m3 = compute_card_due_date("2026-08-22", closing_day=20, due_day=3)
        self.assertEqual((d1.isoformat(), m1), ("2026-08-12", "2026-08"))
        self.assertEqual((d2.isoformat(), m2), ("2026-09-12", "2026-09"))
        self.assertEqual((d3.isoformat(), m3), ("2026-10-03", "2026-10"))

        parcels = split_installments_cents(100.00, 3)
        self.assertEqual(parcels, [33.33, 33.33, 33.34])
        self.assertAlmostEqual(sum(parcels), 100.00, places=2)

        headers = self._auth_headers()
        st_c, c_body = self._req(
            "POST",
            "/api/credit-cards",
            {"scope": "PF", "name": "C6 Carbon", "brand": "Mastercard", "closing_day": 5, "due_day": 12, "credit_limit": 25000.0},
            headers=headers,
        )
        self.assertEqual(st_c, 201)
        card_id = c_body["card"]["id"]

        # Compra no dia 10 (após fechamento dia 5 de 2026-06) -> fatura deve cair em 2026-07-12!
        st_tx, tx_body = self._req(
            "POST",
            "/api/transactions",
            {
                "description": "Equipamento Foto",
                "amount": 1000.00,
                "tx_type": "expense",
                "category": "Equipamentos",
                "cost_center": "PF",
                "payment_method": "cartao_credito",
                "credit_card_id": card_id,
                "installment_total": 1,
                "occurred_on": "2026-06-10",
            },
            headers=headers,
        )
        self.assertEqual(st_tx, 201)
        self.assertEqual(tx_body["transaction"]["card_statement_month"], "2026-07")
        self.assertEqual(tx_body["transaction"]["due_date"], "2026-07-12")

        # Saldo antes de pagar fatura
        _, acc_before = self._req("GET", "/api/accounts?scope=PF", headers=headers)
        chk_before = next(a["balance"] for a in acc_before["items"] if a["account_type"] == "checking")

        # Pagamento parcial de R$ 400,00 -> resta R$ 600,00 sem duplicar despesa
        st_part, part_res = self._req(
            "POST",
            f"/api/credit-cards/{card_id}/pay-statement",
            {"month": "2026-07", "amount": 400.0},
            headers=headers,
        )
        self.assertEqual(st_part, 200)
        self.assertAlmostEqual(part_res["paid_amount"], 400.0, places=2)
        self.assertAlmostEqual(part_res["remaining_amount"], 600.0, places=2)

        _, acc_after_part = self._req("GET", "/api/accounts?scope=PF", headers=headers)
        chk_after_part = next(a["balance"] for a in acc_after_part["items"] if a["account_type"] == "checking")
        self.assertAlmostEqual(chk_before - chk_after_part, 400.0, places=2)

        # Estorno da parcela paga -> saldo volta integralmente para chk_before e itens voltam a pendente
        st_ref, ref_res = self._req(
            "POST",
            f"/api/credit-cards/{card_id}/refund-statement",
            {"month": "2026-07"},
            headers=headers,
        )
        self.assertEqual(st_ref, 200)
        self.assertAlmostEqual(ref_res["refunded_amount"], 400.0, places=2)
        _, acc_after_ref = self._req("GET", "/api/accounts?scope=PF", headers=headers)
        chk_after_ref = next(a["balance"] for a in acc_after_ref["items"] if a["account_type"] == "checking")
        self.assertAlmostEqual(chk_after_ref, chk_before, places=2)

    def test_04_atomic_pj_to_pf_transfer_and_cascade_delete(self):
        headers = self._auth_headers()
        _, accs_before = self._req("GET", "/api/accounts", headers=headers)
        pj_before = next(a["balance"] for a in accs_before["items"] if a["scope"] == "PJ_ME")
        pf_before = next(a["balance"] for a in accs_before["items"] if a["scope"] == "PF" and a["account_type"] == "checking")

        st_tr, tr = self._req(
            "POST",
            "/api/transactions/transfer-pj-to-pf",
            {"amount": 1500.0, "transfer_type": "distribuicao_lucros", "occurred_on": "2026-12-10"},
            headers=headers,
        )
        self.assertEqual(st_tr, 201)
        self.assertIsNotNone(tr["transfer_group_id"])
        self.assertEqual(tr["pj_transaction"]["transfer_group_id"], tr["pf_transaction"]["transfer_group_id"])

        _, accs_mid = self._req("GET", "/api/accounts", headers=headers)
        pj_mid = next(a["balance"] for a in accs_mid["items"] if a["scope"] == "PJ_ME")
        pf_mid = next(a["balance"] for a in accs_mid["items"] if a["scope"] == "PF" and a["account_type"] == "checking")
        self.assertAlmostEqual(pj_before - pj_mid, 1500.0, places=2)
        self.assertAlmostEqual(pf_mid - pf_before, 1500.0, places=2)

        # Excluir um lado com cascade_transfer=true reverte ambos os lados e saldos atomicamente
        st_del, del_body = self._req("DELETE", f"/api/transactions/{tr['pj_transaction']['id']}?cascade_transfer=true", headers=headers)
        self.assertEqual(st_del, 200)
        self.assertEqual(len(del_body["deleted_ids"]), 2)

        _, accs_after = self._req("GET", "/api/accounts", headers=headers)
        pj_after = next(a["balance"] for a in accs_after["items"] if a["scope"] == "PJ_ME")
        pf_after = next(a["balance"] for a in accs_after["items"] if a["scope"] == "PF" and a["account_type"] == "checking")
        self.assertAlmostEqual(pj_after, pj_before, places=2)
        self.assertAlmostEqual(pf_after, pf_before, places=2)

    def test_05_recurring_february_idempotency_and_series_edit(self):
        headers = self._auth_headers()
        # Cria despesa fixa recorrente no dia 31
        st_rec, _ = self._req(
            "POST",
            "/api/transactions",
            {
                "description": "Seguro Residencial Fixo",
                "amount": 220.0,
                "tx_type": "expense",
                "category": "Moradia",
                "cost_center": "PF",
                "is_fixed": True,
                "is_recurring": True,
                "recurrence_day": 31,
                "status": "paid",
                "occurred_on": "2026-01-31",
                "due_date": "2026-01-31",
            },
            headers=headers,
        )
        self.assertEqual(st_rec, 201)

        # Gera para Fevereiro (28 dias) e confere clamp + idempotência
        st_feb1, feb1 = self._req(
            "POST",
            "/api/transactions/generate-recurring",
            {"scope": "PF", "target_month": "2026-02"},
            headers=headers,
        )
        self.assertEqual(st_feb1, 200)
        feb_item = next((i for i in feb1["items"] if i["description"] == "Seguro Residencial Fixo"), None)
        self.assertIsNotNone(feb_item)
        self.assertEqual(feb_item["due_date"], "2026-02-28")

        st_feb2, feb2 = self._req(
            "POST",
            "/api/transactions/generate-recurring",
            {"scope": "PF", "target_month": "2026-02"},
            headers=headers,
        )
        self.assertEqual(st_feb2, 200)
        self.assertEqual(feb2["created_count"], 0)

        # Edição em série futura: gera Março e edita Fevereiro com apply_to_series=True -> Março atualiza e Janeiro (paid) fica intacto
        self._req("POST", "/api/transactions/generate-recurring", {"scope": "PF", "target_month": "2026-03"}, headers=headers)
        st_upd, upd = self._req(
            "PATCH",
            f"/api/transactions/{feb_item['id']}",
            {"amount": 265.0, "apply_to_series": True},
            headers=headers,
        )
        self.assertEqual(st_upd, 200)
        self.assertGreaterEqual(upd["series_updated"], 1)

        _, tx_list = self._req("GET", "/api/transactions?cost_center=PF&q=Seguro%20Residencial", headers=headers)
        by_month = {str(t["due_date"])[:7]: t for t in tx_list["items"]}
        self.assertAlmostEqual(by_month["2026-01"]["amount"], 220.0, places=2)
        self.assertAlmostEqual(by_month["2026-02"]["amount"], 265.0, places=2)
        self.assertAlmostEqual(by_month["2026-03"]["amount"], 265.0, places=2)

    def test_06_budgets_fixed_no_extrapolation_and_fator_r(self):
        # Valida que despesas fixas não são multiplicadas pelo inverso dos dias decorridos
        budgets_res = calc_category_budgets(
            transactions=[
                {
                    "tx_type": "expense",
                    "cost_center": "PF",
                    "category": "Moradia",
                    "amount": 3200.0,
                    "is_fixed": True,
                    "is_recurring": True,
                    "due_date": "2026-06-05",
                    "occurred_on": "2026-06-05",
                    "status": "paid",
                }
            ],
            budgets=[{"id": "b1", "scope": "PF", "category": "Moradia", "monthly_limit": 3500.0}],
            month="2026-06",
            scope="PF",
        )
        moradia = budgets_res["items"][0]
        self.assertTrue(moradia["is_fixed_heavy"])
        self.assertAlmostEqual(moradia["projected_month_end"], 3200.0, places=2)

        # Fator R abaixo/acima de 28% + comparação Anexo III vs Atual
        e3 = calc_effective_rate(180000, "III")
        e5 = calc_effective_rate(180000, "V")
        self.assertAlmostEqual(e3["effective_rate_pct"], 6.0, places=2)
        self.assertAlmostEqual(e5["effective_rate_pct"], 15.5, places=2)

        headers = self._auth_headers()
        st, fr = self._req("GET", "/api/me/fator-r", headers=headers)
        self.assertEqual(st, 200)
        self.assertEqual(fr["current_annex"], "V")
        self.assertIn("current_actual", fr["comparison"])
        self.assertIn("disclaimer", fr)

        st_sim, sim = self._req("POST", "/api/me/fator-r/simulate", {"simulated_pro_labore": fr["min_pro_labore_this_month"]}, headers=headers)
        self.assertEqual(st_sim, 200)
        self.assertEqual(sim["current_annex"], "III")
        self.assertGreaterEqual(sim["fator_r_pct"], 28.0)

    def test_07_goals_contribute_reconciliation_and_cashflow_continuity(self):
        headers = self._auth_headers()
        _, accs_before = self._req("GET", "/api/accounts?scope=PF", headers=headers)
        chk_acc = next(a for a in accs_before["items"] if a["account_type"] == "checking")

        # Cria meta externa e meta reservada em conta
        st_g, g_body = self._req(
            "POST",
            "/api/goals",
            {
                "scope": "PF",
                "name": "Reserva Teste V3",
                "category": "reserva",
                "target_amount": 10000.0,
                "current_amount": 1000.0,
                "monthly_contribution": 500.0,
                "funding_mode": "reserved",
                "linked_account_id": chk_acc["id"],
            },
            headers=headers,
        )
        self.assertEqual(st_g, 201)
        gid = g_body["goal"]["id"]

        # Aporte como transferência debita conta e soma na meta
        st_c1, c1 = self._req(
            "POST",
            f"/api/goals/{gid}/contribute",
            {"amount": 500.0, "entry_type": "transfer", "account_id": chk_acc["id"]},
            headers=headers,
        )
        self.assertEqual(st_c1, 200)
        self.assertAlmostEqual(c1["goal"]["current_amount"], 1500.0, places=2)

        _, accs_after_t = self._req("GET", "/api/accounts?scope=PF", headers=headers)
        chk_after_t = next(a["balance"] for a in accs_after_t["items"] if a["id"] == chk_acc["id"])
        self.assertAlmostEqual(chk_acc["balance"] - chk_after_t, 500.0, places=2)

        # Aporte externo soma na meta SEM alterar conta
        st_c2, c2 = self._req(
            "POST",
            f"/api/goals/{gid}/contribute",
            {"amount": 300.0, "entry_type": "external"},
            headers=headers,
        )
        self.assertEqual(st_c2, 200)
        self.assertAlmostEqual(c2["goal"]["current_amount"], 1800.0, places=2)
        _, accs_after_e = self._req("GET", "/api/accounts?scope=PF", headers=headers)
        chk_after_e = next(a["balance"] for a in accs_after_e["items"] if a["id"] == chk_acc["id"])
        self.assertAlmostEqual(chk_after_e, chk_after_t, places=2)

        # Modo da reserva por meses vs manual
        st_pref, pref = self._req("PATCH", "/api/profile/settings", {"emergency_mode_pf": "manual"}, headers=headers)
        self.assertEqual(st_pref, 200)
        self.assertEqual(pref["user"]["emergency_mode_pf"], "manual")

        # Continuidade mensal de caixa (Mês 1 end == Mês 2 opening)
        _, d1 = self._req("GET", "/api/dashboard?scope=PF&month=2026-10", headers=headers)
        _, d2 = self._req("GET", "/api/dashboard?scope=PF&month=2026-11", headers=headers)
        self.assertAlmostEqual(d1["cashflow"]["projected_end_balance"], d2["cashflow"]["opening_balance"], places=2)

        self._req("DELETE", f"/api/goals/{gid}", headers=headers)

    def test_08_vault_custom_folders_and_real_binary_upload_download_delete(self):
        headers = self._auth_headers()
        # Cria pasta customizada diferenciada
        st_f, f_body = self._req(
            "POST",
            "/api/vault/folders",
            {
                "scope": "PJ_ME",
                "name": "Contratos VIP 2026",
                "description": "Contratos anuais assinados",
                "badge_tag": "Contratos",
                "art_preset": "ember",
                "custom_colors": "#E8FF1F,#A3E635,#18181B",
                "art_style": "streak",
                "seed": 42,
                "label_placement": "top-left",
            },
            headers=headers,
        )
        self.assertEqual(st_f, 201)
        folder_id = f_body["folder"]["id"]
        self.assertEqual(f_body["folder"]["scope"], "PJ_ME")

        # Upload de PDF real multipart
        fake_pdf = b"%PDF-1.4\n1 0 obj <<>> endobj\ntrailer <<>>\n%%EOF\n"
        st_up, up_body = self._req_multipart(
            "/api/vault/documents/upload",
            fields={
                "scope": "PJ_ME",
                "folder_id": folder_id,
                "name": "Contrato Cliente Alfa PDF",
                "doc_type": "contrato",
                "competence": "2026-12",
                "amount": "12500,50",
            },
            files=[("file", "contrato-alfa.pdf", "application/pdf", fake_pdf)],
            headers=headers,
        )
        self.assertEqual(st_up, 201)
        doc_id = up_body["document"]["id"]
        self.assertTrue(up_body["document"]["has_file"])
        self.assertEqual(up_body["document"]["folder_id"], folder_id)
        self.assertEqual(up_body["document"]["file_name"], "contrato-alfa.pdf")

        # Extensão proibida deve retornar 400
        st_bad, _ = self._req_multipart(
            "/api/vault/documents/upload",
            fields={"scope": "PJ_ME", "folder_id": folder_id, "name": "Script malicioso"},
            files=[("file", "payload.sh", "text/x-shellscript", b"#!/bin/sh\n")],
            headers=headers,
        )
        self.assertEqual(st_bad, 400)

        # Download autenticado retorna os bytes exatos
        st_dl, dl_bytes, dl_hdrs = self._req("GET", f"/api/vault/documents/{doc_id}/file?download=true", headers=headers, raw_bytes=True)
        self.assertEqual(st_dl, 200)
        self.assertEqual(dl_bytes, fake_pdf)
        self.assertIn("application/pdf", dl_hdrs.get("content-type", ""))

        # Garante que dashboard PJ reflete has_file=True e pasta/doc PJ não vaza no filtro PF
        _, pj_dash = self._req("GET", "/api/dashboard?scope=PJ_ME", headers=headers)
        uploaded_in_dash = next((d for d in pj_dash["vault_documents"] if d["id"] == doc_id), None)
        self.assertIsNotNone(uploaded_in_dash)
        self.assertTrue(uploaded_in_dash["has_file"])

        _, pf_docs = self._req("GET", "/api/vault/documents?scope=PF", headers=headers)
        self.assertFalse(any(d["id"] == doc_id for d in pf_docs["items"]))

        # Excluir documento deve apagar também arquivo físico do disco
        saved_files = list(self._vault_dir.rglob(f"{doc_id}.pdf"))
        self.assertEqual(len(saved_files), 1)
        st_del, _ = self._req("DELETE", f"/api/vault/documents/{doc_id}", headers=headers)
        self.assertEqual(st_del, 200)
        self.assertFalse(saved_files[0].exists())

        # Excluir pasta customizada
        st_df, _ = self._req("DELETE", f"/api/vault/folders/{folder_id}", headers=headers)
        self.assertEqual(st_df, 200)

    def test_09_ofx_csv_import_and_deduplication(self):
        headers = self._auth_headers()
        csv_content = (
            "Data;Descrição;Valor;Tipo;FITID\n"
            "05/12/2026;Padaria Central Importada;-38,90;Debito;FIT-101\n"
            "06/12/2026;Honorários Projeto X;4200,00;Credito;FIT-102\n"
        ).encode("utf-8")

        st_p1, p1 = self._req_multipart(
            "/api/imports/parse",
            fields={"scope": "PF"},
            files=[("file", "extrato-dez.csv", "text/csv", csv_content)],
            headers=headers,
        )
        self.assertEqual(st_p1, 200)
        self.assertEqual(p1["format"], "CSV")
        self.assertEqual(p1["total_parsed"], 2)
        self.assertEqual(p1["ready_count"], 2)
        self.assertEqual(p1["rows"][0]["tx_type"], "expense")
        self.assertEqual(p1["rows"][1]["tx_type"], "income")

        st_c1, c1 = self._req("POST", "/api/imports/commit", {"scope": "PF", "rows": p1["rows"]}, headers=headers)
        self.assertEqual(st_c1, 201)
        self.assertEqual(c1["imported_count"], 2)

        # Reimportar o mesmo CSV deve detectar 2 duplicatas
        st_p2, p2 = self._req_multipart(
            "/api/imports/parse",
            fields={"scope": "PF"},
            files=[("file", "extrato-dez.csv", "text/csv", csv_content)],
            headers=headers,
        )
        self.assertEqual(st_p2, 200)
        self.assertEqual(p2["duplicate_count"], 2)
        self.assertEqual(p2["ready_count"], 0)

    def test_10_offline_sync_n8n_export_and_v1_migration(self):
        headers = self._auth_headers()
        mut_id = "offline-v3-mut-001"
        batch_payload = {
            "mutations": [
                {
                    "client_mutation_id": mut_id,
                    "method": "POST",
                    "path": "/api/transactions",
                    "entity_type": "transaction",
                    "payload": {
                        "description": "Café offline V3",
                        "amount": 42.50,
                        "tx_type": "expense",
                        "category": "Alimentação",
                        "cost_center": "PF",
                        "status": "paid",
                    },
                }
            ]
        }
        st1, b1 = self._req("POST", "/api/sync/batch", batch_payload, headers=headers)
        self.assertEqual(st1, 200)
        self.assertEqual(b1["results"][0]["status"], "applied")

        st2, b2 = self._req("POST", "/api/sync/batch", batch_payload, headers=headers)
        self.assertEqual(st2, 200)
        self.assertEqual(b2["results"][0]["status"], "already_synced")

        st_wh, wh = self._req(
            "POST",
            "/api/webhooks/n8n/transaction",
            {"user_email": "demo@aureo.app", "raw_text": "Supermercado pão 155,00 pix PF"},
            headers={"X-Aureo-Webhook-Secret": "test-n8n-secret"},
        )
        self.assertEqual(st_wh, 200)
        self.assertEqual(wh["transaction"]["cost_center"], "PF")

        # Backup JSON
        st_exp, exp = self._req("GET", "/api/profile/export", headers=headers)
        self.assertEqual(st_exp, 200)
        self.assertIn("vault_folders", exp)
        self.assertIn("account_adjustments", exp)

        # Simula atualização de banco V1/V2 -> V3 em SQLite
        v1_db_path = str(Path(self._tmp_dir) / "v1_upgrade_test.db")
        conn = sqlite3.connect(v1_db_path)
        conn.executescript(
            """
            CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL, password_hash TEXT NOT NULL, company_name TEXT, cnpj TEXT, tax_regime TEXT, monthly_income_target REAL, avatar_url TEXT, created_at TEXT NOT NULL);
            CREATE TABLE accounts (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, name TEXT NOT NULL, account_type TEXT NOT NULL, balance REAL NOT NULL, currency TEXT NOT NULL, updated_at TEXT NOT NULL);
            CREATE TABLE transactions (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, account_id TEXT, client_mutation_id TEXT, description TEXT NOT NULL, amount REAL NOT NULL, tx_type TEXT NOT NULL, category TEXT NOT NULL, subcategory TEXT, cost_center TEXT NOT NULL, payment_method TEXT, is_fixed INTEGER, is_recurring INTEGER, recurrence_day INTEGER, is_deductible_me INTEGER, source TEXT NOT NULL, ai_confidence REAL, ai_rationale TEXT, ai_raw TEXT, occurred_on TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT);
            CREATE TABLE me_monthly_records (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, competence_month TEXT NOT NULL, gross_revenue REAL, pro_labore REAL, payroll_employees REAL, payroll_charges REAL, das_paid REAL, notes TEXT, updated_at TEXT NOT NULL);
            CREATE TABLE goals (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, name TEXT NOT NULL, category TEXT NOT NULL, target_amount REAL NOT NULL, current_amount REAL NOT NULL, monthly_contribution REAL NOT NULL, annual_yield_rate REAL NOT NULL, target_date TEXT, priority INTEGER NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
            CREATE TABLE balance_snapshots (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, snapshot_date TEXT NOT NULL, fiat REAL, stocks REAL, crypto REAL, UNIQUE (user_id, snapshot_date));
            CREATE TABLE vault_documents (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, folder_key TEXT NOT NULL, name TEXT NOT NULL, meta TEXT, amount REAL, competence TEXT, transaction_id TEXT, created_at TEXT NOT NULL);
            CREATE TABLE sync_log (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, client_mutation_id TEXT UNIQUE NOT NULL, entity_type TEXT NOT NULL, operation TEXT NOT NULL, entity_id TEXT, status TEXT NOT NULL, processed_at TEXT NOT NULL);
            """
        )
        conn.execute(
            "INSERT INTO users (id, email, name, password_hash, company_name, cnpj, tax_regime, monthly_income_target, avatar_url, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            ("legacy-u1", "demo@aureo.app", "Marina Costa", "hash", "Costa Studio Digital ME", "42.819.340/0001-12", "simples_anexo_v_fator_r", 13200.0, "", "2025-01-01T00:00:00Z"),
        )
        conn.execute(
            "INSERT INTO transactions (id, user_id, description, amount, tx_type, category, subcategory, cost_center, source, occurred_on, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            ("legacy-t1", "legacy-u1", "Pró-labore ME", 5400.0, "income", "Pró-Labore", "Retirada Sócia", "PF", "manual", "2025-01-05", "2025-01-05T00:00:00Z", "2025-01-05T00:00:00Z"),
        )
        conn.commit()
        conn.close()
        upgraded = Database(database_url="", sqlite_path=v1_db_path)
        folders = upgraded.fetchall("SELECT * FROM vault_folders")
        self.assertGreaterEqual(len(folders), 6)
        migrated_user = upgraded.fetchone("SELECT name, company_name FROM users WHERE id = %s", ("legacy-u1",))
        self.assertEqual(migrated_user["name"], "Vinicius Leite")
        self.assertEqual(migrated_user["company_name"], "Vexacode ME")
        migrated_tx = upgraded.fetchone("SELECT subcategory FROM transactions WHERE id = %s", ("legacy-t1",))
        self.assertEqual(migrated_tx["subcategory"], "Retirada Sócio")

    def test_11_account_adjustment_audit_and_reset_demo_mode(self):
        headers = self._auth_headers()
        _, accs = self._req("GET", "/api/accounts?scope=PF", headers=headers)
        acc = accs["items"][0]

        st_adj, adj_body = self._req(
            "PATCH",
            f"/api/accounts/{acc['id']}",
            {"balance": 9999.0, "adjustment_reason": "Conferência extrato auditoria"},
            headers=headers,
        )
        self.assertEqual(st_adj, 200)
        self.assertAlmostEqual(adj_body["account"]["balance"], 9999.0, places=2)

        _, dash_after = self._req("GET", "/api/dashboard?scope=PF", headers=headers)
        self.assertTrue(any(a["reason"] == "Conferência extrato auditoria" for a in dash_after["account_adjustments"]))

        st_rst, rst = self._req("POST", "/api/profile/reset-sample-data", {"confirm_text": "ZERAR"}, headers=headers)
        self.assertEqual(st_rst, 200)
        self.assertFalse(rst["is_demo_mode"])

        _, pf_after = self._req("GET", "/api/dashboard?scope=PF", headers=headers)
        self.assertFalse(pf_after["is_demo_mode"])
        self.assertEqual(len(pf_after["transactions"]), 0)
        self.assertEqual(pf_after["accounts"][0]["balance"], 0.0)
        # Pastas padrão continuam prontas mesmo após zerar base de exemplo
        self.assertGreaterEqual(len(pf_after["vault_folders"]), 3)


if __name__ == "__main__":
    unittest.main()
