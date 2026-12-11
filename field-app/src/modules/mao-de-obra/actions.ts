// Port de app/mao-de-obra/actions.ts pro app de campo — sem "use server"/revalidatePath,
// client do Supabase trocado pro de browser (@/utils/supabase/client, ver vite.config.ts).
// Mesma lógica, zero mudança de comportamento.
import { createClient } from '@/utils/supabase/client';
import { registrarExclusao } from '@/lib/audit-log';
import { getCurrentLocalDate, getCurrentLocalDatetime } from '@/src/utils/dateUtils';

export async function getFichasMaoObra(limit: number = 2000) {
  try {
    const supabase = createClient();
    const { data, error } = await supabase
      .from('fichas_mao_obra')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(limit);

    if (error) throw new Error(error.message);
    return { data };
  } catch (error: any) {
    return { error: error.message };
  }
}

export async function salvarFichaMaoObra(ficha: any) {
  try {
    const supabase = createClient();
    const { data: { user } } = await supabase.auth.getUser();

    const payload = {
      ...ficha,
      updated_at: getCurrentLocalDatetime(),
      // Dono = quem lançou; editar/fechar não troca (o banco também garante via gatilho).
      created_by: ficha.created_by || user?.id || null,
    };

    // Se id começar com temp_, removemos o id para que o Supabase gere um UUID válido
    if (typeof payload.id === 'string' && payload.id.startsWith('temp_')) {
      delete payload.id;
    }

    // Campo só existe no cache local (IndexedDB), nunca é uma coluna real
    delete payload._isPendingSync;

    if (payload.equipamento_id === "" || payload.equipamento_id === undefined) {
      delete payload.equipamento_id;
    }
    if (payload.created_by === "" || payload.created_by === undefined) {
      delete payload.created_by;
    }

    // Sanitizar campos numéricos para evitar erros de sintaxe no PostgreSQL
    if (payload.horimetro === "" || payload.horimetro === undefined || isNaN(Number(payload.horimetro))) {
      delete payload.horimetro;
    } else {
      payload.horimetro = Number(payload.horimetro);
    }

    if (payload.km === "" || payload.km === undefined || isNaN(Number(payload.km))) {
      delete payload.km;
    } else {
      payload.km = Number(payload.km);
    }

    if (payload.latitude === "" || payload.latitude === undefined || isNaN(Number(payload.latitude))) {
      delete payload.latitude;
    } else {
      payload.latitude = Number(payload.latitude);
    }

    if (payload.longitude === "" || payload.longitude === undefined || isNaN(Number(payload.longitude))) {
      delete payload.longitude;
    } else {
      payload.longitude = Number(payload.longitude);
    }

    if (payload.tempo_total_horas === "" || payload.tempo_total_horas === undefined || isNaN(Number(payload.tempo_total_horas))) {
      payload.tempo_total_horas = 0;
    } else {
      payload.tempo_total_horas = Number(payload.tempo_total_horas);
    }

    const { data, error } = await supabase
      .from('fichas_mao_obra')
      .upsert(payload)
      .select()
      .single();

    if (error) throw new Error(error.message);

    return { success: true, data };
  } catch (error: any) {
    console.error('Erro ao salvar ficha de mão de obra:', error);
    return { error: error.message };
  }
}

export async function excluirFichaMaoObra(id: string) {
  try {
    const supabase = createClient();

    let fichaSnapshot: any = null;
    try {
      const { data } = await supabase
        .from('fichas_mao_obra')
        .select('*')
        .eq('id', id)
        .maybeSingle();
      fichaSnapshot = data;
    } catch (snapshotError) {
      console.warn(`Falha ao capturar snapshot da ficha de mão de obra ${id} antes da exclusão:`, snapshotError);
    }

    const { error } = await supabase
      .from('fichas_mao_obra')
      .delete()
      .eq('id', id);

    if (error) throw new Error(error.message);

    await registrarExclusao({
      supabase,
      modulo: 'Ficha Mão de Obra',
      tabelaOrigem: 'fichas_mao_obra',
      registroId: id,
      descricao: fichaSnapshot ? `Ficha Nº ${fichaSnapshot.numero_ficha} — ${fichaSnapshot.mecanico_nome} (${fichaSnapshot.placa})` : null,
      dados: fichaSnapshot,
    });

    return { success: true };
  } catch (error: any) {
    return { error: error.message };
  }
}

