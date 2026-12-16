// Rascunhos de formulário com proteção de dados — app de campo, site e PWA.
//
// SALVAMENTO LOCAL PRIMEIRO
//   Cada alteração é gravada no IndexedDB (aux_config, id rasc:<usuário>:<tipo>:<chave>) numa
//   transação confirmada (offline-db.gravarAtomico) ANTES de qualquer envio. A tela nunca espera
//   o servidor. Se a gravação falhar, a versão anterior continua intacta.
//
// FOTOS / ANEXOS (content-addressed)
//   Cada foto vira um anexo identificado pelo SHA-256 do conteúdo: conteúdo na store
//   rascunhos_anexos, situação em rascunhos_anexos_meta. O rascunho guarda só a referência
//   "__anexo__:<hash>" — salvar o formulário não regrava as fotos, e a mesma foto nunca é
//   guardada/enviada duas vezes. Envio pro bucket privado rascunhos-anexos (<usuário>/<hash>.jpg),
//   confirmado listando o arquivo e conferindo o tamanho; ao baixar em outro aparelho, o hash
//   é conferido. A cópia local só é apagada depois de enviada e sem nenhum rascunho usando.
//
// FILA DE SINCRONIZAÇÃO
//   O próprio registro local é a fila (um por formulário — só a versão mais nova precisa subir):
//   opId (id único da operação), versão local, versão do servidor em que se baseia, status,
//   tentativas, próxima tentativa (intervalo progressivo) e último erro. O envio é idempotente
//   (salvar_rascunho_v2 ignora o mesmo opId) e o registro só vira "sincronizado" com a
//   confirmação do servidor.
//
// CONFLITOS ENTRE APARELHOS
//   Decididos pela versão do SERVIDOR (não pelo relógio dos aparelhos). Se outro aparelho gravou
//   depois da base deste, o servidor recusa e devolve a versão dele; aqui é feita a mesclagem em
//   3 vias campo a campo: o que mudou só de um lado entra sozinho; o que mudou dos dois lados vira
//   conflito e o usuário escolhe numa tela de comparação. As duas versões ficam preservadas.
//
// HISTÓRICO / LIXEIRA
//   Últimas versões no aparelho (registro.historico) e no servidor (rascunhos_historico).
//   Descartar move pra lixeira (aparelho 15 dias, servidor 30 dias) — dá pra recuperar.

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { localDb } from "./offline-db";
import { createClient } from "@/utils/supabase/client";
import {
  FOTO_LOCAL, ehFoto, ehRefAnexo, hashDaRef, refAnexo, mapearStrings, coletarStrings, hashesReferenciados,
  sha256, dataUrlParaBytes, validarAnexo, extensaoDe, mesclar3, atrasoTentativa,
} from "./rascunhos-nucleo";

export { mesclar3, rotuloCampo, resumoValor, lerCampo } from "./rascunhos-nucleo";

export type StatusSync = "local" | "pendente" | "sincronizando" | "sincronizado" | "erro" | "conflito";

export type Conflito = {
  versaoServidor: number;
  /** versão do servidor (formato nuvem: fotos como referência) */
  dados: any;
  dispositivo: string | null;
  atualizadoEm: number | null;
  campos: string[];
  doServidor: string[];
  detectadoEm: number;
};

export type VersaoLocal = { versao: number; em: number; dados: any; origem: string };

export type Rascunho<T = any> = {
  userId: string;
  tipo: string;
  chave: string;
  versao: number;
  /** ms do aparelho — só pra exibir/ordenar; conflito é decidido pela versão do servidor. */
  atualizadoEm: number;
  dados: T;
  registroId?: string | null;
  dispositivo: string;
  statusSync: StatusSync;
  /** true quando veio do Supabase. */
  daNuvem?: boolean;
  // ── fila / versão ──
  opId?: string;
  versaoServidor?: number | null;
  dadosBase?: any;
  tentativas?: number;
  proximaTentativa?: number;
  ultimoErro?: string | null;
  sincronizadoEm?: number | null;
  conflito?: Conflito | null;
  historico?: VersaoLocal[];
  acaoPendente?: { acao: string; detalhes?: any } | null;
};

export type EstadoSalvamento =
  | "ocioso" | "salvando" | "salvo_local" | "aguardando_sync" | "sincronizando" | "sincronizado" | "erro" | "conflito";

export type StatusAnexo = "aguardando" | "enviando" | "sincronizado" | "falha";
type MetaAnexo = {
  id: string; // <usuário>:<hash>
  hash: string;
  userId: string;
  mime: string;
  tamanho: number;
  status: StatusAnexo;
  /** arquivo inválido (formato/tamanho/corrompido): não adianta tentar de novo */
  invalido?: boolean;
  erro?: string | null;
  tentativas: number;
  proximaTentativa?: number;
  criadoEm: number;
  enviadoEm?: number | null;
};

const BUCKET = "rascunhos-anexos";
const MAX_HISTORICO_LOCAL = 10;
const LIXEIRA_DIAS = 15;
/** Rascunho sem nenhuma alteração há mais que isto vai sozinho pra lixeira (recuperável). */
const EXPIRA_RASCUNHO_MS = 24 * 3600_000;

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

const novoId = () => {
  try { const u = (crypto as any).randomUUID?.(); if (u) return u as string; } catch {}
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
};

const idLocal = (userId: string, tipo: string, chave: string) => `rasc:${userId}:${tipo}:${chave}`;
const msgErro = (e: unknown) => {
  const m = e instanceof Error ? e.message : typeof e === "string" ? e : (e as any)?.message || "erro desconhecido";
  return /failed to fetch|networkerror|network request failed|load failed|fetch/i.test(m) ? "sem conexão com o servidor no momento" : m;
};

// ── Compatibilidade (fotos fora da nuvem) ───────────────────────────────────

/** Troca fotos (data:...) por um marcador. */
export function semFotos<T>(v: T): T {
  return mapearStrings(v, (s) => (s.startsWith("data:") ? FOTO_LOCAL : s));
}

/** Ao restaurar: fotos que não puderam ser recuperadas (marcadores) viram vazio. */
export function limparMarcadoresFoto<T>(v: T): T {
  const limpar = (x: any): any => {
    if (x === FOTO_LOCAL || ehRefAnexo(x)) return "";
    if (Array.isArray(x)) return x.filter((y) => y !== FOTO_LOCAL && !ehRefAnexo(y)).map(limpar);
    if (x && typeof x === "object") {
      const o: any = {};
      for (const [k, y] of Object.entries(x)) o[k] = limpar(y);
      return o;
    }
    return x;
  };
  return limpar(v);
}

export function contemFotoDeOutroAparelho(v: unknown): boolean {
  return coletarStrings(v, (s) => s === FOTO_LOCAL || ehRefAnexo(s)).size > 0;
}

// ── Estado em memória + assinaturas (indicadores da tela) ────────────────────

type EstadoChave = {
  userId: string;
  tipo: string;
  chave: string;
  statusSync: StatusSync;
  conflito: Conflito | null;
  hashes: string[];
  tentativas: number;
  proximaTentativa: number;
  ultimoErro: string | null;
  sincronizadoEm: number | null;
  atualizadoEm: number;
};

const estados = new Map<string, EstadoChave>();
let metas: Map<string, MetaAnexo> | null = null;
const sincronizando = new Set<string>();
const enviandoAnexos = new Set<string>();
const formulariosAbertos = new Map<string, number>();
const descartadosAgora = new Map<string, "descartado" | "concluido">();
const ouvintes = new Set<() => void>();
let versaoEstado = 0;
let agendadoEmitir = false;

function emitir() {
  versaoEstado++;
  if (agendadoEmitir) return;
  agendadoEmitir = true;
  Promise.resolve().then(() => {
    agendadoEmitir = false;
    ouvintes.forEach((f) => { try { f(); } catch {} });
  });
}
const assinar = (f: () => void) => { ouvintes.add(f); return () => { ouvintes.delete(f); }; };
const lerVersaoEstado = () => versaoEstado;

