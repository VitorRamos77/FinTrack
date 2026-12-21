-- Fase 1: aparelhos que enviam notificações e as notificações cruas recebidas.

-- Cada celular recebe um token próprio. O banco guarda só o hash (SHA-256 em hex).
create table public.dispositivos (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  nome text not null,
  token_hash text not null unique,
  criado_em timestamptz not null default now(),
  ultimo_envio timestamptz
);

alter table public.dispositivos enable row level security;

create policy "dispositivos: ver os meus" on public.dispositivos
  for select to authenticated using (user_id = (select auth.uid()));
create policy "dispositivos: cadastrar os meus" on public.dispositivos
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy "dispositivos: apagar os meus" on public.dispositivos
  for delete to authenticated using (user_id = (select auth.uid()));

-- Texto cru de cada notificação do banco. Guardado para poder reprocessar quando o parser mudar.
create table public.notificacoes_brutas (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  dispositivo_id uuid references public.dispositivos (id) on delete set null,
  pacote text not null,
  titulo text,
  texto text,
  texto_grande text,
  postada_em timestamptz not null,
  recebida_em timestamptz not null default now(),
  chave text not null,
  status text not null default 'nova' check (status in ('nova', 'processada', 'ignorada', 'erro')),
  unique (user_id, chave)
);

create index notificacoes_brutas_user_postada on public.notificacoes_brutas (user_id, postada_em desc);
create index notificacoes_brutas_dispositivo on public.notificacoes_brutas (dispositivo_id);

alter table public.notificacoes_brutas enable row level security;

-- O app só lê e apaga. Quem insere é a função "receber-notificacoes" (com a chave de serviço).
create policy "notificacoes: ver as minhas" on public.notificacoes_brutas
  for select to authenticated using (user_id = (select auth.uid()));
create policy "notificacoes: apagar as minhas" on public.notificacoes_brutas
  for delete to authenticated using (user_id = (select auth.uid()));
