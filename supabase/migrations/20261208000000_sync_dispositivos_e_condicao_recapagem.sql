-- 1. Boletim de Pneus: a tela oferece a condição "RECAPAGEM" (src/models/pneus.ts), mas a
--    constraint só aceitava BOM/REGULAR/CRITICO/TROCAR. Toda inspeção com RECAPAGEM era
--    rejeitada pelo banco, o site salvava "offline" e o item ficava travado na fila do
--    aparelho para sempre. Mantém os valores antigos (há registros REGULAR) e inclui o novo.
alter table public.inspecoes_pneus drop constraint if exists inspecoes_pneus_condicao_check;
alter table public.inspecoes_pneus add constraint inspecoes_pneus_condicao_check
  check (condicao = any (array['BOM', 'REGULAR', 'RECAPAGEM', 'CRITICO', 'TROCAR']));

-- 2. Central de Sincronização: cada aparelho (PC no site, celular no app) publica aqui um
--    resumo da sua fila local (IndexedDB) — o que ainda não subiu e por quê. Só o resumo,
--    nunca o conteúdo (fotos/assinaturas ficam no aparelho).
create table if not exists public.sync_dispositivos (
  dispositivo_id   text not null,
  user_id          uuid not null references public.profiles(id) on delete cascade,
  usuario_nome     text,
  plataforma       text not null check (plataforma in ('site', 'app')),
  descricao        text,
  versao           text,
  pendentes        integer not null default 0,
  falhas           integer not null default 0,
  mais_antigo_em   timestamptz,
  ultimo_erro      text,
  itens            jsonb not null default '[]'::jsonb,
  online           boolean not null default true,
  ultima_sincronizacao_em timestamptz,
  atualizado_em    timestamptz not null default now(),
  primary key (dispositivo_id, user_id)
);

create index if not exists sync_dispositivos_user_idx on public.sync_dispositivos (user_id);
create index if not exists sync_dispositivos_pendentes_idx on public.sync_dispositivos (pendentes desc, atualizado_em desc);

alter table public.sync_dispositivos enable row level security;

drop policy if exists sync_dispositivos_select on public.sync_dispositivos;
create policy sync_dispositivos_select on public.sync_dispositivos
  for select to authenticated
  using (user_id = auth.uid() or public.user_has_module('/sincronizacao'));

drop policy if exists sync_dispositivos_insert on public.sync_dispositivos;
create policy sync_dispositivos_insert on public.sync_dispositivos
  for insert to authenticated
  with check (user_id = auth.uid());

drop policy if exists sync_dispositivos_update on public.sync_dispositivos;
create policy sync_dispositivos_update on public.sync_dispositivos
  for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists sync_dispositivos_delete on public.sync_dispositivos;
create policy sync_dispositivos_delete on public.sync_dispositivos
  for delete to authenticated
  using (user_id = auth.uid() or public.is_admin_user());
