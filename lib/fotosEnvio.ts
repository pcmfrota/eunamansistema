// Fila de envio das fotos dos registros de campo (começando pela OS).
//
// COMO FUNCIONA
//   1. Ao SALVAR o registro, cada foto (data:image/...) vira um arquivo identificado pelo SHA-256
//      do conteúdo: o conteúdo vai pra store fotos_envio e a situação pra fotos_envio_meta, numa
//      transação confirmada do IndexedDB. Só depois disso a foto é trocada pelo endereço final
//      dela no Storage (bucket público fotos-campo, <módulo>/<hash>.<ext>) — o endereço já é
//      conhecido antes do envio, então o registro salva na hora, com ou sem internet.
//   2. Um motor em segundo plano envia as fotos pendentes (2 por vez), confere que o arquivo
//      chegou com o tamanho certo e só então marca "enviada". Falhou: nova tentativa automática
//      com intervalo progressivo. Fechou o app no meio: retoma ao abrir.
//   3. Sem duplicar: o nome do arquivo é o hash do conteúdo — a mesma foto é sempre o mesmo
//      arquivo, e reenviar algo que já chegou só confirma.
//   4. A cópia local fica alguns dias depois de enviada (ficha/PDF offline) e só então é apagada.
//      Foto que ainda não foi enviada NUNCA é apagada.
//   Fotos antigas em base64 continuam funcionando: tudo que lê foto aceita os dois formatos.

import { useEffect, useState, useSyncExternalStore } from "react";
import { localDb } from "./offline-db";
import { createClient } from "@/utils/supabase/client";
import { sha256, dataUrlParaBytes, validarAnexo, extensaoDe, atrasoTentativa } from "./rascunhos-nucleo";

export const BUCKET_FOTOS_CAMPO = "fotos-campo";
const STORE_CONTEUDO = "fotos_envio";
const STORE_META = "fotos_envio_meta";
const MARCA_URL = `/storage/v1/object/public/${BUCKET_FOTOS_CAMPO}/`;
const CONCORRENCIA = 2;
const MANTER_LOCAL_DIAS = 7;
const MANTER_META_DIAS = 30;
const DIA = 86_400_000;

export type StatusFotoEnvio = "aguardando" | "enviando" | "enviada" | "falha";

export type ContextoFoto = {
  modulo: string;
  /** número/id do registro (ex.: número da OS) — só pra mostrar na central */
  registro?: string | null;
  placa?: string | null;
  /** qual foto do registro (horímetro, km, evidência 2, atividade 1...) */
  campo?: string | null;
  usuarioId?: string | null;
};

export type MetaFotoEnvio = {
  /** caminho no bucket: <módulo>/<hash>.<ext> */
  id: string;
  hash: string;
  url: string;
  mime: string;
  tamanho: number;
  status: StatusFotoEnvio;
  /** arquivo inválido (formato/corrompido): não adianta tentar de novo */
  invalido?: boolean;
  erro?: string | null;
  tentativas: number;
  proximaTentativa?: number;
  criadoEm: number;
  enviadoEm?: number | null;
  /** cópia local já apagada (enviada há mais de MANTER_LOCAL_DIAS) */
  semCopiaLocal?: boolean;
  contexto: ContextoFoto;
};

const msgErro = (e: unknown) => {
  const m = e instanceof Error ? e.message : String(e ?? "");
  if (/failed to fetch|network|load failed|timeout/i.test(m)) return "Sem conexão com o servidor.";
  if (/jwt|token|401|403|unauthori|row-level/i.test(m)) return "Sessão expirada — entre de novo no app.";
  return m || "Erro desconhecido";
};

// ── Endereços ──────────────────────────────────────────────────────────────

export const ehFotoBase64 = (v: unknown): v is string => typeof v === "string" && v.startsWith("data:image");

/** true quando é o endereço de uma foto deste bucket. */
export const ehUrlFotoCampo = (v: unknown): v is string => typeof v === "string" && v.includes(MARCA_URL);

