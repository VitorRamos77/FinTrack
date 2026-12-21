# FinTrack — plano inicial

App pessoal de finanças para Android e computador. Ele lê as notificações do Inter e do Banco do Brasil, lança os gastos sozinho e deixa você controlar tudo a partir dele.

## O que você escolheu

| Área | Itens |
|---|---|
| Celular | Android |
| Captura | Ler as notificações dos bancos |
| Bancos | Inter, Banco do Brasil, Samsung Wallet (só alguns cartões) |
| Organização | Categoria automática que aprende com as suas correções |
| Controle | Orçamento por categoria com alertas · previsão do saldo no fim do mês · contas fixas com lembrete |
| Análise | Dashboard do mês comparado aos anteriores · gráfico por categoria e estabelecimento · alerta de gasto fora do padrão · patrimônio líquido · perguntas com IA |
| Extras | Desbloqueio por digital · resumo diário e semanal · exportar para planilha |
| Onde usar | Celular e computador |
| Atualização | Automática: nada de instalar um APK novo a cada mudança |

## Arquitetura

```
 Celular Android                         Nuvem (Supabase)                 Computador
┌──────────────────────────┐          ┌──────────────────────────┐     ┌──────────────┐
│ Casca nativa (Capacitor) │          │ Postgres + login         │     │ Navegador    │
│  • Ouvinte de notificações ─ texto ─▶│ notificacoes_brutas      │     │ mesmo site   │
│    (só Inter e BB)       │   bruto  │   ↓ Edge Function: parser│◀────│              │
│  • Digital, lembretes    │          │ transacoes, categorias,  │     └──────────────┘
│  • Carrega o site ───────┼──────────▶ orçamentos, contas fixas │
└──────────────────────────┘   site   │ Edge Function: IA, resumo│
                                      └──────────────────────────┘
```

**Por que assim:** o pedido "sem baixar APK toda hora" define a arquitetura.

1. **O app Android é só uma casca fina.** É feito com Capacitor e abre o site do FinTrack hospedado na nuvem. Qualquer mudança de tela, regra ou gráfico vai para o ar com um `git push` e aparece no celular na próxima vez que você abrir o app. Funciona igual ao deploy automático que você já usa no app de corridas.
2. **O código nativo faz o mínimo.** Ele só pega a notificação do Inter ou do BB e manda o texto cru para o banco de dados. **Quem lê o texto é o servidor, não o celular.** Se o banco mudar o formato da mensagem, a correção é no servidor e o celular continua igual.
3. **O mesmo site serve no computador.** Você abre o endereço no navegador, faz login e vê os mesmos dados, porque tudo fica sincronizado no Supabase.
4. **Só precisa de APK novo quando mudar a parte nativa:** o ouvinte de notificações, a digital, os lembretes ou um banco novo na lista. Isso deve ser raro. E dá para gerar o APK no GitHub Actions, para ser só baixar e instalar.

**Tecnologias:** React + Vite + TypeScript no site · Capacitor + um plugin Kotlin próprio para o ouvinte · Supabase (Postgres, login, Edge Functions, cron) · hospedagem no Vercel ou no GitHub Pages · Claude pela API para as perguntas com IA · Chart.js ou Recharts para os gráficos.

**Custo:** os planos grátis do Supabase e do Vercel dão conta de um usuário só. A IA é cobrada por uso: centavos por mês nesse volume.

> Observação: a pasta está dentro do OneDrive. Com `node_modules` dentro dela, a sincronização fica lenta e dá conflito. Melhor manter o código numa pasta fora do OneDrive (por exemplo `C:\Users\vitor\FinTrack`) e guardar tudo no GitHub.

## Modelo de dados (resumo)

- `notificacoes_brutas`: pacote do app, título, texto, data/hora, status do parser. Fica guardada para poder reprocessar depois.
- `contas`: Inter, BB, cartão de cada um, investimentos (para o patrimônio).
- `transacoes`: valor, data, estabelecimento, conta, categoria, origem (notificação ou manual), e um link para a notificação que gerou o lançamento.
- `categorias` e `regras_categoria`: "estabelecimento contém X → categoria Y". As regras nascem das suas correções.
- `orcamentos`: categoria, mês, limite.
- `contas_fixas`: nome, valor, dia de vencimento, conta.
- `saldos`: foto do saldo de cada conta ou investimento ao longo do tempo, para o patrimônio.

Todas as tabelas têm segurança por linha (RLS): só o seu usuário lê e escreve.

