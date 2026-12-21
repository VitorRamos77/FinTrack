-- Fase 4 — análise: dashboard do mês, gastos fora do padrão e patrimônio líquido.
-- Todos os objetos têm prefixo fase4_. Meses no fuso America/Sao_Paulo.
-- Transações ignoradas ficam fora de tudo. Valor negativo = saída.

-- R$ 1.234,56 (casas = 0 para "R$ 25").
create or replace function public.fase4_brl(v numeric, casas int default 2)
returns text language sql immutable security invoker set search_path = '' as $$
  select case when v < 0 then '-' else '' end || 'R$ ' ||
    translate(
      to_char(abs(round(v, casas)), case when casas = 0 then 'FM999,999,999,990' else 'FM999,999,999,990.00' end),
      ',.', '.,')
$$;

-- "dezembro" a partir de uma data.
create or replace function public.fase4_nome_mes(d date)
returns text language sql immutable security invoker set search_path = '' as $$
  select (array['janeiro','fevereiro','março','abril','maio','junho','julho','agosto',
                'setembro','outubro','novembro','dezembro'])[extract(month from d)::int]
$$;

create or replace function public.fase4_texto_compra(estabelecimento text, valor numeric, normal numeric, anteriores int)
returns text language sql immutable security invoker set search_path = '' as $$
  select case
    when anteriores = 0 then
      'Compra alta num lugar novo: ' || estabelecimento || ', ' || public.fase4_brl(valor)
    else
      'Gasto alto no ' || estabelecimento || ': ' || public.fase4_brl(valor) ||
      ' (o normal é ~' || public.fase4_brl(normal, case when normal >= 10 then 0 else 2 end) || ')'
  end
$$;

create or replace function public.fase4_texto_categoria(nome text, mes date, total numeric, media numeric)
returns text language sql immutable security invoker set search_path = '' as $$
  select nome || ' acima do normal em ' || public.fase4_nome_mes(mes) || ': ' || public.fase4_brl(total) ||
    ' (a média é ~' || public.fase4_brl(media, case when media >= 10 then 0 else 2 end) || ')'
$$;

-- Regra (a): despesa > 3x a mediana das despesas anteriores no mesmo estabelecimento
-- (com pelo menos 3 anteriores) ou > R$ 500 num estabelecimento nunca visto.
-- SECURITY INVOKER: chamada pelo app, a RLS limita aos dados do próprio usuário.
create or replace function public.fase4_compras_fora_do_padrao(
  p_user uuid, p_ini timestamptz, p_fim timestamptz, p_tx uuid default null)
returns table (transacao_id uuid, data timestamptz, estabelecimento text, valor numeric, normal numeric, anteriores int)
language sql stable security invoker set search_path = '' as $$
  select t.id, t.data, t.estabelecimento, -t.valor, h.mediana, h.n
  from public.transacoes t
  cross join lateral (
    select count(*)::int as n,
           (percentile_cont(0.5) within group (order by -p.valor))::numeric as mediana
    from public.transacoes p
    where p.user_id = t.user_id
      and p.estabelecimento = t.estabelecimento
      and p.tipo = 'despesa' and not p.ignorada and p.valor < 0
      and p.data < t.data and p.id <> t.id
  ) h
  where t.user_id = p_user
    and t.tipo = 'despesa' and not t.ignorada and t.valor < 0
    and coalesce(t.estabelecimento, '') <> ''
    and t.data >= p_ini and t.data < p_fim
    and (p_tx is null or t.id = p_tx)
    and ((h.n >= 3 and -t.valor > 3 * h.mediana) or (h.n = 0 and -t.valor > 500))
$$;

-- Regra (b): total do mês da categoria > média + 2 desvios-padrão dos 6 meses anteriores
-- (meses com algum lançamento; pelo menos 3). Para evitar alarme por centavos, o excesso
-- sobre a média também precisa ser de pelo menos R$ 50.
create or replace function public.fase4_categorias_fora_do_padrao(
  p_user uuid, p_mes date, p_categoria uuid default null)
