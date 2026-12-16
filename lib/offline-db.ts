/**
 * CLIENT-SIDE INDEXEDDB DATABASE WRAPPER FOR EUNAMAN SISTEMA
 * Native promise-based wrapper for local caching and synchronization queues.
 */

export interface SyncItem {
  id?: number;
  entity: 'os' | 'preventiva' | 'horimetro' | 'pneu' | 'backlog' | 'colaborador' | 'captacao' | 'lavagem' | 'calendario' | 'prev_prog_semanal' | 'docs_tacografo' | 'docs_civ_cipp' | 'docs_laudo_eletromecanico' | 'docs_laudo_implemento' | 'docs_crlve_pesados' | 'docs_crlve_leve' | 'checklists_mecanicos' | 'ficha_mao_obra' | 'apontamento_mao_obra' | 'ficha_lubrificacao' | 'lubrificacao' | 'custos_manutencao' | 'custos_fornecedores' | 'custos_parcelas' | 'insumos_fichas_abastecimento' | 'insumos_abastecimento_linhas' | 'insumos_fichas_recarga' | 'insumos_recarga_itens' | 'insumos_materiais' | 'insumos_modulos' | 'insumos_maquina_adhoc' | 'afiacao' | 'aux_afiacao' | 'equipamentos' | 'controladoria_frota' | 'checklist_frota' | 'controle_filtros_implemento' | 'controle_baterias' | 'inspecao_frota_mec';
  // 'update_lancamento'/'approve' faltavam aqui mesmo já sendo tratados em
  // lib/offline-actions.ts — gap de tipo pré-existente (nunca dava erro porque o build do
  // Next.js tolera erro de tipo; CaptacaoClient.tsx tinha o bug de usar 'update' em vez de
  // 'update_lancamento' pra editar lançamento, corrigido só no field-app — ver o comentário
  // lá). 'approve' é usado pela aprovação de OS, tanto aqui quanto no app principal.
  action: 'create' | 'update' | 'delete' | 'bulk_delete' | 'import' | 'update_status' | 'approve' | 'register' | 'close' | 'add_lancamento' | 'update_lancamento' | 'delete_lancamento' | 'validate' | 'save_calendario' | 'update_status_prog_semanal' | 'abrir_ficha' | 'atualizar_cabecalho' | 'atualizar_insumo' | 'salvar_linha' | 'excluir_linha' | 'finalizar' | 'atualizar_horimetro_km';
  payload: any;
  timestamp: number;
}

export class OfflineDB {
  private dbName = 'eunaman_local_db';
  private dbVersion = 37;
  private db: IDBDatabase | null = null;

