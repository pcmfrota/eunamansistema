// Cópia de app/pneus/actions.ts (app principal), convertida pra rodar sem servidor:
// - Removida a diretiva "use server" — vira um módulo comum, chamado direto do cliente.
// - PneusService importado da cópia local (field-app/src/services/PneusService.ts),
//   que por sua vez usa as cópias locais de PneusRepository/EquipamentoRepository
//   (único ponto real de mudança: client em vez de server do Supabase).
// - revalidatePath(...) removido: não existe cache de servidor pra invalidar aqui — a
//   tela já recarrega do IndexedDB local sozinha (ver PneusClient.tsx/PneusPage.tsx).
// - getUsuarioAtual() usa @/utils/supabase/client (mesmo client já autenticado no
//   app inteiro) em vez de @/utils/supabase/server.
import { PneusService } from "../../services/PneusService";
import { getCurrentLocalDate } from "@/src/utils/dateUtils";
import { createClient } from "@/utils/supabase/client";

const POSICOES = ['de','dd','tei','tee','tdi','tde','tei1','tee1','tdi1','tde1','estepe'] as const;
const CAMPOS_SULCO = POSICOES.flatMap(pos => [pos, `${pos}_s1`, `${pos}_s3`] as const);

function lerSulcosDoFormData(formData: FormData) {
  const posicoes: Record<string, number | null> = {};
  for (const campo of CAMPOS_SULCO) {
    const v = formData.get(campo);
    posicoes[campo] = v && v !== '' ? parseFloat(v as string) : null;
  }
  return posicoes;
}

async function getUsuarioAtual() {
  const supabase = createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { registrado_por: null, registrado_por_nome: null };

  const { data: profile } = await supabase
    .from('profiles')
    .select('full_name')
    .eq('id', user.id)
    .maybeSingle();

  return {
    registrado_por: user.id,
    registrado_por_nome: profile?.full_name || user.email || 'Usuário',
  };
}

export async function registrarInspecaoPneu(formData: FormData) {
  try {
    const sulco_mm = parseFloat(formData.get('sulco_mm') as string);
    const posicoes: any = { [formData.get('eixo') as string]: sulco_mm };
    const condicao = PneusService.calcCondicao(posicoes);
    const usuario = await getUsuarioAtual();

    const data = {
      equipamento_id: formData.get('equipamento_id') as string,
      data_inspecao: getCurrentLocalDate(),
      km_atual: null,
      condicao,
      ...posicoes,
      ...usuario
    };

    await PneusService.create(data);
    return { success: true };
  } catch (error: any) {
    return { error: error.message };
  }
}

export async function importarInspecoesPneus(rows: any[]) {
  try {
    const usuario = await getUsuarioAtual();
    const result = await PneusService.import(rows, usuario);
    return result;
  } catch (error: any) {
    return { error: error.message };
  }
}

// Lançamentos feitos offline chegam com o id temporário do aparelho (_temp_id =
// temp_pneu_<timestamp>), gravado em cliente_id. Com ele o mesmo lançamento nunca entra
// duas vezes e a edição feita offline sobre esse registro acha o id real no servidor.
async function buscarInspecaoPorClienteId(clienteId: string) {
  const supabase = createClient();
  const { data } = await supabase.from('inspecoes_pneus').select('*').eq('cliente_id', clienteId).maybeSingle();
  return data;
}

async function resolverIdInspecao(id: string, equipamentoId: string | null, dataInspecao: string | null): Promise<string | null> {
  if (!id || !id.startsWith('temp_')) return id;
  const porCliente = await buscarInspecaoPorClienteId(id);
  if (porCliente) return porCliente.id;
  // Lançamentos antigos (antes do cliente_id): identifica pela placa + dia da inspeção,
  // só quando há exatamente um registro, pra nunca editar a inspeção errada.
  if (!equipamentoId || !dataInspecao) {
    throw new Error('Edição offline sem placa/data (registro inválido para envio).');
  }
  const dia = dataInspecao.split('T')[0];
  const supabase = createClient();
  const { data } = await supabase.from('inspecoes_pneus').select('id')
    .eq('equipamento_id', equipamentoId)
    .gte('data_inspecao', `${dia}T00:00:00`).lte('data_inspecao', `${dia}T23:59:59`)
    .limit(2);
  if (data && data.length === 1) return data[0].id;
  // Nenhuma inspeção dessa placa nesse dia no servidor: a criação original nunca chegou
  // (ou a data foi trocada na edição). A edição traz o formulário completo, então quem
  // chama grava como lançamento novo (idempotente pelo cliente_id).
  if (!data || data.length === 0) return null;
  const { data: eq } = await supabase.from('equipamentos').select('placa').eq('id', equipamentoId).maybeSingle();
  // "inválido" faz a fila tratar como recusa com espera crescente (não trava os demais itens).
  throw new Error(`${eq?.placa || 'Equipamento'} em ${dia.split('-').reverse().join('/')}: há mais de uma inspeção no servidor e não dá pra saber qual editar (alvo inválido). Edite direto no Boletim ou descarte este item.`);
}

