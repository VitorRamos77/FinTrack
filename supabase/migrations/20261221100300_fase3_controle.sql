-- Fase 3 — controle: orçamento com alertas, contas fixas com lembrete e previsão do fim do mês.
-- Convenção: contas_fixas.valor negativo = conta a pagar, positivo = receita fixa esperada.
-- Datas no fuso do usuário (America/Sao_Paulo).

-- Liga um lançamento à conta fixa que ele paga (botão "marcar como paga").
alter table public.transacoes
  add column if not exists conta_fixa_id uuid references public.contas_fixas (id) on delete set null;
create index if not exists transacoes_conta_fixa on public.transacoes (conta_fixa_id);

-- ---------- utilitários ----------

-- Hoje em Brasília.
create or replace function public.fase3_hoje()
returns date language sql stable set search_path = '' as $$
  select (now() at time zone 'America/Sao_Paulo')::date
$$;

-- Dia de vencimento no mês de p_mes; dia 31 em mês curto vira o último dia.
create or replace function public.fase3_vencimento(p_mes date, p_dia int)
returns date language sql immutable set search_path = '' as $$
  select date_trunc('month', p_mes)::date
    + (least(p_dia, extract(day from date_trunc('month', p_mes) + interval '1 month - 1 day')::int) - 1)
$$;

-- "R$ 1.234" ou "R$ 1.234,50".
create or replace function public.fase3_brl(v numeric)
returns text language sql immutable set search_path = '' as $$
  select 'R$ ' || case when v < 0 then '-' else '' end
    || translate(
         to_char(abs(v), case when abs(v) = trunc(abs(v)) then 'FM999,999,999,990' else 'FM999,999,999,990.00' end),
         ',.', '.,')
$$;

create or replace function public.fase3_nome_mes(d date)
returns text language sql immutable set search_path = '' as $$
  select (array['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto',
                'setembro', 'outubro', 'novembro', 'dezembro'])[extract(month from d)::int]
$$;

-- ---------- contas fixas: pagamento do mês ----------

-- Lançamento do mês de p_mes que paga a conta fixa (ou null):
-- marcado à mão, ou estabelecimento/descrição contém o padrão, ou mesmo valor (±5%) e categoria
-- até 7 dias do vencimento.
create or replace function public.fase3_pagamento_conta_fixa(p_cf public.contas_fixas, p_mes date)
returns uuid language sql stable security invoker set search_path = '' as $$
  select t.id
  from public.transacoes t
  where t.user_id = p_cf.user_id
    and not t.ignorada
    and t.data >= (date_trunc('month', p_mes)::date::timestamp at time zone 'America/Sao_Paulo')
    and t.data < ((date_trunc('month', p_mes) + interval '1 month')::date::timestamp at time zone 'America/Sao_Paulo')
    and sign(t.valor) = sign(p_cf.valor)
    and (t.conta_fixa_id is null or t.conta_fixa_id = p_cf.id)
    and (
      t.conta_fixa_id = p_cf.id
      or (nullif(btrim(p_cf.padrao), '') is not null
          and (t.estabelecimento ilike '%' || btrim(p_cf.padrao) || '%'
               or t.descricao ilike '%' || btrim(p_cf.padrao) || '%'))
      or (p_cf.categoria_id is not null
          and t.categoria_id = p_cf.categoria_id
          and abs(t.valor - p_cf.valor) <= abs(p_cf.valor) * 0.05
          and abs((t.data at time zone 'America/Sao_Paulo')::date
                  - public.fase3_vencimento(p_mes, p_cf.dia_vencimento)) <= 7)
    )
  order by (t.conta_fixa_id is not null) desc, t.data
  limit 1
$$;

