-- ============================================================================
-- NOTIFICAÇÕES EM TODOS OS MÓDULOS (criação, alteração e exclusão)
-- ============================================================================
-- Complementa 20261207000000_central_notificacoes.sql (OS, Backlog e Horímetro, que
-- têm mensagens próprias). Aqui um gatilho GENÉRICO cobre as demais tabelas de
-- lançamento e as exclusões das três acima. Vale para site e app: dispara quando o
-- registro chega ao servidor, inclusive os que vieram da fila offline.
--
-- Argumentos do gatilho: (módulo/aba, nome do lançamento, [coluna do registro pai]).
-- Com coluna pai (ex.: itens de uma ficha), vários itens gravados no mesmo minuto
-- viram uma notificação só, apontando para a ficha.
--
-- Ruído evitado:
--  * alterações feitas por OUTRO gatilho (pg_trigger_depth() > 1) não notificam;
--  * colunas de controle (updated_at, atualizado_em...) não contam como alteração;
--  * rajadas: a partir do 4º registro da mesma tabela/ação/pessoa no mesmo minuto
--    (importação, fila offline), vira um aviso único "lançamentos em lote".
-- ============================================================================

create table if not exists public.notif_rajadas (
  chave text primary key,
  n int not null default 0,
  criado_em timestamptz not null default now()
);
alter table public.notif_rajadas enable row level security; -- só as funções (security definer) usam

create or replace function public.notif_data_br(v text)
returns text language sql immutable as $$
  select case when v ~ '^\d{4}-\d{2}-\d{2}' then substr(v, 9, 2) || '/' || substr(v, 6, 2) || '/' || substr(v, 1, 4) end
$$;

create or replace function public.trg_notif_generico()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_modulo text := tg_argv[0];
  v_rotulo text := tg_argv[1];
  v_col_pai text := nullif(tg_argv[2], '');
  v_linha jsonb := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
  v_antes jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) else null end;
  v_ignorar text[] := array['updated_at','atualizado_em','ultima_atualizacao','created_at','criado_em',
    'fotos','fotos_antes','fotos_depois','evidencias','anexo_url','assinatura_url','foto_url','foto_ponto'];
  v_id text;
  v_pai text;
  v_placa text;
  v_pessoa text;
  v_assunto text;
  v_data text;
  v_acao text;
  v_titulo text;
  v_msg text;
  v_ator uuid := auth.uid();
  v_rajada text;
  v_n int;
  v_link text;
