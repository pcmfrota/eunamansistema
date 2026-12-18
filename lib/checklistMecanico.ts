// Checklist Mecânico (ENTREGA / RECEBIMENTO) — Comboio, Pipa, Multifuncional e Munck,
// transcrito dos formulários "Check List Caminhão ... - ENTREGA/RECEBIMENTO" (mesma numeração do
// papel, inclusive os saltos de número que existem nele).
//
// Formato novo (versão VERSAO_CHECKLIST_MECANICO), no padrão da Inspeção de Frota MEC: cada campo
// do papel vira um item com C / NC / NA (pneus: N / M / F / NA). Item NC (ou pneu F) pede defeito,
// criticidade e foto e vira backlog. Pendências extras também viram backlog.
//
// Arquivo puro (sem Next.js): usado pelo app de campo e pelo site.
// O id de cada item é o que fica gravado em checklists_mecanicos.respostas — NÃO renomeie ids
// publicados; item novo entra com id novo.
// Os registros antigos (antes desta versão) usam app/checklist-mecanicos/checklistConfig.ts.

export type TipoChecklistMecanico = "Comboio" | "Pipa" | "Multifuncional" | "Munck";
export const TIPOS_CHECKLIST_MECANICO: TipoChecklistMecanico[] = ["Comboio", "Pipa", "Multifuncional", "Munck"];

/** Versão do conteúdo — gravada em cada checklist. Registro sem versão = formato antigo. */
export const VERSAO_CHECKLIST_MECANICO = "2026-12-18";

export type RespostaChecklist = "C" | "NC" | "NA" | "N" | "M" | "F";

export type ItemChecklist = {
  id: string;
  /** Número do papel ("2.1", "4.12"). */
  num: string;
  /** Texto do grupo do papel ("Barras de proteção"). */
  grupo: string;
  /** Campo dentro do grupo ("Lateral direita"); vazio quando o grupo é um campo só. */
  campo: string;
  pneu?: boolean;
};
export type SecaoChecklist = { id: string; titulo: string; itens: ItemChecklist[] };

/** Resposta que gera backlog: NC, ou pneu em fim de vida. */
export const respostaGeraBacklog = (r?: string | null) => r === "NC" || r === "F";

/**
 * Etapa pronta: todos os itens respondidos e cada NC / pneu F já com defeito descrito e foto.
 * Usada para recolher a etapa sozinha e abrir a próxima.
 */
export function etapaChecklistPronta(
  itens: ItemChecklist[],
  respostas: Record<string, { r?: string | null; obs?: string | null; fotos?: unknown[] | null } | undefined>,
): boolean {
  return itens.length > 0 && itens.every((it) => {
    const r = respostas[it.id];
    if (!r?.r) return false;
    if (!respostaGeraBacklog(r.r)) return true;
    return !!String(r.obs || "").trim() && Array.isArray(r.fotos) && r.fotos.length > 0;
  });
}

const POSICOES_PNEU = ["DD", "DE", "TD1E", "TD1I", "TD2E", "TD2I", "TE1E", "TE1I", "TE2E", "TE2I"];

function slug(s: string) {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
}

/** Grupo do papel. Com campos → um item por campo; sem campos → um item só. */
function g(num: string, grupo: string, campos: string[] = []): ItemChecklist[] {
  if (!campos.length) return [{ id: num, num, grupo, campo: "" }];
  return campos.map((c) => ({ id: `${num}_${slug(c)}`, num, grupo, campo: c }));
}
/** Mesmo número usado duas vezes no papel (ex.: "2.3" do Multifuncional): id diferente, número igual. */
function g2(id: string, num: string, grupo: string, campos: string[] = []): ItemChecklist[] {
  return g(num, grupo, campos).map((it) => ({ ...it, id: it.id.replace(num, id) }));
}
/** Troca só o número exibido, mantendo o id já gravado nas respostas (renumerar sem perder dados). */
function nr(num: string, itens: ItemChecklist[]): ItemChecklist[] {
  return itens.map((it) => ({ ...it, num }));
}

