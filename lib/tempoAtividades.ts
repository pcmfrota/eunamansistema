// Tempo de execução das atividades (etapas) da OS — regra única para site, app e ficha/PDF.
// Mesma regra das views os_atividades / os_tempos_execucao / os_horas_mecanico no banco.
//
// Conceitos (não confundir com jornada do colaborador):
//  - Duração da atividade: do início ao término (sem pausas — pausas saíram do sistema).
//  - Mão de obra total da OS: soma da duração de todas as atividades lançadas, de todos os
//    mecânicos (ex.: Gearlison 20 min + André 10 min + Marcos 10 min = 40 min).
//  - Tempo corrido da OS: quanto tempo o equipamento esteve em manutenção efetiva — união dos
//    períodos; atividades simultâneas contam uma vez só.
// Horários "HH:MM"; data da atividade "AAAA-MM-DD" (sem data, usa a da abertura da OS).
// Término menor que o início = virou o dia (ex.: 22:00 → 01:30).
// OS antigas que ainda tenham "pausas" gravadas: o campo é ignorado.

export type AtividadeTempo = {
  descricao?: string | null;
  data?: string | null;
  hora_inicio?: string | null;
  hora_fim?: string | null;
  mecanico_id?: string | null;
  mecanico_nome?: string | null;
  mecanico_matricula?: string | null;
};

export type StatusAtividade = "nao_iniciada" | "em_andamento" | "concluida";

export const ROTULO_STATUS: Record<StatusAtividade, string> = {
  nao_iniciada: "Não iniciada",
  em_andamento: "Em andamento",
  concluida: "Concluída",
};

const HORA = /^(\d{1,2}):(\d{2})/;
export function minutosDoDia(h?: string | null): number | null {
  const m = HORA.exec(String(h ?? "").trim());
  if (!m) return null;
  const hh = Number(m[1]), mm = Number(m[2]);
  if (hh > 23 || mm > 59) return null;
  return hh * 60 + mm;
}

/** "2026-12-01" -> minutos desde 1970 (base UTC só pra comparar; nunca convertido pra fuso). */
function minutosDaData(d?: string | null): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d ?? ""));
  if (!m) return null;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 60000;
}

export function statusAtividade(a: AtividadeTempo): StatusAtividade {
  if (minutosDoDia(a.hora_inicio) == null) return "nao_iniciada";
  if (minutosDoDia(a.hora_fim) != null) return "concluida";
  return "em_andamento";
}

export type IntervaloAtividade = { inicio: number; fim: number };

/**
 * Período da atividade em minutos absolutos (data + hora). Sem início, ou sem término e sem
 * `agora` -> null (atividade ainda não executada: não entra em nenhum total — nada é
 * inventado). `agora` permite medir a atividade em andamento.
 */
export function intervaloAtividade(a: AtividadeTempo, dataPadrao?: string | null, agora?: number): IntervaloAtividade | null {
  const base = minutosDaData(a.data) ?? minutosDaData(dataPadrao) ?? 0;
  const ini = minutosDoDia(a.hora_inicio);
  if (ini == null) return null;
  const inicio = base + ini;
  const f = minutosDoDia(a.hora_fim);
  let fim: number;
  if (f != null) fim = base + f + (f < ini ? 24 * 60 : 0);
  else if (agora != null) fim = agora;
  else return null;
  if (fim < inicio) return null;
  return { inicio, fim };
}

/** União de intervalos (sobrepostos contam uma vez). */
export function unir(intervalos: [number, number][]): [number, number][] {
  const ord = intervalos.filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0]);
  const out: [number, number][] = [];
  for (const [a, b] of ord) {
    const ult = out[out.length - 1];
    if (ult && a <= ult[1]) ult[1] = Math.max(ult[1], b);
    else out.push([a, b]);
  }
  return out;
}

export type TempoAtividade = { status: StatusAtividade; minutos: number; viraDia: boolean } | null;

export function tempoAtividade(a: AtividadeTempo, dataPadrao?: string | null, agora?: number): TempoAtividade {
  const status = statusAtividade(a);
  const iv = intervaloAtividade(a, dataPadrao, status === "concluida" ? undefined : agora);
  if (!iv) return null;
  const ini = minutosDoDia(a.hora_inicio)!;
  const fimH = minutosDoDia(a.hora_fim);
  return { status, minutos: iv.fim - iv.inicio, viraDia: fimH != null && fimH < ini };
}

