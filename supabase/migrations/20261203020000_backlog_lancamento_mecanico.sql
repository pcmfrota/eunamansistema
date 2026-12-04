-- Backlog lançado pelo mecânico de campo (app): o mecânico registra só data, placa, descrição,
-- criticidade e evidências (origem CEMMEC). O registro fica marcado como "a completar" até o
-- PCM/gestão preencher o resto (tipo, tempo, materiais, programação) e salvar.
ALTER TABLE public.backlog ADD COLUMN IF NOT EXISTS complemento_pendente boolean NOT NULL DEFAULT false;
ALTER TABLE public.backlog ADD COLUMN IF NOT EXISTS lancado_por uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_backlog_complemento_pendente ON public.backlog (complemento_pendente) WHERE complemento_pendente;
