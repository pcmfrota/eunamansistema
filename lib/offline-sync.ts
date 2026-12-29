import { createClient } from "@/utils/supabase/client";
import { localDb } from "./offline-db";
import { buscarTodasPaginas } from "./buscar-todas-paginas";

async function safeSyncStore(
  storeName: string,
  serverItems: any[],
  idField: string = "id"
): Promise<void> {
  const localItems = await localDb.getAll(storeName);
  const serverIds = new Set(serverItems.map(item => item[idField]));

  // Registros com envio ainda na fila deste aparelho (edição, exclusão ou criação com id
  // definitivo): a versão do servidor está desatualizada em relação à do aparelho. Sem esta
  // proteção, a atualização em segundo plano sobrescrevia a edição feita offline (a tela
  // mostrava o valor antigo) ou trazia de volta um registro excluído antes do envio.
  const idsComEnvioPendente = new Set<string>();
  try {
    const fila = await localDb.getAll<any>("sync_queue");
    for (const q of fila) {
      const pl = q?.payload;
      if (typeof pl === "string") idsComEnvioPendente.add(pl);
      else if (pl && typeof pl === "object") {
        if (pl.id) idsComEnvioPendente.add(String(pl.id));
        if (pl.id_cliente) idsComEnvioPendente.add(String(pl.id_cliente));
        if (pl.linha?.id) idsComEnvioPendente.add(String(pl.linha.id));
        if (pl.linhaId) idsComEnvioPendente.add(String(pl.linhaId));
        if (q?.entity === "insumos_fichas_abastecimento" && pl.fichaId) idsComEnvioPendente.add(String(pl.fichaId));
      }
    }
  } catch {}
  const doServidor = idsComEnvioPendente.size > 0
    ? serverItems.filter((item) => !idsComEnvioPendente.has(String(item[idField])))
    : serverItems;

  // 1. Salva ou atualiza os itens que vieram do servidor no IndexedDB
  if (doServidor.length > 0) {
    await localDb.saveMany(storeName, doServidor);
  }

  // Backlog: uma cópia "pendente" só é pendente de verdade enquanto ainda existe na fila de
  // sincronização. Depois de sincronizada, o servidor já tem o registro (com id novo) e a
  // cópia temporária virou órfã — ficava aqui pra sempre, duplicando itens e inflando as
  // contagens do painel só nos aparelhos onde o lançamento foi feito offline.
  let idsNaFila: Set<string> | null = null;
  if (storeName === "backlog") {
    try {
      const fila = await localDb.getAll<any>("sync_queue");
      idsNaFila = new Set(
        fila.filter((q) => q?.entity === "backlog" && q?.payload?.id).map((q) => String(q.payload.id))
      );
    } catch {
      idsNaFila = null; // sem conseguir ler a fila, mantém o comportamento conservador
    }
  }

  // OS criada offline: mesma lógica do Backlog. A cópia provisória (OS-OFF-xxxx / temp_...)
  // só continua pendente enquanto o "create" dela existe na fila (inclusive se falhou — aí
  // fica pra tentar de novo). Depois de enviada, o servidor já tem a OS com o número real e a
  // cópia provisória ficava pra sempre no aparelho, contando como "não sincronizada".
  // O site (app/os/NovoModal.tsx) não grava temp_numero_os no payload: se houver qualquer
  // create de OS sem esse campo na fila, não dá pra saber qual é qual e nada é apagado.
  let tempOSNaFila: { nums: Set<string>; ambiguo: boolean } | null = null;
  if (storeName === "ordens_servico") {
    try {
      const fila = await localDb.getAll<any>("sync_queue");
      const creates = fila.filter((q) => q?.entity === "os" && q?.action === "create");
      tempOSNaFila = {
        nums: new Set(creates.map((q) => q?.payload?.temp_numero_os).filter(Boolean).map(String)),
        ambiguo: creates.some((q) => !q?.payload?.temp_numero_os),
      };
    } catch {
      tempOSNaFila = null;
    }
  }

  // Boletim de Pneus: mesma ideia. A cópia "temp_pneu_..." só é pendente enquanto o
  // "create" dela está na fila (inclusive com falha — aí continua aguardando reenvio). Depois
  // de enviada, o servidor tem a inspeção com id novo e a cópia ficava aparecendo como
  // "(Offline)" pra sempre. Creates antigos não guardavam o _temp_id: com algum deles na
  // fila não dá pra saber qual cópia é de qual, então nada é apagado até a fila esvaziar.
  let tempPneuNaFila: { ids: Set<string>; ambiguo: boolean } | null = null;
  if (storeName === "pneus_inspecao") {
    try {
      const fila = await localDb.getAll<any>("sync_queue");
      const creates = fila.filter((q) => q?.entity === "pneu" && q?.action === "create");
      tempPneuNaFila = {
        ids: new Set(creates.map((q) => q?.payload?._temp_id).filter(Boolean).map(String)),
        ambiguo: creates.some((q) => !q?.payload?._temp_id),
      };
    } catch {
      tempPneuNaFila = null;
    }
  }

  // 2. Filtra itens locais para deletar: aqueles que não estão no servidor,
  // mas que NÃO sejam rascunhos ou registros criados offline pendentes de sync.
  const toDelete = localItems.filter((item: any) => {
    if (idsComEnvioPendente.has(String(item[idField]))) return false;
    if (tempPneuNaFila && !serverIds.has(item[idField]) && String(item[idField]).startsWith("temp_pneu_")) {
      if (tempPneuNaFila.ambiguo) return false;
      return !tempPneuNaFila.ids.has(String(item[idField]));
    }
    if (idsNaFila && !serverIds.has(item[idField]) && (item._isPendingSync || String(item[idField]).startsWith("temp_"))) {
      return !idsNaFila.has(String(item[idField]));
    }
    const isPending = item._isPendingSync ||
                      String(item[idField]).startsWith("temp_") ||
                      String(item[idField]).startsWith("os_draft_") || 
                      item.draftData;
                      
    const isTempOS = storeName === "ordens_servico" && 
                     (String(item.numero_os).startsWith("OS-OFF-") || String(item.numero_os).startsWith("temp_"));

    // Só apaga quando há prova de que foi enviada (o replay grava sync_os_map_<provisório> com o
    // número real). Sem essa prova, a cópia fica e aparece na central de sincronização do app.
    if (isTempOS && tempOSNaFila && !tempOSNaFila.ambiguo && !serverIds.has(item[idField])) {
      if (tempOSNaFila.nums.has(String(item.numero_os))) return false;
      try {
        return typeof window !== "undefined" && !!localStorage.getItem(`sync_os_map_${item.numero_os}`);
      } catch {
        return false;
      }
    }

    return !serverIds.has(item[idField]) && !isPending && !isTempOS;
  });

  if (toDelete.length > 0) {
    await localDb.deleteMany(storeName, toDelete.map((item: any) => item[idField]));
  }
}