returns table (categoria_id uuid, nome text, cor text, total numeric, media numeric, desvio numeric, meses int)
language sql stable security invoker set search_path = '' as $$
  with lim as (select date_trunc('month', p_mes::timestamp)::date as m),
  tx as (
    select t.categoria_id, t.tipo, t.valor,
           date_trunc('month', t.data at time zone 'America/Sao_Paulo')::date as mes
    from public.transacoes t, lim
    where t.user_id = p_user and not t.ignorada
      and t.data >= ((lim.m - interval '6 months') at time zone 'America/Sao_Paulo')
      and t.data < ((lim.m + interval '1 month') at time zone 'America/Sao_Paulo')
  ),
  hist_meses as (select distinct tx.mes from tx, lim where tx.mes < lim.m),
  atual as (
    select tx.categoria_id, sum(-tx.valor) as total
    from tx, lim
    where tx.mes = lim.m and tx.tipo = 'despesa' and tx.categoria_id is not null
      and (p_categoria is null or tx.categoria_id = p_categoria)
    group by tx.categoria_id
  ),
  hist as (
    select a.categoria_id, hm.mes,
           coalesce((select sum(-x.valor) from tx x
                     where x.categoria_id = a.categoria_id and x.mes = hm.mes and x.tipo = 'despesa'), 0) as total
    from atual a cross join hist_meses hm
  ),
  est as (
    select h.categoria_id, avg(h.total) as media, coalesce(stddev_samp(h.total), 0) as desvio, count(*)::int as meses
    from hist h group by h.categoria_id
  )
  select a.categoria_id, c.nome, c.cor, a.total, round(e.media, 2), round(e.desvio, 2), e.meses
  from atual a
  join est e on e.categoria_id = a.categoria_id
  join public.categorias c on c.id = a.categoria_id
  where e.meses >= 3
    and a.total > e.media + 2 * e.desvio
    and a.total - e.media >= 50
$$;

-- Lista "Fora do padrão" de um mês, calculada na hora (para o dashboard).
create or replace function public.fase4_fora_do_padrao(inicio date)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with lim as (
    select date_trunc('month', inicio::timestamp)::date as m
  ),
  compras as (
    select jsonb_build_object(
      'tipo', 'compra', 'transacao_id', c.transacao_id, 'data', c.data,
      'estabelecimento', c.estabelecimento, 'valor', c.valor, 'normal', round(c.normal, 2),
      'texto', public.fase4_texto_compra(c.estabelecimento, c.valor, c.normal, c.anteriores)) as j,
      c.data as ordem
    from lim, public.fase4_compras_fora_do_padrao(
      (select auth.uid()),
      lim.m::timestamp at time zone 'America/Sao_Paulo',
      (lim.m + interval '1 month') at time zone 'America/Sao_Paulo') c
  ),
  cats as (
    select jsonb_build_object(
      'tipo', 'categoria', 'categoria_id', k.categoria_id, 'nome', k.nome, 'cor', k.cor,
      'valor', k.total, 'normal', k.media,
      'texto', public.fase4_texto_categoria(k.nome, lim.m, k.total, k.media)) as j
    from lim, public.fase4_categorias_fora_do_padrao((select auth.uid()), lim.m) k
  )
  select coalesce((select jsonb_agg(j) from cats), '[]'::jsonb) ||
         coalesce((select jsonb_agg(j order by ordem desc) from compras), '[]'::jsonb)
$$;

-- Resumo do mês para a aba Início.
create or replace function public.fase4_resumo_mes(inicio date)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with lim as (
    select date_trunc('month', inicio::timestamp)::date as m
  ),
  tx as (
    select t.id, t.valor, t.tipo, t.categoria_id,
           coalesce(nullif(t.estabelecimento, ''), nullif(t.descricao, ''), 'Sem nome') as lugar,
           date_trunc('month', t.data at time zone 'America/Sao_Paulo')::date as mes
    from public.transacoes t, lim
    where t.user_id = (select auth.uid()) and not t.ignorada
      and t.data >= ((lim.m - interval '5 months') at time zone 'America/Sao_Paulo')
      and t.data < ((lim.m + interval '1 month') at time zone 'America/Sao_Paulo')
  ),
  meses as (
    select generate_series(lim.m - interval '5 months', lim.m::timestamp, interval '1 month')::date as mes from lim
  ),
  por_mes as (
    select ms.mes,
           coalesce(sum(-tx.valor) filter (where tx.tipo = 'despesa'), 0) as gastos,
           coalesce(sum(tx.valor) filter (where tx.tipo = 'receita'), 0) as receitas,
           count(tx.id) as qtd
    from meses ms left join tx on tx.mes = ms.mes
    group by ms.mes
  ),
  atual as (select * from por_mes, lim where por_mes.mes = lim.m),
  media as (
    select avg(p.gastos) as media, count(*) as meses
    from por_mes p, lim
    where p.mes < lim.m and p.mes >= lim.m - interval '3 months' and p.qtd > 0
  ),
  cats as (
    select tx.categoria_id, coalesce(c.nome, 'Sem categoria') as nome, coalesce(c.cor, '#adb5bd') as cor,
           sum(-tx.valor) as total
    from tx join lim on tx.mes = lim.m
    left join public.categorias c on c.id = tx.categoria_id
    where tx.tipo = 'despesa'
    group by tx.categoria_id, c.nome, c.cor
    having sum(-tx.valor) > 0
  ),
  lugares as (
    select tx.lugar, sum(-tx.valor) as total, count(*) as qtd
    from tx join lim on tx.mes = lim.m
    where tx.tipo = 'despesa'
    group by tx.lugar
    having sum(-tx.valor) > 0
    order by 2 desc, 1
    limit 10
  )
  select jsonb_build_object(
    'mes', (select m from lim),
    'gastos', (select gastos from atual),
    'receitas', (select receitas from atual),
    'saldo', (select receitas - gastos from atual),
    'qtd', (select qtd from atual),
    'media_3m', (select round(media, 2) from media),
    'meses_media', (select meses from media),
    'por_categoria', coalesce((select jsonb_agg(jsonb_build_object(
        'categoria_id', categoria_id, 'nome', nome, 'cor', cor, 'total', total) order by total desc) from cats), '[]'::jsonb),
    'top_estabelecimentos', coalesce((select jsonb_agg(jsonb_build_object(
        'estabelecimento', lugar, 'total', total, 'qtd', qtd) order by total desc, lugar) from lugares), '[]'::jsonb),
    'evolucao', (select jsonb_agg(jsonb_build_object(
        'mes', mes, 'gastos', gastos, 'receitas', receitas) order by mes) from por_mes),
    'fora_do_padrao', public.fase4_fora_do_padrao((select m from lim))
  )