  private setupObjectStores(db: IDBDatabase) {
    // Autenticação Persistente e Sessão Local
    if (!db.objectStoreNames.contains('auth_session')) db.createObjectStore('auth_session', { keyPath: 'id' });
    if (!db.objectStoreNames.contains('user_profile')) db.createObjectStore('user_profile', { keyPath: 'id' });
    if (!db.objectStoreNames.contains('filiais')) db.createObjectStore('filiais', { keyPath: 'id' });
    if (!db.objectStoreNames.contains('modulos')) db.createObjectStore('modulos', { keyPath: 'id' });

    // Mídia & Fotos Offline
    if (!db.objectStoreNames.contains('fotos_queue')) db.createObjectStore('fotos_queue', { keyPath: 'id' });
    if (!db.objectStoreNames.contains('signatures_queue')) db.createObjectStore('signatures_queue', { keyPath: 'id' });

    // Tabelas de Entidades (Cache Local)
    if (!db.objectStoreNames.contains('ordens_servico')) db.createObjectStore('ordens_servico', { keyPath: 'id' });
    if (!db.objectStoreNames.contains('preventivas')) db.createObjectStore('preventivas', { keyPath: 'id' });
    if (!db.objectStoreNames.contains('horimetros')) db.createObjectStore('horimetros', { keyPath: 'id' });
    if (!db.objectStoreNames.contains('pneus_inspecao')) db.createObjectStore('pneus_inspecao', { keyPath: 'id' });
    if (!db.objectStoreNames.contains('backlog')) db.createObjectStore('backlog', { keyPath: 'id' });

    // Tabelas de Cache de Seleção / Auxiliares
    if (!db.objectStoreNames.contains('equipamentos')) db.createObjectStore('equipamentos', { keyPath: 'id' });
    if (!db.objectStoreNames.contains('catalogo_manutencao')) db.createObjectStore('catalogo_manutencao', { keyPath: 'id' });
    if (db.objectStoreNames.contains('id')) db.deleteObjectStore('id');
    if (!db.objectStoreNames.contains('calendario_suzano')) db.createObjectStore('calendario_suzano', { keyPath: 'id' });
    if (!db.objectStoreNames.contains('aux_config')) db.createObjectStore('aux_config', { keyPath: 'id' });
    if (!db.objectStoreNames.contains('colaboradores')) db.createObjectStore('colaboradores', { keyPath: 'id' });

    // Fila de Sincronização
    if (!db.objectStoreNames.contains('sync_queue')) db.createObjectStore('sync_queue', { keyPath: 'id', autoIncrement: true });

    // Captação de Água
    if (!db.objectStoreNames.contains('fichas_captacao')) db.createObjectStore('fichas_captacao', { keyPath: 'id' });
    if (!db.objectStoreNames.contains('lancamentos_captacao')) db.createObjectStore('lancamentos_captacao', { keyPath: 'id' });

    // Escala de Frotas
    if (!db.objectStoreNames.contains('escala_frota')) db.createObjectStore('escala_frota', { keyPath: 'id' });

    // Lavagens
    if (!db.objectStoreNames.contains('lavagens')) db.createObjectStore('lavagens', { keyPath: 'id' });

    // Programação Preventiva
    if (!db.objectStoreNames.contains('prev_prog_semanal')) db.createObjectStore('prev_prog_semanal', { keyPath: 'id' });

    // Controle Financeiro de Manutenção
    if (!db.objectStoreNames.contains('custos_manutencao')) db.createObjectStore('custos_manutencao', { keyPath: 'id' });
    if (!db.objectStoreNames.contains('custos_fornecedores')) db.createObjectStore('custos_fornecedores', { keyPath: 'id' });
    if (!db.objectStoreNames.contains('custos_parcelas')) db.createObjectStore('custos_parcelas', { keyPath: 'id' });

    // Documentos
    if (!db.objectStoreNames.contains('docs_tacografo')) db.createObjectStore('docs_tacografo', { keyPath: 'id' });
    if (!db.objectStoreNames.contains('docs_civ_cipp')) db.createObjectStore('docs_civ_cipp', { keyPath: 'id' });
    if (!db.objectStoreNames.contains('docs_laudo_eletromecanico')) db.createObjectStore('docs_laudo_eletromecanico', { keyPath: 'id' });
    if (!db.objectStoreNames.contains('docs_laudo_implemento')) db.createObjectStore('docs_laudo_implemento', { keyPath: 'id' });
    if (!db.objectStoreNames.contains('docs_crlve_pesados')) db.createObjectStore('docs_crlve_pesados', { keyPath: 'id' });
    if (!db.objectStoreNames.contains('docs_crlve_leve')) db.createObjectStore('docs_crlve_leve', { keyPath: 'id' });

    // Checklists Mecânicos
    if (!db.objectStoreNames.contains('checklists_mecanicos')) db.createObjectStore('checklists_mecanicos', { keyPath: 'id' });

    // Fichas Diárias de Mão de Obra (jornada) e seus apontamentos individuais (histórico/auditoria)
    if (!db.objectStoreNames.contains('fichas_mao_obra')) db.createObjectStore('fichas_mao_obra', { keyPath: 'id' });
    if (!db.objectStoreNames.contains('apontamentos_mao_obra')) db.createObjectStore('apontamentos_mao_obra', { keyPath: 'id' });
    if (!db.objectStoreNames.contains('mao_obra_catalogos')) db.createObjectStore('mao_obra_catalogos', { keyPath: 'id' });
    if (!db.objectStoreNames.contains('mao_obra_apontamentos_catalogo')) db.createObjectStore('mao_obra_apontamentos_catalogo', { keyPath: 'id' });

    // Lubrificação
    if (!db.objectStoreNames.contains('fichas_lubrificacao')) db.createObjectStore('fichas_lubrificacao', { keyPath: 'id' });

    // Afiação
    if (!db.objectStoreNames.contains('afiacao')) db.createObjectStore('afiacao', { keyPath: 'id' });
    if (!db.objectStoreNames.contains('aux_afiacao')) db.createObjectStore('aux_afiacao', { keyPath: 'id' });

    // Histórico de Exclusões (auditoria, somente leitura)
    if (!db.objectStoreNames.contains('historico_exclusoes')) db.createObjectStore('historico_exclusoes', { keyPath: 'id' });

    // Admin de Usuários — lista completa de perfis e permissões por cargo
    // (não confundir com 'user_profile', que guarda só o perfil do usuário logado)
    if (!db.objectStoreNames.contains('profiles')) db.createObjectStore('profiles', { keyPath: 'id' });
    if (!db.objectStoreNames.contains('role_permissions')) db.createObjectStore('role_permissions', { keyPath: 'role' });
    // Permissões por usuário individual (substitui role_permissions como fonte de
    // autorização real — role_permissions virou só um preset ao criar usuário novo).
    if (!db.objectStoreNames.contains('user_module_permissions')) db.createObjectStore('user_module_permissions', { keyPath: 'id' });

    // Controle de Insumos (fichas de abastecimento/recarga dos comboios)
    if (!db.objectStoreNames.contains('insumos_fichas_abastecimento')) db.createObjectStore('insumos_fichas_abastecimento', { keyPath: 'id' });
    if (!db.objectStoreNames.contains('insumos_abastecimento_linhas')) db.createObjectStore('insumos_abastecimento_linhas', { keyPath: 'id' });
    if (!db.objectStoreNames.contains('insumos_fichas_recarga')) db.createObjectStore('insumos_fichas_recarga', { keyPath: 'id' });
    if (!db.objectStoreNames.contains('insumos_recarga_itens')) db.createObjectStore('insumos_recarga_itens', { keyPath: 'id' });
    if (!db.objectStoreNames.contains('insumos_materiais')) db.createObjectStore('insumos_materiais', { keyPath: 'id' });
    if (!db.objectStoreNames.contains('insumos_modulos')) db.createObjectStore('insumos_modulos', { keyPath: 'id' });
    // Saldo/restou por insumo de cada ficha — necessário offline pra saber o estoque
    // atual do comboio sem depender de uma consulta ao servidor.
    if (!db.objectStoreNames.contains('insumos_ficha_insumos')) db.createObjectStore('insumos_ficha_insumos', { keyPath: 'id' });
    if (!db.objectStoreNames.contains('insumos_impedimentos')) db.createObjectStore('insumos_impedimentos', { keyPath: 'id' });
    if (!db.objectStoreNames.contains('insumos_maquinas_suzano')) db.createObjectStore('insumos_maquinas_suzano', { keyPath: 'id' });
    // Livro-razão de movimentos do skid (ENTRADA/SAIDA) — o saldo é sempre a soma
    // deste cache local, nunca um valor gravado solto (mesma regra do servidor).
    if (!db.objectStoreNames.contains('insumos_skid_movimentos')) db.createObjectStore('insumos_skid_movimentos', { keyPath: 'id' });

    if (!db.objectStoreNames.contains('controladoria_frota')) db.createObjectStore('controladoria_frota', { keyPath: 'id' });

    if (!db.objectStoreNames.contains('checklist_frota')) db.createObjectStore('checklist_frota', { keyPath: 'id' });

    if (!db.objectStoreNames.contains('controle_filtros_implemento')) db.createObjectStore('controle_filtros_implemento', { keyPath: 'id' });

    if (!db.objectStoreNames.contains('controle_baterias')) db.createObjectStore('controle_baterias', { keyPath: 'id' });

    // Fotos/anexos dos rascunhos (lib/rascunhos.ts): um registro por arquivo, id = SHA-256 do
    // conteúdo (a mesma foto nunca é guardada/enviada duas vezes). O rascunho guarda só a
    // referência — assim cada salvamento automático não regrava as fotos inteiras.
    if (!db.objectStoreNames.contains('rascunhos_anexos')) db.createObjectStore('rascunhos_anexos', { keyPath: 'id' });
    // Situação de cada anexo (salvo local / aguardando / enviando / sincronizado / falha), separada do
    // conteúdo pra contar pendências sem carregar as fotos inteiras.
    if (!db.objectStoreNames.contains('rascunhos_anexos_meta')) db.createObjectStore('rascunhos_anexos_meta', { keyPath: 'id' });

    // Fila de envio das fotos dos registros já salvos (lib/fotosEnvio.ts): cada foto vira um
    // arquivo no Storage; o registro guarda só o endereço. Conteúdo e situação separados, como
    // nos rascunhos (contar pendências sem carregar as fotos).
    if (!db.objectStoreNames.contains('fotos_envio')) db.createObjectStore('fotos_envio', { keyPath: 'id' });
    if (!db.objectStoreNames.contains('fotos_envio_meta')) db.createObjectStore('fotos_envio_meta', { keyPath: 'id' });
  }

