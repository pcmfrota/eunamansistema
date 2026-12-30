"use server";

import { createClient } from "@/utils/supabase/server";
import { getDashboardData } from "./dashboard";
import { hojeSP } from "@/lib/data-sp";

const historicoCache = new Map<string, { data: any, timestamp: number }>();
const CACHE_TTL_CURRENT = 30 * 1000; // 30 segundos para o mês atual
const CACHE_TTL_PAST = 24 * 60 * 60 * 1000; // 24 horas para meses passados já finalizados

export async function getHistoricoMensal(
  categoria: string = "PESADA",
  filtrosAdicionais?: { modulo?: string; area?: string; placa?: string; filial?: string; ano?: number; meses?: number[] }
) {
  const hoje = new Date();
  const todayStr = hojeSP(hoje);
  const supabase = createClient();

  let targetMaxMes = hoje.getMonth() + 1;
  let anoAtualRef = hoje.getFullYear();

  try {
    const { data: calSuzano } = await supabase
      .from("calendario_suzano")
      .select("mes, ano")
      .lte("data_inicio", todayStr)
      .gte("data_fim", todayStr)
      .maybeSingle();

    // Mês/ano operacional Suzano de hoje manda (não o civil). Antes usava o maior entre o
    // mês civil e o Suzano: na virada do ano (ex.: 29/12/2026 = RF01/2027) dava mês 12 com
    // ano 2027 e o histórico buscava 12 meses futuros.
    if (calSuzano?.mes) {
      targetMaxMes = calSuzano.mes;
      if (calSuzano.ano) anoAtualRef = calSuzano.ano;
    }
  } catch (err) {
    console.error("Erro ao buscar calendario_suzano no historico:", err);
  }

  const mesAtualRef = targetMaxMes;
  const now = Date.now();

  // Ano do gráfico: o do filtro, se escolhido; senão o ano operacional atual. Os meses vêm do
  // calendário Suzano desse ano, só os que já começaram (nada de mês futuro). Ano passado
  // mostra os 12 meses; ano atual, até o mês operacional corrente.
  const anoGrafico = filtrosAdicionais?.ano && filtrosAdicionais.ano > 0 ? filtrosAdicionais.ano : anoAtualRef;
  const monthsToFetch: { mes: number; ano: number }[] = [];
  try {
    const { data: mesesCal } = await supabase
      .from("calendario_suzano")
      .select("mes")
      .eq("ano", anoGrafico)
      .lte("data_inicio", todayStr)
      .order("mes", { ascending: true });
    (mesesCal || []).forEach((c: any) => monthsToFetch.push({ mes: c.mes, ano: anoGrafico }));
  } catch (err) {
    console.error("Erro ao buscar meses do calendario_suzano no historico:", err);
  }
  if (monthsToFetch.length === 0 && anoGrafico === anoAtualRef) {
    // Sem calendário cadastrado: comportamento anterior (jan até o mês atual).
    for (let m = 1; m <= targetMaxMes; m++) monthsToFetch.push({ mes: m, ano: anoAtualRef });
  }
  // Vários meses marcados no filtro: o gráfico mostra só esse intervalo.
  if (filtrosAdicionais?.meses && filtrosAdicionais.meses.length > 0) {
    const sel = new Set(filtrosAdicionais.meses);
    for (let i = monthsToFetch.length - 1; i >= 0; i--) {
      if (!sel.has(monthsToFetch[i].mes)) monthsToFetch.splice(i, 1);
    }
  }

  const MESES_ABREV = ["", "Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];

  // Prepara tarefas e resolve itens em cache instantaneamente
  const results: any[] = new Array(monthsToFetch.length);
  const pendingIndices: number[] = [];

  monthsToFetch.forEach((m, i) => {
    const isPastMonth = m.ano < anoAtualRef || (m.ano === anoAtualRef && m.mes < mesAtualRef);
    const cacheKey = JSON.stringify({ mes: m.mes, ano: m.ano, categoria, ...filtrosAdicionais });
    const cached = historicoCache.get(cacheKey);
    const ttl = isPastMonth ? CACHE_TTL_PAST : CACHE_TTL_CURRENT;

    if (cached && (now - cached.timestamp) < ttl) {
      results[i] = cached.data;
    } else {
      pendingIndices.push(i);
    }
  });

  // Executa os pendentes em lotes de 3 para não sobrecarregar o banco de dados
  const BATCH_SIZE = 3;
  for (let i = 0; i < pendingIndices.length; i += BATCH_SIZE) {
    const batch = pendingIndices.slice(i, i + BATCH_SIZE);
    await Promise.all(
      batch.map(async idx => {
        const m = monthsToFetch[idx];
        const cacheKey = JSON.stringify({ mes: m.mes, ano: m.ano, categoria, ...filtrosAdicionais });
        
        const r = await getDashboardData({
          mes: m.mes,
          ano: m.ano,
          categoria: categoria ? [categoria] : undefined,
          modulo: filtrosAdicionais?.modulo ? [filtrosAdicionais.modulo] : undefined,
          area: filtrosAdicionais?.area ? [filtrosAdicionais.area] : undefined,
          placa: filtrosAdicionais?.placa ? [filtrosAdicionais.placa] : undefined,
          filial: filtrosAdicionais?.filial
        });

        historicoCache.set(cacheKey, { data: r, timestamp: Date.now() });
        results[idx] = r;
      })
    );
  }

  return results.map((r, i) => {
    const m = monthsToFetch[i];
    return {
      mes: `${MESES_ABREV[m.mes]}/${String(m.ano).slice(2)}`,
      dm: r?.dm ?? 0,
      doOp: r?.doOperacional ?? 0,
    };
  });
}


