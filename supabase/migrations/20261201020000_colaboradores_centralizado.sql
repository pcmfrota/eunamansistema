-- Cadastro central de colaboradores (pessoas que trabalham na empresa) — reaproveita a tabela
-- public.colaboradores que já existia (usada por OS, backlog, insumos, lubrificação, base de
-- frotas). Nada é apagado; só completa campos e regras.
--
-- Separação:
--   colaboradores         -> quem trabalha na empresa (não precisa ter login)
--   profiles              -> usuários do aplicativo (login) — ganha colaborador_id opcional
--   user_module_permissions / role_permissions -> o que cada usuário pode acessar
--   colaboradores.cargo / departamento -> função e setor
--
-- Mecânico = colaboradores.tipo 'MECÂNICO' (o mesmo campo já usado pela tela Base de Frotas).
-- Ativo    = colaboradores.status 'Ativo'.

alter table public.colaboradores
  add column if not exists departamento text,
  add column if not exists data_admissao date,
  add column if not exists updated_at timestamptz not null default now();

-- Matrícula vazia ('') vira "sem matrícula" (null) — senão o índice único abaixo trataria
-- todas as vazias como iguais.
update public.colaboradores set matricula = null where matricula is not null and btrim(matricula) = '';

-- Matrícula única (quando informada).
create unique index if not exists colaboradores_matricula_unica
  on public.colaboradores (btrim(matricula))
  where matricula is not null and btrim(matricula) <> '';

create or replace function public.colaboradores_set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists colaboradores_updated_at on public.colaboradores;
create trigger colaboradores_updated_at before update on public.colaboradores
  for each row execute function public.colaboradores_set_updated_at();

-- Mecânicos ativos (relatórios / consultas futuras). security_invoker: respeita a RLS de quem consulta.
create or replace view public.mecanicos_ativos with (security_invoker = true) as
  select id, nome, matricula, cargo, departamento, local, data_admissao
  from public.colaboradores
  where translate(upper(coalesce(tipo, '')), 'ÂÁÀÃÉÊÍÓÔÕÚÇ', 'AAAAEEIOOOUC') = 'MECANICO'
    and lower(coalesce(status, 'ativo')) = 'ativo';

grant select on public.mecanicos_ativos to authenticated;

-- OS -> colaboradores pelo ID. As colunas de texto (mecanicos, descricoes_atividade[].mecanico_nome
-- e matrícula) continuam sendo a FOTOGRAFIA do momento: editar/inativar o colaborador depois
-- não muda o que ficou registrado na OS. Sem FK (array), de propósito: excluir um colaborador
-- nunca quebra nem altera OS antigas.
alter table public.ordens_servico add column if not exists mecanicos_ids uuid[];

-- Usuário do app <-> colaborador (opcional; colaborador não precisa de login).
alter table public.profiles add column if not exists colaborador_id uuid references public.colaboradores(id) on delete set null;

comment on table public.colaboradores is 'Cadastro central de colaboradores (EUNAMAN). Mecânico = tipo MECÂNICO; ativo = status Ativo. Matrícula única.';
comment on column public.colaboradores.tipo is 'Categoria operacional: MECÂNICO, MOTORISTA, ... (define quem aparece em Mecânicos executores).';
comment on column public.colaboradores.status is 'Ativo, Inativo, INSS, Férias... Só Ativo aparece nas buscas das OS.';
comment on column public.ordens_servico.mecanicos_ids is 'IDs de colaboradores (mecânicos executores). Nomes/matrículas da OS ficam gravados como estavam no dia.';
comment on column public.profiles.colaborador_id is 'Colaborador correspondente a este usuário do app (opcional).';