function atualizarEstado(r: Rascunho) {
  estados.set(idLocal(r.userId, r.tipo, r.chave), {
    userId: r.userId, tipo: r.tipo, chave: r.chave,
    statusSync: r.statusSync, conflito: r.conflito ?? null,
    hashes: Array.from(hashesReferenciados(r.dados)),
    tentativas: r.tentativas || 0, proximaTentativa: r.proximaTentativa || 0,
    ultimoErro: r.ultimoErro ?? null, sincronizadoEm: r.sincronizadoEm ?? null, atualizadoEm: r.atualizadoEm,
  });
  emitir();
}

async function carregarMetas(): Promise<Map<string, MetaAnexo>> {
  if (metas) return metas;
  const m = new Map<string, MetaAnexo>();
  try { (await localDb.getAll<MetaAnexo>("rascunhos_anexos_meta")).forEach((x) => m.set(x.id, x)); } catch {}
  metas = metas || m;
  return metas;
}

async function gravarMeta(meta: MetaAnexo) {
  (await carregarMetas()).set(meta.id, meta);
  try { await localDb.gravarAtomico([{ store: "rascunhos_anexos_meta", valor: meta }]); } catch (e) { console.warn("[rascunhos] meta:", e); }
  emitir();
}

// Trava por rascunho: leitura-modificação-gravação nunca se intercalam (salvar x sincronizar).
const travas = new Map<string, Promise<unknown>>();
function comTrava<T>(id: string, fn: () => Promise<T>): Promise<T> {
  const antes = travas.get(id) || Promise.resolve();
  const p = antes.catch(() => {}).then(fn);
  travas.set(id, p);
  p.finally(() => { if (travas.get(id) === p) travas.delete(id); }).catch(() => {});
  return p;
}

// ── Aparelho ────────────────────────────────────────────────────────────────

type RegLocal = { id: string; draftData: Rascunho; formato?: number; lixo?: { em: number; motivo: string } };

async function lerReg(id: string): Promise<RegLocal | null> {
  try { return await localDb.get<RegLocal>("aux_config", id); } catch { return null; }
}

async function gravarReg(r: Rascunho, extras: { store: string; valor?: any; apagar?: IDBValidKey }[] = []) {
  await localDb.gravarAtomico([...extras, { store: "aux_config", valor: { id: idLocal(r.userId, r.tipo, r.chave), draftData: r, formato: 2 } }]);
  atualizarEstado(r);
}

async function regsDoUsuario(userId: string, prefixo = "rasc:"): Promise<RegLocal[]> {
  try {
    const todos = await localDb.getAll<RegLocal>("aux_config");
    return todos.filter((x) => String(x.id).startsWith(`${prefixo}${userId}:`) && x.draftData?.userId === userId);
  } catch {
    return [];
  }
}

// Hash por foto já calculado (a mesma string não é recalculada a cada salvamento).
const cacheHash = new Map<string, string>();
function lembrarHash(foto: string, hash: string) {
  if (cacheHash.size > 300) cacheHash.delete(cacheHash.keys().next().value as string);
  cacheHash.set(foto, hash);
}

/** Fotos (data:) -> referências; devolve as gravações dos anexos novos pra entrar na MESMA transação. */
async function desidratar(dados: any, userId: string) {
  const fotos = coletarStrings(dados, ehFoto);
  if (!fotos.size) return { dados, ops: [] as { store: string; valor: any }[], novas: [] as MetaAnexo[] };
  const m = await carregarMetas();
  const porFoto = new Map<string, string>();
  const ops: { store: string; valor: any }[] = [];
  const novas: MetaAnexo[] = [];
  for (const f of Array.from(fotos)) {
    let hash = cacheHash.get(f);
    let info: { mime: string; bytes: Uint8Array } | null = null;
    if (!hash) {
      info = dataUrlParaBytes(f);
      hash = await sha256(info.bytes);
      lembrarHash(f, hash);
    }
    porFoto.set(f, hash);
    const idMeta = `${userId}:${hash}`;
    if (!m.has(idMeta) && !novas.some((n) => n.id === idMeta)) {
      info = info || dataUrlParaBytes(f);
      const erro = validarAnexo(info.mime, info.bytes.length);
      const meta: MetaAnexo = {
        id: idMeta, hash, userId, mime: info.mime, tamanho: info.bytes.length,
        status: erro ? "falha" : "aguardando", invalido: !!erro, erro, tentativas: 0, criadoEm: Date.now(),
      };
      novas.push(meta);
      ops.push({ store: "rascunhos_anexos", valor: { id: hash, dataUrl: f } }, { store: "rascunhos_anexos_meta", valor: meta });
    }
  }
  return { dados: mapearStrings(dados, (s) => (porFoto.has(s) ? refAnexo(porFoto.get(s)!) : s)), ops, novas };
}

/** Referências -> fotos (do aparelho). As que faltam ficam como referência. */
async function hidratarLocal<T>(dados: T): Promise<T> {
  const hashes = hashesReferenciados(dados);
  if (!hashes.size) return dados;
  const conteudo = new Map<string, string>();
  for (const h of Array.from(hashes)) {
    try {
      const c = await localDb.get<{ id: string; dataUrl: string }>("rascunhos_anexos", h);
      if (c?.dataUrl) { conteudo.set(h, c.dataUrl); lembrarHash(c.dataUrl, h); }
    } catch {}
  }
  return mapearStrings(dados, (s) => (ehRefAnexo(s) && conteudo.has(hashDaRef(s)) ? conteudo.get(hashDaRef(s)) : s));
}

function blobParaDataUrl(b: Blob): Promise<string> {
  return new Promise((res, rej) => {
    const fr = new FileReader();
    fr.onload = () => res(String(fr.result));
    fr.onerror = () => rej(fr.error);
    fr.readAsDataURL(b);
  });
}

/** Baixa um anexo da nuvem, confere o hash e guarda no aparelho. */
async function baixarAnexo(userId: string, hash: string): Promise<string | null> {
  const sb = createClient().storage.from(BUCKET);
  const { data: lista, error } = await sb.list(userId, { search: hash, limit: 5 });
  if (error) throw new Error(error.message);
  const item = (lista || []).find((x: any) => String(x.name).startsWith(hash + "."));
  if (!item) return null;
  const { data: blob, error: e2 } = await sb.download(`${userId}/${item.name}`);
  if (e2 || !blob) throw new Error(e2?.message || "download falhou");
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if ((await sha256(bytes)) !== hash) throw new Error("foto recebida não confere (hash diferente)");
  const ext = String(item.name).split(".").pop();
  const mime = ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : "image/jpeg";
  const dataUrl = await blobParaDataUrl(new Blob([bytes as BlobPart], { type: mime }));
  const meta: MetaAnexo = { id: `${userId}:${hash}`, hash, userId, mime, tamanho: bytes.length, status: "sincronizado", tentativas: 0, criadoEm: Date.now(), enviadoEm: Date.now() };
  await localDb.gravarAtomico([{ store: "rascunhos_anexos", valor: { id: hash, dataUrl } }, { store: "rascunhos_anexos_meta", valor: meta }]);
  (await carregarMetas()).set(meta.id, meta);
  lembrarHash(dataUrl, hash);
  return dataUrl;
}

/** Hidrata com o aparelho e, se faltar foto e houver internet, baixa da nuvem. */
async function hidratarCompleto<T>(dados: T, userId: string, online: boolean): Promise<T> {
  let d = await hidratarLocal(dados);
  const faltando = Array.from(hashesReferenciados(d));
  if (!faltando.length || !online) return d;
  const baixadas = new Map<string, string>();
  await Promise.all(
    faltando.map(async (h) => {
      try { const u = await baixarAnexo(userId, h); if (u) baixadas.set(h, u); } catch (e) { console.warn("[rascunhos] foto da nuvem:", e); }
    })
  );
  d = mapearStrings(d, (s) => (ehRefAnexo(s) && baixadas.has(hashDaRef(s)) ? baixadas.get(hashDaRef(s)) : s));
  return d;
}

const hidratarRascunho = async <T,>(r: Rascunho<T>): Promise<Rascunho<T>> => ({ ...r, dados: await hidratarLocal(r.dados) });

export async function lerRascunhoLocal<T>(userId: string, tipo: string, chave: string): Promise<Rascunho<T> | null> {
  const r = (await lerReg(idLocal(userId, tipo, chave)))?.draftData;
  return r && r.userId === userId ? ((await hidratarRascunho(r)) as Rascunho<T>) : null;
}

