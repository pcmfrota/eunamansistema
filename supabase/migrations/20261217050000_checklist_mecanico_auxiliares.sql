-- Checklist Mecânico: outros mecânicos executantes além do principal.
-- Lista de { nome, matricula }. O executante principal continua em mecanico / mecanico_matricula
-- (é ele quem assina). Checklists antigos ficam com lista vazia.
alter table public.checklists_mecanicos
  add column if not exists mecanicos_auxiliares jsonb not null default '[]'::jsonb;

comment on column public.checklists_mecanicos.mecanicos_auxiliares is
  'Outros mecânicos executantes: [{ "nome": "...", "matricula": "..." }]. O principal está em mecanico.';
