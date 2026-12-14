import json
import os
import socket
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.error
import urllib.request
from pathlib import Path

from app.services.fator_r import calc_effective_rate


def _find_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


class AureoApiTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls._tmp_dir = tempfile.mkdtemp(prefix="aureo_test_")
        cls.port = _find_free_port()
        cls.base_url = f"http://127.0.0.1:{cls.port}"

        env = os.environ.copy()
        env["SQLITE_PATH"] = str(Path(cls._tmp_dir) / "test_aureo.db")
        env["DATABASE_URL"] = ""
        env["N8N_WEBHOOK_SECRET"] = "test-n8n-secret"
        env["PYTHONPATH"] = str(Path(__file__).resolve().parent.parent)

        cls.proc = subprocess.Popen(
            [sys.executable, "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", str(cls.port)],
            env=env,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )

        # Aguarda servidor subir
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

    def _demo_headers(self) -> dict[str, str]:
        status, body = self._req("POST", "/api/auth/demo")
        self.assertEqual(status, 200)
        return {"Authorization": f"Bearer {body['access_token']}"}

    def test_01_health(self):
        status, body = self._req("GET", "/api/health")
        self.assertEqual(status, 200)
        self.assertEqual(body["status"], "ok")
        self.assertEqual(body["db_engine"], "sqlite")

    def test_02_auth_flows(self):
        st, _ = self._req("GET", "/api/auth/me")
        self.assertEqual(st, 401)

        st, body = self._req("POST", "/api/auth/login", {"email": "demo@aureo.app", "password": "aureo123"})
        self.assertEqual(st, 200)
        self.assertIn("access_token", body)

        st_bad, _ = self._req("POST", "/api/auth/login", {"email": "demo@aureo.app", "password": "wrong"})
        self.assertEqual(st_bad, 401)

        st_reg, reg_body = self._req(
            "POST",
            "/api/auth/register",
            {"email": "novo@aureo.app", "password": "segura123", "name": "Carlos ME", "company_name": "Carlos Tech ME"},
        )
        self.assertEqual(st_reg, 200)
        self.assertEqual(reg_body["user"]["email"], "novo@aureo.app")

    def test_03_dashboard_and_bento(self):
        headers = self._demo_headers()
        st, data = self._req("GET", "/api/dashboard", headers=headers)
        self.assertEqual(st, 200)
        bento = data["bento"]
        self.assertGreaterEqual(len(bento["history"]), 13)
        self.assertGreater(bento["cash"]["monthlySpend"], 0)
        self.assertIn("cashflow", bento)
        self.assertIn("crypto", bento)
        self.assertIn("stocks", bento)

    def test_04_fator_r_and_simulation(self):
        e3 = calc_effective_rate(180000, "III")
        e5 = calc_effective_rate(180000, "V")
        self.assertAlmostEqual(e3["effective_rate_pct"], 6.0, places=2)
        self.assertAlmostEqual(e5["effective_rate_pct"], 15.5, places=2)

        headers = self._demo_headers()
        st, base = self._req("GET", "/api/me/fator-r", headers=headers)
        self.assertEqual(st, 200)
        self.assertEqual(base["current_annex"], "V")
        self.assertLess(base["fator_r_pct"], 28.0)

        st_sim, sim = self._req(
            "POST",
            "/api/me/fator-r/simulate",
            {"simulated_pro_labore": base["min_pro_labore_this_month"]},
            headers=headers,
        )
        self.assertEqual(st_sim, 200)
        self.assertEqual(sim["current_annex"], "III")
        self.assertGreaterEqual(sim["fator_r_pct"], 28.0)
        self.assertGreater(sim["comparison"]["annual_savings"], 0)

    def test_05_commitment_and_projection(self):
        headers = self._demo_headers()
        st, cm = self._req("GET", "/api/analytics/commitment", headers=headers)
        self.assertEqual(st, 200)
        self.assertGreater(cm["commitment_pct"], 0)
        self.assertIn("rule_50_30_20", cm)

        _, rp1 = self._req("GET", "/api/analytics/projection?months=12", headers=headers)
        _, rp2 = self._req(
            "GET",
            "/api/analytics/projection?months=12&expense_reduction_pct=25&extra_contribution=1500",
            headers=headers,
        )
        self.assertEqual(len(rp1["series"]), 12)
        self.assertGreater(rp2["series"][-1]["projected_goals_balance"], rp1["series"][-1]["projected_goals_balance"])

    def test_06_offline_sync_batch_idempotency(self):
        headers = self._demo_headers()
        mut_id = "offline-mut-unique-001"
        batch_payload = {
            "mutations": [
                {
                    "client_mutation_id": mut_id,
                    "method": "POST",
                    "path": "/api/transactions",
                    "entity_type": "transaction",
                    "payload": {
                        "description": "Café offline aeroporto",
                        "amount": 42.50,
                        "tx_type": "expense",
                        "category": "Alimentação",
                        "cost_center": "PF",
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

        _, txs_body = self._req("GET", "/api/transactions?q=aeroporto", headers=headers)
        matching = [t for t in txs_body["items"] if t["client_mutation_id"] == mut_id]
        self.assertEqual(len(matching), 1)

    def test_07_ai_categorize_and_n8n_webhook(self):
        headers = self._demo_headers()
        st, ai_body = self._req(
            "POST",
            "/api/ai/categorize",
            {"raw_text": "AWS servidor cloud 284,50 credito PJ", "auto_save": False},
            headers=headers,
        )
        self.assertEqual(st, 200)
        cat = ai_body["categorized"]
        self.assertEqual(cat["cost_center"], "PJ_ME")
        self.assertTrue(cat["is_deductible_me"])
        self.assertAlmostEqual(cat["amount"], 284.50, places=2)

        bad_st, _ = self._req("POST", "/api/webhooks/n8n/transaction", {"raw_text": "Uber 45,00 pix PJ"})
        self.assertEqual(bad_st, 401)

        good_st, wh_body = self._req(
            "POST",
            "/api/webhooks/n8n/transaction",
            {"user_email": "demo@aureo.app", "raw_text": "Almoço cliente reunião 155,00 pix PJ"},
            headers={"X-Webhook-Secret": "test-n8n-secret"},
        )
        self.assertEqual(good_st, 200)
        self.assertTrue(wh_body["ok"])
        self.assertEqual(wh_body["transaction"]["cost_center"], "PJ_ME")

        _, docs_body = self._req("GET", "/api/vault/documents", headers=headers)
        self.assertTrue(any(d["folder_key"] == "recibos_ia" and "155" in d["meta"] for d in docs_body["items"]))


if __name__ == "__main__":
    unittest.main()
