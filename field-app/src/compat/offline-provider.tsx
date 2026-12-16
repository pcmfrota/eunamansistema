"use client";

import React, { createContext, useContext, useState, useEffect, useRef } from "react";
import { localDb, SyncItem } from "@/lib/offline-db";
import { comTravaDaFila, reativarFalhasVencidas, reportarFilaDoAparelho } from "@/lib/sync-relatorio";
import { ehErroDeRede } from "../lib/errosSync";

// Enquanto houver algo na fila, tenta de novo sozinho a cada minuto; itens recusados pelo
// servidor voltam pra fila depois de um tempo de espera crescente (ver reativarFalhasVencidas).
const INTERVALO_RETENTATIVA_MS = 60 * 1000;
// Erro "temporário" que não é de conexão e se repete no mesmo item: depois disso o item vai pra
// falhas (com reativação automática espaçada) e o resto da fila segue.
const MAX_FALHAS_SEGUIDAS = 3;

// Fase 3: este provider voltou a ser só estado/contexto — a UI fixa (pill +
// drawer) que vivia aqui foi extraída pra field-app/src/ui/primitives/OfflineSyncSheet.tsx
// (OfflineStatusBadge, âncorado na AppBar). queueItems/recentlySynced/showSyncSuccess
// são expostos no contexto pra essa UI renderizar sem duplicar a lógica de sync.
interface OfflineContextType {
  isOnline: boolean;
  pendingCount: number;
  syncing: boolean;
  triggerSync: () => Promise<void>;
  queueItems: SyncItem[];
  recentlySynced: any[];
  showSyncSuccess: boolean;
  /** Itens que o servidor recusou (erro permanente) — saem da fila normal, mas ficam aqui pra revisar. */
  failedItems: (SyncItem & { errorMessage?: string; failedAt?: number })[];
  /** Último envio/atualização completa bem-sucedida (ms). */
  lastSyncAt: number | null;
  /** Último erro temporário (rede/servidor) que interrompeu o envio. */
  lastError: string | null;
  retryFailed: (id?: number) => Promise<void>;
  discardItem: (id: number) => Promise<void>;
}

