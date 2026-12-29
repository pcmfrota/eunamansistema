/**
 * ADAPTIVE OFFLINE ACTIONS LAYER FOR EUNAMAN SISTEMA
 * Orchestrates online/offline decision making and replays enqueued operations.
 */

import { SyncItem, deserializeToFormData, localDb } from "./offline-db";
import { 
  criarOrdemServico, 
  atualizarStatusOS, 
  atualizarOrdemServico, 
  excluirOrdemServico, 
  excluirOrdensMassivo, 
  importarOrdensServico,
  aprovarOrdemServico
} from "@/app/os/actions";

import {
  criarPreventiva,
  excluirPreventiva,
  atualizarPreventiva,
  atualizarHorimetroKm,
  importarPreventivas,
  registrarHorimetro
} from "@/app/preventivas/actions";

import {
  registrarInspecaoCompleta,
  atualizarInspecao, 
  excluirInspecao, 
  excluirInspecoesMassivo, 
  importarInspecoesPneus 
} from "@/app/pneus/actions";

import { 
  upsertBacklogItem, 
  deleteBacklogItems, 
  importarBacklog 
} from "@/app/backlog/actions";

import {
  criarFicha,
  fecharFicha,
  excluirFicha,
  adicionarLancamento,
  excluirLancamento,
  atualizarFicha,
  atualizarLancamento
} from "@/app/captacao/actions";

import {
  saveLavagem,
  deleteLavagem,
  validarLavagem
} from "@/app/lavagens/actions";

import {
  saveCalendario
} from "@/app/calendario/actions";

import {
  criarProgSemanal,
  atualizarProgSemanal,
  atualizarStatusProgSemanal,
  excluirProgSemanal
} from "@/app/programacao-preventiva/actions";

import {
  upsertTacografo,
  deleteTacografo,
  upsertCivCipp,
  deleteCivCipp,
  upsertLaudoEletro,
  deleteLaudoEletro,
  upsertLaudoImplemento,
  deleteLaudoImplemento
} from "@/app/documentos/actions";

import {
  upsertControladoriaFrota,
  excluirControladoriaFrota
} from "@/app/controladoria-frota/actions";

import {
  salvarChecklistFrota,
  excluirChecklistFrota
} from "@/app/checklist-frota/actions";

import {
  salvarLancamentoFiltroImplemento,
  excluirLancamentoFiltroImplemento
} from "@/app/controle-filtros/actions";

import { excluirBateria } from "@/app/controle-baterias/actions";
import { enviarBateria } from "@/lib/baterias-storage";

import {
  salvarFichaMaoObra,
  excluirFichaMaoObra,
  salvarApontamento,
  excluirApontamento
} from "@/app/mao-de-obra/actions";

import {
  registrarFichaLubrificacao,
  atualizarFichaLubrificacao,
  excluirFichaLubrificacao
} from "@/app/lubrificacao/actions";

import {
  abrirOuCriarFicha,
  atualizarCabecalhoFicha,
  atualizarFichaInsumo,
  salvarLinhaAbastecimento,
  excluirLinhaAbastecimento,
  finalizarFicha,
  criarMaquinaAdHoc
} from "@/app/insumos/actions";

import {
  criarRecargaFinalizada
} from "@/app/insumos/recargaActions";

import {
  salvarAfiacao,
  atualizarAfiacao,
  deletarAfiacao,
  salvarAuxiliarAfiacao,
  excluirAuxiliarAfiacao
} from "@/app/afiacao/actions";

import {
  upsertCusto,
  deleteCusto,
  upsertFornecedor,
  deleteFornecedor
} from "@/app/custos/actions";

import {
  criarEquipamento,
  salvarVeiculoCompleto,
  excluirEquipamento,
  excluirEquipamentosMassivo
} from "@/app/base-frotas/actions";

// Mapa em memória para associar números de OS temporários criados offline com os reais criados no servidor
const tempToRealOSMap: Record<string, string> = {};

