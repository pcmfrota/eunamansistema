-- Mão de Obra: UMA ficha por mecânico por dia, com tudo o que ele fez em qualquer OS.
--
-- 1) Etapa de OS entra também na ficha FINALIZADA do dia (decisão do usuário: lançar sem
--    reabrir). A ficha continua finalizada. A trava de ficha finalizada (20261211010000)
--    passa a deixar só a geração automática mexer, por um sinal válido apenas dentro da
--    transação do gatilho da OS (set_config(..., true)). Edição manual continua travada.
-- 2) Ficha criada OFFLINE que sobe depois de uma OS já ter gerado a ficha automática do mesmo
--    dia: as atividades da ficha automática passam para a ficha do mecânico e a automática
--    (que só existia por causa da OS) é removida. Nada se perde: as atividades são movidas,
--    e a troca fica registrada em mao_obra_fichas_juntadas.
--    Se um aparelho ainda tiver a ficha automática na fila offline, o reenvio dela ou de
--    atividades apontando para ela é redirecionado para a ficha que ficou (sem erro na fila).
-- Fichas duplicadas que já existiam antes desta migration não são mexidas.

CREATE OR REPLACE FUNCTION public.trg_mao_obra_trava_ficha_finalizada()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if old.status is distinct from 'Finalizado' or public.mao_obra_ve_todos() or coalesce(current_setting('eunaman.mao_obra_os', true), '') = '1' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if tg_op = 'UPDATE'
     and (to_jsonb(new) - 'updated_at') = (to_jsonb(old) - 'updated_at') then
    return new; -- reenvio idêntico da fila offline
  end if;
  raise exception 'Permissão negada: apontamento % finalizado. Alterações só após reabertura pela gestão (admin/PCM).', old.numero_ficha
    using errcode = 'P0001';
end;
$function$;

CREATE OR REPLACE FUNCTION public.trg_mao_obra_trava_atividade_finalizada()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_jornada uuid;
  v_status text;
  v_numero text;
  v_ign text[] := array['atualizado_em', 'registrado_por', 'registrado_por_nome'];
begin
  if public.mao_obra_ve_todos() or coalesce(current_setting('eunaman.mao_obra_os', true), '') = '1' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  -- Upsert (INSERT ... ON CONFLICT) de uma atividade que já existe: quem decide é o
  -- gatilho de UPDATE logo em seguida.
  if tg_op = 'INSERT' and exists (select 1 from public.apontamentos_mao_obra a where a.id = new.id) then
    return new;
  end if;

  if tg_op = 'UPDATE'
     and (to_jsonb(new) - v_ign) = (to_jsonb(old) - v_ign) then
    return new; -- reenvio idêntico da fila offline
  end if;

  -- Vale a jornada de antes e a de depois (não dá para mover atividade para dentro/fora de
  -- uma jornada finalizada).
  for v_jornada in
    select distinct j from unnest(array[
      case when tg_op <> 'INSERT' then old.jornada_id end,
      case when tg_op <> 'DELETE' then new.jornada_id end
    ]) as j where j is not null
  loop
    select f.status, f.numero_ficha into v_status, v_numero
      from public.fichas_mao_obra f where f.id = v_jornada;
    if v_status = 'Finalizado' then
      raise exception 'Permissão negada: apontamento % finalizado. Atividades só podem ser alteradas após reabertura pela gestão (admin/PCM).', v_numero
        using errcode = 'P0001';
    end if;
  end loop;

  return case when tg_op = 'DELETE' then old else new end;
end;
$function$;