// Registro de promessas de sincronização ativas por tabela para evitar concorrência
const activeSyncs: Record<string, Promise<void> | null> = {};

// Mapeamento de nomes de tabelas para seus respectivos ID do IndexedDB se for diferente
const storeNames: Record<string, string> = {
  inspecoes_pneus: "pneus_inspecao",
};

// Funções de busca individuais por tabela
const syncTasks: Record<
  string,
  (supabase: any) => Promise<{ data: any[] | null; error: any }>
> = {
  equipamentos: (supabase) =>
    supabase
      .from("equipamentos")
      .select("id, placa, modelo, modulo, area, tipo, categoria, status, created_at, deleted_at, deposito_suzano, numero_tanques_diesel, capacidade_tanque_litros")
      .is("deleted_at", null),

  escala_frota: (supabase) =>
    supabase.from("escala_frota").select("*"),

  calendario_suzano: (supabase) =>
    supabase
      .from("calendario_suzano")
      .select("*")
      .order("ano", { ascending: true })
      .order("mes", { ascending: true }),

  // Fotos (foto_horimetro, foto_km, fotos) e assinatura_mecanico ficam de fora de
  // propósito — são base64 e essa sincronização roda no boot de TODO carregamento do
  // app, pra TODAS as OS. Isso sozinho estava consumindo uma fatia enorme da cota de
  // saída (egress) do Supabase. Quem abre a ficha de uma OS específica busca essas fotos
  // à parte (ver app/os/actions.ts).
  ordens_servico: (supabase) =>
    supabase
      .from("ordens_servico")
      .select(`
        id, numero_os, placa, modulo, status, data_abertura, data_fechamento,
        horas_manutencao, descricao, horimetro, km,
        operacao_tipo, local, classe, tipo_manutencao,
        foi_enviado_reserva, motivo, sistema, sub_sistema, componente,
        observacoes, horario_parada, equipamento_id, qual_reserva, horas_reserva_chegou,
        mecanicos,
        aprovado, created_by, created_by_nome, aprovado_por, aprovado_por_nome, aprovado_em,
        aprovado_pcm, aprovado_pcm_por_nome, aprovado_pcm_em,
        aprovado_supervisor, aprovado_supervisor_por_nome, aprovado_supervisor_em,
        equipamento:equipamento_id (placa, modulo)
      `)
      .not("equipamento_id", "is", null)
      .order("data_abertura", { ascending: false }),

  preventivas: (supabase) =>
    supabase
      .from("preventivas")
      .select("*, equipamentos(placa, modelo, tipo, categoria, modulo)")
      .order("data_atualizacao", { ascending: false })
      .limit(1000),

  inspecoes_pneus: (supabase) =>
    supabase
      .from("inspecoes_pneus")
      .select(`
        id, equipamento_id, data_inspecao, km_atual, condicao, observacoes, created_at,
        de, dd, tei, tee, tdi, tde, tei1, tee1, tdi1, tde1, estepe,
        de_s1, de_s3, dd_s1, dd_s3, tei_s1, tei_s3, tee_s1, tee_s3, tdi_s1, tdi_s3, tde_s1, tde_s3,
        tei1_s1, tei1_s3, tee1_s1, tee1_s3, tdi1_s1, tdi1_s3, tde1_s1, tde1_s3, estepe_s1, estepe_s3,
        registrado_por, registrado_por_nome,
        equipamentos(placa, tipo, modulo, categoria)
      `)
      .order("data_inspecao", { ascending: false })
      .order("created_at", { ascending: false }),

  backlog: (supabase) =>
    supabase
      .from("backlog")
      .select("*")
      .order("created_at", { ascending: false }),

  catalogo_manutencao: (supabase) =>
    supabase.from("catalogo_manutencao").select("*").order("sistema_codigo"),

  aux_config: (supabase) =>
    supabase.from("aux_config").select("*"),

  colaboradores: (supabase) =>
    supabase.from("colaboradores").select("*").order("nome"),

  // assinatura_supervisor fica de fora — base64 sem limite de linhas. Quem abre uma ficha
  // específica busca essa coluna à parte (ver obterImagensFichaCaptacao em app/captacao/actions.ts).
  fichas_captacao: (supabase) =>
    supabase
      .from("fichas_captacao")
      .select("id, ano, mes, placa, motorista, processo, nucleo, supervisor_suzano, codigo, revisao, status, criado_por, created_at, filial_id, reaberta_em")
      .order("created_at", { ascending: false }),

  // foto_ponto fica de fora pelo mesmo motivo (ver obterFotosLancamentosCaptacao). Sem
  // limite nenhum antes — adicionado como prevenção (tabela de lançamentos só cresce).
  lancamentos_captacao: (supabase) =>
    supabase.from("lancamentos_captacao").select("id, ficha_id, data, id_ponto, hora_inicial, hora_final, volume_captado, fazenda_captada, up_captacao, atividade, fazenda_atividade, up_atividade, created_at").order("created_at", { ascending: false }).limit(3000),

  // Fotos/assinatura (imagem_1/2/3_url, imagem_horimetro_url, assinatura_url) ficam de
  // fora — base64 sem limite de linhas, rodando no boot de TODO carregamento do app. Quem
  // abre uma lavagem específica busca essas colunas à parte (ver getLavagemImagens em
  // app/lavagens/actions.ts). Limite de linhas adicionado como prevenção (registro diário).
  lavagens: (supabase) =>
    supabase.from("lavagens").select("id, placa, data, colaborador, horimetro, km, status, lavagem_realizada, observacoes, itens_lavados, tipo_frota, created_at, validated_at, registrado_por, registrado_por_nome").order("created_at", { ascending: false }).limit(1000),

  prev_prog_semanal: (supabase) =>
    supabase.from("prev_prog_semanal").select("*"),

  docs_tacografo: (supabase) =>
    supabase.from("docs_tacografo").select("*"),

  docs_civ_cipp: (supabase) =>
    supabase.from("docs_civ_cipp").select("*"),

  docs_laudo_eletromecanico: (supabase) =>
    supabase.from("docs_laudo_eletromecanico").select("*"),

  docs_laudo_implemento: (supabase) =>
    supabase.from("docs_laudo_implemento").select("*"),

  docs_crlve_pesados: (supabase) =>
    supabase.from("docs_crlve_pesados").select("*"),

  docs_crlve_leve: (supabase) =>
    supabase.from("docs_crlve_leve").select("*"),

  checklists_mecanicos: (supabase) =>
    supabase.from("checklists_mecanicos").select("*").order("criado_em", { ascending: false }).limit(500),

  fichas_mao_obra: (supabase) =>
    supabase.from("fichas_mao_obra").select("*").order("created_at", { ascending: false }).limit(1000),

  apontamentos_mao_obra: (supabase) =>
    supabase.from("apontamentos_mao_obra").select("*").order("criado_em", { ascending: false }).limit(2000),

  mao_obra_catalogos: (supabase) =>
    supabase.from("mao_obra_catalogos").select("*").eq("ativo", true).order("ordem"),

  mao_obra_apontamentos_catalogo: (supabase) =>
    supabase.from("mao_obra_apontamentos_catalogo").select("*").eq("ativo", true).order("codigo"),

  // fotos_antes/fotos_depois/assinatura_mecanico/assinatura_lider ficam de fora — mesmo
  // motivo das outras tabelas acima (base64, assinatura_mecanico é NOT NULL em toda linha).
  // Essa tarefa ficou de fora da correção original por engano; corrigida agora, igual ao
  // que já foi feito em src/services/LubrificacaoService.ts.
  fichas_lubrificacao: (supabase) =>
    supabase.from("fichas_lubrificacao").select("id, data_registro, hora_inicio, hora_fim, equipamento_id, placa, modulo, local_servico, cliente, horimetro_inicio, horimetro_fim, mecanico_responsavel, ajudante, checklist_lubrificacao, checklist_geral, calibragem, reapertos, gps_lat, gps_lng, observacoes, status, filial_id, created_at, updated_at, deleted_at, equipamento:equipamentos(placa, modulo, tipo)").is("deleted_at", null).order("data_registro", { ascending: false }).limit(500),

  horimetros: (supabase) =>
    supabase.from("horimetros").select("*, equipamentos(placa, modelo)").order("data_referencia", { ascending: false }).order("created_at", { ascending: false }).limit(3000),

  afiacao: (supabase) =>
    supabase.from("afiacao").select("*").order("created_at", { ascending: false }).limit(500),

  aux_afiacao: (supabase) =>
    supabase.from("aux_afiacao").select("*").order("value", { ascending: true }),

  historico_exclusoes: (supabase) =>
    supabase.from("historico_exclusoes").select("*").order("excluido_em", { ascending: false }).limit(1000),

  profiles: (supabase) =>
    supabase.from("profiles").select("*").order("full_name"),

  role_permissions: (supabase) =>
    supabase.from("role_permissions").select("*"),

  user_module_permissions: (supabase) =>
    supabase.from("user_module_permissions").select("*"),

  filiais: (supabase) =>
    supabase.from("filiais").select("id, nome, ativo").order("id"),

  custos_manutencao: (supabase) =>
    supabase.from("custos_manutencao").select("*").order("data", { ascending: false }),

  custos_fornecedores: (supabase) =>
    supabase.from("custos_fornecedores").select("*").order("nome_fantasia", { ascending: true }),

  custos_parcelas: (supabase) =>
    supabase.from("custos_parcelas").select("*").order("mes_vencimento", { ascending: true }).limit(1000),

  // Controle de Insumos (fichas de abastecimento/recarga dos comboios) — reserva de
  // referência pro fluxo de campo funcionar o dia inteiro sem sinal (ver lib/offline-db.ts).
  insumos_fichas_abastecimento: (supabase) =>
    supabase.from("insumos_fichas_abastecimento").select("*").order("data", { ascending: false }).limit(500),

  insumos_ficha_insumos: (supabase) =>
    supabase.from("insumos_ficha_insumos").select("*").order("created_at", { ascending: false }).limit(3000),

  insumos_abastecimento_linhas: (supabase) =>
    supabase.from("insumos_abastecimento_linhas").select("*").order("created_at", { ascending: false }).limit(3000),

  insumos_fichas_recarga: (supabase) =>
    supabase.from("insumos_fichas_recarga").select("*").order("data", { ascending: false }).limit(500),

  insumos_recarga_itens: (supabase) =>
    supabase.from("insumos_recarga_itens").select("*").order("created_at", { ascending: false }).limit(2000),

  insumos_materiais: (supabase) =>
    supabase.from("insumos_materiais").select("*"),

  insumos_modulos: (supabase) =>
    supabase.from("insumos_modulos").select("*"),

  insumos_impedimentos: (supabase) =>
    supabase.from("insumos_impedimentos").select("*"),

  insumos_maquinas_suzano: (supabase) =>
    supabase.from("insumos_maquinas_suzano").select("*"),

  insumos_skid_movimentos: (supabase) =>
    supabase.from("insumos_skid_movimentos").select("*").order("created_at", { ascending: false }).limit(2000),

  controladoria_frota: (supabase) =>
    supabase.from("controladoria_frota").select("*").order("nome", { ascending: true }),

  // `fotos`/`fotos_gerais` ficam de fora — são a maior fatia de base64 deste módulo e não
  // têm texto misturado. `avarias`/`assinaturas` ficam (guardam descrição/nome junto com a
  // foto no mesmo jsonb — excluir perderia texto, e o volume é bem menor).
  checklist_frota: (supabase) =>
    supabase.from("checklist_frota").select("id, tipo_checklist, empresa, placa, nucleo, mes, turno, marca_modelo, motorista, matricula_motorista, km, data_checklist, respostas, pendencias_adicionais, executante_nome, executante_mt, supervisor_nome, supervisor_mt, status, criado_por, criado_por_nome, filial_id, created_at, frota, horimetro, registradora_diesel, registradora_insumo, saldo_tanque, local, hora, mecanico, matricula_mecanico, responsavel_recebe, observacoes_gerais, frota_tipo, resultado, avarias, assinaturas").order("created_at", { ascending: false }).limit(500),

  // `evidencias` (fotos em base64) é a própria razão de ser da listagem (mostrada direto
  // na tabela, sem tela de detalhe) — não dá pra excluir a coluna sem perder a feature.
  // Mitigação possível sem redesenhar a tela: limite bem mais baixo (era 1000, custo de
  // banda escala direto com quantidade de linhas × fotos por linha).
  controle_filtros_implemento: (supabase) =>
    supabase.from("controle_filtros_implemento").select("*").order("data_troca", { ascending: false }).limit(150),

  // Sem base64 na tabela (o certificado fica no Storage) — dá pra trazer tudo.
  controle_baterias: (supabase) =>
    supabase.from("controle_baterias").select("*").order("data_vencimento_garantia", { ascending: true }).limit(5000),
};