export async function reabrirJornada(id: string) {
  try {
    const supabase = createClient();
    const { error } = await supabase
      .from('fichas_mao_obra')
      // Reaberta = volta a ser editável: a assinatura da finalização deixa de valer (a versão
      // assinada continua no histórico de alterações do banco).
      .update({ status: 'Em andamento', assinatura_mecanico: null, updated_at: getCurrentLocalDatetime() })
      .eq('id', id);

    if (error) throw new Error(error.message);

    return { success: true };
  } catch (error: any) {
    return { error: error.message };
  }
}

export async function duplicarFichaMaoObra(id: string) {
  try {
    const supabase = createClient();
    const { data: original, error: getErr } = await supabase
      .from('fichas_mao_obra')
      .select('*')
      .eq('id', id)
      .single();

    if (getErr || !original) throw new Error(getErr?.message || 'Ficha não encontrada.');

    const newNum = `MO-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`;
    const copyPayload = {
      ...original,
      id: undefined,
      numero_ficha: newNum,
      status: 'Em andamento',
      // Cópia é uma jornada nova e vazia: sem as horas e sem a assinatura da original.
      tempo_total_horas: 0,
      tempo_produtivo_horas: 0,
      tempo_ocioso_horas: 0,
      atividades: [],
      assinatura_mecanico: null,
      assinatura_supervisor: null,
      data_jornada: getCurrentLocalDate(),
      created_at: getCurrentLocalDatetime(),
      updated_at: getCurrentLocalDatetime(),
    };
    delete copyPayload.id;

    const { data, error } = await supabase
      .from('fichas_mao_obra')
      .insert(copyPayload)
      .select()
      .single();

    if (error) throw new Error(error.message);

    return { success: true, data };
  } catch (error: any) {
    return { error: error.message };
  }
}

// ─── APONTAMENTOS INDIVIDUAIS DA JORNADA (histórico/auditoria por atividade) ───
// Cada atividade é sua própria linha (não um JSONB reescrito por inteiro), justamente
// porque vários colaboradores apontam ao mesmo tempo, cada um pelo próprio celular —
// inserir/atualizar uma linha por vez evita que uma sessão sobrescreva o que outra
// já tinha salvo.

export async function getApontamentos(limit: number = 10000) {
  try {
    const supabase = createClient();
    const { data, error } = await supabase
      .from('apontamentos_mao_obra')
      .select('*')
      .order('criado_em', { ascending: false })
      .limit(limit);

    if (error) throw new Error(error.message);
    return { data };
  } catch (error: any) {
    return { error: error.message };
  }
}

// Recalcula e grava na jornada (fichas_mao_obra) os totais agregados dos apontamentos
// dessa jornada — mantém o dashboard/histórico corretos sem precisar reabrir a ficha.
// Nunca lança: uma falha aqui não pode derrubar o save/delete do apontamento em si.
async function atualizarTotaisJornada(supabase: any, jornadaId: string) {
  try {
    const { data: apontamentos, error: fetchError } = await supabase
      .from('apontamentos_mao_obra')
      .select('tempo_gasto_minutos, produtivo')
      .eq('jornada_id', jornadaId);

    if (fetchError) throw fetchError;

    let totalMin = 0;
    let produtivoMin = 0;
    (apontamentos || []).forEach((a: any) => {
      const min = Number(a.tempo_gasto_minutos) || 0;
      totalMin += min;
      if (a.produtivo) produtivoMin += min;
    });

    await supabase
      .from('fichas_mao_obra')
      .update({
        tempo_total_horas: Number((totalMin / 60).toFixed(2)),
        tempo_produtivo_horas: Number((produtivoMin / 60).toFixed(2)),
        tempo_ocioso_horas: Number(((totalMin - produtivoMin) / 60).toFixed(2)),
        updated_at: getCurrentLocalDatetime(),
      })
      .eq('id', jornadaId);
  } catch (err) {
    console.error('[Mão de Obra] Falha ao recalcular totais da jornada:', err);
  }
}

// Minutos entre dois horários "HH:MM" (trata virada de dia). null quando falta um dos dois.
// O tempo gravado sai SEMPRE dos horários quando a atividade tem início e fim — evita gravar
// 0 quando o cliente manda o tempo vazio (ex.: atividade editada sem mexer nos horários).
function minutosEntreHorarios(inicio?: string | null, fim?: string | null): number | null {
  if (!inicio || !fim) return null;
  const [h1, m1] = String(inicio).split(':').map(Number);
  const [h2, m2] = String(fim).split(':').map(Number);
  if ([h1, m1, h2, m2].some(v => isNaN(v))) return null;
  let total = (h2 * 60 + m2) - (h1 * 60 + m1);
  if (total < 0) total += 24 * 60;
  return total;
}

