-- Mão de Obra: duas fichas MANUAIS do mesmo mecânico no mesmo dia viram uma só.
--
-- Até aqui (20261215010000) o banco só juntava a ficha AUTOMÁTICA (gerada pela OS) na ficha
-- do mecânico. Duas fichas manuais do mesmo dia ficavam separadas. Acontece quando dois
-- celulares sem internet abrem a ficha do mesmo mecânico (cada um não enxerga a do outro):
-- casos reais em 11/12 e 18/09, com atividades sobrepostas e horas contadas em dobro.
--
-- Regra nova (só na INSERÇÃO de uma ficha manual, ou seja, quando ela sobe pela primeira vez):
--   * Se o mesmo mecânico (matrícula ou nome) já tem outra ficha manual NÃO finalizada no
--     mesmo dia, a ficha que está chegando é juntada na que já existe (a mais antiga fica).
--   * As atividades dela são movidas, a troca fica registrada em mao_obra_fichas_juntadas
--     e os reenvios da fila offline (ficha ou atividades com o id antigo) são redirecionados
--     pelos gatilhos que já existem (a_mao_obra_redireciona_juntada / primeiro bloco abaixo).
--   * Ficha existente FINALIZADA não recebe junção (fica como estava: a gestão decide).
-- Nada é apagado sem destino: só a ficha "casca" que chegou depois some, com as atividades
-- já movidas. Fichas duplicadas gravadas antes desta migration NÃO são mexidas.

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
  v_alvo uuid;
  v_alvo_num text;
  v_auto constant text := 'Ficha gerada automaticamente pela %';
  -- Pode rodar dentro da geração automática da OS (ficha automática nova): devolve o sinal como estava.
  v_prev text := coalesce(current_setting('eunaman.mao_obra_os', true), '');
begin
  begin
    perform set_config('eunaman.mao_obra_os', '1', true);

    -- Ficha já juntada voltando pela fila offline: as atividades dela vão para a ficha que
    -- ficou e ela some de novo.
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

      -- NOVO: outra ficha MANUAL do mesmo mecânico no mesmo dia, ainda aberta, já existe.
      -- A que está chegando é juntada nela (a mais antiga fica).
      select f.id, f.numero_ficha into v_alvo, v_alvo_num
      from public.fichas_mao_obra f
      where f.id <> new.id
        and f.data_jornada = new.data_jornada
        and coalesce(f.observacoes, '') not like v_auto
        and coalesce(f.status, '') <> 'Finalizado'
        and ((nullif(btrim(new.mecanico_matricula), '') is not null
              and nullif(btrim(f.mecanico_matricula), '') = nullif(btrim(new.mecanico_matricula), ''))
             or upper(btrim(f.mecanico_nome)) = upper(btrim(new.mecanico_nome)))
      order by f.created_at asc nulls last, f.id
      limit 1;

      if v_alvo is not null then
        update public.apontamentos_mao_obra set jornada_id = v_alvo, atualizado_em = now() where jornada_id = new.id;
        get diagnostics v_n = row_count;
        insert into public.mao_obra_fichas_juntadas (origem_id, destino_id, numero_origem, numero_destino)
          values (new.id, v_alvo, new.numero_ficha, v_alvo_num)
          on conflict (origem_id) do update set destino_id = excluded.destino_id, numero_destino = excluded.numero_destino, juntado_em = now();
        -- Fichas automáticas que acabaram de ser juntadas nesta passam a apontar para a que ficou.
        update public.mao_obra_fichas_juntadas set destino_id = v_alvo, numero_destino = v_alvo_num where destino_id = new.id;
        delete from public.fichas_mao_obra where id = new.id;
        perform public.mao_obra_recalcula_totais(v_alvo);
        raise notice 'trg_mao_obra_ficha_unica_dia: ficha manual % juntada em % (% atividades)', new.numero_ficha, v_alvo_num, v_n;
        perform set_config('eunaman.mao_obra_os', v_prev, true);
        return null;
      end if;

      if v_movidas > 0 then
        perform public.mao_obra_recalcula_totais(new.id);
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

-- Totais da ficha a partir das atividades (mesma conta que o bloco anterior fazia inline).
create or replace function public.mao_obra_recalcula_totais(p_ficha uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_prev text := coalesce(current_setting('eunaman.mao_obra_os', true), '');
begin
  perform set_config('eunaman.mao_obra_os', '1', true);
  update public.fichas_mao_obra f set
    tempo_total_horas = round(s.tot / 60.0, 2),
    tempo_produtivo_horas = round(s.prod / 60.0, 2),
    tempo_ocioso_horas = round((s.tot - s.prod) / 60.0, 2),
    updated_at = now()
  from (
    select coalesce(sum(coalesce(a.tempo_gasto_minutos, 0)), 0) as tot,
           coalesce(sum(case when a.produtivo then coalesce(a.tempo_gasto_minutos, 0) else 0 end), 0) as prod
    from public.apontamentos_mao_obra a where a.jornada_id = p_ficha
  ) s
  where f.id = p_ficha;
  perform set_config('eunaman.mao_obra_os', v_prev, true);
end;
$$;

-- Atividade que chega (pela fila offline) numa ficha que foi juntada é redirecionada pelo
-- gatilho BEFORE a_mao_obra_redireciona_juntada. Aqui, depois de gravada, os totais da ficha
-- que recebeu são refeitos, senão ficariam só com as horas do primeiro aparelho.
create or replace function public.trg_mao_obra_totais_ficha_juntada()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.jornada_id is not null
     and exists (select 1 from public.mao_obra_fichas_juntadas j where j.destino_id = new.jornada_id) then
    begin
      perform public.mao_obra_recalcula_totais(new.jornada_id);
    exception when others then
      raise warning 'trg_mao_obra_totais_ficha_juntada: totais de % não recalculados (%)', new.jornada_id, sqlerrm;
    end;
  end if;
  return null;
end;
$$;

revoke all on function public.trg_mao_obra_ficha_unica_dia() from public, anon, authenticated;
revoke all on function public.mao_obra_recalcula_totais(uuid) from public, anon, authenticated;
revoke all on function public.trg_mao_obra_totais_ficha_juntada() from public, anon, authenticated;

drop trigger if exists y_mao_obra_totais_juntada on public.apontamentos_mao_obra;
create trigger y_mao_obra_totais_juntada
  after insert or update of jornada_id, hora_inicio, hora_fim, tempo_gasto_minutos, produtivo on public.apontamentos_mao_obra
  for each row execute function public.trg_mao_obra_totais_ficha_juntada();

comment on table public.mao_obra_fichas_juntadas is
  'Ficha juntada em outra do mesmo mecânico/dia (automática da OS, ou segunda ficha manual). Usada para redirecionar reenvios da fila offline.';
