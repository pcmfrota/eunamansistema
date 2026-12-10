// Regras de horário da jornada de Mão de Obra, compartilhadas pelo app (field-app) e pelo
// site. Funções puras (sem React, sem banco): as duas telas calculam exatamente igual.
//
// Linha do tempo: tudo é convertido para "minutos desde 00:00 do dia da jornada". Quando a
// jornada vira o dia (ex.: 18:00 às 06:00), os horários da madrugada viram 1440 + minutos,
// e assim uma atividade 23:00 -> 01:00 continua contínua.

export type IntervaloAtividade = { hora_inicio?: string | null; hora_fim?: string | null };
export type Lacuna = { inicio: string; fim: string; minutos: number };

/** Abaixo disso não conta como período sem apontamento (troca de atividade, arredondamento). */
export const TOLERANCIA_LACUNA_MIN = 5;
/** Nenhuma atividade isolada passa disso: acima é quase sempre horário digitado errado. */
export const DURACAO_MAXIMA_ATIVIDADE_MIN = 16 * 60;

export function hhmmParaMin(hora?: string | null): number {
  if (!hora) return NaN;
  const [h, m] = String(hora).split(":").map(Number);
  if (isNaN(h) || isNaN(m) || h < 0 || h > 23 || m < 0 || m > 59) return NaN;
  return h * 60 + m;
}

export function minParaHHMM(min: number): string {
  const v = ((Math.round(min) % 1440) + 1440) % 1440;
  return `${String(Math.floor(v / 60)).padStart(2, "0")}:${String(v % 60).padStart(2, "0")}`;
}

/** "02:30h" a partir de minutos. */
export function formatDuracaoMin(min: number): string {
  const v = Math.max(0, Math.round(min || 0));
  return `${String(Math.floor(v / 60)).padStart(2, "0")}:${String(v % 60).padStart(2, "0")}h`;
}

export function jornadaCruzaMeiaNoite(inicio?: string | null, fim?: string | null): boolean {
  const a = hhmmParaMin(inicio);
  const b = hhmmParaMin(fim);
  return !isNaN(a) && !isNaN(b) && b <= a;
}

/** Janela da jornada na linha do tempo do dia (fim > início sempre). */
export function janelaJornada(inicio?: string | null, fim?: string | null): { ini: number; fim: number } | null {
  const a = hhmmParaMin(inicio);
  let b = hhmmParaMin(fim);
  if (isNaN(a) || isNaN(b)) return null;
  if (b <= a) b += 1440;
  return { ini: a, fim: b };
}

/** Converte um horário da atividade para a linha do tempo da jornada. */
function noTempoDaJornada(hora: number, jIni: number, cruza: boolean): number {
  // Na jornada que vira o dia, horário bem antes do início (madrugada) é do dia seguinte.
  if (cruza && hora < jIni - 120) return hora + 1440;
  return hora;
}

/** Intervalo [s, e) da atividade na linha do tempo; e = null quando ainda está em andamento. */
export function intervaloNaJornada(
  atv: IntervaloAtividade,
  jornadaInicio?: string | null,
  jornadaFim?: string | null
): { s: number; e: number | null } | null {
  const ini = hhmmParaMin(atv.hora_inicio);
  if (isNaN(ini)) return null;
  const jan = janelaJornada(jornadaInicio, jornadaFim);
  const cruza = jornadaCruzaMeiaNoite(jornadaInicio, jornadaFim);
  const jIni = jan ? jan.ini : 0;
  const s = noTempoDaJornada(ini, jIni, cruza);
  const dur = duracaoAtividadeMin(atv.hora_inicio, atv.hora_fim);
  if (dur == null) return { s, e: null };
  // Término = início + duração (a duração já trata a virada de dia da própria atividade).
  return { s, e: s + dur };
}

/** Minutos desde 00:00 do dia da jornada até "agora" (pode passar de 1440 ou ser negativo). */
export function agoraNaJornada(dataJornada?: string | null, agora: Date = new Date()): number | null {
  if (!dataJornada || !/^\d{4}-\d{2}-\d{2}$/.test(dataJornada)) return null;
  const [y, m, d] = dataJornada.split("-").map(Number);
  const base = new Date(y, m - 1, d, 0, 0, 0, 0).getTime();
  return Math.floor((agora.getTime() - base) / 60000);
}

/**
 * Períodos da jornada sem nenhuma atividade apontada.
 * Só olha até "agora" quando a jornada ainda está acontecendo: quem está no meio do turno
 * não recebe alerta de um horário que ainda nem chegou.
 */