// ─── Paginação ────────────────────────────────────────────────────────────────
// O PostgREST do Supabase devolve no máximo 1000 linhas por requisição (max_rows), mesmo
// com .limit() maior. Como o safeSyncStore apaga do aparelho o que não veio do servidor,
// tabelas acima de 1000 linhas (OS, backlog, custos) perdiam registros localmente e os
// painéis contavam a menos. Agora cada tabela é buscada em páginas de 1000 até acabar ou
// até o teto abaixo. Se QUALQUER página falhar, nada é gravado (evita apagar dados locais
// com uma lista incompleta).
const PAGINA = 1000;

// Teto de linhas por tabela (o mesmo .limit() que já existia, para não aumentar o tráfego).
// Tabela fora do mapa = sem teto (busca tudo). OS, backlog e custos ficam sem teto de
// propósito: os painéis offline calculam indicadores sobre elas.
const TETO_LINHAS: Record<string, number> = {
  preventivas: 1000,
  lancamentos_captacao: 3000,
  lavagens: 1000,
  checklists_mecanicos: 500,
  fichas_mao_obra: 1000,
  apontamentos_mao_obra: 2000,
  fichas_lubrificacao: 500,
  horimetros: 3000,
  afiacao: 500,
  historico_exclusoes: 1000,
  custos_parcelas: 1000,
  insumos_fichas_abastecimento: 500,
  insumos_ficha_insumos: 3000,
  insumos_abastecimento_linhas: 3000,
  insumos_fichas_recarga: 500,
  insumos_recarga_itens: 2000,
  insumos_skid_movimentos: 2000,
  checklist_frota: 500,
  controle_filtros_implemento: 150,
  controle_baterias: 5000,
};