const PNEUS: SecaoChecklist = {
  id: "s1",
  titulo: "1. Equipamento interditado · Pneus",
  itens: POSICOES_PNEU.map((p) => ({ id: `1.1_${p}`, num: "1.1", grupo: "Pneus", campo: p, pneu: true })),
};

const BARRAS = (n: string) => g(n, "Barras de proteção", ["Lateral direita", "Lateral esquerda", "Traseira"]);
const CINTO = (n: string) => g(n, "Cinto de segurança", ["Motorista", "Passageiro"]);
const MACACO = (n: string) => g(n, "Macaco / chave de roda / triângulo / mão de força", ["Macaco", "Chave de roda", "Triângulo", "Mão de força"]);
const ESTEPE = (n: string) => g(n, "Estepe / calços", ["Estepe", "Calços"]);
const RODAS = (n: string) => g(n, "Porcas / parafusos / trincas rodas", ["Porcas", "Parafusos", "Trincas rodas"]);
const VIDROS = (n: string) => g(n, "Parabrisa / vidros das portas", ["Parabrisa", "Vidros das portas"]);
const RETROVISOR = (n: string) => g(n, "Espelhos retrovisor / quebra sol", ["Retrovisor", "Quebra sol"]);
const PEDAIS = (n: string) => g(n, "Pedais / borrachas / estribos", ["Pedais", "Borrachas", "Estribos"]);
const ESCADA = (n: string) => g(n, "Escada de acesso / guarda corpo", ["Escada", "Guarda corpo"]);
const CONES = (n: string, grupo = "Cones / placas de sinalização") => g(n, grupo, ["Cones", "Placas de sinalização", "Placa de isolamento"]);
const ILUMINACAO = (n: string) => g(n, "Sistema de iluminação", ["Lado direito dianteiro", "Lado esquerdo dianteiro", "Lado direito traseiro", "Lado esquerdo traseiro"]);
const LIMPADOR = (n: string) => g(n, "Limpador do parabrisa / injetor / palheta", ["Limpador", "Injetor", "Palheta"]);
const CABINE = (n: string) => g(n, "Cabine / assoalho / bancos", ["Cabine", "Assoalho", "Bancos"]);
const AR = (n: string) => g(n, "Ar-condicionado / climatizador", ["Ar-condicionado", "Climatizador"]);
const EXTINTOR = (n: string) => g(n, "Extintor / suporte", ["Extintor", "Suporte"]);
const TRES_PONTOS = (n: string) => g(n, "Três pontos de acesso / piso antiderrapante", ["Três pontos", "Piso"]);
const SIRENE_BUZINA = (n: string) => g(n, "Sirene de ré / buzina", ["Ré", "Buzina"]);
const SINALIZACAO_RAD = (n: string) => g(n, "Sinalização / trava do radiador", ["Sinalização", "Trava"]);
const CINTAS = (n: string) => g(n, "Cintas (2T 4 m / 4T 4 m / catraca 7 m 1T / 4 pontos 4 m 8T)", ["2 cintas 2T 4 m", "2 cintas 4T 4 m", "2 cintas catraca 7 m 1T", "4 cintas 4 pontos 4 m 8T"]);

const s = (id: string, titulo: string, ...grupos: ItemChecklist[][]): SecaoChecklist => ({ id, titulo, itens: grupos.flat() });

