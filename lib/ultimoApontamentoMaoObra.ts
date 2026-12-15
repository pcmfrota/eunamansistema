// Último horário apontado na ficha de mão de obra de um mecânico, num dia.
//
// Usado na etapa da Ordem de Serviço: ao escolher o mecânico, o início da etapa já vem com o
// horário em que terminou a última atividade dele no dia (ficha de mão de obra + outras etapas
// da mesma OS ainda não gravadas). Só LEITURA: não grava nada em ficha nenhuma.
//
// Online lê o servidor (dado mais atual, inclusive de outro celular) e junta com o que está no
// aparelho (apontamentos feitos offline ainda na fila). Offline usa só o aparelho. Qualquer
// falha devolve "sem apontamento" — nunca bloqueia o preenchimento da OS.

import { localDb } from "./offline-db";
import { createClient } from "@/utils/supabase/client";

export type UltimoApontamento = {
  /** HH:MM do fim da última atividade concluída no dia (null = nenhuma). */
  hora: string | null;
  /** Número da ficha de onde veio o horário (quando veio da ficha). */
  ficha: string | null;
  /** HH:MM de início de uma atividade da ficha ainda sem término (mecânico ainda nela). */
  emAberto: string | null;
};

const SEM: UltimoApontamento = { hora: null, ficha: null, emAberto: null };

export function hhmmParaMin(t: string | null | undefined): number | null {
  const m = String(t || "").trim().match(/^([01]?\d|2[0-3]):([0-5]\d)/);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

export function minParaHhmm(m: number): string {
  const x = ((m % 1440) + 1440) % 1440;
  return `${String(Math.floor(x / 60)).padStart(2, "0")}:${String(x % 60).padStart(2, "0")}`;
}

const norm = (s: any) => String(s ?? "").trim().toUpperCase();
const dataIso = (d: any) => String(d ?? "").slice(0, 10);

/** Fim de uma atividade em minutos, contando a virada do dia (fim antes do início). */
export function fimEmMinutos(ini: string | null | undefined, fim: string | null | undefined): number | null {
  const i = hhmmParaMin(ini);
  const f = hhmmParaMin(fim);
  if (f == null) return null;
  return i != null && f <= i ? f + 1440 : f;
}

export async function ultimoApontamentoMaoObra(p: {
  nome: string;
  matricula?: string | null;
  /** AAAA-MM-DD */
  data: string;
  online: boolean;
}): Promise<UltimoApontamento> {
  const nome = norm(p.nome);
  const matr = String(p.matricula ?? "").trim();
  const data = dataIso(p.data);
  if (!nome || !/^\d{4}-\d{2}-\d{2}$/.test(data)) return SEM;

  const doMecanico = (f: any) =>
    dataIso(f?.data_jornada) === data &&
    ((matr && String(f?.mecanico_matricula ?? "").trim() === matr) || norm(f?.mecanico_nome) === nome);

  try {
    const fichas = new Map<string, any>();
    const apont = new Map<string, any>();

    // Aparelho (inclui o que foi lançado offline e ainda não subiu).
    try {
      const fl = await localDb.getAll<any>("fichas_mao_obra");
      (fl || []).filter(doMecanico).forEach((f) => fichas.set(f.id, f));
    } catch { /* sem base local */ }

    // Servidor: fichas do dia (outro celular pode ter lançado).
    if (p.online) {
      try {
        const { data: fs } = await createClient()
          .from("fichas_mao_obra")
          .select("id, numero_ficha, mecanico_nome, mecanico_matricula, data_jornada")
          .eq("data_jornada", data);
        (fs || []).filter(doMecanico).forEach((f: any) => fichas.set(f.id, { ...fichas.get(f.id), ...f }));
      } catch { /* fica com o do aparelho */ }
    }
    if (!fichas.size) return SEM;
    const ids = Array.from(fichas.keys());

    try {
      const al = await localDb.getAll<any>("apontamentos_mao_obra");
      (al || []).filter((a) => ids.includes(a?.jornada_id)).forEach((a) => apont.set(a.id, a));
    } catch { /* sem base local */ }
    if (p.online) {
      try {
        const { data: as } = await createClient()
          .from("apontamentos_mao_obra")
          .select("id, jornada_id, hora_inicio, hora_fim")
          .in("jornada_id", ids);
        // Cópia do aparelho ainda pendente de envio vale mais (é a edição mais recente).
        (as || []).forEach((a: any) => { if (!apont.get(a.id)?._isPendingSync) apont.set(a.id, a); });
      } catch { /* fica com o do aparelho */ }
    }

    let melhor: { min: number; ficha: string | null } | null = null;
    let aberto: number | null = null;
    apont.forEach((a) => {
      const fim = fimEmMinutos(a?.hora_inicio, a?.hora_fim);
      if (fim == null) {
        const ini = hhmmParaMin(a?.hora_inicio);
        if (ini != null && (aberto == null || ini > aberto)) aberto = ini;
        return;
      }
      if (!melhor || fim > melhor.min) melhor = { min: fim, ficha: fichas.get(a.jornada_id)?.numero_ficha ?? null };
    });
    const m = melhor as { min: number; ficha: string | null } | null;
    return {
      hora: m ? minParaHhmm(m.min) : null,
      ficha: m ? m.ficha : null,
      emAberto: aberto != null ? minParaHhmm(aberto) : null,
    };
  } catch {
    return SEM;
  }
}
