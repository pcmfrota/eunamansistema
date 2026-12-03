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

/** Mensagem única para o aviso. */
export const mensagemPendencias = (faltas: string[]) =>
  `Para fechar a OS, preencha: ${faltas.join("; ")}.`;
