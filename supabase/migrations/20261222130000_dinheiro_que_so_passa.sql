-- Dinheiro que só passa pela conta (alguém manda, o usuário paga): não é gasto nem receita.

-- Regra que só vale para um valor exato, quando a mesma pessoa também manda dinheiro por outros motivos.
create table public.regras_valor (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  padrao text not null check (btrim(padrao) <> ''),
  valor numeric(14, 2) not null, -- com sinal: positivo = entrada
  categoria_id uuid not null references public.categorias (id) on delete cascade,
  criado_em timestamptz not null default now(),
  unique (user_id, padrao, valor)
);
create index regras_valor_categoria on public.regras_valor (categoria_id);
alter table public.regras_valor enable row level security;
create policy "regras_valor: meus dados" on public.regras_valor for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- Aplica a regra de valor ao entrar e mantém o tipo coerente: categoria de transferência => transferência.
create or replace function public.transacao_por_categoria()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare v_cat uuid;
begin
  if tg_op = 'INSERT' then
    select r.categoria_id into v_cat from public.regras_valor r
    where r.user_id = new.user_id and r.valor = new.valor
      and strpos(upper(coalesce(new.estabelecimento, '')), upper(btrim(r.padrao))) > 0
    order by length(r.padrao) desc limit 1;
    if v_cat is not null then new.categoria_id := v_cat; end if;
  end if;
  if new.categoria_id is not null and new.tipo <> 'transferencia'
     and exists (select 1 from public.categorias c where c.id = new.categoria_id and c.tipo = 'transferencia') then
    new.tipo := 'transferencia';
  end if;
  return new;
end $$;
create trigger transacao_por_categoria before insert or update of tipo, categoria_id on public.transacoes
  for each row execute function public.transacao_por_categoria();
