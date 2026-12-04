// Tipo de manutenção da OS (coluna ordens_servico.tipo_manutencao). Escolhido ao abrir uma
// OS nova no app de campo, junto com o motivo. A coluna legada `classe` é derivada daqui
// (PREVENTIVA ou CORRETIVA) pra não mudar MTBF/dashboards que filtram por classe.

export const TIPOS_MANUTENCAO = [
  { valor: "PREVENTIVA", rotulo: "Man. Preventiva", classe: "PREVENTIVA" },
  { valor: "CORRETIVA PROGRAMADA", rotulo: "Man. Corretiva Programada", classe: "CORRETIVA" },
  { valor: "CORRETIVA EMERGENCIAL", rotulo: "Man. Corretiva Emergencial", classe: "CORRETIVA" },
] as const;

export type TipoManutencao = (typeof TIPOS_MANUTENCAO)[number]["valor"];

/** Motivo fixo da preventiva. */
export const MOTIVO_PREVENTIVA = "BASE TEMPO";

export function ehTipoManutencao(v: unknown): v is TipoManutencao {
  return TIPOS_MANUTENCAO.some((t) => t.valor === v);
}

/** classe derivada do tipo; null quando o tipo não foi informado (não mexe na classe). */
export function classeDoTipo(tipo: unknown): "PREVENTIVA" | "CORRETIVA" | null {
  const t = TIPOS_MANUTENCAO.find((x) => x.valor === tipo);
  return t ? t.classe : null;
}

/** Texto pra ficha/listas: o tipo quando existe, senão a classe antiga. */
export function rotuloTipoManutencao(tipo?: string | null, classe?: string | null): string {
  const t = TIPOS_MANUTENCAO.find((x) => x.valor === tipo);
  if (t) return t.rotulo;
  return (classe || "CORRETIVA").toUpperCase();
}

/** Lista de motivos sem repetição por espaço/caixa (" BASE TEMPO" e "BASE TEMPO" viram um só). */
export function normalizarMotivos(lista: string[]): string[] {
  const vistos = new Map<string, string>();
  for (const m of lista) {
    const limpo = String(m || "").trim();
    if (!limpo) continue;
    const chave = limpo.toUpperCase();
    if (!vistos.has(chave)) vistos.set(chave, limpo);
  }
  return Array.from(vistos.values()).sort((a, b) => a.localeCompare(b, "pt-BR"));
}

/** Só o rótulo do tipo ("" quando a OS não tem tipo informado) — pra exportações. */
export function rotuloTipoOuVazio(tipo?: string | null): string {
  return TIPOS_MANUTENCAO.find((x) => x.valor === tipo)?.rotulo || "";
}
