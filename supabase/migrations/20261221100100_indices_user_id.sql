-- Índices nas chaves estrangeiras user_id apontadas pelo verificador de performance.
create index if not exists contas_user_id on public.contas (user_id);
create index if not exists contas_fixas_user_id on public.contas_fixas (user_id);
create index if not exists dispositivos_user_id on public.dispositivos (user_id);
create index if not exists transacoes_user_estabelecimento_data on public.transacoes (user_id, estabelecimento, data);
