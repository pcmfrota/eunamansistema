// Cadastro central de colaboradores (tabela public.colaboradores) — regras comuns ao site,
// ao app de campo e aos demais módulos (OS, Mão de Obra, Programação Mecânica, relatórios).
// Os dados vêm do banco (e do cache offline "colaboradores" do IndexedDB); nada é fixo no código.

export type Colaborador = {
  id: string;
  nome: string;
  matricula?: string | null;
  cargo?: string | null;
  departamento?: string | null;
  local?: string | null;
  tipo?: string | null;
  status?: string | null;
  data_admissao?: string | null;
};

const semAcento = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "");
const norm = (s: unknown) => semAcento(String(s ?? "")).trim().toUpperCase();

/** Palavras-chave do cargo que fazem o colaborador aparecer como mecânico (OS, Backlog,
 *  Mão de Obra, Lubrificação...). Comparação sem acento e em maiúsculas. Mesma regra da
 *  função cargo_eh_manutencao / view mecanicos_ativos no banco. */
export const PALAVRAS_CARGO_MECANICO = [
  "MECANICO",
  "TEC. EM ELETROMECANICA",
  "AUXILIAR DE MANUTENCAO",
  "MANUTENCAO",
  "AUX. MANUTENCAO",
];

export const cargoEhManutencao = (cargo: unknown) => {
  const c = norm(cargo);
  return !!c && PALAVRAS_CARGO_MECANICO.some((p) => c.includes(p));
};

/** Mecânico = cargo com uma das palavras-chave. Cadastro sem cargo (antigos) cai no tipo MECÂNICO. */
export const ehMecanico = (c: Pick<Colaborador, "tipo"> & { cargo?: string | null }) =>
  norm(c.cargo) ? cargoEhManutencao(c.cargo) : norm(c.tipo) === "MECANICO";

/** Só "Ativo" aparece nas buscas; sem status conta como ativo (cadastros antigos). */
export const ehAtivo = (c: Pick<Colaborador, "status">) => !c.status || norm(c.status) === "ATIVO";

export const ehMecanicoAtivo = (c: Colaborador) => ehMecanico(c) && ehAtivo(c) && !!c.nome?.trim();

/** "NOME COMPLETO · Mat. 00125" (ou "sem matrícula"). A busca usa este texto,
 *  então procurar pela matrícula ou por parte do nome funciona. */
export function rotuloColaborador(c: Pick<Colaborador, "nome" | "matricula">): string {
  const m = String(c.matricula ?? "").trim();
  return `${c.nome.trim()} · ${m ? `Mat. ${m}` : "sem matrícula"}`;
}

export type OpcaoMecanico = { value: string; label: string; colaborador: Colaborador | null };

/**
 * Opções do campo "Mecânicos executores": só mecânicos ativos, em ordem alfabética, sem os já
 * escolhidos em outras linhas (sem duplicidade). `atual` mantém visível o valor desta linha,
 * mesmo que seja de uma OS antiga (nome sem cadastro ou colaborador hoje inativo).
 */
export function opcoesMecanicos(
  colaboradores: Colaborador[],
  opts: { excluirIds?: string[]; atual?: { id?: string | null; nome?: string | null; matricula?: string | null } } = {}
): OpcaoMecanico[] {
  const excluir = new Set((opts.excluirIds || []).filter(Boolean));
  const lista: OpcaoMecanico[] = colaboradores
    .filter(ehMecanicoAtivo)
    .filter((c) => !excluir.has(c.id) || c.id === opts.atual?.id)
    .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"))
    .map((c) => ({ value: c.id, label: rotuloColaborador(c), colaborador: c }));
  const a = opts.atual;
  if (a?.nome?.trim() && !lista.some((o) => o.value === (a.id || ""))) {
    // Registro histórico: mostra como foi gravado, sem alterar.
    lista.unshift({ value: a.id || `nome:${a.nome}`, label: `${rotuloColaborador({ nome: a.nome, matricula: a.matricula })} (registro da OS)`, colaborador: null });
  }
  return lista;
}

/** Valor do select pra uma linha já preenchida (id do cadastro, ou o nome em OS antigas). */
export function valorMecanico(id?: string | null, nome?: string | null, colaboradores: Colaborador[] = []): string {
  if (id) return id;
  if (!nome?.trim()) return "";
  // OS antiga só com nome: se o nome bate com um mecânico do cadastro, liga ao id dele.
  const achado = colaboradores.find((c) => ehMecanico(c) && norm(c.nome) === norm(nome));
  return achado ? achado.id : `nome:${nome}`;
}

/** Resolve o valor escolhido no select para id/nome/matrícula a gravar na OS. */
export function resolverMecanico(valor: string, colaboradores: Colaborador[]): { id: string | null; nome: string; matricula: string } {
  if (!valor) return { id: null, nome: "", matricula: "" };
  if (valor.startsWith("nome:")) return { id: null, nome: valor.slice(5), matricula: "" };
  const c = colaboradores.find((x) => x.id === valor);
  return c ? { id: c.id, nome: c.nome.trim(), matricula: String(c.matricula ?? "").trim() } : { id: null, nome: "", matricula: "" };
}

/** id do mecânico pelo nome (OS antigas, gravadas só com o nome), ou "" se não houver no cadastro. */
export function idMecanicoPorNome(nome: string | null | undefined, colaboradores: Colaborador[]): string {
  const v = valorMecanico(null, nome, colaboradores);
  return v && !v.startsWith("nome:") ? v : "";
}