export async function listarRascunhosLocais<T>(userId: string, tipo: string): Promise<Rascunho<T>[]> {
  const regs = (await regsDoUsuario(userId)).filter((x) => x.draftData.tipo === tipo);
  const out: Rascunho<T>[] = [];
  for (const x of regs) out.push((await hidratarRascunho(x.draftData)) as Rascunho<T>);
  return out.sort((a, b) => b.atualizadoEm - a.atualizadoEm);
}

// ── Nuvem ───────────────────────────────────────────────────────────────────

function deLinhaNuvem(d: any): Rascunho {
  return {
    userId: d.user_id, tipo: d.tipo, chave: d.chave, versao: d.versao,
    atualizadoEm: Number(d.atualizado_em_cliente), dados: d.dados, registroId: d.registro_id,
    dispositivo: d.dispositivo, statusSync: "sincronizado", daNuvem: true, versaoServidor: Number(d.versao_servidor) || 1,
  };
}

const COLUNAS_NUVEM = "user_id, tipo, chave, versao, versao_servidor, atualizado_em_cliente, dados, registro_id, dispositivo";

export async function lerRascunhosNuvem<T>(tipo: string): Promise<Rascunho<T>[]> {
  const { data, error } = await createClient()
    .from("rascunhos_formularios")
    .select(COLUNAS_NUVEM)
    .eq("tipo", tipo)
    .order("atualizado_em_cliente", { ascending: false });
  if (error) throw new Error(error.message);
  const out: Rascunho<T>[] = [];
  for (const row of data || []) {
    const r = deLinhaNuvem(row);
    out.push({ ...r, dados: await hidratarCompleto(r.dados, r.userId, true) } as Rascunho<T>);
  }
  return out;
}

async function lerUmNuvem(tipo: string, chave: string): Promise<Rascunho | null> {
  const { data, error } = await createClient().from("rascunhos_formularios").select(COLUNAS_NUVEM).eq("tipo", tipo).eq("chave", chave).maybeSingle();
  if (error) throw new Error(error.message);
  return data ? deLinhaNuvem(data) : null;
}

// ── Salvar ──────────────────────────────────────────────────────────────────

function comVersaoNoHistorico(r: Rascunho | null | undefined, origem: string, forcar = false): VersaoLocal[] {
  const h = [...(r?.historico || [])];
  if (!r) return h;
  const ult = h[h.length - 1];
  if (forcar || !ult || r.atualizadoEm - ult.em >= 60_000) {
    if (!ult || JSON.stringify(ult.dados) !== JSON.stringify(r.dados)) h.push({ versao: r.versao, em: r.atualizadoEm, dados: r.dados, origem });
  }
  return h.slice(-MAX_HISTORICO_LOCAL);
}

/**
 * Grava no aparelho (transação confirmada) e põe na fila de sincronização. Não espera o
 * servidor. Retorna o estado e o rascunho (com as fotos como vieram).
 */
export async function salvarRascunho<T>(
  userId: string,
  tipo: string,
  chave: string,
  dados: T,
  opts: { registroId?: string | null; online: boolean; acao?: string; detalhes?: any }
): Promise<{ estado: EstadoSalvamento; rascunho: Rascunho<T> }> {
  const id = idLocal(userId, tipo, chave);
  const { dados: semFoto, ops, novas } = await desidratar(dados, userId);
  const r = await comTrava(id, async () => {
    const anterior = (await lerReg(id))?.draftData;
    const novo: Rascunho = {
      ...(anterior || {}),
      userId, tipo, chave,
      dados: semFoto,
      versao: (anterior?.versao || 0) + 1,
      atualizadoEm: Math.max(Date.now(), (anterior?.atualizadoEm || 0) + 1),
      registroId: opts.registroId ?? null,
      dispositivo: idDispositivo(),
      statusSync: anterior?.statusSync === "conflito" ? "conflito" : "pendente",
      opId: novoId(),
      tentativas: 0,
      proximaTentativa: 0,
      ultimoErro: null,
      historico: comVersaoNoHistorico(anterior, "auto"),
      acaoPendente: opts.acao ? { acao: opts.acao, detalhes: opts.detalhes } : anterior?.statusSync === "sincronizado" ? null : anterior?.acaoPendente ?? null,
    };
    await gravarReg(novo, ops);
    return novo;
  });
  const m = await carregarMetas();
  novas.forEach((n) => m.set(n.id, n));
  if (opts.online) agendar(150);
  return { estado: r.statusSync === "conflito" ? "conflito" : "aguardando_sync", rascunho: { ...r, dados } as Rascunho<T> };
}

// ── Motor de sincronização ──────────────────────────────────────────────────

const motor = {
  userId: null as string | null,
  online: true,
  timer: null as ReturnType<typeof setTimeout> | null,
  rodando: false,
  deNovo: false,
  ultimaSync: null as number | null,
  ultimoErro: null as string | null,
  ouvintesInstalados: false,
};

function agendar(ms: number) {
  if (typeof window === "undefined") return;
  if (motor.timer) clearTimeout(motor.timer);
  motor.timer = setTimeout(() => { motor.timer = null; void ciclo(); }, ms);
}

async function carregarEstados(userId: string) {
  await carregarMetas();
  for (const x of await regsDoUsuario(userId)) atualizarEstado(x.draftData);
  emitir();
}

/** Liga a sincronização em segundo plano pro usuário logado (chamado pelos hooks). */
export function iniciarSincronizacaoRascunhos(userId: string | null | undefined, online: boolean) {
  if (!userId || typeof window === "undefined") return;
  const trocouUsuario = motor.userId !== userId;
  const voltouInternet = online && !motor.online;
  motor.userId = userId;
  motor.online = online;
  if (!motor.ouvintesInstalados) {
    motor.ouvintesInstalados = true;
    // Espera a rede assentar (logo após religar o Wi-Fi o primeiro envio costuma falhar).
    window.addEventListener("online", () => { motor.online = true; agendar(3000); });
    window.addEventListener("offline", () => { motor.online = false; emitir(); });
  }
  if (trocouUsuario) { estados.clear(); void carregarEstados(userId); }
  if (online && (trocouUsuario || voltouInternet)) agendar(trocouUsuario ? 1500 : 300);
  emitir();
}

async function ciclo() {
  const userId = motor.userId;
  if (!userId) return;
  if (!motor.online || (typeof navigator !== "undefined" && navigator.onLine === false)) { emitir(); return; }
  if (motor.rodando) { motor.deNovo = true; return; }
  motor.rodando = true;
  emitir();
  let ok = true;
  const executar = async () => {
    await processarExclusoesPendentes();
    for (const reg of await regsDoUsuario(userId)) {
      const r = reg.draftData;
      if (r.statusSync === "sincronizado" || r.statusSync === "conflito") continue;
      if ((r.proximaTentativa || 0) > Date.now()) continue;
      if (!(await sincronizarRegistro(r))) ok = false;
    }
    // Fotos que ficaram pra trás (texto já sincronizado, envio da foto falhou antes).
    for (const reg of await regsDoUsuario(userId)) {
      for (const h of Array.from(hashesReferenciados(reg.draftData.dados))) {
        if (!(await enviarAnexo(userId, h))) ok = false;
      }
    }
    await coletarLixo(userId);
    await expirarRascunhosParados(userId);
  };
  try {
    const locks = (navigator as any)?.locks;
    if (locks?.request) {
      await locks.request("eunaman-rascunhos-sync", { ifAvailable: true }, async (lock: unknown) => {
        if (lock) await executar();
        else motor.deNovo = true; // outra aba está sincronizando
      });
    } else await executar();
    if (ok) { motor.ultimaSync = Date.now(); motor.ultimoErro = null; }
  } catch (e) {
    motor.ultimoErro = msgErro(e);
    console.warn("[rascunhos] ciclo de sincronização:", e);
  } finally {
    motor.rodando = false;
    if (motor.deNovo) { motor.deNovo = false; agendar(800); }
    else {
      const prox = proximaTentativaGeral(userId);
      if (prox) agendar(Math.max(1000, prox - Date.now()));
    }
    emitir();
  }
}

