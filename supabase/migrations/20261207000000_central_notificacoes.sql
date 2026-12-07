-- ============================================================================
-- CENTRAL DE NOTIFICAÇÕES (site + app) — uma linha por DESTINATÁRIO
-- ============================================================================
-- Antes: notificacoes tinha uma linha por CARGO (destinatario_role) e "lida" era
-- compartilhada por todo mundo do cargo. Agora cada usuário tem a sua linha, com
-- lida/excluída próprias, e cada evento tem um id único (evento_id) — o índice
-- único (destinatario_id, evento_id) garante no máximo 1 notificação por pessoa
-- por evento (idempotência: reenvio da fila offline, reprocessamento, etc.).
--
-- As notificações nascem em GATILHOS nas tabelas (ordens_servico, backlog,
-- historico_horimetros): disparam só quando o registro chega de fato ao servidor,
-- então o lançamento offline só notifica depois de sincronizado, e vale igual
-- para site e app sem cada tela precisar chamar nada.
--
-- Destinatários: quem tem a aba liberada (user_module_permissions; admin sempre),
-- aprovado, menos quem fez a ação, menos quem desligou o módulo nas preferências.
-- Mecânico: em OS, só as OS em que o nome dele aparece.
-- ============================================================================

-- ─── 1. notificacoes: colunas por destinatário ──────────────────────────────
alter table public.notificacoes
  add column if not exists destinatario_id uuid references public.profiles(id) on delete cascade,
  add column if not exists modulo text,
  add column if not exists evento_id text,
  add column if not exists registro_id text,
  add column if not exists placa text,
  add column if not exists ator_id uuid,
  add column if not exists ator_nome text,
  add column if not exists dados jsonb not null default '{}'::jsonb,
  add column if not exists excluida_em timestamptz;

alter table public.notificacoes alter column destinatario_role drop not null;

-- Índice único comum (não parcial): linhas antigas com nulos não conflitam (NULL é
-- distinto em índice único) e o ON CONFLICT do PostgREST (upsert) consegue usá-lo.
drop index if exists public.notificacoes_dest_evento_uidx;
create unique index if not exists notificacoes_dest_evento_key
  on public.notificacoes (destinatario_id, evento_id);

create index if not exists notificacoes_dest_criado_idx
  on public.notificacoes (destinatario_id, criado_em desc)
  where destinatario_id is not null;

-- Notificações antigas (por cargo) viram uma linha por usuário do cargo, mantendo
-- o "lida" de antes. As linhas por cargo ficam no banco, mas não aparecem mais.
insert into public.notificacoes (tipo, titulo, mensagem, link, lida, criado_em, destinatario_id, modulo, evento_id, registro_id)
select n.tipo, n.titulo, n.mensagem, n.link, n.lida, n.criado_em, p.id,
       case when n.tipo like 'os_%' then '/os' when n.tipo like 'cnh_%' then '/controladoria-frota' else null end,
       'legado:' || n.id,
       case when n.link like '/os?abrir=%' then substring(n.link from 11) else null end
from public.notificacoes n
join public.profiles p on p.role = n.destinatario_role and p.status = 'aprovado'
where n.destinatario_id is null and n.destinatario_role is not null
on conflict (destinatario_id, evento_id) do nothing;

-- RLS: cada um vê e atualiza (lida/excluída) só as próprias.
do $$
declare pol record;
begin
  for pol in select policyname from pg_policies where schemaname = 'public' and tablename = 'notificacoes' loop
    execute format('drop policy if exists %I on public.notificacoes', pol.policyname);
  end loop;
end $$;

alter table public.notificacoes enable row level security;

create policy "notificacoes_select_proprias" on public.notificacoes
  for select to authenticated using (destinatario_id = auth.uid());
create policy "notificacoes_update_proprias" on public.notificacoes
  for update to authenticated using (destinatario_id = auth.uid()) with check (destinatario_id = auth.uid());

