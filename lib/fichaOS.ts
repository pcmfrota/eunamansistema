// Ficha Oficial de O.S — gerador ÚNICO usado pelo app de campo (pré-visualização e PDF) e
// pelo site (ficha na tela, impressão e PDF). HTML puro com estilos inline, então sai igual em
// todos os lugares (e não sofre com o CSS do tema, que força cores em h1/td/th).
//
// Página 1: identificação, datas, validação, classificação, atividades (Qtd, descrição,
//           mecânico, data, início, término, duração), controle de mão de obra, observações e
//           assinaturas.
// Página 2: evidências fotográficas — cada foto com a descrição e o mecânico executor embaixo.

import { fmtDuracao, resumoTempos, statusAtividade, tempoAtividade, dataLocal, ROTULO_STATUS } from "./tempoAtividades";
import { htmlAssinaturasFicha, canvasParaPdfA4, type CargoDadoFicha } from "./fichaAssinaturas";
import { rotuloTipoManutencao } from "./tipoManutencao";

export type AtividadeFicha = {
  descricao?: string | null;
  hora_inicio?: string | null;
  hora_fim?: string | null;
  foto?: string | null;
  mecanico_nome?: string | null;
  mecanico_matricula?: string | null;
  mecanico_assinatura?: string | null;
  mecanico_id?: string | null;
  data?: string | null;
};

export type OSParaFicha = {
  id: string;
  numero_os: string;
  placa?: string | null;
  modulo?: string | null;
  status?: string | null;
  data_abertura: string;
  data_fechamento?: string | null;
  horas_manutencao?: number | null;
  descricao?: string | null;
  descricoes_atividade?: AtividadeFicha[] | null;
  horimetro?: number | null;
  km?: number | null;
  foto_horimetro?: string | null;
  foto_km?: string | null;
  operacao_tipo?: string | null;
  local?: string | null;
  classe?: string | null;
  tipo_manutencao?: string | null;
  foi_enviado_reserva?: boolean | null;
  qual_reserva?: string | null;
  horas_reserva_chegou?: string | null;
  horario_parada?: string | null;
  motivo?: string | null;
  sistema?: string | null;
  sub_sistema?: string | null;
  componente?: string | null;
  observacoes?: string | null;
  mecanicos?: string[] | null;
  created_at?: string | null;
  created_by_nome?: string | null;
  aprovado?: boolean | null;
  aprovado_pcm?: boolean | null;
  aprovado_pcm_por_nome?: string | null;
  aprovado_pcm_em?: string | null;
  aprovado_supervisor?: boolean | null;
  aprovado_supervisor_por_nome?: string | null;
  aprovado_supervisor_em?: string | null;
  assinatura_mecanico?: string | null;
  fotos?: string[] | null;
};

export type OpcoesFicha = {
  /** endereço do logo (padrão relativo; a janela de impressão precisa do absoluto) */
  logoUrl?: string;
  /** Análise PCM (DM/DO) — só o site calcula (depende da escala da frota) */
  analisePCM?: { dm: string; doTexto: string; doPositivo: boolean } | null;
};

// ─── utilitários ───────────────────────────────────────────────────────────────
const esc = (s: unknown) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function fmtDT(s: string | null | undefined) {
  if (!s) return "—";
  const clean = s.slice(0, 16);
  if (!clean.includes("T")) return s;
  const [datePart, timePart] = clean.split("T");
  const [y, m, d] = datePart.split("-");
  return `${d}/${m}/${y} ${timePart}`;
}

function diffEmMinutos(abertura: string, fechamento: string | null | undefined): number {
  const ontem = new Date();
  ontem.setDate(ontem.getDate() - 1);
  ontem.setHours(23, 59, 59, 999);
  const dFim = fechamento ? new Date(fechamento) : ontem;
  const diff = Math.floor((dFim.getTime() - new Date(abertura).getTime()) / 60000);
  return diff > 0 ? diff : 0;
}

export function formatMinutesToHms(totalMin: number): string {
  return `${String(Math.floor(totalMin / 60)).padStart(2, "0")}:${String(totalMin % 60).padStart(2, "0")}`;
}

