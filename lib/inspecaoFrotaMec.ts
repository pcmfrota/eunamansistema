// Inspeção de Frota MEC — conteúdo dos checklists de inspeção de campo (quinzenal) da frota
// pesada, transcrito dos formulários "CHECKLIST DE INSPEÇÃO DE CAMPO" (Multifuncional, Munck,
// Pipa e Comboio). As seções 1 a 22 são iguais nos quatro; a 23 (implemento) muda por tipo.
//
// Arquivo puro (sem Next.js): usado pelo app de campo (lançamento) e pelo site (consulta).
// O id de cada item ("1.4", "23.2", "seg") é o que fica gravado em inspecao_frota_mec.respostas
// — NÃO renumere itens já publicados; item novo entra com id novo no fim da seção.

export type TipoInspecaoMec = "multifuncional" | "munck" | "pipa" | "comboio";

export const TIPOS_INSPECAO_MEC: Record<TipoInspecaoMec, string> = {
  multifuncional: "Multifuncional",
  munck: "Munck",
  pipa: "Pipa",
  comboio: "Comboio",
};

/** Versão do conteúdo — gravada junto com cada inspeção. */
export const VERSAO_CHECKLIST_MEC = "2026-12-16";

/** Inspeção a cada 15 dias por placa; "perto de vencer" = faltam até 3 dias. */
export const CICLO_INSPECAO_DIAS = 15;
export const AVISO_VENCIMENTO_DIAS = 3;

export type RespostaItem = "C" | "NC" | "NA";

export type ItemInspecao = { id: string; texto: string };
export type SecaoInspecao = { id: string; titulo: string; itens: ItemInspecao[] };

/** Resposta gravada por item. Em NC: descrição, criticidade do backlog, fotos e o id do backlog gerado. */
export type RespostaGravada = {
  r: RespostaItem;
  obs?: string;
  crit?: "A" | "B";
  fotos?: string[];
  backlog_id?: string;
};

const sec = (id: string, titulo: string, textos: string[]): SecaoInspecao => ({
  id,
  titulo,
  itens: textos.map((texto, i) => ({ id: `${id}.${i + 1}`, texto })),
});

const SEGURANCA: SecaoInspecao = {
  id: "seg",
  titulo: "Verificação inicial de segurança",
  itens: [{ id: "seg", texto: "Área de trabalho segura, calços e EPI disponíveis." }],
};

