-- Checklist Mecânico: foto do KM e foto do horímetro (painel).
-- Só acrescenta duas colunas opcionais; nada existente muda. A coluna horimetro já existia
-- (numeric) e passa a ser preenchida pelo formulário novo.
alter table public.checklists_mecanicos
  add column if not exists foto_km text,
  add column if not exists foto_horimetro text;

comment on column public.checklists_mecanicos.foto_km is 'URL da foto do painel com o KM (bucket fotos-campo).';
comment on column public.checklists_mecanicos.foto_horimetro is 'URL da foto do painel com o horímetro (bucket fotos-campo).';
