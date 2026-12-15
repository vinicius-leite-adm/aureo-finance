import json
import os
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
from app.services.fator_r import calc_effective_rate


def _find_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


class AureoApiV2Tests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls._tmp_dir = tempfile.mkdtemp(prefix="aureo_v2_test_")
        cls.port = _find_free_port()
        cls.base_url = f"http://127.0.0.1:{cls.port}"

        env = os.environ.copy()
        env["SQLITE_PATH"] = str(Path(cls._tmp_dir) / "test_aureo_v2.db")
        env["DATABASE_URL"] = ""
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

        for _ in range(40):
            try:
                status, _ = cls._req("GET", "/api/health")
                if status == 200:
                    return
            except Exception:
                time.sleep(0.15)
        raise RuntimeError("Uvicorn test server failed to start")

    @classmethod
    def tearDownClass(cls):
        if cls.proc:
            cls.proc.terminate()
            cls.proc.wait(timeout=5)

    @classmethod
    def _req(cls, method: str, path: str, body=None, headers=None):
        hdrs = {"Content-Type": "application/json"}
        if headers:
            hdrs.update(headers)
        data = json.dumps(body).encode("utf-8") if body is not None else None
        req = urllib.request.Request(cls.base_url + path, data=data, headers=hdrs, method=method)
        try:
            with urllib.request.urlopen(req, timeout=5) as resp:
                raw = resp.read().decode("utf-8")
                return resp.status, (json.loads(raw) if raw.startswith("{") or raw.startswith("[") else raw)
        except urllib.error.HTTPError as e:
            raw = e.read().decode("utf-8")
            try:
                parsed = json.loads(raw)
            except Exception:
                parsed = raw
            return e.code, parsed

    def _auth_headers(self, email: str = "demo@aureo.app", password: str = "aureo123") -> dict[str, str]:
        status, body = self._req("POST", "/api/auth/login", {"email": email, "password": password})
        self.assertEqual(status, 200, f"Login failed: {body}")
        return {"Authorization": f"Bearer {body['access_token']}"}

    def test_01_health_and_private_auth_guards(self):
        st, body = self._req("GET", "/api/health")
        self.assertEqual(st, 200)
        self.assertEqual(body["version"], "2.0.0")
        self.assertEqual(body["db_engine"], "sqlite")

        st_me, _ = self._req("GET", "/api/auth/me")
        self.assertEqual(st_me, 401)

        # Public registration and 1-click demo shortcut must be disabled by default
        st_demo, _ = self._req("POST", "/api/auth/demo")
        self.assertEqual(st_demo, 403)

        st_reg, _ = self._req(
            "POST",
            "/api/auth/register",
            {"email": "intruder@aureo.app", "password": "segura123", "name": "Intruder"},
        )
        self.assertEqual(st_reg, 403)

        # Normal password login still works
        headers = self._auth_headers()
        st_me2, me_body = self._req("GET", "/api/auth/me", headers=headers)
        self.assertEqual(st_me2, 200)
        self.assertIn("emergency_months_pf", me_body["user"])

    def test_02_strict_pf_vs_pj_isolation_and_pj_dre(self):
        headers = self._auth_headers()

        st_pf, pf = self._req("GET", "/api/dashboard?scope=PF", headers=headers)
        self.assertEqual(st_pf, 200)
        self.assertEqual(pf["scope"], "PF")
        self.assertIsNone(pf["pj_dre"])
        self.assertTrue(all(t["cost_center"] == "PF" for t in pf["transactions"]))
        self.assertTrue(all(g["scope"] == "PF" for g in pf["goals"]))
        self.assertTrue(all(a["scope"] == "PF" for a in pf["accounts"]))
        self.assertGreater(pf["emergency_fund"]["months_covered"], 0)
        self.assertGreaterEqual(len(pf["cashflow"]["daily_series"]), 28)

        st_pj, pj = self._req("GET", "/api/dashboard?scope=PJ_ME", headers=headers)
        self.assertEqual(st_pj, 200)
        self.assertEqual(pj["scope"], "PJ_ME")
        self.assertIsNotNone(pj["pj_dre"])
        self.assertGreater(pj["pj_dre"]["gross_revenue"], 0)
        self.assertGreater(pj["pj_dre"]["das_provision"], 0)
        self.assertTrue(all(t["cost_center"] == "PJ_ME" for t in pj["transactions"]))
        self.assertTrue(all(g["scope"] == "PJ_ME" for g in pj["goals"]))
        self.assertTrue(all(a["scope"] == "PJ_ME" for a in pj["accounts"]))

    def test_03_fator_r_and_commitment_and_projection(self):
        e3 = calc_effective_rate(180000, "III")
        e5 = calc_effective_rate(180000, "V")
        self.assertAlmostEqual(e3["effective_rate_pct"], 6.0, places=2)
        self.assertAlmostEqual(e5["effective_rate_pct"], 15.5, places=2)

        headers = self._auth_headers()
        st, base = self._req("GET", "/api/me/fator-r", headers=headers)
        self.assertEqual(st, 200)
        self.assertEqual(base["current_annex"], "V")

        st_sim, sim = self._req(
            "POST",
            "/api/me/fator-r/simulate",
            {"simulated_pro_labore": base["min_pro_labore_this_month"]},
            headers=headers,
        )
        self.assertEqual(st_sim, 200)
        self.assertEqual(sim["current_annex"], "III")
        self.assertGreaterEqual(sim["fator_r_pct"], 28.0)

        st_cm, cm = self._req("GET", "/api/analytics/commitment?scope=PF", headers=headers)
        self.assertEqual(st_cm, 200)
        self.assertEqual(cm["scope"], "PF")
        self.assertGreater(cm["commitment_pct"], 0)

        _, rp1 = self._req("GET", "/api/analytics/projection?scope=PF&months=12", headers=headers)
        _, rp2 = self._req(
            "GET",
            "/api/analytics/projection?scope=PF&months=12&expense_reduction_pct=25&extra_contribution=1500",
            headers=headers,
        )
        self.assertEqual(len(rp1["series"]), 12)
        self.assertGreater(rp2["series"][-1]["projected_goals_balance"], rp1["series"][-1]["projected_goals_balance"])

    def test_04_cashflow_cards_installments_and_pay_statement(self):
        headers = self._auth_headers()

        # Create PF credit card
        st_c, card_body = self._req(
            "POST",
            "/api/credit-cards",
            {
                "scope": "PF",
                "name": "XP Visa Infinite",
                "brand": "Visa",
                "closing_day": 5,
                "due_day": 12,
                "credit_limit": 20000.0,
            },
            headers=headers,
        )
        self.assertEqual(st_c, 201)
        card_id = card_body["card"]["id"]

        # Create 4x installment expense on card starting current month
        ym_curr = time.strftime("%Y-%m")
        due_date = f"{ym_curr}-12"
        st_tx, _ = self._req(
            "POST",
            "/api/transactions",
            {
                "description": "Notebook Viagem",
                "amount": 1200.00,
                "tx_type": "expense",
                "category": "Equipamentos",
                "cost_center": "PF",
                "payment_method": "cartao_credito",
                "credit_card_id": card_id,
                "installment_total": 4,
                "status": "pending",
                "due_date": due_date,
                "occurred_on": due_date,
            },
            headers=headers,
        )
        self.assertEqual(st_tx, 201)

        # Verify statement in dashboard for current month shows 300.00 pending
        _, dash = self._req("GET", f"/api/dashboard?scope=PF&month={ym_curr}", headers=headers)
        card_sum = next(cs for cs in dash["cashflow"]["cards_summary"] if cs["card"]["id"] == card_id)
        self.assertAlmostEqual(card_sum["statement_pending"], 300.0, places=2)

        # Pay statement
        st_pay, pay_res = self._req(
            "POST",
            f"/api/credit-cards/{card_id}/pay-statement",
            {"month": ym_curr},
            headers=headers,
        )
        self.assertEqual(st_pay, 200)
        self.assertAlmostEqual(pay_res["paid_amount"], 300.0, places=2)

    def test_05_budgets_custom_goals_and_pj_to_pf_transfer(self):
        headers = self._auth_headers()

        # Budget upsert
        st_b, _ = self._req(
            "PUT",
            "/api/budgets",
            {"scope": "PF", "category": "Educação", "monthly_limit": 800.0},
            headers=headers,
        )
        self.assertEqual(st_b, 200)

        # Custom Goal with image data URL
        st_g, g_body = self._req(
            "POST",
            "/api/goals",
            {
                "scope": "PF",
                "is_emergency_fund": False,
                "name": "Viagem Japão",
                "category": "viagem",
                "target_amount": 30000.0,
                "current_amount": 5000.0,
                "monthly_contribution": 2000.0,
                "image_url": "data:image/jpeg;base64,/9j/4AAQSkZJRg==",
                "accent_color": "#A9B2FF",
                "notes": "Tóquio + Kyoto na primavera",
            },
            headers=headers,
        )
        self.assertEqual(st_g, 201)
        gid = g_body["goal"]["id"]
        self.assertIn("data:image/jpeg", g_body["goal"]["image_url"])

        # PJ -> PF transfer
        st_tr, tr_body = self._req(
            "POST",
            "/api/transactions/transfer-pj-to-pf",
            {"amount": 2500.0, "transfer_type": "distribuicao_lucros"},
            headers=headers,
        )
        self.assertEqual(st_tr, 201)
        self.assertEqual(tr_body["pj_transaction"]["cost_center"], "PJ_ME")
        self.assertEqual(tr_body["pf_transaction"]["cost_center"], "PF")

        # Cleanup goal
        st_del, _ = self._req("DELETE", f"/api/goals/{gid}", headers=headers)
        self.assertEqual(st_del, 200)

    def test_06_offline_sync_and_n8n_webhook_and_v1_migration(self):
        headers = self._auth_headers()
        mut_id = "offline-v2-mut-001"
        batch_payload = {
            "mutations": [
                {
                    "client_mutation_id": mut_id,
                    "method": "POST",
                    "path": "/api/transactions",
                    "entity_type": "transaction",
                    "payload": {
                        "description": "Café offline",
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

        # n8n webhook accepts X-Aureo-Webhook-Secret and routes PF receipt to recibos_pf
        st_wh, wh = self._req(
            "POST",
            "/api/webhooks/n8n/transaction",
            {"user_email": "demo@aureo.app", "raw_text": "Supermercado pão 155,00 pix PF"},
            headers={"X-Aureo-Webhook-Secret": "test-n8n-secret"},
        )
        self.assertEqual(st_wh, 200)
        self.assertEqual(wh["transaction"]["cost_center"], "PF")

        # Simulate upgrading an existing V1 SQLite database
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
        conn.close()
        upgraded = Database(database_url="", sqlite_path=v1_db_path)
        pj_cards = upgraded.fetchall("SELECT * FROM credit_cards")
        self.assertGreaterEqual(len(pj_cards), 2)

    def test_07_credentials_update_and_reset_sample_data(self):
        headers = self._auth_headers()
        st_up, up_body = self._req(
            "PUT",
            "/api/auth/credentials",
            {
                "current_password": "aureo123",
                "new_email": "vinileite@vexacode.com.br",
                "new_password": "novaSenhaSegura2026",
                "name": "Vinicius Leite",
            },
            headers=headers,
        )
        self.assertEqual(st_up, 200)
        self.assertEqual(up_body["user"]["email"], "vinileite@vexacode.com.br")

        new_headers = {"Authorization": f"Bearer {up_body['access_token']}"}
        st_rst, rst_body = self._req(
            "POST",
            "/api/profile/reset-sample-data",
            {"confirm_text": "ZERAR"},
            headers=new_headers,
        )
        self.assertEqual(st_rst, 200)
        self.assertTrue(rst_body["ok"])

        _, pf_after = self._req("GET", "/api/dashboard?scope=PF", headers=new_headers)
        self.assertEqual(len(pf_after["transactions"]), 0)
        self.assertEqual(len(pf_after["accounts"]), 1)
        self.assertEqual(pf_after["accounts"][0]["balance"], 0.0)


if __name__ == "__main__":
    unittest.main()