$$;

-- Saldo de uma conta num instante (cartão: negativo = fatura aberta).
--  * investimento: última foto em saldos (sem nenhuma foto: saldo_inicial);
--  * cartão: despesas desde o último fechamento (sem dia_fechamento: desde o dia 1),
--    ou a foto do saldo tirada dentro da fatura atual + despesas depois dela;
--  * demais: última foto + transações depois dela; sem foto anterior, a primeira foto
--    posterior menos as transações entre as duas datas; sem foto: saldo_inicial + transações.
-- A foto vale até o momento em que foi registrada (criado_em) ou o fim do dia, o que vier antes.
create or replace function public.fase4_saldo_conta(p_conta uuid, p_ate timestamptz default now())
returns numeric language plpgsql stable security invoker set search_path = '' as $$
declare
  c public.contas;
  d date := (p_ate at time zone 'America/Sao_Paulo')::date;
  v_fech date;
  v_valor numeric;
  v_corte timestamptz;
begin
  select * into c from public.contas where id = p_conta;
  if not found then return null; end if;

  if c.tipo = 'investimento' then
    select s.valor into v_valor from public.saldos s
    where s.conta_id = c.id and s.data <= d order by s.data desc limit 1;
    if found then return v_valor; end if;
    if exists (select 1 from public.saldos s where s.conta_id = c.id) then return 0; end if;
    return c.saldo_inicial;
  end if;

  if c.tipo = 'cartao' then
    if c.dia_fechamento is null then
      v_fech := date_trunc('month', d::timestamp)::date;
    else
      v_fech := date_trunc('month', d::timestamp)::date
        + (least(c.dia_fechamento, extract(day from date_trunc('month', d::timestamp) + interval '1 month - 1 day')::int) - 1);
      if v_fech > d then
        v_fech := (date_trunc('month', d::timestamp) - interval '1 month')::date
          + (least(c.dia_fechamento, extract(day from date_trunc('month', d::timestamp) - interval '1 day')::int) - 1);
      end if;
    end if;
    select s.valor, least(s.criado_em, (s.data + 1)::timestamp at time zone 'America/Sao_Paulo')
      into v_valor, v_corte
    from public.saldos s
    where s.conta_id = c.id and s.data >= v_fech
      and least(s.criado_em, (s.data + 1)::timestamp at time zone 'America/Sao_Paulo') <= p_ate
    order by s.data desc limit 1;
    if not found then
      v_valor := 0;
      v_corte := v_fech::timestamp at time zone 'America/Sao_Paulo';
      return coalesce((select sum(t.valor) from public.transacoes t
        where t.conta_id = c.id and not t.ignorada and t.tipo = 'despesa'
          and t.data >= v_corte and t.data <= p_ate), 0);
    end if;
    return v_valor + coalesce((select sum(t.valor) from public.transacoes t
      where t.conta_id = c.id and not t.ignorada and t.tipo = 'despesa'
        and t.data > v_corte and t.data <= p_ate), 0);
  end if;

  -- corrente, dinheiro, outro
  select s.valor, least(s.criado_em, (s.data + 1)::timestamp at time zone 'America/Sao_Paulo')
    into v_valor, v_corte
  from public.saldos s
  where s.conta_id = c.id
    and least(s.criado_em, (s.data + 1)::timestamp at time zone 'America/Sao_Paulo') <= p_ate
  order by s.data desc limit 1;
  if found then
    return v_valor + coalesce((select sum(t.valor) from public.transacoes t
      where t.conta_id = c.id and not t.ignorada and t.data > v_corte and t.data <= p_ate), 0);
  end if;

  select s.valor, least(s.criado_em, (s.data + 1)::timestamp at time zone 'America/Sao_Paulo')
    into v_valor, v_corte
  from public.saldos s
  where s.conta_id = c.id
  order by s.data asc limit 1;
  if found then
    return v_valor - coalesce((select sum(t.valor) from public.transacoes t
      where t.conta_id = c.id and not t.ignorada and t.data > p_ate and t.data <= v_corte), 0);
  end if;

  return c.saldo_inicial + coalesce((select sum(t.valor) from public.transacoes t
    where t.conta_id = c.id and not t.ignorada and t.data <= p_ate), 0);
