// Port de src/services/CaptacaoService.ts — só troca @/utils/supabase/server pro client
// de browser (ver vite.config.ts), resto idêntico.
import { createClient } from "@/utils/supabase/client";
import { FichaCaptacao, LancamentoCaptacao } from "../models/captacao";
import { registrarExclusao } from "@/lib/audit-log";

export class CaptacaoService {
  static async getFichas() {
    const supabase = createClient();
    const { data, error } = await supabase
      .from("fichas_captacao")
      .select("*, lancamentos:lancamentos_captacao(*)")
      .order("created_at", { ascending: false });

    if (error) {
      console.error("Erro ao carregar fichas de captação:", error);
      throw error;
    }
    return data as FichaCaptacao[];
  }

  static async getFichaById(id: string) {
    const supabase = createClient();
    const { data, error } = await supabase
      .from("fichas_captacao")
      .select("*, lancamentos:lancamentos_captacao(*)")
      .eq("id", id)
      .single();

    if (error) {
      console.error(`Erro ao buscar ficha ${id}:`, error);
      throw error;
    }
    return data as FichaCaptacao;
  }

  static async createFicha(ficha: Omit<FichaCaptacao, "id" | "status" | "created_at"> & { id?: string }) {
    const supabase = createClient();
    const { data: { user } } = await supabase.auth.getUser();

    // Ficha criada offline já nasce com o id definitivo (gerado no aparelho), pra que os
    // lançamentos feitos nela antes de sincronizar apontem pro registro certo. Se o envio
    // anterior chegou ao servidor mas a resposta se perdeu, o reenvio devolve a mesma ficha
    // em vez de recusar como duplicada (e travar os lançamentos dela).
    if (ficha.id) {
      const { data: jaExiste, error: errBusca } = await supabase
        .from("fichas_captacao")
        .select("*")
        .eq("id", ficha.id)
        .maybeSingle();
      if (errBusca) throw errBusca;
      if (jaExiste) return jaExiste as FichaCaptacao;
    }

    // Validar se já existe uma ficha para esta placa neste período (mes/ano)
    const { data: existing, error: checkError } = await supabase
      .from("fichas_captacao")
      .select("id")
      .eq("placa", ficha.placa)
      .eq("mes", ficha.mes)
      .eq("ano", ficha.ano)
      .limit(1);

    if (checkError) {
      console.error("Erro ao verificar duplicados na criação da ficha:", checkError);
    } else if (existing && existing.length > 0) {
      throw new Error(`Já existe uma ficha cadastrada para a placa ${ficha.placa} neste período!`);
    }

    const newFicha = {
      ...ficha,
      status: "Aberta" as const,
      criado_por: user?.id || null,
      created_at: new Date().toISOString().split(".")[0], // ISO format without timezone offset milliseconds
    };

    const { data, error } = await supabase
      .from("fichas_captacao")
      .insert(newFicha)
      .select()
      .single();

    if (error) {
      console.error("Erro ao criar ficha de captação:", error);
      throw error;
    }
    return data as FichaCaptacao;
  }

  static async updateFicha(id: string, updates: Partial<FichaCaptacao>) {
    const supabase = createClient();
    const { data, error } = await supabase
      .from("fichas_captacao")
      .update(updates)
      .eq("id", id)
      .select()
      .single();

    if (error) {
      console.error(`Erro ao atualizar ficha ${id}:`, error);
      throw error;
    }
    return data as FichaCaptacao;
  }

  static async deleteFicha(id: string) {
    const supabase = createClient();

    let fichaSnapshot: any = null;
    try {
      const { data } = await supabase
        .from("fichas_captacao")
        .select("*")
        .eq("id", id)
        .maybeSingle();
      fichaSnapshot = data;
    } catch (snapshotError) {
      console.warn(`Falha ao capturar snapshot da ficha ${id} antes da exclusão:`, snapshotError);
    }

    const { error } = await supabase
      .from("fichas_captacao")
      .delete()
      .eq("id", id);

    if (error) {
      console.error(`Erro ao deletar ficha ${id}:`, error);
      throw error;
    }

    await registrarExclusao({
      supabase,
      modulo: "Captação de Água - Ficha",
      tabelaOrigem: "fichas_captacao",
      registroId: id,
      descricao: fichaSnapshot ? `Ficha ${fichaSnapshot.placa} — ${fichaSnapshot.mes}/${fichaSnapshot.ano}` : null,
      dados: fichaSnapshot,
    });

    return { success: true };
  }

  static async addLancamento(lancamento: Omit<LancamentoCaptacao, "id" | "created_at"> & { id?: string }) {
    const supabase = createClient();
    const newLancamento = {
      ...lancamento,
      created_at: new Date().toISOString().split(".")[0],
    };

    const { data, error } = await supabase
      .from("lancamentos_captacao")
      .insert(newLancamento)
      .select()
      .single();

    if (error) {
      // Reenvio de um lançamento offline que já tinha chegado ao servidor (mesmo id gerado
      // no aparelho): devolve o registro existente em vez de duplicar ou travar a fila.
      if (lancamento.id && (error as any).code === "23505") {
        const { data: existente } = await supabase
          .from("lancamentos_captacao")
          .select("*")
          .eq("id", lancamento.id)
          .maybeSingle();
        if (existente) return existente as LancamentoCaptacao;
      }
      console.error("Erro ao adicionar lançamento de captação:", error);
      throw error;
    }
    return data as LancamentoCaptacao;
  }

  static async deleteLancamento(id: string) {
    const supabase = createClient();

    let lancamentoSnapshot: any = null;
    try {
      const { data } = await supabase
        .from("lancamentos_captacao")
        .select("*")
        .eq("id", id)
        .maybeSingle();
      lancamentoSnapshot = data;
    } catch (snapshotError) {
      console.warn(`Falha ao capturar snapshot do lançamento ${id} antes da exclusão:`, snapshotError);
    }

    const { error } = await supabase
      .from("lancamentos_captacao")
      .delete()
      .eq("id", id);

    if (error) {
      console.error(`Erro ao deletar lançamento ${id}:`, error);
      throw error;
    }

    await registrarExclusao({
      supabase,
      modulo: "Captação de Água - Lançamento",
      tabelaOrigem: "lancamentos_captacao",
      registroId: id,
      descricao: lancamentoSnapshot ? `Lançamento ${lancamentoSnapshot.data} — ${lancamentoSnapshot.volume_captado || ""}` : null,
      dados: lancamentoSnapshot,
    });

    return { success: true };
  }

  static async updateLancamento(id: string, updates: Partial<LancamentoCaptacao>) {
    const supabase = createClient();
    const { data, error } = await supabase
      .from("lancamentos_captacao")
      .update(updates)
      .eq("id", id)
      .select()
      .single();

    if (error) {
      console.error(`Erro ao atualizar lançamento ${id}:`, error);
      throw error;
    }
    return data as LancamentoCaptacao;
  }
}
