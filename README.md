# Áureo Finance — PWA Offline-First PF & ME + Fator R + Anthropic IA

MVP completo de controle financeiro pessoal e de Microempresa (ME), construído com arquitetura **Offline-First** (Service Worker + IndexedDB), backend **FastAPI** conectado ao **PostgreSQL 16** (com fallback automático para SQLite em ambiente local) e categorização contábil automática via **Anthropic Claude + n8n**.

---

## Arquitetura & Stack

- **Frontend PWA**: React 19 + Vite 6 + TypeScript + Tailwind CSS v4 + Service Worker (`frontend/public/sw.js`) + IndexedDB (`aureo-offline-db`).
- **Design System Base**: Componentes exatos [`finance-bento.tsx`](frontend/src/components/ui/finance-bento.tsx), [`glass-folder.tsx`](frontend/src/components/ui/glass-folder.tsx) e [`sign-in-page.tsx`](frontend/src/components/ui/sign-in-page.tsx) integrados em dark OLED com acento limão `#E8FF1F`.
- **Backend API**: FastAPI (`backend/app/main.py`) com pool PostgreSQL (`psycopg` v3 / `psycopg2`) e migration oficial `backend/migrations/001_init.sql`.
- **Inteligência Artificial**: Workflow n8n (`n8n/whatsapp-expense-categorizer.json`) + prompt contábil estruturado (`n8n/anthropic-accounting-prompt.md`) + endpoint `POST /api/webhooks/n8n/transaction`.

---

## Como Rodar na sua VPS hoje (Docker Compose)

1. Copie `.env.example` para `.env` e preencha `POSTGRES_PASSWORD`, `JWT_SECRET`, `ANTHROPIC_API_KEY` e `N8N_WEBHOOK_SECRET`.
2. Suba PostgreSQL + Backend + Frontend PWA:
   ```bash
   docker compose up -d --build
   ```
   *(Para subir também o n8n no mesmo host, rode `docker compose --profile n8n up -d --build`.)*
3. Acesse `http://SEU_IP_VPS:3000` (PWA) e `http://SEU_IP_VPS:8000/api/health` (API).
4. **Conta Demo pré-carregada**: `demo@aureo.app` / `aureo123` (ou botão **Acessar Conta Demo** na tela de login).

---

## Como Rodar Localmente para Desenvolvimento (Sem Docker)

**Backend:**
```bash
cd backend
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```
*(Sem `DATABASE_URL`, o backend cria automaticamente um SQLite em `backend/data/aureo.db` com dados realistas de demonstração. Para apontar para o PostgreSQL da VPS, basta exportar `DATABASE_URL=postgresql://usuario:senha@ip_vps:5432/aureo`.)*

**Frontend:**
```bash
cd frontend
npm install
npm run dev
```
Acesse `http://localhost:5173`.
