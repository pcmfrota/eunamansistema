-- Backlog: histórico gravado pelo próprio banco + exclusão direta só para admin.
--
-- Antes, o histórico (backlog_historico) era gravado pelo código só em "salvar" e
-- "excluir" do site. Ficavam sem registro: encerramento em massa, gerar O.S.,
-- encerramento automático ao fechar a O.S., importação de planilha, lançamento via IA
-- e tudo que o app de campo grava. Com o gatilho, qualquer insert/update/delete em
-- backlog vira uma linha de histórico, venha de onde vier.

create or replace function public.trg_backlog_historico()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  -- Colunas que não entram no histórico (fotos em base64 incham a tabela; o resto é ruído).
  ignorar text[] := array['evidencia_imagem','evidencia_imagens','evidencia_imagens_conclusao',
                          'created_at','semana','mes','ano','dias_abertura','delta','dias_resolucao'];
  v_antes jsonb;
  v_depois jsonb;
  v_acao text;
  v_row record;
  v_uid uuid := auth.uid();
  v_nome text;
begin
  if tg_op = 'INSERT' then
    v_acao := 'CRIACAO';
    v_depois := to_jsonb(new) - ignorar;
    v_row := new;
  elsif tg_op = 'UPDATE' then
    v_antes := to_jsonb(old) - ignorar;
    v_depois := to_jsonb(new) - ignorar;
    if v_antes = v_depois then
      return new; -- só mudou foto/ruído
    end if;
    v_acao := 'EDICAO';
    v_row := new;
  else
    v_acao := 'EXCLUSAO';
    v_antes := to_jsonb(old) - ignorar;
    v_row := old;
  end if;

  if v_uid is not null then
    select coalesce(nullif(btrim(p.full_name), ''), 'Usuário') into v_nome
      from profiles p where p.id = v_uid;
    v_nome := coalesce(v_nome, 'Usuário');
  else
    v_nome := 'Sistema';
  end if;

  insert into backlog_historico (acao, registro_id, descricao, dados_antes, dados_depois,
                                 usuario_id, usuario_nome, filial_id)
  values (v_acao, v_row.id::text,
          coalesce(nullif(btrim(v_row.frota), ''), 'S/ FROTA') || ' — ' || coalesce(v_row.descricao, ''),
          v_antes, v_depois, v_uid, v_nome, coalesce(v_row.filial_id, 'MATRIZ'));

  return coalesce(new, old);
exception when others then
  -- Histórico é auditoria: nunca pode impedir a gravação real.
  raise warning '[trg_backlog_historico] %', sqlerrm;
  return coalesce(new, old);
end;
$$;

drop trigger if exists trg_backlog_historico on public.backlog;
create trigger trg_backlog_historico
  after insert or update or delete on public.backlog
  for each row execute function public.trg_backlog_historico();

-- Exclusão direta de backlog: só administrador. Os demais perfis usam a
-- "Solicitação de Exclusão" (aprovada pelo admin, que então exclui).
drop policy if exists backlog_delete on public.backlog;
create policy backlog_delete on public.backlog
  for delete using (public.is_admin_user());