CREATE OR REPLACE FUNCTION public.mao_obra_sync_os(p_os_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  o record;
  e jsonb;
  ord int;
  v_key text;
  v_cand uuid[];
  v_keep uuid[] := '{}';
  v_preserve uuid[] := '{}';
  v_jornadas uuid[] := '{}';
  v_codigo text;
  v_tipo text;
  v_nome text;
  v_matr text;
  v_dia date;
  v_ini int;
  v_fim int;
  v_ficha record;
  v_ficha_id uuid;
  v_ult_equipe text;
  v_ult_supervisor text;
  v_ult_ini text;
  v_ult_fim text;
  v_numero text;
  v_seg record;
  v_seg_idx int;
  v_id uuid;
  v_conflito boolean;
  v_por uuid := auth.uid();
  v_por_nome text;
begin
  select * into o from public.ordens_servico where id = p_os_id;
  if not found then return; end if;

  select coalesce(nullif(btrim(p.full_name), ''), 'Ordem de Serviço') into v_por_nome
    from public.profiles p where p.id = v_por;
  v_por_nome := coalesce(v_por_nome, 'Ordem de Serviço');

  for e, ord in
    select x.v, x.n::int
    from jsonb_array_elements(case when jsonb_typeof(o.descricoes_atividade) = 'array' then o.descricoes_atividade else '[]'::jsonb end)
      with ordinality as x(v, n)
  loop
    v_key := coalesce(nullif(btrim(e ->> 'etapa_id'), ''), 'i' || ord);
    select array_agg(md5(o.id::text || ':' || v_key || ':' || g)::uuid) into v_cand from generate_series(0, 49) g;

    begin
      -- Código do apontamento: o da etapa; sem ele (APK antigo editou a OS e descartou o
      -- campo), o que já estava gravado para esta etapa.
      v_codigo := nullif(btrim(e ->> 'apontamento_codigo'), '');
      if v_codigo is null then
        select a.apontamento_codigo into v_codigo from public.apontamentos_mao_obra a
          where a.id = any(v_cand) and a.apontamento_codigo is not null limit 1;
      end if;
      select c.descricao into v_tipo from public.mao_obra_apontamentos_catalogo c where c.codigo = v_codigo limit 1;

      v_nome := nullif(btrim(e ->> 'mecanico_nome'), '');
      v_matr := nullif(btrim(e ->> 'mecanico_matricula'), '');
      if v_matr is null and coalesce(e ->> 'mecanico_id', '') ~ '^[0-9a-fA-F-]{36}$' then
        select nullif(btrim(c.matricula::text), '') into v_matr from public.colaboradores c where c.id = (e ->> 'mecanico_id')::uuid;
      end if;
      v_ini := public.mao_obra_hhmm_min(e ->> 'hora_inicio');
      v_fim := public.mao_obra_hhmm_min(e ->> 'hora_fim');
      v_dia := coalesce(
        case when e ->> 'data' ~ '^\d{4}-\d{2}-\d{2}' then substring(e ->> 'data' from 1 for 10)::date end,
        (o.data_abertura at time zone 'UTC')::date
      );

      if v_codigo is null or v_tipo is null or v_nome is null or v_ini is null or v_fim is null or v_dia is null then
        -- Etapa incompleta / sem código: não gera nem apaga nada dela.
        v_preserve := v_preserve || v_cand;
        continue;
      end if;
      if v_fim <= v_ini then v_fim := v_fim + 1440; end if; -- virou o dia

      -- Ficha do mecânico no dia (aberta primeiro).
      select f.id, f.status into v_ficha from public.fichas_mao_obra f
        where f.data_jornada = v_dia
          and ((v_matr is not null and nullif(btrim(f.mecanico_matricula), '') = v_matr)
               or upper(btrim(f.mecanico_nome)) = upper(v_nome))
        order by (f.status = 'Finalizado'), f.created_at desc
        limit 1;

      -- Ficha finalizada também recebe as etapas da OS (uma ficha por dia, com tudo o que o
      -- mecânico fez). Ela continua finalizada; a trava da ficha deixa passar só este gatilho.

      if found then
        v_ficha_id := v_ficha.id;
      else
        v_ult_equipe := null; v_ult_supervisor := null; v_ult_ini := null; v_ult_fim := null;
        select f.equipe, f.supervisor, f.hora_inicio_jornada, f.hora_fim_jornada
          into v_ult_equipe, v_ult_supervisor, v_ult_ini, v_ult_fim
          from public.fichas_mao_obra f
          where (v_matr is not null and nullif(btrim(f.mecanico_matricula), '') = v_matr)
             or upper(btrim(f.mecanico_nome)) = upper(v_nome)
          order by f.data_jornada desc nulls last, f.created_at desc
          limit 1;
        loop
          v_numero := 'MO-' || extract(year from v_dia)::int || '-' || (1000 + floor(random() * 9000))::int;
          exit when not exists (select 1 from public.fichas_mao_obra f where f.numero_ficha = v_numero);
        end loop;
        insert into public.fichas_mao_obra
          (numero_ficha, mecanico_nome, mecanico_matricula, equipe, supervisor, data_jornada,
           hora_inicio_jornada, hora_fim_jornada, status, atividades, observacoes)
        values
          (v_numero, v_nome, v_matr, v_ult_equipe, v_ult_supervisor, v_dia,
           coalesce(nullif(v_ult_ini, ''), '07:00'), coalesce(nullif(v_ult_fim, ''), '17:00'),
           'Em andamento', '[]'::jsonb, 'Ficha gerada automaticamente pela ' || coalesce(o.numero_os, 'Ordem de Serviço') || '.')
        returning id into v_ficha_id;
      end if;
      v_jornadas := v_jornadas || v_ficha_id;

      -- Trechos trabalhados = intervalo da etapa menos as pausas.
      v_seg_idx := 0;
      for v_seg in
        with p as (
          select public.mao_obra_hhmm_min(pz ->> 'inicio') as ps, public.mao_obra_hhmm_min(pz ->> 'fim') as pe
          from jsonb_array_elements(case when jsonb_typeof(e -> 'pausas') = 'array' then e -> 'pausas' else '[]'::jsonb end) pz
        ), pn as (
          select case when ps < v_ini then ps + 1440 else ps end as ps, pe from p where ps is not null and pe is not null
        ), pr as (
          -- fim da pausa no mesmo "dia" do início; se ficou antes, virou o dia.
          select int4range(ps, case when pe + (ps / 1440) * 1440 > ps then pe + (ps / 1440) * 1440
                                    else pe + (ps / 1440) * 1440 + 1440 end) as r
          from pn
        )
        select lower(r) as s, upper(r) as f
        from unnest(
          int4multirange(int4range(v_ini, v_fim)) - coalesce((select range_agg(r) from pr), '{}'::int4multirange)
        ) r
        where upper(r) > lower(r)
        order by lower(r)
      loop
        exit when v_seg_idx >= 50;
        v_id := v_cand[v_seg_idx + 1];
        v_seg_idx := v_seg_idx + 1;

        -- Não lança hora em dobro: trecho que encosta em outra atividade da ficha fica de fora.
        select exists (
          select 1 from public.apontamentos_mao_obra a
          where a.jornada_id = v_ficha_id
            and a.id <> all(v_cand)
            and public.mao_obra_hhmm_min(a.hora_inicio) is not null
            and v_seg.s < coalesce(
                  case when public.mao_obra_hhmm_min(a.hora_fim) is null then 1440 * 3
                       when public.mao_obra_hhmm_min(a.hora_fim) <= public.mao_obra_hhmm_min(a.hora_inicio) then public.mao_obra_hhmm_min(a.hora_fim) + 1440
                       else public.mao_obra_hhmm_min(a.hora_fim) end, 0)
            and public.mao_obra_hhmm_min(a.hora_inicio) < v_seg.f
        ) into v_conflito;
        if v_conflito then
          raise warning 'mao_obra_sync_os: % etapa % trecho %-% sobrepõe atividade da ficha; não lançado',
            o.numero_os, ord, public.mao_obra_min_hhmm(v_seg.s), public.mao_obra_min_hhmm(v_seg.f);
          continue;
        end if;

        insert into public.apontamentos_mao_obra as a
          (id, jornada_id, tipo_atividade, produtivo, placa, descricao, hora_inicio, hora_fim,
           tempo_gasto_minutos, registrado_por, registrado_por_nome, apontamento_codigo,
           os_id, numero_os, modulo, frente_trabalho, fora_modulo, tipo_manutencao, origem)
        values
          (v_id, v_ficha_id, v_tipo, true, o.placa, nullif(btrim(e ->> 'descricao'), ''),
           public.mao_obra_min_hhmm(v_seg.s), public.mao_obra_min_hhmm(v_seg.f),
           v_seg.f - v_seg.s, v_por, v_por_nome, v_codigo,
           o.id, o.numero_os, o.modulo, null, false, o.tipo_manutencao, 'OS')
        on conflict (id) do update set
          jornada_id = excluded.jornada_id,
          tipo_atividade = excluded.tipo_atividade,
          produtivo = true,
          placa = excluded.placa,
          descricao = excluded.descricao,
          hora_inicio = excluded.hora_inicio,
          hora_fim = excluded.hora_fim,
          tempo_gasto_minutos = excluded.tempo_gasto_minutos,
          apontamento_codigo = excluded.apontamento_codigo,
          os_id = excluded.os_id,
          numero_os = excluded.numero_os,
          modulo = excluded.modulo,
          tipo_manutencao = excluded.tipo_manutencao,
          origem = 'OS',
          atualizado_em = now()
        where (a.jornada_id, a.tipo_atividade, a.produtivo, a.placa, a.descricao, a.hora_inicio, a.hora_fim,
               a.tempo_gasto_minutos, a.apontamento_codigo, a.os_id, a.numero_os, a.modulo, a.tipo_manutencao, a.origem)
          is distinct from
              (excluded.jornada_id, excluded.tipo_atividade, true, excluded.placa, excluded.descricao, excluded.hora_inicio, excluded.hora_fim,
               excluded.tempo_gasto_minutos, excluded.apontamento_codigo, excluded.os_id, excluded.numero_os, excluded.modulo, excluded.tipo_manutencao, 'OS');
        v_keep := v_keep || v_id;
      end loop;
    exception when others then
      -- Etapa com problema (ex.: atividade dela já está numa ficha finalizada): fica como está.
      v_preserve := v_preserve || v_cand;
      raise warning 'mao_obra_sync_os: % etapa % não sincronizada (%)', o.numero_os, ord, sqlerrm;
    end;
  end loop;

  -- Atividades geradas por esta OS que não existem mais (etapa removida, mecânico/dia mudou,
  -- trecho virou sobreposição), somente em fichas abertas.
  with removidas as (
    delete from public.apontamentos_mao_obra a
    using public.fichas_mao_obra f
    where a.os_id = o.id
      and a.origem = 'OS'
      and f.id = a.jornada_id
      and a.id <> all(v_keep)
      and a.id <> all(v_preserve)
    returning a.jornada_id
  )
  select v_jornadas || coalesce(array_agg(jornada_id), '{}') into v_jornadas from removidas;

  -- Totais das fichas mexidas (mesma regra de atualizarTotaisJornada, só fichas abertas).
  update public.fichas_mao_obra f set
    tempo_total_horas = round(s.tot / 60.0, 2),
    tempo_produtivo_horas = round(s.prod / 60.0, 2),
    tempo_ocioso_horas = round((s.tot - s.prod) / 60.0, 2),
    updated_at = now()
  from (
    select j.id,
           coalesce(sum(coalesce(a.tempo_gasto_minutos, 0)), 0) as tot,
           coalesce(sum(case when a.produtivo then coalesce(a.tempo_gasto_minutos, 0) else 0 end), 0) as prod
    from (select distinct u.id from unnest(v_jornadas) as u(id) where u.id is not null) as j
    left join public.apontamentos_mao_obra a on a.jornada_id = j.id
    group by j.id
  ) s
  where f.id = s.id
    and (f.tempo_total_horas, f.tempo_produtivo_horas, f.tempo_ocioso_horas)
        is distinct from (round(s.tot / 60.0, 2), round(s.prod / 60.0, 2), round((s.tot - s.prod) / 60.0, 2));
end;
$function$;

CREATE OR REPLACE FUNCTION public.trg_os_gera_mao_obra()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  begin
    -- Libera a trava de ficha finalizada só durante a geração automática (vale só nesta transação).
    perform set_config('eunaman.mao_obra_os', '1', true);
    perform public.mao_obra_sync_os(new.id);
    perform set_config('eunaman.mao_obra_os', '', true);
  exception when others then
    perform set_config('eunaman.mao_obra_os', '', true);
    raise warning 'trg_os_gera_mao_obra: % não gerou mão de obra (%); OS gravada normalmente', new.numero_os, sqlerrm;
  end;
  return null;
end;
$function$;

create table if not exists public.mao_obra_fichas_juntadas (
  origem_id uuid primary key,
  destino_id uuid not null,
  numero_origem text,
  numero_destino text,
  juntado_em timestamptz not null default now()
);
comment on table public.mao_obra_fichas_juntadas is
  'Ficha automática (gerada pela OS) juntada na ficha do mecânico do mesmo dia. Usada para redirecionar reenvios da fila offline.';
alter table public.mao_obra_fichas_juntadas enable row level security;
-- Sem policies: só as funções security definer abaixo leem/gravam.

create or replace function public.trg_mao_obra_redireciona_ficha_juntada()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_dest uuid;
begin
  if new.jornada_id is not null then
    select j.destino_id into v_dest from public.mao_obra_fichas_juntadas j where j.origem_id = new.jornada_id;
    if found and v_dest is not null then
      new.jornada_id := v_dest;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists a_mao_obra_redireciona_juntada on public.apontamentos_mao_obra;
create trigger a_mao_obra_redireciona_juntada
  before insert or update of jornada_id on public.apontamentos_mao_obra
  for each row execute function public.trg_mao_obra_redireciona_ficha_juntada();

create or replace function public.trg_mao_obra_ficha_unica_dia()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  r record;
  v_dest uuid;
  v_movidas int := 0;
  v_n int;
  v_auto constant text := 'Ficha gerada automaticamente pela %';
  -- Pode rodar dentro da geração automática da OS (ficha automática nova): devolve o sinal como estava.
  v_prev text := coalesce(current_setting('eunaman.mao_obra_os', true), '');
begin
  begin
    perform set_config('eunaman.mao_obra_os', '1', true);

    -- Ficha automática já juntada voltando pela fila offline: as atividades dela vão para a
    -- ficha que ficou e ela some de novo.
    select j.destino_id into v_dest from public.mao_obra_fichas_juntadas j where j.origem_id = new.id;
    if found and v_dest is not null and v_dest <> new.id then
      update public.apontamentos_mao_obra set jornada_id = v_dest, atualizado_em = now() where jornada_id = new.id;
      delete from public.fichas_mao_obra where id = new.id;
      perform set_config('eunaman.mao_obra_os', v_prev, true);
      return null;
    end if;

    -- Ficha do mecânico encontra a ficha automática do mesmo dia: junta nela.
    if new.data_jornada is not null and coalesce(new.observacoes, '') not like v_auto then
      for r in
        select f.id, f.numero_ficha
        from public.fichas_mao_obra f
        where f.id <> new.id
          and f.data_jornada = new.data_jornada
          and coalesce(f.observacoes, '') like v_auto
          and ((nullif(btrim(new.mecanico_matricula), '') is not null
                and nullif(btrim(f.mecanico_matricula), '') = nullif(btrim(new.mecanico_matricula), ''))
               or upper(btrim(f.mecanico_nome)) = upper(btrim(new.mecanico_nome)))
      loop
        update public.apontamentos_mao_obra set jornada_id = new.id, atualizado_em = now() where jornada_id = r.id;
        get diagnostics v_n = row_count;
        v_movidas := v_movidas + v_n;
        insert into public.mao_obra_fichas_juntadas (origem_id, destino_id, numero_origem, numero_destino)
          values (r.id, new.id, r.numero_ficha, new.numero_ficha)
          on conflict (origem_id) do update set destino_id = excluded.destino_id, numero_destino = excluded.numero_destino, juntado_em = now();
        update public.mao_obra_fichas_juntadas set destino_id = new.id, numero_destino = new.numero_ficha where destino_id = r.id;
        delete from public.fichas_mao_obra where id = r.id;
        raise notice 'trg_mao_obra_ficha_unica_dia: ficha % juntada em % (% atividades)', r.numero_ficha, new.numero_ficha, v_n;
      end loop;

      if v_movidas > 0 then
        update public.fichas_mao_obra f set
          tempo_total_horas = round(s.tot / 60.0, 2),
          tempo_produtivo_horas = round(s.prod / 60.0, 2),
          tempo_ocioso_horas = round((s.tot - s.prod) / 60.0, 2),
          updated_at = now()
        from (
          select coalesce(sum(coalesce(a.tempo_gasto_minutos, 0)), 0) as tot,
                 coalesce(sum(case when a.produtivo then coalesce(a.tempo_gasto_minutos, 0) else 0 end), 0) as prod
          from public.apontamentos_mao_obra a where a.jornada_id = new.id
        ) s
        where f.id = new.id;
      end if;
    end if;

    perform set_config('eunaman.mao_obra_os', v_prev, true);
  exception when others then
    perform set_config('eunaman.mao_obra_os', v_prev, true);
    raise warning 'trg_mao_obra_ficha_unica_dia: % não juntada (%)', new.numero_ficha, sqlerrm;
  end;
  return null;
end;
$$;

revoke all on function public.trg_mao_obra_ficha_unica_dia() from public, anon, authenticated;
revoke all on function public.trg_mao_obra_redireciona_ficha_juntada() from public, anon, authenticated;

drop trigger if exists z_mao_obra_ficha_unica_dia on public.fichas_mao_obra;
create trigger z_mao_obra_ficha_unica_dia
  after insert on public.fichas_mao_obra
  for each row execute function public.trg_mao_obra_ficha_unica_dia();