function formatDiasHorasMin(totalMin: number): string {
  const dias = Math.floor(totalMin / 1440);
  const partes: string[] = [];
  if (dias > 0) partes.push(`${dias}d`);
  partes.push(`${Math.floor((totalMin % 1440) / 60)}h`, `${totalMin % 60}min`);
  return partes.join(" ");
}

/** Tempo total da OS em minutos (horas_manutencao ou parada/abertura → fechamento). */
export function minutosTotaisOS(os: OSParaFicha): number {
  return os.horas_manutencao != null ? Math.round(os.horas_manutencao * 60) : diffEmMinutos(os.horario_parada || os.data_abertura, os.data_fechamento);
}

/** Assinaturas: formato novo (mecanicos/matriculas/cargos{nome,matricula,assinatura}), anterior e string simples antiga. */
export function parseAssinaturas(raw: string | null | undefined) {
  const vazio = { assinaturas: [] as string[], matriculas: [] as string[], cargos: {} as Record<string, CargoDadoFicha> };
  if (!raw) return vazio;
  try {
    const p = JSON.parse(raw);
    if (p && typeof p === "object" && !Array.isArray(p) && "mecanicos" in p) {
      const cargos: Record<string, CargoDadoFicha> = {};
      Object.entries((p.cargos || {}) as Record<string, any>).forEach(([k, v]) => {
        cargos[k] = typeof v === "string" ? { nome: "", matricula: "", assinatura: v } : (v as CargoDadoFicha);
      });
      return { assinaturas: p.mecanicos || [], matriculas: p.matriculas || [], cargos };
    }
    if (Array.isArray(p)) return { ...vazio, assinaturas: p };
  } catch {}
  return { ...vazio, assinaturas: [raw] };
}

/** descricoes_atividade pode chegar como array ou como a string JSON (registro offline). */
export function normalizarAtividades(val: unknown): AtividadeFicha[] {
  if (Array.isArray(val)) return val;
  if (typeof val === "string") {
    try {
      const p = JSON.parse(val);
      return Array.isArray(p) ? p : [];
    } catch {}
  }
  return [];
}

const dataBR = (d?: string | null) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d ?? ""));
  return m ? `${m[3]}/${m[2]}` : "";
};

// ─── peças do layout ──────────────────────────────────────────────────────────
const COR = { verde: "#1a5c1a", texto: "#111827", sub: "#6b7280", linha: "#d1d5db" };

const secao = (t: string) =>
  `<div style="background:${COR.verde};color:#fff;font-size:10px;font-weight:900;text-transform:uppercase;letter-spacing:1.4px;padding:5px 10px;line-height:14px;">${t}</div>`;

const campo = (label: string, valor: string, opt: { negrito?: boolean; verde?: boolean; flex?: number } = {}) =>
  `<div style="flex:${opt.flex ?? 1};min-width:0;padding:0 8px 7px;display:flex;flex-direction:column;gap:2px;">
    <span style="font-size:8.5px;color:${COR.sub};text-transform:uppercase;letter-spacing:0.8px;font-weight:600;">${label}</span>
    <span style="font-size:12px;font-weight:${opt.negrito ? 900 : 600};color:${opt.verde ? COR.verde : COR.texto};border-bottom:1px dotted #9ca3af;padding-bottom:2px;word-break:break-word;">${valor}</span>
  </div>`;

const linhaCampos = (...campos: string[]) => `<div style="display:flex;padding:7px 2px 0;">${campos.join("")}</div>`;

/** Peças de layout compartilhadas com as outras fichas (lib/fichaBacklog.ts). */
export const pecasFicha = { esc, COR, secao, campo, linhaCampos };