-- Só lida/excluida_em podem mudar pelo usuário (o resto é do evento).
create or replace function public.notificacoes_trava_campos()
returns trigger language plpgsql as $$
begin
  if auth.uid() is not null and not public.is_admin_user() then
    new.tipo := old.tipo; new.titulo := old.titulo; new.mensagem := old.mensagem; new.link := old.link;
    new.destinatario_id := old.destinatario_id; new.destinatario_role := old.destinatario_role;
    new.modulo := old.modulo; new.evento_id := old.evento_id; new.registro_id := old.registro_id;
    new.placa := old.placa; new.ator_id := old.ator_id; new.ator_nome := old.ator_nome;
    new.dados := old.dados; new.criado_em := old.criado_em;
  end if;
  return new;
end $$;

drop trigger if exists trg_notificacoes_trava_campos on public.notificacoes;
create trigger trg_notificacoes_trava_campos before update on public.notificacoes
  for each row execute function public.notificacoes_trava_campos();

-- ─── 2. Preferências individuais ────────────────────────────────────────────
create table if not exists public.notificacoes_preferencias (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  som boolean not null default true,
  visual boolean not null default true,
  push boolean not null default false,
  modulos_desativados text[] not null default '{}',
  atualizado_em timestamptz not null default now()
);

alter table public.notificacoes_preferencias enable row level security;
drop policy if exists "notif_pref_proprias" on public.notificacoes_preferencias;
create policy "notif_pref_proprias" on public.notificacoes_preferencias
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ─── 3. Função central de envio ─────────────────────────────────────────────
create or replace function public.notif_normalizar(p text)
returns text language sql immutable as $$
  select upper(regexp_replace(trim(translate(coalesce(p, ''),
    'ÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇáàâãäéèêëíìîïóòôõöúùûüç',
    'AAAAAEEEEIIIIOOOOOUUUUCaaaaaeeeeiiiiooooouuuuc')), '\s+', ' ', 'g'))
$$;

-- Cria a notificação para cada destinatário autorizado. Nunca derruba a gravação
-- que a disparou (qualquer erro vira WARNING).
create or replace function public.notificar_evento(
  p_modulo text,
  p_tipo text,
  p_evento_id text,
  p_titulo text,
  p_mensagem text,
  p_link text,
  p_registro_id text,
  p_placa text,
  p_dados jsonb default '{}'::jsonb,
  p_nomes_envolvidos text[] default null
) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_ator uuid := auth.uid();
  v_ator_nome text;
  v_nomes text[];
begin
  select full_name into v_ator_nome from profiles where id = v_ator;
  v_ator_nome := coalesce(nullif(trim(v_ator_nome), ''), nullif(trim(p_dados->>'ator_nome'), ''));
  select coalesce(array_agg(distinct notif_normalizar(x)), '{}') into v_nomes
    from unnest(coalesce(p_nomes_envolvidos, '{}')) x where nullif(trim(x), '') is not null;

  insert into notificacoes (tipo, titulo, mensagem, link, destinatario_id, modulo, evento_id,
                            registro_id, placa, ator_id, ator_nome, dados)
  select p_tipo, p_titulo, p_mensagem, p_link, p.id, p_modulo, p_evento_id,
         p_registro_id, p_placa, v_ator, v_ator_nome, coalesce(p_dados, '{}'::jsonb) - 'ator_nome'
  from profiles p
  left join notificacoes_preferencias np on np.user_id = p.id
  where p.status = 'aprovado'
    and (v_ator is null or p.id <> v_ator)
    and (p.role = 'admin' or exists (
          select 1 from user_module_permissions u where u.user_id = p.id and u.modulo = p_modulo))
    and not (coalesce(np.modulos_desativados, '{}') @> array[p_modulo])
    and (p_modulo <> '/os' or p.role <> 'mecanico' or notif_normalizar(p.full_name) = any(v_nomes))
  on conflict (destinatario_id, evento_id) do nothing;