-- Contas fixas do usuário com o status no mês de p_hoje: paga / pendente / atrasada / inativa.
create or replace function public.fase3_contas_fixas_do_mes(p_hoje date default null)
returns table (
  id uuid, nome text, valor numeric, dia_vencimento int, vencimento date, categoria_id uuid, conta_id uuid,
  padrao text, lembrar_dias_antes int, ativa boolean, status text, transacao_id uuid
)
language sql stable security invoker set search_path = '' as $$
  with h as (select coalesce(p_hoje, public.fase3_hoje()) as hoje)
  select cf.id, cf.nome, cf.valor, cf.dia_vencimento,
         public.fase3_vencimento(h.hoje, cf.dia_vencimento),
         cf.categoria_id, cf.conta_id, cf.padrao, cf.lembrar_dias_antes, cf.ativa,
         case
           when not cf.ativa then 'inativa'
           when p.tid is not null then 'paga'
           when h.hoje > public.fase3_vencimento(h.hoje, cf.dia_vencimento) then 'atrasada'
           else 'pendente'
         end,
         p.tid
  from public.contas_fixas cf
  cross join h
  cross join lateral (select public.fase3_pagamento_conta_fixa(cf, h.hoje) as tid) p
  where cf.user_id = (select auth.uid())
  order by cf.ativa desc, cf.dia_vencimento, cf.nome
$$;

-- ---------- orçamento: alertas de 80% e 100% ----------

create or replace function public.fase3_alerta_orcamento()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_mes date;
  v_limite numeric;
  v_gasto numeric;
  v_pct numeric;
  v_nome text;
  v_chave text;
begin
  if new.ignorada or new.tipo <> 'despesa' or new.categoria_id is null then
    return null;
  end if;
  if tg_op = 'UPDATE'
     and old.valor = new.valor and old.categoria_id is not distinct from new.categoria_id
     and old.tipo = new.tipo and old.ignorada = new.ignorada and old.data = new.data then
    return null;
  end if;

  v_mes := date_trunc('month', new.data at time zone 'America/Sao_Paulo')::date;
  -- Só o mês corrente (importar meses antigos não gera aviso).
  if v_mes <> date_trunc('month', public.fase3_hoje())::date then
    return null;
  end if;

  select o.limite into v_limite
  from public.orcamentos o
  where o.user_id = new.user_id and o.categoria_id = new.categoria_id;
  if v_limite is null then
    return null;
  end if;

  select coalesce(-sum(t.valor), 0) into v_gasto
  from public.transacoes t
  where t.user_id = new.user_id
    and t.categoria_id = new.categoria_id
    and t.tipo = 'despesa'
    and not t.ignorada
    and t.data >= (v_mes::timestamp at time zone 'America/Sao_Paulo')
    and t.data < ((v_mes + interval '1 month')::timestamp at time zone 'America/Sao_Paulo');

  v_pct := v_gasto / v_limite * 100;
  if v_pct < 80 then
    return null;
  end if;

  select c.nome into v_nome from public.categorias c where c.id = new.categoria_id;
  v_chave := 'orcamento:' || new.categoria_id || ':' || to_char(v_mes, 'YYYY-MM');

  if v_pct >= 100 then
    insert into public.avisos (user_id, tipo, titulo, texto, chave)
    values (new.user_id, 'orcamento', 'Orçamento estourado: ' || v_nome,
            format('%s: você passou do orçamento de %s (%s de %s, %s%%)',
                   v_nome, public.fase3_nome_mes(v_mes), public.fase3_brl(v_gasto), public.fase3_brl(v_limite),
                   floor(v_pct)),
            v_chave || ':100')
    on conflict (user_id, chave) do nothing;
  elsif not exists (select 1 from public.avisos a where a.user_id = new.user_id and a.chave = v_chave || ':100') then
    insert into public.avisos (user_id, tipo, titulo, texto, chave)
    values (new.user_id, 'orcamento', 'Orçamento quase no limite: ' || v_nome,
            format('%s: você já usou %s%% do orçamento de %s (%s de %s)',
                   v_nome, floor(v_pct), public.fase3_nome_mes(v_mes), public.fase3_brl(v_gasto),
                   public.fase3_brl(v_limite)),
            v_chave || ':80')
    on conflict (user_id, chave) do nothing;
  end if;
  return null;
