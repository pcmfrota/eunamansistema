// Ficha da Inspeção de Frota MEC — mesmo visual e motor de PDF da Ficha de OS/Backlog
// (lib/fichaOS.ts). Mostra tudo o que foi lançado: identificação, totais, os itens não
// conformes com a descrição e as fotos, o checklist completo e o aceite/assinatura do mecânico.
// Usada na conferência antes de salvar (sem assinatura ainda) e depois, pra ver/baixar/compartilhar.
import { gerarBlobPaginasFicha, pecasFicha } from "./fichaOS";
import { TIPOS_INSPECAO_MEC, secoesInspecaoMec, type TipoInspecaoMec } from "./inspecaoFrotaMec";

const { esc, COR, secao, campo, linhaCampos } = pecasFicha;
// Todo <span> leva a cor inline: o CSS global do sistema pinta span de cinza-claro (globals.css)
// e, sem isso, o texto some quando a ficha é exibida dentro do app.

export type InspecaoMecParaFicha = {
  id?: string | null;
  placa: string;
  tipo_checklist: string;
  data_inspecao: string;
  hora_inicio?: string | null;
  hora_fim?: string | null;
  frota_prefixo?: string | null;
  numero_os?: string | null;
  km_inicial?: number | null;
  km_final?: number | null;
  horimetro?: number | null;
  motorista?: string | null;
  mecanico?: string | null;
  mecanico_matricula?: string | null;
  turno?: string | null;
  modulo?: string | null;
  respostas: Record<string, { r?: string; obs?: string; crit?: string; fotos?: string[] }>;
  qtd_conforme?: number;
  qtd_nc?: number;
  qtd_na?: number;
  total_itens?: number;
  assinatura_mecanico?: string | null;
  concordou_em?: string | null;
};

export function numeroInspecaoMec(i: { id?: string | null }): string {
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
  NC: { bg: "#dc2626", tx: "#ffffff" },
  NA: { bg: "#e5e7eb", tx: "#374151" },
};
const selo = (r?: string) => {
  const c = COR_RESP[r || ""] || { bg: "#fef3c7", tx: "#92400e" };
  return `<span style="display:inline-block;min-width:26px;text-align:center;padding:1px 4px;border-radius:4px;font-size:8.5px;font-weight:900;background:${c.bg};color:${c.tx};">${esc(r || "—")}</span>`;
};

/**
 * @param opt.aguardandoAssinatura conferência antes de salvar: o quadro de assinatura avisa que
 *   ela é feita logo abaixo da ficha, na tela.
 */
