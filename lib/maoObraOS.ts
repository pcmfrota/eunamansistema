// Mão de Obra gerada pela Ordem de Serviço.
//
// Cada etapa da OS (descricoes_atividade) escolhe um código de apontamento PRODUTIVO do
// catálogo de mão de obra (mao_obra_apontamentos_catalogo). Ao gravar a OS, o banco
// (supabase/migrations/20261211030000_mao_obra_gerada_pela_os.sql) lança a etapa como
// atividade produtiva na ficha de mão de obra do mecânico daquele dia.

export type CodigoMaoObra = { codigo: string; descricao: string };

// Usado só quando o catálogo ainda não foi baixado no aparelho (primeiro uso offline).
// Mesmos códigos produtivos cadastrados em mao_obra_apontamentos_catalogo.
const PRODUTIVOS_PADRAO: CodigoMaoObra[] = [
  { codigo: "201", descricao: "CALIBRAR" },
  { codigo: "202", descricao: "COLETAR" },
  { codigo: "203", descricao: "DESINSTALAR" },
  { codigo: "204", descricao: "FABRICAR" },
  { codigo: "205", descricao: "INSTALAR" },
  { codigo: "206", descricao: "LUBRIFICAR" },
  { codigo: "207", descricao: "MARCAR" },
  { codigo: "208", descricao: "PINTAR" },
  { codigo: "209", descricao: "REAPERTAR" },
  { codigo: "210", descricao: "REGULAR" },
  { codigo: "211", descricao: "REPARAR" },
  { codigo: "212", descricao: "REVISAR" },
  { codigo: "213", descricao: "SOLDAR" },
  { codigo: "214", descricao: "TESTAR" },
  { codigo: "215", descricao: "TROCAR" },
  { codigo: "216", descricao: "VERIFICAR" },
  { codigo: "217", descricao: "INSPEÇÃO" },
];

/** Códigos produtivos ativos do catálogo, em ordem; cai na lista padrão se o catálogo está vazio. */
export function codigosProdutivosMaoObra(catalogo?: any[] | null): CodigoMaoObra[] {
  const lista = (catalogo || [])
    .filter((c: any) => c && c.produtivo && c.ativo !== false && c.codigo)
    .map((c: any) => ({ codigo: String(c.codigo), descricao: String(c.descricao || "") }))
    .sort((a, b) => a.codigo.localeCompare(b.codigo));
  return lista.length > 0 ? lista : PRODUTIVOS_PADRAO;
}

/** Etapa que vai virar mão de obra (tem mecânico ou horário) precisa do código da atividade. */
export function etapaSemCodigoMaoObra(etapa: {
  apontamento_codigo?: string | null;
  mecanico_nome?: string | null;
  hora_inicio?: string | null;
  hora_fim?: string | null;
}): boolean {
  const usada = !!(String(etapa.mecanico_nome || "").trim() || etapa.hora_inicio || etapa.hora_fim);
  return usada && !String(etapa.apontamento_codigo || "").trim();
}

export function novoIdEtapa(): string {
  return typeof crypto !== "undefined" && (crypto as any).randomUUID
    ? (crypto as any).randomUUID()
    : `et_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}
