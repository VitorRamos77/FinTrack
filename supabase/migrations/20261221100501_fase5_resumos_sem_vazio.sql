-- Fase 5: não manda resumo vazio (dia sem gastos; semana e semana anterior sem gastos).

-- Resumo do dia. O cron roda de hora em hora; só recebe quem escolheu a hora atual (Brasília).
-- Usuários sem registro em preferencias usam o padrão (ligado, 21h).
create or replace function public.fase5_resumo_diario(p_agora timestamptz default now())
returns int language plpgsql security definer set search_path = '' as $$
declare
  v_local timestamp := p_agora at time zone 'America/Sao_Paulo';
  v_dia date := v_local::date;
  v_ini timestamptz := v_dia::timestamp at time zone 'America/Sao_Paulo';
  v_fim timestamptz := (v_dia + 1)::timestamp at time zone 'America/Sao_Paulo';
  v_ini_mes timestamptz := date_trunc('month', v_dia)::timestamp at time zone 'America/Sao_Paulo';
  u record;
  v_total numeric; v_qtd int; v_maior_nome text; v_maior numeric; v_mes numeric;
  v_texto text;
  v_n int := 0;
begin
  for u in
    select au.id
    from auth.users au
    left join public.preferencias p on p.user_id = au.id
    where coalesce(p.resumo_diario, true)
      and coalesce(p.resumo_diario_hora, 21) = extract(hour from v_local)::int
  loop
    select coalesce(-sum(t.valor), 0), count(*) into v_total, v_qtd
    from public.transacoes t
    where t.user_id = u.id and t.tipo = 'despesa' and not t.ignorada and t.valor < 0
      and t.data >= v_ini and t.data < v_fim;

    select coalesce(t.estabelecimento, t.descricao, 'sem descrição'), -t.valor into v_maior_nome, v_maior
    from public.transacoes t
    where t.user_id = u.id and t.tipo = 'despesa' and not t.ignorada and t.valor < 0
      and t.data >= v_ini and t.data < v_fim
    order by t.valor asc limit 1;

    select coalesce(-sum(t.valor), 0) into v_mes
    from public.transacoes t
    where t.user_id = u.id and t.tipo = 'despesa' and not t.ignorada and t.valor < 0
      and t.data >= v_ini_mes and t.data < v_fim;

    if v_qtd = 0 then
      continue; -- dia sem gastos: não manda aviso
    end if;
    v_texto := 'Hoje você gastou ' || public.fase5_brl(v_total) || ' em ' || v_qtd
        || case when v_qtd = 1 then ' compra' else ' compras' end
        || case when v_qtd > 1 then ' (maior: ' || v_maior_nome || ' ' || public.fase5_brl(v_maior) || ')'
                else ' (' || v_maior_nome || ')' end
      || '. No mês: ' || public.fase5_brl(v_mes);

    insert into public.avisos (user_id, tipo, titulo, texto, chave)
    values (u.id, 'resumo', 'Resumo do dia', v_texto, 'resumo:diario:' || to_char(v_dia, 'YYYY-MM-DD'))
    on conflict (user_id, chave) do nothing;
    if found then v_n := v_n + 1; end if;
  end loop;
  return v_n;
end $$;
revoke execute on function public.fase5_resumo_diario(timestamptz) from public, anon, authenticated;

-- Resumo da semana (segunda a domingo), enviado no domingo às 20h de Brasília.
create or replace function public.fase5_resumo_semanal(p_agora timestamptz default now())
returns int language plpgsql security definer set search_path = '' as $$
declare
  v_local timestamp := p_agora at time zone 'America/Sao_Paulo';
  v_dia date := v_local::date;
  v_seg date := date_trunc('week', v_local)::date;          -- segunda-feira desta semana
  v_ini timestamptz := v_seg::timestamp at time zone 'America/Sao_Paulo';
  v_fim timestamptz := (v_seg + 7)::timestamp at time zone 'America/Sao_Paulo';
  v_ini_ant timestamptz := (v_seg - 7)::timestamp at time zone 'America/Sao_Paulo';
  u record;
  v_sem numeric; v_ant numeric; v_top text; v_comp text; v_texto text;
  v_n int := 0;
begin
  if extract(isodow from v_local) <> 7 or extract(hour from v_local) <> 20 then
    return 0;
  end if;

  for u in
    select au.id
    from auth.users au
    left join public.preferencias p on p.user_id = au.id
    where coalesce(p.resumo_semanal, true)
  loop
    select coalesce(-sum(t.valor) filter (where t.data >= v_ini), 0),
           coalesce(-sum(t.valor) filter (where t.data < v_ini), 0)
      into v_sem, v_ant
    from public.transacoes t
    where t.user_id = u.id and t.tipo = 'despesa' and not t.ignorada and t.valor < 0
      and t.data >= v_ini_ant and t.data < v_fim;

    select string_agg(x.nome || ' ' || public.fase5_brl(x.total), ', ' order by x.total desc) into v_top
    from (
      select coalesce(c.nome, 'Sem categoria') as nome, -sum(t.valor) as total
      from public.transacoes t
      left join public.categorias c on c.id = t.categoria_id
      where t.user_id = u.id and t.tipo = 'despesa' and not t.ignorada and t.valor < 0
        and t.data >= v_ini and t.data < v_fim
      group by 1
      order by 2 desc
      limit 3
    ) x;

    if v_sem = 0 and v_ant = 0 then
      continue; -- duas semanas sem gastos: não manda aviso
    end if;
    if v_ant = 0 then
      v_comp := 'semana anterior sem gastos registrados';
    elsif v_sem >= v_ant then
      v_comp := round((v_sem / v_ant - 1) * 100) || '% a mais que a semana anterior (' || public.fase5_brl(v_ant) || ')';
    else
      v_comp := round((1 - v_sem / v_ant) * 100) || '% a menos que a semana anterior (' || public.fase5_brl(v_ant) || ')';
    end if;

    v_texto := 'Nesta semana você gastou ' || public.fase5_brl(v_sem) || ', ' || v_comp || '.'
      || coalesce(' Mais gastos: ' || v_top || '.', '');

    insert into public.avisos (user_id, tipo, titulo, texto, chave)
    values (u.id, 'resumo', 'Resumo da semana', v_texto, 'resumo:semanal:' || to_char(v_dia, 'IYYY-"W"IW'))
    on conflict (user_id, chave) do nothing;
    if found then v_n := v_n + 1; end if;
  end loop;
  return v_n;
end $$;
revoke execute on function public.fase5_resumo_semanal(timestamptz) from public, anon, authenticated;

