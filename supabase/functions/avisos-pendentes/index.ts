// O celular chama esta função (com o token do aparelho) para buscar avisos ainda não entregues:
// alertas de orçamento, lembretes de contas, resumos... Devolve e marca como entregues.
import { createClient } from 'npm:@supabase/supabase-js@2'

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

async function sha256Hex(s: string) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ erro: 'Use POST' }, 405)
  const token = req.headers.get('x-device-token') ?? ''
  if (token.length < 32) return json({ erro: 'Token ausente' }, 401)

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false },
  })
  const { data: disp } = await admin
    .from('dispositivos')
    .select('id, user_id')
    .eq('token_hash', await sha256Hex(token))
    .maybeSingle()
  if (!disp) return json({ erro: 'Aparelho não cadastrado' }, 401)

  const { data: avisos, error } = await admin
    .from('avisos')
    .select('id, tipo, titulo, texto')
    .eq('user_id', disp.user_id)
    .is('entregue_em', null)
    .order('criado_em')
    .limit(20)
  if (error) return json({ erro: error.message }, 500)

  if (avisos.length > 0) {
    await admin
      .from('avisos')
      .update({ entregue_em: new Date().toISOString() })
      .in('id', avisos.map((a) => a.id))
  }
  return json({ avisos })
})