export function calcularLacunas(p: {
  jornadaInicio?: string | null;
  jornadaFim?: string | null;
  dataJornada?: string | null;
  atividades: IntervaloAtividade[];
  agora?: Date;
  toleranciaMin?: number;
}): Lacuna[] {
  const jan = janelaJornada(p.jornadaInicio, p.jornadaFim);
  if (!jan) return [];
  const tol = p.toleranciaMin ?? TOLERANCIA_LACUNA_MIN;
  const agoraMin = agoraNaJornada(p.dataJornada, p.agora ?? new Date());
  const limite = agoraMin == null ? jan.fim : Math.min(jan.fim, Math.max(jan.ini, agoraMin));
  if (limite <= jan.ini) return [];

  const intervalos = p.atividades
    .map(a => intervaloNaJornada(a, p.jornadaInicio, p.jornadaFim))
    .filter((x): x is { s: number; e: number | null } => !!x)
    // Em andamento (sem término) cobre até agora; em dia passado não cobre nada.
    .map(x => ({ s: x.s, e: x.e ?? (agoraMin != null && agoraMin > x.s ? Math.min(agoraMin, x.s + DURACAO_MAXIMA_ATIVIDADE_MIN) : x.s) }))
    .filter(x => x.e > x.s)
    .sort((a, b) => a.s - b.s);

  const lacunas: Lacuna[] = [];
  let cursor = jan.ini;
  for (const it of intervalos) {
    if (it.s >= limite) break;
    if (it.s > cursor && it.s - cursor >= tol) {
      lacunas.push({ inicio: minParaHHMM(cursor), fim: minParaHHMM(it.s), minutos: it.s - cursor });
    }
    cursor = Math.max(cursor, it.e);
    if (cursor >= limite) break;
  }
  if (limite > cursor && limite - cursor >= tol) {
    lacunas.push({ inicio: minParaHHMM(cursor), fim: minParaHHMM(limite), minutos: limite - cursor });
  }
  return lacunas;
}

/** Duração da atividade em minutos (trata virada de dia), ou null se faltar horário. */
export function duracaoAtividadeMin(inicio?: string | null, fim?: string | null): number | null {
  const a = hhmmParaMin(inicio);
  const b = hhmmParaMin(fim);
  if (isNaN(a) || isNaN(b)) return null;
  let d = b - a;
  if (d < 0) d += 1440;
  return d;
}

/**
 * Valida os horários da atividade antes de registrar.
 * erro = bloqueia o registro; aviso = só alerta (ex.: hora extra fora da jornada).
 */
export function validarHorarioAtividade(p: {
  inicio?: string | null;
  fim?: string | null;
  jornadaInicio?: string | null;
  jornadaFim?: string | null;
}): { erro?: string; aviso?: string } {
  const ini = hhmmParaMin(p.inicio);
  if (isNaN(ini)) return { erro: "Informe o horário inicial da atividade." };
  if (!p.fim) return {};
  const fim = hhmmParaMin(p.fim);
  if (isNaN(fim)) return { erro: "Horário final inválido." };
  if (fim === ini) return { erro: "O horário final está igual ao inicial. Ajuste o término (ou deixe em branco se a atividade ainda está em andamento)." };
  const cruza = jornadaCruzaMeiaNoite(p.jornadaInicio, p.jornadaFim);
  if (fim < ini && !cruza) {
    return { erro: `O horário final (${p.fim}) é anterior ao inicial (${p.inicio}).` };
  }
  const dur = duracaoAtividadeMin(p.inicio, p.fim) ?? 0;
  if (dur > DURACAO_MAXIMA_ATIVIDADE_MIN) {
    return { erro: `Duração de ${formatDuracaoMin(dur)} em uma única atividade. Confira os horários.` };
  }
  const jan = janelaJornada(p.jornadaInicio, p.jornadaFim);
  const it = intervaloNaJornada({ hora_inicio: p.inicio, hora_fim: p.fim }, p.jornadaInicio, p.jornadaFim);
  if (jan && it && it.e != null && (it.s < jan.ini || it.e > jan.fim)) {
    return { aviso: `Atividade fora do horário da jornada (${p.jornadaInicio} às ${p.jornadaFim}).` };
  }
  return {};
}

/** Próximo horário inicial sugerido: término da última atividade, ou o início da jornada. */
export function sugerirProximoInicio(
  atividades: IntervaloAtividade[],
  jornadaInicio?: string | null,
  jornadaFim?: string | null
): string {
  let maior: number | null = null;
  for (const a of atividades) {
    const it = intervaloNaJornada(a, jornadaInicio, jornadaFim);
    if (!it || it.e == null) continue;
    if (maior == null || it.e > maior) maior = it.e;
  }
  if (maior != null) return minParaHHMM(maior);
  return jornadaInicio && !isNaN(hhmmParaMin(jornadaInicio)) ? String(jornadaInicio) : "";
}

// ─── Assinatura da finalização (coluna fichas_mao_obra.assinatura_mecanico, texto JSON) ───

export type AssinaturaJornada = {
  nome: string;
  matricula: string;
  assinatura: string; // data URL PNG
  assinado_em: string; // ISO
  justificativa_lacunas?: string;
  lacunas?: Lacuna[];
};

export function lerAssinaturaJornada(valor?: string | null): AssinaturaJornada | null {
  if (!valor) return null;
  try {
    const o = JSON.parse(valor);
    if (o && typeof o === "object" && typeof o.assinatura === "string") return o as AssinaturaJornada;
  } catch {
    // Valor antigo que já fosse só a imagem
    if (String(valor).startsWith("data:image")) {
      return { nome: "", matricula: "", assinatura: String(valor), assinado_em: "" };
    }
  }
  return null;
}

export function gravarAssinaturaJornada(a: AssinaturaJornada): string {
  return JSON.stringify(a);
}
