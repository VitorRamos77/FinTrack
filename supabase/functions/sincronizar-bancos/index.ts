// Sincroniza os bancos conectados no Meu Pluggy (Open Finance, só leitura).
// Quem chama: o app logado (JWT do usuário) ou o pg_cron (cabeçalho x-cron-secret, a cada 6 horas).
// Secrets: PLUGGY_CLIENT_ID e PLUGGY_CLIENT_SECRET.
// Publicar com verify_jwt = false: a autenticação é feita aqui dentro.
import { createClient } from 'npm:@supabase/supabase-js@2'
import { conectarPluggy, ErroPluggy, type Pluggy } from '../_shared/pluggy.ts'
import { sincronizarConexao, type Conexao } from '../_shared/sincronizar.ts'

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })
const mensagem = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 300)
const TRAVA_MS = 5 * 60 * 1000

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (req.method !== 'POST') return json({ erro: 'Use POST' }, 405)

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false },
  })

  let userId: string | null = null
  const segredo = req.headers.get('x-cron-secret')
  if (segredo) {
    const { data } = await admin.rpc('pluggy_cron_ok', { p_segredo: segredo })
    if (data !== true) return json({ erro: 'Não autorizado' }, 401)
  } else {
    const auth = req.headers.get('Authorization') ?? ''
    if (!auth.startsWith('Bearer ')) return json({ erro: 'Sem login' }, 401)
    const { data, error } = await admin.auth.getUser(auth.slice(7))
    if (error || !data?.user) return json({ erro: 'Login inválido' }, 401)
    userId = data.user.id
  }

  const id = Deno.env.get('PLUGGY_CLIENT_ID')?.trim()
  const chave = Deno.env.get('PLUGGY_CLIENT_SECRET')?.trim()
  if (!id || !chave) return json({ erro: 'Faltam as chaves da Pluggy nos Secrets do Supabase.', codigo: 'sem_chaves' }, 503)

  let pluggy: Pluggy
  try {
    pluggy = await conectarPluggy(id, chave)
  } catch (e) {
    return json({ erro: mensagem(e), codigo: e instanceof ErroPluggy ? 'chaves_recusadas' : undefined }, 502)
  }

  // O app pede para procurar conexões novas; se a Pluggy não deixar listar, o usuário cola o ID.
  let listou: boolean | null = null
  if (userId) {
    try {
      const itens = await pluggy.itens()
      listou = itens !== null
      if (itens?.length) {
        await admin
          .from('conexoes_banco')
          .upsert(itens.map((i) => ({ user_id: userId, item_id: i.id })), { onConflict: 'user_id,item_id', ignoreDuplicates: true })
      }
    } catch {
      listou = false
    }
  }

  let q = admin.from('conexoes_banco').select('id, user_id, item_id, instituicao, primeira_carga')
  if (userId) q = q.eq('user_id', userId)
  const { data: conexoes, error } = await q
  if (error) return json({ erro: 'Falha ao ler as conexões' }, 500)

  // As categorias nascem no primeiro uso do app; o banco pode chegar antes.
  for (const uid of new Set((conexoes ?? []).map((c) => c.user_id))) {
    const { error: eC } = await admin.rpc('criar_categorias_padrao', { p_user: uid })
    if (eC) return json({ erro: 'Falha ao preparar as categorias' }, 500)
  }

  const resultados = []
  for (const cx of (conexoes ?? []) as Conexao[]) {
    // Trava: o app e o agendador não sincronizam a mesma conexão ao mesmo tempo.
    const { data: minha } = await admin
      .from('conexoes_banco')
      .update({ sincronizando_desde: new Date().toISOString() })
      .eq('id', cx.id)
      .or(`sincronizando_desde.is.null,sincronizando_desde.lt.${new Date(Date.now() - TRAVA_MS).toISOString()}`)
      .select('id')
    if (!minha?.length) {
      resultados.push({ conexao: cx.id, erro: 'Já está sincronizando.' })
      continue
    }
    try {
      resultados.push({ conexao: cx.id, ...(await sincronizarConexao(admin, pluggy, cx)) })
    } catch (e) {
      const erro =
        e instanceof ErroPluggy && (e.status === 404 || e.status === 400)
          ? 'A Pluggy não reconheceu este ID de conexão. Confira se copiou o ID certo.'
          : mensagem(e)
      await admin.from('conexoes_banco').update({ erro, ultima_sync: new Date().toISOString() }).eq('id', cx.id)
      resultados.push({ conexao: cx.id, erro })
    } finally {
      await admin.from('conexoes_banco').update({ sincronizando_desde: null }).eq('id', cx.id)
    }
  }
  return json({ listou, conexoes: resultados })
})
