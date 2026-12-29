"use client";

import React, { createContext, useContext, useState, useEffect, useRef } from "react";
import { 
  Wifi, 
  WifiOff, 
  RefreshCw, 
  CheckCircle2, 
  X, 
  Database, 
  ClipboardList, 
  Calendar, 
  CircleDot, 
  FileText, 
  Clock,
  Droplets,
  AlertTriangle,
  Send,
  Fuel
} from "lucide-react";
import { localDb, SyncItem } from "@/lib/offline-db";
import { cn } from "@/lib/utils";
import { comTravaDaFila, reativarFalhasVencidas, reportarFilaDoAparelho } from "@/lib/sync-relatorio";

// Enquanto houver algo na fila, tenta de novo sozinho a cada minuto (antes, depois de uma
// falha "temporária" o envio só voltava a ser tentado se a conexão caísse e voltasse, e um
// item com falha "permanente" sumia do contador e ficava travado no aparelho pra sempre).
const INTERVALO_RETENTATIVA_MS = 60 * 1000;
// Erro "temporário" que não é de conexão e se repete no mesmo item: depois disso o item vai pra
// falhas (com reativação automática espaçada) e o resto da fila segue. Mesmo comportamento
// do field-app; antes, no site, um item assim travava a fila inteira para sempre.
const MAX_FALHAS_SEGUIDAS = 3;

/** Falha de rede/conexão (não é culpa do registro). Cópia de field-app/src/lib/errosSync.ts. */
function ehErroDeRede(error: any): boolean {
  const msg = String(error?.message || error || "").toLowerCase();
  return [
    "failed to fetch", "networkerror", "network request failed", "network error", "load failed",
    "fetch failed", "timeout", "timed out", "aborted", "abort", "econn", "enotfound", "socket",
    "sem conexão", "sem internet", "offline", "503", "502", "504", "gateway", "service unavailable",
  ].some((k) => msg.includes(k));
}

interface OfflineContextType {
  isOnline: boolean;
  pendingCount: number;
  syncing: boolean;
  triggerSync: () => Promise<void>;
}

const OfflineContext = createContext<OfflineContextType | undefined>(undefined);

export function useOffline() {
  const context = useContext(OfflineContext);
  if (!context) {
    throw new Error("useOffline deve ser utilizado dentro de um OfflineProvider");
  }
  return context;
}