function proximaTentativaGeral(userId: string): number | null {
  let min: number | null = null;
  estados.forEach((e) => {
    if (e.userId !== userId) return;
    if ((e.statusSync === "pendente" || e.statusSync === "erro") && e.proximaTentativa) min = min == null ? e.proximaTentativa : Math.min(min, e.proximaTentativa);
  });
  metas?.forEach((m) => {
    if (m.userId === userId && m.status === "falha" && !m.invalido && m.proximaTentativa) min = min == null ? m.proximaTentativa : Math.min(min, m.proximaTentativa);
  });
  return min;
}

/** Envia uma foto (idempotente: mesmo hash = mesmo arquivo) e confirma que chegou. */
async function enviarAnexo(userId: string, hash: string): Promise<boolean> {
  const m = await carregarMetas();
  const meta = m.get(`${userId}:${hash}`);
  if (!meta) return true; // foto antiga já fora do aparelho (veio da nuvem)
  if (meta.status === "sincronizado") return true;
  if (meta.invalido) return false;
  if ((meta.proximaTentativa || 0) > Date.now()) return false;
  if (enviandoAnexos.has(meta.id)) return false;
  enviandoAnexos.add(meta.id);
  m.set(meta.id, { ...meta, status: "enviando" });
  emitir();
  try {
    const c = await localDb.get<{ id: string; dataUrl: string }>("rascunhos_anexos", hash);
    if (!c?.dataUrl) {
      await gravarMeta({ ...meta, status: "falha", invalido: true, erro: "Foto não encontrada neste aparelho." });
      return false;
    }
    const { mime, bytes } = dataUrlParaBytes(c.dataUrl);
    if ((await sha256(bytes)) !== hash) {
      await gravarMeta({ ...meta, status: "falha", invalido: true, erro: "Foto corrompida no aparelho." });
      return false;
    }
    const nome = `${hash}.${extensaoDe(mime)}`;
    const sb = createClient().storage.from(BUCKET);
    const { error } = await sb.upload(`${userId}/${nome}`, new Blob([bytes as BlobPart], { type: mime }), { upsert: false, contentType: mime, cacheControl: "31536000" });
    if (error && !/exist|duplicate/i.test(String(error.message))) throw new Error(error.message);
    // Confirma que o arquivo está lá, com o tamanho certo.
    const { data: lista, error: e2 } = await sb.list(userId, { search: hash, limit: 5 });
    if (e2) throw new Error(e2.message);
    const item = (lista || []).find((x: any) => x.name === nome);
    const tam = Number(item?.metadata?.size ?? item?.metadata?.contentLength ?? NaN);
    if (!item || (!Number.isNaN(tam) && tam !== bytes.length)) throw new Error("O servidor não confirmou o recebimento da foto.");
    await gravarMeta({ ...meta, status: "sincronizado", erro: null, tentativas: 0, proximaTentativa: 0, enviadoEm: Date.now() });
    return true;
  } catch (e) {
    const t = (meta.tentativas || 0) + 1;
    await gravarMeta({ ...meta, status: "falha", erro: msgErro(e), tentativas: t, proximaTentativa: Date.now() + atrasoTentativa(t) });
    return false;
  } finally {
    enviandoAnexos.delete(meta.id);
    emitir();
  }
}

/** Sobe um rascunho: fotos primeiro, depois o texto com controle de versão. */
async function sincronizarRegistro(r0: Rascunho): Promise<boolean> {
  const id = idLocal(r0.userId, r0.tipo, r0.chave);
  sincronizando.add(id);
  emitir();
  let r = r0;
  try {
    // Registro antigo (fotos dentro do rascunho): converte pra referências primeiro.
    if (coletarStrings(r.dados, ehFoto).size || coletarStrings(r.dadosBase, ehFoto).size) {
      const a = await desidratar(r.dados, r.userId);
      const b = await desidratar(r.dadosBase ?? null, r.userId);
      r = await comTrava(id, async () => {
        const cur = (await lerReg(id))?.draftData || r;
        const novo = { ...cur, dados: cur.opId === r.opId ? a.dados : (await desidratar(cur.dados, r.userId)).dados, dadosBase: b.dados };
        await gravarReg(novo, [...a.ops, ...b.ops]);
        return novo;
      });
      const m = await carregarMetas();
      [...a.novas, ...b.novas].forEach((n) => m.set(n.id, n));
    }

    for (const h of Array.from(hashesReferenciados(r.dados))) await enviarAnexo(r.userId, h);

    const opId = r.opId || novoId();
    if (!r.opId) {
      r = await comTrava(id, async () => {
        const cur = (await lerReg(id))?.draftData || r;
        const novo = { ...cur, opId: cur.opId || opId };
        await gravarReg(novo);
        return novo;
      });
    }
    const enviado = r;
    const { data, error } = await createClient().rpc("salvar_rascunho_v2", {
      p_tipo: enviado.tipo,
      p_chave: enviado.chave,
      p_base_versao: enviado.versaoServidor ?? null,
      p_op_id: enviado.opId,
      p_dados: enviado.dados,
      p_atualizado_em: enviado.atualizadoEm,
      p_registro_id: enviado.registroId ?? null,
      p_dispositivo: enviado.dispositivo,
      p_acao: enviado.acaoPendente?.acao || "salvo",
      p_detalhes: enviado.acaoPendente?.detalhes ?? null,
    });
    if (error) throw new Error(error.message);
    const res = (data || {}) as any;

    await comTrava(id, async () => {
      const cur = (await lerReg(id))?.draftData;
      if (!cur) {
        // Descartado/concluído enquanto enviava: apaga de novo na nuvem.
        const motivo = descartadosAgora.get(id) || "descartado";
        await apagarNaNuvemOuAnotar(enviado.userId, enviado.tipo, enviado.chave, motivo);
        return;
      }
      if (res.status === "ok" || res.status === "duplicado") {
        const mesmo = cur.opId === enviado.opId;
        const novo: Rascunho = {
          ...cur,
          versaoServidor: Number(res.versao_servidor),
          dadosBase: enviado.dados,
          tentativas: 0, proximaTentativa: 0, ultimoErro: null,
          statusSync: mesmo ? "sincronizado" : cur.statusSync,
          sincronizadoEm: mesmo ? Date.now() : cur.sincronizadoEm ?? null,
          acaoPendente: mesmo || (cur.acaoPendente?.acao === enviado.acaoPendente?.acao) ? null : cur.acaoPendente,
        };
        await gravarReg(novo);
        if (!mesmo) motor.deNovo = true;
      } else if (res.status === "conflito") {
        const remoto = res.dados;
        const m = mesclar3(cur.dadosBase ?? null, cur.dados, remoto);
        const conflito: Conflito = {
          versaoServidor: Number(res.versao_servidor), dados: remoto, dispositivo: res.dispositivo ?? null,
          atualizadoEm: Number(res.atualizado_em) || null, campos: m.conflitos, doServidor: m.doServidor, detectadoEm: Date.now(),
        };
        if (!m.conflitos.length && !formulariosAbertos.get(id)) {
          // Nada conflitante e o formulário está fechado: combina sozinho e reenvia.
          await gravarReg({
            ...cur,
            dados: m.resultado, versaoServidor: conflito.versaoServidor, dadosBase: remoto, conflito: null,
            statusSync: "pendente", opId: novoId(), tentativas: 0, proximaTentativa: 0, ultimoErro: null,
            historico: comVersaoNoHistorico(cur, "antes de combinar com outro aparelho", true),
            acaoPendente: { acao: "conflito_resolvido", detalhes: { automatico: true, campos: m.doServidor, dispositivo_remoto: conflito.dispositivo } },
          });
          motor.deNovo = true;
        } else {
          // Formulário aberto: o hook dele combina com o que está na tela (ou pede a decisão).
          await gravarReg({ ...cur, statusSync: "conflito", conflito, tentativas: 0, proximaTentativa: 0, ultimoErro: null });
        }
      } else throw new Error("resposta inesperada do servidor");
    });
    return true;
  } catch (e) {
    await comTrava(id, async () => {
      const cur = (await lerReg(id))?.draftData;
      if (!cur) return;
      const t = (cur.tentativas || 0) + 1;
      await gravarReg({
        ...cur,
        statusSync: cur.statusSync === "conflito" ? "conflito" : "erro",
        tentativas: t, proximaTentativa: Date.now() + atrasoTentativa(t), ultimoErro: msgErro(e),
      });
    });
    return false;
  } finally {
    sincronizando.delete(id);
    emitir();
  }
}

