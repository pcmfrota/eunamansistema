-- Chave de idempotência das inspeções de pneu lançadas offline.
-- O aparelho gera um id temporário (temp_pneu_<timestamp>) ao salvar sem conexão e manda
-- esse id junto quando sincroniza. Gravado aqui, ele garante que o mesmo lançamento nunca
-- entra duas vezes (reenvio, duas abas, duas rotinas de sync ao mesmo tempo) e permite que
-- uma edição feita offline sobre esse registro ache o id real no servidor.
alter table public.inspecoes_pneus add column if not exists cliente_id text;

create unique index if not exists inspecoes_pneus_cliente_id_key
  on public.inspecoes_pneus (cliente_id)
  where cliente_id is not null;
