// Rascunhos de formulário com salvamento automático — usado pelo app de campo e pelo site.
//
// Duas camadas, de propósito (nenhuma sozinha basta):
//  1. Aparelho (IndexedDB, store aux_config): cópia COMPLETA, com fotos. Funciona offline e
//     sobrevive a fechar o app/navegador, recarregar a página ou o Android matar o processo.
//  2. Supabase (tabela rascunhos_formularios): cópia SEM fotos, vinculada ao usuário (RLS),
//     pra continuar de outro aparelho. Só grava se for mais nova (função salvar_rascunho).
//
// Um rascunho por (usuário, tipo, chave): reabrir/atualizar nunca duplica.

import { useCallback, useEffect, useRef, useState } from "react";
import { localDb } from "./offline-db";
import { createClient } from "@/utils/supabase/client";

export type StatusSync = "local" | "pendente" | "sincronizado" | "erro";

export type Rascunho<T = any> = {
  userId: string;
  tipo: string;
  chave: string;
  versao: number;
  /** ms — base da regra "o mais novo vence". */
  atualizadoEm: number;
  dados: T;
  registroId?: string | null;
  dispositivo: string;
  statusSync: StatusSync;
  /** true quando veio do Supabase (sem fotos). */
  daNuvem?: boolean;
};

export type EstadoSalvamento = "ocioso" | "salvando" | "salvo_local" | "aguardando_sync" | "sincronizado" | "erro";

const FOTO_LOCAL = "__foto_no_aparelho__";

export function idDispositivo(): string {
  try {
    let id = localStorage.getItem("eunaman_dispositivo_id");
    if (!id) {
      id = (crypto as any).randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      localStorage.setItem("eunaman_dispositivo_id", id!);
    }
    return id!;
  } catch {
    return "desconhecido";
  }
}

const idLocal = (userId: string, tipo: string, chave: string) => `rasc:${userId}:${tipo}:${chave}`;

/** Troca fotos (data:...) por um marcador — a nuvem guarda só texto/campos. */
export function semFotos<T>(v: T): T {
  if (typeof v === "string") return (v.startsWith("data:") ? FOTO_LOCAL : v) as any;
  if (Array.isArray(v)) return v.map(semFotos) as any;
  if (v && typeof v === "object") {
    const o: any = {};
    for (const [k, x] of Object.entries(v)) o[k] = semFotos(x);
    return o;
  }
  return v;
}

/** Ao restaurar da nuvem: marcadores de foto viram vazio (a foto ficou no outro aparelho). */
export function limparMarcadoresFoto<T>(v: T): T {
  if (v === FOTO_LOCAL) return "" as any;
  if (Array.isArray(v)) return v.filter((x) => x !== FOTO_LOCAL).map(limparMarcadoresFoto) as any;
  if (v && typeof v === "object") {
    const o: any = {};
    for (const [k, x] of Object.entries(v)) o[k] = limparMarcadoresFoto(x);
    return o;
  }
  return v;
}

export function contemFotoDeOutroAparelho(v: unknown): boolean {
  if (v === FOTO_LOCAL) return true;
  if (Array.isArray(v)) return v.some(contemFotoDeOutroAparelho);
  if (v && typeof v === "object") return Object.values(v).some(contemFotoDeOutroAparelho);
  return false;
}

// ── Aparelho ────────────────────────────────────────────────────────────────
// Guardado em aux_config com `draftData` (lib/offline-sync.ts preserva registros com draftData
// ao sincronizar essa tabela — sem isso o rascunho seria apagado no próximo sync).

export async function lerRascunhoLocal<T>(userId: string, tipo: string, chave: string): Promise<Rascunho<T> | null> {
  try {
    const r = await localDb.get<{ id: string; draftData: Rascunho<T> }>("aux_config", idLocal(userId, tipo, chave));
    return r?.draftData && r.draftData.userId === userId ? r.draftData : null;
  } catch {
    return null;
  }
}

async function gravarLocal<T>(r: Rascunho<T>) {
  await localDb.put("aux_config", { id: idLocal(r.userId, r.tipo, r.chave), draftData: r });
}

export async function listarRascunhosLocais<T>(userId: string, tipo: string): Promise<Rascunho<T>[]> {
  try {
    const todos = await localDb.getAll<any>("aux_config");
    const prefixo = `rasc:${userId}:${tipo}:`;
    return todos
      .filter((x) => String(x.id).startsWith(prefixo) && x.draftData?.userId === userId)
      .map((x) => x.draftData as Rascunho<T>)
      .sort((a, b) => b.atualizadoEm - a.atualizadoEm);
  } catch {
    return [];
  }
}

// ── Nuvem ───────────────────────────────────────────────────────────────────