// Mapa em memória para associar ids temporários de fichas de Insumos criadas offline com
// os ids reais gerados pelo servidor — necessário porque linhas/cabeçalho/fechamento
// enfileirados depois na mesma ficha referenciam esse id antes dele existir de verdade.
const tempToRealFichaMap: Record<string, string> = {};

// Mesmo esquema pro backlog: id "temp_..." de item criado offline → id real gerado no sync.
// Também em localStorage porque a fila pode ser processada em outra sessão da página.
const tempToRealBacklogMap: Record<string, string> = {};

function registrarBacklogIdReal(tempId: string, realId: string) {
  tempToRealBacklogMap[tempId] = realId;
  try {
    if (typeof window !== "undefined") localStorage.setItem(`sync_backlog_map_${tempId}`, realId);
  } catch {}
}

function resolveBacklogId(id: string): string {
  if (!id || !id.startsWith("temp_")) return id;
  const mapeado = tempToRealBacklogMap[id] || (typeof window !== "undefined" ? localStorage.getItem(`sync_backlog_map_${id}`) : null);
  return mapeado || id;
}

// Captação: ficha/lançamento criados offline recebem um id provisório no aparelho. Depois do
// envio, o servidor devolve o id real; lançamentos, edições e fechamento enfileirados depois
// usam o provisório e precisam ser traduzidos (antes falhavam por chave estrangeira e o
// lançamento se perdia).
function registrarIdRealCaptacao(tipo: "ficha" | "lanc", tempId: string, realId: string) {
  try {
    if (typeof window !== "undefined") localStorage.setItem(`sync_captacao_${tipo}_map_${tempId}`, realId);
  } catch {}
}

function resolveIdCaptacao(tipo: "ficha" | "lanc", id: any): any {
  if (typeof id !== "string" || !id) return id;
  try {
    const mapeado = typeof window !== "undefined" ? localStorage.getItem(`sync_captacao_${tipo}_map_${id}`) : null;
    return mapeado || id;
  } catch {
    return id;
  }
}

function resolveFichaIdInsumos(id: string): string {
  if (!id || !id.startsWith("temp_")) return id;
  const mapeado = tempToRealFichaMap[id] || (typeof window !== "undefined" ? localStorage.getItem(`sync_ficha_insumos_map_${id}`) : null);
  return mapeado || id;
}