export type MaoDeObraMecanico = { chave: string; nome: string; matricula: string; minutos: number; atividades: number };

export type ResumoTempos = {
  /** mão de obra total: soma de todas as atividades, de todos os mecânicos */
  maoDeObra: number;
  /** tempo corrido da manutenção (união dos períodos; simultâneas contam 1 vez) */
  corrido: number;
  /** atividades com tempo medido / total / sem horário */
  medidas: number;
  total: number;
  semHorario: number;
  porMecanico: MaoDeObraMecanico[];
};

export function resumoTempos(atividades: AtividadeTempo[], dataPadrao?: string | null, agora?: number): ResumoTempos {
  const periodos: [number, number][] = [];
  let maoDeObra = 0, medidas = 0, semHorario = 0;
  const porMec = new Map<string, MaoDeObraMecanico>();
  const validas = atividades.filter((a) => String(a.descricao ?? "").trim() || a.hora_inicio);
  for (const a of validas) {
    const st = statusAtividade(a);
    const iv = intervaloAtividade(a, dataPadrao, st === "concluida" ? undefined : agora);
    if (!iv) { semHorario++; continue; }
    medidas++;
    const t = iv.fim - iv.inicio;
    periodos.push([iv.inicio, iv.fim]);
    maoDeObra += t;
    const nome = String(a.mecanico_nome ?? "").trim();
    const chave = a.mecanico_id || (nome ? `nome:${nome.toUpperCase()}` : "sem");
    const r = porMec.get(chave) || { chave, nome: nome || "Sem mecânico informado", matricula: String(a.mecanico_matricula ?? ""), minutos: 0, atividades: 0 };
    r.minutos += t;
    r.atividades++;
    porMec.set(chave, r);
  }
  return {
    maoDeObra,
    corrido: unir(periodos).reduce((s, [a, b]) => s + (b - a), 0),
    medidas,
    total: validas.length,
    semHorario,
    porMecanico: Array.from(porMec.values()).sort((x, y) => y.minutos - x.minutos),
  };
}

/** 90 -> "01h30min"; 0 -> "00h00min". */
export function fmtDuracao(min: number | null | undefined): string {
  if (min == null || !Number.isFinite(min)) return "—";
  const m = Math.max(0, Math.round(min));
  return `${String(Math.floor(m / 60)).padStart(2, "0")}h${String(m % 60).padStart(2, "0")}min`;
}

/** Hora local atual "HH:MM" e data "AAAA-MM-DD" (botões Iniciar/Finalizar). */
export function agoraLocal(d = new Date()): { data: string; hora: string; absoluto: number } {
  const p = (n: number) => String(n).padStart(2, "0");
  const data = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  const hora = `${p(d.getHours())}:${p(d.getMinutes())}`;
  return { data, hora, absoluto: (minutosDaData(data) ?? 0) + d.getHours() * 60 + d.getMinutes() };
}

/** Ações rápidas — retornam a atividade atualizada (não mexem no resto). */
export const acoes = {
  iniciar: <T extends AtividadeTempo>(a: T, agora = agoraLocal()): T => ({ ...a, data: a.data || agora.data, hora_inicio: agora.hora, hora_fim: "" }),
  finalizar: <T extends AtividadeTempo>(a: T, agora = agoraLocal()): T => ({ ...a, hora_fim: agora.hora }),
};

/** Avisos de preenchimento (não bloqueiam). */
export function avisosAtividade(a: AtividadeTempo): string[] {
  const out: string[] = [];
  const ini = minutosDoDia(a.hora_inicio), fim = minutosDoDia(a.hora_fim);
  if (ini == null && fim != null) out.push("Informe o horário inicial.");
  if (ini != null && fim != null && fim === ini) out.push("Início e término iguais (duração zero).");
  return out;
}

/**
 * Data local (AAAA-MM-DD) de um valor de data/hora: "2026-12-01T22:30" (sem fuso, do formulário)
 * fica como está; valor do banco com fuso (UTC) é convertido para o horário local — senão uma
 * OS aberta às 22h cairia no dia seguinte.
 */
export function dataLocal(v?: string | null): string {
  const s = String(v ?? "").trim();
  if (!s) return "";
  if (!/[zZ]|[+-]\d{2}:?\d{2}$/.test(s)) return s.slice(0, 10);
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? s.slice(0, 10) : agoraLocal(d).data;
}
