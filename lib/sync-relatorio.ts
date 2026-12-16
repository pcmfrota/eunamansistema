// Relatório da fila de sincronização de cada aparelho para a Central de Sincronização
// (tabela public.sync_dispositivos). Usado pelo site (components/offline-provider.tsx) e pelo
// app de campo (field-app/src/compat/offline-provider.tsx) — os dois guardam a fila no
// IndexedDB local (store "sync_queue") e chamam reportarFilaDoAparelho() quando ela muda.
//
// Só vai um RESUMO de cada item (módulo, ação, quando, placa/descrição curta, erro). O
// payload em si (fotos, assinaturas, formulário inteiro) nunca sai do aparelho.

import { createClient } from "@/utils/supabase/client";
import { localDb, type SyncItem } from "./offline-db";

const CHAVE_DISPOSITIVO = "eunaman_dispositivo_id";
const MAX_ITENS = 50;

export const ROTULO_ENTIDADE_SYNC: Record<string, string> = {
  captacao: "Captação de Água",
  os: "Ordem de Serviço",
  preventiva: "Preventiva",
  horimetro: "Horímetro",
  pneu: "Boletim de Pneus",
  backlog: "Backlog",
  lavagem: "Controle de Lavagens",
  calendario: "Calendário Suzano",
  colaborador: "Colaborador",
  prev_prog_semanal: "Prog. Preventiva",
  insumos_fichas_abastecimento: "Ficha de Abastecimento",
  insumos_abastecimento_linhas: "Lançamento de Abastecimento",
  insumos_fichas_recarga: "Ficha de Recarga",
  insumos_maquina_adhoc: "Máquina Cadastrada em Campo",
  ficha_mao_obra: "Ficha de Mão de Obra",
  apontamento_mao_obra: "Apontamento de Mão de Obra",
  ficha_lubrificacao: "Ficha de Lubrificação",
  lubrificacao: "Lubrificação",
  checklists_mecanicos: "Checklist Mecânico",
  checklist_frota: "Checklist de Frota",
  inspecao_frota_mec: "Inspeção de Frota MEC",
  custos_manutencao: "Controle de Custos",
  controle_baterias: "Controle de Baterias",
  controle_filtros_implemento: "Controle de Filtros",
  controladoria_frota: "Controladoria de Gestão",
  equipamentos: "Base de Frotas",
};

export const ROTULO_ACAO_SYNC: Record<string, string> = {
  create: "Novo registro",
  update: "Alteração",
  delete: "Exclusão",
  bulk_delete: "Exclusão em lote",
  import: "Importação",
  register: "Cadastro",
  close: "Fechamento",
  validate: "Validação",
};

export type ResumoItemSync = {
  id: number | null;
  entidade: string;
  acao: string;
  criado_em: string;
  descricao: string;
  falhou: boolean;
  erro: string | null;
  tentativas: number;
};