end $$;

drop trigger if exists fase3_alerta_orcamento on public.transacoes;
create trigger fase3_alerta_orcamento
  after insert or update on public.transacoes
  for each row execute function public.fase3_alerta_orcamento();

-- ---------- contas fixas: lembretes diários (pg_cron) ----------

-- Avisa contas a pagar que vencem em até lembrar_dias_antes dias e ainda não foram pagas no mês;
-- e, do dia seguinte ao vencimento em diante, uma vez, se continuar pendente. Retorna avisos criados.
create or replace function public.fase3_lembrar_contas_fixas(p_hoje date default null)
returns int language plpgsql security definer set search_path = '' as $$
declare
  v_hoje date := coalesce(p_hoje, public.fase3_hoje());
  v_mes text := to_char(v_hoje, 'YYYY-MM');
  r public.contas_fixas%rowtype;
  v_venc date;
  v_dias int;
  v_quando text;
  v_linhas int;
  v_total int := 0;
begin
  for r in select * from public.contas_fixas cf where cf.ativa and cf.valor < 0 loop
    v_venc := public.fase3_vencimento(v_hoje, r.dia_vencimento);
    v_dias := v_venc - v_hoje;
    continue when v_dias > greatest(r.lembrar_dias_antes, 0);
    continue when public.fase3_pagamento_conta_fixa(r, v_hoje) is not null;

    if v_dias >= 0 then
      v_quando := case v_dias when 0 then 'vence hoje' when 1 then 'vence amanhã' else 'vence em ' || v_dias || ' dias' end;
      insert into public.avisos (user_id, tipo, titulo, texto, chave)
      values (r.user_id, 'conta_fixa', 'Conta a pagar: ' || r.nome,
              format('%s %s (%s): %s', r.nome, v_quando, to_char(v_venc, 'DD/MM'), public.fase3_brl(-r.valor)),
              'conta_fixa:' || r.id || ':' || v_mes)
      on conflict (user_id, chave) do nothing;
    else
      insert into public.avisos (user_id, tipo, titulo, texto, chave)
      values (r.user_id, 'conta_fixa', 'Conta atrasada: ' || r.nome,
              format('%s venceu em %s e ainda não aparece como paga (%s).', r.nome, to_char(v_venc, 'DD/MM'),
                     public.fase3_brl(-r.valor)),
              'conta_fixa:' || r.id || ':' || v_mes || ':atrasada')
      on conflict (user_id, chave) do nothing;
    end if;
    get diagnostics v_linhas = row_count;
    v_total := v_total + v_linhas;
  end loop;
  return v_total;
end $$;

-- ---------- resumo da aba Controle (orçamentos, contas fixas, previsão) ----------

create or replace function public.fase3_resumo_controle(p_hoje date default null)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  v_tz constant text := 'America/Sao_Paulo';
  v_hoje date := coalesce(p_hoje, public.fase3_hoje());
  v_ini date := date_trunc('month', v_hoje)::date;
  v_fim date := (date_trunc('month', v_hoje) + interval '1 month - 1 day')::date;
  v_dias_rest int;
  v_categorias jsonb;
  v_contas jsonb;
  v_cartoes jsonb;
  v_fixas jsonb;
  v_saldo numeric;
  v_faturas numeric;
  v_fixas_desp numeric;
  v_fixas_rec numeric;
  v_primeiro date;
  v_dias_hist int;
  v_gasto_var numeric;
  v_media numeric;
  v_previstos numeric;
