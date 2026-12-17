-- Checklist Mecânico (entrega/recebimento) no padrão da Inspeção de Frota MEC.
--
-- Formato novo (versao_checklist preenchida): respostas[item] = {r, obs, crit, fotos, backlog_id, desc};
-- pendencias = [{id, desc, crit, fotos}] (pendências extras); aceite + assinatura do mecânico.
-- Cada item NC (ou pneu F) e cada pendência extra vira um backlog PENDENTE, criado aqui pelo
-- banco, na mesma gravação. O id do backlog nasce no aparelho: reenvio pela fila offline não
-- duplica (on conflict do nothing).
--
-- Registros antigos (versao_checklist nula) não mudam e não passam pelo gatilho de backlog.
-- Só acrescenta colunas (todas opcionais) e um gatilho; nenhum dado existente é alterado.

alter table public.checklists_mecanicos
  add column if not exists versao_checklist text,
  add column if not exists equipamento_id uuid,
  add column if not exists movimento text,
  add column if not exists marca_modelo text,
  add column if not exists mecanico text,
  add column if not exists mecanico_matricula text,
  add column if not exists supervisor text,
  add column if not exists hora_inicio text,
  add column if not exists hora_fim text,
  add column if not exists total_itens integer,
  add column if not exists qtd_conforme integer,
  add column if not exists qtd_nc integer,
  add column if not exists qtd_na integer,
  add column if not exists qtd_backlogs integer,
  add column if not exists pendencias jsonb not null default '[]'::jsonb,
  add column if not exists assinatura_mecanico text,
  add column if not exists concordou_em timestamptz,
  add column if not exists criado_por_nome text,
  add column if not exists filial_id text;

create or replace function public.trg_checklist_mecanico_backlogs()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_placa text := upper(trim(new.placa));
  v_eq_id uuid;
  v_modulo text;
  v_area text;
  v_item record;
  v_bid text;
  v_fotos text[];
  v_desc text;
  v_obs text := 'Gerado pelo Checklist Mecânico ' || coalesce(new.tipo_caminhao, '') || ' de ' || to_char(new.data_checklist, 'DD/MM/YYYY');
begin
  if new.versao_checklist is null then
    return null;
  end if;

  select e.id, e.modulo, e.area into v_eq_id, v_modulo, v_area
    from public.equipamentos e where e.id = new.equipamento_id;
  if v_eq_id is null then
    select e.id, e.modulo, e.area into v_eq_id, v_modulo, v_area
      from public.equipamentos e where upper(trim(e.placa)) = v_placa
      order by (upper(coalesce(e.status, '')) = 'INATIVO'), e.id limit 1;
  end if;

  -- 1. Itens não conformes (e pneus em fim de vida)
  for v_item in select key, value from jsonb_each(coalesce(new.respostas, '{}'::jsonb)) loop
    continue when jsonb_typeof(v_item.value) <> 'object' or coalesce(v_item.value->>'r', '') not in ('NC', 'F');
    v_bid := v_item.value->>'backlog_id';
    continue when v_bid is null or v_bid !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
    v_fotos := array(
      select x from jsonb_array_elements_text(
        case when jsonb_typeof(v_item.value->'fotos') = 'array' then v_item.value->'fotos' else '[]'::jsonb end
      ) x where coalesce(x, '') <> ''
    );
    v_desc := coalesce(nullif(trim(v_item.value->>'desc'), ''), 'CHECKLIST MECÂNICO - item ' || v_item.key);
    insert into public.backlog (
      id, equipamento_id, data_evidencia, frota, modulo, campo_base, descricao, criticidade, origem, tag, tipo,
      colaborador, status, evidencia_imagens, complemento_pendente, lancado_por, filial_id, observacao
    ) values (
      v_bid::uuid, v_eq_id, new.data_checklist, v_placa, coalesce(v_modulo, new.local, ''), coalesce(v_area, ''), v_desc,
      case when v_item.value->>'crit' = 'A' then 'A' else 'B' end, 'Checklist Mecânico', new.tipo_caminhao, 'CHECKLIST',
      new.mecanico, 'PENDENTE', v_fotos, true, new.criado_por, coalesce(new.filial_id, 'MATRIZ'),
      v_obs || ' (item ' || v_item.key || ').'
    )
    on conflict (id) do nothing;
  end loop;

  -- 2. Pendências extras
  for v_item in select value from jsonb_array_elements(
      case when jsonb_typeof(new.pendencias) = 'array' then new.pendencias else '[]'::jsonb end) loop
    continue when jsonb_typeof(v_item.value) <> 'object';
    v_bid := v_item.value->>'id';
    continue when v_bid is null or v_bid !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
    continue when coalesce(trim(v_item.value->>'desc'), '') = '';
    v_fotos := array(
      select x from jsonb_array_elements_text(
        case when jsonb_typeof(v_item.value->'fotos') = 'array' then v_item.value->'fotos' else '[]'::jsonb end
      ) x where coalesce(x, '') <> ''
    );
    insert into public.backlog (
      id, equipamento_id, data_evidencia, frota, modulo, campo_base, descricao, criticidade, origem, tag, tipo,
      colaborador, status, evidencia_imagens, complemento_pendente, lancado_por, filial_id, observacao
    ) values (
      v_bid::uuid, v_eq_id, new.data_checklist, v_placa, coalesce(v_modulo, new.local, ''), coalesce(v_area, ''),
      'CHECKLIST MECÂNICO ' || upper(coalesce(new.tipo_caminhao, '')) || ' - PENDÊNCIA | ' || trim(v_item.value->>'desc'),
      case when v_item.value->>'crit' = 'A' then 'A' else 'B' end, 'Checklist Mecânico', new.tipo_caminhao, 'CHECKLIST',
      new.mecanico, 'PENDENTE', v_fotos, true, new.criado_por, coalesce(new.filial_id, 'MATRIZ'),
      v_obs || ' (pendência adicional).'
    )
    on conflict (id) do nothing;
  end loop;

  return null;
end;
$$;

drop trigger if exists z_checklist_mecanico_backlogs on public.checklists_mecanicos;
create trigger z_checklist_mecanico_backlogs
  after insert on public.checklists_mecanicos
  for each row execute function public.trg_checklist_mecanico_backlogs();