function cabecalho(os: OSParaFicha, logo: string, subtitulo: string) {
  const st = os.status === "Fechada" || os.status === "Concluída"
    ? { bg: "#d1fae5", tx: "#065f46", bd: "#6ee7b7" }
    : os.status === "Programado" ? { bg: "#ede9fe", tx: "#5b21b6", bd: "#c4b5fd" } : { bg: "#dbeafe", tx: "#1e40af", bd: "#93c5fd" };
  return `<div style="display:flex;align-items:center;border-bottom:2px solid #111;padding:8px 12px;gap:12px;">
    <div style="width:130px;height:54px;flex-shrink:0;"><img src="${logo}" style="width:100%;height:100%;object-fit:contain;" /></div>
    <div style="flex:1;text-align:center;">
      <div style="font-size:17px;font-weight:900;letter-spacing:3px;text-transform:uppercase;color:${COR.texto};">Ficha de Ordem de Serviço</div>
      <div style="font-size:10px;color:${COR.sub};margin-top:3px;">${subtitulo}</div>
    </div>
    <div style="min-width:150px;text-align:right;">
      <div style="font-size:9px;color:${COR.sub};text-transform:uppercase;font-weight:600;">Nº O.S</div>
      <div style="font-size:14px;font-weight:900;font-family:monospace;color:${COR.texto};">${esc(os.numero_os)}</div>
      <div style="font-size:8px;color:#9ca3af;margin-top:2px;">Emitida em ${fmtDT(os.created_at || os.data_abertura)}</div>
      <span style="display:inline-block;padding:3px 10px;line-height:14px;border-radius:12px;font-size:10px;font-weight:800;margin-top:4px;background:${st.bg};color:${st.tx};border:1px solid ${st.bd};">${esc(os.status || "Aberta")}</span>
    </div>
  </div>`;
}

/** Tabela de atividades (Qtd, descrição, mecânico, data, início, término, duração) + controle de mão de obra. */
export function htmlAtividadesFicha(atividades: AtividadeFicha[], dataPadrao?: string | null, descricaoLegada?: string | null): string {
  const lista = atividades.filter((a) => String(a.descricao ?? "").trim() || a.hora_inicio);
  if (!lista.length) {
    return `<div style="padding:8px 10px;min-height:40px;font-size:11.5px;font-weight:600;color:#b45309;line-height:1.5;white-space:pre-wrap;">${esc(descricaoLegada || "—")}</div>`;
  }
  // Grade de <div> (não <table>): o CSS geral força cor/tamanho em td/th com !important.
  const colunas = "grid-template-columns:36px minmax(0,3fr) minmax(0,1.7fr) 50px 50px 64px 76px;";
  const th = `padding:5px 6px;font-size:8.5px;text-transform:uppercase;letter-spacing:0.5px;color:#374151;font-weight:800;background:#f3f4f6;border-bottom:1px solid ${COR.linha};`;
  const td = `padding:5px 6px;font-size:10.5px;color:${COR.texto};border-bottom:1px solid #e5e7eb;word-break:break-word;`;
  const linhas = lista
    .map((a, i) => {
      const st = statusAtividade(a);
      const t = st === "concluida" ? tempoAtividade(a, dataPadrao) : null;
      const dur = t ? fmtDuracao(t.minutos) : st === "nao_iniciada" ? "não executada" : ROTULO_STATUS[st].toLowerCase();
      return `<div style="display:grid;${colunas}">
        <div style="${td}font-weight:800;text-align:center;">${String(i + 1).padStart(2, "0")}</div>
        <div style="${td}font-weight:600;">${esc(a.descricao || "—")}</div>
        <div style="${td}">${esc(a.mecanico_nome || "—")}${a.mecanico_matricula ? `<div style="font-size:8.5px;color:${COR.sub};">Mat. ${esc(a.mecanico_matricula)}</div>` : ""}</div>
        <div style="${td}white-space:nowrap;">${dataBR(a.data) || (a.hora_inicio ? dataBR(dataPadrao) : "") || "—"}</div>
        <div style="${td}white-space:nowrap;">${esc(a.hora_inicio || "—")}</div>
        <div style="${td}white-space:nowrap;">${esc(a.hora_fim || "—")}${t?.viraDia ? " (+1)" : ""}</div>
        <div style="${td}white-space:nowrap;font-weight:800;">${dur}</div>
      </div>`;
    })
    .join("");
  const r = resumoTempos(lista, dataPadrao);
  const porMec = r.porMecanico
    .map((m) => `<div style="display:flex;justify-content:space-between;gap:8px;font-size:10px;color:${COR.texto};padding:2px 0;border-bottom:1px dotted #e5e7eb;">
        <span style="color:${COR.texto};">${esc(m.nome)}${m.matricula ? ` <span style="color:${COR.sub};">· Mat. ${esc(m.matricula)}</span>` : ""}</span>
        <span style="font-weight:800;white-space:nowrap;color:${COR.texto};">${fmtDuracao(m.minutos)} <span style="font-weight:600;color:${COR.sub};">(${m.atividades} ativ.)</span></span>
      </div>`)
    .join("");
  const maoDeObra = r.medidas
    ? `<div style="display:flex;gap:10px;margin:8px 10px 2px;border:1px solid ${COR.linha};border-radius:5px;padding:7px 10px;align-items:stretch;">
        <div style="min-width:150px;border-right:1px solid #e5e7eb;padding-right:10px;">
          <div style="font-size:8.5px;text-transform:uppercase;letter-spacing:0.6px;color:${COR.sub};font-weight:800;">Mão de obra total</div>
          <div style="font-size:19px;font-weight:900;color:${COR.verde};margin-top:2px;">${fmtDuracao(r.maoDeObra)}</div>
          <div style="font-size:8px;color:#9ca3af;">soma de todos os mecânicos</div>
        </div>
        <div style="flex:1;min-width:0;">
          <div style="font-size:8.5px;text-transform:uppercase;letter-spacing:0.6px;color:${COR.sub};font-weight:800;margin-bottom:2px;">Por mecânico</div>
          ${porMec}
        </div>
      </div>
      <div style="font-size:8.5px;color:${COR.sub};margin:3px 10px 0;">Tempo corrido da manutenção: <b style="color:${COR.texto};">${fmtDuracao(r.corrido)}</b> (atividades ao mesmo tempo contam 1 vez)${r.semHorario ? ` · ${r.semHorario} atividade(s) sem horário não entram no total` : ""}</div>`
    : "";
  return `<div style="padding:8px 10px 8px;">
    <div style="border:1px solid ${COR.linha};border-radius:4px;overflow:hidden;">
      <div style="display:grid;${colunas}">
        <div style="${th}text-align:center;">Qtd</div><div style="${th}">Descrição da atividade</div><div style="${th}">Mecânico</div><div style="${th}">Data</div>
        <div style="${th}">Início</div><div style="${th}">Término</div><div style="${th}">Duração</div>
      </div>
      ${linhas}
    </div>
  </div>${maoDeObra}<div style="height:8px;"></div>`;
}

