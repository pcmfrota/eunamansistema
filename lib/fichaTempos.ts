// Tabela "Tempo das atividades" da Ficha de Serviço (ficha online do site, impressão e PDF do
// app). HTML puro com estilos inline — o mesmo resultado em todos os lugares.
import { fmtDuracao, resumoTempos, statusAtividade, tempoAtividade, ROTULO_STATUS, type AtividadeTempo } from "./tempoAtividades";

const esc = (s: unknown) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const dataBR = (d?: string | null) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d ?? ""));
  return m ? `${m[3]}/${m[2]}` : "";
};

/** Linha curta para o cabeçalho de cada atividade: "08:00 às 11:00 · 02h30min (pausas 00h30min)". */
export function textoTempoAtividade(a: AtividadeTempo, dataPadrao?: string | null): string {
  if (!a.hora_inicio && !a.hora_fim) return "";
  const t = statusAtividade(a) === "concluida" ? tempoAtividade(a, dataPadrao) : null;
  const faixa = `${a.hora_inicio || "—"} às ${a.hora_fim || "—"}`;
  return t ? `${faixa} · ${fmtDuracao(t.trabalhado)}${t.pausa ? ` (pausas ${fmtDuracao(t.pausa)})` : ""}` : faixa;
}

/**
 * Tabela das atividades (uma abaixo da outra) com início, término, pausas e duração, e os
 * totais: tempo corrido, mão de obra, interrupções e horas por mecânico. "" se nenhuma
 * atividade tiver horário (nada é inventado).
 */
export function htmlTabelaTempos(atividades: AtividadeTempo[] | null | undefined, dataPadrao?: string | null): string {
  const lista = (atividades || []).filter((a) => String(a.descricao ?? "").trim() || a.hora_inicio);
  if (!lista.some((a) => a.hora_inicio)) return "";
  const r = resumoTempos(lista, dataPadrao);
  // Grade de <div> (não <table>): o CSS geral do site/app (app/globals.css) força cor e
  // tamanho em td/th com !important, o que deixava as linhas apagadas na ficha.
  const colunas = "grid-template-columns:22px minmax(0,2.2fr) minmax(0,1.5fr) 38px 38px 46px 66px 70px;";
  const th = "padding:3px 4px;font-size:7.5px;text-transform:uppercase;letter-spacing:0.4px;color:#374151;font-weight:700;background:#f3f4f6;border-bottom:1px solid #d1d5db;";
  const td = "padding:3px 4px;font-size:8.5px;color:#111827;border-bottom:1px solid #e5e7eb;word-break:break-word;";
  const linhas = lista
    .map((a, i) => {
      const st = statusAtividade(a);
      const t = st === "concluida" ? tempoAtividade(a, dataPadrao) : null;
      const pausas = (a.pausas || []).filter((p) => p.inicio);
      const pausasTxt = pausas.length
        ? pausas.map((p) => `${esc(p.inicio)}–${esc(p.fim || "…")}`).join("<br/>")
        : "—";
      const dur = t ? fmtDuracao(t.trabalhado) : st === "nao_iniciada" ? "não executada" : ROTULO_STATUS[st].toLowerCase();
      return `<div style="display:grid;${colunas}">
        <div style="${td}font-weight:700;">${String(i + 1).padStart(2, "0")}</div>
        <div style="${td}">${esc(a.descricao || "—")}</div>
        <div style="${td}">${esc(a.mecanico_nome || "—")}</div>
        <div style="${td}white-space:nowrap;">${dataBR(a.data) || (a.hora_inicio ? dataBR(dataPadrao) : "") || "—"}</div>
        <div style="${td}white-space:nowrap;">${esc(a.hora_inicio || "—")}</div>
        <div style="${td}white-space:nowrap;">${esc(a.hora_fim || "—")}${t?.viraDia ? " (+1)" : ""}</div>
        <div style="${td}white-space:nowrap;">${pausasTxt}</div>
        <div style="${td}white-space:nowrap;font-weight:800;">${dur}</div>
      </div>`;
    })
    .join("");
  const porMec = r.porMecanico
    .map((m) => `${esc(m.nome)}${m.matricula ? ` (Mat. ${esc(m.matricula)})` : ""}: <b style="color:#111827;">${fmtDuracao(m.minutos)}</b>`)
    .join(" &nbsp;·&nbsp; ");
  const caixa = (rotulo: string, valor: string, dica: string) =>
    `<div style="flex:1;border:1px solid #d1d5db;border-radius:4px;padding:3px 6px;">
       <div style="font-size:7px;text-transform:uppercase;letter-spacing:0.4px;color:#6b7280;font-weight:700;">${rotulo}</div>
       <div style="font-size:11px;font-weight:800;color:#111827;">${valor}</div>
       <div style="font-size:6.5px;color:#9ca3af;">${dica}</div>
     </div>`;
  return `<div style="padding:4px 8px 6px;">
    <p style="font-size:7.5px;text-transform:uppercase;letter-spacing:0.5px;font-weight:800;color:#374151;margin:2px 0 3px;">Tempo das atividades</p>
    <div style="display:grid;${colunas}">
      <div style="${th}">#</div><div style="${th}">Atividade</div><div style="${th}">Mecânico</div><div style="${th}">Data</div>
      <div style="${th}">Início</div><div style="${th}">Término</div><div style="${th}">Pausas</div><div style="${th}">Duração</div>
    </div>
    ${linhas}
    <div style="display:flex;gap:6px;margin-top:5px;">
      ${caixa("Tempo corrido", fmtDuracao(r.corrido), "atividades simultâneas contam 1 vez")}
      ${caixa("Mão de obra", fmtDuracao(r.maoDeObra), "soma das atividades")}
      ${caixa("Interrupções", fmtDuracao(r.interrupcao), "pausas descontadas")}
    </div>
    ${porMec ? `<p style="font-size:8px;color:#374151;margin-top:5px;"><b>Por mecânico:</b> ${porMec}</p>` : ""}
    ${r.semHorario ? `<p style="font-size:7px;color:#9ca3af;margin-top:2px;">${r.semHorario} atividade(s) sem horário não entram nos totais.</p>` : ""}
  </div>`;
}
