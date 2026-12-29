"use server";

import { createClient } from "@/utils/supabase/server";
import { revalidatePath } from "next/cache";
import { registrarExclusao } from "@/lib/audit-log";

export async function getCalendario() {
  const supabase = createClient();
  const { data } = await supabase
    .from("calendario_suzano")
    .select("*")
    .order("ano", { ascending: false })
    .order("mes", { ascending: true });
  return data || [];
}

export async function saveCalendario(item: any) {
  const supabase = createClient();
  
  const data = {
    ano: Number(item.ano),
    mes: Number(item.mes),
    data_inicio: item.data_inicio,
    data_fim: item.data_fim,
    total_dias: Number(item.total_dias),
  };

  if (item.id) {
    const { error } = await supabase.from("calendario_suzano").update(data).eq("id", item.id);
    if (error) throw error;
  } else {
    const { error } = await supabase.from("calendario_suzano").insert(data);
    if (error) throw error;
  }

  revalidatePath("/calendario");
}

export async function limparDuplicatasCalendario() {
  const supabase = createClient();

  // Buscar todos os registros
  const { data, error: fetchError } = await supabase
    .from("calendario_suzano")
    .select("*")
    .order("id", { ascending: true });

  if (fetchError) throw fetchError;
  if (!data || data.length === 0) return;

  // Agrupar por mes+ano e identificar duplicatas (manter o de menor ID)
  const vistos = new Map<string, number>();
  const idsParaDeletar: number[] = [];

  for (const registro of data) {
    const chave = `${registro.mes}-${registro.ano}`;
    if (vistos.has(chave)) {
      // Este é duplicata — deletar
      idsParaDeletar.push(registro.id);
    } else {
      vistos.set(chave, registro.id);
    }
  }

  if (idsParaDeletar.length === 0) return;

  // Deletar todas as duplicatas
  const { error: deleteError } = await supabase
    .from("calendario_suzano")
    .delete()
    .in("id", idsParaDeletar);

  if (deleteError) throw deleteError;

  revalidatePath("/calendario");
  revalidatePath("/");
}

export async function deleteCalendario(id: string) {
  const supabase = createClient();

  let row: any = null;
  try {
    const { data } = await supabase
      .from("calendario_suzano")
      .select("*")
      .eq("id", id)
      .maybeSingle();
    row = data;
  } catch (err) {
    console.warn('[deleteCalendario] Falha ao buscar snapshot antes da exclusão:', err);
  }

  const { error } = await supabase.from("calendario_suzano").delete().eq("id", id);
  if (error) throw error;

  await registrarExclusao({
    supabase,
    modulo: 'Calendário Suzano',
    tabelaOrigem: 'calendario_suzano',
    registroId: id,
    descricao: row ? `Calendário ${row.mes}/${row.ano}` : null,
    dados: row,
  });

  revalidatePath("/calendario");
}
