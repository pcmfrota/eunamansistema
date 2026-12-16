-- Mão de Obra x OS: correções após os testes de 16/12/2026.
-- 1) Etapa da OS que encosta em atividade da ficha: entra o horário livre (antes era descartada
--    inteira, sem aviso). Atividade da ficha em andamento (sem fim) que começou antes da etapa é
--    encerrada no início da etapa (antes ela bloqueava todas as OS seguintes do dia).
-- 2) Avisos por OS na nova tabela mao_obra_os_pendencias (o app mostra depois de salvar a OS).
-- 3) Excluir a OS tira da ficha as atividades geradas por ela (antes ficavam horas órfãs) e
--    apaga a ficha automática que ficar vazia.
-- 4) Matrícula preenchida pelo cadastro nas fichas sem matrícula com nome idêntico a um único
--    colaborador (3 fichas). Nenhum outro dado existente é alterado.

create table if not exists public.mao_obra_os_pendencias (
  id bigserial primary key,
  os_id uuid not null references public.ordens_servico(id) on delete cascade,
  etapa int,
  mecanico text,
  mensagem text not null,
  criado_em timestamptz not null default now()
);
create index if not exists mao_obra_os_pendencias_os_idx on public.mao_obra_os_pendencias (os_id);
alter table public.mao_obra_os_pendencias enable row level security;
drop policy if exists mao_obra_os_pendencias_select on public.mao_obra_os_pendencias;
create policy mao_obra_os_pendencias_select on public.mao_obra_os_pendencias
  for select to authenticated using (true);
grant select on public.mao_obra_os_pendencias to authenticated;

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
  v_aberta record;
  v_peca record;
  v_min_lancado int;