export function htmlFichaInspecaoMec(i: InspecaoMecParaFicha, opt: { logoUrl?: string; aguardandoAssinatura?: boolean } = {}): string {
  const logo = opt.logoUrl || "logo-eunaman-full.png";
  const tipo = i.tipo_checklist as TipoInspecaoMec;
  const secoes = TIPOS_INSPECAO_MEC[tipo] ? secoesInspecaoMec(tipo) : [];
  const resp = i.respostas || {};
  let c = 0, nc = 0, na = 0;
  for (const s of secoes) for (const it of s.itens) {
    const r = resp[it.id]?.r;
    if (r === "C") c++; else if (r === "NC") nc++; else if (r === "NA") na++;
  }
  const total = secoes.reduce((n, s) => n + s.itens.length, 0);

  const ncs = secoes.flatMap((s) => s.itens.filter((it) => resp[it.id]?.r === "NC").map((it) => ({ s, it, r: resp[it.id] })));
  const blocoNC = ncs.length
    ? ncs.map(({ s, it, r }, k) => {
        const fotos = (r.fotos || []).filter(Boolean);
        const critA = String(r.crit || "B").toUpperCase() === "A";
        return `<div style="padding:8px 10px;border-top:${k ? "1px solid #e5e7eb" : "0"};">
          <div style="font-size:9px;color:${COR.sub};text-transform:uppercase;font-weight:800;letter-spacing:0.5px;">${esc(s.id === "seg" ? s.titulo : `${s.id}. ${s.titulo}`)}</div>
          <div style="font-size:11.5px;font-weight:700;color:${COR.texto};margin-top:2px;">${s.id === "seg" ? "" : `${esc(it.id)} `}${esc(it.texto)}</div>
          <div style="font-size:11px;color:#b91c1c;margin-top:3px;white-space:pre-wrap;"><b>Defeito / ação:</b> ${esc(r.obs || "—")}</div>
          <div style="font-size:10px;margin-top:2px;">Criticidade do backlog: ${critA ? `<b style="color:#b91c1c;">A — CRÍTICO</b>` : `<b style="color:#1d4ed8;">B — NORMAL</b>`}</div>
          ${fotos.length ? `<div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:6px;">${fotos.map((f) => `<div style="width:180px;height:130px;border:1px solid ${COR.linha};border-radius:4px;display:flex;align-items:center;justify-content:center;background:#f9fafb;overflow:hidden;"><img src="${esc(f)}" data-ampliar="1" style="max-width:100%;max-height:100%;object-fit:contain;" /></div>`).join("")}</div>` : ""}
        </div>`;
      }).join("")
    : `<div style="padding:8px 10px;font-size:11px;color:#065f46;font-weight:700;">Nenhum item não conforme.</div>`;

  // Checklist completo em duas colunas (selo C/NC/NA + item).
  const blocoChecklist = secoes.map((s) => `
    <div style="break-inside:avoid;">
      <div style="padding:4px 10px;background:#f3f4f6;font-size:9px;font-weight:900;text-transform:uppercase;color:#374151;border-top:1px solid ${COR.linha};">${esc(s.id === "seg" ? s.titulo : `${s.id}. ${s.titulo}`)}</div>
      <div style="display:grid;grid-template-columns:1fr 1fr;column-gap:12px;padding:3px 10px 5px;">
        ${s.itens.map((it) => `<div style="display:flex;gap:6px;align-items:flex-start;padding:2px 0;font-size:9.5px;color:${COR.texto};line-height:1.25;">${selo(resp[it.id]?.r)}<span style="color:${COR.texto};">${s.id === "seg" ? "" : `<b>${esc(it.id)}</b> `}${esc(it.texto)}</span></div>`).join("")}
      </div>
    </div>`).join("");

  const blocoAssinatura = i.assinatura_mecanico
    ? `<img src="${esc(i.assinatura_mecanico)}" style="max-width:260px;max-height:80px;object-fit:contain;" />`
    : `<div style="height:60px;display:flex;align-items:center;font-size:10px;color:#92400e;font-weight:700;">${opt.aguardandoAssinatura ? "Assinatura do mecânico: confira a ficha e assine abaixo, na tela." : "Sem assinatura."}</div>`;

  return `<div class="ficha-oficial" style="border:1.5px solid #111;font-family:Arial,sans-serif;background:#fff;color:#000;line-height:1.3;">
    <div style="display:flex;align-items:center;border-bottom:2px solid #111;padding:8px 12px;gap:12px;">
      <div style="width:130px;height:54px;flex-shrink:0;"><img src="${logo}" style="width:100%;height:100%;object-fit:contain;" /></div>
      <div style="flex:1;text-align:center;">
        <div style="font-size:16px;font-weight:900;letter-spacing:2px;text-transform:uppercase;color:${COR.texto};">Ficha de Inspeção de Frota</div>
        <div style="font-size:10px;color:${COR.sub};margin-top:3px;">CHECKLIST DE INSPEÇÃO DE CAMPO · ${esc((TIPOS_INSPECAO_MEC[tipo] || i.tipo_checklist || "").toUpperCase())}</div>
      </div>
      <div style="min-width:150px;text-align:right;">
        <div style="font-size:9px;color:${COR.sub};text-transform:uppercase;font-weight:600;">Nº Inspeção</div>
        <div style="font-size:14px;font-weight:900;font-family:monospace;color:${COR.texto};">${esc(numeroInspecaoMec(i))}</div>
        <div style="font-size:8px;color:#9ca3af;margin-top:2px;">Inspeção de ${dataBR(i.data_inspecao)}</div>
      </div>
    </div>
    <div style="border-bottom:1px solid #111;">
      ${secao("01. Identificação")}
      ${linhaCampos(campo("Placa", esc(i.placa), { negrito: true }), campo("Tipo", esc(TIPOS_INSPECAO_MEC[tipo] || i.tipo_checklist)), campo("Módulo", esc(i.modulo || "—")), campo("Data", dataBR(i.data_inspecao)))}
      ${linhaCampos(campo("Hora início", esc(i.hora_inicio || "—")), campo("Hora término", esc(i.hora_fim || "—")), campo("KM inicial", num(i.km_inicial)), campo("KM final", num(i.km_final)))}
      ${linhaCampos(campo("Horímetro", num(i.horimetro)), campo("O.S.", esc(i.numero_os || "—")), campo("Frota / prefixo", esc(i.frota_prefixo || "—")), campo("Turno", esc(i.turno || "—")))}
      ${linhaCampos(campo("Mecânico responsável", `${esc(i.mecanico || "—")}${i.mecanico_matricula ? ` · Mat. ${esc(i.mecanico_matricula)}` : ""}`, { flex: 2 }), campo("Motorista / operador", esc(i.motorista || "—"), { flex: 2 }))}
    </div>
    <div style="border-bottom:1px solid #111;">
      ${secao("02. Resumo do que foi feito")}
      <div style="display:flex;gap:8px;padding:8px 10px;">
        ${[["Itens verificados", `${c + nc + na}/${total}`, COR.texto], ["Conformes", String(c), "#065f46"], ["Não conformes", String(nc), "#b91c1c"], ["Não se aplica", String(na), "#374151"], ["Backlogs gerados", String(nc), "#b91c1c"]]
          .map(([t, v, cor]) => `<div style="flex:1;border:1px solid ${COR.linha};border-radius:6px;padding:6px;text-align:center;"><div style="font-size:16px;font-weight:900;color:${cor};">${v}</div><div style="font-size:8.5px;color:${COR.sub};text-transform:uppercase;font-weight:700;">${t}</div></div>`).join("")}
      </div>
      <div style="padding:0 10px 8px;font-size:10px;color:${COR.sub};">Cada item não conforme gera um backlog da placa (origem MVE) e a inspeção marca a placa no calendário de Inspeção da Frota.</div>
    </div>
    <div style="border-bottom:1px solid #111;">
      ${secao(`03. Itens não conformes (${nc})`)}
      ${blocoNC}
    </div>
    <div style="border-bottom:1px solid #111;">
      ${secao("04. Checklist completo")}
      ${blocoChecklist}
    </div>
    <div>
      ${secao("05. Aceite e assinatura do mecânico")}
      <div style="padding:8px 10px;font-size:11px;color:${COR.texto};">Declaro que conferi esta ficha e concordo com todos os dados lançados nesta inspeção.</div>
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

export function gerarBlobFichaInspecaoMec(i: InspecaoMecParaFicha, opt: { logoUrl?: string } = {}): Promise<Blob> {
  return gerarBlobPaginasFicha([htmlFichaInspecaoMec(i, opt)]);
}