begin
  if pg_trigger_depth() > 1 then return null; end if;
  if tg_op = 'UPDATE' and (v_linha - v_ignorar) is not distinct from (v_antes - v_ignorar) then return null; end if;

  v_id := v_linha->>'id';
  v_pai := case when v_col_pai is not null then v_linha->>v_col_pai end;

  v_placa := nullif(trim(coalesce(v_linha->>'placa', v_linha->>'frota', '')), '');
  if v_placa is null and v_linha ? 'equipamento_id' and nullif(v_linha->>'equipamento_id', '') is not null then
    begin
      select placa into v_placa from equipamentos where id = (v_linha->>'equipamento_id')::uuid;
    exception when others then v_placa := null;
    end;
  end if;

  v_pessoa := nullif(trim(coalesce(v_linha->>'mecanico_nome', v_linha->>'colaborador', v_linha->>'motorista',
    v_linha->>'motorista_nome', v_linha->>'mecanico_responsavel', v_linha->>'responsavel_execucao',
    v_linha->>'afiador', v_linha->>'nome', v_linha->>'nome_fantasia', '')), '');
  v_assunto := nullif(trim(coalesce(v_linha->>'numero_ficha', v_linha->>'numero_os', v_linha->>'tipo_checklist',
    v_linha->>'tipo_programacao', v_linha->>'tipo_manutencao', v_linha->>'condicao', v_linha->>'modelo',
    v_linha->>'material', v_linha->>'descricao', v_linha->>'tipo', v_linha->>'valor', v_linha->>'status', '')), '');
  v_data := notif_data_br(coalesce(v_linha->>'data_inspecao', v_linha->>'data_checklist', v_linha->>'data_jornada',
    v_linha->>'data_registro', v_linha->>'data_troca', v_linha->>'data_programada', v_linha->>'data_vencimento',
    v_linha->>'data_referencia', v_linha->>'data'));

  v_acao := case tg_op when 'INSERT' then 'novo' when 'UPDATE' then 'edit' else 'del' end;
  v_titulo := case
    when v_col_pai is not null then 'Lançamento atualizado · ' || v_rotulo
    when tg_op = 'INSERT' then 'Novo lançamento · ' || v_rotulo
    when tg_op = 'UPDATE' then 'Lançamento alterado · ' || v_rotulo
    else 'Lançamento excluído · ' || v_rotulo end;
  v_msg := coalesce(nullif(concat_ws(' · ', left(v_assunto, 90), left(v_pessoa, 60), v_data), ''), v_rotulo);
  v_link := v_modulo || case when tg_op <> 'DELETE' and v_modulo in ('/os', '/backlog') then '?abrir=' || coalesce(v_pai, v_id) else '' end;

  -- Rajada: conta quantos eventos desta tabela/ação/pessoa já saíram neste minuto.
  v_rajada := tg_table_name || ':' || v_acao || ':' || coalesce(v_ator::text, 'sistema') || ':' || notif_minuto();
  insert into notif_rajadas as r (chave, n) values (v_rajada, 1)
    on conflict (chave) do update set n = r.n + 1
    returning n into v_n;
  if random() < 0.02 then delete from notif_rajadas where criado_em < now() - interval '15 minutes'; end if;

  if v_col_pai is not null then
    -- Itens de uma ficha: um aviso por ficha por minuto.
    perform notificar_evento(v_modulo, 'generico_itens', tg_table_name || ':' || coalesce(v_pai, v_id) || ':itens:' || notif_minuto(),
      v_titulo, v_msg, v_link, coalesce(v_pai, v_id), v_placa,
      jsonb_build_object('tabela', tg_table_name, 'acao', v_acao, 'ator_nome',
        coalesce(v_linha->>'registrado_por_nome', v_linha->>'criado_por_nome')));
  elsif v_n > 3 then
    perform notificar_evento(v_modulo, 'generico_lote', 'lote:' || v_rajada,
      case tg_op when 'INSERT' then 'Lançamentos em lote · ' when 'UPDATE' then 'Alterações em lote · ' else 'Exclusões em lote · ' end || v_rotulo,
      'Vários registros gravados no mesmo minuto', v_modulo, null, null,
      jsonb_build_object('tabela', tg_table_name, 'acao', v_acao));
  else
    perform notificar_evento(v_modulo, 'generico_' || v_acao,
      tg_table_name || ':' || v_id || ':' || v_acao || case when tg_op = 'UPDATE' then ':' || notif_minuto() else '' end,
      v_titulo, v_msg, v_link, v_id, v_placa,
      jsonb_build_object('tabela', tg_table_name, 'acao', v_acao, 'ator_nome',
        coalesce(v_linha->>'registrado_por_nome', v_linha->>'criado_por_nome', v_linha->>'atualizado_por_nome',
                 v_linha->>'created_by_nome', v_linha->>'atualizado_por_nome')));
  end if;
  return null;
exception when others then
  raise warning 'trg_notif_generico(%): %', tg_table_name, sqlerrm;
  return null;
end $$;

-- ─── Aplicação nas tabelas ──────────────────────────────────────────────────
do $$
declare
  r record;
