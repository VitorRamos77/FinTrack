import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { APK_URL, FinTrack, isNative, nomeDoApp, temPluginNativo, type StatusCaptura } from '../lib/native'

const ENDPOINT = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/receber-notificacoes`

function hex(bytes: ArrayBuffer | Uint8Array) {
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

const quando = (ms: number) => (ms ? new Date(ms).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : 'nunca')

/** Cartão "Captura neste celular": permissão, cadastro do aparelho e apps monitorados. */
export function Captura() {
  const [st, setSt] = useState<StatusCaptura | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState(false)

  const atualizar = useCallback(async () => {
    if (!temPluginNativo) return
    try {
      setSt(await FinTrack.status())
    } catch (e) {
      setErro(String(e))
    }
  }, [])

  useEffect(() => {
    atualizar()
    // Ao voltar das configurações do Android, recarrega o estado.
    const onVisivel = () => document.visibilityState === 'visible' && atualizar()
    document.addEventListener('visibilitychange', onVisivel)
    const t = setInterval(atualizar, 10000)
    return () => {
      document.removeEventListener('visibilitychange', onVisivel)
      clearInterval(t)
    }
  }, [atualizar])

  if (!isNative) {
    return (
      <section className="card">
        <h2>Captura de notificações</h2>
        <p className="muted">
          A captura roda no app Android. Aqui no computador você vê o que o celular mandou.{' '}
          <a href={APK_URL}>Baixar o APK</a>
        </p>
      </section>
    )
  }

  if (!temPluginNativo) {
    return (
      <section className="card">
        <h2>Captura de notificações</h2>
        <p>Este APK é de antes do leitor de notificações.</p>
        <p>
          <a href={APK_URL}>Baixe e instale o APK novo</a> por cima do atual (os dados continuam).
        </p>
      </section>
    )
  }

  async function configurarAparelho() {
    setOcupado(true)
    setErro(null)
    try {
      const token = hex(crypto.getRandomValues(new Uint8Array(32)))
      const tokenHash = hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)))
      const { error } = await supabase!.from('dispositivos').insert({ nome: 'Celular Android', token_hash: tokenHash })
      if (error) throw new Error(error.message)
      await FinTrack.configurar({ endpoint: ENDPOINT, apiKey: import.meta.env.VITE_SUPABASE_ANON_KEY, token })
      await atualizar()
    } catch (e) {
      setErro(`Não consegui cadastrar o aparelho: ${e instanceof Error ? e.message : e}`)
    } finally {
      setOcupado(false)
    }
  }

  async function alternarPacote(pacote: string, ligar: boolean) {
    if (!st) return
    const novos = ligar ? [...new Set([...st.pacotes, pacote])] : st.pacotes.filter((p) => p !== pacote)
    await FinTrack.definirPacotes({ pacotes: novos })
    await atualizar()
  }

  if (!st) return <section className="card muted">Lendo o estado da captura…</section>

  const pronto = st.permissao && st.configurado
  const outrosVistos = st.vistos.filter((p) => !st.pacotes.includes(p))

  return (
    <section className="card">
      <h2>Captura neste celular</h2>
      <p className={pronto ? 'notice' : 'error'}>
        {pronto ? 'Ativa: as notificações dos bancos estão sendo enviadas.' : 'Ainda falta configurar.'}
      </p>

      <ol className="passos">
        <li className={st.permissao ? 'ok' : ''}>
          <strong>Permitir a leitura de notificações</strong>
          {!st.permissao && (
            <>
              <p className="muted">
                Se o Android mostrar "configuração restrita", abra as informações do app, toque no menu ⋮ e
                escolha "Permitir configurações restritas". Depois volte e tente de novo.
              </p>
              <div className="botoes">
                <button onClick={() => FinTrack.abrirPermissao()}>Abrir permissão</button>
                <button className="ghost" onClick={() => FinTrack.abrirInfoDoApp()}>
                  Informações do app
                </button>
              </div>
            </>
          )}
        </li>
        <li className={st.configurado ? 'ok' : ''}>
          <strong>Ligar este celular à sua conta</strong>
          {!st.configurado && (
            <div className="botoes">
              <button onClick={configurarAparelho} disabled={ocupado}>
                {ocupado ? 'Cadastrando…' : 'Cadastrar este celular'}
              </button>
            </div>
          )}
        </li>
        <li className={st.semRestricaoBateria ? 'ok' : ''}>
          <strong>Não deixar o Android pausar o app</strong> <span className="muted">(recomendado)</span>
          {!st.semRestricaoBateria && (
            <>
              <p className="muted">Na lista, escolha FinTrack e marque "Não otimizar" / "Sem restrições".</p>
              <div className="botoes">
                <button className="ghost" onClick={() => FinTrack.abrirBateria()}>
                  Abrir bateria
                </button>
              </div>
            </>
          )}
        </li>
      </ol>

      <ul className="info">
        <li>
          <span className="muted">Última notificação capturada:</span> {quando(st.ultimaCaptura)}
        </li>
        <li>
          <span className="muted">Último envio:</span> {quando(st.ultimoEnvio)}
        </li>
        <li>
          <span className="muted">Na fila para enviar:</span> {st.pendentes}
          {st.pendentes > 0 && (
            <button className="link inline" onClick={() => FinTrack.enviarAgora().then(atualizar)}>
              enviar agora
            </button>
          )}
        </li>
        {st.ultimoErro && (
          <li className="error">
            <span>Último erro:</span> {st.ultimoErro}
          </li>
        )}
      </ul>

      <h3>Apps monitorados</h3>
      <ul className="lista">
        {st.pacotes.map((p) => (
          <li key={p} className="row">
            <span>
              {nomeDoApp(p)} <span className="muted small">{p}</span>
            </span>
            <button className="ghost" onClick={() => alternarPacote(p, false)}>
              Parar
            </button>
          </li>
        ))}
      </ul>

      {outrosVistos.length > 0 && (
        <details>
          <summary className="muted">Outros apps que notificaram (só o nome, nada é enviado)</summary>
          <p className="muted small">
            Se um banco seu não está sendo capturado, procure o app dele aqui e toque em "Monitorar".
          </p>
          <ul className="lista">
            {outrosVistos.map((p) => (
              <li key={p} className="row">
                <span className="small">{p}</span>
                <button className="ghost" onClick={() => alternarPacote(p, true)}>
                  Monitorar
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}

      {erro && <p className="error">{erro}</p>}
    </section>
  )
}
