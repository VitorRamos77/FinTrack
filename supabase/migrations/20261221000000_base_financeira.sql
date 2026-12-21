-- Base comum das Fases 2 a 5. Valores em reais: negativo = saída, positivo = entrada.

create table public.contas (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  nome text not null,
  tipo text not null check (tipo in ('corrente', 'cartao', 'investimento', 'dinheiro', 'outro')),
  instituicao text,                -- 'inter', 'bb', 'samsung_wallet', ...
  final_cartao text,               -- 4 últimos dígitos, quando cartão
  monitorada boolean not null default true, -- false = notificações deste cartão são ignoradas
  dia_fechamento int check (dia_fechamento between 1 and 31),
  dia_vencimento int check (dia_vencimento between 1 and 31),
  saldo_inicial numeric(14, 2) not null default 0,
  criado_em timestamptz not null default now()
);

create table public.categorias (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  nome text not null,
  tipo text not null default 'despesa' check (tipo in ('despesa', 'receita', 'transferencia')),
  cor text not null default '#6b7280',
  icone text,
  criado_em timestamptz not null default now(),
  unique (user_id, nome)
);

create table public.transacoes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  conta_id uuid references public.contas (id) on delete set null,
  categoria_id uuid references public.categorias (id) on delete set null,
  notificacao_id bigint references public.notificacoes_brutas (id) on delete set null,
  data timestamptz not null,
  valor numeric(14, 2) not null,
  tipo text not null default 'despesa' check (tipo in ('despesa', 'receita', 'transferencia')),
  descricao text,
  estabelecimento text,            -- nome normalizado (maiúsculas, sem sufixos de maquininha)
  origem text not null default 'manual' check (origem in ('notificacao', 'manual', 'importacao')),
  parcela_atual int,
  parcelas_total int,
  ignorada boolean not null default false, -- fora dos totais (ex.: duplicada, cartão não monitorado)
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);
create index transacoes_user_data on public.transacoes (user_id, data desc);
create index transacoes_categoria on public.transacoes (categoria_id);
create index transacoes_conta on public.transacoes (conta_id);
create index transacoes_notificacao on public.transacoes (notificacao_id);

-- "estabelecimento contém padrao" => categoria. Nascem das correções do usuário.
create table public.regras_categoria (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  padrao text not null,
  categoria_id uuid not null references public.categorias (id) on delete cascade,
  criado_em timestamptz not null default now(),
  unique (user_id, padrao)
);
create index regras_categoria_categoria on public.regras_categoria (categoria_id);

create table public.orcamentos (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  categoria_id uuid not null references public.categorias (id) on delete cascade,
  limite numeric(14, 2) not null check (limite > 0),
  criado_em timestamptz not null default now(),
  unique (user_id, categoria_id)  -- limite mensal recorrente por categoria
);
create index orcamentos_categoria on public.orcamentos (categoria_id);

create table public.contas_fixas (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  nome text not null,
  valor numeric(14, 2) not null,
  dia_vencimento int not null check (dia_vencimento between 1 and 31),
  categoria_id uuid references public.categorias (id) on delete set null,
  conta_id uuid references public.contas (id) on delete set null,
  padrao text,                     -- texto que identifica o pagamento numa transação
  lembrar_dias_antes int not null default 2,
  ativa boolean not null default true,
  criado_em timestamptz not null default now()
);
create index contas_fixas_categoria on public.contas_fixas (categoria_id);
create index contas_fixas_conta on public.contas_fixas (conta_id);

-- Foto do saldo de uma conta/investimento numa data (patrimônio).
create table public.saldos (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  conta_id uuid not null references public.contas (id) on delete cascade,
  data date not null default current_date,
  valor numeric(14, 2) not null,
  criado_em timestamptz not null default now(),
  unique (conta_id, data)
);
create index saldos_user_data on public.saldos (user_id, data desc);

-- Caixa de saída de avisos para o celular (alertas de orçamento, lembretes, resumos...).
-- Qualquer fase insere aqui; o app Android busca os pendentes e mostra como notificação.
create table public.avisos (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  tipo text not null,              -- 'orcamento', 'conta_fixa', 'fora_do_padrao', 'resumo', ...
  titulo text not null,
  texto text not null,
  chave text not null,             -- evita aviso repetido (ex.: 'orcamento:<cat>:2026-12:80')
  criado_em timestamptz not null default now(),
  entregue_em timestamptz,
  unique (user_id, chave)
);
create index avisos_pendentes on public.avisos (user_id) where entregue_em is null;

-- RLS: cada usuário só vê e mexe no que é seu.
do $$
declare t text;
begin
  foreach t in array array['contas', 'categorias', 'transacoes', 'regras_categoria', 'orcamentos', 'contas_fixas', 'saldos']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy "%s: meus dados" on public.%I for all to authenticated
                    using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))', t, t);
  end loop;
end $$;

alter table public.avisos enable row level security;
create policy "avisos: ver os meus" on public.avisos
  for select to authenticated using (user_id = (select auth.uid()));
create policy "avisos: apagar os meus" on public.avisos
  for delete to authenticated using (user_id = (select auth.uid()));

-- Mantém atualizado_em.
create or replace function public.tocar_atualizado_em()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.atualizado_em := now();
  return new;
end $$;
create trigger transacoes_atualizado_em before update on public.transacoes
  for each row execute function public.tocar_atualizado_em();

-- Categorias iniciais. O app chama no primeiro uso; não duplica.
create or replace function public.garantir_categorias_padrao()
returns void language sql security invoker set search_path = '' as $$
  insert into public.categorias (user_id, nome, tipo, cor, icone)
  select (select auth.uid()), c.nome, c.tipo, c.cor, c.icone
  from (values
    ('Alimentação', 'despesa', '#e8590c', 'tools-kitchen-2'),
    ('Mercado', 'despesa', '#2f9e44', 'shopping-cart'),
    ('Delivery', 'despesa', '#f76707', 'motorbike'),
    ('Transporte', 'despesa', '#1971c2', 'car'),
    ('Combustível', 'despesa', '#364fc7', 'gas-station'),
    ('Moradia', 'despesa', '#5f3dc4', 'home'),
    ('Contas da casa', 'despesa', '#7048e8', 'bulb'),
    ('Saúde', 'despesa', '#c2255c', 'heart'),
    ('Educação', 'despesa', '#0c8599', 'school'),
    ('Lazer', 'despesa', '#e64980', 'confetti'),
    ('Compras', 'despesa', '#ae3ec9', 'shopping-bag'),
    ('Assinaturas', 'despesa', '#495057', 'repeat'),
    ('Viagem', 'despesa', '#1098ad', 'plane'),
    ('Pets', 'despesa', '#a87b00', 'paw'),
    ('Presentes', 'despesa', '#d6336c', 'gift'),
    ('Impostos e taxas', 'despesa', '#868e96', 'receipt-tax'),
    ('Outros', 'despesa', '#6b7280', 'dots'),
    ('Salário', 'receita', '#2b8a3e', 'cash'),
    ('Outras receitas', 'receita', '#40c057', 'coin'),
    ('Transferência entre contas', 'transferencia', '#adb5bd', 'arrows-exchange')
  ) as c(nome, tipo, cor, icone)
  where (select auth.uid()) is not null
  on conflict (user_id, nome) do nothing;
$$;
revoke execute on function public.garantir_categorias_padrao() from public, anon;
grant execute on function public.garantir_categorias_padrao() to authenticated;