begin
  select * into o from public.ordens_servico where id = p_os_id;
  if not found then return; end if;

  select coalesce(nullif(btrim(p.full_name), ''), 'Ordem de Serviço') into v_por_nome
    from public.profiles p where p.id = v_por;
  v_por_nome := coalesce(v_por_nome, 'Ordem de Serviço');

  -- Avisos desta OS (sobreposição etc.) são refeitos a cada gravação.
  delete from public.mao_obra_os_pendencias where os_id = o.id;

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
           coalesce(nullif(v_ult_ini, ''), '08:00'), coalesce(nullif(v_ult_fim, ''), '18:18'),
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
        -- Atividade da ficha ainda em andamento (sem fim) que começou antes deste trecho: o
        -- mecânico saiu dela para fazer a OS, então ela termina onde a etapa começa.
        for v_aberta in
          update public.apontamentos_mao_obra a
             set hora_fim = public.mao_obra_min_hhmm(v_seg.s),
                 tempo_gasto_minutos = v_seg.s - public.mao_obra_hhmm_min(a.hora_inicio),
                 atualizado_em = now()
           where a.jornada_id = v_ficha_id
             and a.id <> all(v_cand)
             and public.mao_obra_hhmm_min(a.hora_inicio) is not null
             and public.mao_obra_hhmm_min(a.hora_fim) is null
             and public.mao_obra_hhmm_min(a.hora_inicio) < v_seg.s
          returning a.hora_inicio, a.tipo_atividade
        loop
          insert into public.mao_obra_os_pendencias (os_id, etapa, mecanico, mensagem)
            values (o.id, ord, v_nome, format('Atividade em andamento desde %s (%s) foi encerrada às %s, início desta etapa.',
                    v_aberta.hora_inicio, coalesce(v_aberta.tipo_atividade, 'sem tipo'), public.mao_obra_min_hhmm(v_seg.s)));
        end loop;

        -- Não lança hora em dobro: só entra o horário livre do trecho (o que já está apontado em
        -- outra atividade da ficha fica de fora, o resto entra).
        v_min_lancado := 0;
        for v_peca in
          select lower(r) as s, upper(r) as f
          from unnest(
            int4multirange(int4range(v_seg.s, v_seg.f)) - coalesce((
              select range_agg(int4range(x.ini, x.fim))
              from (
                select public.mao_obra_hhmm_min(a.hora_inicio) as ini,
                       case when public.mao_obra_hhmm_min(a.hora_fim) is null then 1440 * 3
                            when public.mao_obra_hhmm_min(a.hora_fim) <= public.mao_obra_hhmm_min(a.hora_inicio) then public.mao_obra_hhmm_min(a.hora_fim) + 1440
                            else public.mao_obra_hhmm_min(a.hora_fim) end as fim
                from public.apontamentos_mao_obra a
                where a.jornada_id = v_ficha_id
                  and a.id <> all(v_cand)
                  and public.mao_obra_hhmm_min(a.hora_inicio) is not null
              ) x
              where x.fim > x.ini
            ), '{}'::int4multirange)
          ) r
          where upper(r) > lower(r)
          order by lower(r)
        loop
          exit when v_seg_idx >= 50;
          v_id := v_cand[v_seg_idx + 1];
          v_seg_idx := v_seg_idx + 1;

          insert into public.apontamentos_mao_obra as a
            (id, jornada_id, tipo_atividade, produtivo, placa, descricao, hora_inicio, hora_fim,
             tempo_gasto_minutos, registrado_por, registrado_por_nome, apontamento_codigo,
             os_id, numero_os, modulo, frente_trabalho, fora_modulo, tipo_manutencao, origem)
          values
            (v_id, v_ficha_id, v_tipo, true, o.placa, nullif(btrim(e ->> 'descricao'), ''),
             public.mao_obra_min_hhmm(v_peca.s), public.mao_obra_min_hhmm(v_peca.f),
             v_peca.f - v_peca.s, v_por, v_por_nome, v_codigo,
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
          v_min_lancado := v_min_lancado + (v_peca.f - v_peca.s);
        end loop;

        if v_min_lancado < v_seg.f - v_seg.s then
          raise warning 'mao_obra_sync_os: % etapa % trecho %-% sobrepõe atividade da ficha; lançado só o livre (% min)',
            o.numero_os, ord, public.mao_obra_min_hhmm(v_seg.s), public.mao_obra_min_hhmm(v_seg.f), v_min_lancado;
          insert into public.mao_obra_os_pendencias (os_id, etapa, mecanico, mensagem)
            values (o.id, ord, v_nome, case when v_min_lancado = 0
              then format('%s–%s já está apontado em outra atividade da ficha; esta etapa não entrou (evita hora em dobro).',
                          public.mao_obra_min_hhmm(v_seg.s), public.mao_obra_min_hhmm(v_seg.f))
              else format('%s–%s: parte já estava apontada em outra atividade da ficha; entrou só o horário livre (%s min de %s).',
                          public.mao_obra_min_hhmm(v_seg.s), public.mao_obra_min_hhmm(v_seg.f), v_min_lancado, v_seg.f - v_seg.s) end);
        end if;
      end loop;
    exception when others then
      -- Etapa com problema (ex.: atividade dela já está numa ficha finalizada): fica como está.
      v_preserve := v_preserve || v_cand;
      raise warning 'mao_obra_sync_os: % etapa % não sincronizada (%)', o.numero_os, ord, sqlerrm;
      insert into public.mao_obra_os_pendencias (os_id, etapa, mecanico, mensagem)
        values (o.id, ord, v_nome, 'Etapa não entrou na ficha de mão de obra: ' || sqlerrm);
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

-- Totais de uma lista de fichas (mesma regra do app e de mao_obra_sync_os).
create or replace function public.mao_obra_recalcula_totais(p_ids uuid[])
returns void
language sql
security definer
set search_path to 'public'
as $$
  update public.fichas_mao_obra f set
    tempo_total_horas = round(s.tot / 60.0, 2),
    tempo_produtivo_horas = round(s.prod / 60.0, 2),
    tempo_ocioso_horas = round((s.tot - s.prod) / 60.0, 2),
    updated_at = now()
  from (
    select j.id,
           coalesce(sum(coalesce(a.tempo_gasto_minutos, 0)), 0) as tot,
           coalesce(sum(case when a.produtivo then coalesce(a.tempo_gasto_minutos, 0) else 0 end), 0) as prod
    from (select distinct u.id from unnest(p_ids) as u(id) where u.id is not null) as j
    left join public.apontamentos_mao_obra a on a.jornada_id = j.id
    group by j.id
  ) s
  where f.id = s.id
    and (f.tempo_total_horas, f.tempo_produtivo_horas, f.tempo_ocioso_horas)
        is distinct from (round(s.tot / 60.0, 2), round(s.prod / 60.0, 2), round((s.tot - s.prod) / 60.0, 2));
$$;

-- OS excluída: sai da ficha o que ela gerou. Nunca impede a exclusão da OS.
create or replace function public.trg_os_exclui_mao_obra()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_fichas uuid[];
  v_prev text := coalesce(current_setting('eunaman.mao_obra_os', true), '');
begin
  begin
    perform set_config('eunaman.mao_obra_os', '1', true);
    with removidas as (
      delete from public.apontamentos_mao_obra a
      where a.os_id = old.id and a.origem = 'OS'
      returning a.jornada_id
    )
    select array_agg(distinct jornada_id) into v_fichas from removidas;

    if v_fichas is not null then
      -- Ficha automática que ficou sem nada (e não foi finalizada por ninguém) não tem razão de existir.
      delete from public.fichas_mao_obra f
      where f.id = any(v_fichas)
        and coalesce(f.observacoes, '') like 'Ficha gerada automaticamente pela %'
        and f.status is distinct from 'Finalizado'
        and not exists (select 1 from public.apontamentos_mao_obra a where a.jornada_id = f.id);
      perform public.mao_obra_recalcula_totais(v_fichas);
    end if;
    perform set_config('eunaman.mao_obra_os', v_prev, true);
  exception when others then
    perform set_config('eunaman.mao_obra_os', v_prev, true);
    raise warning 'trg_os_exclui_mao_obra: % (%); OS excluída normalmente', old.numero_os, sqlerrm;
  end;
  return old;
end;
$$;

drop trigger if exists a_os_exclui_mao_obra on public.ordens_servico;
create trigger a_os_exclui_mao_obra
  before delete on public.ordens_servico
  for each row execute function public.trg_os_exclui_mao_obra();

-- Matrícula nas fichas sem matrícula, só quando o nome bate exatamente com UM colaborador.
do $$
begin
  perform set_config('eunaman.mao_obra_os', '1', true);
  update public.fichas_mao_obra f
     set mecanico_matricula = c.matricula::text
    from (
      select upper(btrim(nome)) as nome_u, min(matricula::text) as matricula
      from public.colaboradores
      where coalesce(matricula::text, '') <> ''
      group by upper(btrim(nome))
      having count(distinct matricula::text) = 1
    ) c
   where coalesce(btrim(f.mecanico_matricula), '') = ''
     and upper(btrim(f.mecanico_nome)) = c.nome_u;
  perform set_config('eunaman.mao_obra_os', '', true);
end $$;
