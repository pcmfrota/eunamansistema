-- Tipo de manutenção da OS (escolhido ao abrir uma OS nova no app de campo).
-- `classe` continua existindo e é derivada daqui (PREVENTIVA -> PREVENTIVA; as duas
-- corretivas -> CORRETIVA), então MTBF/dashboards que filtram classe = 'CORRETIVA'
-- não mudam. OS antigas ficam com tipo_manutencao NULL ("não informado").
ALTER TABLE public.ordens_servico
  ADD COLUMN IF NOT EXISTS tipo_manutencao varchar(40) NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ordens_servico_tipo_manutencao_chk') THEN
    ALTER TABLE public.ordens_servico
      ADD CONSTRAINT ordens_servico_tipo_manutencao_chk
      CHECK (tipo_manutencao IS NULL OR tipo_manutencao IN ('PREVENTIVA', 'CORRETIVA PROGRAMADA', 'CORRETIVA EMERGENCIAL'));
  END IF;
END $$;
