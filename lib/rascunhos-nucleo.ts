// Funções puras dos rascunhos (sem IndexedDB/Supabase) — testadas em test/rascunhos.test.ts.

/** Marcador antigo (v1.9.x): foto que ficou no aparelho de origem, sem cópia na nuvem. */
export const FOTO_LOCAL = "__foto_no_aparelho__";
/** Referência a um anexo pelo SHA-256 do conteúdo (aparelho: store rascunhos_anexos; nuvem: bucket rascunhos-anexos). */
export const PREFIXO_ANEXO = "__anexo__:";

export const ehFoto = (v: unknown): v is string => typeof v === "string" && v.startsWith("data:");
export const ehRefAnexo = (v: unknown): v is string => typeof v === "string" && v.startsWith(PREFIXO_ANEXO);
export const hashDaRef = (v: string) => v.slice(PREFIXO_ANEXO.length);
export const refAnexo = (hash: string) => PREFIXO_ANEXO + hash;

/** Percorre o valor trocando strings (fotos/refs) por outro valor; mantém o resto. */
export function mapearStrings(v: any, fn: (s: string) => any): any {
  if (typeof v === "string") return fn(v);
  if (Array.isArray(v)) return v.map((x) => mapearStrings(x, fn));
  if (v && typeof v === "object") {
    const o: any = {};
    for (const [k, x] of Object.entries(v)) o[k] = mapearStrings(x, fn);
    return o;
  }
  return v;
}

export function coletarStrings(v: any, filtro: (s: string) => boolean, saida = new Set<string>()): Set<string> {
  if (typeof v === "string") { if (filtro(v)) saida.add(v); }
  else if (Array.isArray(v)) v.forEach((x) => coletarStrings(x, filtro, saida));
  else if (v && typeof v === "object") Object.values(v).forEach((x) => coletarStrings(x, filtro, saida));
  return saida;
}

export const hashesReferenciados = (v: any) => new Set(Array.from(coletarStrings(v, ehRefAnexo)).map(hashDaRef));

// ── SHA-256 ─────────────────────────────────────────────────────────────────
// crypto.subtle quando existe; senão implementação JS (o app de campo roda em file://, onde o
// WebView pode não expor crypto.subtle).

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

