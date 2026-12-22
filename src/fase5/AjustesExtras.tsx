import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { FinTrack, isNative, temPluginNativo, type StatusCaptura } from '../lib/native'
import { bloqueioLigado, definirBloqueio, ehNaoImplementado } from './preferenciasLocais'
import { baixar, buscarParaExportar, compartilhar, gerarCsv, gerarXlsx, type LinhaExport } from './exportar'
import './fase5.css'

export function AjustesExtras() {
  const [status, setStatus] = useState<StatusCaptura | null>(null)

  async function atualizarStatus() {
    if (!temPluginNativo) return
    try {
      setStatus(await FinTrack.status())
    } catch {
      setStatus(null)
    }
  }

  useEffect(() => {
    atualizarStatus()
  }, [])

  return (
    <section className="card">
      <h2>Segurança, avisos e planilha</h2>
      <Digital status={status} />
      <AvisosNoCelular status={status} aoMudar={atualizarStatus} />
      <Resumos />
      <Exportar />
    </section>
  )
}

// ---------- (a) digital ----------
function Digital({ status }: { status: StatusCaptura | null }) {
  const [ligado, setLigado] = useState(bloqueioLigado)
  const apkAntigo = temPluginNativo && status !== null && status.biometriaDisponivel === undefined

  return (
    <div className="f5-bloco stack">
      <h3>Desbloqueio por digital</h3>
      {!isNative ? (
        <p className="muted small">Só no app Android. No navegador o FinTrack abre sem digital.</p>
      ) : !temPluginNativo || apkAntigo ? (
        <p className="muted small">Atualize o app (APK) para usar a digital.</p>
      ) : (
        <>
          <label className="f5-opcao">
            <input
              type="checkbox"
              checked={ligado}
              onChange={(e) => {
                setLigado(e.target.checked)
                definirBloqueio(e.target.checked)
              }}
            />
            Pedir a digital ao abrir o app e ao voltar depois de 5 min
          </label>
          {status && !status.biometriaDisponivel && (
            <p className="muted small">
              Este aparelho não tem digital nem bloqueio de tela configurado: o app abre direto.
            </p>
          )}
        </>
      )}
    </div>
  )
}

// ---------- (b) avisos no celular ----------
function AvisosNoCelular({ status, aoMudar }: { status: StatusCaptura | null; aoMudar: () => void }) {
  const [msg, setMsg] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  if (!isNative) {
    return (
      <div className="f5-bloco">
        <h3>Avisos no celular</h3>
        <p className="muted small">
          Alertas, lembretes e resumos aparecem como notificação no app Android (ele busca a cada 15 min).
        </p>
      </div>
    )
  }

  const permitido = status?.permissaoAvisos
  async function pedir() {
    setBusy(true)
    setMsg(null)
    try {
      const r = await FinTrack.pedirPermissaoAvisos()
      setMsg(r.permitido ? 'Avisos permitidos.' : 'Permissão negada. Você pode liberar nas configurações do Android.')
      aoMudar()
    } catch (e) {
      setMsg(ehNaoImplementado(e) ? 'Atualize o app (APK) para receber avisos.' : 'Não foi possível pedir a permissão.')
    }
    setBusy(false)
  }
  async function buscarAgora() {
    setBusy(true)
    setMsg(null)
    try {
      await FinTrack.buscarAvisos()
      setMsg('Pronto: avisos pendentes buscados.')
    } catch (e) {
      setMsg(ehNaoImplementado(e) ? 'Atualize o app (APK) para receber avisos.' : 'Não foi possível buscar agora.')
    }
    setBusy(false)
  }

  return (
    <div className="f5-bloco">
      <h3>Avisos no celular</h3>
      <p className="small">
        {permitido === undefined
          ? !temPluginNativo || status === null
            ? 'Atualize o app (APK) para receber avisos.'
            : 'Estado da permissão desconhecido (APK antigo).'
          : permitido
            ? '✓ Avisos permitidos neste aparelho.'
            : 'Avisos bloqueados: permita para receber alertas e resumos.'}
      </p>
      <div className="botoes">
        {temPluginNativo && !permitido && (
          <button onClick={pedir} disabled={busy}>
            Permitir avisos
          </button>
        )}
        {temPluginNativo && (
          <button className="ghost" onClick={buscarAgora} disabled={busy}>
            Buscar avisos agora
          </button>
        )}
      </div>
      {msg && <p className="muted small">{msg}</p>}
    </div>
  )
}