exception when others then
  raise warning 'notificar_evento(%): %', p_evento_id, sqlerrm;
end $$;

revoke all on function public.notificar_evento(text, text, text, text, text, text, text, text, jsonb, text[]) from public, anon, authenticated;

-- Minuto atual (Brasília) — agrupa várias gravações seguidas do mesmo registro
-- (ex.: fila offline enviando em sequência) numa notificação só.
create or replace function public.notif_minuto()
returns text language sql stable as $$
  select to_char(now() at time zone 'America/Sao_Paulo', 'YYYYMMDDHH24MI')
$$;

create or replace function public.notif_num(v numeric)
returns text language sql immutable as $$
  -- 50374.0 → "50.374"; 5131.5 → "5.131,5" (padrão brasileiro, sem ",0" no fim)
  select regexp_replace(translate(trim(to_char(round(v, 1), 'FM999,999,990.0')), ',.', '.,'), ',0$', '')
$$;

-- ─── 4. Ordens de Serviço ───────────────────────────────────────────────────
create or replace function public.trg_notif_ordens_servico()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_nomes text[];
  v_link text := '/os?abrir=' || new.id;
  v_num text := coalesce(new.numero_os, 'OS');
  v_ignorar text[] := array['fotos','assinatura_mecanico','foto_horimetro','foto_km','created_at',
    'aprovado','aprovado_por','aprovado_por_nome','aprovado_em',
    'aprovado_pcm','aprovado_pcm_por','aprovado_pcm_por_nome','aprovado_pcm_em',
    'aprovado_supervisor','aprovado_supervisor_por','aprovado_supervisor_por_nome','aprovado_supervisor_em'];
begin
  v_nomes := coalesce(new.mecanicos, '{}')::text[] || coalesce((
    select array_agg(x->>'mecanico_nome')
    from jsonb_array_elements(case when jsonb_typeof(new.descricoes_atividade) = 'array' then new.descricoes_atividade else '[]'::jsonb end) x
    where nullif(x->>'mecanico_nome', '') is not null), '{}');

  if tg_op = 'INSERT' then
    perform notificar_evento('/os', 'os_nova', 'os:' || new.id || ':nova',
      case when new.aprovado is false then 'Nova OS cadastrada (pendente de validação)' else 'Nova OS cadastrada' end,
      concat_ws(' · ', v_num, nullif(new.motivo, ''), nullif(new.status, '')),
      v_link, new.id::text, new.placa,
      jsonb_build_object('ator_nome', new.created_by_nome, 'status', new.status, 'numero_os', new.numero_os),
      v_nomes);
    return new;
  end if;

  if new.status is distinct from old.status then
    perform notificar_evento('/os',
      case when new.status ilike 'fechad%' then 'os_concluida' else 'os_status' end,
      'os:' || new.id || ':status:' || coalesce(new.status, '') || ':' || notif_minuto(),
      case when new.status ilike 'fechad%' then 'OS concluída' else 'Status da OS alterado' end,
      v_num || ' · ' || coalesce(old.status, '—') || ' → ' || coalesce(new.status, '—'),
      v_link, new.id::text, new.placa,
      jsonb_build_object('status_anterior', old.status, 'status', new.status, 'numero_os', new.numero_os),
      v_nomes);
  elsif new.aprovado is true and old.aprovado is distinct from true then
    perform notificar_evento('/os', 'os_aprovada', 'os:' || new.id || ':aprovada:' || notif_minuto(),
      'OS aprovada', v_num || coalesce(' · por ' || nullif(new.aprovado_por_nome, ''), ''),
      v_link, new.id::text, new.placa, jsonb_build_object('status', new.status, 'numero_os', new.numero_os), v_nomes);
  elsif new.aprovado_pcm is true and old.aprovado_pcm is distinct from true then
    perform notificar_evento('/os', 'os_validada', 'os:' || new.id || ':pcm:' || notif_minuto(),
      'OS validada pelo PCM', v_num || ' · aguardando supervisor',
      v_link, new.id::text, new.placa, jsonb_build_object('status', new.status, 'numero_os', new.numero_os), v_nomes);
  elsif new.aprovado_supervisor is true and old.aprovado_supervisor is distinct from true then
    perform notificar_evento('/os', 'os_validada', 'os:' || new.id || ':supervisor:' || notif_minuto(),
      'OS validada pelo supervisor', v_num || ' · aguardando PCM',
      v_link, new.id::text, new.placa, jsonb_build_object('status', new.status, 'numero_os', new.numero_os), v_nomes);
  elsif (to_jsonb(new) - v_ignorar) is distinct from (to_jsonb(old) - v_ignorar) then
    perform notificar_evento('/os', 'os_editada', 'os:' || new.id || ':edit:' || notif_minuto(),
      case when new.aprovado is false and old.aprovado is true then 'OS editada (pendente de validação)'
           when new.descricoes_atividade is distinct from old.descricoes_atividade then 'Novas informações na OS'
           else 'OS atualizada' end,
      concat_ws(' · ', v_num, nullif(new.status, '')),
      v_link, new.id::text, new.placa, jsonb_build_object('status', new.status, 'numero_os', new.numero_os), v_nomes);
  end if;
  return new;
