-- Mecânico passa a ser definido pelo CARGO (palavras-chave), não por marcação manual de tipo.
-- Palavras-chave (sem acento, maiúsculas): MECANICO, TEC. EM ELETROMECANICA,
-- AUXILIAR DE MANUTENCAO, MANUTENCAO, AUX. MANUTENCAO. Mesma regra de lib/colaboradores.ts.

create or replace function public.cargo_eh_manutencao(cargo text)
returns boolean
language sql
immutable
as $$
  select coalesce(
    translate(upper(cargo), 'ÂÁÀÃÉÊÍÓÔÕÚÇ', 'AAAAEEIOOOUC') like any (array[
      '%MECANICO%', '%TEC. EM ELETROMECANICA%', '%AUXILIAR DE MANUTENCAO%', '%MANUTENCAO%', '%AUX. MANUTENCAO%'
    ]),
    false)
$$;

-- Mantém o "tipo" coerente com o cargo em todo cadastro/edição (Base de Frotas, app, scripts).
create or replace function public.colaboradores_tipo_por_cargo()
returns trigger
language plpgsql
as $$
begin
  if coalesce(trim(new.cargo), '') <> '' then
    if public.cargo_eh_manutencao(new.cargo) then
      new.tipo := 'MECÂNICO';
    elsif upper(new.cargo) like '%MOTORISTA%' then
      new.tipo := 'MOTORISTA';
    elsif translate(upper(coalesce(new.tipo, '')), 'Â', 'A') = 'MECANICO' then
      new.tipo := 'ADMINISTRATIVO';
    end if;
  end if;
  return new;
end
$$;

drop trigger if exists colaboradores_tipo_por_cargo on public.colaboradores;
create trigger colaboradores_tipo_por_cargo
  before insert or update of cargo, tipo on public.colaboradores
  for each row execute function public.colaboradores_tipo_por_cargo();

create or replace view public.mecanicos_ativos as
  select id, nome, matricula, cargo, departamento, local, data_admissao
  from public.colaboradores
  where (
      public.cargo_eh_manutencao(cargo)
      or (coalesce(trim(cargo), '') = ''
          and translate(upper(coalesce(tipo, '')), 'ÂÁÀÃÉÊÍÓÔÕÚÇ', 'AAAAEEIOOOUC') = 'MECANICO')
    )
    and lower(coalesce(status, 'ativo')) = 'ativo';