// Tabelas sem coluna "id" (não dá para desempatar a ordenação entre páginas): uma requisição só.
const SEM_PAGINACAO = new Set(["role_permissions", "aux_config"]);

async function buscarPaginado(
  name: string,
  fetchFn: (supabase: any) => any,
  supabase: any
): Promise<{ data: any[] | null; error: any }> {
  if (SEM_PAGINACAO.has(name)) return fetchFn(supabase);
  return buscarTodasPaginas(() => fetchFn(supabase), { pagina: PAGINA, teto: TETO_LINHAS[name] ?? Infinity });
}

/**
 * Sincroniza apenas as tabelas selecionadas de forma paralela com limite de concorrência.
 */
export async function syncTables(tableNames: string[], maxConcurrency = 4): Promise<boolean> {
  if (typeof window === "undefined") return false;

  if (!navigator.onLine) {
    console.log("[Sync Engine] Dispositivo offline. Sincronização seletiva abortada.");
    return false;
  }

  const supabase = createClient();
  console.log(`[Sync Engine] Sincronizando tabelas: ${tableNames.join(", ")}...`);

  let success = false;

  const executeSyncForTable = async (name: string) => {
    const fetchFn = syncTasks[name];
    if (!fetchFn) {
      console.warn(`[Sync Engine] Tabela desconhecida para sincronização: ${name}`);
      return;
    }

    // Se já houver um sync ativo para esta tabela específica, aguarda ele terminar
    // e então dispara uma nova busca. Isso evita reaproveitar dados desatualizados:
    // se um registro foi salvo enquanto o sync anterior ainda buscava dados antigos,
    // reutilizar aquela promessa sobrescreveria a edição recente com o valor antigo.
    const previousSync = activeSyncs[name] || Promise.resolve();

    const currentSync = previousSync.then(async () => {
      try {
        console.log(`[Sync Engine] Buscando dados da tabela: ${name}...`);
        const { data, error } = await buscarPaginado(name, fetchFn, supabase);
        if (error) throw error;

        if (data) {
          const storeName = storeNames[name] || name;
          await safeSyncStore(storeName, data, "id");
          console.log(`[Sync Engine] Tabela ${name} sincronizada com sucesso! (${data.length} itens)`);
          success = true;
        }
      } catch (err: any) {
        console.error(`[Sync Engine] Falha ao sincronizar tabela ${name}:`, err?.message || err);
      }
    }).finally(() => {
      if (activeSyncs[name] === currentSync) activeSyncs[name] = null;
    });

    activeSyncs[name] = currentSync;
    return currentSync;
  };

  // Executa em lotes controlados para evitar estourar o limite de conexões paralelas HTTP do navegador
  for (let i = 0; i < tableNames.length; i += maxConcurrency) {
    const batch = tableNames.slice(i, i + maxConcurrency);
    await Promise.all(batch.map(name => executeSyncForTable(name)));
  }

  return success;
}

/**
 * Sincroniza todas as tabelas (mantém retrocompatibilidade)
 */
export async function syncAllTables(): Promise<boolean> {
  const allTables = Object.keys(syncTasks);
  return syncTables(allTables);
}