end $$;

-- Patrimônio de agora: contas com saldo atual e totais.
-- Cartões não monitorados (monitorada = false) ficam de fora.
create or replace function public.fase4_patrimonio()
returns jsonb language sql stable security invoker set search_path = '' as $$
  with cs as (
    select c.id, c.nome, c.tipo, c.instituicao, c.final_cartao, c.dia_fechamento, c.dia_vencimento,
           public.fase4_saldo_conta(c.id, now()) as saldo,
           (select jsonb_build_object('data', s.data, 'valor', s.valor)
              from public.saldos s where s.conta_id = c.id order by s.data desc limit 1) as ultimo_saldo
    from public.contas c
    where c.user_id = (select auth.uid()) and not (c.tipo = 'cartao' and not c.monitorada)
  )
  select jsonb_build_object(
    'contas', coalesce((select jsonb_agg(jsonb_build_object(
        'id', id, 'nome', nome, 'tipo', tipo, 'instituicao', instituicao, 'final_cartao', final_cartao,
        'dia_fechamento', dia_fechamento, 'dia_vencimento', dia_vencimento,
        'saldo', saldo, 'ultimo_saldo', ultimo_saldo) order by tipo, nome) from cs), '[]'::jsonb),
    'ativos', coalesce((select sum(saldo) from cs where tipo <> 'cartao'), 0),
    'dividas', coalesce((select -sum(saldo) from cs where tipo = 'cartao'), 0),
    'liquido', coalesce((select sum(saldo) from cs), 0)
  )
$$;

-- Evolução do patrimônio no fim de cada mês (o mês atual vale até agora).
-- Começa no primeiro mês com algum dado (transação ou foto de saldo).
create or replace function public.fase4_evolucao_patrimonio(p_meses int default 12)
returns table (mes date, ativos numeric, dividas numeric, liquido numeric)
language sql stable security invoker set search_path = '' as $$
  with hoje as (select date_trunc('month', (now() at time zone 'America/Sao_Paulo'))::date as m),
  inicio_dados as (
    select date_trunc('month', least(
      (select min(t.data at time zone 'America/Sao_Paulo') from public.transacoes t
        where t.user_id = (select auth.uid()) and not t.ignorada),
      (select min(s.data)::timestamp from public.saldos s where s.user_id = (select auth.uid()))
    ))::date as m
  ),
  meses as (
    select g::date as mes,
           least(now(), (g + interval '1 month') at time zone 'America/Sao_Paulo') as ate
    from hoje, generate_series(hoje.m::timestamp - make_interval(months => greatest(p_meses, 1) - 1), hoje.m::timestamp, interval '1 month') g
    where g >= (select m from inicio_dados)
  ),
  cs as (
    select c.id, c.tipo from public.contas c
    where c.user_id = (select auth.uid()) and not (c.tipo = 'cartao' and not c.monitorada)
  ),
  v as (
    select ms.mes, cs.tipo, public.fase4_saldo_conta(cs.id, ms.ate) as saldo
    from meses ms cross join cs
  )
  select ms.mes,
         coalesce(sum(v.saldo) filter (where v.tipo <> 'cartao'), 0),
         coalesce(-sum(v.saldo) filter (where v.tipo = 'cartao'), 0),
         coalesce(sum(v.saldo), 0)
  from meses ms left join v on v.mes = ms.mes
  group by ms.mes
  order by ms.mes
