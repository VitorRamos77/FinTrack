// Recebe as notificações cruas que o celular captura e grava em notificacoes_brutas.
// O celular se identifica com um token próprio (cabeçalho x-device-token); o banco guarda só o hash.
// Depois de gravar, já transforma as notificações novas em lançamentos (Fase 2).
import { createClient } from 'npm:@supabase/supabase-js@2'
import { processarNotificacoes, type Resumo } from '../_shared/processar.ts'

const MAX_ITENS = 200
const MAX_TEXTO = 4000

type Item = {
  pacote: string
  titulo?: string | null
  texto?: string | null
  texto_grande?: string | null
  postada_em: number
  chave: string
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

async function sha256Hex(s: string) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

const corta = (v: unknown) => (typeof v === 'string' ? v.slice(0, MAX_TEXTO) : null)

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ erro: 'Use POST' }, 405)

  const token = req.headers.get('x-device-token') ?? ''
  if (token.length < 32) return json({ erro: 'Token ausente' }, 401)

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false },
  })

  const { data: disp, error: dispErr } = await admin
    .from('dispositivos')
    .select('id, user_id')
    .eq('token_hash', await sha256Hex(token))
    .maybeSingle()
  if (dispErr) return json({ erro: 'Falha ao validar aparelho' }, 500)
  if (!disp) return json({ erro: 'Aparelho não cadastrado' }, 401)

  const body = await req.json().catch(() => null)
  const itens: unknown[] = Array.isArray(body?.itens) ? body.itens.slice(0, MAX_ITENS) : []

  const linhas = itens
    .filter((i): i is Item => {
      const it = i as Item
      return typeof it?.pacote === 'string' && typeof it?.chave === 'string' && Number.isFinite(it?.postada_em)
    })
    .map((it) => ({
      user_id: disp.user_id,
      dispositivo_id: disp.id,
      pacote: it.pacote.slice(0, 200),
      titulo: corta(it.titulo),
      texto: corta(it.texto),
      texto_grande: corta(it.texto_grande),
      postada_em: new Date(it.postada_em).toISOString(),
      chave: it.chave.slice(0, 300),
    }))

  if (linhas.length > 0) {
    const { error } = await admin
      .from('notificacoes_brutas')
      .upsert(linhas, { onConflict: 'user_id,chave', ignoreDuplicates: true })
    if (error) return json({ erro: 'Falha ao gravar', detalhe: error.message }, 500)
  }

  await admin.from('dispositivos').update({ ultimo_envio: new Date().toISOString() }).eq('id', disp.id)

  // Falha aqui não perde nada: a notificação fica 'nova' e é tentada de novo no próximo envio.
  let processamento: Resumo | { erro: string } | null = null
  try {
    processamento = await processarNotificacoes(admin, disp.user_id, { status: ['nova'], limite: 300 })
  } catch (e) {
    processamento = { erro: e instanceof Error ? e.message : String(e) }
  }
  return json({ recebidas: linhas.length, processamento })
})