export async function registrarInspecaoCompleta(formData: FormData) {
  try {
    const clienteId = String(formData.get('_temp_id') || '').trim() || null;
    if (clienteId) {
      const existente = await buscarInspecaoPorClienteId(clienteId);
      if (existente) return { success: true, data: existente };
    }

    const posicoes = lerSulcosDoFormData(formData);

    const rawCondicao = formData.get('condicao') as string;
    const condicao = PneusService.sanitizeCondicao(rawCondicao, PneusService.calcCondicao(posicoes));
    const usuario = await getUsuarioAtual();
    const fotosRaw = formData.get('fotos') as string | null;

    const data = {
      equipamento_id: formData.get('equipamento_id') as string,
      data_inspecao: formData.get('data_inspecao')?.toString().split('T')[0] + 'T12:00:00',
      km_atual: formData.get('km_atual') ? parseFloat(formData.get('km_atual') as string) : null,
      horimetro_registro: formData.get('horimetro_registro') ? parseFloat(formData.get('horimetro_registro') as string) : null,
      observacoes: formData.get('observacoes') as string,
      condicao,
      fotos: fotosRaw ? JSON.parse(fotosRaw) : null,
      ...posicoes,
      ...usuario
    };

    let res;
    try {
      res = await PneusService.create((clienteId ? { ...data, cliente_id: clienteId } : data) as typeof data);
    } catch (e: any) {
      // Duas sincronizações simultâneas do mesmo lançamento: a segunda bate no índice único
      // e devolve o registro que a primeira gravou, sem erro e sem duplicar.
      if (clienteId && /duplicate key|cliente_id/i.test(String(e?.message || ''))) {
        const existente = await buscarInspecaoPorClienteId(clienteId);
        if (existente) return { success: true, data: existente };
      }
      throw e;
    }
    return { success: true, data: res.data };
  } catch (error: any) {
    return { error: error.message };
  }
}

export async function atualizarInspecao(id: string, formData: FormData) {
  try {
    const posicoes = lerSulcosDoFormData(formData);

    const rawCondicao = formData.get('condicao') as string;
    const condicao = PneusService.sanitizeCondicao(rawCondicao, PneusService.calcCondicao(posicoes));
    const fotosRaw = formData.get('fotos') as string | null;

    const data = {
      equipamento_id: formData.get('equipamento_id') as string,
      data_inspecao: formData.get('data_inspecao')?.toString().split('T')[0] + 'T12:00:00',
      km_atual: formData.get('km_atual') ? parseFloat(formData.get('km_atual') as string) : null,
      horimetro_registro: formData.get('horimetro_registro') ? parseFloat(formData.get('horimetro_registro') as string) : null,
      observacoes: formData.get('observacoes') as string,
      condicao,
      ...(fotosRaw ? { fotos: JSON.parse(fotosRaw) } : {}),
      ...posicoes
    };

    const idReal = await resolverIdInspecao(id, data.equipamento_id, data.data_inspecao);
    if (idReal === null) {
      formData.set('_temp_id', id);
      return await registrarInspecaoCompleta(formData);
    }
    const res = await PneusService.update(idReal, data);
    return { success: true, data: res.data };
  } catch (error: any) {
    return { error: error.message };
  }
}

export async function excluirInspecao(id: string) {
  try {
    await PneusService.delete(id);
    return { success: true };
  } catch (error: any) {
    return { error: error.message };
  }
}

export async function excluirInspecoesMassivo(ids: string[]) {
  try {
    await PneusService.deleteBulk(ids);
    return { success: true };
  } catch (error: any) {
    return { error: error.message };
  }
}