async function enviarNuvem<T>(r: Rascunho<T>): Promise<boolean> {
  const { data, error } = await createClient().rpc("salvar_rascunho", {
    p_tipo: r.tipo,
    p_chave: r.chave,
    p_versao: r.versao,
    p_atualizado_em: r.atualizadoEm,
    p_dados: semFotos(r.dados),
    p_registro_id: r.registroId ?? null,
    p_dispositivo: r.dispositivo,
  });
  if (error) throw new Error(error.message);
  // gravado=false: a nuvem já tem uma versão MAIS NOVA (de outro aparelho) — não sobrescreve.
  return !!(data as any)?.gravado || Number((data as any)?.atualizado_em) === r.atualizadoEm;
}

export async function lerRascunhosNuvem<T>(tipo: string): Promise<Rascunho<T>[]> {
  const { data, error } = await createClient()
    .from("rascunhos_formularios")
    .select("user_id, tipo, chave, versao, atualizado_em_cliente, dados, registro_id, dispositivo")
    .eq("tipo", tipo)
    .order("atualizado_em_cliente", { ascending: false });
  if (error) throw new Error(error.message);
  return (data || []).map((d: any) => ({
    userId: d.user_id,
    tipo: d.tipo,
    chave: d.chave,
    versao: d.versao,
    atualizadoEm: Number(d.atualizado_em_cliente),
    dados: d.dados,
    registroId: d.registro_id,
    dispositivo: d.dispositivo,
    statusSync: "sincronizado" as const,
    daNuvem: true,
  }));
}

// ── Operações ───────────────────────────────────────────────────────────────

/** Salva no aparelho (sempre) e tenta a nuvem (se online). Retorna o estado final. */
export async function salvarRascunho<T>(
  userId: string,
  tipo: string,
  chave: string,
  dados: T,
  opts: { registroId?: string | null; online: boolean }
): Promise<{ estado: EstadoSalvamento; rascunho: Rascunho<T> }> {
  const anterior = await lerRascunhoLocal<T>(userId, tipo, chave);
  const r: Rascunho<T> = {
    userId, tipo, chave, dados,
    versao: (anterior?.versao || 0) + 1,
    atualizadoEm: Math.max(Date.now(), (anterior?.atualizadoEm || 0) + 1),
    registroId: opts.registroId ?? null,
    dispositivo: idDispositivo(),
    statusSync: "pendente",
  };
  await gravarLocal(r);
  if (!opts.online) return { estado: "aguardando_sync", rascunho: r };
  try {
    await enviarNuvem(r);
    r.statusSync = "sincronizado";
    await gravarLocal(r);
    return { estado: "sincronizado", rascunho: r };
  } catch (err) {
    console.warn("[rascunhos] nuvem indisponível, fica pendente:", err);
    return { estado: "aguardando_sync", rascunho: r };
  }
}

/** Envia pra nuvem os rascunhos locais pendentes (chamar ao reconectar). */
export async function sincronizarRascunhosPendentes(userId: string): Promise<number> {
  let enviados = 0;
  try {
    const todos = await localDb.getAll<any>("aux_config");
    for (const x of todos) {
      const r: Rascunho | undefined = x?.draftData;
      if (!String(x.id).startsWith(`rasc:${userId}:`) || !r || r.statusSync === "sincronizado") continue;
      try {
        await enviarNuvem(r);
        await gravarLocal({ ...r, statusSync: "sincronizado" });
        enviados++;
      } catch {
        /* tenta de novo na próxima reconexão */
      }
    }
  } catch {}
  return enviados;
}

/** Apaga o rascunho (concluído ou descartado de propósito) — aparelho e nuvem. */
export async function descartarRascunho(userId: string, tipo: string, chave: string, online: boolean) {
  try {
    await localDb.delete("aux_config", idLocal(userId, tipo, chave));
  } catch {}
  const apagarNuvem = async () => {
    const { error } = await createClient().from("rascunhos_formularios").delete().eq("tipo", tipo).eq("chave", chave);
    if (error) throw error;
  };
  if (online) {
    try {
      await apagarNuvem();
      return;
    } catch {}
  }
  // Offline: anota pra apagar na nuvem depois (senão o rascunho "voltaria" de lá).
  try {
    const pend = JSON.parse(localStorage.getItem("eunaman_rascunhos_apagar") || "[]");
    pend.push({ tipo, chave });
    localStorage.setItem("eunaman_rascunhos_apagar", JSON.stringify(pend));
  } catch {}
}