end $$;

drop trigger if exists trg_notif_ordens_servico on public.ordens_servico;
create trigger trg_notif_ordens_servico after insert or update on public.ordens_servico
  for each row execute function public.trg_notif_ordens_servico();

-- ─── 5. Backlog ─────────────────────────────────────────────────────────────
create or replace function public.trg_notif_backlog()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_placa text;
  v_link text := '/backlog?abrir=' || new.id;
  v_desc text := left(coalesce(nullif(new.descricao, ''), nullif(new.falha, ''), 'Backlog'), 140);
  v_st text := upper(coalesce(new.status, ''));
  v_ator_nome text;
  v_ignorar text[] := array['evidencia_imagem','evidencia_imagens','evidencia_imagens_conclusao','created_at',
    'dias_abertura','delta','dias_resolucao','semana','mes','ano'];
begin
  select placa into v_placa from equipamentos where id = new.equipamento_id;
  v_placa := coalesce(v_placa, nullif(new.frota, ''));
  select full_name into v_ator_nome from profiles where id = new.lancado_por;

  if tg_op = 'INSERT' then
    perform notificar_evento('/backlog', 'backlog_novo', 'backlog:' || new.id || ':novo',
      'Novo backlog cadastrado', v_desc, v_link, new.id::text, v_placa,
      jsonb_build_object('ator_nome', coalesce(v_ator_nome, new.colaborador), 'status', new.status, 'criticidade', new.criticidade));
    return new;
  end if;

  if new.status is distinct from old.status then
    perform notificar_evento('/backlog',
      case when v_st in ('ENCERRADO','ENCERRADA','CONCLUIDO','CONCLUÍDO','CONCLUIDA','CONCLUÍDA') then 'backlog_concluido'
           when v_st like 'CANCEL%' then 'backlog_cancelado' else 'backlog_status' end,
      'backlog:' || new.id || ':status:' || coalesce(new.status, '') || ':' || notif_minuto(),
      case when v_st in ('ENCERRADO','ENCERRADA','CONCLUIDO','CONCLUÍDO','CONCLUIDA','CONCLUÍDA') then 'Backlog concluído'
           when v_st like 'CANCEL%' then 'Backlog cancelado' else 'Status do backlog alterado' end,
      coalesce(old.status, '—') || ' → ' || coalesce(new.status, '—') || ' · ' || v_desc,
      v_link, new.id::text, v_placa,
      jsonb_build_object('status_anterior', old.status, 'status', new.status));
  elsif new.colaborador is distinct from old.colaborador then
    perform notificar_evento('/backlog', 'backlog_responsavel', 'backlog:' || new.id || ':resp:' || notif_minuto(),
      'Responsável do backlog alterado',
      coalesce(nullif(old.colaborador, ''), '—') || ' → ' || coalesce(nullif(new.colaborador, ''), '—') || ' · ' || v_desc,
      v_link, new.id::text, v_placa,
      jsonb_build_object('responsavel_anterior', old.colaborador, 'responsavel', new.colaborador, 'status', new.status));
  elsif (to_jsonb(new) - v_ignorar) is distinct from (to_jsonb(old) - v_ignorar) then
    perform notificar_evento('/backlog', 'backlog_editado', 'backlog:' || new.id || ':edit:' || notif_minuto(),
      'Backlog atualizado', v_desc, v_link, new.id::text, v_placa, jsonb_build_object('status', new.status));
  end if;
  return new;
