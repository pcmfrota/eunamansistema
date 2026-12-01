-- Proteção avançada dos rascunhos (complementa 20261201000000_rascunhos_formularios.sql).
--
-- 1. Versão do SERVIDOR (versao_servidor): cada gravação aceita soma 1. O aparelho envia a
--    versão em que se baseou (p_base_versao); se o servidor já estiver em outra versão, outro
--    aparelho gravou no meio -> CONFLITO (nada é sobrescrito; as duas versões ficam guardadas).
--    Não depende do relógio dos aparelhos.
-- 2. Idempotência (ultimo_op_id): reenviar a mesma operação (rede caiu antes da resposta) não
--    grava de novo nem gera versão nova.
-- 3. Histórico (rascunhos_historico): versões anteriores, conflitos, decisões, descartes e
--    conclusões — permite recuperar versão anterior e rascunho descartado (30 dias).
-- 4. Fotos dos rascunhos: bucket privado rascunhos-anexos, uma pasta por usuário, arquivo
--    nomeado pelo SHA-256 do conteúdo (mesma foto nunca é enviada/duplicada duas vezes).

alter table public.rascunhos_formularios
  add column if not exists versao_servidor bigint not null default 1,
  add column if not exists ultimo_op_id text;

create table if not exists public.rascunhos_historico (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  tipo text not null,
  chave text not null,
  versao_servidor bigint,
  acao text not null check (acao in ('salvo', 'conflito', 'conflito_resolvido', 'restaurado', 'descartado', 'concluido', 'recuperado')),
  dados jsonb,
  dispositivo text,
  op_id text,
  detalhes jsonb,
  created_at timestamptz not null default now(),
  constraint rascunhos_historico_tamanho check (dados is null or pg_column_size(dados) < 1048576)
);

create index if not exists rascunhos_historico_chave_idx on public.rascunhos_historico (user_id, tipo, chave, created_at desc);
create index if not exists rascunhos_historico_acao_idx on public.rascunhos_historico (user_id, acao, created_at desc);

alter table public.rascunhos_historico enable row level security;

-- Leitura só do próprio histórico. Escrita só pelas funções abaixo (histórico é imutável).
drop policy if exists rascunhos_historico_select on public.rascunhos_historico;
create policy rascunhos_historico_select on public.rascunhos_historico
  for select to authenticated using (user_id = auth.uid());

