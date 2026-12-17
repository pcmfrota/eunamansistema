import { redirect } from 'next/navigation'
import { createClient } from '@/utils/supabase/server'
import ChecklistClient from './ChecklistClient'
import { ehMecanicoAtivo } from '@/lib/colaboradores'

export const metadata = {
  title: 'Checklist Mecânicos | EUNAMAN SISTEMA',
  description: 'Módulo de Checklist para Caminhões da Frota',
}

export default async function ChecklistMecanicosPage() {
  const supabase = createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) {
    redirect('/login')
  }

  // Carregar dados iniciais dos checklists (sem verificação de permissão aqui - feita pelo auth-context no frontend)
  const { data: checklists, error: checklistError } = await supabase
    .from('checklists_mecanicos')
    .select('*')
    .order('criado_em', { ascending: false })

  // Obter role do usuário (apenas para passar ao cliente)
  const { data: profile } = await supabase
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .single()

  const role = (profile?.role || 'visitante').toLowerCase().trim()

  // Frota ativa e mecânicos para o lançamento novo (NovoChecklistMecSite).
  const [{ data: equipamentos }, { data: colaboradores }] = await Promise.all([
    supabase.from('equipamentos').select('id, placa, tipo, modelo, modulo, local, categoria, co, status, deleted_at'),
    supabase.from('colaboradores').select('*'),
  ])
  const frotaChecklist = (equipamentos || [])
    .filter((e: any) => e.placa && !e.deleted_at && !['INATIVO', 'BAIXADO', 'DESATIVADO'].includes(String(e.status || 'ATIVO').toUpperCase().trim()))
    .map((e: any) => ({ id: String(e.id), placa: String(e.placa).toUpperCase().trim(), tipo: e.tipo || null, modelo: e.modelo || null, modulo: e.modulo || e.local || null, categoria: e.categoria || e.co || null }))
  const mecanicos = (colaboradores || [])
    .filter((c: any) => ehMecanicoAtivo(c))
    .map((c: any) => ({ id: String(c.id), nome: String(c.nome), matricula: c.matricula ? String(c.matricula) : null }))

  return (
    <div className="min-h-screen w-full flex flex-col pt-[70px] lg:pt-0 lg:pl-64 transition-all duration-300 relative overflow-hidden">
      <ChecklistClient
        initialChecklists={checklists || []}
        userRole={role}
        userId={user.id}
        frotaChecklist={frotaChecklist}
        mecanicos={mecanicos}
      />
    </div>
  )
}