type FotoEvidencia = { src: string; titulo: string; texto: string; executor: string };

/** Fotos da ficha (página 2): de cada atividade (com descrição e executor), horímetro, KM e do serviço. */
export function fotosEvidencia(os: OSParaFicha): FotoEvidencia[] {
  const out: FotoEvidencia[] = [];
  normalizarAtividades(os.descricoes_atividade).forEach((a, i) => {
    if (!a.foto) return;
    const faixa = a.hora_inicio ? `${a.hora_inicio}${a.hora_fim ? ` às ${a.hora_fim}` : ""}` : "";
    out.push({ src: a.foto, titulo: `Atividade ${String(i + 1).padStart(2, "0")}${faixa ? ` · ${faixa}` : ""}`, texto: a.descricao || "—", executor: a.mecanico_nome || "" });
  });
  if (os.foto_horimetro) out.push({ src: os.foto_horimetro, titulo: "Horímetro", texto: os.horimetro != null ? `Horímetro: ${os.horimetro}` : "Foto do horímetro", executor: "" });
  if (os.foto_km) out.push({ src: os.foto_km, titulo: "KM", texto: os.km != null ? `KM: ${os.km}` : "Foto do KM", executor: "" });
  (os.fotos || []).filter(Boolean).forEach((f, i) => out.push({ src: f, titulo: `Foto do serviço ${i + 1}`, texto: "Evidência do serviço", executor: "" }));
  return out;
}

