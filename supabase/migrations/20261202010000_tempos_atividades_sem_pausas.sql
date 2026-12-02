-- Pausas saíram do sistema: a duração de cada atividade é término − início (o campo "pausas"
-- que ainda exista em OS antigas é ignorado). Mesma regra de lib/tempoAtividades.ts.
--
--   os_atividades        -> uma linha por atividade: minutos (duração), status
--   os_tempos_execucao   -> por OS: mão de obra total (soma de todos os mecânicos) e tempo
--                           corrido (atividades simultâneas contam uma vez)
--   os_horas_mecanico    -> por OS e mecânico: minutos de mão de obra
--
-- As colunas de pausa/interrupção deixam de existir, por isso as views são recriadas.

drop view if exists public.os_horas_mecanico;
drop view if exists public.os_tempos_execucao;
drop view if exists public.os_atividades;

create view public.os_atividades with (security_invoker = true) as
with base as (
  select
    o.id as os_id, o.numero_os, o.placa, o.equipamento_id, o.modulo, o.classe, o.operacao_tipo,
    o.status as os_status, o.data_abertura,
    e.ord::int as etapa,
    e.v ->> 'descricao' as descricao,
    case when coalesce(e.v ->> 'mecanico_id', '') ~ '^[0-9a-fA-F-]{36}$' then (e.v ->> 'mecanico_id')::uuid end as mecanico_id,
    nullif(btrim(e.v ->> 'mecanico_nome'), '') as mecanico_nome,
    nullif(btrim(e.v ->> 'mecanico_matricula'), '') as mecanico_matricula,
    nullif(e.v ->> 'backlog_id', '') as backlog_id,
    coalesce(
      case when e.v ->> 'data' ~ '^\d{4}-\d{2}-\d{2}' then substring(e.v ->> 'data' from 1 for 10)::date end,
      (o.data_abertura at time zone 'America/Sao_Paulo')::date
    ) as dia,
    public.hora_hhmm(e.v ->> 'hora_inicio') as h_ini,
    public.hora_hhmm(e.v ->> 'hora_fim') as h_fim
  from public.ordens_servico o
  cross join lateral jsonb_array_elements(
    case when jsonb_typeof(o.descricoes_atividade) = 'array' then o.descricoes_atividade else '[]'::jsonb end
  ) with ordinality as e(v, ord)
),
periodo as (
  select b.*,
    (b.dia + b.h_ini) as inicio_em,
    case
      when b.h_ini is null or b.h_fim is null then null
      when b.h_fim >= b.h_ini then b.dia + b.h_fim
      else (b.dia + 1) + b.h_fim           -- virou o dia
    end as fim_em
  from base b
)
select
  os_id, numero_os, placa, equipamento_id, modulo, classe, operacao_tipo, os_status, data_abertura,
  etapa, descricao, mecanico_id, mecanico_nome, mecanico_matricula, backlog_id, dia,
  h_ini as hora_inicio, h_fim as hora_fim, inicio_em, fim_em,
  case
    when h_ini is null then 'nao_iniciada'
    when h_fim is not null then 'concluida'
    else 'em_andamento'
  end as status,
  case when fim_em is not null then round(extract(epoch from (fim_em - inicio_em))::numeric / 60, 1) end as minutos
from periodo;

create view public.os_tempos_execucao with (security_invoker = true) as
with soma as (
  select os_id, max(numero_os) as numero_os, max(placa) as placa, max(modulo) as modulo, max(classe) as classe,
    count(*) as atividades,
    count(minutos) as atividades_medidas,
    coalesce(round(sum(minutos), 1), 0) as minutos_mao_obra,      -- soma de todos os mecânicos
    min(inicio_em) as primeiro_inicio,
    max(fim_em) as ultimo_fim
  from public.os_atividades
  group by os_id
),
corrido as (
  -- união dos períodos: atividades simultâneas contam uma vez
  select a.os_id, round(public.mr_minutos(range_agg(tsrange(a.inicio_em, a.fim_em, '[)'))), 1) as minutos_corridos
  from public.os_atividades a
  where a.fim_em is not null and a.fim_em > a.inicio_em
  group by a.os_id
)
select s.os_id, s.numero_os, s.placa, s.modulo, s.classe, s.atividades, s.atividades_medidas,
  s.minutos_mao_obra, coalesce(c.minutos_corridos, 0) as minutos_corridos,
  s.primeiro_inicio, s.ultimo_fim
from soma s left join corrido c on c.os_id = s.os_id;

create view public.os_horas_mecanico with (security_invoker = true) as
select
  os_id, max(numero_os) as numero_os, max(placa) as placa,
  mecanico_id,
  coalesce(max(mecanico_nome), 'Sem mecânico informado') as mecanico_nome,
  max(mecanico_matricula) as mecanico_matricula,
  count(*) as atividades,
  round(sum(minutos), 1) as minutos_mao_obra
from public.os_atividades
where minutos is not null
group by os_id, mecanico_id, upper(coalesce(mecanico_nome, ''));

grant select on public.os_atividades, public.os_tempos_execucao, public.os_horas_mecanico to authenticated;
