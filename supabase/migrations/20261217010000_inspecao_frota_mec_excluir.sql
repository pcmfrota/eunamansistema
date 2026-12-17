-- Inspeção de Frota MEC: exclusão pelo administrador, desfazendo o que a inspeção gerou.
--
-- excluir_inspecao_frota_mec(id, motivo):
--   * só administrador (is_admin_user());
--   * backlogs gerados pela inspeção (respostas.*.backlog_id): apaga só os que ainda estão
--     intocados (status PENDENTE, sem OS, sem programação, sem conclusão). Os que já andaram
--     ficam e são devolvidos na resposta, pra quem excluiu decidir no Backlog;
--   * calendário (programacao_mecanica_execucoes com dados_extra.inspecao_mec_id = id):
--       - se há outra inspeção da mesma placa no mesmo dia, a marcação passa a apontar pra ela;
--       - se a marcação nasceu da própria inspeção (criada junto com ela), é apagada;
--       - se já existia antes (programada à mão), volta para "programado";
--   * tudo registrado em historico_exclusoes (cópia completa) antes de apagar, na mesma transação.

create or replace function public.excluir_inspecao_frota_mec(p_id uuid, p_motivo text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_insp public.inspecao_frota_mec%rowtype;
  v_uid uuid := auth.uid();
  v_nome text;
  v_desc text;
  v_bl record;
  v_apagados text[] := '{}';
  v_mantidos jsonb := '[]'::jsonb;
  v_pme public.programacao_mecanica_execucoes%rowtype;
  v_outra public.inspecao_frota_mec%rowtype;
  v_calendario text := 'nenhum';
begin
  if not public.is_admin_user() then
    raise exception 'Somente administrador pode excluir inspeção.' using errcode = '42501';
  end if;

  select * into v_insp from public.inspecao_frota_mec where id = p_id for update;
  if not found then
    raise exception 'Inspeção não encontrada.' using errcode = 'P0002';
  end if;

  select full_name into v_nome from public.profiles where id = v_uid;
  v_desc := 'Inspeção de Frota MEC ' || v_insp.placa || ' de ' || to_char(v_insp.data_inspecao, 'DD/MM/YYYY')
            || coalesce(' — motivo: ' || nullif(trim(p_motivo), ''), '');

  -- Backlogs gerados pela inspeção.
  for v_bl in
    select b.*
      from public.backlog b
     where b.id in (
       select (value->>'backlog_id')::uuid
         from jsonb_each(coalesce(v_insp.respostas, '{}'::jsonb))
        where value->>'r' = 'NC'
          and value->>'backlog_id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     )
  loop
    if upper(coalesce(v_bl.status, 'PENDENTE')) = 'PENDENTE'
       and nullif(trim(coalesce(v_bl.os, '')), '') is null
       and v_bl.data_programacao is null
       and v_bl.data_conclusao is null then
      insert into public.historico_exclusoes(modulo, tabela_origem, registro_id, descricao, dados, origem, excluido_por, excluido_por_nome)
      values ('Backlog', 'backlog', v_bl.id::text, 'Backlog gerado pela ' || v_desc, to_jsonb(v_bl), 'DIRETO', v_uid, v_nome);
      delete from public.backlog where id = v_bl.id;
      v_apagados := v_apagados || v_bl.id::text;
    else
      v_mantidos := v_mantidos || jsonb_build_object('id', v_bl.id, 'status', v_bl.status, 'descricao', left(coalesce(v_bl.descricao, ''), 120));
    end if;
  end loop;

  -- Marcação do calendário.
  select * into v_pme
    from public.programacao_mecanica_execucoes
   where tipo_programacao = 'inspecao'
     and dados_extra->>'inspecao_mec_id' = p_id::text
   limit 1;
  if found then
    insert into public.historico_exclusoes(modulo, tabela_origem, registro_id, descricao, dados, origem, excluido_por, excluido_por_nome)
    values ('Programação Mecânica', 'programacao_mecanica_execucoes', v_pme.id::text, 'Marcação do calendário da ' || v_desc, to_jsonb(v_pme), 'DIRETO', v_uid, v_nome);

    select * into v_outra
      from public.inspecao_frota_mec
     where id <> p_id and placa = v_insp.placa and data_inspecao = v_insp.data_inspecao
     order by created_at desc
     limit 1;
    if found then
      update public.programacao_mecanica_execucoes
         set dados_extra = coalesce(dados_extra, '{}'::jsonb)
                           || jsonb_build_object('inspecao_mec_id', v_outra.id, 'inspecao_mec_nc', v_outra.qtd_nc, 'inspecao_mec_resultado', v_outra.resultado),
             responsavel_execucao = coalesce(v_outra.mecanico, responsavel_execucao),
             updated_at = now()
       where id = v_pme.id;
      v_calendario := 'reapontado';
    elsif abs(extract(epoch from (v_pme.created_at - v_insp.created_at))) <= 10 then
      delete from public.programacao_mecanica_execucoes where id = v_pme.id;
      v_calendario := 'apagado';
    else
      update public.programacao_mecanica_execucoes
         set status = 'programado',
             data_execucao = null,
             dados_extra = coalesce(dados_extra, '{}'::jsonb) - 'inspecao_mec_id' - 'inspecao_mec_nc' - 'inspecao_mec_resultado',
             updated_at = now()
       where id = v_pme.id;
      v_calendario := 'voltou_programado';
    end if;
  end if;

  insert into public.historico_exclusoes(modulo, tabela_origem, registro_id, descricao, dados, origem, excluido_por, excluido_por_nome)
  values ('Inspeção de Frota MEC', 'inspecao_frota_mec', p_id::text, v_desc, to_jsonb(v_insp), 'DIRETO', v_uid, v_nome);
  delete from public.inspecao_frota_mec where id = p_id;

  return jsonb_build_object(
    'ok', true,
    'backlogs_apagados', to_jsonb(v_apagados),
    'backlogs_mantidos', v_mantidos,
    'calendario', v_calendario
  );
end;
$$;

revoke all on function public.excluir_inspecao_frota_mec(uuid, text) from public, anon;
grant execute on function public.excluir_inspecao_frota_mec(uuid, text) to authenticated;
