-- Inspeção de Frota MEC: ao finalizar, o mecânico confere a ficha com todos os dados lançados,
-- declara que concorda e assina. Só acrescenta colunas (a tabela é nova e está vazia).
alter table public.inspecao_frota_mec
  add column if not exists assinatura_mecanico text,
  add column if not exists concordou_em timestamptz;

comment on column public.inspecao_frota_mec.assinatura_mecanico is 'Assinatura do mecânico (endereço da imagem no bucket fotos-campo; base64 se a fila de fotos falhar).';
comment on column public.inspecao_frota_mec.concordou_em is 'Quando o mecânico conferiu a ficha e declarou concordar com os dados lançados.';
