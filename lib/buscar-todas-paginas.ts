// O PostgREST do Supabase devolve no máximo 1000 linhas por requisição (max_rows), mesmo
// com .limit() maior, e não avisa que cortou. Tabelas como ordens_servico, backlog e
// custos_manutencao já passaram disso, então consultas "trazer tudo" perdiam registros em
// silêncio. Este helper busca em páginas de 1000 até acabar.
//
// "montar" precisa criar uma consulta NOVA a cada chamada (os builders do supabase-js são
// mutáveis). A ordenação original da consulta é mantida e "id" entra como desempate, para a
// ordem ser estável entre páginas. Se qualquer página falhar, devolve o erro e nenhum dado,
// para ninguém trabalhar com uma lista incompleta achando que está completa.
export async function buscarTodasPaginas<T = any>(
  montar: () => any,
  opcoes: { pagina?: number; teto?: number } = {}
): Promise<{ data: T[] | null; error: any }> {
  const pagina = opcoes.pagina ?? 1000;
  const teto = opcoes.teto ?? Infinity;
  const todas: T[] = [];
  for (let from = 0; from < teto; from += pagina) {
    const to = Math.min(from + pagina, teto) - 1;
    const { data, error } = await montar().order("id", { ascending: true }).range(from, to);
    if (error) return { data: null, error };
    const linhas = (data ?? []) as T[];
    todas.push(...linhas);
    if (linhas.length < to - from + 1) break;
  }
  return { data: todas, error: null };
}
