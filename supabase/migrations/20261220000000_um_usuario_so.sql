-- App pessoal: só a primeira conta pode ser criada. Qualquer cadastro depois disso é recusado.
create or replace function public.bloquear_novos_usuarios()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from auth.users) then
    raise exception 'Cadastro fechado: o FinTrack é de um usuário só.';
  end if;
  return new;
end;
$$;

revoke execute on function public.bloquear_novos_usuarios() from public, anon, authenticated;

create trigger um_usuario_so
  before insert on auth.users
  for each row execute function public.bloquear_novos_usuarios();