export function sha256Js(dados: Uint8Array): string {
  const h = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const tam = dados.length;
  const total = Math.ceil((tam + 9) / 64) * 64;
  const buf = new Uint8Array(total);
  buf.set(dados);
  buf[tam] = 0x80;
  const bits = tam * 8;
  const dv = new DataView(buf.buffer);
  dv.setUint32(total - 8, Math.floor(bits / 0x100000000));
  dv.setUint32(total - 4, bits >>> 0);
  const w = new Uint32Array(64);
  for (let off = 0; off < total; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4);
    for (let i = 16; i < 64; i++) {
      const a = w[i - 15], b = w[i - 2];
      const s0 = ((a >>> 7) | (a << 25)) ^ ((a >>> 18) | (a << 14)) ^ (a >>> 3);
      const s1 = ((b >>> 17) | (b << 15)) ^ ((b >>> 19) | (b << 13)) ^ (b >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h[0], b = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], hh = h[7];
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const t1 = (hh + S1 + ch + K[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      hh = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    h[0] = (h[0] + a) >>> 0; h[1] = (h[1] + b) >>> 0; h[2] = (h[2] + c) >>> 0; h[3] = (h[3] + d) >>> 0;
    h[4] = (h[4] + e) >>> 0; h[5] = (h[5] + f) >>> 0; h[6] = (h[6] + g) >>> 0; h[7] = (h[7] + hh) >>> 0;
  }
  return Array.from(h).map((x) => x.toString(16).padStart(8, "0")).join("");
}

export async function sha256(dados: Uint8Array): Promise<string> {
  try {
    const sub = (globalThis as any).crypto?.subtle;
    if (sub) {
      const d = await sub.digest("SHA-256", dados);
      return Array.from(new Uint8Array(d)).map((x) => x.toString(16).padStart(2, "0")).join("");
    }
  } catch {}
  return sha256Js(dados);
}

/** data:<mime>;base64,<...> -> bytes. */
export function dataUrlParaBytes(dataUrl: string): { mime: string; bytes: Uint8Array } {
  const virgula = dataUrl.indexOf(",");
  const cab = dataUrl.slice(5, virgula);
  const mime = cab.split(";")[0] || "application/octet-stream";
  const corpo = dataUrl.slice(virgula + 1);
  if (!cab.includes(";base64")) return { mime, bytes: new TextEncoder().encode(decodeURIComponent(corpo)) };
  const bin = atob(corpo);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return { mime, bytes };
}

export const TIPOS_ANEXO = ["image/jpeg", "image/png", "image/webp"];
export const LIMITE_ANEXO = 15 * 1024 * 1024;

export function validarAnexo(mime: string, tamanho: number): string | null {
  if (!TIPOS_ANEXO.includes(mime)) return `Formato não suportado (${mime || "desconhecido"}) — use JPG, PNG ou WebP.`;
  if (tamanho > LIMITE_ANEXO) return `Arquivo com ${(tamanho / 1048576).toFixed(1)} MB — o limite é 15 MB.`;
  if (tamanho === 0) return "Arquivo vazio.";
  return null;
}

export const extensaoDe = (mime: string) => (mime === "image/png" ? "png" : mime === "image/webp" ? "webp" : "jpg");

// ── Mesclagem em 3 vias ─────────────────────────────────────────────────────
// Compara campo a campo a versão-base (última sincronizada por este aparelho), a deste
// aparelho e a do servidor. Campo mudado só de um lado entra sozinho; mudado dos dois lados
// com valores diferentes é CONFLITO (o usuário decide). Quando o rascunho tem `form`, os
// campos comparados são os do formulário (formato comum entre app e site).

const igual = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const vazio = (v: unknown) => v == null || v === "" || (Array.isArray(v) && v.length === 0) || (typeof v === "object" && !Array.isArray(v) && Object.keys(v as object).length === 0);

export function camposDe(dados: any): string[] {
  if (!dados || typeof dados !== "object") return [];
  if (dados.form && typeof dados.form === "object") return Object.keys(dados.form).map((k) => `form.${k}`);
  return Object.keys(dados);
}

export function lerCampo(dados: any, caminho: string): any {
  return caminho.split(".").reduce((o, k) => (o == null ? undefined : o[k]), dados);
}

export function gravarCampo(dados: any, caminho: string, valor: any): any {
  const partes = caminho.split(".");
  const raiz = Array.isArray(dados) ? [...dados] : { ...(dados || {}) };
  let o: any = raiz;
  for (let i = 0; i < partes.length - 1; i++) {
    o[partes[i]] = { ...(o[partes[i]] || {}) };
    o = o[partes[i]];
  }
  const ult = partes[partes.length - 1];
  if (valor === undefined) delete o[ult];
  else o[ult] = valor;
  return raiz;
}

export type ResultadoMescla = {
  resultado: any;
  /** campos alterados dos dois lados com valores diferentes */
  conflitos: string[];
  /** campos que vieram do servidor sem conflito */
  doServidor: string[];
};

export function mesclar3(base: any, local: any, remoto: any, escolhas: Record<string, "local" | "remoto"> = {}): ResultadoMescla {
  const campos = Array.from(new Set([...camposDe(local), ...camposDe(remoto), ...camposDe(base)]));
  let resultado = JSON.parse(JSON.stringify(local ?? {}));
  const conflitos: string[] = [];
  const doServidor: string[] = [];
  const semBase = base == null;
  for (const c of campos) {
    const l = lerCampo(local, c), r = lerCampo(remoto, c), b = lerCampo(base, c);
    if (igual(l, r)) continue;
    let pegarRemoto: boolean | null;
    if (semBase) pegarRemoto = vazio(l) ? true : vazio(r) ? false : null; // sem base: só completa o que está vazio
    else if (igual(l, b)) pegarRemoto = true;
    else if (igual(r, b)) pegarRemoto = false;
    else pegarRemoto = null;
    if (pegarRemoto === null) {
      if (escolhas[c]) pegarRemoto = escolhas[c] === "remoto";
      else { conflitos.push(c); continue; }
    }
    if (pegarRemoto) {
      resultado = gravarCampo(resultado, c, r === undefined ? undefined : JSON.parse(JSON.stringify(r)));
      doServidor.push(c);
    }
  }
  return { resultado, conflitos, doServidor };
}

// ── Rótulos legíveis dos campos ─────────────────────────────────────────────

const ROTULOS: Record<string, string> = {
  placa: "Placa", equipamento_id: "Equipamento", equipamentoId: "Equipamento", modulo: "Módulo", horimetro: "Horímetro", km: "KM",
  foto_horimetro: "Foto do horímetro", foto_km: "Foto do KM", fotos: "Fotos", descricoes_atividade: "Etapas da atividade",
  motivo: "Motivo", observacoes: "Observações", observacao: "Observação", local: "Local", status: "Status", horario_parada: "Horário de parada",
  data_abertura: "Data de abertura", data_fechamento: "Data de fechamento", operacao_tipo: "Categoria", cargos: "Assinaturas",
  backlogs_fechar: "Backlogs a fechar", backlog_fotos: "Fotos dos backlogs", data: "Data", hora_inicio: "Hora inicial", hora_fim: "Hora final",
  horaInicial: "Hora inicial", horaFinal: "Hora final", tanqueDiesel: "Tanque de diesel", dieselLitros: "Diesel (L)", matriculaOperador: "Matrícula do operador",
  assinatura: "Assinatura", valores: "Insumos", tipo: "Tipo", responsavel: "Responsável", operador: "Operador",
};

export function rotuloCampo(caminho: string): string {
  const k = caminho.split(".").pop() || caminho;
  if (ROTULOS[k]) return ROTULOS[k];
  const t = k.replace(/_/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2");
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/** Texto curto pra mostrar um valor na comparação. */
export function resumoValor(v: any): string {
  if (v == null || v === "") return "(vazio)";
  if (ehFoto(v) || ehRefAnexo(v) || v === FOTO_LOCAL) return "1 foto";
  if (typeof v === "boolean") return v ? "Sim" : "Não";
  if (typeof v === "number") return String(v);
  if (typeof v === "string") return v.length > 80 ? v.slice(0, 77) + "…" : v;
  if (Array.isArray(v)) {
    if (!v.length) return "(vazio)";
    const fotos = v.filter((x) => ehFoto(x) || ehRefAnexo(x)).length;
    if (fotos === v.length) return `${fotos} foto${fotos > 1 ? "s" : ""}`;
    const descr = v.map((x) => (x && typeof x === "object" ? x.descricao || x.nome || "" : String(x))).filter(Boolean);
    if (descr.length) return descr.map((d, i) => `${i + 1}) ${d}`).join(" · ").slice(0, 120);
    return `${v.length} itens`;
  }
  if (typeof v === "object") {
    const preenchidos = Object.values(v).filter((x) => !vazio(x)).length;
    return preenchidos ? `${preenchidos} preenchido${preenchidos > 1 ? "s" : ""}` : "(vazio)";
  }
  return String(v);
}

/** Atraso da próxima tentativa (5s, 10s, 20s… até 10 min), com variação pra não sincronizar todos juntos. */
export function atrasoTentativa(tentativas: number, aleatorio = Math.random()): number {
  const base = Math.min(10 * 60_000, 5000 * 2 ** Math.max(0, tentativas - 1));
  return Math.round(base * (0.8 + aleatorio * 0.4));
}
