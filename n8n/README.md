# Integração n8n + WhatsApp + Anthropic Claude

## Passo a Passo para Importar na sua VPS

1. No n8n, clique em **Workflows -> Import from File** e selecione `whatsapp-expense-categorizer.json`.
2. Garanta que as variáveis de ambiente no seu container n8n (ou `docker-compose.yml` com `--profile n8n`) estejam preenchidas:
   - `ANTHROPIC_API_KEY`: sua chave da Anthropic (`sk-ant-...`)
   - `ANTHROPIC_MODEL`: `claude-sonnet-4-20250514`
   - `AUREO_API_URL`: `http://backend:8000` (na mesma rede Docker) ou URL pública HTTPS da API
   - `N8N_WEBHOOK_SECRET`: mesmo valor configurado no `.env` do backend
3. Ative o workflow e copie a **Production Webhook URL** (`https://seu-n8n.com/webhook/aureo-despesa`).
4. Aponte seu gateway de WhatsApp (Evolution API, Z-API ou Meta Cloud API) ou formulário web para essa URL via `POST`.

## Teste Rápido via cURL

```bash
curl -X POST https://seu-n8n.com/webhook/aureo-despesa \
  -H "Content-Type: application/json" \
  -d '{
    "user_email": "demo@aureo.app",
    "channel": "whatsapp",
    "raw_text": "VPS Hostinger renovação mensal 189,90 cartao credito PJ"
  }'
```