/** Sobe o que estiver pendente agora (ao reconectar). Retorna quantos estavam na fila. */
export async function sincronizarRascunhosPendentes(userId: string): Promise<number> {
  iniciarSincronizacaoRascunhos(userId, true);
  const n = (await regsDoUsuario(userId)).filter((x) => x.draftData.statusSync !== "sincronizado" && x.draftData.statusSync !== "conflito").length;
  await ciclo();
  return n;
}

// ── Descartar / concluir / lixeira ──────────────────────────────────────────

const CHAVE_EXCLUSOES = "eunaman_rascunhos_apagar";
type ExclusaoPendente = { tipo: string; chave: string; motivo?: string; userId?: string };

async function apagarNaNuvemOuAnotar(userId: string, tipo: string, chave: string, motivo: string, online = true) {
  if (online) try {
    const { error } = await createClient().rpc("descartar_rascunho_v2", { p_tipo: tipo, p_chave: chave, p_motivo: motivo });
    if (error) throw error;
    return;
  } catch {}
  try {
    const pend: ExclusaoPendente[] = JSON.parse(localStorage.getItem(CHAVE_EXCLUSOES) || "[]");
    if (!pend.some((p) => p.tipo === tipo && p.chave === chave)) pend.push({ tipo, chave, motivo, userId });
    localStorage.setItem(CHAVE_EXCLUSOES, JSON.stringify(pend));
  } catch {}
}

/**
 * Tira o rascunho da lista. motivo "descartado" vai pra lixeira (recuperável); "concluido"
 * (registro salvo de verdade) apaga.
 */
export async function descartarRascunho(userId: string, tipo: string, chave: string, online: boolean, motivo: "descartado" | "concluido" = "descartado") {
  const id = idLocal(userId, tipo, chave);
  descartadosAgora.set(id, motivo);
  let hashes: string[] = [];
  try {
    await comTrava(id, async () => {
      const reg = await lerReg(id);
      const ops: { store: string; valor?: any; apagar?: IDBValidKey }[] = [{ store: "aux_config", apagar: id }];
      if (reg?.draftData) {
        hashes = Array.from(hashesReferenciados(reg.draftData.dados));
        const temConteudo = JSON.stringify(reg.draftData.dados || {}).length > 20;
        if (motivo === "descartado" && temConteudo) {
          ops.push({ store: "aux_config", valor: { id: `lixo:${userId}:${tipo}:${chave}:${Date.now()}`, draftData: reg.draftData, formato: 2, lixo: { em: Date.now(), motivo } } });
        }
      }
      await localDb.gravarAtomico(ops);
    });
  } catch (e) {
    console.warn("[rascunhos] descartar no aparelho:", e);
  }
  estados.delete(id);
  emitir();
  await apagarNaNuvemOuAnotar(userId, tipo, chave, motivo, online);
  if (motivo === "concluido" && online && hashes.length) void apagarAnexosSemUso(userId, hashes);
}

/** Registro salvo de verdade: o rascunho não é mais necessário. */
export const concluirRascunho = (userId: string, tipo: string, chave: string, online: boolean) => descartarRascunho(userId, tipo, chave, online, "concluido");

export async function processarExclusoesPendentes() {
  try {
    const pend: ExclusaoPendente[] = JSON.parse(localStorage.getItem(CHAVE_EXCLUSOES) || "[]");
    if (!pend.length) return;
    const resta: ExclusaoPendente[] = [];
    for (const p of pend) {
      if (p.userId && motor.userId && p.userId !== motor.userId) { resta.push(p); continue; }
      const { error } = await createClient().rpc("descartar_rascunho_v2", { p_tipo: p.tipo, p_chave: p.chave, p_motivo: p.motivo || "descartado" });
      if (error) resta.push(p);
    }
    localStorage.setItem(CHAVE_EXCLUSOES, JSON.stringify(resta));
  } catch {}
}

export type ItemLixeira = { origem: "aparelho" | "nuvem"; id: string; tipo: string; chave: string; em: number; rotulo: string; dispositivo?: string | null };

const rotuloDe = (d: any) => d?.rotulo || d?.placa || d?.form?.placa || "";

export async function listarLixeira(userId: string, online: boolean): Promise<ItemLixeira[]> {
  const itens: ItemLixeira[] = (await regsDoUsuario(userId, "lixo:")).map((x) => ({
    origem: "aparelho", id: x.id, tipo: x.draftData.tipo, chave: x.draftData.chave, em: x.lixo?.em || x.draftData.atualizadoEm, rotulo: rotuloDe(x.draftData.dados),
  }));
  if (online) {
    try {
      const { data } = await createClient().rpc("listar_rascunhos_descartados");
      for (const d of (data || []) as any[]) {
        if (itens.some((i) => i.tipo === d.tipo && i.chave === d.chave)) continue;
        itens.push({ origem: "nuvem", id: d.id, tipo: d.tipo, chave: d.chave, em: new Date(d.created_at).getTime(), rotulo: rotuloDe(d.dados), dispositivo: d.dispositivo });
      }
    } catch {}
  }
  return itens.sort((a, b) => b.em - a.em);
}

/** Devolve um rascunho da lixeira pra "Em preenchimento". Retorna a chave dele. */
export async function recuperarDaLixeira(userId: string, item: ItemLixeira, online: boolean): Promise<string | null> {
  if (item.origem === "nuvem") {
    const { data, error } = await createClient().rpc("recuperar_rascunho_descartado", { p_id: item.id });
    if (error) throw new Error(error.message);
    return (data as any)?.chave ?? null;
  }
  const reg = await lerReg(item.id);
  if (!reg?.draftData) return null;
  let chave = reg.draftData.chave;
  if (await lerReg(idLocal(userId, reg.draftData.tipo, chave))) chave = `nova:rec-${Date.now()}`;
  const r: Rascunho = {
    ...reg.draftData, chave, versaoServidor: null, dadosBase: null, conflito: null, statusSync: "pendente",
    opId: novoId(), tentativas: 0, proximaTentativa: 0, atualizadoEm: Date.now(), dispositivo: idDispositivo(),
    acaoPendente: { acao: "recuperado", detalhes: { de: item.id } },
  };
  await gravarReg(r, [{ store: "aux_config", apagar: item.id }]);
  if (online) agendar(200);
  return chave;
}

async function apagarAnexosSemUso(userId: string, hashes: string[]) {
  try {
    const emUso = new Set<string>();
    for (const x of [...(await regsDoUsuario(userId)), ...(await regsDoUsuario(userId, "lixo:"))]) referenciasDoReg(x.draftData).forEach((h) => emUso.add(h));
    const m = await carregarMetas();
    const apagar = hashes.filter((h) => !emUso.has(h));
    const caminhos = apagar.map((h) => `${userId}/${h}.${extensaoDe(m.get(`${userId}:${h}`)?.mime || "image/jpeg")}`);
    if (caminhos.length) await createClient().storage.from(BUCKET).remove(caminhos);
  } catch {}
}

function referenciasDoReg(r: Rascunho): Set<string> {
  const s = new Set<string>();
  const add = (v: any) => hashesReferenciados(v).forEach((h) => s.add(h));
  add(r.dados); add(r.dadosBase); add(r.conflito?.dados);
  (r.historico || []).forEach((h) => add(h.dados));
  return s;
}

/**
 * Limpeza (no máx. a cada 6 h): lixeira do aparelho com mais de 15 dias e fotos que nenhum
 * rascunho/versão/lixeira usa mais — só se já enviadas ou com mais de 7 dias. Rascunho com
 * alteração não sincronizada nunca é apagado aqui.
 */
