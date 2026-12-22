-- Fase 6: assinaturas e parcelas, cobrança repetida e fechamento do mês.
-- Datas no fuso America/Sao_Paulo. Lançamentos ignorados ficam fora de tudo.

alter table public.preferencias
  add column if not exists resumo_mensal boolean not null default true,     -- dia 1º, a partir das 9h
  add column if not exists alerta_cobrancas boolean not null default true;  -- repetida, assinatura nova, aumento

-- O que o usuário já conferiu: 'cobranca' (chave = id do lançamento) ou 'assinatura' (chave = nome).
create table public.conferidos (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  tipo text not null check (tipo in ('cobranca', 'assinatura')),
  chave text not null,
  criado_em timestamptz not null default now(),
  primary key (user_id, tipo, chave)
);
alter table public.conferidos enable row level security;
create policy "conferidos: meus dados" on public.conferidos for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- Nome do lugar sem o "PARC 02/10" que alguns bancos põem no fim.
create or replace function public.fase6_nome(p text)
returns text language sql immutable set search_path = '' as $$
  select btrim(regexp_replace(upper(coalesce(p, '')), '\s*(PARC(ELA)?\.?\s*)?\d{1,2}\s*/\s*\d{1,2}\s*$', ''))
$$;

-- Assinaturas (categoria "Assinaturas") e outras cobranças mensais de valor estável (3 meses seguidos).
create or replace function public.fase6_assinaturas(p_user uuid, p_hoje date)
returns table (nome text, tipo text, valor numeric, anterior numeric, aumentou boolean,
               ultima date, proxima date, cobrancas int)
language sql stable security invoker set search_path = '' as $$
  with tx as (
    select public.fase6_nome(t.estabelecimento) as nome, -t.valor as v, t.data, t.conta_fixa_id,
           (t.data at time zone 'America/Sao_Paulo')::date as dia,
           coalesce(c.nome = 'Assinaturas', false) as cat
    from public.transacoes t
    left join public.categorias c on c.id = t.categoria_id
    where t.user_id = p_user and t.tipo = 'despesa' and not t.ignorada and t.valor < 0
      and t.parcelas_total is null
      and t.data >= ((p_hoje - 400)::timestamp at time zone 'America/Sao_Paulo')
      and t.data < ((p_hoje + 1)::timestamp at time zone 'America/Sao_Paulo')
  ),
  g as (
    select tx.nome, count(*)::int as n, max(tx.dia) as ultima,
           (array_agg(tx.cat order by tx.data desc))[1] as cat,
           bool_or(tx.conta_fixa_id is not null) as fixa,
           array_agg(tx.v order by tx.data desc) as vs,
           array_agg(tx.dia order by tx.data desc) as ds
    from tx
    where tx.nome <> ''
      and not exists (select 1 from public.conferidos k
                      where k.user_id = p_user and k.tipo = 'assinatura' and k.chave = tx.nome)
    group by tx.nome
    having max(tx.dia) >= p_hoje - 40
  ),
  -- Um mesmo nome pode ter mais de uma assinatura (ex.: loja de apps): soma as cobranças do ciclo.
  ciclo as (
    select g.*, a.v as v_atual, a.n as n_atual, b.v as v_ant, b.n as n_ant
    from g
    cross join lateral (select sum(x.v) as v, count(*) as n from tx x
                        where x.nome = g.nome and x.dia > g.ultima - 26) a
    cross join lateral (select sum(x.v) as v, count(*) as n from tx x
                        where x.nome = g.nome and x.dia <= g.ultima - 26 and x.dia > g.ultima - 56) b
    where g.cat
       or (g.n >= 3 and not g.fixa
           and g.ds[1] - g.ds[2] between 25 and 36 and g.ds[2] - g.ds[3] between 25 and 36
           and abs(g.vs[2] - g.vs[3]) <= g.vs[3] * 0.03
           and g.vs[1] between g.vs[2] * 0.5 and g.vs[2] * 1.6
           and not exists (select 1 from public.contas_fixas cf
                           where cf.user_id = p_user and nullif(btrim(cf.padrao), '') is not null
                             and strpos(g.nome, upper(btrim(cf.padrao))) > 0))
  )
  select c.nome, case when c.cat then 'assinatura' else 'mensal' end, c.v_atual,
         case when c.n_ant = c.n_atual then c.v_ant end,
         coalesce(c.n_ant = c.n_atual and c.v_atual >= c.v_ant * 1.03 and c.v_atual - c.v_ant >= 1, false),
         c.ultima, (c.ultima + interval '1 month')::date, c.n
  from ciclo c
$$;

