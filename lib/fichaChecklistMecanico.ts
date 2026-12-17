// Ficha do Checklist Mecânico (entrega/recebimento) — mesmo visual e motor de PDF da ficha da
// Inspeção de Frota MEC (lib/fichaInspecaoMec.ts / lib/fichaOS.ts). Mostra identificação, totais,
// as pendências que viram backlog (itens NC, pneus F e pendências extras, com fotos), o checklist
// completo e o aceite/assinatura do mecânico. Só para registros do formato novo.
import { gerarBlobPaginasFicha, pecasFicha } from "./fichaOS";
import { respostaGeraBacklog, rotuloItemChecklist, secoesChecklistMecanico, type PendenciaExtra } from "./checklistMecanico";

const { esc, COR, secao, campo, linhaCampos } = pecasFicha;
// Todo <span> leva a cor inline: o CSS global pinta span de cinza-claro (globals.css).

export type ChecklistMecanicoParaFicha = {
  id?: string | null;
  placa: string;
  tipo_caminhao: string;
  data_checklist: string;
  movimento?: string | null;
  local?: string | null;
  marca_modelo?: string | null;
  km?: number | null;
  horimetro?: number | null;
  foto_km?: string | null;
  foto_horimetro?: string | null;
  turno?: string | null;
  mecanico?: string | null;
  mecanico_matricula?: string | null;
  /** Outros mecânicos executantes (o principal é `mecanico`, que assina). */
  mecanicos_auxiliares?: { nome: string; matricula?: string | null }[] | null;
  hora_inicio?: string | null;
  hora_fim?: string | null;
  respostas: Record<string, { r?: string; obs?: string; crit?: string; fotos?: string[] }>;
  pendencias?: PendenciaExtra[] | null;
  assinatura_mecanico?: string | null;
  concordou_em?: string | null;
};

export function numeroChecklistMecanico(i: { id?: string | null }): string {
  const id = String(i.id || "");
  return id ? id.replace(/-/g, "").slice(0, 8).toUpperCase() : "—";
}

const dataBR = (iso?: string | null) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ""));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : "—";
};
const num = (v: unknown) => (v === null || v === undefined || v === "" ? "—" : String(v).replace(".", ","));
const dataHoraBR = (iso?: string | null) => {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
};

const COR_RESP: Record<string, { bg: string; tx: string }> = {
  C: { bg: "#d1fae5", tx: "#065f46" },
  N: { bg: "#d1fae5", tx: "#065f46" },
  M: { bg: "#fef3c7", tx: "#92400e" },
  NC: { bg: "#dc2626", tx: "#ffffff" },
  F: { bg: "#dc2626", tx: "#ffffff" },
  NA: { bg: "#e5e7eb", tx: "#374151" },
};
const selo = (r?: string) => {
  const c = COR_RESP[r || ""] || { bg: "#fef3c7", tx: "#92400e" };
  return `<span style="display:inline-block;min-width:26px;text-align:center;padding:1px 4px;border-radius:4px;font-size:8.5px;font-weight:900;background:${c.bg};color:${c.tx};">${esc(r || "—")}</span>`;
};
const fotosHtml = (fotos: string[]) =>
  fotos.length
    ? `<div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:6px;">${fotos.map((f) => `<div style="width:180px;height:130px;border:1px solid ${COR.linha};border-radius:4px;display:flex;align-items:center;justify-content:center;background:#f9fafb;overflow:hidden;"><img src="${esc(f)}" data-ampliar="1" style="max-width:100%;max-height:100%;object-fit:contain;" /></div>`).join("")}</div>`
    : "";
const critHtml = (crit?: string) =>
  String(crit || "B").toUpperCase() === "A" ? `<b style="color:#b91c1c;">A — CRÍTICO</b>` : `<b style="color:#1d4ed8;">B — NORMAL</b>`;

