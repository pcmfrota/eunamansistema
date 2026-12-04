-- Apontamento de mão de obra ligado à Ordem de Serviço.
-- O mecânico, no app, abre a OS e inicia/encerra as atividades (produtivas ou
-- improdutivas, códigos do catálogo mao_obra_apontamentos_catalogo) por ela; o
-- apontamento continua sendo da jornada do dia (fichas_mao_obra), só ganha a OS.
alter table public.apontamentos_mao_obra
  add column if not exists os_id uuid references public.ordens_servico(id) on delete set null,
  add column if not exists numero_os text;

create index if not exists apontamentos_mao_obra_os_id_idx
  on public.apontamentos_mao_obra (os_id);