async function coletarLixo(userId: string) {
  try {
    const chaveMarca = `eunaman_rasc_limpeza_${userId}`;
    if (Date.now() - Number(localStorage.getItem(chaveMarca) || 0) < 6 * 3600_000) return;
    localStorage.setItem(chaveMarca, String(Date.now()));
    const todos = await localDb.getAll<RegLocal>("aux_config");
    const regs = todos.filter((x) => x?.draftData && (String(x.id).startsWith("rasc:") || String(x.id).startsWith("lixo:")));
    const ops: { store: string; apagar: IDBValidKey }[] = [];
    const vivos: RegLocal[] = [];
    for (const x of regs) {
      if (String(x.id).startsWith("lixo:") && Date.now() - (x.lixo?.em || 0) > LIXEIRA_DIAS * 86400_000) ops.push({ store: "aux_config", apagar: x.id });
      else vivos.push(x);
    }
    const emUso = new Set<string>();
    vivos.forEach((x) => referenciasDoReg(x.draftData).forEach((h) => emUso.add(h)));
    const m = await carregarMetas();
    const metasQueFicam = new Set<string>();
    m.forEach((meta) => {
      const podeSair = !emUso.has(meta.hash) && (meta.status === "sincronizado" || meta.invalido || Date.now() - meta.criadoEm > 7 * 86400_000);
      if (podeSair) ops.push({ store: "rascunhos_anexos_meta", apagar: meta.id });
      else metasQueFicam.add(meta.hash);
    });
    const hashesApagar = new Set<string>();
    m.forEach((meta) => { if (!metasQueFicam.has(meta.hash) && !emUso.has(meta.hash)) hashesApagar.add(meta.hash); });
    hashesApagar.forEach((h) => ops.push({ store: "rascunhos_anexos", apagar: h }));
    if (ops.length) {
      await localDb.gravarAtomico(ops);
      ops.forEach((o) => { if (o.store === "rascunhos_anexos_meta") m.delete(String(o.apagar)); });
    }
  } catch (e) {
    console.warn("[rascunhos] limpeza:", e);
  }
}

/** Chaves dos formulários abertos agora (ponteiros que reabrem o formulário após recarregar). */
function chavesAbertasAgora(): Set<string> {
  const s = new Set<string>();
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i) || "";
      if (k !== "eunaman_os_rascunho_aberto" && !k.startsWith("eunaman_rasc_aberto_")) continue;
      try {
        const v = JSON.parse(localStorage.getItem(k) || "null");
        if (v?.chave) s.add(String(v.chave));
      } catch {}
    }
  } catch {}
  return s;
}

/**
 * Validade (no máx. a cada 1 h, só online): rascunho sem nenhuma alteração há mais de 1 dia
 * vai pra lixeira — aparelho 15 dias, servidor 30 dias, recuperável na Central de
 * sincronização. NÃO entra: rascunho com alteração ainda não enviada (trabalho offline em
 * trânsito; expira depois de sincronizar), em conflito, ou com o formulário aberto agora.
 */
async function expirarRascunhosParados(userId: string) {
  try {
    const chaveMarca = `eunaman_rasc_validade_${userId}`;
    if (Date.now() - Number(localStorage.getItem(chaveMarca) || 0) < 3600_000) return;
    localStorage.setItem(chaveMarca, String(Date.now()));
    const limite = Date.now() - EXPIRA_RASCUNHO_MS;
    const abertas = chavesAbertasAgora();
    const locais = new Map<string, Rascunho>();
    for (const reg of await regsDoUsuario(userId)) locais.set(`${reg.draftData.tipo}|${reg.draftData.chave}`, reg.draftData);

    // Nuvem: todos os rascunhos deste usuário (de qualquer aparelho ou do site). Sem resposta
    // do servidor não expira nada — a nuvem pode ter versão mais nova de outro aparelho.
    const { data, error } = await createClient()
      .from("rascunhos_formularios")
      .select("tipo, chave, atualizado_em_cliente")
      .eq("user_id", userId);
    if (error) return;
    const nuvem = new Map<string, number>();
    for (const row of (data || []) as any[]) nuvem.set(`${row.tipo}|${row.chave}`, Number(row.atualizado_em_cliente) || 0);

    const expirar = new Map<string, { tipo: string; chave: string }>();
    // Só expira se TODAS as cópias conhecidas (aparelho e nuvem) estiverem paradas.
    locais.forEach((r, k) => {
      if (r.statusSync !== "sincronizado") return;
      if (abertas.has(r.chave) || r.atualizadoEm > limite) return;
      if ((nuvem.get(k) ?? 0) > limite) return;
      expirar.set(k, { tipo: r.tipo, chave: r.chave });
    });
    nuvem.forEach((em, k) => {
      if (locais.has(k) || em > limite) return;
      const i = k.indexOf("|");
      const tipo = k.slice(0, i);
      const chave = k.slice(i + 1);
      if (abertas.has(chave)) return;
      expirar.set(k, { tipo, chave });
    });

    for (const { tipo, chave } of Array.from(expirar.values())) await descartarRascunho(userId, tipo, chave, true, "descartado");
  } catch (e) {
    console.warn("[rascunhos] validade:", e);
  }
}

// ── Escolher o melhor rascunho ao abrir ─────────────────────────────────────

/**
 * O rascunho a abrir pra (tipo, chave). Decide pela VERSÃO DO SERVIDOR: se a nuvem estiver
 * mais adiante e este aparelho não tiver alteração pendente, usa a da nuvem (com as fotos,
 * baixadas se preciso). Com alteração pendente dos dois lados, abre a deste aparelho e a
 * sincronização detecta o conflito.
 */
export async function melhorRascunho<T>(userId: string, tipo: string, chave: string, online: boolean): Promise<Rascunho<T> | null> {
  const id = idLocal(userId, tipo, chave);
  const local = (await lerReg(id))?.draftData || null;
  if (!online) return local ? ((await hidratarRascunho(local)) as Rascunho<T>) : null;
  let nuvem: Rascunho | null = null;
  try { nuvem = await lerUmNuvem(tipo, chave); } catch { /* sem nuvem: fica com o local */ }
  if (nuvem && nuvem.userId !== userId) nuvem = null;

  const adotarNuvem = async () => {
    const n = nuvem!;
    const novo: Rascunho = {
      ...(local || {}), ...n, daNuvem: false, statusSync: "sincronizado", dadosBase: n.dados, opId: undefined,
      historico: comVersaoNoHistorico(local, "antes de receber de outro aparelho"), conflito: null, sincronizadoEm: Date.now(),
    };
    try { await comTrava(id, () => gravarReg(novo)); } catch {}
    return { ...novo, daNuvem: true, dados: await hidratarCompleto(n.dados, userId, true) } as Rascunho<T>;
  };

  if (!nuvem) return local ? ((await hidratarRascunho(local)) as Rascunho<T>) : null;
  if (!local) return adotarNuvem();
  if (local.versaoServidor != null) {
    if ((nuvem.versaoServidor || 0) > local.versaoServidor) {
      if (local.statusSync === "sincronizado") return adotarNuvem();
      agendar(300); // pendente dos dois lados: a sincronização trata (mescla ou conflito)
    }
    return { ...local, dados: await hidratarCompleto(local.dados, userId, true) } as Rascunho<T>;
  }
  // Registro antigo (sem versão do servidor): mais novo vence, como antes.
  if (nuvem.atualizadoEm > local.atualizadoEm) return adotarNuvem();
  return (await hidratarRascunho(local)) as Rascunho<T>;
}

// ── Versões ─────────────────────────────────────────────────────────────────

export type VersaoRascunho = { id: string; fonte: "aparelho" | "servidor"; em: number; rotulo: string; dados: any; dispositivo?: string | null };

const ROTULO_ACAO: Record<string, string> = {
  salvo: "Versão salva", conflito: "Versão guardada no conflito", auto: "Salvamento automático",
};

export async function listarVersoes(userId: string, tipo: string, chave: string, online: boolean): Promise<VersaoRascunho[]> {
  const local = (await lerReg(idLocal(userId, tipo, chave)))?.draftData;
  const out: VersaoRascunho[] = (local?.historico || []).map((h, i) => ({
    id: `l${i}-${h.em}`, fonte: "aparelho", em: h.em, rotulo: ROTULO_ACAO[h.origem] || h.origem.charAt(0).toUpperCase() + h.origem.slice(1), dados: h.dados,
  }));
  if (online) {
    try {
      const { data } = await createClient()
        .from("rascunhos_historico")
        .select("id, acao, versao_servidor, dados, dispositivo, created_at")
        .eq("tipo", tipo).eq("chave", chave).in("acao", ["salvo", "conflito"]).not("dados", "is", null)
        .order("created_at", { ascending: false }).limit(20);
      for (const d of (data || []) as any[]) {
        out.push({
          id: d.id, fonte: "servidor", em: new Date(d.created_at).getTime(),
          rotulo: `${ROTULO_ACAO[d.acao] || d.acao} · v${d.versao_servidor}${d.dispositivo === idDispositivo() ? " · este aparelho" : d.dispositivo ? " · outro aparelho" : ""}`,
          dados: d.dados, dispositivo: d.dispositivo,
        });
      }
    } catch {}
  }
  return out.sort((a, b) => b.em - a.em);
}

