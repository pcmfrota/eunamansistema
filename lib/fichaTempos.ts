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
  const th = "padding:4px 5px;font-size:8px;text-transform:uppercase;letter-spacing:0.4px;color:#374151;background:#f3f4f6;border-bottom:1px solid #d1d5db;text-align:left;";
  const td = "padding:4px 5px;font-size:9px;color:#111827;border-bottom:1px solid #e5e7eb;vertical-align:top;";
  const linhas = lista
    .map((a, i) => {
      const st = statusAtividade(a);
      const t = st === "concluida" ? tempoAtividade(a, dataPadrao) : null;
      const pausas = (a.pausas || []).filter((p) => p.inicio);
      const pausasTxt = pausas.length
        ? pausas.map((p) => `${esc(p.inicio)}–${esc(p.fim || "…")}`).join("<br/>")
        : "—";
      const dur = t ? fmtDuracao(t.trabalhado) : st === "nao_iniciada" ? "não executada" : ROTULO_STATUS[st].toLowerCase();
      return `<tr>
        <td style="${td}font-weight:700;">${String(i + 1).padStart(2, "0")}</td>
        <td style="${td}">${esc(a.descricao || "—")}</td>
        <td style="${td}">${esc(a.mecanico_nome || "—")}</td>
        <td style="${td}white-space:nowrap;">${dataBR(a.data) || (a.hora_inicio ? dataBR(dataPadrao) : "") || "—"}</td>
        <td style="${td}white-space:nowrap;">${esc(a.hora_inicio || "—")}</td>
        <td style="${td}white-space:nowrap;">${esc(a.hora_fim || "—")}${t?.viraDia ? " (+1)" : ""}</td>
        <td style="${td}white-space:nowrap;">${pausasTxt}</td>
        <td style="${td}white-space:nowrap;font-weight:800;">${dur}</td>
      </tr>`;
    })
    .join("");
  const porMec = r.porMecanico
    .map((m) => `${esc(m.nome)}${m.matricula ? ` (Mat. ${esc(m.matricula)})` : ""}: <b>${fmtDuracao(m.minutos)}</b>`)
    .join(" &nbsp;·&nbsp; ");
  const caixa = (rotulo: string, valor: string, dica: string) =>
    `<div style="flex:1;border:1px solid #d1d5db;border-radius:4px;padding:4px 6px;">
       <div style="font-size:7px;text-transform:uppercase;letter-spacing:0.4px;color:#6b7280;font-weight:700;">${rotulo}</div>
       <div style="font-size:12px;font-weight:800;color:#111827;">${valor}</div>
       <div style="font-size:7px;color:#9ca3af;">${dica}</div>
     </div>`;
  return `<div style="padding:6px 10px 8px;">
    <p style="font-size:8px;text-transform:uppercase;letter-spacing:0.5px;font-weight:800;color:#374151;margin:2px 0 4px;">Tempo das atividades</p>
    <table style="width:100%;border-collapse:collapse;">
      <thead><tr>
        <th style="${th}">#</th><th style="${th}">Atividade</th><th style="${th}">Mecânico</th><th style="${th}">Data</th>
        <th style="${th}">Início</th><th style="${th}">Término</th><th style="${th}">Pausas</th><th style="${th}">Duração</th>
      </tr></thead>
      <tbody>${linhas}</tbody>
    </table>
    <div style="display:flex;gap:6px;margin-top:6px;">
      ${caixa("Tempo corrido", fmtDuracao(r.corrido), "atividades simultâneas contam 1 vez")}
      ${caixa("Mão de obra", fmtDuracao(r.maoDeObra), "soma das atividades")}
      ${caixa("Interrupções", fmtDuracao(r.interrupcao), "pausas descontadas")}
    </div>
    ${porMec ? `<p style="font-size:8px;color:#374151;margin-top:5px;"><b>Por mecânico:</b> ${porMec}</p>` : ""}
    ${r.semHorario ? `<p style="font-size:7px;color:#9ca3af;margin-top:2px;">${r.semHorario} atividade(s) sem horário não entram nos totais.</p>` : ""}
  </div>`;
}