-- Compras parceladas que ainda têm parcela a vencer depois do mês de p_hoje.
-- Vale a parcela mais recente de cada compra; se as seguintes não chegaram, conta os meses que passaram.
create or replace function public.fase6_parcelas(p_user uuid, p_hoje date)
returns table (transacao_id uuid, nome text, valor numeric, parcela int, total int,
               restantes int, falta numeric, termina date)
language sql stable security invoker set search_path = '' as $$
  with p as (
    select t.id, public.fase6_nome(coalesce(nullif(t.estabelecimento, ''), t.descricao)) as nome, -t.valor as v,
           greatest(coalesce(t.parcela_atual, 1), 1) as k, t.parcelas_total as total,
           (t.data at time zone 'America/Sao_Paulo')::date as dia
    from public.transacoes t
    where t.user_id = p_user and t.tipo = 'despesa' and not t.ignorada and t.valor < 0
      and t.parcelas_total > 1
      and t.data < ((p_hoje + 1)::timestamp at time zone 'America/Sao_Paulo')
  ),
  ult as (
    select p.*, least(p.total, p.k
             + (extract(year from p_hoje)::int - extract(year from p.dia)::int) * 12
             + extract(month from p_hoje)::int - extract(month from p.dia)::int) as agora
    from p
    where not exists (
      select 1 from p q
      where q.nome = p.nome and q.total = p.total and q.k > p.k and abs(q.v - p.v) <= 0.10
        and q.dia - p.dia between (q.k - p.k) * 28 - 7 and (q.k - p.k) * 31 + 7)
  )
  select u.id, coalesce(nullif(u.nome, ''), 'SEM NOME'), u.v, u.agora, u.total, u.total - u.agora,
         u.v * (u.total - u.agora),
         (date_trunc('month', p_hoje::timestamp) + make_interval(months => u.total - u.agora))::date
  from ult u
  where u.total > u.agora
$$;

-- Mesma conta, mesmo lugar e mesmo valor em menos de 20 horas (a partir de R$ 15), sem estorno.
create or replace function public.fase6_cobrancas_repetidas(p_user uuid, p_desde timestamptz)
returns table (transacao_id uuid, nome text, valor numeric, data timestamptz, data_anterior timestamptz, criado_em timestamptz)
language sql stable security invoker set search_path = '' as $$
  with t as (
    select x.id, public.fase6_nome(x.estabelecimento) as nome, x.valor, x.data, x.conta_id,
           x.parcela_atual, x.criado_em
    from public.transacoes x
    where x.user_id = p_user and x.tipo = 'despesa' and not x.ignorada
      and x.data >= p_desde - interval '2 days'
  )
  select distinct on (b.id) b.id, b.nome, -b.valor, b.data, a.data, greatest(a.criado_em, b.criado_em)
  from t b
  join t a on a.nome = b.nome and a.valor = b.valor and a.conta_id is not distinct from b.conta_id
          and a.parcela_atual is not distinct from b.parcela_atual
          and (a.data, a.id) < (b.data, b.id) and b.data - a.data < interval '20 hours'
  where b.nome <> '' and b.valor <= -15 and b.data >= p_desde
    and not exists (select 1 from t e where e.nome = b.nome and e.valor = -b.valor and e.data >= a.data)
    and not exists (select 1 from public.conferidos k
                    where k.user_id = p_user and k.tipo = 'cobranca' and k.chave = b.id::text)
  order by b.id, a.data desc
$$;

-- Fechamento de um mês comparado com o anterior.
create or replace function public.fase6_fechamento_de(p_user uuid, p_mes date)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with lim as (select date_trunc('month', p_mes::timestamp)::date as m),
  tx as (
    select t.valor, t.tipo, coalesce(c.nome, 'Sem categoria') as nome,
           date_trunc('month', t.data at time zone 'America/Sao_Paulo')::date = lim.m as atual
    from public.transacoes t
    cross join lim
    left join public.categorias c on c.id = t.categoria_id
    where t.user_id = p_user and not t.ignorada
      and t.data >= ((lim.m - interval '1 month') at time zone 'America/Sao_Paulo')
      and t.data < ((lim.m + interval '1 month') at time zone 'America/Sao_Paulo')
  ),
  tot as (
    select coalesce(-sum(valor) filter (where tipo = 'despesa' and atual), 0) as gastos,
           coalesce(-sum(valor) filter (where tipo = 'despesa' and not atual), 0) as gastos_ant,
           coalesce(sum(valor) filter (where tipo = 'receita' and atual), 0) as receitas,
           coalesce(sum(valor) filter (where tipo = 'receita' and not atual), 0) as receitas_ant
    from tx
  ),
  cats as (
    select nome, coalesce(-sum(valor) filter (where atual), 0) as total,
           coalesce(-sum(valor) filter (where not atual), 0) as anterior
    from tx where tipo = 'despesa' group by nome
  )
  select jsonb_build_object(
    'mes', lim.m, 'gastos', tot.gastos, 'gastos_ant', tot.gastos_ant,
    'receitas', tot.receitas, 'receitas_ant', tot.receitas_ant, 'saldo', tot.receitas - tot.gastos,
    'maior', (select to_jsonb(c) from cats c where c.total > 0 order by c.total desc, c.nome limit 1),
    'subiu', (select to_jsonb(c) from cats c where tot.gastos_ant > 0 and c.total - c.anterior >= 1
              order by c.total - c.anterior desc, c.nome limit 1),
    'caiu', (select to_jsonb(c) from cats c where tot.gastos_ant > 0 and c.anterior - c.total >= 1
             order by c.anterior - c.total desc, c.nome limit 1))
  from lim, tot
