-- Fase 2 — notificações viram lançamentos categorizados.

-- Cartão criado sozinho (ex.: cartão novo na Samsung Wallet) fica "não decidido" até o usuário
-- dizer se quer monitorar. Contas criadas à mão nascem decididas.
alter table public.contas
  add column if not exists decidida boolean not null default true;

-- Lançamento repetido (mesma compra avisada pela Wallet e pelo app do banco): fica ignorado e
-- aponta para o que vale. Ligar o monitoramento de um cartão não "designora" os repetidos.
alter table public.transacoes
  add column if not exists duplicada_de uuid references public.transacoes (id) on delete set null;
create index if not exists transacoes_duplicada_de on public.transacoes (duplicada_de);

-- Uma notificação gera no máximo um lançamento (evita processar duas vezes).
create unique index if not exists transacoes_notificacao_unica
  on public.transacoes (notificacao_id) where notificacao_id is not null;

-- Para achar a compra repetida (mesmo valor em até 10 min).
create index if not exists transacoes_user_valor_data on public.transacoes (user_id, valor, data);

-- Por que a notificação foi ignorada ou deu erro (mostrado em Ajustes).
alter table public.notificacoes_brutas
  add column if not exists motivo text,
  add column if not exists processada_em timestamptz;
create index if not exists notificacoes_brutas_user_status on public.notificacoes_brutas (user_id, status);

-- O app (e a função reprocessar-notificacoes, com o JWT do usuário) pode mudar só o status.
create policy "notificacoes: atualizar status das minhas" on public.notificacoes_brutas
  for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
revoke update on public.notificacoes_brutas from anon, authenticated;
grant update (status, motivo, processada_em) on public.notificacoes_brutas to authenticated;

-- Liga/desliga o monitoramento de uma conta e acerta os lançamentos dela.
create or replace function public.definir_monitoramento(p_conta uuid, p_monitorar boolean)
returns int language plpgsql security invoker set search_path = '' as $$
declare n int;
begin
  update public.contas set monitorada = p_monitorar, decidida = true
   where id = p_conta and user_id = (select auth.uid());
  if not found then
    raise exception 'Conta não encontrada';
  end if;
  update public.transacoes set ignorada = not p_monitorar
   where conta_id = p_conta and user_id = (select auth.uid())
     and duplicada_de is null and ignorada = p_monitorar;
  get diagnostics n = row_count;
  return n;
end $$;
revoke execute on function public.definir_monitoramento(uuid, boolean) from public, anon;
grant execute on function public.definir_monitoramento(uuid, boolean) to authenticated;

-- "Aplicar sempre para <ESTABELECIMENTO>": cria (ou troca) a regra e recategoriza os lançamentos
-- antigos desse estabelecimento que estão sem categoria ou com a categoria anterior.
create or replace function public.aplicar_regra_categoria(p_padrao text, p_categoria uuid, p_categoria_anterior uuid default null)
returns int language plpgsql security invoker set search_path = '' as $$
declare
  v_padrao text := upper(btrim(p_padrao));
  n int;
begin
  if coalesce(v_padrao, '') = '' then
    raise exception 'Padrão vazio';
  end if;
  insert into public.regras_categoria (user_id, padrao, categoria_id)
  values ((select auth.uid()), v_padrao, p_categoria)
  on conflict (user_id, padrao) do update set categoria_id = excluded.categoria_id;

  update public.transacoes t set categoria_id = p_categoria
   where t.user_id = (select auth.uid())
     and t.estabelecimento is not null
     and position(v_padrao in upper(t.estabelecimento)) > 0
     and (t.categoria_id is null or t.categoria_id is not distinct from p_categoria_anterior)
     and t.categoria_id is distinct from p_categoria;
  get diagnostics n = row_count;
  return n;
end $$;
revoke execute on function public.aplicar_regra_categoria(text, uuid, uuid) from public, anon;
grant execute on function public.aplicar_regra_categoria(text, uuid, uuid) to authenticated;
