-- Inspeção de Frota MEC: cada usuário vê só o histórico das inspeções que ele lançou.
-- Administradores continuam vendo todas.
--
-- O vencimento por placa (ciclo de 15 dias) NÃO muda: vem de inspecao_frota_mec_ultimas(),
-- SECURITY DEFINER, que lê a programação mecânica de todas as placas, então a situação da frota
-- continua a mesma para todos. A marcação do calendário e os backlogs gerados também não mudam
-- (gravados pelo trigger SECURITY DEFINER).
--
-- Só troca políticas de RLS; nenhum dado é alterado.

drop policy if exists inspecao_frota_mec_select on public.inspecao_frota_mec;
create policy inspecao_frota_mec_select on public.inspecao_frota_mec
  for select to authenticated
  using (
    public.is_admin_user()
    or (criado_por = auth.uid() and public.user_has_module('/inspecao-frota-mec'))
  );

-- Na gravação, criado_por fica sempre como o próprio usuário (o default é auth.uid()):
-- ninguém lança inspeção em nome de outro usuário.
drop policy if exists inspecao_frota_mec_insert on public.inspecao_frota_mec;
create policy inspecao_frota_mec_insert on public.inspecao_frota_mec
  for insert to authenticated
  with check (
    public.user_has_module('/inspecao-frota-mec')
    and criado_por = auth.uid()
  );
