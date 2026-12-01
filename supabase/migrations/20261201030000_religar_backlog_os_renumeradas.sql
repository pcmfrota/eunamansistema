-- Correção de dados (2026-12-01): backlogs que perderam o vínculo com a OS porque a OS foi
-- renumerada ao ser editada (bug corrigido em fd1f8d7: toda edição gerava numero_os novo).
--
-- Critério (prova forte): o número antigo "OS-<ms>" é gerado no instante da criação; a OS
-- certa tem a MESMA placa (backlog.frota) e created_at a menos de 5 s desse instante, e é a
-- única nessas condições. Casos sem prova (OS excluída de verdade, OS nunca gravada, OS-OFF)
-- NÃO são alterados.
--
-- Backup em public.backlog_religacao_os (para desfazer:
--   update backlog b set os = r.os_antigo from backlog_religacao_os r where r.backlog_id = b.id;)

create table if not exists public.backlog_religacao_os (
  backlog_id uuid primary key,
  os_antigo text not null,
  os_novo text not null,
  ordem_servico_id uuid not null,
  aplicado_em timestamptz not null default now()
);
alter table public.backlog_religacao_os enable row level security; -- só acesso administrativo

with orf as (
  select b.id, b.os, upper(replace(coalesce(b.frota, ''), '-', '')) placa,
         substr(b.os, 4)::bigint / 1000.0 ts
  from public.backlog b
  where b.os ~ '^OS-[0-9]{13}$'
    and not exists (select 1 from public.ordens_servico o where o.numero_os = b.os)
),
par as (
  select f.id bid, f.os antigo, o.id oid, o.numero_os atual
  from orf f
  join public.ordens_servico o
    on abs(extract(epoch from o.created_at) - f.ts) < 5
   and upper(replace(o.placa, '-', '')) = f.placa
),
unico as (
  select bid, min(antigo) antigo, min(atual) atual, (array_agg(oid))[1] oid
  from par group by bid having count(*) = 1
)
insert into public.backlog_religacao_os (backlog_id, os_antigo, os_novo, ordem_servico_id)
select bid, antigo, atual, oid from unico
on conflict (backlog_id) do nothing;

update public.backlog b
   set os = r.os_novo
  from public.backlog_religacao_os r
 where r.backlog_id = b.id
   and b.os = r.os_antigo;
