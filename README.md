# FinTrack

App pessoal de finanças. Plano completo em [PLANO.md](PLANO.md).

- **Site** (React + Vite): publicado no GitHub Pages a cada push na `main`. O app Android abre esse site, então mudanças de tela chegam sem instalar nada.
- **Android** (Capacitor, pasta `android/`): o APK só é gerado de novo quando a parte nativa muda. Baixe em Releases → `android-latest`.

## Rodar localmente

```powershell
copy .env.example .env.local   # preencha com os dados do Supabase
npm install
npm run dev
```

## Secrets do repositório

| Secret | Para quê |
|---|---|
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` | Site |
| `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD` | Assinar o APK sempre com a mesma chave |

## Bancos conectados (Open Finance)

A função `sincronizar-bancos` lê saldos, extratos, cartões, faturas e investimentos pelo Meu Pluggy (só leitura).
Secrets no Supabase: `PLUGGY_CLIENT_ID` e `PLUGGY_CLIENT_SECRET`. O `pg_cron` chama a função a cada 6 horas; o endereço
do projeto fica no Vault com o nome `projeto_url`. O lançamento do banco se junta ao que veio por notificação, sem duplicar.