export async function salvarApontamento(apontamento: any) {
  try {
    const supabase = createClient();
    const { data: { user } } = await supabase.auth.getUser();

    let nome = user?.email || 'Sistema';
    if (user) {
      const { data: profile } = await supabase
        .from('profiles')
        .select('full_name')
        .eq('id', user.id)
        .maybeSingle();
      nome = profile?.full_name || user.email || 'Usuário';
    }

    // Payload explícito (não spread): "tempo_gasto" (string "HH:MM") e outros campos
    // que só existem no lado do cliente nunca podem ir pro upsert, ou o Supabase rejeita
    // a coluna inexistente.
    const payload = {
      id: apontamento.id,
      jornada_id: apontamento.jornada_id,
      tipo_atividade: apontamento.tipo_atividade,
      tipo_manutencao: apontamento.tipo_manutencao || null,
      apontamento_codigo: apontamento.apontamento_codigo || null,
      produtivo: Boolean(apontamento.produtivo),
      placa: apontamento.placa || null,
      descricao: apontamento.descricao || null,
      hora_inicio: apontamento.hora_inicio || null,
      hora_fim: apontamento.hora_fim || null,
      tempo_gasto_minutos: minutosEntreHorarios(apontamento.hora_inicio, apontamento.hora_fim) ?? (Number(apontamento.tempo_gasto_minutos) || 0),
      registrado_por: user?.id || null,
      registrado_por_nome: nome,
      // Módulo/frente da atividade (ou "fora do módulo"). Só vão quando o cliente manda —
      // atividade lançada pela OS ou por APK antigo não apaga o que já estava salvo.
      ...(apontamento.fora_modulo !== undefined ? {
        fora_modulo: Boolean(apontamento.fora_modulo),
        modulo: apontamento.fora_modulo ? null : (apontamento.modulo || null),
        frente_trabalho: apontamento.fora_modulo ? null : (apontamento.frente_trabalho || null),
        obs_fora_modulo: apontamento.fora_modulo ? (apontamento.obs_fora_modulo || null) : null,
      } : {}),
      // ISO real (UTC): coluna timestamptz usada só pra exibir "Lançado em"; hora local sem fuso
      // era lida como UTC e aparecia 3h atrasada no card.
      atualizado_em: new Date().toISOString(),
      // OS do atendimento (apontamento feito pela tela da OS). Só vai quando veio, pra uma
      // edição feita pela tela de Mão de Obra não desligar o apontamento da OS.
      ...(apontamento.os_id !== undefined ? { os_id: apontamento.os_id || null, numero_os: apontamento.numero_os || null } : {}),
    };

    if (!payload.id) throw new Error('Apontamento sem id.');
    if (!payload.jornada_id) throw new Error('Apontamento sem jornada vinculada.');

    const { data, error } = await supabase
      .from('apontamentos_mao_obra')
      .upsert(payload)
      .select()
      .single();

    if (error) throw new Error(error.message);

    await atualizarTotaisJornada(supabase, payload.jornada_id);

    return { success: true, data };
  } catch (error: any) {
    console.error('Erro ao salvar apontamento:', error);
    return { error: error.message };
  }
}

// ─── CATÁLOGOS (listas suspensas administráveis) ───
// Sem fila offline de propósito: quem gerencia esses catálogos (admin) normalmente está
// online, e são tabelas de referência pequenas — o mesmo padrão simples de "insere e
// revalida" usado no restante do projeto pra esse tipo de cadastro auxiliar.

export async function criarCatalogoItem(categoria: string, valor: string) {
  try {
    const supabase = createClient();
    const valorNormalizado = (valor || '').trim().toUpperCase();
    if (!categoria || !valorNormalizado) throw new Error('Informe um valor.');

    const { data: ultimos } = await supabase
      .from('mao_obra_catalogos')
      .select('ordem')
      .eq('categoria', categoria)
      .order('ordem', { ascending: false })
      .limit(1);
    const proximaOrdem = (ultimos?.[0]?.ordem ?? 0) + 1;

    const { data, error } = await supabase
      .from('mao_obra_catalogos')
      .upsert(
        { categoria, valor: valorNormalizado, ordem: proximaOrdem, ativo: true },
        { onConflict: 'categoria,valor' }
      )
      .select()
      .single();

    if (error) throw new Error(error.message);

    return { success: true, data };
  } catch (error: any) {
    return { error: error.message };
  }
}

