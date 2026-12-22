-- As categorias iniciais nasciam só no primeiro uso do app. Agora a sincronização do banco também as cria.
create or replace function public.criar_categorias_padrao(p_user uuid)
returns void language sql security invoker set search_path = '' as $$
  insert into public.categorias (user_id, nome, tipo, cor, icone)
  select p_user, c.nome, c.tipo, c.cor, c.icone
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
  where p_user is not null
    and not exists (select 1 from public.categorias k where k.user_id = p_user) -- não recria o que foi apagado
  on conflict (user_id, nome) do nothing;
$$;
revoke execute on function public.criar_categorias_padrao(uuid) from public, anon, authenticated;
grant execute on function public.criar_categorias_padrao(uuid) to service_role;
