-- Inspeção de Frota MEC: usuários com perfil PCM (profiles.role = 'pcm') também veem o histórico
-- de todas as inspeções, como o administrador. Os demais continuam vendo só as que lançaram.
-- O PCM precisa ter o módulo liberado. Exclusão continua só do administrador.
--
-- Só troca a política de leitura; nenhum dado é alterado.

create or replace function public.is_pcm_user()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'pcm'
  )
$$;

grant execute on function public.is_pcm_user() to authenticated;

drop policy if exists inspecao_frota_mec_select on public.inspecao_frota_mec;
create policy inspecao_frota_mec_select on public.inspecao_frota_mec
  for select to authenticated
  using (
    public.is_admin_user()
    or (public.is_pcm_user() and public.user_has_module('/inspecao-frota-mec'))
    or (criado_por = auth.uid() and public.user_has_module('/inspecao-frota-mec'))
  );