end $$;

drop trigger if exists trg_notif_backlog on public.backlog;
create trigger trg_notif_backlog after insert or update on public.backlog
  for each row execute function public.trg_notif_backlog();

-- ─── 6. Horímetro e KM (historico_horimetros) ───────────────────────────────
create or replace function public.trg_notif_historico_horimetros()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_data date := coalesce(new.data_referencia, (new.atualizado_em at time zone 'America/Sao_Paulo')::date);
  v_link text := '/preventivas?tab=calendario&placa=' || coalesce(new.placa, '') || '&data=' || v_data;
  v_valor text;
  v_titulo text;
begin
  -- Importações em lote não notificam (seriam centenas de avisos de uma vez).
  if coalesce(new.origem, '') = 'IMPORTADO_OS' then return new; end if;

  v_valor := concat_ws(' · ',
    case when new.unidade = 'km' then null else 'Horímetro ' || notif_num(new.valor_novo) || ' h' end,
    case when new.km_novo is not null then 'KM ' || notif_num(new.km_novo)
         when new.unidade = 'km' then 'KM ' || notif_num(new.valor_novo) end);

  if tg_op = 'INSERT' then
    v_titulo := case when new.unidade = 'km' then 'Quilometragem lançada' else 'Horímetro atualizado' end;
    perform notificar_evento('/preventivas', 'horimetro_novo', 'hh:' || new.id || ':novo',
      v_titulo, v_valor || ' · ' || to_char(v_data, 'DD/MM'), v_link, new.id::text, new.placa,
      jsonb_build_object('ator_nome', new.atualizado_por_nome, 'unidade', new.unidade, 'data', v_data,
        'valor', new.valor_novo, 'km', new.km_novo, 'valor_anterior', new.valor_anterior));
    return new;
  end if;

  if new.valor_novo is distinct from old.valor_novo or new.km_novo is distinct from old.km_novo
     or new.data_referencia is distinct from old.data_referencia then
    perform notificar_evento('/preventivas', 'horimetro_corrigido', 'hh:' || new.id || ':corr:' || notif_minuto(),
      'Lançamento de horímetro/KM corrigido', v_valor || ' · ' || to_char(v_data, 'DD/MM'),
      v_link, new.id::text, new.placa,
      jsonb_build_object('unidade', new.unidade, 'data', v_data, 'valor', new.valor_novo, 'km', new.km_novo,
        'valor_antes', old.valor_novo, 'km_antes', old.km_novo));
  end if;
  return new;
end $$;

drop trigger if exists trg_notif_historico_horimetros on public.historico_horimetros;
create trigger trg_notif_historico_horimetros after insert or update on public.historico_horimetros
  for each row execute function public.trg_notif_historico_horimetros();

-- ─── 7. Tempo real ──────────────────────────────────────────────────────────
do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'notificacoes') then
    execute 'alter publication supabase_realtime add table public.notificacoes';
  end if;
end $$;