const COMBOIO: SecaoChecklist[] = [
  PNEUS,
  s("s2", "2. Equipamento interditado",
    BARRAS("2.1"), CINTO("2.2"),
    // Tacógrafo/APR/laudo/ART e CRLV/CIV/CIPP/ANTT/FISPQ (2.3 e 2.4 do papel) retirados em
    // 18/12/2026. Numeração exibida refeita (2.3 em diante); ids originais mantidos.
    nr("2.3", g("2.5", "Partida (ignição)")),
    nr("2.4", g("2.6", "Sistema de freio / freio estacionário")),
    nr("2.5", g("2.7", "Barra de direção")),
    nr("2.6", g("2.8", "Kit ambiental: 1 par de botas de borracha, 4 cones flexíveis laranjas 75 cm (NBR 15071), 6 cones PVC pretos 50 cm, 1 pá antifaiscante cabo curto, 1 enxada antifaiscante cabo curto, 4 placas amarelas de isolamento (perigo, afaste-se), 1 bolsa grande p/ kit, 1 envelope (doc). Em caso de rompimento do lacre, solicitar checklist ao PCM")),
    nr("2.7", g("2.9", "Aterramento chassi tanque / tanque MVE", ["Chassi / tanque", "Tanque MVE"])),
    nr("2.8", ESCADA("2.10")), nr("2.9", TRES_PONTOS("2.11")),
    nr("2.10", g("2.12", "Vazamento de combustível")),
    nr("2.11", EXTINTOR("2.13")), nr("2.12", SINALIZACAO_RAD("2.14")),
    nr("2.13", g("2.15", "Sirene de ré")),
  ),
  s("s3", "3. Obrigatórios para operação",
    g("3.1", "Propulsora / pistolas / calibrador / régua / tabela / cinto com duplo talabarte", ["Propulsora", "Bico p/ diesel", "Bico p/ graxa", "Bico p/ insumo", "Calibrador de pneu", "Régua p/ tanque", "Tabela", "Cinto c/ duplo talabarte"]),
    g("3.2", "Registradora de diesel / insumo", ["Diesel", "Insumo"]),
  ),
  s("s4", "4. Manutenção programada",
    MACACO("4.1"), ESTEPE("4.2"), RODAS("4.3"), VIDROS("4.4"),
    g("4.5", "Dispositivo de limitação da porta"),
    LIMPADOR("4.6"), RETROVISOR("4.7"), PEDAIS("4.8"), CABINE("4.9"), AR("4.10"),
    CONES("4.11", "Placas de sinalização / isolamento"),
    ILUMINACAO("4.12"),
    g("4.13", "Vazamento de ar"),
    g("4.14", "Vazamento de óleo - implemento ou caminhão"),
    g("4.15", "Suspensão"),
    g("4.16", "Faixas refletivas"),
    g("4.17", "Tomada de força (ruído, vazamento, funcionamento)"),
    g("4.18", "Mangueira dos carretéis"),
    g("4.19", "Integridade dos carretéis"),
    g("4.20", "Amortecedor de casaria"),
    g("4.21", "Correia do implemento"),
    g("4.22", "Suporte de fixação do tanque hidráulico"),
    g("4.23", "Graxeiros do equipamento (catraca, cruzeta etc.)"),
    g("4.24", "Setor de direção"),
    g("4.25", "Líquido de arrefecimento"),
    g("4.26", "Chassi (trincas etc.)"),
  ),
];

const PIPA: SecaoChecklist[] = [
  PNEUS,
  s("s2", "2. Equipamento interditado",
    BARRAS("2.1"), CINTO("2.2"),
    // Tacógrafo/APR/laudo/ART e CRLV/CIV/CIPP/ANTT/FISPQ (2.3 e 2.4 do papel) retirados em
    // 18/12/2026. Numeração exibida refeita (2.3 em diante); ids originais mantidos.
    nr("2.3", g("2.5", "Partida (ignição)")),
    nr("2.4", g("2.6", "Sistema de freio / freio estacionário")),
    nr("2.5", g("2.7", "Barra de direção")),
    nr("2.6", ESCADA("2.8")), nr("2.7", TRES_PONTOS("2.9")),
    nr("2.8", g("2.10", "Vazamento de combustível")),
    nr("2.9", SIRENE_BUZINA("2.11")), nr("2.10", SINALIZACAO_RAD("2.12")), nr("2.11", EXTINTOR("2.13")),
  ),
  s("s3", "3. Obrigatórios para operação",
    g("3.1", "Escada de alumínio 08 degraus 2,70 x 4,50 m / gancho com ponta curvada / canhão LGE / maraca", ["Escada", "Gancho", "Canhão LGE", "Maraca"]),
  ),
  s("s4", "4. Manutenção programada",
    MACACO("4.1"), ESTEPE("4.2"), RODAS("4.3"), VIDROS("4.4"), RETROVISOR("4.5"), PEDAIS("4.6"),
    CONES("4.8"), ILUMINACAO("4.9"), LIMPADOR("4.10"),
    g("4.11", "Vazamento de ar"),
    g("4.12", "Vazamento de óleo - implemento ou caminhão"),
    g("4.13", "Suspensão"),
    g("4.18", "Vazamento de água na bomba"),
    g("4.19", "Mangueiras d'água"),
    CABINE("4.20"), AR("4.21"),
    g("4.22", "Faixas refletivas"),
    g("4.23", "Dispositivo de limitação da porta"),
    g("4.24", "Carroceria"),
    g("4.26", "Graxeiros do equipamento (catraca, cruzeta etc.)"),
    g("4.27", "Mangueiras"),
    g("4.28", "Setor de direção"),
    g("4.29", "Líquido de arrefecimento"),
    g("4.30", "Chassi (trincas etc.)"),
    g("4.31", "Tomada de força (ruído, vazamento, funcionamento)"),
    g("4.32", "Caixote guarda volumes"),
    g("4.33", "Manômetro de pressão da bomba do implemento"),
    g("4.35", "Registros"),
    g("4.36", "Maraca"),
  ),
];

