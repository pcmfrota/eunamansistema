-- Mão de Obra: histórico de alterações (quem alterou, quando, antes e depois).
--
-- Aditivo: não altera fichas_mao_obra nem apontamentos_mao_obra, só registra cada
-- inclusão/alteração/exclusão numa tabela própria. Inclui a assinatura da finalização, então
-- uma jornada reaberta (que perde a assinatura) mantém aqui a versão assinada.
--
-- Segurança: o registro é feito por gatilho SECURITY DEFINER; ninguém grava direto na
-- tabela. Leitura só para gestão (admin, pcm, supervisor_manutencao), via mao_obra_ve_todos().
-- Se o registro do histórico falhar por qualquer motivo, a gravação principal NÃO é
-- bloqueada (o apontamento do mecânico nunca se perde por causa da auditoria).

create table if not exists public.mao_obra_historico (
  id bigserial primary key,
  tabela text not null,
  registro_id uuid,
  jornada_id uuid,
  acao text not null check (acao in ('INSERT', 'UPDATE', 'DELETE')),
  dados_antes jsonb,
  dados_depois jsonb,
  alterado_por uuid,
  alterado_em timestamptz not null default now()
);

create index if not exists mao_obra_historico_jornada_idx on public.mao_obra_historico (jornada_id, alterado_em desc);
create index if not exists mao_obra_historico_registro_idx on public.mao_obra_historico (registro_id, alterado_em desc);

alter table public.mao_obra_historico enable row level security;

drop policy if exists mao_obra_historico_select on public.mao_obra_historico;
create policy mao_obra_historico_select on public.mao_obra_historico
  for select to authenticated
  using (public.mao_obra_ve_todos());

create or replace function public.trg_mao_obra_historico()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_antes jsonb;
  v_depois jsonb;
  v_reg uuid;
  v_jornada uuid;
begin
  begin
    if tg_op in ('UPDATE', 'DELETE') then v_antes := to_jsonb(old); end if;
    if tg_op in ('INSERT', 'UPDATE') then v_depois := to_jsonb(new); end if;

    -- Regravação idêntica (só carimbo de data mudou) não polui o histórico.
    if tg_op = 'UPDATE'
       and (v_antes - 'updated_at' - 'atualizado_em') = (v_depois - 'updated_at' - 'atualizado_em') then
      return null;
    end if;

    v_reg := coalesce((v_depois ->> 'id'), (v_antes ->> 'id'))::uuid;
    if tg_table_name = 'fichas_mao_obra' then
      v_jornada := v_reg;
    else
      v_jornada := coalesce((v_depois ->> 'jornada_id'), (v_antes ->> 'jornada_id'))::uuid;
    end if;

    insert into public.mao_obra_historico (tabela, registro_id, jornada_id, acao, dados_antes, dados_depois, alterado_por)
    values (tg_table_name, v_reg, v_jornada, tg_op, v_antes, v_depois, auth.uid());
  exception when others then
    raise warning 'mao_obra_historico: falha ao registrar (%), gravação principal mantida', sqlerrm;
  end;
  return null;
end;
$$;

drop trigger if exists z_mao_obra_historico on public.fichas_mao_obra;
create trigger z_mao_obra_historico
  after insert or update or delete on public.fichas_mao_obra
  for each row execute function public.trg_mao_obra_historico();

drop trigger if exists z_mao_obra_historico on public.apontamentos_mao_obra;
create trigger z_mao_obra_historico
  after insert or update or delete on public.apontamentos_mao_obra
  for each row execute function public.trg_mao_obra_historico();
