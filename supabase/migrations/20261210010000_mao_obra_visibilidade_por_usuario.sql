-- Mão de Obra: cada mecânico só vê (e só mexe em) os apontamentos que ele mesmo lançou.
-- Gestão (admin, pcm, supervisor_manutencao) continua vendo e editando os de todos.
--
-- Por que no banco e não só na tela: o app funciona offline e guarda os dados no aparelho;
-- filtro só na tela não impede que o aparelho baixe as jornadas dos outros. Com a regra no
-- RLS, o aparelho do mecânico nem recebe o que não é dele.
--
-- Dono da jornada = fichas_mao_obra.created_by (quem lançou). Antes, todo "salvar" gravava
-- o usuário atual em created_by (upsert), então a jornada "mudava de dono" quando outra
-- pessoa editava/fechava. O gatilho abaixo fixa o dono no primeiro registro.

-- 1) Quem enxerga todos os apontamentos
create or replace function public.mao_obra_ve_todos()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.is_admin_user()
      or exists (
        select 1 from public.profiles p
        where p.id = auth.uid()
          and p.role in ('pcm', 'supervisor_manutencao')
      )
$$;

-- 2) Jornada visível para o usuário atual (usada pelas atividades da jornada)
create or replace function public.mao_obra_jornada_visivel(p_jornada uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.mao_obra_ve_todos()
      or exists (
        select 1 from public.fichas_mao_obra f
        where f.id = p_jornada
          and f.created_by = auth.uid()
      )
$$;

-- 3) Dono da jornada: definido no INSERT e nunca mais trocado
create or replace function public.trg_fichas_mao_obra_dono()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    -- Mecânico só cria jornada em nome próprio; gestão pode lançar por outra pessoa.
    if auth.uid() is not null and not public.mao_obra_ve_todos() then
      new.created_by := auth.uid();
    else
      new.created_by := coalesce(new.created_by, auth.uid());
    end if;
  elsif old.created_by is not null then
    new.created_by := old.created_by;
  end if;
  return new;
end;
$$;

drop trigger if exists a_fichas_mao_obra_dono on public.fichas_mao_obra;
create trigger a_fichas_mao_obra_dono
  before insert or update on public.fichas_mao_obra
  for each row execute function public.trg_fichas_mao_obra_dono();

-- 4) RLS das jornadas
drop policy if exists fichas_mao_obra_module_access on public.fichas_mao_obra;
drop policy if exists fichas_mao_obra_select on public.fichas_mao_obra;
drop policy if exists fichas_mao_obra_insert on public.fichas_mao_obra;
drop policy if exists fichas_mao_obra_update on public.fichas_mao_obra;
drop policy if exists fichas_mao_obra_delete on public.fichas_mao_obra;

create policy fichas_mao_obra_select on public.fichas_mao_obra
  for select to authenticated
  using (public.user_has_module('/mao-de-obra') and (public.mao_obra_ve_todos() or created_by = auth.uid()));

create policy fichas_mao_obra_insert on public.fichas_mao_obra
  for insert to authenticated
  with check (public.user_has_module('/mao-de-obra') and (public.mao_obra_ve_todos() or created_by = auth.uid()));

create policy fichas_mao_obra_update on public.fichas_mao_obra
  for update to authenticated
  using (public.user_has_module('/mao-de-obra') and (public.mao_obra_ve_todos() or created_by = auth.uid()))
  with check (public.user_has_module('/mao-de-obra') and (public.mao_obra_ve_todos() or created_by = auth.uid()));

-- Excluir jornada inteira: só admin (mesma regra da tela).
create policy fichas_mao_obra_delete on public.fichas_mao_obra
  for delete to authenticated
  using (public.user_has_module('/mao-de-obra') and public.is_admin_user());

-- 5) RLS das atividades: seguem a visibilidade da jornada
drop policy if exists apontamentos_mao_obra_module_access on public.apontamentos_mao_obra;
drop policy if exists apontamentos_mao_obra_select on public.apontamentos_mao_obra;
drop policy if exists apontamentos_mao_obra_insert on public.apontamentos_mao_obra;
drop policy if exists apontamentos_mao_obra_update on public.apontamentos_mao_obra;
drop policy if exists apontamentos_mao_obra_delete on public.apontamentos_mao_obra;

create policy apontamentos_mao_obra_select on public.apontamentos_mao_obra
  for select to authenticated
  using (public.user_has_module('/mao-de-obra') and public.mao_obra_jornada_visivel(jornada_id));

create policy apontamentos_mao_obra_insert on public.apontamentos_mao_obra
  for insert to authenticated
  with check (public.user_has_module('/mao-de-obra') and public.mao_obra_jornada_visivel(jornada_id));

create policy apontamentos_mao_obra_update on public.apontamentos_mao_obra
  for update to authenticated
  using (public.user_has_module('/mao-de-obra') and public.mao_obra_jornada_visivel(jornada_id))
  with check (public.user_has_module('/mao-de-obra') and public.mao_obra_jornada_visivel(jornada_id));

create policy apontamentos_mao_obra_delete on public.apontamentos_mao_obra
  for delete to authenticated
  using (public.user_has_module('/mao-de-obra') and public.mao_obra_jornada_visivel(jornada_id));
