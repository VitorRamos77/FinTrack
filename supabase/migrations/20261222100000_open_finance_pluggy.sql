-- Open Finance pelo Meu Pluggy: os bancos conectados viram contas, saldos, faturas e lançamentos.
-- O lançamento do banco se junta à linha que já existe (notificação ou manual) em vez de duplicar.

create table public.conexoes_banco (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  item_id text not null,             -- id da conexão no Pluggy
  instituicao text,                  -- 'inter', 'bb' ou o nome do banco
  status text,                       -- UPDATED, OUTDATED, LOGIN_ERROR...
  erro text,                         -- mensagem para mostrar no app
  consentimento_ate timestamptz,
  atualizada_no_banco timestamptz,   -- de quando são os dados
  ultima_sync timestamptz,
  primeira_carga boolean not null default true, -- true até a primeira importação completa
  sincronizando_desde timestamptz,
  criado_em timestamptz not null default now(),
  unique (user_id, item_id)
);
alter table public.conexoes_banco enable row level security;
create policy "conexoes_banco: meus dados" on public.conexoes_banco for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

alter table public.contas
  add column externo_id text,
  add column conexao_id uuid references public.conexoes_banco (id) on delete set null;
create unique index contas_externo on public.contas (user_id, externo_id) where externo_id is not null;
create index contas_conexao on public.contas (conexao_id);

alter table public.transacoes
  add column externo_id text,               -- id no Pluggy (muda se o banco reapresentar a compra)
  add column externo_valor numeric(14, 2),  -- último valor informado pelo banco
  add column externo_ausente boolean not null default false; -- o banco deixou de informar
-- Sem "where": o upsert da sincronização precisa do índice inteiro (nulos não conflitam).
create unique index transacoes_externo on public.transacoes (user_id, externo_id);

create table public.faturas (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  conta_id uuid not null references public.contas (id) on delete cascade,
  externo_id text not null,
  vencimento date not null,
  fechamento date,
  valor numeric(14, 2) not null,
  criado_em timestamptz not null default now(),
  unique (conta_id, externo_id)
);
create index faturas_user_vencimento on public.faturas (user_id, vencimento desc);
alter table public.faturas enable row level security;
create policy "faturas: meus dados" on public.faturas for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- ---------- previsão: saldo conta a partir do instante da foto; fatura vem do banco quando houver ----------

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
               and (s.data is null or t.data > s.corte)
               and t.data < ((v_hoje + 1)::timestamp at time zone v_tz)), 0) as saldo
    from public.contas k
    left join lateral (
      select sd.data, sd.valor,
             least(sd.criado_em, (sd.data + 1)::timestamp at time zone v_tz) as corte
      from public.saldos sd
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
           -- Fatura fechada informada pelo banco (menos o que já foi pago); sem ela, soma as compras.
           greatest(0, coalesce((
             select f.valor - coalesce((
               select sum(t.valor) from public.transacoes t
               where t.conta_id = k.id and not t.ignorada and t.tipo = 'transferencia' and t.valor > 0
                 and t.data >= (coalesce(f.fechamento, f.vencimento - 7)::timestamp at time zone v_tz)), 0)
             from public.faturas f
             where f.conta_id = k.id and f.vencimento between d.venc - 6 and d.venc + 6
             order by abs(f.vencimento - d.venc) limit 1), (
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

-- ---------- sincronização automática (pg_cron chama a Edge Function) ----------

create extension if not exists pg_net;

-- Segredo aleatório criado no próprio banco: não aparece no repositório.
select vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'pluggy_cron')
where not exists (select 1 from vault.secrets where name = 'pluggy_cron');

create or replace function public.pluggy_cron_ok(p_segredo text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from vault.decrypted_secrets
                 where name = 'pluggy_cron' and decrypted_secret = p_segredo)
$$;
revoke execute on function public.pluggy_cron_ok(text) from public, anon, authenticated;
grant execute on function public.pluggy_cron_ok(text) to service_role;

-- O endereço do projeto fica no Vault com o nome 'projeto_url' (cadastrado fora do repositório).
create or replace function public.pluggy_chamar_sync()
returns void language plpgsql security definer set search_path = '' as $$
declare v_url text;
begin
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'projeto_url';
  if v_url is null or not exists (select 1 from public.conexoes_banco) then
    return;
  end if;
  perform net.http_post(
    url := v_url || '/functions/v1/sincronizar-bancos',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret',
      (select decrypted_secret from vault.decrypted_secrets where name = 'pluggy_cron')),
    body := '{}'::jsonb,
    timeout_milliseconds := 5000);
end $$;
revoke execute on function public.pluggy_chamar_sync() from public, anon, authenticated;

select cron.schedule('sincronizar_bancos', '20 */6 * * *', 'select public.pluggy_chamar_sync()');