/** Restaura uma versão anterior (a atual vai pro histórico antes). Retorna os dados com fotos. */
export async function restaurarVersao<T>(userId: string, tipo: string, chave: string, dados: any, online: boolean): Promise<T> {
  const id = idLocal(userId, tipo, chave);
  await comTrava(id, async () => {
    const cur = (await lerReg(id))?.draftData;
    if (!cur) return;
    await gravarReg({
      ...cur, dados, versao: cur.versao + 1, atualizadoEm: Math.max(Date.now(), cur.atualizadoEm + 1), opId: novoId(),
      statusSync: cur.statusSync === "conflito" ? "conflito" : "pendente", tentativas: 0, proximaTentativa: 0,
      historico: comVersaoNoHistorico(cur, "antes de restaurar versão", true), acaoPendente: { acao: "restaurado" },
    });
  });
  if (online) agendar(150);
  return hidratarCompleto(dados, userId, online);
}

export type ModoResolucao = "este" | "outro" | Record<string, "local" | "remoto">;

/** Resolve o conflito: mantém este aparelho, o outro, ou escolhas campo a campo. */
export async function resolverConflito<T>(userId: string, tipo: string, chave: string, modo: ModoResolucao, online: boolean): Promise<T | null> {
  const id = idLocal(userId, tipo, chave);
  const resultado = await comTrava(id, async () => {
    const cur = (await lerReg(id))?.draftData;
    const c = cur?.conflito;
    if (!cur || !c) return null;
    const dados = modo === "este" ? cur.dados : modo === "outro" ? c.dados : mesclar3(cur.dadosBase ?? null, cur.dados, c.dados, modo).resultado;
    await gravarReg({
      ...cur, dados, versao: cur.versao + 1, atualizadoEm: Math.max(Date.now(), cur.atualizadoEm + 1),
      versaoServidor: c.versaoServidor, dadosBase: c.dados, conflito: null, statusSync: "pendente", opId: novoId(),
      tentativas: 0, proximaTentativa: 0, ultimoErro: null,
      historico: comVersaoNoHistorico(cur, "antes de resolver conflito", true),
      acaoPendente: {
        acao: "conflito_resolvido",
        detalhes: { modo: typeof modo === "string" ? modo : "campo_a_campo", escolhas: typeof modo === "string" ? null : modo, dispositivo_remoto: c.dispositivo, versao_remota: c.versaoServidor },
      },
    });
    return dados;
  });
  if (online) agendar(150);
  return resultado == null ? null : hidratarCompleto(resultado, userId, online);
}

// ── Hooks ───────────────────────────────────────────────────────────────────

export type Protecao = {
  statusSync: StatusSync | null;
  sincronizando: boolean;
  conflito: Conflito | null;
  fotos: { total: number; pendentes: number; enviando: number; falhas: number; erros: string[] };
  tentativas: number;
  proximaTentativa: number;
  ultimoErro: string | null;
  sincronizadoEm: number | null;
  online: boolean;
  /** Avisos curtos (ex.: alterações do outro aparelho combinadas). */
  aviso: string | null;
  dadosAtuais: () => Promise<any>;
  resolver: (modo: ModoResolucao) => Promise<void>;
  versoes: () => Promise<VersaoRascunho[]>;
  restaurar: (v: VersaoRascunho) => Promise<void>;
  tentarAgora: () => void;
};

function resumoFotos(userId: string | null | undefined, hashes: string[]) {
  const f = { total: hashes.length, pendentes: 0, enviando: 0, falhas: 0, erros: [] as string[] };
  if (!userId) return f;
  for (const h of hashes) {
    const m = metas?.get(`${userId}:${h}`);
    if (!m || m.status === "sincronizado") continue;
    if (m.status === "enviando") f.enviando++;
    else if (m.status === "falha") { f.falhas++; if (m.erro && !f.erros.includes(m.erro)) f.erros.push(m.erro); }
    else f.pendentes++;
  }
  return f;
}

/**
 * Situação de sincronização de um rascunho + ações (conflito, versões). `aplicar` recebe os
 * dados (com fotos) quando o conteúdo do formulário precisa mudar (conflito resolvido,
 * versão restaurada, alterações do outro aparelho combinadas).
 */
