// Ficha de Backlog (pendência de manutenção) — mesmo visual e o mesmo motor de PDF da Ficha de
// OS (lib/fichaOS.ts): cabeçalho com logo, seções verdes, campos pontilhados e as evidências
// com legenda. Uma página A4: identificação, pendência, planejamento PCM (quando já
// preenchido) e as fotos.
import { fmtDT, gerarBlobPaginasFicha, pecasFicha } from "./fichaOS";

const { esc, COR, secao, campo, linhaCampos } = pecasFicha;

export type BacklogParaFicha = {
  id?: string | null;
  data_evidencia?: string | null;
  frota?: string | null;
  modulo?: string | null;
  campo_base?: string | null;
  tag?: string | null;
  descricao?: string | null;
  criticidade?: string | null;
  origem?: string | null;
  colaborador?: string | null;
  status?: string | null;
  tipo?: string | null;
  tempo_execucao?: string | null;
  os?: string | null;
  material?: string | null;
  nr_rc?: string | null;
  fornecedor?: string | null;
  data_programacao?: string | null;
  status_programacao?: string | null;
  data_conclusao?: string | null;
  observacao?: string | null;
  complemento_pendente?: boolean | null;
  evidencia_imagens?: string[] | null;
  created_at?: string | null;
  _isPendingSync?: boolean;
};

/** Número curto pra ficha/arquivo (8 primeiros caracteres do id; "LOCAL" se ainda não sincronizou). */
export function numeroBacklog(b: BacklogParaFicha): string {
  const id = String(b.id || "");
  if (!id || id.startsWith("temp_")) return "LOCAL";
  return id.replace(/-/g, "").slice(0, 8).toUpperCase();
}

const vazio = (v: unknown) => v == null || String(v).trim() === "";

function corStatus(st: string) {
  if (st === "ENCERRADO") return { bg: "#d1fae5", tx: "#065f46", bd: "#6ee7b7" };
  if (st === "PROGRAMADO") return { bg: "#ede9fe", tx: "#5b21b6", bd: "#c4b5fd" };
  return { bg: "#fef3c7", tx: "#92400e", bd: "#fcd34d" };
}