export async function editarCatalogoItem(id: string, novoValor: string) {
  try {
    const supabase = createClient();
    const valorNormalizado = (novoValor || '').trim().toUpperCase();
    if (!id || !valorNormalizado) throw new Error('Informe um valor.');

    const { data, error } = await supabase
      .from('mao_obra_catalogos')
      .update({ valor: valorNormalizado })
      .eq('id', id)
      .select()
      .single();

    if (error) {
      if (error.code === '23505') throw new Error('Já existe um item com esse valor nesta lista.');
      throw new Error(error.message);
    }

    return { success: true, data };
  } catch (error: any) {
    return { error: error.message };
  }
}

// Exclusão lógica (ativo=false): mantém o histórico de jornadas antigas legível (o valor
// é texto solto nelas, não uma referência) e permite "readicionar" o mesmo item depois —
// criarCatalogoItem faz upsert por categoria+valor, então reativa a linha em vez de duplicar.
export async function excluirCatalogoItem(id: string) {
  try {
    const supabase = createClient();
    const { error } = await supabase
      .from('mao_obra_catalogos')
      .update({ ativo: false })
      .eq('id', id);

    if (error) throw new Error(error.message);

    return { success: true };
  } catch (error: any) {
    return { error: error.message };
  }
}

export async function criarApontamentoCatalogo(codigo: string, descricao: string, produtivo: boolean) {
  try {
    const supabase = createClient();
    const codigoNormalizado = (codigo || '').trim();
    const descricaoNormalizada = (descricao || '').trim().toUpperCase();
    if (!codigoNormalizado || !descricaoNormalizada) throw new Error('Informe código e descrição.');

    const { data, error } = await supabase
      .from('mao_obra_apontamentos_catalogo')
      .upsert(
        { codigo: codigoNormalizado, descricao: descricaoNormalizada, produtivo: Boolean(produtivo), ativo: true },
        { onConflict: 'codigo' }
      )
      .select()
      .single();

    if (error) throw new Error(error.message);

    return { success: true, data };
  } catch (error: any) {
    return { error: error.message };
  }
}

export async function editarApontamentoCatalogo(id: string, codigo: string, descricao: string, produtivo: boolean) {
  try {
    const supabase = createClient();
    const codigoNormalizado = (codigo || '').trim();
    const descricaoNormalizada = (descricao || '').trim().toUpperCase();
    if (!id || !codigoNormalizado || !descricaoNormalizada) throw new Error('Informe código e descrição.');

    const { data, error } = await supabase
      .from('mao_obra_apontamentos_catalogo')
      .update({ codigo: codigoNormalizado, descricao: descricaoNormalizada, produtivo: Boolean(produtivo) })
      .eq('id', id)
      .select()
      .single();

    if (error) {
      if (error.code === '23505') throw new Error('Já existe um item com esse código.');
      throw new Error(error.message);
    }

    return { success: true, data };
  } catch (error: any) {
    return { error: error.message };
  }
}

// Exclusão lógica — mesmo raciocínio de excluirCatalogoItem: criarApontamentoCatalogo faz
// upsert por código, então readicionar o mesmo código reativa a linha em vez de duplicar.
export async function excluirApontamentoCatalogo(id: string) {
  try {
    const supabase = createClient();
    const { error } = await supabase
      .from('mao_obra_apontamentos_catalogo')
      .update({ ativo: false })
      .eq('id', id);

    if (error) throw new Error(error.message);

    return { success: true };
  } catch (error: any) {
    return { error: error.message };
  }
}

export async function excluirApontamento(id: string) {
  try {
    const supabase = createClient();

    const { data: existente } = await supabase
      .from('apontamentos_mao_obra')
      .select('jornada_id')
      .eq('id', id)
      .maybeSingle();

    const { error } = await supabase
      .from('apontamentos_mao_obra')
      .delete()
      .eq('id', id);

    if (error) throw new Error(error.message);

    if (existente?.jornada_id) {
      await atualizarTotaisJornada(supabase, existente.jornada_id);
    }

    return { success: true };
  } catch (error: any) {
    return { error: error.message };
  }
}