$$;

-- ---------- chamadas do app ----------

create or replace function public.fase6_compromissos(p_hoje date default null)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with h as (select coalesce(p_hoje, public.fase3_hoje()) as d),
  a as (select x.* from h, public.fase6_assinaturas((select auth.uid()), h.d) x),
  p as (select x.* from h, public.fase6_parcelas((select auth.uid()), h.d) x)
  select jsonb_build_object(
    'assinaturas', coalesce((select jsonb_agg(to_jsonb(a) order by a.valor desc, a.nome) from a), '[]'::jsonb),
    'total_mensal', coalesce((select sum(a.valor) from a), 0),
    'parcelas', coalesce((select jsonb_agg(to_jsonb(p) order by p.falta desc, p.nome) from p), '[]'::jsonb),
    'total_parcelas', coalesce((select sum(p.falta) from p), 0),
    'meses', (select jsonb_agg(jsonb_build_object(
                'mes', (date_trunc('month', h.d::timestamp) + make_interval(months => i))::date,
                'valor', coalesce((select sum(p.valor) from p where p.restantes >= i), 0)) order by i)
              from h, generate_series(1, 6) i))
$$;

create or replace function public.fase6_conferir()
returns jsonb language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(to_jsonb(c) - 'criado_em' order by c.data desc), '[]'::jsonb)
  from public.fase6_cobrancas_repetidas((select auth.uid()), now() - interval '30 days') c
$$;

create or replace function public.fase6_fechamento(inicio date)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select public.fase6_fechamento_de((select auth.uid()), inicio)
$$;

-- ---------- avisos no celular ----------

-- Só olha os últimos 3 dias, para a primeira importação do banco não gerar uma enxurrada.
-- Espera 10 minutos após o registro: dá tempo de juntar a mesma compra vinda de dois apps.
create or replace function public.fase6_avisar_cobrancas(p_agora timestamptz default now())
returns int language plpgsql security definer set search_path = '' as $$
declare
  v_hoje date := (p_agora at time zone 'America/Sao_Paulo')::date;
  u record; r record;
  v_inicio date;
  v_n int := 0;
begin
  for u in
    select au.id from auth.users au
    left join public.preferencias p on p.user_id = au.id
    where coalesce(p.alerta_cobrancas, true)
  loop
    for r in
      select * from public.fase6_cobrancas_repetidas(u.id, p_agora - interval '3 days') c
      where c.criado_em <= p_agora - interval '10 minutes'
    loop
      insert into public.avisos (user_id, tipo, titulo, texto, chave)
      values (u.id, 'cobranca', 'Cobrança repetida?',
              r.nome || ' cobrou ' || public.fase5_brl(r.valor) || ' duas vezes em menos de um dia. Confira se está certo.',
              'cobranca:' || r.transacao_id)
      on conflict (user_id, chave) do nothing;
      if found then v_n := v_n + 1; end if;
    end loop;

    select min(t.data at time zone 'America/Sao_Paulo')::date into v_inicio
    from public.transacoes t where t.user_id = u.id;

    for r in
      select * from public.fase6_assinaturas(u.id, v_hoje) a where a.ultima >= v_hoje - 3
    loop
      if r.aumentou then
        insert into public.avisos (user_id, tipo, titulo, texto, chave)
        values (u.id, 'assinatura', 'Ficou mais caro: ' || r.nome,
                r.nome || ' passou de ' || public.fase5_brl(r.anterior) || ' para ' || public.fase5_brl(r.valor) || ' por mês.',
                'assinatura:aumento:' || md5(r.nome) || ':' || to_char(r.ultima, 'YYYY-MM'))
        on conflict (user_id, chave) do nothing;
        if found then v_n := v_n + 1; end if;
      -- "Nova" só faz sentido com histórico anterior para comparar.
      elsif r.ultima - v_inicio >= 45
        and ((r.tipo = 'assinatura' and r.cobrancas = 1) or (r.tipo = 'mensal' and r.cobrancas = 3)) then
        insert into public.avisos (user_id, tipo, titulo, texto, chave)
        values (u.id, 'assinatura',
                case when r.tipo = 'assinatura' then 'Assinatura nova: ' else 'Cobrança todo mês: ' end || r.nome,
                case when r.tipo = 'assinatura'
                  then 'Primeira cobrança de ' || r.nome || ': ' || public.fase5_brl(r.valor) || '. Se você não assinou, confira.'
                  else r.nome || ' cobrou ' || public.fase5_brl(r.valor) || ' pelo terceiro mês seguido.' end,
                'assinatura:nova:' || md5(r.nome))
        on conflict (user_id, chave) do nothing;
        if found then v_n := v_n + 1; end if;
      end if;
    end loop;
  end loop;
  return v_n;