  async open(requiredStore?: string): Promise<IDBDatabase> {
    if (typeof window === "undefined" || !("indexedDB" in window)) {
      throw new Error("IndexedDB não disponível no ambiente atual.");
    }

    if (this.db) {
      if (!requiredStore || this.db.objectStoreNames.contains(requiredStore)) {
        return this.db;
      }
      try { this.db.close(); } catch (_) {}
      this.db = null;
    }

    return new Promise((resolve, reject) => {
      const request = indexedDB.open(this.dbName, this.dbVersion);

      request.onerror = () => {
        console.error('Erro ao abrir IndexedDB:', request.error);
        reject(request.error);
      };

      request.onsuccess = () => {
        const db = request.result;
        this.db = db;

        db.onversionchange = () => {
          try { db.close(); } catch (_) {}
          this.db = null;
        };

        resolve(db);
      };

      request.onupgradeneeded = () => {
        const db = request.result;
        this.setupObjectStores(db);
      };
    });
  }

  // --- Operações Genéricas de Leitura e Escrita ---

  async getAll<T = any>(storeName: string): Promise<T[]> {
    const db = await this.open(storeName);
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(storeName, 'readonly');
      const store = transaction.objectStore(storeName);
      const request = store.getAll();

      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  async getManyStores<T = Record<string, any[]>>(storeNames: string[]): Promise<T> {
    if (!storeNames || storeNames.length === 0) return {} as T;
    // Tenta garantir que todas as stores existam
    let db = await this.open();
    for (const storeName of storeNames) {
      if (!db.objectStoreNames.contains(storeName)) {
        db = await this.open(storeName);
      }
    }
    return new Promise((resolve, reject) => {
      const validStores = storeNames.filter(name => db.objectStoreNames.contains(name));
      if (validStores.length === 0) return resolve({} as T);

      try {
        const transaction = db.transaction(validStores, 'readonly');
        const results: Record<string, any[]> = {};
        let count = validStores.length;

        transaction.onerror = () => reject(transaction.error);

        for (const name of validStores) {
          const store = transaction.objectStore(name);
          const request = store.getAll();
          request.onsuccess = () => {
            results[name] = request.result || [];
            count--;
            if (count === 0) resolve(results as T);
          };
          request.onerror = () => reject(request.error);
        }
      } catch (err) {
        reject(err);
      }
    });
  }


  async get<T = any>(storeName: string, key: string | number): Promise<T | null> {
    const db = await this.open(storeName);
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(storeName, 'readonly');
      const store = transaction.objectStore(storeName);
      const request = store.get(key);

      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => reject(request.error);
    });
  }

  async put(storeName: string, value: any): Promise<void> {
    const db = await this.open(storeName);
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(storeName, 'readwrite');
      const store = transaction.objectStore(storeName);
      
      // Se a tabela for calendario_suzano e não tiver chave Path, definimos chave manual
      let request;
      if (storeName === 'calendario_suzano' && !value.id) {
        const key = `${value.mes}-${value.ano}`;
        request = store.put({ ...value, id: key });
      } else {
        request = store.put(value);
      }

      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
  }

  /**
   * Grava/apaga em uma ou mais stores numa ÚNICA transação e só resolve quando a transação
   * termina (dados confirmados pelo IndexedDB). Se algo falhar, nada é aplicado — a versão
   * anterior continua intacta.
   */
  async gravarAtomico(ops: { store: string; valor?: any; apagar?: IDBValidKey }[]): Promise<void> {
    if (!ops.length) return;
    const stores = Array.from(new Set(ops.map((o) => o.store)));
    let db = await this.open(stores[0]);
    for (const st of stores) if (!db.objectStoreNames.contains(st)) db = await this.open(st);
    return new Promise((resolve, reject) => {
      let tx: IDBTransaction;
      try {
        tx = (db as any).transaction(stores, "readwrite", { durability: "strict" });
      } catch {
        tx = db.transaction(stores, "readwrite");
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error("Transação cancelada"));
      for (const o of ops) {
        const st = tx.objectStore(o.store);
        if (o.apagar !== undefined) st.delete(o.apagar);
        else st.put(o.valor);
      }
    });
  }

  async saveMany(storeName: string, values: any[]): Promise<void> {
    if (!values || values.length === 0) return;
    const db = await this.open(storeName);
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(storeName, 'readwrite');
      const store = transaction.objectStore(storeName);

      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);

      values.forEach((value) => {
        if (storeName === 'calendario_suzano' && !value.id) {
          const key = `${value.mes}-${value.ano}`;
          store.put({ ...value, id: key });
        } else {
          store.put(value);
        }
      });
    });
  }

  async delete(storeName: string, key: string | number): Promise<void> {
    const db = await this.open(storeName);
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(storeName, 'readwrite');
      const store = transaction.objectStore(storeName);
      const request = store.delete(key);

      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
  }

  async deleteMany(storeName: string, keys: (string | number)[]): Promise<void> {
    const db = await this.open(storeName);
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(storeName, 'readwrite');
      const store = transaction.objectStore(storeName);

      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);

      keys.forEach((key) => {
        store.delete(key);
      });
    });
  }

  async clearStore(storeName: string): Promise<void> {
    const db = await this.open(storeName);
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(storeName, 'readwrite');
      const store = transaction.objectStore(storeName);
      const request = store.clear();

      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
  }

  // --- Métodos de Fila de Sincronização (Sync Queue) ---

  async addToQueue(
    entity: SyncItem['entity'],
    action: SyncItem['action'],
    payload: any
  ): Promise<number> {
    const db = await this.open('sync_queue');
    return new Promise((resolve, reject) => {
      const transaction = db.transaction('sync_queue', 'readwrite');
      const store = transaction.objectStore('sync_queue');

      // Preparar payload para salvar no IndexedDB
      // Converte objetos FormData para Record<string, any> se necessário
      let processedPayload = payload;
      if (payload instanceof FormData) {
        processedPayload = serializeFormData(payload);
      }

      const item: SyncItem = {
        entity,
        action,
        payload: processedPayload,
        timestamp: Date.now()
      };

      const request = store.add(item);

      request.onsuccess = () => {
        resolve(request.result as number);
      };
      request.onerror = () => reject(request.error);
    });
  }

  async getQueue(): Promise<SyncItem[]> {
    const queue = await this.getAll<SyncItem>('sync_queue');
    // Filtra os itens ignorando os que falharam permanentemente e depois ordena pelo timestamp
    return queue
      .filter((item: any) => !item.failed)
      .sort((a, b) => a.timestamp - b.timestamp);
  }

  async removeFromQueue(id: number): Promise<void> {
    await this.delete('sync_queue', id);
  }
}

// --- Funções Auxiliares de Serialização para FormData (Necessário para IndexedDB) ---

export function serializeFormData(formData: FormData): Record<string, any> {
  const obj: Record<string, any> = {};
  // Usa as chaves para capturar múltiplos valores caso existam (ex: arrays no FormData)
  const uniqueKeys = Array.from(new Set(formData.keys()));
  uniqueKeys.forEach((key) => {
    const allValues = formData.getAll(key);
    if (allValues.length > 1) {
      obj[key] = allValues;
    } else {
      obj[key] = allValues[0];
    }
  });
  return obj;
}

export function deserializeToFormData(obj: Record<string, any>): FormData {
  const formData = new FormData();
  Object.entries(obj).forEach(([key, value]) => {
    if (Array.isArray(value)) {
      value.forEach((item) => {
        if (item instanceof Blob) {
          const name = (item as any).name || 'file';
          formData.append(key, item, name);
        } else if (item != null) {
          formData.append(key, String(item));
        }
      });
    } else if (value instanceof Blob) {
      const name = (value as any).name || 'file';
      formData.append(key, value, name);
    } else if (value != null) {
      formData.append(key, String(value));
    }
  });
  return formData;
}

export const localDb = new OfflineDB();
