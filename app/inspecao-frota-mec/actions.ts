"use server";

import { createClient } from "@/utils/supabase/server";

/** Inspeção completa (com respostas e fotos), buscada só ao abrir o detalhe. */
export async function getInspecaoFrotaMec(id: string) {
  const supabase = createClient();
  const { data, error } = await supabase.from("inspecao_frota_mec").select("*").eq("id", id).maybeSingle();
  if (error) return { error: error.message };
  return { data };
}
