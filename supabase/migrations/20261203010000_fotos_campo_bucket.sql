-- Fotos dos registros de campo (começando pela OS) como ARQUIVOS no Storage, em vez de base64
-- dentro da linha da tabela. O app guarda a foto no aparelho, salva o registro com o endereço
-- final da foto e envia o arquivo em segundo plano (lib/fotosEnvio.ts).
--
-- Caminho: <módulo>/<sha256 do conteúdo>.<ext> — o nome é o próprio conteúdo, então a mesma
-- foto nunca vira dois arquivos e reenviar depois de uma queda não duplica nada.
-- Leitura pública (como os outros buckets de fotos do sistema: ficha/PDF e o site mostram a
-- foto direto pela URL). Envio só autenticado. Sem UPDATE nem DELETE pelo app: um arquivo
-- enviado não é sobrescrito nem apagado por engano.

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('fotos-campo', 'fotos-campo', true, 15728640, ARRAY['image/jpeg', 'image/png', 'image/webp'])
ON CONFLICT (id) DO UPDATE
SET public = EXCLUDED.public,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "Leitura pública fotos de campo" ON storage.objects;
DROP POLICY IF EXISTS "Envio fotos de campo" ON storage.objects;

CREATE POLICY "Leitura pública fotos de campo"
ON storage.objects FOR SELECT
USING (bucket_id = 'fotos-campo');

CREATE POLICY "Envio fotos de campo"
ON storage.objects FOR INSERT
TO authenticated
WITH CHECK (bucket_id = 'fotos-campo');
