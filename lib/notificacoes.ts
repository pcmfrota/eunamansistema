// Sem 'use server' de propósito: com a diretiva, notificarPapeis virava um endpoint público
// (chamável por POST por qualquer um) que usa service role. Aqui é só um módulo de servidor,
// importado por server actions que já validam o usuário.

import { createClient as createServiceClient } from '@supabase/supabase-js'

// Client de service role — quem dispara o aviso (ex.: rotina da Controladoria) não tem
// permissão de escrever notificações de outras pessoas.
function getAdminClient() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!
  const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!supabaseServiceKey) throw new Error('SUPABASE_SERVICE_ROLE_KEY não configurada no servidor.')
  return createServiceClient(supabaseUrl, supabaseServiceKey, { auth: { autoRefreshToken: false, persistSession: false } })
}

// Avisos que não nascem de um gatilho de tabela (ex.: CNH vencida). Grava UMA linha por
// usuário aprovado dos cargos listados (central de notificações — ver
// supabase/migrations/20261207000000_central_notificacoes.sql). OS, Backlog e Horímetro
// não usam isto: os gatilhos do banco já notificam. Nunca lança erro — uma falha aqui
// não pode derrubar a ação principal.
export async function notificarPapeis(
  roles: string[],
  notif: { tipo: string; titulo: string; mensagem?: string; link?: string; modulo?: string; eventoId?: string }
) {
  try {
    const adminClient = getAdminClient()
    const { data: usuarios, error } = await adminClient
      .from('profiles')
      .select('id')
      .in('role', roles)
      .eq('status', 'aprovado')
    if (error) throw error
    if (!usuarios?.length) return
    const eventoId = notif.eventoId || `${notif.tipo}:${new Date().toISOString().slice(0, 16)}`
    const rows = usuarios.map((u: { id: string }) => ({
      tipo: notif.tipo,
      titulo: notif.titulo,
      mensagem: notif.mensagem || null,
      link: notif.link || null,
      modulo: notif.modulo || null,
      destinatario_id: u.id,
      evento_id: eventoId,
    }))
    await adminClient.from('notificacoes').upsert(rows, { onConflict: 'destinatario_id,evento_id', ignoreDuplicates: true })
  } catch (err) {
    console.error('[Notificações] Falha ao criar notificação:', err)
  }
}
