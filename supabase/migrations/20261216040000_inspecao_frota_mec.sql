-- Inspeção de Frota MEC: checklist de inspeção de campo (quinzenal) da frota pesada, lançado
-- pelo app do celular. Conteúdo dos itens em lib/inspecaoFrotaMec.ts.
--
-- Integrações feitas AQUI no banco (e não no aparelho), pra valer igual online e offline:
-- a inspeção chega numa gravação só (fila offline inclusive) e este gatilho, na mesma
-- transação, faz o resto. Se qualquer parte falhar, nada é gravado e o app avisa.
--   1. Calendário da Programação Mecânica (aba Inspeção da Frota): marca a placa como
--      "executado" no dia da inspeção (programacao_mecanica_execucoes, tipo 'inspecao').
--      Se o dia já tinha lançamento, só completa o que estiver vazio.
--   2. Backlog: cada item Não Conforme vira um backlog (origem MVE, "a completar" pelo PCM),
--      com a foto e a descrição do mecânico. O id do backlog vem do aparelho
--      (respostas.<item>.backlog_id): reenviar a mesma inspeção não duplica.
-- Nada existente é alterado: só tabela, funções e gatilho novos.

create table if not exists public.inspecao_frota_mec (
  id uuid primary key default gen_random_uuid(),
  placa text not null,
  equipamento_id uuid references public.equipamentos(id) on delete set null,
  tipo_checklist text not null check (tipo_checklist in ('multifuncional', 'munck', 'pipa', 'comboio', 'skid')),
  versao_checklist text,
  data_inspecao date not null,
  hora_inicio text,
  hora_fim text,
  frota_prefixo text,
  numero_os text,
  km_inicial numeric,
  km_final numeric,
  horimetro numeric,
  motorista text,
  mecanico text,
  mecanico_matricula text,
  turno text,
  respostas jsonb not null default '{}'::jsonb,
  total_itens integer not null default 0,
  qtd_conforme integer not null default 0,
  qtd_nc integer not null default 0,
  qtd_na integer not null default 0,
  resultado text check (resultado is null or resultado in ('aprovado', 'com_pendencia', 'reprovado')),
  veiculo_liberado boolean,
  prioridade_nc text check (prioridade_nc is null or prioridade_nc in ('baixa', 'media', 'alta', 'critica')),
  servico_executado text,
  pecas_utilizadas text,
  pendencias_retorno text,
  data_prevista date,
  observacoes text,
  supervisor text,
  criado_por uuid default auth.uid() references auth.users(id) on delete set null,
  criado_por_nome text,
  filial_id text default 'MATRIZ',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists inspecao_frota_mec_placa_data_idx on public.inspecao_frota_mec (placa, data_inspecao desc);
create index if not exists inspecao_frota_mec_data_idx on public.inspecao_frota_mec (data_inspecao desc);

comment on table public.inspecao_frota_mec is
  'Inspeção de Frota MEC (checklist quinzenal de campo). Gatilho z_inspecao_frota_mec_integra marca o calendário da Programação Mecânica e gera um backlog (origem MVE) por item NC.';

alter table public.inspecao_frota_mec enable row level security;

drop policy if exists inspecao_frota_mec_select on public.inspecao_frota_mec;
create policy inspecao_frota_mec_select on public.inspecao_frota_mec
  for select to authenticated
  using (public.user_has_module('/inspecao-frota-mec') or public.user_has_module('/programacao-mecanica'));

drop policy if exists inspecao_frota_mec_insert on public.inspecao_frota_mec;
create policy inspecao_frota_mec_insert on public.inspecao_frota_mec
  for insert to authenticated
  with check (public.user_has_module('/inspecao-frota-mec'));

-- Inspeção lançada não é editada pelo app; correção e exclusão só pelo administrador.
drop policy if exists inspecao_frota_mec_admin_update on public.inspecao_frota_mec;
create policy inspecao_frota_mec_admin_update on public.inspecao_frota_mec
  for update to authenticated
  using (public.is_admin_user()) with check (public.is_admin_user());

drop policy if exists inspecao_frota_mec_admin_delete on public.inspecao_frota_mec;
create policy inspecao_frota_mec_admin_delete on public.inspecao_frota_mec
  for delete to authenticated
  using (public.is_admin_user());

grant select, insert, update, delete on public.inspecao_frota_mec to authenticated;

-- Placa sempre em maiúsculas e sem espaços nas pontas (mesma grafia do calendário e do backlog).
create or replace function public.trg_inspecao_frota_mec_normaliza()
returns trigger
language plpgsql
as $$
begin
  new.placa := upper(trim(new.placa));
  if tg_op = 'UPDATE' then new.updated_at := now(); end if;
  return new;
end;
$$;

drop trigger if exists a_inspecao_frota_mec_normaliza on public.inspecao_frota_mec;
create trigger a_inspecao_frota_mec_normaliza
  before insert or update on public.inspecao_frota_mec
  for each row execute function public.trg_inspecao_frota_mec_normaliza();

-- ── Gatilho de integração ───────────────────────────────────────────────────
create or replace function public.trg_inspecao_frota_mec_integra()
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
begin
  select e.id, e.modulo, e.area into v_eq_id, v_modulo, v_area
    from public.equipamentos e where e.id = new.equipamento_id;
  if v_eq_id is null then
    select e.id, e.modulo, e.area into v_eq_id, v_modulo, v_area
      from public.equipamentos e where upper(trim(e.placa)) = v_placa
      order by (upper(coalesce(e.status, '')) = 'INATIVO'), e.id limit 1;
  end if;

  -- 1. Calendário da Programação Mecânica (aba Inspeção da Frota)
  insert into public.programacao_mecanica_execucoes as pme (
    equipamento_id, placa, tipo_programacao, periodicidade, data_programada, data_execucao, status,
    km, horimetro, responsavel_execucao, observacoes, fotos, dados_extra, criado_por, criado_por_nome, filial_id
  ) values (
    v_eq_id, v_placa, 'inspecao', 'quinzenal', new.data_inspecao, now(), 'executado',
    coalesce(new.km_final, new.km_inicial), new.horimetro, new.mecanico,
    'Inspeção de Frota MEC: ' || new.qtd_nc || ' item(ns) não conforme(s).',
    '[]'::jsonb,
    jsonb_build_object('inspecao_mec_id', new.id, 'inspecao_mec_nc', new.qtd_nc, 'inspecao_mec_resultado', new.resultado),
    new.criado_por, new.criado_por_nome, coalesce(new.filial_id, 'MATRIZ')
  )
  on conflict (placa, tipo_programacao, data_programada) do update set
    status = 'executado',
    data_execucao = coalesce(pme.data_execucao, excluded.data_execucao),
    equipamento_id = coalesce(pme.equipamento_id, excluded.equipamento_id),
    km = coalesce(pme.km, excluded.km),
    horimetro = coalesce(pme.horimetro, excluded.horimetro),
    responsavel_execucao = coalesce(nullif(trim(pme.responsavel_execucao), ''), excluded.responsavel_execucao),
    observacoes = coalesce(nullif(trim(pme.observacoes), ''), excluded.observacoes),
    dados_extra = coalesce(pme.dados_extra, '{}'::jsonb) || excluded.dados_extra,
    updated_at = now();

  -- 2. Um backlog por item Não Conforme
  for v_item in select key, value from jsonb_each(coalesce(new.respostas, '{}'::jsonb)) loop
    continue when jsonb_typeof(v_item.value) <> 'object' or v_item.value->>'r' is distinct from 'NC';
    v_bid := v_item.value->>'backlog_id';
    continue when v_bid is null or v_bid !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';

    v_fotos := array(
      select x from jsonb_array_elements_text(
        case when jsonb_typeof(v_item.value->'fotos') = 'array' then v_item.value->'fotos' else '[]'::jsonb end
      ) x where coalesce(x, '') <> ''
    );
    v_desc := coalesce(nullif(trim(v_item.value->>'desc'), ''), 'Inspeção de Frota MEC - item ' || v_item.key);

    insert into public.backlog (
      id, equipamento_id, data_evidencia, frota, modulo, campo_base, descricao, criticidade, origem,
      colaborador, status, evidencia_imagens, complemento_pendente, lancado_por, filial_id, observacao
    ) values (
      v_bid::uuid, v_eq_id, new.data_inspecao, v_placa, coalesce(v_modulo, ''), coalesce(v_area, ''), v_desc,
      case when v_item.value->>'crit' = 'A' then 'A' else 'B' end, 'MVE',
      new.mecanico, 'PENDENTE', v_fotos, true, new.criado_por, coalesce(new.filial_id, 'MATRIZ'),
      'Gerado pela Inspeção de Frota MEC de ' || to_char(new.data_inspecao, 'DD/MM/YYYY') || ' (item ' || v_item.key || ').'
    )
    on conflict (id) do nothing;
  end loop;

  return null;
end;
$$;

revoke all on function public.trg_inspecao_frota_mec_integra() from public, anon, authenticated;

drop trigger if exists z_inspecao_frota_mec_integra on public.inspecao_frota_mec;
create trigger z_inspecao_frota_mec_integra
  after insert or update of respostas, data_inspecao, placa on public.inspecao_frota_mec
  for each row execute function public.trg_inspecao_frota_mec_integra();

-- ── Vencimento por placa ────────────────────────────────────────────────────
-- Última inspeção executada por placa, vinda do calendário da Programação Mecânica (inclui o
-- que foi marcado direto no site). Quem lança pelo app nem sempre tem acesso à Programação
-- Mecânica, por isso a leitura passa por esta função.
create or replace function public.inspecao_frota_mec_ultimas()
returns table (placa text, ultima date)
language sql
stable
security definer
set search_path = public
as $$
  select upper(trim(p.placa))::text, max(p.data_programada)
    from public.programacao_mecanica_execucoes p
   where p.tipo_programacao = 'inspecao'
     and p.status = 'executado'
     and (public.user_has_module('/inspecao-frota-mec') or public.user_has_module('/programacao-mecanica'))
   group by upper(trim(p.placa))
$$;

revoke all on function public.inspecao_frota_mec_ultimas() from public, anon;
grant execute on function public.inspecao_frota_mec_ultimas() to authenticated;
