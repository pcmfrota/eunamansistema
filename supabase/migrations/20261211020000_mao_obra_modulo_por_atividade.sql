-- Mão de Obra: Módulo e Frente de Trabalho passam a ser informados em cada atividade
-- (não mais nos dados da jornada), com a opção "Atividade fora do módulo".
--
-- Só acrescenta colunas opcionais: nada é apagado nem reescrito. As fichas antigas continuam
-- com fichas_mao_obra.modulo / frente_trabalho como estavam; atividades antigas ficam com
-- estas colunas vazias. APKs antigos não enviam estas colunas e o upsert do PostgREST só
-- grava as colunas enviadas, então uma reedição vinda deles não apaga o que já foi salvo.

alter table public.apontamentos_mao_obra
  add column if not exists modulo text,
  add column if not exists frente_trabalho text,
  add column if not exists fora_modulo boolean not null default false,
  add column if not exists obs_fora_modulo text;

comment on column public.apontamentos_mao_obra.modulo is 'Módulo onde a atividade foi feita (catálogo categoria modulo). Nulo quando fora_modulo.';
comment on column public.apontamentos_mao_obra.frente_trabalho is 'Frente de trabalho da atividade (catálogo frente_trabalho). Nulo quando fora_modulo.';
comment on column public.apontamentos_mao_obra.fora_modulo is 'Atividade feita fora do módulo: dispensa módulo/frente e exige obs_fora_modulo.';
comment on column public.apontamentos_mao_obra.obs_fora_modulo is 'Descrição digitada pelo colaborador quando a atividade é fora do módulo.';
