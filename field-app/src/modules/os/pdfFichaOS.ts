// Ficha Oficial de O.S no app de campo: o HTML e o PDF vêm do gerador ÚNICO lib/fichaOS.ts
// (o mesmo da ficha do site — tela, impressão e PDF). Aqui fica só o que é do app: encolher
// as fotos antes (rápido no celular, funciona offline) e baixar/compartilhar.
import { salvarOuCompartilharBlob } from "@/lib/pdf-share";
import { resolverFotoParaFicha } from "@/lib/fotosEnvio";
import { htmlFichaOS, gerarBlobFichaOS as gerarBlobLib, normalizarAtividades, type OSParaFicha, type AtividadeFicha } from "@/lib/fichaOS";

export type { OSParaFicha };
export type DescricaoAtividadeFicha = AtividadeFicha;

// Encolhe uma foto em base64 pro tamanho que ela realmente ocupa na ficha (as caixas são
// pequenas: 90-160px) antes de montar o HTML — sem isso o html2canvas precisa decodificar e
// pintar cada foto na resolução original da câmera (podem ser vários MB cada), o que é a
// causa real de "demora muito pra carregar/gerar o PDF" num celular com várias fotos na OS.
// Assinaturas (desenho simples, já pequenas) não passam por aqui.
export function encolherFotoBase64(dataUrl: string | null | undefined, maxDim = 900, qualidade = 0.72): Promise<string> {
  return new Promise((resolve) => {
    if (!dataUrl || !dataUrl.startsWith("data:image")) {
      resolve(dataUrl || "");
      return;
    }
    const img = new Image();
    img.onload = () => {
      const { width, height } = img;
      if (width <= maxDim && height <= maxDim) {
        resolve(dataUrl);
        return;
      }
      const escala = Math.min(1, maxDim / Math.max(width, height));
      const w = Math.round(width * escala);
      const h = Math.round(height * escala);
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        resolve(dataUrl);
        return;
      }
      ctx.drawImage(img, 0, 0, w, h);
      resolve(canvas.toDataURL("image/jpeg", qualidade));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

export interface FichaComprimida {
  ficha: OSParaFicha;
  // Foto pequena (a que efetivamente vai pra ficha/PDF) -> original em resolução cheia. Só
  // usado pela pré-visualização: ao tocar numa foto pra ver ampliada (FichaPreviewModal),
  // mostra a original em vez da versão comprimida pra caber na ficha — sem isso, "ampliar
  // pra ver melhor" só deixava a MESMA imagem pequena esticada, visivelmente borrada.
  altaResolucao: Map<string, string>;
}

// Prepara uma cópia da OS com as fotos (horímetro/km, evidências e as de cada descrição de
// atividade) já encolhidas — chamar uma vez ao abrir a ficha (não a cada clique em Baixar/
// Compartilhar) pra deixar tanto a pré-visualização quanto a geração do PDF mais rápidas.
export async function comprimirFotosParaFicha(os: OSParaFicha): Promise<FichaComprimida> {
  const altaResolucao = new Map<string, string>();
  const comprimirEMapear = async (original: string | null | undefined): Promise<string | null | undefined> => {
    if (!original) return original;
    // Foto já salva como endereço no Storage: usa a cópia do aparelho (offline) ou baixa.
    original = await resolverFotoParaFicha(original);
    if (!original) return original;
    const pequena = await encolherFotoBase64(original);
    // Só mapeia quando a foto realmente foi encolhida — já pequena o bastante, pequena ===
    // original, e usar o próprio src de novo (sem entrada no mapa) já abre em resolução cheia.
    if (pequena && pequena !== original) altaResolucao.set(pequena, original);
    return pequena;
  };

  const descricoesNormalizadas = normalizarAtividades(os.descricoes_atividade);

  const [foto_horimetro, foto_km, fotos, descricoes_atividade] = await Promise.all([
    comprimirEMapear(os.foto_horimetro),
    comprimirEMapear(os.foto_km),
    Promise.all((os.fotos || []).map((f) => comprimirEMapear(f))),
    Promise.all(descricoesNormalizadas.map(async (b) => ({ ...b, foto: await comprimirEMapear(b.foto) }))),
  ]);

  return {
    ficha: {
      ...os,
      foto_horimetro: foto_horimetro || os.foto_horimetro,
      foto_km: foto_km || os.foto_km,
      fotos: os.fotos ? (fotos as string[]) : os.fotos,
      descricoes_atividade: os.descricoes_atividade != null ? descricoes_atividade : os.descricoes_atividade,
    },
    altaResolucao,
  };
}

// HTML das duas páginas (pré-visualização) — gerador único lib/fichaOS.ts.
export function gerarHtmlFichaOS(os: OSParaFicha): string {
  return htmlFichaOS(os);
}

// PDF A4: página 1 (dados, atividades, mão de obra, assinaturas) e página 2 (evidências).
export function gerarBlobFichaOS(os: OSParaFicha): Promise<Blob> {
  return gerarBlobLib(os);
}

// Baixa e/ou compartilha a ficha. Aceita um Blob já pronto (vindo do cache em OSClient.tsx,
// gerado antecipadamente assim que a ficha é aberta) pra pular o html2canvas/jsPDF — é essa
// etapa, não o compartilhamento em si, que demorava a cada clique em Compartilhar/Baixar.
export async function gerarFichaOSPDF(os: OSParaFicha, modo: "download" | "share" = "download", blobPronto?: Blob) {
  try {
    const blob = blobPronto || (await gerarBlobFichaOS(os));
    await salvarOuCompartilharBlob(
      blob,
      `OS_${os.numero_os}.pdf`,
      `OS ${os.numero_os}`,
      `Ficha da Ordem de Serviço ${os.numero_os}`,
      modo
    );
  } catch (err: any) {
    console.error("Erro ao gerar/compartilhar PDF da OS:", err);
    alert("Erro ao gerar o PDF da OS: " + (err?.message || String(err)));
  }
}
