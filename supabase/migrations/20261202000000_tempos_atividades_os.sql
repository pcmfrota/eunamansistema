-- Tempo de execução por atividade da OS (base para os indicadores do PCM).
--
-- Fonte única: ordens_servico.descricoes_atividade (jsonb) — cada etapa tem descricao,
-- data (AAAA-MM-DD, opcional: sem data usa a data de abertura da OS), hora_inicio/hora_fim
-- ("HH:MM"), pausas [{inicio, fim}], mecanico_id/nome/matricula. Nada é gravado em dobro:
-- as views abaixo CALCULAM a partir das etapas (mesma regra de lib/tempoAtividades.ts).
--
--   os_atividades        -> uma linha por atividade: minutos trabalhados (sem pausas), pausa, status
--   os_tempos_execucao   -> por OS: tempo corrido (atividades simultâneas contam uma vez),
--                           mão de obra (soma), interrupção
--   os_horas_mecanico    -> por OS e mecânico: minutos trabalhados
--
-- Tempo de EXECUÇÃO da manutenção ≠ jornada do colaborador (essa continua na Ficha de Mão de Obra).
-- Views com security_invoker: respeitam a RLS de ordens_servico de quem consulta.

create or replace function public.mr_minutos(m tsmultirange)
returns numeric language sql immutable as $$
  select coalesce(sum(extract(epoch from (upper(r) - lower(r))) / 60), 0)::numeric
  from unnest(m) r
  where not isempty(r)
$$;

create or replace function public.hora_hhmm(t text)
returns time language sql immutable as $$
  select case
    when t ~ '^\s*([01]?\d|2[0-3]):[0-5]\d' then substring(trim(t) from '^\d{1,2}:\d{2}')::time
  end
$$;

create or replace view public.os_atividades with (security_invoker = true) as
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
    public.hora_hhmm(e.v ->> 'hora_fim') as h_fim,
    coalesce(e.v -> 'pausas', '[]'::jsonb) as pausas_json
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
),
pausas as (
  select p.os_id, p.etapa,
    range_agg(tsrange(
      p.dia + ph.ini + case when ph.ini < p.h_ini then interval '1 day' else interval '0' end,
      coalesce(p.dia + ph.fim + case when ph.fim < p.h_ini then interval '1 day' else interval '0' end, p.fim_em)
    , '[)')) as mr
  from periodo p
  cross join lateral jsonb_array_elements(case when jsonb_typeof(p.pausas_json) = 'array' then p.pausas_json else '[]'::jsonb end) pj(v)
  cross join lateral (select public.hora_hhmm(pj.v ->> 'inicio') as ini, public.hora_hhmm(pj.v ->> 'fim') as fim) ph
  where p.fim_em is not null and ph.ini is not null
    and coalesce(p.dia + ph.fim + case when ph.fim < p.h_ini then interval '1 day' else interval '0' end, p.fim_em)
        > p.dia + ph.ini + case when ph.ini < p.h_ini then interval '1 day' else interval '0' end
  group by p.os_id, p.etapa
),
calc as (
  select p.*,
    case when p.fim_em is not null then tsmultirange(tsrange(p.inicio_em, p.fim_em, '[)')) end as total_mr,
    case when p.fim_em is not null then tsmultirange(tsrange(p.inicio_em, p.fim_em, '[)')) * coalesce(pa.mr, '{}'::tsmultirange) end as pausa_mr
  from periodo p
  left join pausas pa on pa.os_id = p.os_id and pa.etapa = p.etapa
)
select
  os_id, numero_os, placa, equipamento_id, modulo, classe, operacao_tipo, os_status, data_abertura,
  etapa, descricao, mecanico_id, mecanico_nome, mecanico_matricula, backlog_id, dia,
  h_ini as hora_inicio, h_fim as hora_fim, inicio_em, fim_em,
  case
    when h_ini is null then 'nao_iniciada'
    when h_fim is not null then 'concluida'
    when jsonb_typeof(pausas_json) = 'array' and jsonb_array_length(pausas_json) > 0
         and coalesce(pausas_json -> -1 ->> 'inicio', '') <> '' and coalesce(pausas_json -> -1 ->> 'fim', '') = '' then 'pausada'
    else 'em_andamento'
  end as status,
  case when fim_em is not null then round(public.mr_minutos(total_mr - pausa_mr), 1) end as minutos_trabalhados,
  case when fim_em is not null then round(public.mr_minutos(pausa_mr), 1) end as minutos_pausa,
  case when fim_em is not null then total_mr - pausa_mr end as periodos_trabalhados
from calc;

create or replace view public.os_tempos_execucao with (security_invoker = true) as
with soma as (
  select os_id, max(numero_os) as numero_os, max(placa) as placa, max(modulo) as modulo, max(classe) as classe,
    count(*) as atividades,
    count(minutos_trabalhados) as atividades_medidas,
    coalesce(round(sum(minutos_trabalhados), 1), 0) as minutos_mao_obra,      -- soma (mão de obra)
    coalesce(round(sum(minutos_pausa), 1), 0) as minutos_interrupcao,
    min(inicio_em) as primeiro_inicio,
    max(fim_em) as ultimo_fim
  from public.os_atividades
  group by os_id
),
corrido as (
  -- união dos períodos trabalhados: atividades simultâneas contam uma vez
  select a.os_id, round(public.mr_minutos(range_agg(r)), 1) as minutos_corridos
  from public.os_atividades a
  cross join lateral unnest(a.periodos_trabalhados) r
  where a.periodos_trabalhados is not null
  group by a.os_id
)
select s.os_id, s.numero_os, s.placa, s.modulo, s.classe, s.atividades, s.atividades_medidas,
  coalesce(c.minutos_corridos, 0) as minutos_corridos, s.minutos_mao_obra, s.minutos_interrupcao,
  s.primeiro_inicio, s.ultimo_fim
from soma s left join corrido c on c.os_id = s.os_id;

create or replace view public.os_horas_mecanico with (security_invoker = true) as
select
  os_id, max(numero_os) as numero_os, max(placa) as placa,
  mecanico_id,
  coalesce(max(mecanico_nome), 'Sem mecânico informado') as mecanico_nome,
  max(mecanico_matricula) as mecanico_matricula,
  count(*) as atividades,
  round(sum(minutos_trabalhados), 1) as minutos_trabalhados
from public.os_atividades
where minutos_trabalhados is not null
group by os_id, mecanico_id, upper(coalesce(mecanico_nome, ''));

grant select on public.os_atividades, public.os_tempos_execucao, public.os_horas_mecanico to authenticated;
grant execute on function public.mr_minutos(tsmultirange), public.hora_hhmm(text) to authenticated;
