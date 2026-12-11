-- Mão de Obra: apontamento finalizado fica travado também no banco.
--
-- Depois de finalizado (assinado), a ficha e as atividades dela só podem ser alteradas por
-- gestão (admin, pcm, supervisor_manutencao, via mao_obra_ve_todos()), que é quem reabre.
--
-- Compatível com o offline: a fila de sincronização reenvia o mesmo registro (às vezes depois
-- de já ter sido gravado online). Reenvio idêntico é aceito; só mudança real é recusada.
-- Por isso a comparação ignora carimbos que o servidor regrava a cada envio.

create or replace function public.trg_mao_obra_trava_ficha_finalizada()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if old.status is distinct from 'Finalizado' or public.mao_obra_ve_todos() then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if tg_op = 'UPDATE'
     and (to_jsonb(new) - 'updated_at') = (to_jsonb(old) - 'updated_at') then
    return new; -- reenvio idêntico da fila offline
  end if;
  raise exception 'Permissão negada: apontamento % finalizado. Alterações só após reabertura pela gestão (admin/PCM).', old.numero_ficha
    using errcode = 'P0001';
end;
$$;

drop trigger if exists b_mao_obra_trava_finalizada on public.fichas_mao_obra;
create trigger b_mao_obra_trava_finalizada
  before update or delete on public.fichas_mao_obra
  for each row execute function public.trg_mao_obra_trava_ficha_finalizada();

create or replace function public.trg_mao_obra_trava_atividade_finalizada()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_jornada uuid;
  v_status text;
  v_numero text;
  v_ign text[] := array['atualizado_em', 'registrado_por', 'registrado_por_nome'];
begin
  if public.mao_obra_ve_todos() then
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
$$;

drop trigger if exists b_mao_obra_trava_finalizada on public.apontamentos_mao_obra;
create trigger b_mao_obra_trava_finalizada
  before insert or update or delete on public.apontamentos_mao_obra
  for each row execute function public.trg_mao_obra_trava_atividade_finalizada();

-- Observação: a mensagem começa com "Permissão negada" de propósito. A fila offline
-- (isRetryableError em lib/offline-actions.ts e field-app/src/compat/offline-actions.ts)
-- trata "negada" como erro permanente: marca só aquele item como falho e continua
-- sincronizando o resto, em vez de repetir para sempre e travar a fila de todos os módulos.