end $$;

-- Dia 1º, a partir das 9h: fechamento do mês que acabou.
create or replace function public.fase6_resumo_mensal(p_agora timestamptz default now())
returns int language plpgsql security definer set search_path = '' as $$
declare
  v_local timestamp := p_agora at time zone 'America/Sao_Paulo';
  v_mes date := (date_trunc('month', v_local) - interval '1 month')::date;
  v_nome text := public.fase3_nome_mes(v_mes);
  v_ant text := public.fase3_nome_mes((v_mes - interval '1 month')::date);
  u record; f jsonb;
  v_g numeric; v_a numeric; v_s numeric; v_pct int; v_texto text;
  v_n int := 0;
begin
  if extract(day from v_local) <> 1 or extract(hour from v_local) < 9 then return 0; end if;
  for u in
    select au.id from auth.users au
    left join public.preferencias p on p.user_id = au.id
    where coalesce(p.resumo_mensal, true)
  loop
    f := public.fase6_fechamento_de(u.id, v_mes);
    v_g := (f->>'gastos')::numeric; v_a := (f->>'gastos_ant')::numeric; v_s := (f->>'saldo')::numeric;
    continue when v_g = 0 and (f->>'receitas')::numeric = 0;
    v_texto := 'Você gastou ' || public.fase5_brl(v_g);
    if v_a > 0 then
      v_pct := round((v_g / v_a - 1) * 100);
      v_texto := v_texto || case when v_pct = 0 then ', igual a ' || v_ant
        else ', ' || abs(v_pct) || '% a ' || case when v_pct > 0 then 'mais' else 'menos' end || ' que em ' || v_ant end;
    end if;
    v_texto := v_texto || '.';
    if (f->>'receitas')::numeric > 0 then
      v_texto := v_texto || case when v_s < 0 then ' Faltaram ' else ' Sobraram ' end || public.fase5_brl(v_s) || '.';
    end if;
    if f->'maior' <> 'null'::jsonb then
      v_texto := v_texto || ' Maior gasto: ' || (f->'maior'->>'nome') || ' (' || public.fase5_brl((f->'maior'->>'total')::numeric) || ').';
    end if;
    insert into public.avisos (user_id, tipo, titulo, texto, chave)
    values (u.id, 'resumo', 'Fechamento de ' || v_nome, v_texto, 'resumo:mensal:' || to_char(v_mes, 'YYYY-MM'))
    on conflict (user_id, chave) do nothing;
    if found then v_n := v_n + 1; end if;
  end loop;
  return v_n;
end $$;

-- ---------- permissões ----------
revoke execute on function
  public.fase6_nome(text), public.fase6_assinaturas(uuid, date), public.fase6_parcelas(uuid, date),
  public.fase6_cobrancas_repetidas(uuid, timestamptz), public.fase6_fechamento_de(uuid, date),
  public.fase6_compromissos(date), public.fase6_conferir(), public.fase6_fechamento(date)
from public, anon;
grant execute on function
  public.fase6_nome(text), public.fase6_assinaturas(uuid, date), public.fase6_parcelas(uuid, date),
  public.fase6_cobrancas_repetidas(uuid, timestamptz), public.fase6_fechamento_de(uuid, date),
  public.fase6_compromissos(date), public.fase6_conferir(), public.fase6_fechamento(date)
to authenticated;
revoke execute on function public.fase6_avisar_cobrancas(timestamptz), public.fase6_resumo_mensal(timestamptz)
from public, anon, authenticated;

select cron.schedule('fase6_avisar_cobrancas', '5,20,35,50 * * * *', 'select public.fase6_avisar_cobrancas()');
select cron.schedule('fase6_resumo_mensal', '10 * * * *', 'select public.fase6_resumo_mensal()');
