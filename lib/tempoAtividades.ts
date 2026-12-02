// Tempo de execução das atividades (etapas) da OS — regra única para site, app e PDF.
// Mesma regra das views os_atividades / os_tempos_execucao no banco (migration 20261202000000).
//
// Conceitos (não confundir com jornada do colaborador):
//  - Tempo da atividade: do início ao fim, DESCONTANDO as pausas.
//  - Tempo corrido da OS: quanto tempo o equipamento esteve em manutenção efetiva — união dos
//    períodos trabalhados; atividades simultâneas contam uma vez só.
//  - Mão de obra: soma do tempo de todas as atividades (2 mecânicos juntos por 1 h = 2 h).
//  - Interrupção: soma das pausas.
// Horários "HH:MM"; data da atividade "AAAA-MM-DD" (sem data, usa a da abertura da OS).
// Fim menor que o início = virou o dia (ex.: 22:00 → 01:30).

export type Pausa = { inicio?: string | null; fim?: string | null };

export type AtividadeTempo = {
  descricao?: string | null;
  data?: string | null;
  hora_inicio?: string | null;
  hora_fim?: string | null;
  pausas?: Pausa[] | null;
  mecanico_id?: string | null;
  mecanico_nome?: string | null;
  mecanico_matricula?: string | null;
};

export type StatusAtividade = "nao_iniciada" | "em_andamento" | "pausada" | "concluida";

export const ROTULO_STATUS: Record<StatusAtividade, string> = {
  nao_iniciada: "Não iniciada",
  em_andamento: "Em andamento",
  pausada: "Pausada",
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
  const ult = (a.pausas || [])[(a.pausas || []).length - 1];
  if (ult && minutosDoDia(ult.inicio) != null && minutosDoDia(ult.fim) == null) return "pausada";
  return "em_andamento";
}

/** Converte um horário da atividade em minuto absoluto, avançando o dia quando "volta" no relógio. */
function absoluto(h: string | null | undefined, base: number, inicioDoDia: number): number | null {
  const m = minutosDoDia(h);
  if (m == null) return null;
  return base + m + (m < inicioDoDia ? 24 * 60 : 0);
}

export type IntervaloAtividade = {
  /** minutos absolutos (data + hora) — só pra cálculo */
  inicio: number;
  fim: number;
  /** pedaços efetivamente trabalhados (início→fim menos pausas) */
  trabalhado: [number, number][];
  pausas: [number, number][];
};

/**
 * Período da atividade (com data). Sem início ou fim -> null (atividade ainda não executada:
 * não entra em nenhum total — nada é inventado). `agora` (minutos absolutos) permite medir
 * a atividade em andamento.
 */