// ─── páginas ───────────────────────────────────────────────────────────────────
export function htmlPaginasFichaOS(os: OSParaFicha, opt: OpcoesFicha = {}): { principal: string; evidencias: string | null } {
  const logo = opt.logoUrl || "logo-eunaman-full.png";
  const { assinaturas, matriculas, cargos } = parseAssinaturas(os.assinatura_mecanico);
  const atividades = normalizarAtividades(os.descricoes_atividade);
  const dataPadrao = dataLocal(os.data_abertura);
  const totalMin = minutosTotaisOS(os);
  const placa = (os.placa || "—").trim().toUpperCase();
  const validacao = (ok: boolean | null | undefined, por?: string | null, em?: string | null) =>
    ok ? `✅ ${esc(por || "Validado")}${em ? ` em ${fmtDT(em)}` : ""}` : "⏳ Pendente";

  const principal = `<div class="ficha-oficial" style="border:1.5px solid #111;font-family:Arial,sans-serif;background:#fff;color:#000;line-height:1.3;">
    ${cabecalho(os, logo, "CONTROLE DE MANUTENÇÃO DE FROTAS")}
    <div style="border-bottom:1px solid #111;">
      ${secao("01. Identificação do Equipamento")}
      ${linhaCampos(
        campo("Placa", esc(placa), { negrito: true }),
        campo("Módulo / Operação", esc(os.modulo ? `${os.modulo}${os.operacao_tipo ? ` — ${os.operacao_tipo}` : ""}` : os.operacao_tipo || "—"), { flex: 1.6 }),
        campo("Local", esc(os.local || "—")),
        campo("Horímetro", os.horimetro != null ? esc(os.horimetro) : "—"),
        campo("KM", os.km != null ? esc(os.km) : "—"),
      )}
    </div>
    <div style="border-bottom:1px solid #111;">
      ${secao("02. Datas e Tempos")}
      ${linhaCampos(
        ...(os.horario_parada ? [campo("Horário real da parada", fmtDT(os.horario_parada))] : []),
        campo("Início manutenção", fmtDT(os.data_abertura)),
        campo("Fechamento da O.S", fmtDT(os.data_fechamento), { verde: true }),
        campo("Tempo total", `${formatMinutesToHms(totalMin)} (${formatDiasHorasMin(totalMin)})`, { negrito: true, verde: true }),
      )}
    </div>
    ${os.created_by_nome || os.aprovado != null ? `<div style="border-bottom:1px solid #111;">
      ${secao("03. Lançamento e Validação Interna")}
      ${linhaCampos(
        ...(os.created_by_nome ? [campo("Lançado por", esc(os.created_by_nome))] : []),
        ...(os.aprovado != null ? [campo("Status de validação", os.aprovado ? "✅ Validada" : "⏳ Pendente", { negrito: true, verde: !!os.aprovado })] : []),
        ...(os.aprovado_pcm != null ? [campo("Validação PCM", validacao(os.aprovado_pcm, os.aprovado_pcm_por_nome, os.aprovado_pcm_em), { verde: !!os.aprovado_pcm })] : []),
        ...(os.aprovado_supervisor != null ? [campo("Validação Sup. Manutenção", validacao(os.aprovado_supervisor, os.aprovado_supervisor_por_nome, os.aprovado_supervisor_em), { verde: !!os.aprovado_supervisor })] : []),
      )}
    </div>` : ""}
    <div style="border-bottom:1px solid #111;">
      ${secao("04. Classificação da Manutenção")}
      ${linhaCampos(
        campo("Tipo", esc(rotuloTipoManutencao(os.tipo_manutencao, os.classe)), { negrito: true }),
        campo("Sistema", esc(os.sistema || "—")),
        campo("Sub-sistema", esc(os.sub_sistema || "—")),
        campo("Componente", esc(os.componente || "—")),
        campo("Motivo da parada", esc(os.motivo || "—"), { flex: 1.4 }),
        campo("Reserva enviada?", os.foi_enviado_reserva ? `✅ SIM${os.qual_reserva ? ` — ${esc(os.qual_reserva)}` : ""}` : "NÃO", { negrito: true }),
      )}
    </div>
    ${opt.analisePCM ? `<div style="border-bottom:1px solid #111;background:#f8fafc;">
      ${secao("Análise PCM — Disponibilidade")}
      <div style="display:flex;gap:18px;padding:7px 10px;font-size:10px;color:${COR.texto};align-items:center;">
        <span><b>Indisp. Mecânica (DM):</b> <span style="display:inline-block;font-family:monospace;background:#111827;color:#fff;padding:2px 6px;line-height:14px;border-radius:3px;font-weight:700;">${opt.analisePCM.dm}</span></span>
        <span><b>Indisp. Operacional (DO):</b> <span style="display:inline-block;font-family:monospace;background:${opt.analisePCM.doPositivo ? "#b91c1c" : "#047857"};color:#fff;padding:2px 6px;line-height:14px;border-radius:3px;font-weight:700;">${opt.analisePCM.doTexto}</span></span>
        <span style="font-size:8.5px;color:${COR.sub};flex:1;">A DO considera só o tempo coincidente com o turno operacional; reserva enviada sem prejuízo zera o impacto.</span>
      </div>
    </div>` : ""}
    <div style="border-bottom:1px solid #111;">
      ${secao("05. Descrição das Atividades")}
      ${htmlAtividadesFicha(atividades, dataPadrao, os.descricao)}
    </div>
    <div style="border-bottom:1px solid #111;">
      ${secao("06. Observações / Pendências")}
      <div style="padding:6px 10px;min-height:24px;font-size:11px;color:#374151;line-height:1.4;white-space:pre-wrap;">${esc(os.observacoes || "—")}</div>
    </div>
    <div>
      ${secao("07. Controle e Assinaturas")}
      ${htmlAssinaturasFicha({ mecanicos: os.mecanicos, matriculas, assinaturas, cargos })}
      <div style="display:flex;justify-content:space-between;padding:4px 10px;background:#f9fafb;border-top:1px solid ${COR.linha};font-size:8.5px;color:#9ca3af;">
        <span style="color:#9ca3af;">Gerado em: ${new Date().toLocaleString("pt-BR")}</span>
        <span style="color:${COR.sub};font-weight:700;">EUNAMAN — Sistema de Controle de Manutenção</span>
        <span style="font-family:monospace;color:#9ca3af;">O.S: ${esc(os.numero_os)}</span>
      </div>
    </div>
  </div>`;

  const fotos = fotosEvidencia(os);
  const evidencias = fotos.length
    ? `<div class="ficha-oficial" style="border:1.5px solid #111;font-family:Arial,sans-serif;background:#fff;color:#000;line-height:1.3;">
        ${cabecalho(os, logo, `EVIDÊNCIAS FOTOGRÁFICAS · PLACA ${esc(placa)}`)}
        ${secao("08. Evidências Fotográficas")}
        <div style="display:grid;grid-template-columns:repeat(3, minmax(0,1fr));gap:10px;padding:10px;">
          ${fotos.map((f) => `<div style="border:1px solid ${COR.linha};border-radius:5px;overflow:hidden;display:flex;flex-direction:column;">
              <div style="height:200px;background:#f3f4f6;display:flex;align-items:center;justify-content:center;">
                <img src="${f.src}" data-ampliar="1" style="max-width:100%;max-height:100%;object-fit:contain;cursor:zoom-in;" />
              </div>
              <div style="padding:6px 8px;border-top:1px solid #e5e7eb;">
                <div style="font-size:8.5px;text-transform:uppercase;letter-spacing:0.5px;color:${COR.sub};font-weight:800;">${esc(f.titulo)}</div>
                <div style="font-size:10.5px;font-weight:700;color:#b45309;line-height:1.35;margin-top:2px;word-break:break-word;">${esc(f.texto)}</div>
                ${f.executor ? `<div style="font-size:9.5px;font-weight:700;color:${COR.verde};margin-top:3px;">Executado por: ${esc(f.executor)}</div>` : ""}
              </div>
            </div>`).join("")}
        </div>
        <div style="display:flex;justify-content:space-between;padding:4px 10px;background:#f9fafb;border-top:1px solid ${COR.linha};font-size:8.5px;color:#9ca3af;">
          <span style="color:#9ca3af;">Página 2 — Evidências</span>
          <span style="font-family:monospace;color:#9ca3af;">O.S: ${esc(os.numero_os)}</span>
        </div>
      </div>`
    : null;
  return { principal, evidencias };
}