begin
  if (select auth.uid()) is null then
    raise exception 'não autenticado';
  end if;
  v_dias_rest := v_fim - v_hoje;

  -- Categorias de despesa: gasto no mês, limite e média dos 3 meses anteriores.
  select coalesce(jsonb_agg(x order by x ->> 'nome'), '[]'::jsonb) into v_categorias
  from (
    select jsonb_build_object(
      'categoria_id', c.id, 'nome', c.nome, 'cor', c.cor, 'orcamento_id', o.id, 'limite', o.limite,
      'gasto', coalesce((
        select -sum(t.valor) from public.transacoes t
        where t.categoria_id = c.id and t.tipo = 'despesa' and not t.ignorada
          and t.data >= (v_ini::timestamp at time zone v_tz)
          and t.data < ((v_fim + 1)::timestamp at time zone v_tz)), 0),
      'media_3m', coalesce((
        select round(-sum(t.valor) / 3, 2) from public.transacoes t
        where t.categoria_id = c.id and t.tipo = 'despesa' and not t.ignorada
          and t.data >= ((v_ini - interval '3 months')::date::timestamp at time zone v_tz)
          and t.data < (v_ini::timestamp at time zone v_tz)), 0)
    ) as x
    from public.categorias c
    left join public.orcamentos o on o.categoria_id = c.id
    where c.tipo = 'despesa'
  ) s;

  -- Saldo de hoje: contas correntes e dinheiro.
  select coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'nome', q.nome, 'tipo', q.tipo, 'saldo', q.saldo,
                                               'base_data', q.base_data) order by q.nome), '[]'::jsonb),
         coalesce(sum(q.saldo), 0)
  into v_contas, v_saldo
  from (
    select k.id, k.nome, k.tipo, s.data as base_data,
           coalesce(s.valor, k.saldo_inicial) + coalesce((
             select sum(t.valor) from public.transacoes t
             where t.conta_id = k.id and not t.ignorada
               and (s.data is null or t.data >= ((s.data + 1)::timestamp at time zone v_tz))
               and t.data < ((v_hoje + 1)::timestamp at time zone v_tz)), 0) as saldo
    from public.contas k
    left join lateral (
      select sd.data, sd.valor from public.saldos sd
      where sd.conta_id = k.id and sd.data <= v_hoje
      order by sd.data desc limit 1
    ) s on true
    where k.tipo in ('corrente', 'dinheiro')
  ) q;

  -- Faturas de cartão que vencem de hoje até o fim do mês (compras entre os dois últimos fechamentos;
  -- sem dia de fechamento, considera 7 dias antes do vencimento).
  select coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'nome', q.nome, 'vencimento', q.venc,
                                               'fechamento', q.fech, 'valor', q.valor) order by q.venc), '[]'::jsonb),
         coalesce(sum(q.valor), 0)
  into v_cartoes, v_faturas
  from (
    select k.id, k.nome, d.venc, d.fech,
           greatest(0, coalesce((
             select -sum(t.valor) from public.transacoes t
             where t.conta_id = k.id and not t.ignorada and t.tipo <> 'transferencia'
               and t.data >= ((d.fech_ant + 1)::timestamp at time zone v_tz)
               and t.data < ((d.fech + 1)::timestamp at time zone v_tz)), 0)) as valor
    from public.contas k
    cross join lateral (
      select public.fase3_vencimento(v_hoje, k.dia_vencimento) as venc,
             case when k.dia_fechamento is null then public.fase3_vencimento(v_hoje, k.dia_vencimento) - 7
                  when k.dia_fechamento < k.dia_vencimento then public.fase3_vencimento(v_hoje, k.dia_fechamento)
                  else public.fase3_vencimento(v_ini - 1, k.dia_fechamento) end as fech,
             case when k.dia_fechamento is null then public.fase3_vencimento(v_ini - 1, k.dia_vencimento) - 7
                  when k.dia_fechamento < k.dia_vencimento then public.fase3_vencimento(v_ini - 1, k.dia_fechamento)
                  else public.fase3_vencimento((v_ini - interval '1 month')::date - 1, k.dia_fechamento) end as fech_ant
    ) d
    where k.tipo = 'cartao' and k.dia_vencimento is not null and d.venc >= v_hoje
  ) q;

  -- Contas fixas do mês.
  select coalesce(jsonb_agg(to_jsonb(f)), '[]'::jsonb),
         coalesce(sum(-f.valor) filter (where f.ativa and f.status <> 'paga' and f.valor < 0), 0),
         coalesce(sum(f.valor) filter (where f.ativa and f.status <> 'paga' and f.valor > 0), 0)
  into v_fixas, v_fixas_desp, v_fixas_rec
  from public.fase3_contas_fixas_do_mes(v_hoje) f;

  -- Média diária dos gastos variáveis: 60 dias antes de hoje (ou desde o primeiro lançamento),
  -- sem os lançamentos de contas fixas.
  select min((t.data at time zone v_tz)::date) into v_primeiro from public.transacoes t;
  v_dias_hist := case when v_primeiro is null or v_primeiro >= v_hoje then 0 else least(60, v_hoje - v_primeiro) end;

  select coalesce(-sum(t.valor), 0) into v_gasto_var
  from public.transacoes t
  where t.tipo = 'despesa' and not t.ignorada and t.conta_fixa_id is null
    and t.data >= ((v_hoje - v_dias_hist)::timestamp at time zone v_tz)
    and t.data < (v_hoje::timestamp at time zone v_tz)
    and not exists (
      select 1 from public.contas_fixas cf
      where nullif(btrim(cf.padrao), '') is not null
        and (t.estabelecimento ilike '%' || btrim(cf.padrao) || '%' or t.descricao ilike '%' || btrim(cf.padrao) || '%'));

  v_media := case when v_dias_hist > 0 then round(greatest(v_gasto_var, 0) / v_dias_hist, 2) else 0 end;
  v_previstos := round(v_media * v_dias_rest, 2);

  return jsonb_build_object(
    'hoje', v_hoje,
    'fim_mes', v_fim,
    'dias_restantes', v_dias_rest,
    'categorias', v_categorias,
    'contas_fixas', v_fixas,
    'previsao', jsonb_build_object(
      'saldo_hoje', v_saldo,
      'contas', v_contas,
      'faturas', v_faturas,
      'cartoes', v_cartoes,
      'fixas_pendentes', v_fixas_desp,
      'receitas_pendentes', v_fixas_rec,
      'gasto_variavel_periodo', v_gasto_var,
      'dias_historico', v_dias_hist,
      'media_diaria', v_media,
      'gastos_previstos', v_previstos,
      'sobra', v_saldo - v_faturas - v_fixas_desp + v_fixas_rec - v_previstos
    )
  );