const MULTIFUNCIONAL: SecaoChecklist[] = [
  PNEUS,
  s("s2", "2. Equipamento interditado",
    BARRAS("2.1"), CINTO("2.2"),
    // Os dois "2.3" do papel (Tacógrafo/APR/laudo e CRLV/CIV/CIPP/ANTT/FISPQ) retirados em
    // 18/12/2026. Numeração exibida refeita (2.3 em diante); ids originais mantidos (2.4, 2.5…)
    // para não desalinhar as respostas já gravadas.
    nr("2.3", g("2.4", "Partida (ignição)")),
    nr("2.4", g("2.5", "Sistema de freio / freio estacionário")),
    nr("2.5", g("2.6", "Barra de direção")),
    nr("2.6", ESCADA("2.7")), nr("2.7", TRES_PONTOS("2.8")),
    nr("2.8", g("2.9", "Vazamento de combustível")),
    nr("2.9", SIRENE_BUZINA("2.10")), nr("2.10", SINALIZACAO_RAD("2.11")), nr("2.11", EXTINTOR("2.12")),
  ),
  s("s3", "3. Obrigatórios para operação", CINTAS("3.1")),
  s("s4", "4. Manutenção programada",
    MACACO("4.1"), ESTEPE("4.2"), RODAS("4.3"), VIDROS("4.4"), RETROVISOR("4.5"), PEDAIS("4.6"),
    CONES("4.8"), ILUMINACAO("4.9"), LIMPADOR("4.10"),
    g("4.11", "Vazamento de ar"),
    g("4.12", "Vazamento de óleo - implemento ou caminhão"),
    g("4.13", "Suspensão"),
    g("4.14", "Pinos do guindauto"),
    g("4.15", "Válvula de segurança do guindauto"),
    g("4.16", "Patolas"),
    g("4.17", "Trava do moitão"),
    g("4.18", "Vazamento de água na bomba"),
    g("4.19", "Mangueiras d'água"),
    CABINE("4.20"), AR("4.21"),
    g("4.22", "Faixas refletivas"),
    g("4.23", "Adesivo de capacidade de carga"),
    g("4.24", "Dispositivo de limitação da porta"),
    g("4.25", "Carroceria"),
    g("4.26", "Giro da torre"),
    g("4.27", "Graxeiros do equipamento (catraca, cruzeta etc.)"),
    g("4.28", "Mangueiras"),
    g("4.29", "Setor de direção"),
    g("4.30", "Líquido de arrefecimento"),
    g("4.31", "Chassi (trincas etc.)"),
    g("4.32", "Tomada de força (ruído, vazamento, funcionamento)"),
    g("4.33", "Caixote de cintas"),
    g("4.34", "Manômetro de pressão da bomba do implemento"),
    g("4.35", "Cilindro pneumático carroceria"),
    g("4.36", "Registros"),
    g("4.37", "Maraca"),
  ),
];