/** Caminho no bucket a partir do endereço (sem query string). */
export function caminhoDaUrl(url: string): string | null {
  const i = url.indexOf(MARCA_URL);
  if (i < 0) return null;
  return decodeURIComponent(url.slice(i + MARCA_URL.length).split(/[?#]/)[0]);
}

function urlPublica(caminho: string): string {
  return createClient().storage.from(BUCKET_FOTOS_CAMPO).getPublicUrl(caminho).data.publicUrl;
}

// ── Estado em memória + avisos pra tela ──────────────────────────────────────

let metas: Map<string, MetaFotoEnvio> | null = null;
let carregando: Promise<Map<string, MetaFotoEnvio>> | null = null;
const enviandoAgora = new Set<string>();
const ouvintes = new Set<() => void>();
let versao = 0;

function emitir() {
  versao++;
  ouvintes.forEach((f) => { try { f(); } catch {} });
}
const assinar = (f: () => void) => { ouvintes.add(f); return () => { ouvintes.delete(f); }; };
const lerVersao = () => versao;

async function carregarMetas(): Promise<Map<string, MetaFotoEnvio>> {
  if (metas) return metas;
  if (!carregando) {
    carregando = (async () => {
      const m = new Map<string, MetaFotoEnvio>();
      try { (await localDb.getAll<MetaFotoEnvio>(STORE_META)).forEach((x) => m.set(x.id, x)); } catch (e) { console.warn("[fotosEnvio] carregar:", e); }
      metas = m;
      emitir();
      return m;
    })();
  }
  return carregando;
}

async function gravarMeta(meta: MetaFotoEnvio) {
  (await carregarMetas()).set(meta.id, meta);
  try { await localDb.put(STORE_META, meta); } catch (e) { console.warn("[fotosEnvio] meta:", e); }
  emitir();
}

// ── Guardar no aparelho e trocar pelo endereço ───────────────────────────────

const cacheHash = new Map<string, string>();

/**
 * Guarda a foto no aparelho (transação confirmada) e devolve o endereço final dela no Storage.
 * Qualquer coisa que não seja foto em base64 volta igual (endereço já salvo, vazio...). Se a
 * foto não puder entrar na fila (formato não aceito, falha do IndexedDB), volta em base64 —
 * o registro salva como antes e nada se perde.
 */
export async function guardarFotoParaEnvio(foto: string, contexto: ContextoFoto): Promise<string> {
  if (!ehFotoBase64(foto)) return foto;
  try {
    const { mime, bytes } = dataUrlParaBytes(foto);
    if (validarAnexo(mime, bytes.length)) return foto;
    let hash = cacheHash.get(foto);
    if (!hash) {
      hash = await sha256(bytes);
      if (cacheHash.size > 200) cacheHash.delete(cacheHash.keys().next().value as string);
      cacheHash.set(foto, hash);
    }
    const caminho = `${contexto.modulo}/${hash}.${extensaoDe(mime)}`;
    const url = urlPublica(caminho);
    const m = await carregarMetas();
    const existente = m.get(caminho);
    if (existente && !existente.semCopiaLocal) return url;
    if (existente?.status === "enviada") {
      // Já está no servidor; só guarda de novo a cópia local pra exibir offline.
      await localDb.put(STORE_CONTEUDO, { id: caminho, dataUrl: foto });
      await gravarMeta({ ...existente, semCopiaLocal: false });
      return url;
    }
    const meta: MetaFotoEnvio = {
      id: caminho, hash, url, mime, tamanho: bytes.length, status: "aguardando",
      tentativas: 0, criadoEm: Date.now(), contexto,
    };
    await localDb.gravarAtomico([
      { store: STORE_CONTEUDO, valor: { id: caminho, dataUrl: foto } },
      { store: STORE_META, valor: meta },
    ]);
    m.set(caminho, meta);
    emitir();
    agendar(300);
    return url;
  } catch (e) {
    console.warn("[fotosEnvio] não entrou na fila, segue em base64:", e);
    return foto;
  }
}

// ── Motor de envio ──────────────────────────────────────────────────────────

const motor = {
  online: true,
  rodando: false,
  deNovo: false,
  timer: null as ReturnType<typeof setTimeout> | null,
  instalado: false,
  ultimoErro: null as string | null,
};

function agendar(ms: number) {
  if (typeof window === "undefined") return;
  if (motor.timer) clearTimeout(motor.timer);
  motor.timer = setTimeout(() => { motor.timer = null; void ciclo(); }, ms);
}

/** Liga o envio em segundo plano (chamar na raiz do app; pode chamar várias vezes). */
export function iniciarEnvioFotos(online: boolean) {
  if (typeof window === "undefined") return;
  const voltou = online && !motor.online;
  motor.online = online;
  if (!motor.instalado) {
    motor.instalado = true;
    window.addEventListener("online", () => { motor.online = true; emitir(); agendar(3000); });
    window.addEventListener("offline", () => { motor.online = false; emitir(); });
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && motor.online) agendar(1500); });
    void carregarMetas().then(() => agendar(1500));
  }
  if (voltou) agendar(1500);
  emitir();
}