$$;

-- Trigger: aviso no celular quando uma despesa nova (ou recategorizada) sai do padrão.
-- Só para transações dos últimos 15 dias (importações antigas não geram aviso).
-- Erros aqui nunca impedem a gravação da transação.
create or replace function public.fase4_alerta_fora_do_padrao()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  r record;
  v_mes date;
begin
  if new.ignorada or new.tipo <> 'despesa' or new.valor >= 0 or new.data < now() - interval '15 days' then
    return null;
  end if;
  begin
    for r in select * from public.fase4_compras_fora_do_padrao(new.user_id, '-infinity', 'infinity', new.id) loop
      insert into public.avisos (user_id, tipo, titulo, texto, chave)
      values (new.user_id, 'fora_do_padrao', 'Gasto fora do padrão',
              public.fase4_texto_compra(r.estabelecimento, r.valor, r.normal, r.anteriores),
              'fora_do_padrao:' || new.id)
      on conflict (user_id, chave) do nothing;
    end loop;

    if new.categoria_id is not null then
      v_mes := date_trunc('month', new.data at time zone 'America/Sao_Paulo')::date;
      for r in select * from public.fase4_categorias_fora_do_padrao(new.user_id, v_mes, new.categoria_id) loop
        insert into public.avisos (user_id, tipo, titulo, texto, chave)
        values (new.user_id, 'fora_do_padrao', 'Categoria acima do normal',
                public.fase4_texto_categoria(r.nome, v_mes, r.total, r.media),
                'fora_do_padrao:' || r.categoria_id || ':' || to_char(v_mes, 'YYYY-MM'))
        on conflict (user_id, chave) do nothing;
      end loop;
    end if;
  exception when others then
    raise warning 'fase4_alerta_fora_do_padrao: %', sqlerrm;
  end;
  return null;
end $$;

create trigger fase4_alerta_fora_do_padrao_ins
  after insert on public.transacoes
  for each row execute function public.fase4_alerta_fora_do_padrao();

create trigger fase4_alerta_fora_do_padrao_upd
  after update of categoria_id, valor, ignorada, estabelecimento, tipo on public.transacoes
  for each row
  when (old.categoria_id is distinct from new.categoria_id or old.valor is distinct from new.valor
        or old.ignorada is distinct from new.ignorada or old.estabelecimento is distinct from new.estabelecimento
        or old.tipo is distinct from new.tipo)
  execute function public.fase4_alerta_fora_do_padrao();

-- Permissões.
revoke execute on function public.fase4_alerta_fora_do_padrao() from public, anon, authenticated;

revoke execute on function public.fase4_brl(numeric, int) from public, anon;
revoke execute on function public.fase4_nome_mes(date) from public, anon;
revoke execute on function public.fase4_texto_compra(text, numeric, numeric, int) from public, anon;
revoke execute on function public.fase4_texto_categoria(text, date, numeric, numeric) from public, anon;
revoke execute on function public.fase4_compras_fora_do_padrao(uuid, timestamptz, timestamptz, uuid) from public, anon;
revoke execute on function public.fase4_categorias_fora_do_padrao(uuid, date, uuid) from public, anon;
revoke execute on function public.fase4_fora_do_padrao(date) from public, anon;
revoke execute on function public.fase4_resumo_mes(date) from public, anon;
revoke execute on function public.fase4_saldo_conta(uuid, timestamptz) from public, anon;
revoke execute on function public.fase4_patrimonio() from public, anon;
revoke execute on function public.fase4_evolucao_patrimonio(int) from public, anon;

grant execute on function public.fase4_brl(numeric, int) to authenticated;
grant execute on function public.fase4_nome_mes(date) to authenticated;
grant execute on function public.fase4_texto_compra(text, numeric, numeric, int) to authenticated;
grant execute on function public.fase4_texto_categoria(text, date, numeric, numeric) to authenticated;
grant execute on function public.fase4_compras_fora_do_padrao(uuid, timestamptz, timestamptz, uuid) to authenticated;
grant execute on function public.fase4_categorias_fora_do_padrao(uuid, date, uuid) to authenticated;
grant execute on function public.fase4_fora_do_padrao(date) to authenticated;
grant execute on function public.fase4_resumo_mes(date) to authenticated;
grant execute on function public.fase4_saldo_conta(uuid, timestamptz) to authenticated;
grant execute on function public.fase4_patrimonio() to authenticated;
grant execute on function public.fase4_evolucao_patrimonio(int) to authenticated;
