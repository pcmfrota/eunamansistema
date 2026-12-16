// Inspeção de Frota MEC (app de campo) — acesso a dados.
//
// A inspeção é gravada numa única inserção; o gatilho do banco (z_inspecao_frota_mec_integra)
// marca o calendário da Programação Mecânica e gera os backlogs dos itens NC na mesma
// transação. O id vem do aparelho: reenviar pela fila offline o que já chegou dá "duplicate
// key" (23505), que aqui conta como sucesso.
import { createClient } from "@/utils/supabase/client";

export type InspecaoMecPayload = {
  id: string;
  placa: string;
  equipamento_id: string | null;
  tipo_checklist: string;
  versao_checklist: string;
  data_inspecao: string;
  hora_inicio: string | null;
  hora_fim: string | null;
  frota_prefixo: string | null;
  numero_os: string | null;
  km_inicial: number | null;
  km_final: number | null;
  horimetro: number | null;
  motorista: string | null;
  mecanico: string;
  mecanico_matricula: string | null;
  turno: string | null;
  respostas: Record<string, any>;
  total_itens: number;
  qtd_conforme: number;
  qtd_nc: number;
  qtd_na: number;
  resultado: string | null;
  veiculo_liberado: boolean | null;
  prioridade_nc: string | null;
  servico_executado: string | null;
  pecas_utilizadas: string | null;
  pendencias_retorno: string | null;
  data_prevista: string | null;
  observacoes: string | null;
  supervisor: string | null;
  /** Assinatura do mecânico (URL na fila de fotos) e momento em que concordou com a ficha. */
  assinatura_mecanico: string | null;
  concordou_em: string | null;
  criado_por_nome: string | null;
  filial_id?: string | null;
};

export async function salvarInspecaoMec(payload: InspecaoMecPayload): Promise<{ success?: true; error?: string; codigo?: string }> {
  try {
    const supabase = createClient();
    const { error } = await supabase.from("inspecao_frota_mec").insert(payload);
    if (error) {
      if ((error as any).code === "23505") return { success: true }; // já chegou antes (reenvio)
      return { error: error.message, codigo: (error as any).code };
    }
    return { success: true };
  } catch (e: any) {
    return { error: e?.message || String(e) };
  }
}

/** Última inspeção executada por placa (calendário da Programação Mecânica). */
export async function buscarUltimasInspecoes(): Promise<Record<string, string> | null> {
  try {
    const supabase = createClient();
    const { data, error } = await supabase.rpc("inspecao_frota_mec_ultimas");
    if (error) throw error;
    const mapa: Record<string, string> = {};
    for (const r of (data || []) as { placa: string; ultima: string }[]) {
      if (r?.placa && r?.ultima) mapa[String(r.placa).toUpperCase().trim()] = String(r.ultima).slice(0, 10);
    }
    return mapa;
  } catch (e) {
    console.warn("[InspecaoMec] últimas inspeções:", e);
    return null;
  }
}

export type InspecaoMecResumo = {
  id: string;
  placa: string;
  tipo_checklist: string;
  data_inspecao: string;
  mecanico: string | null;
  qtd_nc: number;
  resultado: string | null;
  veiculo_liberado: boolean | null;
  created_at?: string;
  _pendente?: boolean;
};

/** Inspeções lançadas nos últimos 60 dias (só o resumo, sem respostas/fotos). */
export async function buscarInspecoesRecentes(): Promise<InspecaoMecResumo[] | null> {
  try {
    const supabase = createClient();
    const desde = new Date(Date.now() - 60 * 86_400_000);
    const pad = (n: number) => String(n).padStart(2, "0");
    const desdeISO = `${desde.getFullYear()}-${pad(desde.getMonth() + 1)}-${pad(desde.getDate())}`;
    const { data, error } = await supabase
      .from("inspecao_frota_mec")
      .select("id, placa, tipo_checklist, data_inspecao, mecanico, qtd_nc, resultado, veiculo_liberado, created_at")
      .gte("data_inspecao", desdeISO)
      .order("data_inspecao", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(200);
    if (error) throw error;
    return (data || []) as InspecaoMecResumo[];
  } catch (e) {
    console.warn("[InspecaoMec] recentes:", e);
    return null;
  }
}
