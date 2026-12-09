-- Colaboradores: nome, cargo, local e departamento sempre em MAIÚSCULAS,
-- sem espaços sobrando, venha o cadastro do site, do app ou de importação.

create or replace function public.colaboradores_maiusculas()
returns trigger
language plpgsql
as $$
begin
  new.nome         := nullif(upper(btrim(regexp_replace(new.nome, '\s+', ' ', 'g'))), '');
  new.cargo        := nullif(upper(btrim(regexp_replace(new.cargo, '\s+', ' ', 'g'))), '');
  new.local        := nullif(upper(btrim(regexp_replace(new.local, '\s+', ' ', 'g'))), '');
  new.departamento := nullif(upper(btrim(regexp_replace(new.departamento, '\s+', ' ', 'g'))), '');
  return new;
end;
$$;

-- Nome começando com "a" para rodar antes de colaboradores_tipo_por_cargo
-- (triggers BEFORE rodam em ordem alfabética).
drop trigger if exists a_colaboradores_maiusculas on public.colaboradores;
create trigger a_colaboradores_maiusculas
  before insert or update of nome, cargo, local, departamento on public.colaboradores
  for each row execute function public.colaboradores_maiusculas();

update public.colaboradores
   set nome = nome
 where nome <> upper(nome)
    or cargo <> upper(cargo)
    or local <> upper(local)
    or departamento <> upper(departamento);
