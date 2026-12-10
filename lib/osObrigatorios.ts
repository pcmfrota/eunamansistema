// Campos obrigatórios para FECHAR uma Ordem de Serviço (app de campo e site).
// OS aberta/programada salva sem eles; ao fechar (status "Fechada" ou com data de fechamento)
// precisa de: horímetro, KM, local da atividade, motivo e, em cada atividade lançada, início e
// término, mecânico e a assinatura dele.

export type EtapaObrigatoria = {
  descricao?: string | null;
  hora_inicio?: string | null;
  hora_fim?: string | null;
  mecanico_nome?: string | null;
  mecanico_assinatura?: string | null;
};

export type DadosFechamentoOS = {
  status?: string | null;
  data_fechamento?: string | null;
  horimetro?: string | number | null;
  km?: string | number | null;
  local?: string | null;
  motivo?: string | null;
  etapas: EtapaObrigatoria[];
  /**
   * Site: mecânicos executores numa lista própria (nome + assinatura). Sem isso (app), o
   * mecânico e a assinatura são cobrados em cada atividade.
   */
  mecanicos?: { nome?: string | null; assinatura?: string | null }[] | null;
};

const vazio = (v: unknown) => v == null || String(v).trim() === "";

export const fechandoOS = (d: Pick<DadosFechamentoOS, "status" | "data_fechamento">) =>
  d.status === "Fechada" || !vazio(d.data_fechamento);

/** Lista do que falta para fechar a OS ([] = pode salvar). OS não fechada: sempre []. */
export function pendenciasFechamentoOS(d: DadosFechamentoOS): string[] {
  if (!fechandoOS(d)) return [];
  const faltas: string[] = [];
  if (vazio(d.horimetro)) faltas.push("Horímetro");
  if (vazio(d.km)) faltas.push("KM");
  if (vazio(d.local)) faltas.push("Local da atividade (onde foi feito o serviço)");

  const etapas = d.etapas.filter((e) => !vazio(e.descricao));
  const n = (i: number) => (etapas.length > 1 ? `Etapa ${String(i + 1).padStart(2, "0")}: ` : "");
  etapas.forEach((e, i) => {
    if (vazio(e.hora_inicio) || vazio(e.hora_fim)) faltas.push(`${n(i)}tempo da atividade (início e término)`);
  });

  if (d.mecanicos) {
    const comNome = d.mecanicos.filter((m) => !vazio(m.nome));
    if (!comNome.length) faltas.push("Mecânico executor");
    comNome.forEach((m) => {
      if (vazio(m.assinatura)) faltas.push(`Assinatura do mecânico ${String(m.nome).trim()}`);
    });
  } else {
    etapas.forEach((e, i) => {
      if (vazio(e.mecanico_nome)) faltas.push(`${n(i)}mecânico`);
      else if (vazio(e.mecanico_assinatura)) faltas.push(`${n(i)}assinatura do mecânico`);
    });
  }

  if (vazio(d.motivo)) faltas.push("Motivo");
  return faltas;
}

/** "2026-12-08T20:42" (datetime-local, hora local) -> Date; vazio/inválido -> null. */
function lerDataHora(v: string | null | undefined): Date | null {
  if (vazio(v)) return null;
  const d = new Date(String(v).slice(0, 16));
  return isNaN(d.getTime()) ? null : d;
}

const fmtBR = (d: Date) =>
  `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;

/**
 * Coerência das datas da OS (app e site). Sem isso o tempo total da ficha sai 00:00:
 * fechamento antes do início, ano digitado errado (0026), etc. [] = datas ok.
 */
export function errosDatasOS(d: {
  horario_parada?: string | null;
  data_abertura?: string | null;
  data_fechamento?: string | null;
}): string[] {
  const erros: string[] = [];
  const campos: [string, Date | null][] = [
    ["Horário real da parada", lerDataHora(d.horario_parada)],
    ["Início da manutenção", lerDataHora(d.data_abertura)],
    ["Fechamento", lerDataHora(d.data_fechamento)],
  ];
  const anoMax = new Date().getFullYear() + 1;
  for (const [nome, dt] of campos) {
    if (dt && (dt.getFullYear() < 2020 || dt.getFullYear() > anoMax)) erros.push(`${nome} com ano inválido (${dt.getFullYear()})`);
  }
  if (erros.length) return erros;
  const [, parada] = campos[0];
  const [, inicio] = campos[1];
  const [, fim] = campos[2];
  if (parada && inicio && inicio < parada)
    erros.push(`Início da manutenção (${fmtBR(inicio)}) está antes do horário da parada (${fmtBR(parada)})`);
  if (fim && inicio && fim <= inicio)
    erros.push(`Fechamento (${fmtBR(fim)}) precisa ser depois do início da manutenção (${fmtBR(inicio)})`);
  if (fim && Date.now() + 60 * 60000 < fim.getTime()) erros.push(`Fechamento (${fmtBR(fim)}) está no futuro`);
  return erros;
}

export const mensagemErrosDatas = (erros: string[]) => `Confira as datas da OS: ${erros.join("; ")}.`;

/** Mensagem única para o aviso. */
export const mensagemPendencias = (faltas: string[]) =>
  `Para fechar a OS, preencha: ${faltas.join("; ")}.`;