export function htmlFichaChecklistMecanico(i: ChecklistMecanicoParaFicha, opt: { logoUrl?: string; aguardandoAssinatura?: boolean } = {}): string {
  const logo = opt.logoUrl || "logo-eunaman-full.png";
  const secoes = secoesChecklistMecanico(i.tipo_caminhao);
  const resp = i.respostas || {};
  const extras = (i.pendencias || []).filter((p) => p && String(p.desc || "").trim());
  let c = 0, nc = 0, na = 0;
  for (const s of secoes) for (const it of s.itens) {
    const r = resp[it.id]?.r;
    if (respostaGeraBacklog(r)) nc++; else if (r === "NA") na++; else if (r) c++;
  }
  const total = secoes.reduce((n, s) => n + s.itens.length, 0);

  const ncs = secoes.flatMap((s) => s.itens.filter((it) => respostaGeraBacklog(resp[it.id]?.r)).map((it) => ({ s, it, r: resp[it.id] })));
  const linhasNC = ncs.map(({ s, it, r }, k) => `<div style="padding:8px 10px;border-top:${k ? "1px solid #e5e7eb" : "0"};">
      <div style="font-size:9px;color:${COR.sub};text-transform:uppercase;font-weight:800;letter-spacing:0.5px;">${esc(s.titulo)}</div>
      <div style="font-size:11.5px;font-weight:700;color:${COR.texto};margin-top:2px;">${esc(rotuloItemChecklist(it))}${r.r === "F" ? ` <span style="color:#b91c1c;">(pneu em fim de vida)</span>` : ""}</div>
      <div style="font-size:11px;color:#b91c1c;margin-top:3px;white-space:pre-wrap;"><b>Defeito / ação:</b> ${esc(r.obs || "—")}</div>
      <div style="font-size:10px;margin-top:2px;color:${COR.texto};">Criticidade do backlog: ${critHtml(r.crit)}</div>
      ${fotosHtml((r.fotos || []).filter(Boolean))}
    </div>`);
  const linhasExtra = extras.map((p, k) => `<div style="padding:8px 10px;border-top:${ncs.length || k ? "1px solid #e5e7eb" : "0"};">
      <div style="font-size:9px;color:${COR.sub};text-transform:uppercase;font-weight:800;letter-spacing:0.5px;">Pendência adicional ${k + 1}</div>
      <div style="font-size:11.5px;font-weight:700;color:${COR.texto};margin-top:2px;white-space:pre-wrap;">${esc(p.desc)}</div>
      <div style="font-size:10px;margin-top:2px;color:${COR.texto};">Criticidade do backlog: ${critHtml(p.crit)}</div>
      ${fotosHtml((p.fotos || []).filter(Boolean))}
    </div>`);
  const nBacklogs = ncs.length + extras.length;
  const blocoPendencias = nBacklogs
    ? [...linhasNC, ...linhasExtra].join("")
    : `<div style="padding:8px 10px;font-size:11px;color:#065f46;font-weight:700;">Nenhuma pendência.</div>`;

  const blocoChecklist = secoes.map((s) => `
    <div style="break-inside:avoid;">
      <div style="padding:4px 10px;background:#f3f4f6;font-size:9px;font-weight:900;text-transform:uppercase;color:#374151;border-top:1px solid ${COR.linha};">${esc(s.titulo)}</div>
      <div style="display:grid;grid-template-columns:1fr 1fr;column-gap:12px;padding:3px 10px 5px;">
        ${s.itens.map((it) => `<div style="display:flex;gap:6px;align-items:flex-start;padding:2px 0;font-size:9.5px;color:${COR.texto};line-height:1.25;">${selo(resp[it.id]?.r)}<span style="color:${COR.texto};"><b>${esc(it.num)}</b> ${esc(it.grupo)}${it.campo ? ` · <b>${esc(it.campo)}</b>` : ""}</span></div>`).join("")}
      </div>
    </div>`).join("");

  // Outros mecânicos executantes (lista vazia nos checklists antigos).
  const auxiliares = (Array.isArray(i.mecanicos_auxiliares) ? i.mecanicos_auxiliares : []).filter((m) => m && String(m.nome || "").trim());

  // Fotos do painel (KM / horímetro), quando houver.
  const paineis = [["Foto do KM", i.foto_km], ["Foto do horímetro", i.foto_horimetro]].filter(([, f]) => f) as [string, string][];
  const fotosPainel = paineis.length
    ? `<div style="display:flex;flex-wrap:wrap;gap:10px;padding:6px 10px 10px;">${paineis.map(([t, f]) => `<div><div style="font-size:9px;color:${COR.sub};text-transform:uppercase;font-weight:700;margin-bottom:3px;">${t}</div><div style="width:180px;height:130px;border:1px solid ${COR.linha};border-radius:4px;display:flex;align-items:center;justify-content:center;background:#f9fafb;overflow:hidden;"><img src="${esc(f)}" data-ampliar="1" style="max-width:100%;max-height:100%;object-fit:contain;" /></div></div>`).join("")}</div>`
    : "";

  const blocoAssinatura = i.assinatura_mecanico
    ? `<img src="${esc(i.assinatura_mecanico)}" style="max-width:260px;max-height:80px;object-fit:contain;" />`
    : `<div style="height:60px;display:flex;align-items:center;font-size:10px;color:#92400e;font-weight:700;">${opt.aguardandoAssinatura ? "Assinatura do mecânico: confira a ficha e assine abaixo, na tela." : "Sem assinatura."}</div>`;

  return `<div class="ficha-oficial" style="border:1.5px solid #111;font-family:Arial,sans-serif;background:#fff;color:#000;line-height:1.3;">
    <div style="display:flex;align-items:center;border-bottom:2px solid #111;padding:8px 12px;gap:12px;">
      <div style="width:130px;height:54px;flex-shrink:0;"><img src="${logo}" style="width:100%;height:100%;object-fit:contain;" /></div>
      <div style="flex:1;text-align:center;">
        <div style="font-size:16px;font-weight:900;letter-spacing:2px;text-transform:uppercase;color:${COR.texto};">Checklist Mecânico</div>
        <div style="font-size:10px;color:${COR.sub};margin-top:3px;">CAMINHÃO ${esc(String(i.tipo_caminhao || "").toUpperCase())} · ENTREGA / RECEBIMENTO</div>
      </div>
      <div style="min-width:150px;text-align:right;">
        <div style="font-size:9px;color:${COR.sub};text-transform:uppercase;font-weight:600;">Nº Checklist</div>
        <div style="font-size:14px;font-weight:900;font-family:monospace;color:${COR.texto};">${esc(numeroChecklistMecanico(i))}</div>
        <div style="font-size:8px;color:#9ca3af;margin-top:2px;">Checklist de ${dataBR(i.data_checklist)}</div>
      </div>
    </div>
    <div style="border-bottom:1px solid #111;">
      ${secao("01. Identificação")}
      ${linhaCampos(campo("Placa", esc(i.placa), { negrito: true }), campo("Tipo", esc(i.tipo_caminhao)), campo("Núcleo / módulo", esc(i.local || "—")), campo("Data", dataBR(i.data_checklist)))}
      ${linhaCampos(campo("Entrada / liberação", esc(i.movimento || "—")), campo("Marca / modelo", esc(i.marca_modelo || "—")), campo("KM", num(i.km)), campo("Horímetro", num(i.horimetro)))}
      ${linhaCampos(campo("Executante (mecânico)", `${esc(i.mecanico || "—")}${i.mecanico_matricula ? ` · Mat. ${esc(i.mecanico_matricula)}` : ""}`, { flex: 2 }), campo("Turno", esc(i.turno || "—")), campo("Hora início", esc(i.hora_inicio || "—")), campo("Hora término", esc(i.hora_fim || "—")))}
      ${auxiliares.length ? linhaCampos(campo(auxiliares.length > 1 ? "Outros executantes (mecânicos)" : "2º executante (mecânico)", auxiliares.map((m) => `${esc(m.nome)}${m.matricula ? ` · Mat. ${esc(m.matricula)}` : ""}`).join("<br>"))) : ""}
      ${fotosPainel}
    </div>
    <div style="border-bottom:1px solid #111;">
      ${secao("02. Resumo do que foi feito")}
      <div style="display:flex;gap:8px;padding:8px 10px;">
        ${[["Itens verificados", `${c + nc + na}/${total}`, COR.texto], ["Conformes", String(c), "#065f46"], ["Não conformes", String(nc), "#b91c1c"], ["Não se aplica", String(na), "#374151"], ["Pendências extras", String(extras.length), "#b91c1c"], ["Backlogs gerados", String(nBacklogs), "#b91c1c"]]
          .map(([t, v, cor]) => `<div style="flex:1;border:1px solid ${COR.linha};border-radius:6px;padding:6px;text-align:center;"><div style="font-size:16px;font-weight:900;color:${cor};">${v}</div><div style="font-size:8.5px;color:${COR.sub};text-transform:uppercase;font-weight:700;">${t}</div></div>`).join("")}
      </div>
      <div style="padding:0 10px 8px;font-size:10px;color:${COR.sub};">Cada item não conforme (pneu em fim de vida incluso) e cada pendência adicional gera um backlog PENDENTE da placa. Pneus: N normal, M meia vida, F fim de vida.</div>
    </div>
    <div style="border-bottom:1px solid #111;">
      ${secao(`03. Pendências que vão para o backlog (${nBacklogs})`)}
      ${blocoPendencias}
    </div>
    <div style="border-bottom:1px solid #111;">
      ${secao("04. Checklist completo")}
      ${blocoChecklist}
    </div>
    <div>
      ${secao("05. Aceite e assinatura do mecânico")}
      <div style="padding:8px 10px;font-size:11px;color:${COR.texto};">Declaro que conferi esta ficha e concordo com todos os dados lançados neste checklist.</div>
      <div style="display:flex;align-items:flex-end;gap:16px;padding:0 10px 10px;">
        <div style="flex:1;border-bottom:1px solid #111;padding-bottom:4px;">${blocoAssinatura}</div>
        <div style="min-width:200px;font-size:10px;color:${COR.texto};">
          <div><b>${esc(i.mecanico || "—")}</b>${i.mecanico_matricula ? ` · Mat. ${esc(i.mecanico_matricula)}` : ""}</div>
          <div style="color:${COR.sub};">Aceite em: ${i.concordou_em ? dataHoraBR(i.concordou_em) : "—"}</div>
        </div>
      </div>
      <div style="display:flex;justify-content:space-between;padding:4px 10px;background:#f9fafb;border-top:1px solid ${COR.linha};font-size:8.5px;color:#9ca3af;">
        <span style="color:#9ca3af;">Gerado em: ${new Date().toLocaleString("pt-BR")}</span>
        <span style="color:${COR.sub};font-weight:700;">EUNAMAN — Sistema de Controle de Manutenção</span>
      </div>
    </div>
  </div>`;
}

export function gerarBlobFichaChecklistMecanico(i: ChecklistMecanicoParaFicha, opt: { logoUrl?: string } = {}): Promise<Blob> {
  return gerarBlobPaginasFicha([htmlFichaChecklistMecanico(i, opt)]);
}