## Fases

### Fase 0 — base (1 sessão)
- Repositório no GitHub, projeto no Supabase, site React com login, deploy automático.
- Casca Capacitor que abre o site, e APK gerado no GitHub Actions.
- **Pronto quando:** você instala o APK uma vez, faz login e vê a tela inicial; um `git push` muda a tela sem reinstalar nada.

### Fase 1 — captura das notificações (1–2 sessões)
- Plugin Kotlin com `NotificationListenerService` que filtra só os apps do Inter e do BB e manda o texto cru para `notificacoes_brutas`. Se estiver sem internet, guarda numa fila e manda depois.
- Tela de permissão que leva você direto ao ajuste do Android.
- Tela "Notificações recebidas" com o texto cru.
- **Pronto quando:** você faz uma compra e a notificação aparece na tabela em segundos. **Aqui você usa o app por 1 ou 2 semanas para juntarmos exemplos reais** de compra no débito e no crédito, Pix enviado e recebido, boleto, estorno e transferência.

### Fase 2 — lançamentos e categorias (2 sessões)
- **Cartões monitorados:** você escolhe quais cartões contam (pelo nome ou pelos 4 últimos dígitos que aparecem na Samsung Wallet). As notificações dos outros cartões são ignoradas e apagadas.
- **Sem lançamento em dobro:** quando a mesma compra chega pela Wallet e pelo app do banco, fica só uma.
- Parser do Inter, do BB e da Samsung Wallet numa Edge Function, com testes feitos a partir dos exemplos reais (anonimizados).
- Notificação nova vira transação na hora. A lista de transações permite editar, apagar e lançar na mão (para o que o banco não avisa).
- Categoria automática: primeiro pelas suas regras; se não houver regra, uma lista inicial de palavras-chave (iFood, Uber, posto...); e, se ainda não souber, pergunta para você. Quando você corrige, o app pergunta "aplicar sempre para este estabelecimento?" e cria a regra.
- **Pronto quando:** 1 semana de compras reais entra certa, sem você digitar nada.

### Fase 3 — controle (1–2 sessões)
- Orçamento por categoria, com alertas em 80% e 100% do limite.
- Contas fixas com lembrete antes do vencimento, marcadas como pagas sozinhas quando o gasto aparecer.
- Previsão do fim do mês: saldo de hoje, menos as contas fixas que faltam, menos a média diária de gastos variáveis.

### Fase 4 — análise (2 sessões)
- Dashboard do mês: total gasto, mês contra a média dos últimos 3 meses, por categoria e por estabelecimento.
- Alerta de gasto fora do padrão: uma categoria acima da média + 2 desvios, ou uma compra muito acima do normal naquele lugar.
- Patrimônio líquido: saldos das contas e dos investimentos (atualizados por você ou lidos das notificações, quando aparecerem) menos as faturas abertas, com gráfico da evolução.

### Fase 5 — IA e extras (2 sessões)
- Perguntas com IA ("quanto gastei com delivery em novembro?"). Uma Edge Function chama o Claude com ferramentas que fazem consultas somente-leitura nas suas transações. A chave da API fica no servidor, nunca no app.
- Resumo diário e semanal por notificação (cron no Supabase + push).
- Desbloqueio por digital ao abrir o app.
- Exportar para planilha (CSV ou XLSX) por período.

## Riscos e como lidar

| Risco | O que fazer |
|---|---|
| O banco não avisa tudo (Pix recebido, débito automático) | Lançamento manual rápido. Se fizer falta, importar extrato depois. |
| O banco muda o texto da notificação | Parser no servidor + notificações cruas guardadas: corrige e reprocessa sem perder nada. |
| O Android mata o ouvinte em segundo plano | Pedir para ignorar a otimização de bateria. Tela que mostra a hora da última notificação capturada. |
| O app aparece como "de fonte desconhecida" | Normal para um app só seu: instala uma vez pelo APK, sem Play Store. |
| Dados sensíveis na nuvem | Login obrigatório + RLS + digital no app. Só o texto das notificações do Inter e do BB sai do celular. |

## Antes de começar, preciso de você
1. Uma conta no **Supabase** (grátis) e uma no **Vercel** (ou usar o GitHub Pages, como no app de corridas).
2. Uma chave da **API do Claude**, só na Fase 5.
3. O **Android Studio** instalado (ou deixar o GitHub Actions gerar o APK).
4. Confirmar a pasta do código (sugiro fora do OneDrive).