const COMUNS: SecaoInspecao[] = [
  sec("1", "Sistema de arrefecimento", [
    "Radiador: fixação, estado, limpeza, tampa e vazamentos.",
    "Mangueiras: ressecamento, desgaste, fixação e vazamentos.",
    "Abraçadeiras: estado e aperto.",
    "Tubulações: estado, fixação e vazamentos.",
    "Bomba d'água: vazamento e condição geral.",
    "Hélice/ventilador: estado, trincas no cubo e pás, folga nos rolamentos e sujeira.",
    "Correias: estado, trincas, desgaste e tensão.",
    "Suporte e esticador da correia do ventilador: fixação e condição.",
    "Com o motor funcionando, verificar presença de bolhas de ar no reservatório.",
    "Nível do líquido de arrefecimento e presença de remontas/espuma excessiva.",
    "Reservatório: presença de óleo lubrificante no líquido.",
    "Reservatório: fixação e ausência de atrito nas mangueiras.",
    "Diferencial e agregados: ruído anormal.",
    "Cano/serpentina: folga e condição.",
  ]),
  sec("2", "Sistema de lubrificação", [
    "Indicador de pressão: estado e valor indicado.",
    "Agregados: vazamentos de óleo pelas juntas e vedações.",
    "Mangueiras: ressecamento, fixação e vazamentos.",
    "Óleo lubrificante: presença de água ou contaminação.",
  ]),
  sec("3", "Sistema de admissão e descarga", [
    "Indicador de restrição da admissão: estado e indicação.",
    "Gases de descarga: aparência e sinais de anomalia na queima.",
    "Silencioso: estado e fixação.",
    "Turbocompressor: vazamentos e condição aparente.",
    "Coletor de escape: vazamento nas juntas, fixação e estado.",
    "Sistema de admissão: entrada falsa de ar e fixação das tubulações.",
    "Filtros de ar: verificar/substituir quando o indicador de restrição acusar.",
  ]),
  sec("4", "Sistema de injeção", [
    "Sistema diesel: vazamentos nas tubulações, conexões, tanque, filtro, bomba de transferência e bomba de alta pressão.",
    "Tela do bocal do tanque diesel: estado e limpeza.",
    "Tampa do tanque diesel: vedação, obstrução e fixação.",
    "Sistema de aceleração do motor diesel: funcionamento e retorno.",
    "Bombas e injetores: funcionamento e anomalias; avaliar reforma quando necessário.",
  ]),
  sec("5", "Motor", ["Turbina: fixação, tubulações e vazamentos."]),
  sec("6", "Sistema de embreagem", [
    "Conjunto da embreagem: regulagem, acionamento e ruído.",
    "Cilindro hidráulico: vazamento de óleo, fixação e funcionamento.",
    "Mangueira hidráulica: estado, ressecamento, fixação e vazamentos.",
    "Servoembreagem: vazamentos de ar/óleo, fixação e funcionamento.",
    "Tubulações: vazamentos, estado e fixação.",
  ]),
  sec("7", "Transmissão mecânica/automática", [
    "Caixa de câmbio: ruído, funcionamento, vazamentos e vedação; trava da alavanca.",
    "Coxins: quebra, desgaste e parafusos soltos.",
    "Alavanca de marchas: folga, atuação e fixação.",
    "Fixação da caixa ao motor: travessas, suportes e parafusos.",
    "Mangueiras e válvulas: vazamentos de ar nas conexões.",
    "Sistema de engate de marchas: regulagem, desgaste e fixação.",
    "Protetor do cardan: presença, fixação e condição.",
  ]),
  sec("8", "Diferencial e comandos finais", [
    "Pino de encosto do diferencial: ajuste.",
    "Diferencial: nível do óleo.",
    "Diferencial: ruídos, folgas e vazamentos.",
    "Comandos finais: ruído, aquecimento nas tampas e vazamentos pelas vedações.",
  ]),
  sec("9", "Sistema da direção", [
    "Caixa da direção: vazamento, esforço ao girar o volante e condição geral.",
    "Bomba da direção: vazamento, fixação, ruído e funcionamento.",
    "Alinhamento dos pneus: verificar por desgaste irregular e medição.",
    "Eixo dianteiro: fixação e aperto dos parafusos.",
    "Barra de ligação: empenamento, trincas e parafusos das luvas.",
    "Terminais da barra de ligação (LE/LD): desgaste e porcas.",
    "Braços de direção (LE/LD): trincas, parafusos e alojamento dos terminais.",
    "Pino mestre: folga, lubrificação, rolamento e aperto.",
    "Rolamentos das rodas dianteiras: existência de folga.",
    "Coluna da direção: trincas e fixação.",
    "Reservatório do óleo da direção: vazamento e fixação.",
    "Mangueiras da direção: estado, fixação e vazamentos; avaliar substituição.",
  ]),
  sec("10", "Sistema pneumático", [
    "Indicadores de pressão: estado e valores indicados.",
    "Reservatório de ar: drenar.",
    "Válvula de segurança do tanque de ar: limpeza e funcionamento.",
    "Compressor de ar: funcionamento, fixação e vazamentos.",
    "Válvulas pneumáticas (APU, Concept, relé, 4 vias e refrigeradora): vazamento, funcionamento e fixação.",
    "Vedações e tubulações: possíveis vazamentos de ar.",
    "Serpentinas: fixação.",
    "Tubulação de ar/serpentinas: presença de óleo lubrificante.",
    "Mangueiras: estado, fixação, atrito e necessidade de troca.",
    "Reservatório: fixação e ausência de atrito nas mangueiras.",
  ]),
  sec("11", "Sistema de freio", [
    "Freio de serviço: funcionamento e eficiência.",
    "Válvulas pneumáticas: vazamentos de ar e atuação.",
    "Freio de estacionamento: atuação.",
    "Lonas de freio: desgaste, quebra, contaminantes e necessidade de troca.",
    "Cuícas: funcionamento e vazamentos.",
    "Articulações de acionamento: desgaste das buchas e engripamento.",
    "Regulagem automática do freio: atuação e travamento.",
    "Retentores dos cubos das rodas: vazamentos de óleo.",
    "Catracas de regulagem: desgaste e travamento.",
    "Pedal de acionamento: pinos, buchas, curso e desgaste.",
  ]),
  sec("12", "Freio motor", [
    "Freio motor: funcionamento, fixação e vazamentos de ar.",
    "Coletor de escape: desgaste do eixo da borboleta de fechamento.",
    "Articulação da haste: desgaste e posição.",
    "Válvula de acionamento: estado e funcionamento.",
  ]),
  sec("13", "Cabine", [
    "Lataria e pontos de fixação: trincas, amassados e corrosão.",
    "Componentes internos: fixação e condição.",
    "Porta principal: braço, limitador, regulagem e dobradiças.",
    "Banco do motorista: tapeçaria, estrutura e assoalho.",
    "Cinto de segurança: estado, trava e fixação.",
    "Para-brisa e vidros laterais: fixação, vedação e estado.",
    "Extintor de incêndio: validade, carga e fixação.",
    "Sistema de refrigeração da cabine: funcionamento.",
    "Agregados da cabine: fixação.",
    "Quebra-sol esquerdo: condição.",
    "Quebra-sol direito: condição.",
  ]),
  sec("14", "Estrutura e chassi", [
    "Agregados ao chassi: trincas nos pontos de fixação.",
    "Estrutura de fixação do motor e transmissão: trincas e parafusos soltos.",
    "Chassi: trincas nas regiões de solda e pontos de maior flexão.",
    "Estrutura de fixação do eixo dianteiro: trincas e parafusos soltos.",
    "Parafusos das rodas: aperto.",
    "Parafusos da carroceria e do chassi: aperto.",
  ]),
  sec("15", "Pneus e rodas", [
    "Pneus: cortes, furos, vazamentos, desgaste e objetos cravados.",
    "Rodas dianteiras: sinais de desalinhamento.",
    "Pressão dos pneus: calibrar com pneus frios.",
    "Porcas e olhais dos parafusos das rodas: trincas, folgas e ausência.",
    "Rodas: reaperto.",
    "Na troca de pneus, verificar microtrincas, especialmente entre os olhais e o flange.",
  ]),
  sec("16", "Mangotes e engates", [
    "Mangueiras/mangotes: vazamentos.",
    "Mangueiras/mangotes: ressecamento e desgaste.",
    "Engates macho e fêmea: encaixe, vedação e condição.",
  ]),
  sec("17", "Tanques e compartimentos", [
    "Tanques: vazamentos em geral.",
    "Tanques: sinalização e pintura.",
    "Bocas dos tanques: vazamentos e vedação.",
    "Saídas das portinholas/flautas: vazamentos.",
    "Tampas e borrachas das saídas: presença e ressecamento.",
  ]),
  sec("18", "Sistema elétrico", [
    "Chave geral: estado e funcionamento.",
    "Bateria: limpeza, fixação, polos, cabos e nível do eletrólito.",
    "Fiações, conectores e plugues (ADM/PLD): limpeza, fixação e isolamento.",
    "Indicadores do painel do operador: funcionamento e limpeza.",
    "Alternador: tensão entre 27,3 e 28,1 V, estado, correia e polia.",
    "Motor de partida: fixação, funcionamento e fiação; chicote preso ao chassi.",
    "Correias: estado, trincas e tensão.",
    "Sensor de turbo: limpeza e fixação.",
    "Computador de bordo: falhas de comunicação entre módulos FR, MR e demais módulos.",
    "Motor e eixo do limpador: funcionamento e fixação.",
    "Tomadas do engate: estado, fixação e funcionamento.",
    "Fios de ignição e chicotes: estado, isolamento e fixação.",
    "Sensores de temperatura e demais sensores: estado e fixação.",
  ]),
  sec("19", "Iluminação interna", [
    "Luz de salão: 1º e 2º estágio.",
    "Luz de leitura.",
    "Indicadores das poltronas.",
    "Luz de ocupado.",
    "Luz da cabine.",
    "Luz da escada.",
  ]),
  sec("20", "Iluminação externa e sinalização", [
    "Indicador de temperatura no painel.",
    "Limpador de para-brisa.",
    "Esguicho do limpador.",
    "Farol alto.",
    "Farol baixo.",
    "Farol de milha.",
    "Farol de neblina.",
    "Pisca-alerta.",
    "Seta direita.",
    "Seta esquerda.",
    "Chave de seta.",
    "Lanternas delimitadoras dianteiras.",
    "Lanternas delimitadoras traseiras.",
    "Luz de freio.",
    "Luz de ré.",
    "Sirene de ré.",
    "Luz do bagageiro.",
    "Lâmpadas delimitadoras laterais.",
    "Caixa de fusíveis, conectores e fusíveis: fixação e estado.",
    "Buzina.",
    "Luz de placa.",
    "Luz de emergência.",
  ]),
  sec("21", "Ar-condicionado", [
    "Funcionamento do ar-condicionado.",
    "Eficiência do ventilador.",
    "Limpeza do filtro de ar.",
    "Visor do refrigerante: presença de bolhas.",
    "Correia do ar-condicionado: tensão e estado.",
    "Condensador: limpeza.",
    "Compressor: estado, fixação e vazamentos.",
  ]),
  sec("22", "Trem de força, direção e suspensão", [
    "Barras de reação dos eixos traseiros: desgaste dos mancais e trincas.",
    "Eixo traseiro: fixação e aperto dos parafusos.",
    "Manga de eixo (LE/LD): folga.",
    "Amortecedores e buchas: fixação, estado e necessidade de substituição.",
    "Bolsas de ar: fissuras, vazamentos e mangueiras.",
    "Canos das serpentinas: folga.",
    "Suporte da válvula niveladora: estado e fixação.",
    "Tomada de força: acionamento e vazamentos.",
    "Cruzetas da tomada de força: folga e estado.",
    "Cruzetas do cardan dianteiro/traseiro: folga e estado.",
    "Bucha/rolamento central: estado e folga.",
  ]),
];