export function htmlFichaBacklog(b: BacklogParaFicha, opt: { logoUrl?: string } = {}): string {
  const logo = opt.logoUrl || "logo-eunaman-full.png";
  const st = String(b.status || "PENDENTE").toUpperCase();
  const cs = corStatus(st);
  const critico = String(b.criticidade || "B").toUpperCase() === "A";
  const numero = numeroBacklog(b);
  const placa = (b.frota || "—").trim().toUpperCase();
  const fotos = (b.evidencia_imagens || []).filter(Boolean);

  const planejamento = [b.tipo, b.tempo_execucao, b.os, b.material, b.nr_rc, b.fornecedor, b.data_programacao, b.observacao].some((v) => !vazio(v));

  const criticidadeHtml = critico
    ? `<span style="color:#b91c1c;font-weight:900;">A — CRÍTICO</span>`
    : `<span style="color:#1d4ed8;font-weight:900;">B — NORMAL</span>`;

  const blocoPlanejamento = planejamento
    ? `${linhaCampos(
        campo("Tipo", esc(b.tipo || "—")),
        campo("Tempo de execução", esc(b.tempo_execucao || "—")),
        campo("O.S", esc(b.os || "—")),
        campo("Programação", esc(b.data_programacao ? fmtDT(b.data_programacao) : "—")),
      )}
      ${linhaCampos(
        campo("Material", esc(b.material || "—"), { flex: 1.6 }),
        campo("Nº RC", esc(b.nr_rc || "—")),
        campo("Fornecedor", esc(b.fornecedor || "—")),
        campo("Status programação", esc(b.status_programacao || "—")),
      )}
      ${vazio(b.observacao) ? "" : `<div style="padding:2px 10px 8px;font-size:11px;color:#374151;white-space:pre-wrap;"><b>Observação:</b> ${esc(b.observacao)}</div>`}`
    : `<div style="padding:8px 10px;font-size:11px;color:#92400e;font-weight:700;">⏳ Aguardando complemento do PCM / gestão (tipo, tempo, materiais e programação).</div>`;

  const colunas = fotos.length === 1 ? 1 : 2;
  const alturaFoto = fotos.length <= 2 ? 300 : 230;
  const blocoFotos = fotos.length
    ? `<div style="display:grid;grid-template-columns:repeat(${colunas},1fr);gap:10px;padding:10px;">
        ${fotos.map((src, i) => `
          <div style="border:1px solid ${COR.linha};border-radius:6px;overflow:hidden;background:#fff;">
            <div style="height:${alturaFoto}px;display:flex;align-items:center;justify-content:center;background:#f9fafb;">
              <img src="${esc(src)}" data-ampliar="1" style="max-width:100%;max-height:100%;object-fit:contain;cursor:zoom-in;" />
            </div>
            <div style="padding:5px 8px;border-top:1px solid #e5e7eb;font-size:9px;text-transform:uppercase;letter-spacing:0.5px;color:${COR.sub};font-weight:800;">
              Evidência ${i + 1} · ${esc(placa)} · ${esc(b.data_evidencia ? fmtDT(b.data_evidencia) : "")}
            </div>
          </div>`).join("")}
      </div>`
    : `<div style="padding:8px 10px;font-size:11px;color:${COR.sub};">Sem fotos de evidência.</div>`;

  return `<div class="ficha-oficial" style="border:1.5px solid #111;font-family:Arial,sans-serif;background:#fff;color:#000;line-height:1.3;">
    <div style="display:flex;align-items:center;border-bottom:2px solid #111;padding:8px 12px;gap:12px;">
      <div style="width:130px;height:54px;flex-shrink:0;"><img src="${logo}" style="width:100%;height:100%;object-fit:contain;" /></div>
      <div style="flex:1;text-align:center;">
        <div style="font-size:17px;font-weight:900;letter-spacing:3px;text-transform:uppercase;color:${COR.texto};">Ficha de Backlog</div>
        <div style="font-size:10px;color:${COR.sub};margin-top:3px;">PENDÊNCIA DE MANUTENÇÃO · CONTROLE DE FROTAS</div>
      </div>
      <div style="min-width:150px;text-align:right;">
        <div style="font-size:9px;color:${COR.sub};text-transform:uppercase;font-weight:600;">Nº Backlog</div>
        <div style="font-size:14px;font-weight:900;font-family:monospace;color:${COR.texto};">${esc(numero)}</div>
        <div style="font-size:8px;color:#9ca3af;margin-top:2px;">Lançado em ${fmtDT(b.data_evidencia || b.created_at)}</div>
        <span style="display:inline-block;padding:3px 10px;line-height:14px;border-radius:12px;font-size:10px;font-weight:800;margin-top:4px;background:${cs.bg};color:${cs.tx};border:1px solid ${cs.bd};">${esc(st)}</span>
      </div>
    </div>
    <div style="border-bottom:1px solid #111;">
      ${secao("01. Identificação do Equipamento")}
      ${linhaCampos(
        campo("Placa", esc(placa), { negrito: true }),
        campo("Módulo", esc(b.modulo || "—")),
        campo("Campo / Base", esc(b.campo_base || "—")),
        campo("Data da evidência", esc(b.data_evidencia ? fmtDT(b.data_evidencia) : "—")),
      )}
      ${linhaCampos(
        campo("Criticidade", criticidadeHtml),
        campo("Origem", esc(b.origem || "—")),
        campo("Lançado por", esc(b.colaborador || "—"), { flex: 2 }),
      )}
    </div>
    <div style="border-bottom:1px solid #111;">
      ${secao("02. Descrição da Pendência")}
      <div style="padding:8px 10px;min-height:40px;font-size:12px;font-weight:600;color:${COR.texto};line-height:1.45;white-space:pre-wrap;word-break:break-word;">${esc(b.descricao || "—")}</div>
    </div>
    <div style="border-bottom:1px solid #111;">
      ${secao("03. Planejamento PCM")}
      ${blocoPlanejamento}
    </div>
    <div>
      ${secao(`04. Evidências Fotográficas (${fotos.length})`)}
      ${blocoFotos}
      <div style="display:flex;justify-content:space-between;padding:4px 10px;background:#f9fafb;border-top:1px solid ${COR.linha};font-size:8.5px;color:#9ca3af;">
        <span style="color:#9ca3af;">Gerado em: ${new Date().toLocaleString("pt-BR")}</span>
        <span style="color:${COR.sub};font-weight:700;">EUNAMAN — Sistema de Controle de Manutenção</span>
        <span style="font-family:monospace;color:#9ca3af;">Backlog: ${esc(numero)}</span>
      </div>
    </div>
  </div>`;
}

export function gerarBlobFichaBacklog(b: BacklogParaFicha, opt: { logoUrl?: string } = {}): Promise<Blob> {
  return gerarBlobPaginasFicha([htmlFichaBacklog(b, opt)]);
}
