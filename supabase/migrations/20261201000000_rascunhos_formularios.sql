-- Rascunhos de formulários (salvamento automático) — app de campo e site.
--
-- Cada usuário tem no máximo UM rascunho por (tipo, chave) — ex.: ('os', 'nova') para a OS
-- nova em preenchimento, ('os', 'edit:<id>') para a edição de uma OS existente. O conteúdo
-- principal fica no aparelho (IndexedDB, com fotos); aqui vai a cópia SEM fotos, pra continuar
-- de outro aparelho e não perder nada se o aparelho for perdido/limpo.
--
-- Conflito: só grava se a versão recebida for mais nova (atualizado_em_cliente maior) que a
-- guardada — uma cópia antiga (aparelho que ficou offline) nunca sobrescreve uma mais nova.

create table if not exists public.rascunhos_formularios (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  tipo text not null,
  chave text not null,
  versao integer not null default 1,
  atualizado_em_cliente bigint not null,
  dados jsonb not null,
  registro_id text,
  dispositivo text,
  status text not null default 'em_preenchimento',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint rascunhos_formularios_unico unique (user_id, tipo, chave),
  -- Rascunho é texto/campos (fotos ficam no aparelho): 1 MB é folga de sobra.
  constraint rascunhos_formularios_tamanho check (pg_column_size(dados) < 1048576)
);

create index if not exists rascunhos_formularios_user_tipo_idx on public.rascunhos_formularios (user_id, tipo);

alter table public.rascunhos_formularios enable row level security;

-- Cada um só vê e mexe nos próprios rascunhos.
drop policy if exists rascunhos_formularios_select on public.rascunhos_formularios;
create policy rascunhos_formularios_select on public.rascunhos_formularios
  for select to authenticated using (user_id = auth.uid());

drop policy if exists rascunhos_formularios_insert on public.rascunhos_formularios;
create policy rascunhos_formularios_insert on public.rascunhos_formularios
  for insert to authenticated with check (user_id = auth.uid());

drop policy if exists rascunhos_formularios_update on public.rascunhos_formularios;
create policy rascunhos_formularios_update on public.rascunhos_formularios
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists rascunhos_formularios_delete on public.rascunhos_formularios;
create policy rascunhos_formularios_delete on public.rascunhos_formularios
  for delete to authenticated using (user_id = auth.uid());

-- Grava só se for mais novo que o que está no banco (atômico, sem corrida entre aparelhos).
-- SECURITY INVOKER: roda com as permissões/RLS de quem chama.
create or replace function public.salvar_rascunho(
  p_tipo text,
  p_chave text,
  p_versao integer,
  p_atualizado_em bigint,
  p_dados jsonb,
  p_registro_id text default null,
  p_dispositivo text default null
) returns jsonb
language sql
security invoker
set search_path = public
as $$
  with gravado as (
    insert into public.rascunhos_formularios as r
      (user_id, tipo, chave, versao, atualizado_em_cliente, dados, registro_id, dispositivo, updated_at)
    values
      (auth.uid(), p_tipo, p_chave, p_versao, p_atualizado_em, p_dados, p_registro_id, p_dispositivo, now())
    on conflict (user_id, tipo, chave) do update
      set versao = excluded.versao,
          atualizado_em_cliente = excluded.atualizado_em_cliente,
          dados = excluded.dados,
          registro_id = excluded.registro_id,
          dispositivo = excluded.dispositivo,
          updated_at = now()
      where r.atualizado_em_cliente < excluded.atualizado_em_cliente
    returning r.atualizado_em_cliente
  )
  select jsonb_build_object(
    'gravado', exists (select 1 from gravado),
    'atualizado_em', coalesce(
      (select atualizado_em_cliente from gravado),
      (select atualizado_em_cliente from public.rascunhos_formularios
        where user_id = auth.uid() and tipo = p_tipo and chave = p_chave)
    )
  );
$$;

grant execute on function public.salvar_rascunho(text, text, integer, bigint, jsonb, text, text) to authenticated;
