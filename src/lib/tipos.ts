// Formato das tabelas do Supabase (ver supabase/migrations). numeric chega como string ou number.
export type Conta = {
  id: string
  nome: string
  tipo: 'corrente' | 'cartao' | 'investimento' | 'dinheiro' | 'outro'
  instituicao: string | null
  final_cartao: string | null
  monitorada: boolean
  dia_fechamento: number | null
  dia_vencimento: number | null
  saldo_inicial: number | string
  decidida?: boolean // Fase 2: usuário já decidiu se monitora este cartão
}

export type Categoria = {
  id: string
  nome: string
  tipo: 'despesa' | 'receita' | 'transferencia'
  cor: string
  icone: string | null
}

export type Transacao = {
  id: string
  conta_id: string | null
  categoria_id: string | null
  notificacao_id: number | null
  data: string
  valor: number | string // negativo = saída
  tipo: 'despesa' | 'receita' | 'transferencia'
  descricao: string | null
  estabelecimento: string | null
  origem: 'notificacao' | 'manual' | 'importacao'
  parcela_atual: number | null
  parcelas_total: number | null
  ignorada: boolean
  conta_fixa_id: string | null // ligado a uma conta fixa (Fase 3)
  duplicada_de?: string | null // Fase 2: mesma compra vinda de outro app
  externo_id?: string | null // confirmada pelo banco (Open Finance)
  externo_ausente?: boolean // o banco deixou de informar
}

export type RegraCategoria = { id: string; padrao: string; categoria_id: string }
export type Orcamento = { id: string; categoria_id: string; limite: number | string }
export type ContaFixa = {
  id: string
  nome: string
  valor: number | string
  dia_vencimento: number
  categoria_id: string | null
  conta_id: string | null
  padrao: string | null
  lembrar_dias_antes: number
  ativa: boolean
}
export type Saldo = { id: string; conta_id: string; data: string; valor: number | string }