export function useProtecaoRascunho({
  userId, tipo, chave, aberto, online, aplicar, antesDeCombinar,
}: {
  userId?: string | null;
  tipo: string;
  chave: string;
  aberto: boolean;
  online: boolean;
  aplicar?: (dados: any) => void;
  /** grava o que está na tela antes de combinar (pra não perder o que acabou de ser digitado) */
  antesDeCombinar?: () => Promise<void>;
}): Protecao {
  useSyncExternalStore(assinar, lerVersaoEstado, lerVersaoEstado);
  const id = userId ? idLocal(userId, tipo, chave) : "";
  const [aviso, setAviso] = useState<string | null>(null);
  const aplicarRef = useRef(aplicar);
  aplicarRef.current = aplicar;
  const antesRef = useRef(antesDeCombinar);
  antesRef.current = antesDeCombinar;

  useEffect(() => { iniciarSincronizacaoRascunhos(userId, online); }, [userId, online]);

  // Formulário aberto: o motor não combina sozinho (quem combina é este hook, com a tela).
  useEffect(() => {
    if (!id || !aberto) return;
    formulariosAbertos.set(id, (formulariosAbertos.get(id) || 0) + 1);
    return () => {
      const n = (formulariosAbertos.get(id) || 1) - 1;
      if (n <= 0) formulariosAbertos.delete(id); else formulariosAbertos.set(id, n);
    };
  }, [id, aberto]);

  const e = id ? estados.get(id) : undefined;
  const conflito = e?.conflito ?? null;

  // Conflito sem campo conflitante (outro aparelho mexeu em campos diferentes): combina já.
  const combinandoRef = useRef(false);
  useEffect(() => {
    if (!aberto || !userId || !conflito || conflito.campos.length || combinandoRef.current) return;
    combinandoRef.current = true;
    void (async () => {
      try {
        if (antesRef.current) await antesRef.current();
        const cur = (await lerReg(id))?.draftData;
        const recalculo = cur?.conflito ? mesclar3(cur.dadosBase ?? null, cur.dados, cur.conflito.dados) : null;
        if (recalculo && recalculo.conflitos.length) return; // apareceu conflito real com o que foi digitado
        const d = await resolverConflito(userId, tipo, chave, {}, online);
        if (d && aplicarRef.current) aplicarRef.current(d);
        if (conflito.doServidor.length) setAviso("Alterações feitas em outro aparelho foram incorporadas.");
      } finally {
        combinandoRef.current = false;
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aberto, userId, conflito?.detectadoEm]);

  useEffect(() => {
    if (!aviso) return;
    const t = setTimeout(() => setAviso(null), 6000);
    return () => clearTimeout(t);
  }, [aviso]);

  const hashes = e?.hashes || [];
  return {
    statusSync: e?.statusSync ?? null,
    sincronizando: !!id && sincronizando.has(id),
    conflito,
    fotos: resumoFotos(userId, hashes),
    tentativas: e?.tentativas || 0,
    proximaTentativa: e?.proximaTentativa || 0,
    ultimoErro: e?.ultimoErro ?? null,
    sincronizadoEm: e?.sincronizadoEm ?? null,
    online,
    aviso,
    dadosAtuais: async () => {
      const r = id ? (await lerReg(id))?.draftData : null;
      return r ? hidratarLocal(r.dados) : null;
    },
    resolver: async (modo) => {
      if (!userId) return;
      const d = await resolverConflito(userId, tipo, chave, modo, online);
      if (d && aplicarRef.current) aplicarRef.current(d);
    },
    versoes: () => (userId ? listarVersoes(userId, tipo, chave, online) : Promise.resolve([])),
    restaurar: async (v) => {
      if (!userId) return;
      if (antesRef.current) await antesRef.current();
      const d = await restaurarVersao(userId, tipo, chave, v.dados, online);
      if (d && aplicarRef.current) aplicarRef.current(d);
    },
    tentarAgora: () => {
      if (!userId) return;
      void comTrava(id, async () => {
        const cur = (await lerReg(id))?.draftData;
        if (cur && cur.statusSync === "erro") await gravarReg({ ...cur, proximaTentativa: 0 });
      }).then(() => {
        metas?.forEach((m, k) => { if (m.userId === userId && m.status === "falha" && !m.invalido) metas!.set(k, { ...m, proximaTentativa: 0 }); });
        agendar(0);
      });
    },
  };
}

export type ResumoSincronizacao = {
  rascunhosPendentes: number;
  rascunhosComErro: number;
  conflitos: number;
  fotosPendentes: number;
  fotosComFalha: number;
  sincronizando: boolean;
  ultimaSync: number | null;
  ultimoErro: string | null;
  total: number;
};

/** Resumo global (cards/indicadores de sincronização). */
export function useResumoRascunhos(userId: string | null | undefined, online: boolean): ResumoSincronizacao {
  const v = useSyncExternalStore(assinar, lerVersaoEstado, lerVersaoEstado);
  useEffect(() => { iniciarSincronizacaoRascunhos(userId, online); }, [userId, online]);
  return useMemo(() => {
    const r: ResumoSincronizacao = { rascunhosPendentes: 0, rascunhosComErro: 0, conflitos: 0, fotosPendentes: 0, fotosComFalha: 0, sincronizando: motor.rodando, ultimaSync: motor.ultimaSync, ultimoErro: motor.ultimoErro, total: 0 };
    if (!userId) return r;
    const hashes = new Set<string>();
    estados.forEach((e) => {
      if (e.userId !== userId) return;
      r.total++;
      if (e.statusSync === "pendente" || e.statusSync === "local") r.rascunhosPendentes++;
      else if (e.statusSync === "erro") r.rascunhosComErro++;
      else if (e.statusSync === "conflito") r.conflitos++;
      e.hashes.forEach((h) => hashes.add(h));
    });
    const f = resumoFotos(userId, Array.from(hashes));
    r.fotosPendentes = f.pendentes + f.enviando;
    r.fotosComFalha = f.falhas;
    return r;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [v, userId]);
}

/**
 * Salva `dados` automaticamente enquanto `ativo` (debounce curto) e na hora ao sair da tela
 * (página oculta / fechando). `salvarAgora()` força a gravação imediata (ex.: antes de abrir
 * a câmera, que pode recarregar a página no Android). `protecao` traz a situação da
 * sincronização, conflitos e versões (pra IndicadorRascunho).
 */
export function useAutoSalvar<T>({
  userId, tipo, chave, dados, ativo, online, registroId, debounceMs = 700, aberto, aplicar,
}: {
  userId?: string | null;
  tipo: string;
  chave: string;
  dados: T;
  ativo: boolean;
  online: boolean;
  registroId?: string | null;
  debounceMs?: number;
  /** formulário aberto na tela (padrão: ativo) */
  aberto?: boolean;
  /** aplica no formulário dados vindos de conflito/versão/outro aparelho */
  aplicar?: (dados: T) => void;
}) {
  const [estadoLocal, setEstadoLocal] = useState<"ocioso" | "salvando" | "salvo" | "erro">("ocioso");
  const [ultimoSalvo, setUltimoSalvo] = useState<number | null>(null);
  const atual = useRef({ userId, tipo, chave, dados, ativo, online, registroId });
  atual.current = { userId, tipo, chave, dados, ativo, online, registroId };
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const ultimoJson = useRef<string>("");

  const salvarAgora = useCallback(async () => {
    const a = atual.current;
    if (!a.ativo || !a.userId) return;
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    const json = JSON.stringify(a.dados);
    if (json === ultimoJson.current) return;
    ultimoJson.current = json;
    setEstadoLocal("salvando");
    try {
      const { rascunho } = await salvarRascunho(a.userId!, a.tipo, a.chave, a.dados, { registroId: a.registroId, online: a.online });
      setEstadoLocal("salvo");
      setUltimoSalvo(rascunho.atualizadoEm);
    } catch (err) {
      console.error("[rascunhos] falha ao salvar no aparelho:", err);
      ultimoJson.current = ""; // permite tentar de novo; a versão anterior continua intacta
      setEstadoLocal("erro");
    }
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
    setEstadoLocal("ocioso");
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

  const protecao = useProtecaoRascunho({
    userId, tipo, chave, online, aberto: aberto ?? ativo,
    aplicar: aplicar as ((d: any) => void) | undefined,
    antesDeCombinar: salvarAgora,
  });

  const marcarComoSalvo = useCallback((d: T) => { ultimoJson.current = JSON.stringify(d); }, []);

  const estado: EstadoSalvamento =
    estadoLocal === "salvando" ? "salvando"
    : estadoLocal === "erro" ? "erro"
    : estadoLocal === "ocioso" ? "ocioso"
    : estadoDaSync(protecao);

  return { estado, ultimoSalvo, salvarAgora, marcarComoSalvo, protecao };
}

export function estadoDaSync(p: Protecao): EstadoSalvamento {
  if (p.statusSync === "conflito") return "conflito";
  if (p.sincronizando) return "sincronizando";
  if (p.statusSync === "sincronizado") return "sincronizado";
  if (p.statusSync == null) return "salvo_local";
  return "aguardando_sync";
}

export type ItemRascunhoSync = {
  tipo: string;
  chave: string;
  rotulo: string;
  statusSync: StatusSync;
  atualizadoEm: number;
  sincronizadoEm: number | null;
  ultimoErro: string | null;
  proximaTentativa: number;
  fotos: ReturnType<typeof resumoFotos>;
  sincronizando: boolean;
};

/** Lista leve (sem carregar fotos) dos rascunhos do aparelho — central de sincronização. */
export function useListaRascunhosSync(userId: string | null | undefined, online: boolean): ItemRascunhoSync[] {
  const v = useSyncExternalStore(assinar, lerVersaoEstado, lerVersaoEstado);
  const [rotulos, setRotulos] = useState<Record<string, string>>({});
  useEffect(() => { iniciarSincronizacaoRascunhos(userId, online); }, [userId, online]);
  useEffect(() => {
    if (!userId) return;
    let ativo = true;
    regsDoUsuario(userId).then((regs) => {
      if (!ativo) return;
      const m: Record<string, string> = {};
      regs.forEach((x) => { m[x.id] = rotuloDe(x.draftData.dados); });
      setRotulos(m);
    });
    return () => { ativo = false; };
  }, [userId, v]);
  return useMemo(() => {
    const out: ItemRascunhoSync[] = [];
    if (!userId) return out;
    estados.forEach((e, id) => {
      if (e.userId !== userId) return;
      out.push({
        tipo: e.tipo, chave: e.chave, rotulo: rotulos[id] || "", statusSync: e.statusSync, atualizadoEm: e.atualizadoEm,
        sincronizadoEm: e.sincronizadoEm, ultimoErro: e.ultimoErro, proximaTentativa: e.proximaTentativa,
        fotos: resumoFotos(userId, e.hashes), sincronizando: sincronizando.has(id),
      });
    });
    return out.sort((a, b) => b.atualizadoEm - a.atualizadoEm);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [v, userId, rotulos]);
}

/** Força uma rodada de envio agora (zera a espera das tentativas). */
export function sincronizarRascunhosAgora(userId: string | null | undefined) {
  if (!userId) return;
  metas?.forEach((m, k) => { if (m.userId === userId && m.status === "falha" && !m.invalido) metas!.set(k, { ...m, proximaTentativa: 0 }); });
  void (async () => {
    for (const x of await regsDoUsuario(userId)) {
      if (x.draftData.statusSync === "erro") {
        const id = x.id;
        await comTrava(id, async () => {
          const cur = (await lerReg(id))?.draftData;
          if (cur) await gravarReg({ ...cur, proximaTentativa: 0 });
        });
      }
    }
    agendar(0);
  })();
}