const MUNCK: SecaoChecklist[] = [
  PNEUS,
  s("s2", "2. Equipamento interditado",
    BARRAS("2.1"), CINTO("2.2"),
    // Tacógrafo/cronotacógrafo e CRLV/CIV/CIPP (2.3 e 2.4 do papel) retirados em 18/12/2026.
    // Numeração exibida refeita (2.3 em diante); ids originais mantidos.
    nr("2.3", g("2.5", "Partida (ignição)")),
    nr("2.4", g("2.6", "Sistema de freio / freio estacionário")),
    nr("2.5", g("2.7", "Barra de direção")),
  ),
  s("s3", "3. Obrigatórios para operação", CINTAS("3.1")),
  s("s4", "4. Manutenção programada",
    MACACO("4.1"), ESTEPE("4.2"), RODAS("4.3"), VIDROS("4.4"), RETROVISOR("4.5"), PEDAIS("4.6"), ESCADA("4.7"),
    CONES("4.8"), ILUMINACAO("4.9"),
    g("4.10", "Sirene de ré"),
    LIMPADOR("4.11"),
    g("4.12", "Vazamento de ar"),
    g("4.13", "Vazamento de óleo - implemento ou caminhão"),
    g("4.14", "Suspensão"),
    g("4.15", "Pinos do guindauto"),
    g("4.16", "Válvula de segurança do guindauto"),
    g("4.17", "Patolas"),
    g("4.18", "Trava do moitão"),
    CABINE("4.19"), AR("4.20"), EXTINTOR("4.21"),
    g("4.22", "Faixas refletivas"),
    g("4.23", "Adesivo de capacidade de carga"),
    g("4.24", "Dispositivo de limitação da porta"),
    g("4.25", "Carroceria"),
    g("4.26", "Giro da torre"),
    g("4.27", "Graxeiros do equipamento (catraca, cruzeta etc.)"),
    g("4.28", "Mangueiras"),
    g("4.29", "Setor de direção"),
    g("4.30", "Líquido de arrefecimento"),
    g("4.31", "Chassi (trincas etc.)"),
    g("4.32", "Tomada de força (ruído, vazamento, funcionamento)"),
    g("4.33", "Caixote de cintas"),
  ),
];

const CONFIG: Record<TipoChecklistMecanico, SecaoChecklist[]> = { Comboio: COMBOIO, Pipa: PIPA, Multifuncional: MULTIFUNCIONAL, Munck: MUNCK };

export function secoesChecklistMecanico(tipo: string | null | undefined): SecaoChecklist[] {
  return CONFIG[tipo as TipoChecklistMecanico] || [];
}

/** Tipo do checklist a partir do tipo do equipamento ("MUNCK", "PIPA"...). */
export function tipoChecklistDoEquipamento(tipoEquipamento: string | null | undefined): TipoChecklistMecanico | null {
  const t = String(tipoEquipamento || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase();
  if (t.includes("COMBOIO")) return "Comboio";
  if (t.includes("PIPA")) return "Pipa";
  if (t.includes("MULTIFUNC")) return "Multifuncional";
  if (t.includes("MUNCK")) return "Munck";
  return null;
}

/** "4.1 Macaco / chave de roda... · Macaco" — usado na descrição do backlog e na ficha. */
export function rotuloItemChecklist(it: ItemChecklist): string {
  return `${it.num} ${it.grupo}${it.campo ? ` · ${it.campo}` : ""}`;
}

export function itemChecklistPorId(tipo: string, id: string): ItemChecklist | null {
  for (const sec of secoesChecklistMecanico(tipo)) for (const it of sec.itens) if (it.id === id) return it;
  return null;
}

/** Registro gravado no formato novo (com ficha, assinatura e backlogs pelo banco)? */
export const ehChecklistNovo = (c: { versao_checklist?: string | null } | null | undefined) => !!c?.versao_checklist;

export type PendenciaExtra = { id: string; desc: string; crit: "A" | "B"; fotos: string[] };