export function OfflineProvider({ children }: { children: React.ReactNode }) {
  const [isOnline, setIsOnline] = useState(true);
  const [pendingCount, setPendingCount] = useState(0);
  const [syncing, setSyncing] = useState(false);
  const [showSyncSuccess, setShowSyncSuccess] = useState(false);
  const [queueItems, setQueueItems] = useState<SyncItem[]>([]);
  const [recentlySynced, setRecentlySynced] = useState<any[]>([]);
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  // Itens que o servidor recusou: ficam visíveis aqui (com o motivo) e são reenviados
  // sozinhos de tempos em tempos — ver reativarFalhasVencidas().
  const [failedItems, setFailedItems] = useState<any[]>([]);
  const lastSyncAtRef = useRef<number | null>(null);

  // Limite de frequência entre tentativas AUTOMÁTICAS de sincronização — numa área de
  // sinal instável (comum em campo), a rede pode oscilar online/offline várias vezes por
  // segundo, e tanto o efeito abaixo quanto o callback nativo onNetworkSync disparavam uma
  // nova sincronização completa a cada oscilação, sem nenhum intervalo mínimo. Isso gera
  // rajadas de requisições repetidas num curto espaço de tempo — exatamente o padrão que
  // disparou o desafio anti-DDoS da Vercel (ver sessão de suporte). O botão manual
  // "Sincronizar agora" continua sempre imediato (passa bypassCooldown=true).
  const lastAutoSyncAttemptRef = useRef(0);
  const AUTO_SYNC_COOLDOWN_MS = 15000;

  // --- 1. Verificador de Conectividade Ativa (Ping Real) ---
  const checkConnectivity = async (): Promise<boolean> => {
    if (typeof window === "undefined") return false;

    // Fast check: if browser says we're offline, we're offline.
    if (!navigator.onLine) return false;

    try {
      // Faz uma requisição GET simples e rápida no endpoint de ping
      // Reduzimos o timeout para 5 segundos para ser mais ágil
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 5000);

      const response = await fetch("/api/ping", {
        method: "GET",
        cache: "no-store",
        signal: controller.signal
      });
      clearTimeout(timeoutId);

      return response.ok;
    } catch (err) {
      console.warn("[Connectivity Check] Falha ao conectar ao servidor:", err);
      return false;
    }
  };

  // Quantas falhas SEGUIDAS já ocorreram — só declara "offline" de verdade depois de 2
  // falhas em sequência. Uma falha isolada do fetch de ping normalmente não é a rede caindo
  // de verdade: é o WebView jogando os timers/fetches em segundo plano (ex: enquanto a
  // câmera nativa embutida está em primeiro plano — ver EunamanCameraActivity) e o pedido
  // nunca termina a tempo do timeout de 5s. Sem esse amortecimento, isso derrubava isOnline
  // por um instante e, ao voltar a true no check seguinte, cada tela disparava sua
  // sincronização completa de novo — o usuário via isso como "o app meio que atualiza"
  // toda vez que tirava uma foto, mesmo a conexão nunca tendo caído de verdade.
  const falhasConsecutivasRef = useRef(0);
  const FALHAS_PARA_DECLARAR_OFFLINE = 2;

  const updateNetworkStatus = async () => {
    // Enquanto a aba/WebView não está visível (ex: câmera nativa embutida em primeiro
    // plano), o fetch de ping tende a ficar preso/atrasado por throttling do navegador —
    // um resultado nesse período não é confiável, então nem tenta; o listener de
    // visibilitychange abaixo já garante uma checagem fresca assim que voltar a ficar visível.
    if (typeof document !== "undefined" && document.visibilityState === "hidden") return;

    const activeOnline = await checkConnectivity();
    if (activeOnline) {
      falhasConsecutivasRef.current = 0;
      setIsOnline(true);
      return;
    }
    falhasConsecutivasRef.current += 1;
    if (falhasConsecutivasRef.current >= FALHAS_PARA_DECLARAR_OFFLINE) {
      setIsOnline(false);
    }
  };

  useEffect(() => {
    // Inicial
    updateNetworkStatus();

    // Eventos do navegador para reação imediata
    const handleOnline = () => {
      console.log("[OfflineProvider] Navegador reportou ONLINE");
      updateNetworkStatus();
    };
    const handleOffline = () => {
      console.log("[OfflineProvider] Navegador reportou OFFLINE");
      falhasConsecutivasRef.current = FALHAS_PARA_DECLARAR_OFFLINE;
      setIsOnline(false);
    };
    // Checagem fresca assim que o WebView volta a ficar visível (ex: fechou a câmera
    // nativa embutida) — mais confiável do que esperar o próximo tick do intervalo de 30s.
    const handleVisibility = () => {
      if (document.visibilityState === "visible") updateNetworkStatus();
    };

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    document.addEventListener("visibilitychange", handleVisibility);

    // Intervalo de segurança estendido para 30 segundos
    const interval = setInterval(updateNetworkStatus, 30000);

    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
      document.removeEventListener("visibilitychange", handleVisibility);
      clearInterval(interval);
    };
  }, []);

  // --- 2. Atualizar Contador de Itens Pendentes de Sincronização ---
  const updatePendingCount = async () => {
    try {
      const queue = await localDb.getQueue();
      setPendingCount(queue.length);
      setQueueItems(queue);
      const todos = await localDb.getAll<any>("sync_queue");
      setFailedItems(todos.filter((i) => i.failed).sort((a, b) => (b.failedAt || 0) - (a.failedAt || 0)));
    } catch (err) {
      console.error("Erro ao ler fila de sync:", err);
    }
  };

  useEffect(() => {
    updatePendingCount();

    // Ouve alterações no IndexedDB feitas pelas telas
    const handleDbUpdate = () => {
      updatePendingCount();
    };

    window.addEventListener("offline-db-updated-sync_queue", handleDbUpdate);
    return () => {
      window.removeEventListener("offline-db-updated-sync_queue", handleDbUpdate);
    };
  }, []);

  // --- 3. Motor de Sincronização (Replay Queue) ---
  // Trava síncrona: o state "syncing" só vira true depois de um await, então duas chamadas
  // quase simultâneas (retentativa periódica + disparo por pendingCount) liam "false" e
  // enviavam a mesma fila em paralelo, duplicando lançamentos no servidor. O ref fecha isso
  // nesta aba; comTravaDaFila (navigator.locks) fecha entre abas.
  const syncingRef = useRef(false);
  const triggerSync = async (forceOnline = false, bypassCooldown = false) => {
    if (syncingRef.current || syncing || (!isOnline && !forceOnline)) return;

    if (!bypassCooldown) {
      const agora = Date.now();
      if (agora - lastAutoSyncAttemptRef.current < AUTO_SYNC_COOLDOWN_MS) {
        console.log("[Sync Manager] Tentativa automática ignorada (cooldown ativo — conexão instável).");
        return;
      }
      lastAutoSyncAttemptRef.current = agora;
    }

    syncingRef.current = true;
    try {
      const queue = await localDb.getQueue();
      if (queue.length === 0) {
        // Fila vazia, apenas roda sync em background se estiver online
        const { syncAllTables } = await import("@/lib/offline-sync");
        await syncAllTables();
        return;
      }

      setSyncing(true);
      console.log(`[Sync Manager] Sincronizando mídias e ${queue.length} registros...`);

      // 1. Sincroniza fotos e assinaturas salvas localmente
      try {
        const { offlineMedia } = await import("@/lib/offline-media");
        await offlineMedia.syncPendingMedia();
      } catch (mediaErr) {
        console.warn("[Sync Manager] Erro na sincronização prévia de mídias:", mediaErr);
      }

      // 2. Carrega dinamicamente os replicadores de ação para evitar dependências circulares de Server Actions
      const { replaySyncItem } = await import("@/lib/offline-actions");

      await comTravaDaFila(async () => {
      for (const itemDaLista of queue) {
        // Confere na hora de enviar: se outra rotina já mandou (saiu da fila) ou recusou, pula.
        // Usa a versão atual do item (pode ter mudado depois que a lista foi lida).
        let item = itemDaLista;
        if (itemDaLista.id !== undefined) {
          const atual = await localDb.get<SyncItem>("sync_queue", itemDaLista.id);
          if (!atual || (atual as any).failed) continue;
          item = atual;
        }
        console.log(`[Sync Manager] Sincronizando item ID: ${item.id} (${item.entity}:${item.action})...`);

        try {
          const res = await replaySyncItem(item);
          const success = typeof res === "boolean" ? res : res.success;
          const retryable = typeof res === "boolean" ? true : (res.retryable !== false);
          const errorMsg = typeof res === "boolean" ? "Erro desconhecido" : (res.error || "Erro de sincronização");

          if (success) {
            // Remove da fila do IndexedDB
            if (item.id !== undefined) {
              await localDb.removeFromQueue(item.id);
            }
            console.log(`[Sync Manager] Item ID ${item.id} sincronizado com sucesso!`);
            setRecentlySynced(prev => [
              { ...item, syncedAt: Date.now() },
              ...prev.slice(0, 19)
            ]);
          } else {
            if (!retryable) {
              console.error(`[Sync Manager] Erro permanente no item ID ${item.id}: ${errorMsg}. Marcando como falho para não bloquear a fila.`);
              if (item.id !== undefined) {
                await localDb.put("sync_queue", {
                  ...item,
                  failed: true,
                  errorMessage: errorMsg,
                  failedAt: Date.now(),
                  tentativas: Number((item as any).tentativas || 0) + 1
                });
              }
              continue; // Continua com o próximo item da fila
            } else if (!ehErroDeRede(errorMsg)) {
              // Servidor respondeu com erro que não é de conexão: conta as tentativas e, depois
              // de algumas, tira o item do caminho (vai para falhas, com reativação automática).
              const seguidas = Number((item as any).falhasSeguidas || 0) + 1;
              if (item.id !== undefined) {
                if (seguidas >= MAX_FALHAS_SEGUIDAS) {
                  console.error(`[Sync Manager] Item ID ${item.id} falhou ${seguidas}x seguidas: ${errorMsg}. Separando pra não travar a fila.`);
                  await localDb.put("sync_queue", {
                    ...item,
                    failed: true,
                    falhasSeguidas: 0,
                    errorMessage: errorMsg,
                    failedAt: Date.now(),
                    tentativas: Number((item as any).tentativas || 0) + 1
                  });
                  continue;
                }
                await localDb.put("sync_queue", { ...item, falhasSeguidas: seguidas });
              }
              break;
            } else {
              console.warn(`[Sync Manager] Falha temporária no item ID ${item.id}. Interrompendo lote.`);
              break; // Para o processamento em lote se for erro de rede/timeout
            }
          }
        } catch (err) {
          console.error(`[Sync Manager] Erro crítico no item ID ${item.id}:`, err);
          break; // Interrompe para evitar loops infinitos de erro na rede
        }
      }
      });

      // Recarrega o contador e notifica as tabelas abertas
      await updatePendingCount();
      
      // Se limpou toda a fila, mostra sucesso e faz boot sync
      const finalQueue = await localDb.getQueue();
      if (finalQueue.length === 0) {
        lastSyncAtRef.current = Date.now();
        setShowSyncSuccess(true);
        setTimeout(() => setShowSyncSuccess(false), 4000);
        
        // Atualiza banco local com dados frescos do Supabase
        const { syncAllTables } = await import("@/lib/offline-sync");
        await syncAllTables();
        
        // Dispara evento global para que todas as telas busquem a versão fresca do Supabase
        window.dispatchEvent(new CustomEvent("offline-sync-completed"));
      }

    } catch (err) {
      console.error("[Sync Manager] Erro geral na sincronização:", err);
    } finally {
      syncingRef.current = false;
      setSyncing(false);
    }
  };

  // Dispara sincronização automática se houver conexão e itens na fila
  useEffect(() => {
    if (isOnline && pendingCount > 0 && !syncing) {
      triggerSync();
    }
  }, [isOnline, pendingCount]);

  // Retentativa contínua: a cada minuto, se houver internet, reativa as falhas cujo tempo
  // de espera venceu e reenvia o que está na fila. Nada fica parado esperando a conexão
  // "cair e voltar" pra ser tentado de novo.
  useEffect(() => {
    const tick = async () => {
      if (!isOnline) return;
      await reativarFalhasVencidas();
      const fila = await localDb.getQueue().catch(() => []);
      if (fila.length > 0 && !syncing) await triggerSyncRef.current(false, true);
    };
    const inicial = setTimeout(tick, 5000);
    const intervalo = setInterval(tick, INTERVALO_RETENTATIVA_MS);
    return () => { clearTimeout(inicial); clearInterval(intervalo); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOnline, syncing]);

  // Publica o resumo da fila deste aparelho na Central de Sincronização (aba /sincronizacao),
  // pra quem acompanha ver o que está travado em cada PC/celular.
  useEffect(() => {
    if (!isOnline) return;
    const t = setTimeout(() => {
      void reportarFilaDoAparelho({ plataforma: "site", online: isOnline, ultimaSincronizacaoEm: lastSyncAtRef.current });
    }, 2000);
    return () => clearTimeout(t);
  }, [isOnline, pendingCount, failedItems.length, syncing]);
  useEffect(() => {
    const i = setInterval(() => {
      if (isOnline) void reportarFilaDoAparelho({ plataforma: "site", online: true, ultimaSincronizacaoEm: lastSyncAtRef.current });
    }, 5 * 60 * 1000);
    return () => clearInterval(i);
  }, [isOnline]);

  // Boot Sync proativo diferido ao iniciar online ou reatar conexão (1.5s de delay para não concorrer com a página atual)
  useEffect(() => {
    if (isOnline && !syncing) {
      const timerId = setTimeout(async () => {
        try {
          console.log("[OfflineProvider] Executando boot sync diferido em background...");
          const { syncAllTables } = await import("@/lib/offline-sync");
          await syncAllTables();
          window.dispatchEvent(new CustomEvent("offline-sync-completed"));
        } catch (err) {
          console.error("[OfflineProvider] Erro ao rodar boot sync:", err);
        }

        // Além dos dados, também atualiza o cache de navegação/código offline (páginas +
        // JS/CSS de TODAS as abas do sistema, não só as já visitadas) — pra "conectar e
        // desconectar" deixar o aplicativo inteiro pronto pra uso sem internet depois,
        // sem depender do usuário ter clicado em cada tela manualmente antes.
        try {
          if ("serviceWorker" in navigator) {
            const registration = await navigator.serviceWorker.ready;
            registration.active?.postMessage({ type: "REFRESH_PRECACHE" });
          }
        } catch (err) {
          console.warn("[OfflineProvider] Falha ao pedir refresh do cache offline:", err);
        }
      }, 1500);

      return () => clearTimeout(timerId);
    }
  }, [isOnline]);

  // Salva referência estável do triggerSync para evitar re-registro do callback global
  const triggerSyncRef = useRef(triggerSync);
  useEffect(() => {
    triggerSyncRef.current = triggerSync;
  }, [triggerSync]);

  // --- 4. Registro do Callback Nativo de Rede (Android WebView) ---
  useEffect(() => {
    if (typeof window !== "undefined") {
      (window as any).onNetworkSync = async () => {
        console.log("[OfflineProvider] Sinal nativo de rede ativa (onNetworkSync) recebido.");
        setIsOnline(true);
        await triggerSyncRef.current(true);
      };
    }
    return () => {
      if (typeof window !== "undefined") {
        delete (window as any).onNetworkSync;
      }
    };
  }, []);

  const getEntityLabel = (entity: string) => {
    switch (entity) {
      case "captacao": return "Captação de Água";
      case "os": return "Ordem de Serviço";
      case "preventiva": return "Preventiva";
      case "horimetro": return "Horímetro";
      case "pneu": return "Boletim de Pneus";
      case "backlog": return "Backlog";
      case "lavagem": return "Controle de Lavagens";
      case "calendario": return "Calendário Suzano";
      case "colaborador": return "Colaborador";
      case "prev_prog_semanal": return "Prog. Preventiva";
      case "insumos_fichas_abastecimento": return "Ficha de Abastecimento";
      case "insumos_abastecimento_linhas": return "Lançamento de Abastecimento";
      case "insumos_fichas_recarga": return "Ficha de Recarga";
      case "insumos_maquina_adhoc": return "Máquina Cadastrada em Campo";
      default: return entity;
    }
  };

  const getActionLabel = (action: string) => {
    switch (action) {
      case "create": return "Novo Registro";
      case "update": return "Alteração";
      case "delete": return "Exclusão";
      case "bulk_delete": return "Exclusão em Lote";
      case "import": return "Importação";
      case "update_status": return "Alterar Status";
      case "register": return "Cadastro";
      case "close": return "Fechamento";
      case "add_lancamento": return "Novo Lançamento";
      case "delete_lancamento": return "Excluir Lançamento";
      case "validate": return "Validação";
      case "save_calendario": return "Salvar Escala";
      case "update_status_prog_semanal": return "Atualizar Prog. Preventiva";
      case "abrir_ficha": return "Abertura de Ficha";
      case "atualizar_cabecalho": return "Atualizar Cabeçalho";
      case "atualizar_insumo": return "Ajuste de Insumo";
      case "salvar_linha": return "Lançamento de Abastecimento";
      case "excluir_linha": return "Excluir Lançamento";
      case "finalizar": return "Finalização";
      default: return action;
    }
  };

  const getEntityColor = (entity: string) => {
    switch (entity) {
      case "captacao": return "text-blue-500 bg-blue-500/10 border-blue-500/20 dark:text-blue-400";
      case "os": return "text-amber-500 bg-amber-500/10 border-amber-500/20 dark:text-amber-400";
      case "preventiva":
      case "horimetro": return "text-emerald-500 bg-emerald-500/10 border-emerald-500/20 dark:text-emerald-400";
      case "pneu": return "text-rose-500 bg-rose-500/10 border-rose-500/20 dark:text-rose-400";
      case "backlog": return "text-indigo-500 bg-indigo-500/10 border-indigo-500/20 dark:text-indigo-400";
      case "lavagem": return "text-cyan-500 bg-cyan-500/10 border-cyan-500/20 dark:text-cyan-400";
      case "insumos_fichas_abastecimento":
      case "insumos_abastecimento_linhas":
      case "insumos_fichas_recarga":
      case "insumos_maquina_adhoc": return "text-amber-600 bg-amber-500/10 border-amber-500/20 dark:text-amber-400";
      default: return "text-zinc-500 bg-zinc-500/10 border-zinc-500/20 dark:text-zinc-400";
    }
  };

  const getEntityIcon = (entity: string) => {
    switch (entity) {
      case "captacao": return <Droplets size={14} />;
      case "os": return <ClipboardList size={14} />;
      case "preventiva":
      case "horimetro": return <Calendar size={14} />;
      case "pneu": return <CircleDot size={14} />;
      case "backlog": return <FileText size={14} />;
      case "lavagem": return <Droplets size={14} />;
      case "insumos_fichas_abastecimento":
      case "insumos_abastecimento_linhas": return <Fuel size={14} />;
      case "insumos_fichas_recarga": return <Droplets size={14} />;
      default: return <Database size={14} />;
    }
  };

  const getItemDescription = (item: SyncItem) => {
    const p = item.payload || {};
    if (item.entity === "captacao") {
      if (p.caminhao) return `Caminhão: ${p.caminhao}`;
      if (p.motorista) return `Motorista: ${p.motorista}`;
      if (p.id_ficha) return `Ficha ID: ${p.id_ficha}`;
    }
    if (item.entity === "os") {
      if (p.numero) return `O.S. Nº ${p.numero}`;
      if (p.equipamento) return `Equipamento: ${p.equipamento}`;
    }
    if (item.entity === "preventiva" || item.entity === "horimetro") {
      if (p.prefixo) return `Prefixo: ${p.prefixo}`;
      if (p.caminhao) return `Caminhão: ${p.caminhao}`;
    }
    if (item.entity === "pneu") {
      if (p.prefixo) return `Prefixo: ${p.prefixo}`;
      if (p.fogo) return `Pneu Fogo: ${p.fogo}`;
    }
    if (item.entity === "backlog") {
      if (p.prefixo) return `Prefixo: ${p.prefixo}`;
      if (p.os_vinculada) return `O.S.: ${p.os_vinculada}`;
    }
    if (item.entity === "insumos_fichas_abastecimento" || item.entity === "insumos_abastecimento_linhas") {
      if (p.fichaId) return `Ficha: ${String(p.fichaId).slice(0, 8)}`;
    }
    if (p.id) return `ID: ${p.id}`;
    return "";
  };

  return (
    <OfflineContext.Provider value={{ isOnline, pendingCount, syncing, triggerSync }}>
      {children}

      {/* ─── Premium Glassmorphic floating symbol (fixed at the top center on mobile, top right on desktop) ─── */}
      <div className="fixed top-[12px] left-1/2 -translate-x-1/2 lg:left-auto lg:translate-x-0 lg:right-6 lg:top-4 z-[999] pointer-events-auto">
        {/* State 1: Offline status symbol */}
        {!isOnline && (
          <button 
            onClick={() => setIsDrawerOpen(true)}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-amber-500/30 bg-white dark:bg-zinc-900 text-amber-500 shadow-lg hover:shadow-amber-500/10 active:scale-95 transition-all hover:border-amber-500/50 animate-pulse"
            title="Modo Offline - Clique para ver rascunhos"
          >
            <span className="relative flex h-2 w-2">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75"></span>
              <span className="relative inline-flex rounded-full h-2 w-2 bg-amber-500"></span>
            </span>
            <WifiOff size={16} />
            {pendingCount > 0 && (
              <span className="bg-amber-500/10 border border-amber-500/30 text-[9px] px-1.5 py-0.5 rounded-md font-black">
                {pendingCount}
              </span>
            )}
          </button>
        )}

        {/* State 2: Syncing status symbol */}
        {isOnline && syncing && (
          <button 
            onClick={() => setIsDrawerOpen(true)}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-blue-500/30 bg-white dark:bg-zinc-900 text-blue-500 dark:text-blue-400 shadow-lg hover:shadow-blue-500/10 active:scale-95 transition-all"
            title="Sincronizando dados..."
          >
            <RefreshCw size={14} className="animate-spin text-blue-500 dark:text-blue-400" />
            <span className="text-[10px] font-bold">Sync...</span>
          </button>
        )}

        {/* State 2b: online, mas com lançamentos ainda não enviados (ou recusados) */}
        {isOnline && !syncing && !showSyncSuccess && (pendingCount + failedItems.length) > 0 && (
          <button
            onClick={() => setIsDrawerOpen(true)}
            className={cn(
              "flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border bg-white dark:bg-zinc-900 shadow-lg active:scale-95 transition-all",
              failedItems.length > 0 ? "border-red-500/40 text-red-500" : "border-amber-500/40 text-amber-500"
            )}
            title={failedItems.length > 0 ? "Há lançamentos que não subiram — clique para ver" : "Lançamentos aguardando envio"}
          >
            {failedItems.length > 0 ? <AlertTriangle size={14} /> : <Clock size={14} />}
            <span className="text-[10px] font-black">
              {pendingCount + failedItems.length} {failedItems.length > 0 ? "com erro/pendente" : "pendente"}{pendingCount + failedItems.length > 1 ? "s" : ""}
            </span>
          </button>
        )}

        {/* State 3: Synced Success symbol */}
        {isOnline && !syncing && showSyncSuccess && (
          <button 
            onClick={() => setIsDrawerOpen(true)}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-emerald-500/30 bg-white dark:bg-zinc-900 text-emerald-600 dark:text-emerald-400 shadow-lg active:scale-95 transition-all animate-bounce"
            title="Sincronizado com sucesso!"
          >
            <CheckCircle2 size={14} />
          </button>
        )}
      </div>

      {/* ─── Backdrop Drawer Overlay ─── */}
      {isDrawerOpen && (
        <div 
          className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[10000] transition-opacity duration-300 animate-in fade-in"
          onClick={() => setIsDrawerOpen(false)}
        />
      )}

      {/* ─── Premium Sync Drawer / Sheet ─── */}
      <div 
        className={cn(
          "fixed inset-y-0 right-0 w-full max-w-md bg-white dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100 border-l border-zinc-200 dark:border-zinc-800 z-[10001] shadow-2xl flex flex-col backdrop-blur-md transition-transform duration-300 ease-out",
          isDrawerOpen ? "translate-x-0" : "translate-x-full"
        )}
        style={{
          display: isDrawerOpen ? 'flex' : 'none' // Força ocultação mesmo sem CSS
        }}
      >
        {/* Drawer Header */}
        <div className="p-5 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <div className={cn(
              "w-8 h-8 rounded-lg flex items-center justify-center border",
              isOnline ? "bg-emerald-500/10 border-emerald-500/25 text-emerald-500" : "bg-amber-500/10 border-amber-500/25 text-amber-500"
            )}>
              {isOnline ? <Wifi size={16} /> : <WifiOff size={16} />}
            </div>
            <div>
              <h3 className="font-extrabold uppercase tracking-wider text-sm">Status de Conectividade</h3>
              <p className="text-[10px] font-bold uppercase tracking-wide text-zinc-500">
                {isOnline ? "Conectado à Internet" : "Modo Offline / Sem Conexão"}
              </p>
            </div>
          </div>
          <button 
            onClick={() => setIsDrawerOpen(false)}
            className="p-1.5 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-850 text-zinc-500 hover:text-zinc-900 dark:hover:text-white transition-colors"
          >
            <X size={18} />
          </button>
        </div>

        {/* Drawer Content */}
        <div className="flex-1 overflow-y-auto p-5 space-y-6">
          
          {/* Status Message */}
          <div className={cn(
            "p-4 rounded-2xl border text-xs leading-relaxed font-bold uppercase tracking-wide",
            isOnline 
              ? "bg-emerald-500/5 border-emerald-500/10 text-emerald-600 dark:text-emerald-400"
              : "bg-amber-500/5 border-amber-500/10 text-amber-600 dark:text-amber-400"
          )}>
            {isOnline ? (
              pendingCount > 0 
                ? "Conexão ativa! Existem rascunhos salvos no aparelho que estão aguardando para serem sincronizados."
                : "Sistema totalmente conectado e sincronizado com o banco de dados online."
            ) : (
              "Você está trabalhando de forma local (offline). Todas as fichas, assinaturas e lançamentos estão salvos no aparelho e serão sincronizados automaticamente assim que você tiver internet."
            )}
          </div>

          {/* Pending Sync Section */}
          <div className="space-y-3">
            <h4 className="text-[10px] font-black uppercase tracking-[0.2em] text-zinc-500 flex items-center justify-between">
              <span>Rascunhos Pendentes ({pendingCount})</span>
              <span className="font-mono text-zinc-400"> IndexedDB queue </span>
            </h4>

            {queueItems.length === 0 ? (
              <div className="text-center py-6 border border-dashed border-zinc-200 dark:border-zinc-800 rounded-2xl text-zinc-400 text-xs font-bold uppercase tracking-wide">
                Nenhum rascunho pendente
              </div>
            ) : (
              <div className="space-y-2 max-h-[260px] overflow-y-auto pr-1">
                {queueItems.map((item, idx) => (
                  <div 
                    key={item.id || idx}
                    className="p-3 border border-zinc-200 dark:border-zinc-850 rounded-xl bg-zinc-50/50 dark:bg-zinc-900/40 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className={cn("w-8 h-8 rounded-lg border flex items-center justify-center shrink-0", getEntityColor(item.entity))}>
                        {getEntityIcon(item.entity)}
                      </div>
                      <div className="min-w-0">
                        <p className="font-extrabold truncate text-zinc-850 dark:text-zinc-150">
                          {getEntityLabel(item.entity)}
                        </p>
                        <p className="text-[10px] text-zinc-500 truncate font-semibold uppercase">
                          {getActionLabel(item.action)} • {getItemDescription(item)}
                        </p>
                      </div>
                    </div>
                    <span className="text-[9px] font-black uppercase tracking-wider text-zinc-400 font-mono">
                      {new Date(item.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Falhas: o servidor recusou — continuam no aparelho e são reenviadas sozinhas */}
          {failedItems.length > 0 && (
            <div className="space-y-3">
              <h4 className="text-[10px] font-black uppercase tracking-[0.2em] text-red-500 flex items-center gap-1.5">
                <AlertTriangle size={12} /> Não subiram ({failedItems.length})
              </h4>
              <p className="text-[11px] text-zinc-500 leading-snug">
                Estes lançamentos estão guardados neste aparelho. O sistema tenta enviar de novo sozinho; se o erro persistir, avise o administrador (ele vê esta lista na aba Sincronização).
              </p>
              <div className="space-y-2 max-h-[260px] overflow-y-auto pr-1">
                {failedItems.map((item, idx) => (
                  <div key={item.id || idx} className="p-3 border border-red-500/20 rounded-xl bg-red-500/5 text-xs space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className="font-extrabold truncate text-zinc-850 dark:text-zinc-150">
                        {getEntityLabel(item.entity)} <span className="text-zinc-500 font-semibold">• {getActionLabel(item.action)}</span>
                      </p>
                      <span className="text-[9px] font-black text-zinc-400 font-mono shrink-0">
                        {new Date(item.timestamp).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}
                      </span>
                    </div>
                    {getItemDescription(item) && <p className="text-[10px] text-zinc-500 truncate font-semibold uppercase">{getItemDescription(item)}</p>}
                    {item.errorMessage && <p className="text-[10px] text-red-600 dark:text-red-400 font-semibold break-words">{item.errorMessage}</p>}
                    {item.id !== undefined && (
                      <div className="flex justify-end pt-1">
                        <button
                          type="button"
                          onClick={async () => {
                            if (!window.confirm("Descartar este lançamento? Ele será apagado deste aparelho e NÃO será enviado ao servidor.")) return;
                            await localDb.removeFromQueue(item.id as number);
                            window.dispatchEvent(new CustomEvent("offline-db-updated-sync_queue"));
                          }}
                          className="text-[10px] font-black uppercase tracking-wide text-zinc-500 hover:text-red-600 underline underline-offset-2"
                        >
                          Descartar
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Recently Synced Section */}
          <div className="space-y-3">
            <h4 className="text-[10px] font-black uppercase tracking-[0.2em] text-zinc-500">
              Sincronizados nesta sessão ({recentlySynced.length})
            </h4>

            {recentlySynced.length === 0 ? (
              <div className="text-center py-6 border border-dashed border-zinc-200 dark:border-zinc-800 rounded-2xl text-zinc-400 text-xs font-bold uppercase tracking-wide">
                Nenhum item sincronizado recentemente
              </div>
            ) : (
              <div className="space-y-2 max-h-[220px] overflow-y-auto pr-1">
                {recentlySynced.map((item, idx) => (
                  <div 
                    key={idx}
                    className="p-3 border border-emerald-500/10 dark:border-emerald-500/5 rounded-xl bg-emerald-500/5 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-8 h-8 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-emerald-500 flex items-center justify-center shrink-0">
                        <CheckCircle2 size={14} />
                      </div>
                      <div className="min-w-0">
                        <p className="font-extrabold truncate text-emerald-600 dark:text-emerald-400">
                          {getEntityLabel(item.entity)}
                        </p>
                        <p className="text-[10px] text-zinc-500 dark:text-zinc-400 truncate font-semibold uppercase">
                          {getActionLabel(item.action)} • {getItemDescription(item)}
                        </p>
                      </div>
                    </div>
                    <span className="text-[9px] font-black uppercase tracking-wider text-emerald-500/80 font-mono">
                      ok
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

        </div>

        {/* Drawer Footer */}
        <div className="p-5 border-t border-zinc-200 dark:border-zinc-800 shrink-0 bg-zinc-50 dark:bg-zinc-950/80 flex flex-col gap-3">
          {isOnline && (pendingCount > 0 || failedItems.length > 0) ? (
            <button
              onClick={async () => {
                try {
                  // Manual: reenvia inclusive o que falhou, sem esperar o tempo de espera.
                  const todos = await localDb.getAll<any>("sync_queue");
                  for (const it of todos.filter((x) => x.failed)) {
                    await localDb.put("sync_queue", { ...it, failed: false });
                  }
                  await updatePendingCount();
                  await triggerSync(true, true);
                  alert("Sincronização forçada iniciada!");
                } catch(e) {
                  alert("Erro ao tentar sincronizar.");
                }
              }}
              disabled={syncing}
              className="w-full py-3 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white font-extrabold uppercase tracking-wider text-xs rounded-xl shadow-lg hover:shadow-blue-500/25 active:scale-[0.98] transition-all flex items-center justify-center gap-2 disabled:opacity-50"
            >
              {syncing ? (
                <>
                  <RefreshCw size={14} className="animate-spin" />
                  Sincronizando...
                </>
              ) : (
                <>
                  <Send size={14} />
                  Sincronizar Agora
                </>
              )}
            </button>
          ) : (
            <button
              onClick={() => setIsDrawerOpen(false)}
              className="w-full py-3 bg-zinc-200 dark:bg-zinc-800 hover:bg-zinc-300 dark:hover:bg-zinc-700 text-zinc-800 dark:text-zinc-100 font-extrabold uppercase tracking-wider text-xs rounded-xl active:scale-[0.98] transition-all text-center"
            >
              Fechar Painel
            </button>
          )}
        </div>
      </div>
    </OfflineContext.Provider>
  );
}