/** As duas páginas juntas (tela e impressão), com quebra de página antes das evidências. */
export function htmlFichaOS(os: OSParaFicha, opt: OpcoesFicha = {}): string {
  const { principal, evidencias } = htmlPaginasFichaOS(os, opt);
  return `<div class="ficha-pagina-1">${principal}</div>${
    evidencias ? `<div class="ficha-pagina-2" style="break-before:page;page-break-before:always;margin-top:18px;">${evidencias}</div>` : ""
  }`;
}

/**
 * PDF A4 da ficha: página 1 (dados/atividades/assinaturas) e página 2 (evidências), cada uma
 * ajustada para caber na página. Desenho em escala 2 (texto nítido).
 *
 * Cada página é desenhada dentro de um iframe próprio, sem o CSS do site/app: as regras globais
 * (fonte em "*", cores com !important em td/th...) faziam o html2canvas deslocar o texto e
 * cortar títulos; e assim ele também não copia a página inteira (a lista de OS tem ~1000 linhas).
 */
export async function gerarBlobFichaOS(os: OSParaFicha, opt: OpcoesFicha = {}): Promise<Blob> {
  const { principal, evidencias } = htmlPaginasFichaOS(os, opt);
  return gerarBlobPaginasFicha([principal, evidencias]);
}