begin
  for r in
    select * from (values
      -- tabela, módulo, rótulo, coluna pai, operações
      ('inspecoes_pneus',               '/pneus',                  'Boletim de Pneus',          null,       'insert or update or delete'),
      ('fichas_mao_obra',               '/mao-de-obra',            'Mão de Obra',               null,       'insert or update or delete'),
      ('apontamentos_mao_obra',         '/mao-de-obra',            'Mão de Obra',               'jornada_id','insert or update or delete'),
      ('mao_obra_catalogos',            '/mao-de-obra',            'Catálogos da Mão de Obra',  null,       'insert or update or delete'),
      ('mao_obra_apontamentos_catalogo','/mao-de-obra',            'Catálogos da Mão de Obra',  null,       'insert or update or delete'),
      ('checklists_mecanicos',          '/checklist-mecanicos',    'Checklist Mecânicos',       null,       'insert or update or delete'),
      ('programacao_mecanica_execucoes','/programacao-mecanica',   'Programação Mecânica',      null,       'insert or update or delete'),
      ('prev_prog_semanal',             '/programacao-preventiva', 'Prog. Preventiva',          null,       'insert or update or delete'),
      ('prev_provisionamento',          '/programacao-preventiva', 'Prog. Preventiva',          null,       'insert or update or delete'),
      ('equipamentos',                  '/base-frotas',            'Base de Frotas',            null,       'insert or update or delete'),
      ('colaboradores',                 '/base-frotas',            'Colaboradores',             null,       'insert or update or delete'),
      ('escala_frota',                  '/base-frotas',            'Escala da Frota',           null,       'insert or update or delete'),
      ('calendario_suzano',             '/calendario',             'Calendário Suzano',         null,       'insert or update or delete'),
      ('lavagens',                      '/lavagens',               'Controle de Lavagens',      null,       'insert or update or delete'),
      ('fichas_lubrificacao',           '/lubrificacao',           'Lubrificação',              null,       'insert or update or delete'),
      ('fichas_captacao',               '/captacao',               'Captação de Água',          null,       'insert or update or delete'),
      ('lancamentos_captacao',          '/captacao',               'Captação de Água',          'ficha_id', 'insert or update or delete'),
      ('docs_civ_cipp',                 '/documentos',             'Documentos (CIV/CIPP)',     null,       'insert or update or delete'),
      ('docs_crlve_leve',               '/documentos',             'Documentos (CRLV-e leve)',  null,       'insert or update or delete'),
      ('docs_crlve_pesados',            '/documentos',             'Documentos (CRLV-e pesado)',null,       'insert or update or delete'),
      ('docs_laudo_eletromecanico',     '/documentos',             'Documentos (laudo eletromecânico)', null, 'insert or update or delete'),
      ('docs_laudo_implemento',         '/documentos',             'Documentos (laudo implemento)', null,   'insert or update or delete'),
      ('docs_tacografo',                '/documentos',             'Documentos (tacógrafo)',    null,       'insert or update or delete'),
      ('controladoria_frota',           '/controladoria-frota',    'Controladoria de Gestão',   null,       'insert or update or delete'),
      ('checklist_frota',               '/checklist-frota',        'Checklist de Frota',        null,       'insert or update or delete'),
      ('checklist_quinzenal_registros', '/checklist-frota',        'Checklist Quinzenal',       null,       'insert or update or delete'),
      ('controle_filtros_implemento',   '/controle-filtros',       'Controle de Filtros',       null,       'insert or update or delete'),
      ('controle_baterias',             '/controle-baterias',      'Controle de Baterias',      null,       'insert or update or delete'),
      ('custos_manutencao',             '/custos',                 'Controle de Custos',        null,       'insert or update or delete'),
      ('custos_fornecedores',           '/custos',                 'Fornecedores',              null,       'insert or update or delete'),
      ('custos_parcelas',               '/custos',                 'Controle de Custos',        'custo_id', 'insert or update or delete'),
      ('insumos_fichas_abastecimento',  '/insumos',                'Ficha de Abastecimento',    null,       'insert or update or delete'),
      ('insumos_abastecimento_linhas',  '/insumos',                'Ficha de Abastecimento',    'ficha_id', 'insert or update or delete'),
      ('insumos_ficha_insumos',         '/insumos',                'Ficha de Abastecimento',    'ficha_id', 'insert or update or delete'),
      ('insumos_fichas_recarga',        '/insumos',                'Ficha de Recarga',          null,       'insert or update or delete'),
      ('insumos_recarga_itens',         '/insumos',                'Ficha de Recarga',          'recarga_id','insert or update or delete'),
      ('insumos_skid_movimentos',       '/insumos',                'Movimento de Skid',         null,       'insert or update or delete'),
      ('insumos_skid_regua_medicoes',   '/insumos',                'Medição de Régua',          null,       'insert or update or delete'),
      ('insumos_maquinas_suzano',       '/insumos',                'Máquinas Suzano',           null,       'insert or update or delete'),
      ('insumos_materiais',             '/insumos',                'Materiais de Insumos',      null,       'insert or update or delete'),
      ('insumos_modulos',               '/insumos',                'Módulos de Insumos',        null,       'insert or update or delete'),
      ('backlog_delete_requests',       '/backlog',                'Pedido de exclusão de backlog', null,   'insert or update'),
      -- Exclusões das tabelas que já têm gatilho próprio para criação/alteração:
      ('ordens_servico',                '/os',                     'Ordem de Serviço',          null,       'delete'),
      ('backlog',                       '/backlog',                'Backlog',                   null,       'delete'),
      ('historico_horimetros',          '/preventivas',            'Horímetro e KM',            null,       'delete')
    ) as t(tabela, modulo, rotulo, pai, ops)
  loop
    if to_regclass('public.' || r.tabela) is null then continue; end if;
    execute format('drop trigger if exists trg_notif_generico on public.%I', r.tabela);
    execute format(
      'create trigger trg_notif_generico after %s on public.%I for each row execute function public.trg_notif_generico(%L, %L, %L)',
      r.ops, r.tabela, r.modulo, r.rotulo, coalesce(r.pai, ''));
  end loop;
end $$;