const IMPLEMENTO: Record<TipoInspecaoMec, SecaoInspecao> = {
  multifuncional: sec("23", "Implemento multifuncional", [
    "Bomba hidráulica: vazamentos, fixação e funcionamento.",
    "Tomada de força: condição, fixação e funcionamento.",
    "Mancais: lubrificação, desgaste e folga.",
    "Buchas: lubrificação, desgaste e folga.",
    "Carroceria: condição, integridade e fixação.",
    "Escada: condição e fixação.",
    "Guarda-corpo: condição, integridade e fixação.",
    "Articulações dos pinos: folga, desgaste e fixação.",
    "Trava do moitão: presença, condição e funcionamento.",
    "Mangueiras hidráulicas: vazamentos, ressecamento, fixação e desgaste.",
    "Registros: condição, acionamento e vedação.",
    "Proteções do implemento: presença, condição e fixação.",
    "Tambor de produto desengraxante: condição e fixação.",
    "Tambor de produto LGE: condição e fixação.",
    "Carretéis: condição e funcionamento.",
    "Faixas refletivas: presença, conservação e visibilidade.",
  ]),
  munck: sec("23", "Implemento munck", [
    "Bomba hidráulica: vazamentos, fixação e funcionamento.",
    "Tomada de força: condição, fixação e funcionamento.",
    "Mancais: lubrificação, desgaste e folga.",
    "Buchas: lubrificação, desgaste e folga.",
    "Carroceria: condição, integridade e fixação.",
    "Escada: condição e fixação.",
    "Trava do moitão: presença, condição e funcionamento.",
    "Mangueiras hidráulicas: vazamentos, ressecamento, fixação e desgaste.",
    "Proteções do implemento: presença, condição e fixação.",
  ]),
  pipa: sec("23", "Implemento pipa", [
    "Tomada de força: vazamento, fixação e funcionamento.",
    "Correias: condição, desgaste e tensão.",
    "Mancais: lubrificação e estado.",
    "Buchas: lubrificação e estado.",
    "Tanque: fixação, condição e vazamentos.",
    "Carroceria: fixação, condição e integridade.",
    "Escada: condição e fixação.",
    "Guarda-corpo: condição e fixação.",
    "Articulações dos pinos: folga e desgaste.",
    "Mangueiras: vazamentos, ressecamento e fixação.",
    "Registros: condição, acionamento e vedação.",
    "Proteções: condição, fixação e integridade.",
    "Tambor de produto desengraxante: condição e fixação.",
    "Tambor de produto LGE: condição e fixação.",
    "Carretéis: condição e funcionamento.",
    "Faixas refletivas: presença, conservação e visibilidade.",
  ]),
  comboio: sec("23", "Implemento comboio", [
    "Bomba hidráulica: vazamentos e funcionamento.",
    "Correias: condição, desgaste e tensão.",
    "Suporte de fixação do tanque hidráulico: condição.",
    "Mancais: lubrificação e estado.",
    "Buchas: lubrificação e estado.",
    "Tanque hidráulico: fixação e vazamentos.",
    "Escada: condição e fixação.",
    "Guarda-corpo: condição e fixação.",
    "Articulações dos pinos: folga e desgaste.",
    "Mangueiras: vazamentos, ressecamento e fixação.",
    "Carretéis: condição e funcionamento.",
    "Amortecedores de porta: condição e fixação.",
    "Registrador do bloco volumétrico: condição e funcionamento.",
    "Registrador de insumos: condição e funcionamento.",
    "Propulsora: condição e funcionamento.",
    "Pistola para diesel: condição e funcionamento.",
    "Pistola para graxa: condição e funcionamento.",
    "Faixas refletivas: presença, conservação e visibilidade.",
  ]),
};