const podeTentar = (m: MetaFotoEnvio, agora: number) =>
  m.status !== "enviada" && !m.invalido && !enviandoAgora.has(m.id) && (m.proximaTentativa || 0) <= agora;

async function ciclo() {
  if (!motor.online || (typeof navigator !== "undefined" && navigator.onLine === false)) { emitir(); return; }
  if (motor.rodando) { motor.deNovo = true; return; }
  motor.rodando = true;
  try {
    const m = await carregarMetas();
    const agora = Date.now();
    // Mais antigas primeiro.
    const fila = Array.from(m.values()).filter((x) => podeTentar(x, agora)).sort((a, b) => a.criadoEm - b.criadoEm);
    let i = 0;
    const trabalhador = async () => {
      while (i < fila.length && motor.online) {
        const meta = fila[i++];
        await enviarFoto(meta.id);
      }
    };
    await Promise.all(Array.from({ length: Math.min(CONCORRENCIA, fila.length) }, trabalhador));
    await limparEnviadas();
  } catch (e) {
    motor.ultimoErro = msgErro(e);
    console.warn("[fotosEnvio] ciclo:", e);
  } finally {
    motor.rodando = false;
    if (motor.deNovo) { motor.deNovo = false; agendar(800); }
    else {
      const prox = proximaTentativa();
      if (prox) agendar(Math.max(1000, prox - Date.now()));
    }
    emitir();
  }
}

function proximaTentativa(): number | null {
  let min: number | null = null;
  metas?.forEach((m) => {
    if (m.status === "falha" && !m.invalido && m.proximaTentativa) min = min == null ? m.proximaTentativa : Math.min(min, m.proximaTentativa);
  });
  return min;
}