const CHAVE_ULTIMA_SYNC = "eunaman_ultima_sincronizacao";
const lerUltimaSync = () => {
  try {
    const v = Number(localStorage.getItem(CHAVE_ULTIMA_SYNC));
    return v > 0 ? v : null;
  } catch {
    return null;
  }
};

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
  const [failedItems, setFailedItems] = useState<OfflineContextType["failedItems"]>([]);
  const [lastSyncAt, setLastSyncAt] = useState<number | null>(() => lerUltimaSync());
  const [lastError, setLastError] = useState<string | null>(null);
  const marcarSincronizado = () => {
    const agora = Date.now();
    setLastSyncAt(agora);
    setLastError(null);
    try {
      localStorage.setItem(CHAVE_ULTIMA_SYNC, String(agora));
    } catch {}
  };

  // --- 1. Verificador de Conectividade Ativa (Ping Real) ---
  const checkConnectivity = async (): Promise<boolean> => {
    if (typeof window === "undefined") return false;

    // Fast check: if browser says we're offline, we're offline.
    if (!navigator.onLine) return false;

    try {
      // Sem /api/ping aqui (não existe servidor no app de campo) — faz um HEAD direto na
      // raiz REST do próprio Supabase. Qualquer resposta HTTP (mesmo um erro 401 por
      // faltar a API key no header, que não mandamos de propósito) já prova que a rede
      // está de pé; só uma falha de fetch (DNS/timeout/offline de verdade) indica que
      // não há conexão real — por isso não checamos response.ok aqui.
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 5000);

      const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string;
      await fetch(`${supabaseUrl}/rest/v1/`, {
        method: "HEAD",
        cache: "no-store",
        signal: controller.signal
      });
      clearTimeout(timeoutId);

      return true;
    } catch (err) {
      console.warn("[Connectivity Check] Falha ao conectar:", err);
      return false;
    }
  };

  const updateNetworkStatus = async () => {
    const activeOnline = await checkConnectivity();
    setIsOnline(activeOnline);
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
      setIsOnline(false);
    };

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);

    // Intervalo de segurança estendido para 30 segundos
    const interval = setInterval(updateNetworkStatus, 30000);

    return () => {
      window.removeEventListener("online", updateNetworkStatus);
      window.removeEventListener("offline", updateNetworkStatus);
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
      setFailedItems(todos.filter((i) => i.failed).sort((a, b) => b.timestamp - a.timestamp));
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
  // syncingRef (não só o state "syncing") trava a reentrância de verdade: o app tem DOIS
  // gatilhos independentes de reconexão (o efeito isOnline+pendingCount abaixo E o callback
  // nativo onNetworkSync do Android), e os dois podem disparar quase ao mesmo tempo quando
  // o avião desliga. Checar só o state "syncing" tem uma corrida (setState é assíncrono —
  // as duas chamadas podem ler "syncing = false" antes de qualquer uma setar true), e isso
  // JÁ causou duplicata real num teste (mesma inspeção de pneu sincronizada 2x). O ref é
  // síncrono: a segunda chamada vê true imediatamente e desiste, sem corrida.
  const syncingRef = useRef(false);
  const triggerSync = async (forceOnline = false) => {
    if (syncingRef.current || (!isOnline && !forceOnline)) return;
    syncingRef.current = true;

    try {
      const queue = await localDb.getQueue();
      if (queue.length === 0) {
        // Fila vazia, apenas roda sync em background se estiver online
        setSyncing(true);
        const { syncAllTables } = await import("@/lib/offline-sync");
        await syncAllTables();
        marcarSincronizado();
        window.dispatchEvent(new CustomEvent("offline-sync-completed"));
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
      // Cópia local (field-app/src/compat/offline-actions.ts) — só os módulos já
      // portados, não o arquivo real (que importa Server Actions de todo o sistema).
      const { replaySyncItem } = await import("./offline-actions");

      await comTravaDaFila(async () => {
      for (const itemDaLista of queue) {
        // Confere na hora de enviar: se outra rotina já mandou (saiu da fila) ou recusou, pula.
        // E usa a versão ATUAL do item: a tela pode ter juntado uma edição nele (ex.: OS criada
        // offline editada antes de subir) depois que esta lista foi lida.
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
              // Erro que não é de conexão (servidor respondeu com algo inesperado). Conta as
              // tentativas: depois de algumas, o item sai do caminho (fica em "falhas", com nova
              // tentativa automática mais tarde) pra não travar o envio de todo o resto.
              const seguidas = Number((item as any).falhasSeguidas || 0) + 1;
              setLastError(errorMsg);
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
              setLastError(errorMsg);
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
        setShowSyncSuccess(true);
        setTimeout(() => setShowSyncSuccess(false), 4000);
        
        // Atualiza banco local com dados frescos do Supabase
        const { syncAllTables } = await import("@/lib/offline-sync");
        await syncAllTables();
        marcarSincronizado();
        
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

  // Volta um item recusado (ou todos) pra fila normal e tenta enviar de novo.
  const retryFailed = async (id?: number) => {
    const todos = await localDb.getAll<any>("sync_queue");
    for (const item of todos.filter((i) => i.failed && (id === undefined || i.id === id))) {
      const { failed, errorMessage, failedAt, ...limpo } = item;
      await localDb.put("sync_queue", limpo);
    }
    await updatePendingCount();
    if (isOnline) await triggerSync();
  };

  // Descarta um item da fila. Se era a criação de uma OS offline, apaga também a cópia
  // provisória (OS-OFF-xxxx) do aparelho — senão ela ficaria marcada como pendente pra sempre.
  const discardItem = async (id: number) => {
    const item = (await localDb.getAll<any>("sync_queue")).find((i) => i.id === id);
    await localDb.removeFromQueue(id);
    if (item?.entity === "os" && item?.action === "create" && item?.payload?.temp_numero_os) {
      const locais = await localDb.getAll<any>("ordens_servico");
      const temps = locais.filter((o) => o.numero_os === item.payload.temp_numero_os);
      for (const o of temps) await localDb.delete("ordens_servico", o.id);
      window.dispatchEvent(new CustomEvent("offline-db-updated-ordens_servico"));
    }
    await updatePendingCount();
  };

  // Dispara sincronização automática se houver conexão e itens na fila
  useEffect(() => {
    if (isOnline && pendingCount > 0 && !syncing) {
      triggerSync();
    }
  }, [isOnline, pendingCount]);

  // Sincronização PRIORITÁRIA e imediata (sem o delay de 1.5s do boot sync completo logo
  // abaixo) das tabelas de referência que praticamente todo módulo depende pra funcionar
  // (placa e colaborador/mecânico em seletores de Backlog, O.S., Pneus, Captação etc.).
  // Sem isso, um usuário que loga com sinal e entra em modo avião rápido demais (relatado
  // de verdade: foi exatamente o que aconteceu, testando O.S. offline) podia nunca chegar
  // a sincronizar "colaboradores" — o boot sync completo (syncAllTables, dezenas de
  // tabelas do sistema inteiro) é importante mas não tem pressa nenhuma pra terminar;
  // estas duas tabelas pequenas e universais sim.
  const priorityRefSyncRef = useRef(false);
  useEffect(() => {
    if (!isOnline || priorityRefSyncRef.current) return;
    priorityRefSyncRef.current = true;
    (async () => {
      try {
        const { syncTables } = await import("@/lib/offline-sync");
        await syncTables(["colaboradores", "equipamentos"]);
        window.dispatchEvent(new CustomEvent("offline-sync-completed"));
      } catch (err) {
        console.warn("[OfflineProvider] Falha na sincronização prioritária de referência:", err);
      } finally {
        priorityRefSyncRef.current = false;
      }
    })();
  }, [isOnline]);

  // Boot Sync proativo diferido ao iniciar online ou reatar conexão (1.5s de delay para não concorrer com a página atual)
  useEffect(() => {
    if (isOnline && !syncing) {
      const timerId = setTimeout(async () => {
        try {
          console.log("[OfflineProvider] Executando boot sync diferido em background...");
          const { syncAllTables } = await import("@/lib/offline-sync");
          await syncAllTables();
          if ((await localDb.getQueue()).length === 0) marcarSincronizado();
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

  // Retentativa contínua: a cada minuto com internet, reativa falhas vencidas e reenvia a fila.
  useEffect(() => {
    const tick = async () => {
      if (!isOnline) return;
      await reativarFalhasVencidas();
      const fila = await localDb.getQueue().catch(() => []);
      if (fila.length > 0) await triggerSyncRef.current();
    };
    const inicial = setTimeout(tick, 5000);
    const intervalo = setInterval(tick, INTERVALO_RETENTATIVA_MS);
    return () => { clearTimeout(inicial); clearInterval(intervalo); };
  }, [isOnline]);

  // Publica o resumo da fila deste celular na Central de Sincronização do site.
  useEffect(() => {
    if (!isOnline) return;
    const t = setTimeout(() => {
      void reportarFilaDoAparelho({ plataforma: "app", online: true, ultimaSincronizacaoEm: lastSyncAt });
    }, 2000);
    return () => clearTimeout(t);
  }, [isOnline, pendingCount, failedItems.length, syncing, lastSyncAt]);
  useEffect(() => {
    const i = setInterval(() => {
      if (isOnline) void reportarFilaDoAparelho({ plataforma: "app", online: true, ultimaSincronizacaoEm: lastSyncAt });
    }, 5 * 60 * 1000);
    return () => clearInterval(i);
  }, [isOnline, lastSyncAt]);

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

  return (
    <OfflineContext.Provider
      value={{ isOnline, pendingCount, syncing, triggerSync, queueItems, recentlySynced, showSyncSuccess, failedItems, lastSyncAt, lastError, retryFailed, discardItem }}
    >
      {children}
    </OfflineContext.Provider>
  );
}