/** Motor do PDF das fichas (OS, backlog...): cada HTML vira uma página A4, desenhada num iframe isolado. */
export async function gerarBlobPaginasFicha(paginas: (string | null | undefined)[]): Promise<Blob> {
  const [{ default: html2canvas }, { default: jsPDF }] = await Promise.all([import("html2canvas"), import("jspdf")]);
  const pdf = new jsPDF("p", "mm", "a4");
  // O html2canvas mede a linha de base do texto com uma <img> 1x1 num div oculto no fim do body
  // da página; o reset do Tailwind (img { display: block }) estraga a medição e o texto sai
  // deslocado. Garante a medição certa durante a geração (também está em app/globals.css).
  const correcao = document.createElement("style");
  correcao.textContent = 'body > div[style*="visibility: hidden"] > img { display: inline !important; }';
  document.head.appendChild(correcao);
  try {
  let primeira = true;
  for (const html of paginas) {
    if (!html) continue;
    const quadro = document.createElement("iframe");
    quadro.setAttribute("aria-hidden", "true");
    quadro.style.cssText = "position:absolute;left:-10000px;top:0;width:800px;height:1200px;border:0;visibility:hidden;";
    document.body.appendChild(quadro);
    try {
      const doc = quadro.contentDocument!;
      doc.open();
      // <base>: o logo usa caminho relativo (resolve igual à página atual)
      doc.write(`<!doctype html><html><head><meta charset="utf-8"><base href="${esc(document.baseURI)}"><style>*{box-sizing:border-box;margin:0;padding:0}</style></head><body style="margin:0;background:#fff;width:800px;"><div id="pagina">${html}</div></body></html>`);
      doc.close();
      const alvo = doc.getElementById("pagina")!;
      await Promise.all(
        Array.from(alvo.querySelectorAll("img")).map((img) =>
          img.complete ? null : new Promise((ok) => { img.onload = img.onerror = () => ok(null); })
        )
      );
      quadro.style.height = `${alvo.scrollHeight + 20}px`;
      const canvas = await html2canvas(alvo, {
        scale: 2,
        useCORS: true,
        backgroundColor: "#ffffff",
        logging: false,
        windowWidth: 800,
        windowHeight: alvo.scrollHeight + 20,
      });
      if (!primeira) pdf.addPage();
      canvasParaPdfA4(canvas, pdf, 6);
      primeira = false;
    } finally {
      if (document.body.contains(quadro)) document.body.removeChild(quadro);
    }
  }
  } finally {
    correcao.remove();
  }
  return pdf.output("blob");
}