/** Envia uma foto e confirma que chegou. Idempotente (mesmo conteúdo = mesmo arquivo). */
async function enviarFoto(id: string): Promise<boolean> {
  const m = await carregarMetas();
  const meta = m.get(id);
  if (!meta || meta.status === "enviada") return true;
  if (enviandoAgora.has(id)) return false;
  enviandoAgora.add(id);
  m.set(id, { ...meta, status: "enviando" });
  emitir();
  try {
    const c = await localDb.get<{ id: string; dataUrl: string }>(STORE_CONTEUDO, id);
    if (!c?.dataUrl) {
      await gravarMeta({ ...meta, status: "falha", invalido: true, erro: "Foto não encontrada neste aparelho." });
      return false;
    }
    const { mime, bytes } = dataUrlParaBytes(c.dataUrl);
    if ((await sha256(bytes)) !== meta.hash) {
      await gravarMeta({ ...meta, status: "falha", invalido: true, erro: "Foto corrompida no aparelho." });
      return false;
    }
    const sb = createClient().storage.from(BUCKET_FOTOS_CAMPO);
    const { error } = await sb.upload(id, new Blob([bytes as BlobPart], { type: mime }), {
      upsert: false, contentType: mime, cacheControl: "31536000",
    });
    if (error && !/exist|duplicate/i.test(String(error.message))) throw new Error(error.message);
    // Confirma no servidor: o arquivo está lá e com o tamanho certo.
    const pasta = id.slice(0, id.lastIndexOf("/"));
    const nome = id.slice(id.lastIndexOf("/") + 1);
    const { data: lista, error: e2 } = await sb.list(pasta, { search: meta.hash, limit: 5 });
    if (e2) throw new Error(e2.message);
    const item = (lista || []).find((x: any) => x.name === nome);
    const tam = Number(item?.metadata?.size ?? item?.metadata?.contentLength ?? NaN);
    if (!item || (!Number.isNaN(tam) && tam !== bytes.length)) throw new Error("O servidor não confirmou o recebimento da foto.");
    await gravarMeta({ ...meta, status: "enviada", erro: null, tentativas: 0, proximaTentativa: 0, enviadoEm: Date.now() });
    return true;
  } catch (e) {
    const t = (meta.tentativas || 0) + 1;
    await gravarMeta({ ...meta, status: "falha", erro: msgErro(e), tentativas: t, proximaTentativa: Date.now() + atrasoTentativa(t) });
    return false;
  } finally {
    enviandoAgora.delete(id);
    emitir();
  }
}

/** Apaga a cópia local das fotos enviadas há dias (as não enviadas nunca são apagadas). */
async function limparEnviadas() {
  const m = await carregarMetas();
  const agora = Date.now();
  const ops: { store: string; valor?: any; apagar?: IDBValidKey }[] = [];
  const mudou: MetaFotoEnvio[] = [];
  const sair: string[] = [];
  m.forEach((meta) => {
    if (meta.status !== "enviada" || !meta.enviadoEm) return;
    if (agora - meta.enviadoEm > MANTER_META_DIAS * DIA) {
      ops.push({ store: STORE_CONTEUDO, apagar: meta.id }, { store: STORE_META, apagar: meta.id });
      sair.push(meta.id);
    } else if (!meta.semCopiaLocal && agora - meta.enviadoEm > MANTER_LOCAL_DIAS * DIA) {
      const nova = { ...meta, semCopiaLocal: true };
      ops.push({ store: STORE_CONTEUDO, apagar: meta.id }, { store: STORE_META, valor: nova });
      mudou.push(nova);
    }
  });
  if (!ops.length) return;
  try {
    await localDb.gravarAtomico(ops);
    sair.forEach((id) => m.delete(id));
    mudou.forEach((x) => m.set(x.id, x));
    sair.concat(mudou.map((x) => x.id)).forEach((id) => conteudoMemoria.delete(id));
  } catch (e) { console.warn("[fotosEnvio] limpeza:", e); }
}

/** Botão "Tentar de novo": libera já as fotos com falha (menos as inválidas). */
export function tentarEnviarFotosAgora() {
  metas?.forEach((m, id) => {
    if (m.status === "falha" && !m.invalido) metas!.set(id, { ...m, proximaTentativa: 0 });
  });
  emitir();
  agendar(100);
}

// ── Leitura (tela, ficha, PDF) ───────────────────────────────────────────────

const conteudoMemoria = new Map<string, string>();

async function conteudoLocal(caminho: string): Promise<string | null> {
  const mem = conteudoMemoria.get(caminho);
  if (mem) return mem;
  try {
    const c = await localDb.get<{ id: string; dataUrl: string }>(STORE_CONTEUDO, caminho);
    if (c?.dataUrl) {
      if (conteudoMemoria.size > 40) conteudoMemoria.delete(conteudoMemoria.keys().next().value as string);
      conteudoMemoria.set(caminho, c.dataUrl);
      return c.dataUrl;
    }
  } catch {}
  return null;
}

