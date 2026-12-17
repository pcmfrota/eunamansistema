"use server";

import { createClient } from "@/utils/supabase/server";

/** Inspeção completa (com respostas e fotos), buscada só ao abrir o detalhe. */
export async function getInspecaoFrotaMec(id: string) {
  const supabase = createClient();
  const { data, error } = await supabase.from("inspecao_frota_mec").select("*").eq("id", id).maybeSingle();
  if (error) return { error: error.message };
  return { data };
}

export type FiltroHistoricoMec = {
  de?: string | null;
  ate?: string | null;
  placa?: string | null;
  mecanico?: string | null;
  tipo?: string | null;
  soNc?: boolean;
};

// Teto de linhas de uma busca do histórico (a tela avisa quando bate no teto).
const LIMITE_HISTORICO = 1000;

const COLUNAS_RESUMO =
  "id, placa, tipo_checklist, data_inspecao, hora_inicio, hora_fim, km_inicial, km_final, horimetro, numero_os, frota_prefixo, turno, motorista, mecanico, mecanico_matricula, qtd_conforme, qtd_nc, qtd_na, total_itens, resultado, concordou_em, criado_por_nome, created_at";

const dataISO = (s?: string | null) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null);
// Tira os curingas do ilike: o texto digitado é buscado literalmente.
const textoBusca = (s?: string | null) => String(s || "").replace(/[%_\\,()]/g, " ").trim();

/** Histórico completo (sem corte de data), filtrado. Só o resumo, sem respostas/fotos. */
export async function buscarHistoricoInspecoesMec(f: FiltroHistoricoMec) {
  const supabase = createClient();
  let q = supabase.from("inspecao_frota_mec").select(COLUNAS_RESUMO, { count: "exact" });
  const de = dataISO(f?.de), ate = dataISO(f?.ate);
  if (de) q = q.gte("data_inspecao", de);
  if (ate) q = q.lte("data_inspecao", ate);
  const placa = textoBusca(f?.placa).toUpperCase();
  if (placa) q = q.ilike("placa", `%${placa}%`);
  const mec = textoBusca(f?.mecanico);
  if (mec) q = q.ilike("mecanico", `%${mec}%`);
  if (f?.tipo) q = q.eq("tipo_checklist", f.tipo);
  if (f?.soNc) q = q.gt("qtd_nc", 0);
  const { data, error, count } = await q
    .order("data_inspecao", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(LIMITE_HISTORICO);
  if (error) return { error: error.message };
  return { data: data || [], total: count ?? (data || []).length, limite: LIMITE_HISTORICO };
}

/** Inspeções completas (com respostas) pra PDF em lote e planilha de itens NC. Até 200 por chamada. */
export async function getInspecoesFrotaMecCompletas(ids: string[]) {
  const lista = Array.from(new Set((ids || []).filter((x) => /^[0-9a-f-]{36}$/i.test(x)))).slice(0, 200);
  if (!lista.length) return { data: [] as any[] };
  const supabase = createClient();
  const { data, error } = await supabase.from("inspecao_frota_mec").select("*").in("id", lista);
  if (error) return { error: error.message };
  const ordem = new Map(lista.map((id, i) => [id, i]));
  return { data: (data || []).sort((a: any, b: any) => (ordem.get(a.id) ?? 0) - (ordem.get(b.id) ?? 0)) };
}

/** Linha do tempo de uma placa: todas as inspeções (com respostas) e a situação atual dos backlogs gerados. */
export async function getLinhaDoTempoPlacaMec(placa: string) {
  const p = String(placa || "").toUpperCase().trim();
  if (!p) return { error: "Placa inválida." };
  const supabase = createClient();
  const { data, error } = await supabase
    .from("inspecao_frota_mec")
    .select("*")
    .eq("placa", p)
    .order("data_inspecao", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(500);
  if (error) return { error: error.message };
  const idsBacklog: string[] = [];
  for (const i of data || []) {
    for (const r of Object.values((i as any).respostas || {}) as any[]) {
      if (r?.r === "NC" && typeof r.backlog_id === "string") idsBacklog.push(r.backlog_id);
    }
  }
  const backlogs: Record<string, { status: string | null; criticidade: string | null }> = {};
  for (let k = 0; k < idsBacklog.length; k += 200) {
    const { data: b } = await supabase.from("backlog").select("id, status, criticidade").in("id", idsBacklog.slice(k, k + 200));
    for (const x of b || []) backlogs[(x as any).id] = { status: (x as any).status ?? null, criticidade: (x as any).criticidade ?? null };
  }
  return { data: data || [], backlogs };
}

/**
 * Exclui uma inspeção (só administrador; conferido no banco). Desfaz o que ela gerou: backlogs
 * ainda intocados e a marcação do calendário. Tudo vai para o histórico de exclusões.
 */
export async function excluirInspecaoFrotaMec(id: string, motivo: string) {
  if (!/^[0-9a-f-]{36}$/i.test(String(id || ""))) return { error: "Inspeção inválida." };
  const supabase = createClient();
  const { data, error } = await supabase.rpc("excluir_inspecao_frota_mec", { p_id: id, p_motivo: String(motivo || "").trim() || null });
  if (error) return { error: error.message };
  return { data: data as { ok: boolean; backlogs_apagados: string[]; backlogs_mantidos: { id: string; status: string | null; descricao: string }[]; calendario: string } };
}