-- ── Gravar com controle de versão ───────────────────────────────────────────
-- Retorna {status: 'ok'|'duplicado'|'conflito', versao_servidor, ...}. Em conflito devolve
-- também a versão do servidor (dados/dispositivo/atualizado_em) e guarda a versão recebida
-- no histórico — as duas ficam preservadas até o usuário decidir.
create or replace function public.salvar_rascunho_v2(
  p_tipo text,
  p_chave text,
  p_base_versao bigint,
  p_op_id text,
  p_dados jsonb,
  p_atualizado_em bigint,
  p_registro_id text default null,
  p_dispositivo text default null,
  p_acao text default 'salvo',
  p_detalhes jsonb default null
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  r public.rascunhos_formularios%rowtype;
  ult record;
begin
  if uid is null then raise exception 'não autenticado'; end if;
  if p_dados is null or jsonb_typeof(p_dados) <> 'object' then raise exception 'dados do rascunho inválidos'; end if;
  if p_op_id is null or length(p_op_id) < 8 then raise exception 'op_id inválido'; end if;
  if p_acao not in ('salvo', 'conflito_resolvido', 'restaurado', 'recuperado') then raise exception 'ação inválida'; end if;

  select * into r from public.rascunhos_formularios
    where user_id = uid and tipo = p_tipo and chave = p_chave for update;

  if not found then
    insert into public.rascunhos_formularios as x
      (user_id, tipo, chave, versao, versao_servidor, ultimo_op_id, atualizado_em_cliente, dados, registro_id, dispositivo, updated_at)
    values (uid, p_tipo, p_chave, 1, 1, p_op_id, p_atualizado_em, p_dados, p_registro_id, p_dispositivo, now())
    on conflict (user_id, tipo, chave) do nothing
    returning * into r;
    if r.id is not null then
      if p_acao <> 'salvo' then
        insert into public.rascunhos_historico (user_id, tipo, chave, versao_servidor, acao, dados, dispositivo, op_id, detalhes)
        values (uid, p_tipo, p_chave, 1, p_acao, null, p_dispositivo, p_op_id, p_detalhes);
      end if;
      return jsonb_build_object('status', 'ok', 'versao_servidor', 1);
    end if;
    -- outro aparelho criou no mesmo instante: segue como gravação concorrente
    select * into r from public.rascunhos_formularios
      where user_id = uid and tipo = p_tipo and chave = p_chave for update;
  end if;

  -- Reenvio da mesma operação: já está gravada.
  if r.ultimo_op_id = p_op_id then
    return jsonb_build_object('status', 'duplicado', 'versao_servidor', r.versao_servidor);
  end if;

  -- Baseada na versão atual do servidor (ou primeiro envio do próprio aparelho que criou).
  if p_base_versao = r.versao_servidor or (p_base_versao is null and r.dispositivo is not distinct from p_dispositivo) then
    -- Guarda a versão ANTERIOR no histórico (no máx. 1 a cada 2 min por aparelho, sempre
    -- quando muda de aparelho ou é uma decisão do usuário) e mantém só as 30 mais recentes.
    select created_at, dispositivo into ult from public.rascunhos_historico
      where user_id = uid and tipo = p_tipo and chave = p_chave and acao = 'salvo'
      order by created_at desc limit 1;
    if p_acao <> 'salvo' or ult is null or ult.created_at < now() - interval '2 minutes'
       or r.dispositivo is distinct from p_dispositivo then
      insert into public.rascunhos_historico (user_id, tipo, chave, versao_servidor, acao, dados, dispositivo, op_id)
      values (uid, p_tipo, p_chave, r.versao_servidor, 'salvo', r.dados, r.dispositivo, r.ultimo_op_id);
      delete from public.rascunhos_historico h
        where h.id in (
          select id from public.rascunhos_historico
          where user_id = uid and tipo = p_tipo and chave = p_chave and acao = 'salvo'
          order by created_at desc offset 30
        );
    end if;
    if p_acao <> 'salvo' then
      insert into public.rascunhos_historico (user_id, tipo, chave, versao_servidor, acao, dados, dispositivo, op_id, detalhes)
      values (uid, p_tipo, p_chave, r.versao_servidor + 1, p_acao, null, p_dispositivo, p_op_id, p_detalhes);
    end if;

    update public.rascunhos_formularios
      set dados = p_dados,
          versao = r.versao + 1,
          versao_servidor = r.versao_servidor + 1,
          ultimo_op_id = p_op_id,
          atualizado_em_cliente = p_atualizado_em,
          registro_id = p_registro_id,
          dispositivo = p_dispositivo,
          updated_at = now()
      where id = r.id;
    return jsonb_build_object('status', 'ok', 'versao_servidor', r.versao_servidor + 1);
  end if;

  -- Conflito: outro aparelho gravou depois da base deste. Preserva a versão recebida.
  if not exists (select 1 from public.rascunhos_historico where user_id = uid and op_id = p_op_id and acao = 'conflito') then
    insert into public.rascunhos_historico (user_id, tipo, chave, versao_servidor, acao, dados, dispositivo, op_id, detalhes)
    values (uid, p_tipo, p_chave, r.versao_servidor, 'conflito', p_dados, p_dispositivo, p_op_id,
            jsonb_build_object('base_versao', p_base_versao, 'versao_servidor', r.versao_servidor, 'dispositivo_servidor', r.dispositivo));
  end if;
  return jsonb_build_object(
    'status', 'conflito',
    'versao_servidor', r.versao_servidor,
    'dados', r.dados,
    'dispositivo', r.dispositivo,
    'atualizado_em', r.atualizado_em_cliente
  );
end;
$$;

grant execute on function public.salvar_rascunho_v2(text, text, bigint, text, jsonb, bigint, text, text, text, jsonb) to authenticated;

-- Versões antigas do app (v1.9.x) ainda usam salvar_rascunho: passa a somar a versão do
-- servidor também, pra que os aparelhos novos percebam a mudança (e detectem conflito).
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
          versao_servidor = r.versao_servidor + 1,
          ultimo_op_id = null,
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

-- ── Descartar / concluir (guarda no histórico antes de apagar) ──────────────
create or replace function public.descartar_rascunho_v2(p_tipo text, p_chave text, p_motivo text default 'descartado')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  r public.rascunhos_formularios%rowtype;
begin
  if uid is null then raise exception 'não autenticado'; end if;
  if p_motivo not in ('descartado', 'concluido') then raise exception 'motivo inválido'; end if;
  delete from public.rascunhos_formularios
    where user_id = uid and tipo = p_tipo and chave = p_chave
    returning * into r;
  if r.id is null then return jsonb_build_object('apagado', false); end if;
  insert into public.rascunhos_historico (user_id, tipo, chave, versao_servidor, acao, dados, dispositivo)
  values (uid, p_tipo, p_chave, r.versao_servidor, p_motivo,
          case when p_motivo = 'descartado' then r.dados else null end, r.dispositivo);
  -- histórico com mais de 90 dias não serve mais
  delete from public.rascunhos_historico where user_id = uid and created_at < now() - interval '90 days';
  return jsonb_build_object('apagado', true);
end;
$$;

grant execute on function public.descartar_rascunho_v2(text, text, text) to authenticated;

-- Rascunhos descartados nos últimos 30 dias que ainda podem ser recuperados.
create or replace function public.listar_rascunhos_descartados()
returns table (id uuid, tipo text, chave text, dados jsonb, dispositivo text, created_at timestamptz)
language sql
security definer
set search_path = public
stable
as $$
  select h.id, h.tipo, h.chave, h.dados, h.dispositivo, h.created_at
  from public.rascunhos_historico h
  where h.user_id = auth.uid()
    and h.acao = 'descartado'
    and h.dados is not null
    and h.created_at > now() - interval '30 days'
    and not exists (
      select 1 from public.rascunhos_historico x
      where x.user_id = auth.uid() and x.acao = 'recuperado' and x.detalhes->>'de' = h.id::text
    )
  order by h.created_at desc
  limit 50;
$$;

grant execute on function public.listar_rascunhos_descartados() to authenticated;

create or replace function public.recuperar_rascunho_descartado(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  h public.rascunhos_historico%rowtype;
  nova_chave text;
begin
  if uid is null then raise exception 'não autenticado'; end if;
  select * into h from public.rascunhos_historico where id = p_id and user_id = uid and acao = 'descartado';
  if h.id is null or h.dados is null then raise exception 'rascunho não encontrado'; end if;
  nova_chave := h.chave;
  if exists (select 1 from public.rascunhos_formularios where user_id = uid and tipo = h.tipo and chave = nova_chave) then
    nova_chave := 'nova:rec-' || replace(h.id::text, '-', '');
  end if;
  insert into public.rascunhos_formularios
    (user_id, tipo, chave, versao, versao_servidor, ultimo_op_id, atualizado_em_cliente, dados, dispositivo, updated_at)
  values (uid, h.tipo, nova_chave, 1, 1, 'rec-' || h.id::text,
          (extract(epoch from now()) * 1000)::bigint, h.dados, h.dispositivo, now());
  insert into public.rascunhos_historico (user_id, tipo, chave, versao_servidor, acao, dispositivo, detalhes)
  values (uid, h.tipo, nova_chave, 1, 'recuperado', h.dispositivo, jsonb_build_object('de', h.id));
  return jsonb_build_object('tipo', h.tipo, 'chave', nova_chave);
end;
$$;

grant execute on function public.recuperar_rascunho_descartado(uuid) to authenticated;

-- ── Fotos dos rascunhos (Storage) ───────────────────────────────────────────
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('rascunhos-anexos', 'rascunhos-anexos', false, 15728640, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Cada usuário só lê/grava/apaga a própria pasta (<user_id>/<sha256>.jpg).
drop policy if exists rascunhos_anexos_select on storage.objects;
create policy rascunhos_anexos_select on storage.objects
  for select to authenticated
  using (bucket_id = 'rascunhos-anexos' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists rascunhos_anexos_insert on storage.objects;
create policy rascunhos_anexos_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'rascunhos-anexos' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists rascunhos_anexos_delete on storage.objects;
create policy rascunhos_anexos_delete on storage.objects
  for delete to authenticated
  using (bucket_id = 'rascunhos-anexos' and (storage.foldername(name))[1] = auth.uid()::text);