// --- 1. REPLAY ENGINE (Chamado pelo OfflineProvider) ---
export async function replaySyncItem(item: SyncItem): Promise<{ success: boolean; error?: string; retryable?: boolean }> {
  const { entity, action, payload } = item;
  
  try {
    console.log(`[Sync Engine] Reexecutando ${entity}:${action}...`);

    if (entity === "os") {
      if (action === "create") {
        const tempNum = payload.temp_numero_os; // Recupera o número temporário, se houver
        const formData = deserializeToFormData(payload);
        const res = await criarOrdemServico(formData);
        if (res && "error" in res) throw new Error(res.error);
        
        // Mapeia o número temporário para o real retornado pelo Supabase
        if (tempNum && res && (res as any).numero_os) {
          const realNum = (res as any).numero_os;
          tempToRealOSMap[tempNum] = realNum;
          if (typeof window !== "undefined") {
            localStorage.setItem(`sync_os_map_${tempNum}`, realNum);
          }
        }
      } else if (action === "update") {
        const { id, ...data } = payload;
        const formData = deserializeToFormData(data);
        const res = await atualizarOrdemServico(id, formData);
        if (res && "error" in res) throw new Error(res.error);
      } else if (action === "update_status") {
        const { id, status } = payload;
        const res = await atualizarStatusOS(id, status);
        if (res && "error" in res) throw new Error(res.error);
      } else if (action === "approve") {
        const { id, etapa } = payload;
        const res = await aprovarOrdemServico(id, etapa);
        if (res && "error" in res) throw new Error(res.error);
      } else if (action === "delete") {
        const res = await excluirOrdemServico(payload);
        if (res && "error" in res) throw new Error(res.error);
      } else if (action === "bulk_delete") {
        const res = await excluirOrdensMassivo(payload);
        if (res && "error" in res) throw new Error(res.error);
      } else if (action === "import") {
        const res = await importarOrdensServico(payload);
        if (res && "error" in res) throw new Error(res.error);
      }
    } 
    
    else if (entity === "preventiva") {
      if (action === "create") {
        const formData = deserializeToFormData(payload);
        const res = await criarPreventiva(formData);
        if (res && "error" in res) throw new Error(res.error);
      } else if (action === "delete") {
        const res = await excluirPreventiva(payload);
        if (res && "error" in res) throw new Error(res.error);
      } else if (action === "update") {
        const { id, ...data } = payload;
        const res = await atualizarPreventiva(id, data);
        if (res && "error" in res) throw new Error(res.error);
      } else if (action === "atualizar_horimetro_km") {
        // Leitura do modal "Atualizar Horímetro e KM" feita offline.
        const { id, ...dados } = payload;
        const res = await atualizarHorimetroKm(id, dados);
        if (res && "error" in res) throw new Error(res.error);
      } else if (action === "import") {
        const res = await importarPreventivas(payload);
        if (res && "error" in res) throw new Error(res.error);
      }
    } 
    
    else if (entity === "horimetro") {
      if (action === "register") {
        const formData = deserializeToFormData(payload);
        const res = await registrarHorimetro(formData);
        if (res && "error" in res) throw new Error(res.error);
      }
    } 
    
    else if (entity === "pneu") {
      if (action === "create") {
        const formData = deserializeToFormData(payload);
        const res = await registrarInspecaoCompleta(formData);
        if (res && "error" in res) throw new Error(res.error);
      } else if (action === "update") {
        const { id, ...data } = payload;
        const formData = deserializeToFormData(data);
        const res = await atualizarInspecao(id, formData);
        if (res && "error" in res) throw new Error(res.error);
      } else if (action === "delete") {
        const res = await excluirInspecao(payload);
        if (res && "error" in res) throw new Error(res.error);
      } else if (action === "bulk_delete") {
        const res = await excluirInspecoesMassivo(payload);
        if (res && "error" in res) throw new Error(res.error);
      } else if (action === "import") {
        const res = await importarInspecoesPneus(payload);
        if (res && "error" in res) throw new Error(res.error);
      }
    } 
    
    else if (entity === "backlog") {
      if (action === "create" || action === "update") {
        // Se a OS associada for temporária, remapeia para o número real gerado no sync
        const tempOS = payload.os;
        if (tempOS && tempOS.startsWith("OS-OFF-")) {
          const realOSNum = tempToRealOSMap[tempOS] || (typeof window !== "undefined" ? localStorage.getItem(`sync_os_map_${tempOS}`) : null);
          if (realOSNum) {
            payload.os = realOSNum;
          }
        }
        // Item criado offline e editado/concluído offline ANTES de sincronizar: a edição foi
        // enfileirada com o id "temp_...". Se já sabemos o id real (o create veio antes na
        // fila), vira edição do registro real — senão o upsert descartava o temp_ e
        // inseria um SEGUNDO registro no banco.
        const idOriginal = payload?.id;
        if (idOriginal && String(idOriginal).startsWith("temp_")) {
          const idReal = resolveBacklogId(String(idOriginal));
          if (idReal !== idOriginal) payload.id = idReal;
        }
        const res = await upsertBacklogItem(payload);
        if (res && "error" in res) throw new Error(res.error);
        const real = Array.isArray((res as any)?.data) ? (res as any).data[0] : (res as any)?.data;
        // Criado offline: o banco gerou um id novo (o "temp_..." é descartado no upsert).
        // Guarda temp→real pras próximas ações da fila e troca a cópia local — senão o item
        // aparece DUAS vezes neste aparelho e as contagens do painel ficam alternando entre
        // o valor certo e o inflado.
        if (idOriginal && String(idOriginal).startsWith("temp_")) {
          if (real?.id) registrarBacklogIdReal(String(idOriginal), String(real.id));
          try {
            await localDb.delete("backlog", idOriginal);
            if (real?.id) await localDb.put("backlog", real);
            if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("offline-db-updated-backlog"));
          } catch (e) {
            console.warn("[Sync] Falha ao trocar cópia temporária do backlog:", e);
          }
        }
      } else if (action === "delete") {
        // Exclusão offline de item criado offline: troca temp_ pelo id real; um temp_ que
        // nunca chegou ao banco não tem o que excluir (e quebraria a coluna uuid).
        const ids = (Array.isArray(payload) ? payload : [payload])
          .map((id: any) => resolveBacklogId(String(id)))
          .filter((id: string) => !id.startsWith("temp_"));
        if (ids.length > 0) {
          const res = await deleteBacklogItems(ids);
          if (res && "error" in res) throw new Error(res.error);
        }
      } else if (action === "import") {
        const res = await importarBacklog(payload);
        if (res && "error" in res) throw new Error(res.error);
      }
    }
    
    else if (entity === "colaborador") {
      if (action === "create") {
        const { createClient } = await import("@/utils/supabase/client");
        const supabase = createClient();
        // Antes só o nome subia (matrícula/tipo/status criados offline se perdiam).
        const { error } = await supabase.from('colaboradores').insert({
          id: payload.id.startsWith('temp_') ? undefined : payload.id,
          nome: payload.nome,
          matricula: payload.matricula?.trim() || null,
          tipo: payload.tipo || 'MECÂNICO',
          cargo: payload.cargo || null,
          departamento: payload.departamento || null,
          local: payload.local || null,
          status: payload.status || 'Ativo',
          data_admissao: payload.data_admissao || null,
        });
        if (error) throw new Error(error.message);
      } else if (action === "update") {
        const { createClient } = await import("@/utils/supabase/client");
        const supabase = createClient();
        const { id, ...campos } = payload;
        const { error } = await supabase.from('colaboradores').update(campos).eq('id', id);
        if (error) throw new Error(error.message);
      } else if (action === "delete") {
        const { createClient } = await import("@/utils/supabase/client");
        const supabase = createClient();
        const { error } = await supabase.from('colaboradores').delete().eq('id', payload.id);
        if (error) throw new Error(error.message);
      }
    }
    
    else if (entity === "captacao") {
      if (action === "create") {
        const { _temp_id, ...dadosFicha } = payload || {};
        const res = await criarFicha(dadosFicha);
        if (res && "error" in res) {
          // Reenvio depois de um envio que chegou ao servidor (ou ficha já criada em outro
          // aparelho para a mesma placa/período): associa o provisório à ficha existente em vez
          // de perder os lançamentos que dependem dela.
          if (_temp_id && /já existe uma ficha/i.test(String(res.error))) {
            const { createClient } = await import("@/utils/supabase/client");
            const { data: existente } = await createClient()
              .from("fichas_captacao")
              .select("id")
              .eq("placa", dadosFicha.placa)
              .eq("mes", dadosFicha.mes)
              .eq("ano", dadosFicha.ano)
              .limit(1)
              .maybeSingle();
            if (!existente?.id) throw new Error(res.error);
            registrarIdRealCaptacao("ficha", _temp_id, existente.id);
          } else {
            throw new Error(res.error);
          }
        } else if (_temp_id && (res as any)?.data?.id) {
          registrarIdRealCaptacao("ficha", _temp_id, (res as any).data.id);
        }
      } else if (action === "update") {
        const { id, ...updates } = payload;
        const res = await atualizarFicha(resolveIdCaptacao("ficha", id), updates);
        if (res && "error" in res) throw new Error(res.error);
      } else if (action === "close") {
        const res = await fecharFicha(resolveIdCaptacao("ficha", payload.id));
        if (res && "error" in res) throw new Error(res.error);
      } else if (action === "delete") {
        const res = await excluirFicha(resolveIdCaptacao("ficha", payload.id));
        if (res && "error" in res) throw new Error(res.error);
      } else if (action === "add_lancamento") {
        const { _temp_id, ...dadosLanc } = payload || {};
        const res = await adicionarLancamento({ ...dadosLanc, ficha_id: resolveIdCaptacao("ficha", dadosLanc.ficha_id) });
        if (res && "error" in res) throw new Error(res.error);
        if (_temp_id && (res as any)?.data?.id) registrarIdRealCaptacao("lanc", _temp_id, (res as any).data.id);
      } else if (action === "update_lancamento") {
        const { id, ...updates } = payload;
        if (updates.ficha_id) updates.ficha_id = resolveIdCaptacao("ficha", updates.ficha_id);
        const res = await atualizarLancamento(resolveIdCaptacao("lanc", id), updates);
        if (res && "error" in res) throw new Error(res.error);
      } else if (action === "delete_lancamento") {
        const res = await excluirLancamento(resolveIdCaptacao("lanc", payload.id));
        if (res && "error" in res) throw new Error(res.error);
      }
    }

    else if (entity === "lavagem") {
      if (action === "create" || action === "update") {
        // Lançamentos enfileirados antes da correção do id (o cliente gerava um "temp_..."
        // em vez de um UUID de verdade) ficam presos aqui pra sempre — o Postgres rejeita
        // esse id na coluna uuid. Remove o id inválido pra cair num insert normal (deixa o
        // banco gerar um novo), mesmo tratamento já usado pra colaborador logo acima.
        const payloadCorrigido = payload?.id && String(payload.id).startsWith("temp_")
          ? { ...payload, id: undefined }
          : payload;
        const formData = deserializeToFormData(payloadCorrigido);
        const res = await saveLavagem(formData);
        if (res && !res.success) throw new Error(res.error);
      } else if (action === "delete") {
        const res = await deleteLavagem(payload.id);
        if (res && !res.success) throw new Error(res.error);
      } else if (action === "validate") {
        const res = await validarLavagem(payload.id);
        if (res && !res.success) throw new Error(res.error);
      }
    }

    else if (entity === "calendario") {
      if (action === "save_calendario") {
        await saveCalendario(payload);
      }
    }

    else if (entity === "prev_prog_semanal") {
      if (action === "create") {
        const res = await criarProgSemanal(payload);
        if (res && "error" in res) throw new Error(res.error);
      } else if (action === "update") {
        const res = await atualizarProgSemanal(payload.id, payload.data);
        if (res && "error" in res) throw new Error(res.error);
      } else if (action === "update_status_prog_semanal") {
        const res = await atualizarStatusProgSemanal(payload.id, payload.status, payload.extras);
        if (res && "error" in res) throw new Error(res.error);
      } else if (action === "delete") {
        const res = await excluirProgSemanal(payload.id);
        if (res && "error" in res) throw new Error(res.error);
      }
    }
    else if (entity === "docs_tacografo") {
      if (action === "create" || action === "update") {
        const formData = deserializeToFormData(payload);
        const res = await upsertTacografo(formData);
        if (res && "error" in res) throw new Error(res.error);
      } else if (action === "delete") {
        const res = await deleteTacografo(payload.id);
        if (res && "error" in res) throw new Error(res.error);
      }
    }
    else if (entity === "docs_civ_cipp") {
      if (action === "create" || action === "update") {
        const formData = deserializeToFormData(payload);
        const res = await upsertCivCipp(formData);
        if (res && "error" in res) throw new Error(res.error);
      } else if (action === "delete") {
        const res = await deleteCivCipp(payload.id);
        if (res && "error" in res) throw new Error(res.error);
      }
    }
    else if (entity === "docs_laudo_eletromecanico") {
      if (action === "create" || action === "update") {
        const formData = deserializeToFormData(payload);
        const res = await upsertLaudoEletro(formData);
        if (res && "error" in res) throw new Error(res.error);
      } else if (action === "delete") {
        const res = await deleteLaudoEletro(payload.id);
        if (res && "error" in res) throw new Error(res.error);
      }
    }
    else if (entity === "docs_laudo_implemento") {
      if (action === "create" || action === "update") {
        const formData = deserializeToFormData(payload);
        const res = await upsertLaudoImplemento(formData);
        if (res && "error" in res) throw new Error(res.error);
      } else if (action === "delete") {
        const res = await deleteLaudoImplemento(payload.id);
        if (res && "error" in res) throw new Error(res.error);
      }
    }
    else if (entity === "controladoria_frota") {
      if (action === "create" || action === "update") {
        const formData = deserializeToFormData(payload);
        const res = await upsertControladoriaFrota(formData);
        if (res && "error" in res) throw new Error(res.error);
      } else if (action === "delete") {
        const res = await excluirControladoriaFrota(payload.id);
        if (res && "error" in res) throw new Error(res.error);
      }
    }
    else if (entity === "checklist_frota") {
      if (action === "create") {
        const res = await salvarChecklistFrota(payload);
        if (res && "error" in res) throw new Error(res.error);
      } else if (action === "delete") {
        const res = await excluirChecklistFrota(payload.id);
        if (res && "error" in res) throw new Error(res.error);
      }
    }
    else if (entity === "controle_baterias") {
      // Mesmo id do aparelho: reenvio vira edição do mesmo registro, nunca duplica.
      if (action === "create" || action === "update") {
        const res = await enviarBateria(payload);
        if (res && "error" in res) throw new Error(res.error);
      } else if (action === "delete") {
        const res = await excluirBateria(payload.id);
        if (res && "error" in res) throw new Error(res.error);
      }
    }
    else if (entity === "controle_filtros_implemento") {
      if (action === "create") {
        const res = await salvarLancamentoFiltroImplemento(payload);
        if (res && "error" in res) throw new Error(res.error);
      } else if (action === "delete") {
        const res = await excluirLancamentoFiltroImplemento(payload.id);
        if (res && "error" in res) throw new Error(res.error);
      }
    }
    else if (entity === "ficha_mao_obra") {
      if (action === "create" || action === "update" || action === "close") {
        const res = await salvarFichaMaoObra(payload);
        if (res && "error" in res) throw new Error(res.error);
      } else if (action === "delete") {
        const res = await excluirFichaMaoObra(payload.id);
        if (res && "error" in res) throw new Error(res.error);
      }
    }
    else if (entity === "apontamento_mao_obra") {
      if (action === "create" || action === "update") {
        const res = await salvarApontamento(payload);
        if (res && "error" in res) throw new Error(res.error);
      } else if (action === "delete") {
        const res = await excluirApontamento(payload.id);
        if (res && "error" in res) throw new Error(res.error);
      }
    }

    else if (entity === "ficha_lubrificacao" || entity === "lubrificacao") {
      if (action === "create") {
        const res = await registrarFichaLubrificacao(payload);
        if (res && "error" in res) throw new Error(res.error);
      } else if (action === "update") {
        const { id, ...updates } = payload;
        const res = await atualizarFichaLubrificacao(id || payload.id, updates);
        if (res && "error" in res) throw new Error(res.error);
      } else if (action === "delete") {
        const res = await excluirFichaLubrificacao(payload.id || payload);
        if (res && "error" in res) throw new Error(res.error);
      }
    }

    else if (entity === "insumos_fichas_abastecimento") {
      if (action === "abrir_ficha") {
        const { tempId, equipamentoId } = payload;
        const res = await abrirOuCriarFicha(equipamentoId);
        if (res.error || !res.ficha) throw new Error(res.error || "Falha ao abrir ficha de abastecimento.");
        const realId = res.ficha.ficha.id;
        tempToRealFichaMap[tempId] = realId;
        if (typeof window !== "undefined") localStorage.setItem(`sync_ficha_insumos_map_${tempId}`, realId);
      } else if (action === "atualizar_cabecalho") {
        const fichaId = resolveFichaIdInsumos(payload.fichaId);
        const res = await atualizarCabecalhoFicha(fichaId, payload.patch);
        if (res && "error" in res) throw new Error(res.error);
      } else if (action === "atualizar_insumo") {
        const fichaId = resolveFichaIdInsumos(payload.fichaId);
        const res = await atualizarFichaInsumo(fichaId, payload.insumoTipo, payload.patch);
        if (res && "error" in res) throw new Error(res.error);
      } else if (action === "finalizar") {
        const fichaId = resolveFichaIdInsumos(payload.fichaId);
        const res = await finalizarFicha(fichaId, payload.fechamento);
        if (res && "error" in res) throw new Error(res.error);
      }
    }

    else if (entity === "insumos_abastecimento_linhas") {
      const fichaId = resolveFichaIdInsumos(payload.fichaId);
      if (action === "salvar_linha") {
        const linha = { ...payload.linha };
        // Linha criada offline tem id temporário: remove pra cair num insert normal,
        // deixando o Postgres gerar o uuid real (nada mais referencia o id de uma linha).
        if (typeof linha.id === "string" && linha.id.startsWith("temp_")) delete linha.id;
        const res = await salvarLinhaAbastecimento(fichaId, linha);
        if (res && "error" in res) throw new Error(res.error);
      } else if (action === "excluir_linha") {
        const res = await excluirLinhaAbastecimento(payload.linhaId, fichaId);
        if (res && "error" in res) throw new Error(res.error);
      }
    }

    else if (entity === "insumos_fichas_recarga") {
      // Assinatura já vem como data URL inline (SignaturePad não faz upload pra Storage,
      // só devolve o PNG em base64 — ver components/SignaturePad.tsx), então o payload
      // inteiro pode ir direto pra action real sem nenhuma resolução de mídia antes.
      if (action === "create") {
        const res = await criarRecargaFinalizada(payload);
        if (res && "error" in res) throw new Error(res.error);
      }
    }

    else if (entity === "insumos_maquina_adhoc") {
      if (action === "create") {
        let fotoUrl = payload.fotoUrl;
        if (payload.localFotoId) {
          const foto = await localDb.get<any>("fotos_queue", payload.localFotoId);
          if (!foto?.remoteUrl) return { success: false, error: "Foto da máquina ainda não sincronizada.", retryable: true };
          fotoUrl = foto.remoteUrl;
        }
        const res = await criarMaquinaAdHoc(payload.codigo, payload.moduloId, fotoUrl);
        if (res && "error" in res) throw new Error(res.error);
      }
    }

    else if (entity === "afiacao") {
      if (action === "create") {
        const res = await salvarAfiacao(payload);
        if (res && !res.success) throw new Error(res.error);
      } else if (action === "update") {
        const { id, ...data } = payload;
        const res = await atualizarAfiacao(id, data);
        if (res && !res.success) throw new Error(res.error);
      } else if (action === "delete") {
        const res = await deletarAfiacao(payload.id ?? payload);
        if (res && !res.success) throw new Error(res.error);
      }
    }

    else if (entity === "aux_afiacao") {
      if (action === "create" || action === "update") {
        const res = await salvarAuxiliarAfiacao(
          payload.category,
          payload.value,
          payload.modulo,
          payload.metadata,
          payload.id
        );
        if (res && !res.success) throw new Error(res.error);
      } else if (action === "delete") {
        const res = await excluirAuxiliarAfiacao(payload.id ?? payload);
        if (res && !res.success) throw new Error(res.error);
      }
    }

    else if (entity === "equipamentos") {
      if (action === "create") {
        const formData = deserializeToFormData(payload);
        const res = await criarEquipamento(formData);
        if (res && "error" in res) throw new Error(res.error);
      } else if (action === "update") {
        const { id, ...data } = payload;
        const res = await salvarVeiculoCompleto(id, data);
        if (res && "error" in res) throw new Error(res.error);
      } else if (action === "delete") {
        const res = await excluirEquipamento(payload.id ?? payload);
        if (res && "error" in res) throw new Error(res.error);
      } else if (action === "bulk_delete") {
        const res = await excluirEquipamentosMassivo(payload);
        if (res && "error" in res) throw new Error(res.error);
      }
    }

    // Custos e fornecedores: a tela de Custos enfileira estes itens offline, mas não havia
    // tratamento aqui e o item caía no "return success" do fim, sendo removido da fila sem
    // nunca chegar ao servidor (o lançamento sumia em silêncio).
    else if (entity === "custos_manutencao" || entity === "custos_fornecedores") {
      const ehCusto = entity === "custos_manutencao";
      if (action === "create" || action === "update") {
        const { _temp_id, ...campos } = payload || {};
        // Prefixos das cópias provisórias criadas offline (CustoModal/FornecedorModal):
        // um id desses nunca existiu no servidor, então vira insert.
        if (typeof campos.id === "string" && /^(custo_|fornecedor_|temp_)/.test(campos.id)) delete campos.id;
        const formData = deserializeToFormData(campos);
        const res = ehCusto ? await upsertCusto(formData) : await upsertFornecedor(formData);
        if (res && "error" in res && res.error) throw new Error(res.error);
        if (action === "create" && typeof _temp_id === "string") {
          try { await localDb.delete(entity, _temp_id); } catch {}
        }
      } else if (action === "delete") {
        const id = payload?.id ?? payload;
        // Cópia provisória que nunca foi ao servidor: nada para excluir lá.
        if (typeof id === "string" && /^(custo_|fornecedor_|temp_)/.test(id)) return { success: true };
        const res = ehCusto ? await deleteCusto(id) : await deleteFornecedor(id);
        if (res && "error" in res && res.error) throw new Error(res.error);
      } else {
        return { success: false, error: `Ação desconhecida: ${entity}:${action}`, retryable: false };
      }
    }

    else {
      // Entidade sem tratamento: antes retornava sucesso e o item era descartado da fila sem
      // ser enviado. Agora fica registrado como falha (não reenviável) para aparecer na
      // central de sincronização em vez de sumir.
      console.error(`[Sync Engine] Entidade sem replay: ${entity}:${action}`);
      return { success: false, error: `Tipo de registro sem envio configurado: ${entity}`, retryable: false };
    }

    return { success: true };
  } catch (err: any) {
    console.error(`[Sync Engine] Falha grave no replay ${entity}:${action}:`, err);
    const retryable = isRetryableError(err);
    return { success: false, error: err.message || String(err), retryable };
  }
}

function isRetryableError(error: any): boolean {
  if (!error) return false;
  const msg = String(error.message || error || "").toLowerCase();
  
  const nonRetryableKeywords = [
    "zod",
    "validation",
    "obrigatório",
    "required",
    "violates",
    "duplicate key",
    "not-null",
    "foreign key",
    "permission",
    "not authorized",
    "row-level security",
    "rls",
    "negada",
    "inválido",
    "invalid",
    "forbidden",
    "bad request",
    "null value",
    "apenas administradores",
    "pode cadastrar",
    "profiles_pkey",
    "unique_violation"
  ];
  
  for (const keyword of nonRetryableKeywords) {
    if (msg.includes(keyword)) {
      return false;
    }
  }
  
  return true;
}