/** Seções do checklist do tipo (segurança + 1 a 22 + implemento). */
export function secoesInspecaoMec(tipo: TipoInspecaoMec): SecaoInspecao[] {
  return [SEGURANCA, ...COMUNS, IMPLEMENTO[tipo]];
}

/** Tipo do checklist pelo cadastro do equipamento (equipamentos.tipo). null = sem checklist (ex.: SKID). */
export function tipoInspecaoDoEquipamento(tipoEquipamento: string | null | undefined): TipoInspecaoMec | null {
  const t = String(tipoEquipamento || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase();
  if (t.includes("MULTIFUNCIONAL")) return "multifuncional";
  if (t.includes("MUNCK")) return "munck";
  if (t.includes("PIPA")) return "pipa";
  if (t.includes("COMBOIO")) return "comboio";
  return null;
}

/** Texto do item com a seção (usado na descrição do backlog e na consulta). */
export function rotuloItemInspecaoMec(tipo: TipoInspecaoMec, itemId: string): string {
  for (const s of secoesInspecaoMec(tipo)) {
    const it = s.itens.find((i) => i.id === itemId);
    if (it) return s.id === "seg" ? `${s.titulo}: ${it.texto}` : `${s.id}. ${s.titulo} / ${it.id} ${it.texto}`;
  }
  return itemId;
}

// ── Vencimento (ciclo de 15 dias por placa) ─────────────────────────────────

export type SituacaoInspecao = "nunca" | "vencida" | "vence_hoje" | "perto" | "em_dia";

export function situacaoInspecao(ultimaISO: string | null | undefined, hoje: Date = new Date()): {
  situacao: SituacaoInspecao;
  proximaISO: string | null;
  dias: number | null;
} {
  if (!ultimaISO) return { situacao: "nunca", proximaISO: null, dias: null };
  const [y, m, d] = ultimaISO.slice(0, 10).split("-").map(Number);
  const prox = new Date(y, m - 1, d + CICLO_INSPECAO_DIAS);
  const h = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate());
  const dias = Math.round((prox.getTime() - h.getTime()) / 86_400_000);
  const pad = (n: number) => String(n).padStart(2, "0");
  const proximaISO = `${prox.getFullYear()}-${pad(prox.getMonth() + 1)}-${pad(prox.getDate())}`;
  const situacao: SituacaoInspecao = dias < 0 ? "vencida" : dias === 0 ? "vence_hoje" : dias <= AVISO_VENCIMENTO_DIAS ? "perto" : "em_dia";
  return { situacao, proximaISO, dias };
}

export const ROTULO_SITUACAO: Record<SituacaoInspecao, string> = {
  nunca: "Sem inspeção",
  vencida: "Vencida",
  vence_hoje: "Vence hoje",
  perto: "Perto de vencer",
  em_dia: "Em dia",
};

/** Ordem de urgência na lista (mais urgente primeiro). */
export const ORDEM_SITUACAO: Record<SituacaoInspecao, number> = { vencida: 0, nunca: 1, vence_hoje: 2, perto: 3, em_dia: 4 };