export async function processarExclusoesPendentes() {
  try {
    const pend: { tipo: string; chave: string }[] = JSON.parse(localStorage.getItem("eunaman_rascunhos_apagar") || "[]");
    if (!pend.length) return;
    const resta: typeof pend = [];
    for (const p of pend) {
      const { error } = await createClient().from("rascunhos_formularios").delete().eq("tipo", p.tipo).eq("chave", p.chave);
      if (error) resta.push(p);
    }
    localStorage.setItem("eunaman_rascunhos_apagar", JSON.stringify(resta));
  } catch {}
}

/**
 * O rascunho mais recente disponível pra (tipo, chave): local (com fotos) ou nuvem (outro
 * aparelho, sem fotos). Se a nuvem for mais nova, mescla as fotos locais quando existirem.
 */
export async function melhorRascunho<T>(userId: string, tipo: string, chave: string, online: boolean): Promise<Rascunho<T> | null> {
  const local = await lerRascunhoLocal<T>(userId, tipo, chave);
  if (!online) return local;
  let nuvem: Rascunho<T> | undefined;
  try {
    nuvem = (await lerRascunhosNuvem<T>(tipo)).find((r) => r.chave === chave && r.userId === userId);
  } catch {
    return local;
  }
  if (!nuvem) return local;
  if (!local || nuvem.atualizadoEm > local.atualizadoEm) return { ...nuvem, dados: limparMarcadoresFoto(nuvem.dados) };
  return local;
}

// ── Hook de salvamento automático ───────────────────────────────────────────

/**
 * Salva `dados` automaticamente enquanto `ativo` (debounce curto) e na hora ao sair da tela
 * (página oculta / fechando). `salvarAgora()` força a gravação imediata (ex.: antes de abrir
 * a câmera, que pode recarregar a página no Android).
 */
export function useAutoSalvar<T>({
  userId, tipo, chave, dados, ativo, online, registroId, debounceMs = 700,
}: {
  userId?: string | null;
  tipo: string;
  chave: string;
  dados: T;
  ativo: boolean;
  online: boolean;
  registroId?: string | null;
  debounceMs?: number;
}) {
  const [estado, setEstado] = useState<EstadoSalvamento>("ocioso");
  const [ultimoSalvo, setUltimoSalvo] = useState<number | null>(null);
  const atual = useRef({ userId, tipo, chave, dados, ativo, online, registroId });
  atual.current = { userId, tipo, chave, dados, ativo, online, registroId };
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const emAndamento = useRef<Promise<void> | null>(null);
  const ultimoJson = useRef<string>("");

  const salvarAgora = useCallback(async () => {
    const a = atual.current;
    if (!a.ativo || !a.userId) return;
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    const json = JSON.stringify(a.dados);
    if (json === ultimoJson.current) return;
    ultimoJson.current = json;
    setEstado("salvando");
    const exec = (async () => {
      try {
        const { estado: final, rascunho } = await salvarRascunho(a.userId!, a.tipo, a.chave, a.dados, { registroId: a.registroId, online: a.online });
        setEstado(final);
        setUltimoSalvo(rascunho.atualizadoEm);
      } catch (err) {
        console.error("[rascunhos] falha ao salvar:", err);
        ultimoJson.current = ""; // permite tentar de novo
        setEstado("erro");
      }
    })();
    emAndamento.current = exec;
    await exec;
  }, []);

  // Debounce a cada alteração.
  useEffect(() => {
    if (!ativo || !userId) return;
    if (JSON.stringify(dados) === ultimoJson.current) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => { void salvarAgora(); }, debounceMs);
    return () => { if (timer.current) clearTimeout(timer.current); };
  }, [dados, ativo, userId, chave, debounceMs, salvarAgora]);

  // Troca de formulário (outra chave): começa a comparação do zero.
  useEffect(() => {
    ultimoJson.current = "";
    setEstado("ocioso");
  }, [chave]);

  // Gravação imediata ao sair/ocultar (app em segundo plano, aba fechando, câmera).
  useEffect(() => {
    const imediato = () => { if (atual.current.ativo) void salvarAgora(); };
    const vis = () => { if (document.visibilityState === "hidden") imediato(); };
    document.addEventListener("visibilitychange", vis);
    window.addEventListener("pagehide", imediato);
    return () => {
      document.removeEventListener("visibilitychange", vis);
      window.removeEventListener("pagehide", imediato);
    };
  }, [salvarAgora]);

  // Voltou a internet: sobe o que ficou pendente.
  useEffect(() => {
    if (!online || !userId) return;
    void (async () => {
      await processarExclusoesPendentes();
      const n = await sincronizarRascunhosPendentes(userId);
      if (n > 0 && atual.current.ativo) setEstado("sincronizado");
    })();
  }, [online, userId]);

  const marcarComoSalvo = useCallback((d: T) => { ultimoJson.current = JSON.stringify(d); }, []);

  return { estado, ultimoSalvo, salvarAgora, marcarComoSalvo };
}
