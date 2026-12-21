// Reprocessa as notificações do usuário logado (JWT do app, com RLS): por padrão as com status
// 'erro' ou 'nova'. Corpo opcional: { "todas": true } para todas, ou { "ids": [1, 2] } para algumas.
// Útil quando o parser melhora. Lançamentos já existentes são atualizados sem perder a categoria.
import { createClient } from 'npm:@supabase/supabase-js@2'
import { processarNotificacoes } from '../_shared/processar.ts'

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (req.method !== 'POST') return json({ erro: 'Use POST' }, 405)

  const auth = req.headers.get('Authorization') ?? ''
  if (!auth.startsWith('Bearer ')) return json({ erro: 'Sem login' }, 401)

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    auth: { persistSession: false },
    global: { headers: { Authorization: auth } },
  })
  const { data: u, error: eU } = await db.auth.getUser(auth.slice(7))
  if (eU || !u?.user) return json({ erro: 'Login inválido' }, 401)

  const body = await req.json().catch(() => ({}))
  const ids: number[] = Array.isArray(body?.ids) ? body.ids.filter((x: unknown) => Number.isInteger(x)).slice(0, 500) : []
  const todas = body?.todas === true

  try {
    const resumo = await processarNotificacoes(db, u.user.id, {
      status: ids.length || todas ? undefined : ['erro', 'nova'],
      ids: ids.length ? ids : undefined,
      limite: 1000,
    })
    return json(resumo)
  } catch (e) {
    return json({ erro: e instanceof Error ? e.message : String(e) }, 500)
  }
})