export function idDoDispositivo(): string {
  try {
    let id = localStorage.getItem(CHAVE_DISPOSITIVO);
    if (!id) {
      id = (crypto as any)?.randomUUID?.() || `disp_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
      localStorage.setItem(CHAVE_DISPOSITIVO, id!);
    }
    return id!;
  } catch {
    return "desconhecido";
  }
}

/** "Chrome no Windows", "App Android"... — só pra reconhecer o aparelho na lista. */
export function descricaoDoAparelho(plataforma: "site" | "app"): string {
  if (typeof navigator === "undefined") return plataforma;
  const ua = navigator.userAgent || "";
  const so = /Android/i.test(ua) ? "Android" : /iPhone|iPad/i.test(ua) ? "iOS" : /Windows/i.test(ua) ? "Windows"
    : /Mac OS/i.test(ua) ? "Mac" : /Linux/i.test(ua) ? "Linux" : "Outro";
  if (plataforma === "app") {
    const modelo = ua.match(/Android [\d.]+; ([^;)]+?)(?: Build|\))/i)?.[1];
    return `App ${so}${modelo ? ` (${modelo.trim()})` : ""}`;
  }
  const nav = /Edg\//.test(ua) ? "Edge" : /OPR\//.test(ua) ? "Opera" : /Chrome\//.test(ua) ? "Chrome"
    : /Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "Navegador";
  return `${nav} no ${so}`;
}

function textoCurto(v: any, max = 80): string {
  const s = v == null ? "" : String(v).replace(/\s+/g, " ").trim();
  return s.length > max ? s.slice(0, max - 1) + "…" : s;
}

/** Descrição humana de um item da fila, sem expor o conteúdo inteiro. */
export function descreverItemSync(item: SyncItem): string {
  const p: any = item.payload || {};
  const partes: string[] = [];
  const placa = p.placa || p.frota || p.prefixo || p.caminhao || p.equipamento_placa;
  if (placa) partes.push(textoCurto(placa, 20));
  if (p.numero_os || p.temp_numero_os || p.numero) partes.push(`OS ${textoCurto(p.numero_os || p.temp_numero_os || p.numero, 30)}`);
  if (p.descricao) partes.push(textoCurto(p.descricao, 60));
  if (!partes.length && p.data_inspecao) partes.push(`Inspeção ${textoCurto(p.data_inspecao, 10)}`);
  if (!partes.length && p.equipamento_id) partes.push(`Equip. ${String(p.equipamento_id).slice(0, 8)}`);
  if (!partes.length && typeof item.payload === "string") partes.push(`ID ${String(item.payload).slice(0, 12)}`);
  if (!partes.length && p.id) partes.push(`ID ${String(p.id).slice(0, 12)}`);
  return partes.join(" · ");
}

export function resumirFila(itens: SyncItem[]): ResumoItemSync[] {
  return itens
    .slice()
    .sort((a, b) => a.timestamp - b.timestamp)
    .slice(0, MAX_ITENS)
    .map((i: any) => ({
      id: i.id ?? null,
      entidade: i.entity,
      acao: i.action,
      criado_em: new Date(i.timestamp || Date.now()).toISOString(),
      descricao: descreverItemSync(i),
      falhou: !!i.failed,
      erro: i.errorMessage ? textoCurto(i.errorMessage, 300) : null,
      tentativas: Number(i.tentativas || 0),
    }));
}

const nomesPorUsuario: Record<string, string> = {};
let ultimoEnviado = "";
let ultimoEnvioEm = 0;

/**
 * Publica o estado atual da fila deste aparelho. Silencioso: sem internet ou sem sessão
 * não faz nada (a próxima chamada tenta de novo). Evita reenviar o mesmo conteúdo, mas
 * manda um "sinal de vida" a cada 10 min mesmo sem mudança.
 */
export async function reportarFilaDoAparelho(opts: {
  plataforma: "site" | "app";
  versao?: string;
  usuarioNome?: string | null;
  online: boolean;
  ultimaSincronizacaoEm?: number | null;
}): Promise<void> {
  if (!opts.online) return;
  try {
    const supabase = createClient();
    const { data: { session } } = await supabase.auth.getSession();
    const userId = session?.user?.id;
    if (!userId) return;

    let usuarioNome = opts.usuarioNome || nomesPorUsuario[userId] || null;
    if (!usuarioNome) {
      const { data: perfil } = await supabase.from("profiles").select("full_name").eq("id", userId).maybeSingle();
      usuarioNome = (perfil as any)?.full_name || session?.user?.email || null;
      if (usuarioNome) nomesPorUsuario[userId] = usuarioNome;
    }

    const todos = await localDb.getAll<SyncItem>("sync_queue");
    const itens = resumirFila(todos);
    const falhas = todos.filter((i: any) => i.failed);
    const maisAntigo = todos.length ? Math.min(...todos.map((i) => i.timestamp || Date.now())) : null;
    const ultimoErro = (falhas.slice().sort((a: any, b: any) => (b.failedAt || 0) - (a.failedAt || 0))[0] as any)?.errorMessage || null;

    const linha = {
      dispositivo_id: idDoDispositivo(),
      user_id: userId,
      usuario_nome: usuarioNome,
      plataforma: opts.plataforma,
      descricao: descricaoDoAparelho(opts.plataforma),
      versao: opts.versao || null,
      pendentes: todos.length,
      falhas: falhas.length,
      mais_antigo_em: maisAntigo ? new Date(maisAntigo).toISOString() : null,
      ultimo_erro: ultimoErro ? textoCurto(ultimoErro, 300) : null,
      itens,
      online: true,
      ultima_sincronizacao_em: opts.ultimaSincronizacaoEm ? new Date(opts.ultimaSincronizacaoEm).toISOString() : null,
    };

    const assinatura = JSON.stringify({ ...linha, ultima_sincronizacao_em: null });
    const agora = Date.now();
    if (assinatura === ultimoEnviado && agora - ultimoEnvioEm < 10 * 60 * 1000) return;

    const { error } = await supabase
      .from("sync_dispositivos")
      .upsert({ ...linha, atualizado_em: new Date().toISOString() }, { onConflict: "dispositivo_id,user_id" });
    if (error) {
      console.warn("[SyncRelatorio] Falha ao publicar fila:", error.message);
      return;
    }
    ultimoEnviado = assinatura;
    ultimoEnvioEm = agora;
  } catch (err) {
    console.warn("[SyncRelatorio] Erro ao publicar fila:", err);
  }
}

/**
 * Itens marcados como falha permanente voltam pra fila depois de um tempo — a causa
 * costuma ser corrigida (constraint, permissão, cadastro) e o lançamento não pode ficar
 * travado no aparelho pra sempre. Espera cresce com as tentativas: 5, 10, 20, 40 min… até 6 h.
 * Devolve quantos itens foram reativados.
 */
export async function reativarFalhasVencidas(): Promise<number> {
  try {
    const todos = await localDb.getAll<any>("sync_queue");
    const agora = Date.now();
    let reativados = 0;
    for (const item of todos) {
      if (!item.failed) continue;
      const tentativas = Number(item.tentativas || 1);
      const espera = Math.min(5 * 60 * 1000 * Math.pow(2, Math.max(0, tentativas - 1)), 6 * 60 * 60 * 1000);
      const desde = Number(item.failedAt || 0);
      if (desde && agora - desde < espera) continue;
      const { failed, ...resto } = item;
      await localDb.put("sync_queue", { ...resto, failed: false });
      reativados++;
    }
    if (reativados > 0 && typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("offline-db-updated-sync_queue"));
    }
    return reativados;
  } catch {
    return 0;
  }
}

// Garante que só UMA rotina de envio da fila rode por vez neste navegador, inclusive entre
// abas diferentes do sistema abertas ao mesmo tempo (cada aba tem seu próprio provider, mas
// todas leem a mesma fila do IndexedDB). Sem isso, duas rotinas pegavam o mesmo lançamento
// e ele entrava duplicado no servidor. Se outra rotina já estiver enviando, esta desiste.
export async function comTravaDaFila(fn: () => Promise<void>): Promise<void> {
  const locks = typeof navigator !== "undefined" ? (navigator as any).locks : undefined;
  if (!locks?.request) return fn();
  await locks.request("eunaman-sync-fila", { ifAvailable: true }, async (lock: unknown) => {
    if (lock) await fn();
  });
}
