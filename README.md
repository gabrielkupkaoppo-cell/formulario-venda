# Formulário de Venda – Loja (OPPO)

Formulário que os vendedores usam no celular para reportar cada venda.
Publicado como Cloudflare Worker: https://formulario-venda.gabrielkupkaoppo.workers.dev

- `worker.js`: o que vai para o ar (página do formulário + gravação na planilha do Feishu em `/api/feishu`).
- `fonte/`: as partes separadas (página e gravação), usadas para gerar o `worker.js`.
- Variáveis no painel da Cloudflare: `FEISHU_APP_ID`, `FEISHU_APP_SECRET` (secret), `FEISHU_BASE_LINK`.

Cada commit na branch `main` é publicado sozinho pela Cloudflare (Workers Builds).
