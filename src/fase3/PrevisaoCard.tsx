import { useState } from 'react'
import { brl } from '../lib/formato'
import { diaMes, type Resumo } from './util'

/** "Previsão para 31/12: sobra R$ X", com a conta aberta em linhas. */
export function PrevisaoCard({ resumo }: { resumo: Resumo }) {
  const p = resumo.previsao
  const [detalhes, setDetalhes] = useState(false)
  const fim = diaMes(resumo.fim_mes)
  const sobra = p.sobra >= 0

  return (
    <section className="card f3-previsao">
      <p className="muted small f3-sem-margem">Previsão para {fim}</p>
      <h2 className={sobra ? 'f3-positivo' : 'f3-negativo'}>
        {sobra ? 'Sobra' : 'Falta'} {brl(Math.abs(p.sobra))}
      </h2>

      <ul className="f3-conta">
        <li>
          <span>Saldo disponível hoje</span>
          <span>{brl(p.saldo_hoje)}</span>
        </li>
        {detalhes &&
          p.contas.map((c) => (
            <li key={c.id} className="f3-sub">
              <span>
                {c.nome}
                {c.base_data ? ` (saldo de ${diaMes(c.base_data)} + lançamentos)` : ' (saldo inicial + lançamentos)'}
              </span>
              <span>{brl(c.saldo)}</span>
            </li>
          ))}
        {p.faturas > 0 && (
          <li>
            <span>Faturas de cartão até {fim}</span>
            <span>− {brl(p.faturas)}</span>
          </li>
        )}
        {detalhes &&
          p.cartoes.map((c) => (
            <li key={c.id} className="f3-sub">
              <span>
                {c.nome} (vence {diaMes(c.vencimento)}, fechou {diaMes(c.fechamento)})
              </span>
              <span>{brl(c.valor)}</span>
            </li>
          ))}
        <li>
          <span>Contas fixas que faltam pagar</span>
          <span>− {brl(p.fixas_pendentes)}</span>
        </li>
        {p.receitas_pendentes > 0 && (
          <li>
            <span>Receitas fixas a receber</span>
            <span>+ {brl(p.receitas_pendentes)}</span>
          </li>
        )}
        <li>
          <span>
            Gastos do dia a dia: {brl(p.media_diaria)}/dia × {resumo.dias_restantes}{' '}
            {resumo.dias_restantes === 1 ? 'dia' : 'dias'}
          </span>
          <span>− {brl(p.gastos_previstos)}</span>
        </li>
        <li className="f3-total">
          <span>{sobra ? 'Sobra prevista' : 'Falta prevista'}</span>
          <span>{brl(p.sobra)}</span>
        </li>
      </ul>

      {detalhes && (
        <p className="muted small">
          A média diária usa os gastos dos últimos {p.dias_historico || 0} dias antes de hoje ({brl(p.gasto_variavel_periodo)}),
          sem as contas fixas. Os dias contados são os que faltam depois de hoje.
        </p>
      )}
      {p.contas.length === 0 && (
        <p className="muted small">Cadastre suas contas correntes (e o saldo delas) para a previsão ficar certa.</p>
      )}
      <button className="link f3-sem-margem" onClick={() => setDetalhes(!detalhes)}>
        {detalhes ? 'Esconder detalhes' : 'Ver de onde vem cada número'}
      </button>
    </section>
  )
}