export function intervaloAtividade(a: AtividadeTempo, dataPadrao?: string | null, agora?: number): IntervaloAtividade | null {
  const base = minutosDaData(a.data) ?? minutosDaData(dataPadrao) ?? 0;
  const ini = minutosDoDia(a.hora_inicio);
  if (ini == null) return null;
  const inicio = base + ini;
  let fim = absoluto(a.hora_fim, base, ini);
  if (fim == null) {
    if (agora == null) return null;
    fim = agora;
  }
  if (fim < inicio) return null;
  const pausas: [number, number][] = [];
  for (const p of a.pausas || []) {
    const pi = absoluto(p.inicio, base, ini);
    if (pi == null) continue;
    const pf = absoluto(p.fim, base, ini) ?? fim; // pausa aberta vai até o fim considerado
    const a1 = Math.max(inicio, pi), b1 = Math.min(fim, pf);
    if (b1 > a1) pausas.push([a1, b1]);
  }
  const pausasUnidas = unir(pausas);
  const trabalhado: [number, number][] = [];
  let cursor = inicio;
  for (const [pi, pf] of pausasUnidas) {
    if (pi > cursor) trabalhado.push([cursor, pi]);
    cursor = Math.max(cursor, pf);
  }
  if (fim > cursor) trabalhado.push([cursor, fim]);
  return { inicio, fim, trabalhado, pausas: pausasUnidas };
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

const soma = (iv: [number, number][]) => iv.reduce((s, [a, b]) => s + (b - a), 0);

export type TempoAtividade = { status: StatusAtividade; trabalhado: number; pausa: number; bruto: number; viraDia: boolean } | null;

export function tempoAtividade(a: AtividadeTempo, dataPadrao?: string | null, agora?: number): TempoAtividade {
  const status = statusAtividade(a);
  const iv = intervaloAtividade(a, dataPadrao, status === "concluida" ? undefined : agora);
  if (!iv) return null;
  const ini = minutosDoDia(a.hora_inicio)!;
  const fimH = minutosDoDia(a.hora_fim);
  return { status, trabalhado: soma(iv.trabalhado), pausa: soma(iv.pausas), bruto: iv.fim - iv.inicio, viraDia: fimH != null && fimH < ini };
}

export type ResumoTempos = {
  /** tempo corrido da manutenção (união dos períodos trabalhados) */
  corrido: number;
  /** horas de mão de obra (soma das atividades) */
  maoDeObra: number;
  /** soma das pausas */
  interrupcao: number;
  /** atividades com tempo medido / total */
  medidas: number;
  total: number;
  semHorario: number;
  porMecanico: { chave: string; nome: string; matricula: string; minutos: number; atividades: number }[];
};

export function resumoTempos(atividades: AtividadeTempo[], dataPadrao?: string | null, agora?: number): ResumoTempos {
  const trabalhados: [number, number][] = [];
  let maoDeObra = 0, interrupcao = 0, medidas = 0, semHorario = 0;
  const porMec = new Map<string, { chave: string; nome: string; matricula: string; minutos: number; atividades: number }>();
  const validas = atividades.filter((a) => String(a.descricao ?? "").trim() || a.hora_inicio);
  for (const a of validas) {
    const st = statusAtividade(a);
    const iv = intervaloAtividade(a, dataPadrao, st === "concluida" ? undefined : agora);
    if (!iv) { semHorario++; continue; }
    medidas++;
    const t = soma(iv.trabalhado);
    trabalhados.push(...iv.trabalhado);
    maoDeObra += t;
    interrupcao += soma(iv.pausas);
    const nome = String(a.mecanico_nome ?? "").trim();
    const chave = a.mecanico_id || (nome ? `nome:${nome.toUpperCase()}` : "sem");
    const r = porMec.get(chave) || { chave, nome: nome || "Sem mecânico informado", matricula: String(a.mecanico_matricula ?? ""), minutos: 0, atividades: 0 };
    r.minutos += t;
    r.atividades++;
    porMec.set(chave, r);
  }
  return {
    corrido: soma(unir(trabalhados)),
    maoDeObra,
    interrupcao,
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

/** Hora local atual "HH:MM" e data "AAAA-MM-DD" (botões Iniciar/Pausar/Retomar/Finalizar). */
export function agoraLocal(d = new Date()): { data: string; hora: string; absoluto: number } {
  const p = (n: number) => String(n).padStart(2, "0");
  const data = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  const hora = `${p(d.getHours())}:${p(d.getMinutes())}`;
  return { data, hora, absoluto: (minutosDaData(data) ?? 0) + d.getHours() * 60 + d.getMinutes() };
}

/** Ações rápidas — retornam a atividade atualizada (não mexem no resto). */
export const acoes = {
  iniciar: <T extends AtividadeTempo>(a: T, agora = agoraLocal()): T => ({ ...a, data: a.data || agora.data, hora_inicio: agora.hora, hora_fim: "", pausas: [] }),
  pausar: <T extends AtividadeTempo>(a: T, agora = agoraLocal()): T => ({ ...a, pausas: [...(a.pausas || []), { inicio: agora.hora, fim: null }] }),
  retomar: <T extends AtividadeTempo>(a: T, agora = agoraLocal()): T => {
    const p = [...(a.pausas || [])];
    const i = p.length - 1;
    if (i >= 0 && !p[i].fim) p[i] = { ...p[i], fim: agora.hora };
    return { ...a, pausas: p };
  },
  finalizar: <T extends AtividadeTempo>(a: T, agora = agoraLocal()): T => {
    const p = [...(a.pausas || [])];
    const i = p.length - 1;
    if (i >= 0 && !p[i].fim) p[i] = { ...p[i], fim: agora.hora };
    return { ...a, pausas: p, hora_fim: agora.hora };
  },
};

/** Avisos de preenchimento (não bloqueiam): pausa fora do período, pausa sem retorno etc. */
export function avisosAtividade(a: AtividadeTempo): string[] {
  const out: string[] = [];
  const ini = minutosDoDia(a.hora_inicio), fim = minutosDoDia(a.hora_fim);
  if (ini == null && (fim != null || (a.pausas || []).length)) out.push("Informe o horário inicial.");
  (a.pausas || []).forEach((p, i) => {
    if (minutosDoDia(p.inicio) == null) out.push(`Pausa ${i + 1}: informe o início.`);
    else if (fim != null && minutosDoDia(p.fim) == null) out.push(`Pausa ${i + 1}: informe o retorno.`);
  });
  if (ini != null && fim != null && fim === ini) out.push("Início e fim iguais (duração zero).");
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