end $$;

-- ---------- permissões ----------

revoke execute on function public.fase3_alerta_orcamento() from public, anon, authenticated;
revoke execute on function public.fase3_lembrar_contas_fixas(date) from public, anon, authenticated;

revoke execute on function public.fase3_hoje() from public, anon;
revoke execute on function public.fase3_vencimento(date, int) from public, anon;
revoke execute on function public.fase3_brl(numeric) from public, anon;
revoke execute on function public.fase3_nome_mes(date) from public, anon;
revoke execute on function public.fase3_pagamento_conta_fixa(public.contas_fixas, date) from public, anon;
revoke execute on function public.fase3_contas_fixas_do_mes(date) from public, anon;
revoke execute on function public.fase3_resumo_controle(date) from public, anon;

grant execute on function public.fase3_hoje() to authenticated;
grant execute on function public.fase3_vencimento(date, int) to authenticated;
grant execute on function public.fase3_brl(numeric) to authenticated;
grant execute on function public.fase3_nome_mes(date) to authenticated;
grant execute on function public.fase3_pagamento_conta_fixa(public.contas_fixas, date) to authenticated;
grant execute on function public.fase3_contas_fixas_do_mes(date) to authenticated;
grant execute on function public.fase3_resumo_controle(date) to authenticated;

-- Lembretes todo dia às 09:00 de Brasília (12:00 UTC).
select cron.schedule('fase3_lembretes_contas_fixas', '0 12 * * *', 'select public.fase3_lembrar_contas_fixas()');