function blobParaDataUrl(b: Blob): Promise<string> {
  return new Promise((res, rej) => {
    const fr = new FileReader();
    fr.onload = () => res(String(fr.result));
    fr.onerror = () => rej(fr.error);
    fr.readAsDataURL(b);
  });
}

/**
 * Foto pronta pra ficha/PDF (sempre que possível em base64, sem depender de CORS):
 * base64 volta igual; endereço deste bucket usa a cópia do aparelho; senão baixa (se houver
 * internet). Se nada der certo, devolve o próprio endereço.
 */
export async function resolverFotoParaFicha(src: string | null | undefined): Promise<string | null | undefined> {
  if (!src || ehFotoBase64(src) || !/^https?:/i.test(src)) return src;
  const caminho = caminhoDaUrl(src);
  if (caminho) {
    const local = await conteudoLocal(caminho);
    if (local) return local;
  }
  if (typeof navigator !== "undefined" && navigator.onLine === false) return src;
  try {
    const r = await fetch(src, { cache: "force-cache" });
    if (!r.ok) return src;
    return await blobParaDataUrl(await r.blob());
  } catch {
    return src;
  }
}

export type SituacaoFoto = {
  /** o que pôr no <img src> */
  exibir: string | undefined;
  /** "local" = ainda só no formulário (não salvo); null = foto sem acompanhamento (já estava na nuvem) */
  status: "local" | StatusFotoEnvio | null;
  erro?: string | null;
  invalido?: boolean;
};

/** Situação de uma foto pra tela: o que exibir (cópia do aparelho se houver) e o status do envio. */
export function useSituacaoFoto(src: string | undefined | null): SituacaoFoto {
  useSyncExternalStore(assinar, lerVersao, lerVersao);
  const caminho = src && ehUrlFotoCampo(src) ? caminhoDaUrl(src) : null;
  const [local, setLocal] = useState<string | null>(() => (caminho ? conteudoMemoria.get(caminho) || null : null));
  useEffect(() => {
    if (!caminho) { setLocal(null); return; }
    let ativo = true;
    void carregarMetas();
    conteudoLocal(caminho).then((d) => { if (ativo) setLocal(d); });
    return () => { ativo = false; };
  }, [caminho]);
  if (!src) return { exibir: undefined, status: null };
  if (ehFotoBase64(src)) return { exibir: src, status: "local" };
  if (!caminho) return { exibir: src, status: null };
  const meta = metas?.get(caminho);
  return {
    exibir: local || src,
    status: meta ? (enviandoAgora.has(caminho) ? "enviando" : meta.status) : null,
    erro: meta?.erro,
    invalido: meta?.invalido,
  };
}

export type ResumoEnvioFotos = {
  aguardando: number;
  enviando: number;
  falhas: number;
  invalidas: number;
  enviadasHoje: number;
  online: boolean;
  pendentes: MetaFotoEnvio[];
};

/** Resumo pra central de sincronização. */
export function useResumoEnvioFotos(): ResumoEnvioFotos {
  useSyncExternalStore(assinar, lerVersao, lerVersao);
  useEffect(() => { void carregarMetas(); }, []);
  const lista = metas ? Array.from(metas.values()) : [];
  const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
  const pendentes = lista.filter((m) => m.status !== "enviada").sort((a, b) => b.criadoEm - a.criadoEm);
  return {
    aguardando: lista.filter((m) => m.status === "aguardando" && !enviandoAgora.has(m.id)).length,
    enviando: lista.filter((m) => enviandoAgora.has(m.id)).length,
    falhas: lista.filter((m) => m.status === "falha" && !m.invalido).length,
    invalidas: lista.filter((m) => m.invalido).length,
    enviadasHoje: lista.filter((m) => m.status === "enviada" && (m.enviadoEm || 0) >= hoje.getTime()).length,
    online: motor.online,
    pendentes,
  };
}
