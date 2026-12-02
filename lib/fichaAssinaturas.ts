// Bloco "Controle e Assinaturas" da Ficha de O.S (PDF do app, ficha online e impressão do
// site) e a montagem do PDF em uma página. HTML puro com estilos inline — mesmo resultado em
// todos os lugares.
//
// Assinaturas da ficha: Executante(s), PCM, Sup. Manutenção EUN e Ass. Suzano. Cada quadro
// mostra o nome do colaborador e, ABAIXO dele, a assinatura digital. Quanto mais executantes,
// menores os quadros (até 11+ assinaturas cabem em poucas linhas).
//
// Encarregado e Operador saíram da ficha; OS antigas que tenham essas assinaturas ainda as
// mostram (nada assinado some), mas quadro vazio desses cargos não aparece mais.

export type CargoDadoFicha = { nome?: string | null; matricula?: string | null; assinatura?: string | null };

/** Cargos que assinam a ficha (a ordem é a da ficha e do formulário). */
export const CARGOS_ASSINATURA: { key: string; label: string }[] = [
  { key: "pcm", label: "PCM" },
  { key: "supervisor_manutencao", label: "Sup. Manutenção EUN" },
  { key: "supervisor_suzano", label: "Ass. Suzano" },
];

/** Cargos antigos: só aparecem na ficha se a OS já tiver a assinatura. */
const CARGOS_ANTIGOS: { key: string; label: string }[] = [
  { key: "encarregado", label: "Encarregado / Supervisor" },
  { key: "operador", label: "Operador / Motorista" },
];

const esc = (s: unknown) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

type Quadro = { titulo: string; nome: string; matricula: string; assinatura: string };

/** Colunas e tamanhos conforme a quantidade de quadros (mais quadros = menores). */
export function gradeAssinaturas(n: number) {
  const linhas = Math.max(1, Math.ceil(n / 6));
  const colunas = Math.max(1, Math.ceil(n / linhas));
  const altAssinatura = n <= 6 ? 42 : n <= 10 ? 32 : 26;
  const fonteNome = n <= 8 ? 9.5 : 8.5;
  return { linhas, colunas, altAssinatura, fonteNome };
}

export function htmlAssinaturasFicha(p: {
  mecanicos?: string[] | null;
  matriculas?: string[] | null;
  assinaturas?: string[] | null;
  cargos?: Record<string, CargoDadoFicha | undefined> | null;
}): string {
  const mecanicos = p.mecanicos && p.mecanicos.length ? p.mecanicos : [""];
  const quadros: Quadro[] = mecanicos.map((nome, i) => ({
    titulo: "Executante",
    nome: nome || "",
    matricula: (p.matriculas || [])[i] || "",
    assinatura: (p.assinaturas || [])[i] || "",
  }));
  const cargos = p.cargos || {};
  for (const c of CARGOS_ASSINATURA) {
    const d = cargos[c.key];
    quadros.push({ titulo: c.label, nome: d?.nome || "", matricula: d?.matricula || "", assinatura: d?.assinatura || "" });
  }
  for (const c of CARGOS_ANTIGOS) {
    const d = cargos[c.key];
    if (d?.assinatura) quadros.push({ titulo: c.label, nome: d.nome || "", matricula: d.matricula || "", assinatura: d.assinatura });
  }

  const g = gradeAssinaturas(quadros.length);
  const celulas = quadros
    .map((q) => {
      const nome = q.nome
        ? `${esc(q.nome)}${q.matricula ? `<br/><span style="font-size:${g.fonteNome - 1}px;font-weight:600;color:#6b7280;">Mat. ${esc(q.matricula)}</span>` : ""}`
        : `<span style="color:#d1d5db;font-weight:600;">Nome</span>`;
      return `<div style="padding:5px 6px 4px;border-right:1px solid #d1d5db;border-bottom:1px solid #d1d5db;display:flex;flex-direction:column;min-width:0;">
        <p style="font-size:8px;color:#6b7280;text-transform:uppercase;letter-spacing:0.4px;font-weight:700;margin:0;">${esc(q.titulo)}</p>
        <p style="font-size:${g.fonteNome}px;color:#111827;font-weight:800;margin:1px 0 0;line-height:1.2;word-break:break-word;">${nome}</p>
        <div style="height:${g.altAssinatura}px;display:flex;align-items:center;justify-content:center;margin-top:1px;">
          ${q.assinatura ? `<img src="${q.assinatura}" style="max-height:${g.altAssinatura}px;max-width:100%;object-fit:contain;" />` : ""}
        </div>
        <div style="border-bottom:1px solid #111;"></div>
        <p style="font-size:7px;text-align:center;color:#9ca3af;margin:1px 0 0;">Assinatura</p>
      </div>`;
    })
    .join("");
  return `<div style="display:grid;grid-template-columns:repeat(${g.colunas}, minmax(0, 1fr));border-left:1px solid #d1d5db;border-top:1px solid #d1d5db;margin:6px 10px 8px;">${celulas}</div>`;
}

/**
 * Coloca a imagem da ficha (canvas) num PDF A4. Se passar um pouco de uma página (até 1,5×),
 * encolhe pra caber em UMA página; se for bem maior (muitas fotos), pagina normalmente em vez
 * de deixar o texto ilegível.
 */
export function canvasParaPdfA4(
  canvas: HTMLCanvasElement,
  pdf: { internal: { pageSize: { getWidth(): number; getHeight(): number } }; addImage: (...a: any[]) => any; addPage: () => any },
  margem = 5,
  limiteEncolher = 1.5
) {
  if (!canvas.width || !canvas.height) throw new Error("A ficha não foi desenhada (imagem vazia). Tente de novo.");
  const pageW = pdf.internal.pageSize.getWidth();
  const pageH = pdf.internal.pageSize.getHeight();
  const usW = pageW - margem * 2;
  const usH = pageH - margem * 2;
  const img = canvas.toDataURL("image/jpeg", 0.95);
  const altCheia = (canvas.height * usW) / canvas.width;
  if (altCheia <= usH * limiteEncolher) {
    const escala = Math.min(1, usH / altCheia);
    const w = usW * escala;
    const h = altCheia * escala;
    pdf.addImage(img, "JPEG", margem + (usW - w) / 2, margem, w, h);
    return;
  }
  let resto = altCheia;
  let pos = margem;
  pdf.addImage(img, "JPEG", margem, pos, usW, altCheia);
  resto -= usH;
  while (resto > 0) {
    pos = margem - (altCheia - resto);
    pdf.addPage();
    pdf.addImage(img, "JPEG", margem, pos, usW, altCheia);
    resto -= usH;
  }
}