// ---------- (c) resumos ----------
type Prefs = {
  resumo_diario: boolean
  resumo_diario_hora: number
  resumo_semanal: boolean
  resumo_mensal: boolean
  alerta_cobrancas: boolean
}
const PADRAO: Prefs = { resumo_diario: true, resumo_diario_hora: 21, resumo_semanal: true, resumo_mensal: true, alerta_cobrancas: true }

function Resumos() {
  const [prefs, setPrefs] = useState<Prefs | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [salvo, setSalvo] = useState(false)

  useEffect(() => {
    supabase!
      .from('preferencias')
      .select('resumo_diario, resumo_diario_hora, resumo_semanal, resumo_mensal, alerta_cobrancas')
      .maybeSingle()
      .then(({ data, error }) => {
        if (error) setErro('Não foi possível carregar as preferências.')
        setPrefs((data as Prefs | null) ?? PADRAO)
      })
  }, [])

  async function salvar(novo: Prefs) {
    setPrefs(novo)
    setErro(null)
    setSalvo(false)
    const { data: s } = await supabase!.auth.getSession()
    const uid = s.session?.user.id
    if (!uid) return
    const { error } = await supabase!
      .from('preferencias')
      .upsert({ user_id: uid, ...novo, atualizado_em: new Date().toISOString() }, { onConflict: 'user_id' })
    if (error) setErro('Não foi possível salvar: ' + error.message)
    else setSalvo(true)
  }

  return (
    <div className="f5-bloco stack">
      <h3>Resumos e avisos</h3>
      {!prefs ? (
        <p className="muted small">Carregando…</p>
      ) : (
        <>
          <label className="f5-opcao">
            <input
              type="checkbox"
              checked={prefs.resumo_diario}
              onChange={(e) => salvar({ ...prefs, resumo_diario: e.target.checked })}
            />
            Resumo do dia
          </label>
          {prefs.resumo_diario && (
            <label>
              Horário (Brasília)
              <select
                value={prefs.resumo_diario_hora}
                onChange={(e) => salvar({ ...prefs, resumo_diario_hora: Number(e.target.value) })}
              >
                {Array.from({ length: 24 }, (_, h) => (
                  <option key={h} value={h}>
                    {String(h).padStart(2, '0')}:00
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="f5-opcao">
            <input
              type="checkbox"
              checked={prefs.resumo_semanal}
              onChange={(e) => salvar({ ...prefs, resumo_semanal: e.target.checked })}
            />
            Resumo da semana (domingo às 20h)
          </label>
          <label className="f5-opcao">
            <input
              type="checkbox"
              checked={prefs.resumo_mensal}
              onChange={(e) => salvar({ ...prefs, resumo_mensal: e.target.checked })}
            />
            Fechamento do mês (dia 1º às 9h)
          </label>
          <label className="f5-opcao">
            <input
              type="checkbox"
              checked={prefs.alerta_cobrancas}
              onChange={(e) => salvar({ ...prefs, alerta_cobrancas: e.target.checked })}
            />
            Cobrança repetida, assinatura nova ou aumento de preço
          </label>
          <p className="muted small">
            Chegam como aviso no celular: total do dia com a maior compra e o acumulado do mês; no domingo, a semana
            comparada com a anterior e as 3 categorias com mais gastos; no dia 1º, o mês comparado com o anterior.
          </p>
        </>
      )}
      {erro && <p className="error small">{erro}</p>}
      {salvo && <p className="notice small">Salvo.</p>}
    </div>
  )
}

// ---------- (d) exportar ----------
type Periodo = 'mes' | 'mes_anterior' | 'ano' | 'personalizado'

const iso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

function somarDia(d: string) {
  const [a, m, dia] = d.split('-').map(Number)
  return iso(new Date(a, m - 1, dia + 1))
}

function intervalo(p: Periodo, ini: string, fim: string): { inicio: string; fimExcl: string; nome: string } | null {
  const hoje = new Date()
  const a = hoje.getFullYear()
  const m = hoje.getMonth()
  if (p === 'mes') return { inicio: iso(new Date(a, m, 1)), fimExcl: iso(new Date(a, m + 1, 1)), nome: iso(new Date(a, m, 1)).slice(0, 7) }
  if (p === 'mes_anterior')
    return { inicio: iso(new Date(a, m - 1, 1)), fimExcl: iso(new Date(a, m, 1)), nome: iso(new Date(a, m - 1, 1)).slice(0, 7) }
  if (p === 'ano') return { inicio: `${a}-01-01`, fimExcl: `${a + 1}-01-01`, nome: String(a) }
  if (!ini || !fim || ini > fim) return null
  return { inicio: ini, fimExcl: somarDia(fim), nome: `${ini}_a_${fim}` }
}

function Exportar() {
  const hoje = iso(new Date())
  const [periodo, setPeriodo] = useState<Periodo>('mes')
  const [ini, setIni] = useState(hoje.slice(0, 8) + '01')
  const [fim, setFim] = useState(hoje)
  const [incluirIgnoradas, setIncluirIgnoradas] = useState(false)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [csvTexto, setCsvTexto] = useState<string | null>(null)

  const faixa = intervalo(periodo, ini, fim)

  async function gerar(formato: 'xlsx' | 'csv', acao: 'baixar' | 'compartilhar') {
    if (!faixa) return
    setBusy(true)
    setMsg(null)
    setErro(null)
    setCsvTexto(null)
    try {
      const linhas: LinhaExport[] = await buscarParaExportar(faixa.inicio, faixa.fimExcl, incluirIgnoradas)
      if (linhas.length === 0) {
        setMsg('Nenhuma transação nesse período.')
        return
      }
      const nome = `fintrack_${faixa.nome}.${formato}`
      const blob = formato === 'xlsx' ? await gerarXlsx(linhas, incluirIgnoradas) : gerarCsv(linhas, incluirIgnoradas)
      if (acao === 'baixar') {
        baixar(blob, nome)
        setMsg(
          `${linhas.length} transações exportadas em ${nome}.` +
            (isNative ? ' Se o download não começar no celular, use "Compartilhar".' : ''),
        )
      } else {
        const ok = await compartilhar(blob, nome).catch((e: unknown) => {
          if ((e as Error)?.name === 'AbortError') return true // usuário fechou a janela
          throw e
        })
        if (ok) setMsg(`${linhas.length} transações prontas para compartilhar.`)
        else {
          // Sem compartilhamento de arquivos nesta WebView: oferece o CSV como texto.
          setCsvTexto((await gerarCsv(linhas, incluirIgnoradas).text()).replace(/^\uFEFF/, ''))
          setMsg(
            'Este aparelho não deixa compartilhar arquivos pelo app. Copie o CSV abaixo e cole numa planilha, ou abra o FinTrack no navegador do computador para baixar.',
          )
        }
      }
    } catch (e) {
      setErro('Não foi possível exportar: ' + (e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function copiar() {
    if (!csvTexto) return
    try {
      await navigator.clipboard.writeText(csvTexto)
      setMsg('CSV copiado. Cole numa planilha (Google Planilhas ou Excel).')
    } catch {
      setMsg('Não foi possível copiar automaticamente: selecione o texto e copie.')
    }
  }

  return (
    <div className="f5-bloco stack">
      <h3>Exportar para planilha</h3>
      <div className="f5-linha">
        <label>
          Período
          <select value={periodo} onChange={(e) => setPeriodo(e.target.value as Periodo)}>
            <option value="mes">Mês atual</option>
            <option value="mes_anterior">Mês anterior</option>
            <option value="ano">Este ano</option>
            <option value="personalizado">Personalizado</option>
          </select>
        </label>
        {periodo === 'personalizado' && (
          <>
            <label>
              De
              <input type="date" value={ini} max={fim} onChange={(e) => setIni(e.target.value)} />
            </label>
            <label>
              Até
              <input type="date" value={fim} min={ini} onChange={(e) => setFim(e.target.value)} />
            </label>
          </>
        )}
      </div>
      <label className="f5-opcao">
        <input type="checkbox" checked={incluirIgnoradas} onChange={(e) => setIncluirIgnoradas(e.target.checked)} />
        Incluir transações ignoradas
      </label>
      {!faixa && <p className="error small">Escolha datas válidas (início antes do fim).</p>}
      <div className="botoes">
        <button onClick={() => gerar('xlsx', 'baixar')} disabled={busy || !faixa}>
          Baixar .xlsx
        </button>
        <button className="ghost" onClick={() => gerar('csv', 'baixar')} disabled={busy || !faixa}>
          Baixar .csv
        </button>
        {isNative && (
          <>
            <button className="ghost" onClick={() => gerar('xlsx', 'compartilhar')} disabled={busy || !faixa}>
              Compartilhar .xlsx
            </button>
            <button className="ghost" onClick={() => gerar('csv', 'compartilhar')} disabled={busy || !faixa}>
              Compartilhar .csv
            </button>
          </>
        )}
      </div>
      {busy && <p className="muted small">Gerando planilha…</p>}
      {msg && <p className="muted small">{msg}</p>}
      {erro && <p className="error small">{erro}</p>}
      {csvTexto && (
        <>
          <textarea readOnly rows={6} value={csvTexto} style={{ width: '100%', fontSize: '0.75rem' }} />
          <div className="botoes">
            <button onClick={copiar}>Copiar CSV</button>
          </div>
        </>
      )}
    </div>
  )
}
