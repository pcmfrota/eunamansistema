'use client'

// Central de Sincronização: o que ainda não subiu em cada aparelho (PCs no site, celulares
// no app). Cada aparelho publica o resumo da própria fila em public.sync_dispositivos
// (lib/sync-relatorio.ts) sempre que ela muda e a cada 5 min enquanto tem internet.
// Um aparelho sem internet não consegue publicar: a linha dele mostra o último estado
// conhecido e há quanto tempo ele não dá sinal.

import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { RefreshCw, Search, Monitor, Smartphone, AlertTriangle, Clock, CheckCircle2, ChevronDown, ChevronRight, Trash2, ShieldAlert } from 'lucide-react'
import { createClient } from '@/utils/supabase/client'
import { cn } from '@/lib/utils'
import { useAuth } from '@/components/auth-context'
import { ROTULO_ACAO_SYNC, ROTULO_ENTIDADE_SYNC, type ResumoItemSync } from '@/lib/sync-relatorio'

type Dispositivo = {
  dispositivo_id: string
  user_id: string
  usuario_nome: string | null
  plataforma: 'site' | 'app'
  descricao: string | null
  versao: string | null
  pendentes: number
  falhas: number
  mais_antigo_em: string | null
  ultimo_erro: string | null
  itens: ResumoItemSync[]
  ultima_sincronizacao_em: string | null
  atualizado_em: string
}

const HORA = 60 * 60 * 1000

function tempoDesde(iso: string | null): string {
  if (!iso) return '—'
  const ms = Date.now() - new Date(iso).getTime()
  if (ms < 60 * 1000) return 'agora'
  const min = Math.floor(ms / 60000)
  if (min < 60) return `há ${min} min`
  const h = Math.floor(min / 60)
  if (h < 24) return `há ${h} h`
  const d = Math.floor(h / 24)
  return `há ${d} dia${d > 1 ? 's' : ''}`
}

function dataHora(iso: string | null): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' })
}

function situacao(d: Dispositivo): { rotulo: string; classe: string; ordem: number } {
  const semSinal = Date.now() - new Date(d.atualizado_em).getTime() > 24 * HORA
  if (d.falhas > 0) return { rotulo: 'Com erro', classe: 'bg-red-100 text-red-700 border-red-200 dark:bg-red-950/40 dark:text-red-400 dark:border-red-900/50', ordem: 0 }
  if (d.pendentes > 0 && semSinal) return { rotulo: 'Pendente sem sinal', classe: 'bg-orange-100 text-orange-700 border-orange-200 dark:bg-orange-950/40 dark:text-orange-400 dark:border-orange-900/50', ordem: 1 }
  if (d.pendentes > 0) return { rotulo: 'Aguardando envio', classe: 'bg-amber-100 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-400 dark:border-amber-900/50', ordem: 2 }
  return { rotulo: 'Em dia', classe: 'bg-emerald-100 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-400 dark:border-emerald-900/50', ordem: 3 }
}

export default function SincronizacaoClient() {
  const { isAdmin } = useAuth() as any
  const [dispositivos, setDispositivos] = useState<Dispositivo[]>([])
  const [loading, setLoading] = useState(true)
  const [erro, setErro] = useState<string | null>(null)
  const [busca, setBusca] = useState('')
  const [soPendencias, setSoPendencias] = useState(true)
  const [abertos, setAbertos] = useState<Set<string>>(new Set())

  const carregar = useCallback(async () => {
    setLoading(true)
    setErro(null)
    try {
      const supabase = createClient()
      const { data, error } = await supabase
        .from('sync_dispositivos')
        .select('*')
        .order('atualizado_em', { ascending: false })
        .limit(500)
      if (error) throw error
      setDispositivos((data || []) as Dispositivo[])
    } catch (e: any) {
      setErro(e?.message || 'Não foi possível carregar a central de sincronização.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void carregar() }, [carregar])
  useEffect(() => {
    const i = setInterval(() => { void carregar() }, 60 * 1000)
    return () => clearInterval(i)
  }, [carregar])

  const chave = (d: Dispositivo) => `${d.dispositivo_id}|${d.user_id}`

  const lista = useMemo(() => {
    const b = busca.trim().toLowerCase()
    return dispositivos
      .filter(d => !soPendencias || d.pendentes > 0 || d.falhas > 0)
      .filter(d => !b || `${d.usuario_nome || ''} ${d.descricao || ''}`.toLowerCase().includes(b))
      .sort((a, b2) => situacao(a).ordem - situacao(b2).ordem || new Date(b2.atualizado_em).getTime() - new Date(a.atualizado_em).getTime())
  }, [dispositivos, busca, soPendencias])

  const totais = useMemo(() => {
    const comPend = dispositivos.filter(d => d.pendentes > 0 || d.falhas > 0)
    return {
      aparelhos: comPend.length,
      itens: dispositivos.reduce((s, d) => s + (d.pendentes || 0), 0),
      falhas: dispositivos.reduce((s, d) => s + (d.falhas || 0), 0),
      semSinal: comPend.filter(d => Date.now() - new Date(d.atualizado_em).getTime() > 24 * HORA).length,
    }
  }, [dispositivos])

  const alternar = (k: string) => setAbertos(prev => {
    const n = new Set(prev)
    if (n.has(k)) n.delete(k); else n.add(k)
    return n
  })

  const remover = async (d: Dispositivo) => {
    if (d.pendentes > 0) return
    if (!confirm(`Remover "${d.descricao || 'aparelho'}" de ${d.usuario_nome || 'usuário'} da lista? Ele volta a aparecer sozinho se tiver algo pendente.`)) return
    const supabase = createClient()
    const { error } = await supabase.from('sync_dispositivos').delete().eq('dispositivo_id', d.dispositivo_id).eq('user_id', d.user_id)
    if (error) { alert('Não foi possível remover: ' + error.message); return }
    setDispositivos(prev => prev.filter(x => chave(x) !== chave(d)))
  }

  const card = (titulo: string, valor: number, Icone: React.ElementType, cor: string) => (
    <div className="bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 rounded-2xl p-4 flex items-center gap-3 shadow-sm">
      <div className={cn('w-10 h-10 rounded-xl flex items-center justify-center shrink-0', cor)}><Icone size={18} /></div>
      <div>
        <p className="text-2xl font-black text-zinc-900 dark:text-zinc-50 leading-none">{valor}</p>
        <p className="text-[10px] font-bold uppercase tracking-wider text-zinc-500 mt-1">{titulo}</p>
      </div>
    </div>
  )

  return (
    <div className="p-3 md:p-6 flex flex-col gap-4 max-w-7xl mx-auto w-full">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-white dark:bg-zinc-950 p-4 md:p-6 rounded-2xl border border-zinc-200 dark:border-zinc-800 shadow-xl">
        <div className="flex items-center gap-4">
          <div className="p-3 bg-blue-600 text-white rounded-xl shadow-lg"><RefreshCw size={22} /></div>
          <div>
            <h1 className="text-xl font-black tracking-tight text-zinc-900 dark:text-zinc-50 uppercase italic">Central de Sincronização</h1>
            <p className="text-sm text-zinc-500 dark:text-zinc-400 font-bold mt-0.5">Lançamentos que ainda não subiram, em cada PC e celular</p>
          </div>
        </div>
        <button onClick={carregar} disabled={loading} title="Atualizar"
          className="p-3.5 bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 rounded-2xl text-zinc-400 hover:text-blue-600 hover:border-blue-500/30 transition-all shadow-sm self-start md:self-auto">
          <RefreshCw size={20} className={loading ? 'animate-spin' : ''} />
        </button>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {card('Aparelhos com pendência', totais.aparelhos, Monitor, 'bg-blue-500/10 text-blue-600')}
        {card('Lançamentos aguardando', totais.itens, Clock, 'bg-amber-500/10 text-amber-600')}
        {card('Recusados pelo servidor', totais.falhas, AlertTriangle, 'bg-red-500/10 text-red-600')}
        {card('Sem sinal há +24 h', totais.semSinal, ShieldAlert, 'bg-orange-500/10 text-orange-600')}
      </div>

      <div className="flex flex-col md:flex-row gap-3 md:items-center">
        <div className="relative flex-1">
          <Search size={16} className="absolute left-4 top-1/2 -translate-y-1/2 text-zinc-400" />
          <input type="text" placeholder="Buscar por usuário ou aparelho..." value={busca} onChange={e => setBusca(e.target.value)}
            className="w-full pl-10 pr-4 py-3 bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 rounded-2xl text-sm font-bold outline-none focus:ring-2 focus:ring-blue-500 transition-all" />
        </div>
        <label className="flex items-center gap-2 text-xs font-bold text-zinc-600 dark:text-zinc-300 select-none cursor-pointer px-2">
          <input type="checkbox" checked={soPendencias} onChange={e => setSoPendencias(e.target.checked)} className="w-4 h-4 accent-blue-600" />
          Só aparelhos com pendência
        </label>
      </div>

      {erro && (
        <div className="p-4 rounded-2xl border border-red-200 dark:border-red-900/50 bg-red-50 dark:bg-red-950/30 text-sm font-bold text-red-600 dark:text-red-400">{erro}</div>
      )}

      <div className="flex flex-col gap-3">
        {!loading && lista.length === 0 && !erro && (
          <div className="flex flex-col items-center justify-center py-16 bg-white dark:bg-zinc-950 rounded-2xl border border-dashed border-zinc-200 dark:border-zinc-800 gap-2">
            <CheckCircle2 size={36} className="text-emerald-500" />
            <p className="text-sm font-bold text-zinc-500">{soPendencias ? 'Nenhum aparelho com lançamento pendente.' : 'Nenhum aparelho registrado ainda.'}</p>
          </div>
        )}

        {lista.map(d => {
          const k = chave(d)
          const s = situacao(d)
          const aberto = abertos.has(k)
          const Icone = d.plataforma === 'app' ? Smartphone : Monitor
          return (
            <div key={k} className="bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 rounded-2xl shadow-sm overflow-hidden">
              <button onClick={() => alternar(k)} className="w-full flex flex-col md:flex-row md:items-center gap-3 p-4 text-left hover:bg-zinc-50 dark:hover:bg-zinc-900/40 transition-colors">
                <div className="flex items-center gap-3 flex-1 min-w-0">
                  {aberto ? <ChevronDown size={16} className="text-zinc-400 shrink-0" /> : <ChevronRight size={16} className="text-zinc-400 shrink-0" />}
                  <div className="w-10 h-10 rounded-xl bg-zinc-100 dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300 flex items-center justify-center shrink-0"><Icone size={18} /></div>
                  <div className="min-w-0">
                    <p className="font-black text-sm text-zinc-900 dark:text-zinc-50 truncate">{d.usuario_nome || 'Usuário'}</p>
                    <p className="text-[11px] font-semibold text-zinc-500 truncate">
                      {d.descricao || (d.plataforma === 'app' ? 'Aplicativo' : 'Site')}{d.versao ? ` · v${d.versao}` : ''} · último sinal {tempoDesde(d.atualizado_em)}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 flex-wrap md:justify-end pl-7 md:pl-0">
                  {d.pendentes > 0 && <span className="text-[11px] font-black text-amber-600 dark:text-amber-400">{d.pendentes} pendente{d.pendentes > 1 ? 's' : ''}</span>}
                  {d.falhas > 0 && <span className="text-[11px] font-black text-red-600 dark:text-red-400">{d.falhas} com erro</span>}
                  {d.mais_antigo_em && d.pendentes > 0 && <span className="text-[11px] font-semibold text-zinc-500">mais antigo {tempoDesde(d.mais_antigo_em)}</span>}
                  <span className={cn('px-2.5 py-1 rounded border text-[9px] font-black uppercase tracking-widest whitespace-nowrap', s.classe)}>{s.rotulo}</span>
                </div>
              </button>

              {aberto && (
                <div className="border-t border-zinc-100 dark:border-zinc-800 p-4 space-y-3">
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-2 text-[11px]">
                    <p className="text-zinc-500"><span className="font-bold text-zinc-700 dark:text-zinc-300">Último sinal:</span> {dataHora(d.atualizado_em)}</p>
                    <p className="text-zinc-500"><span className="font-bold text-zinc-700 dark:text-zinc-300">Última sincronização completa:</span> {dataHora(d.ultima_sincronizacao_em)}</p>
                    <p className="text-zinc-500"><span className="font-bold text-zinc-700 dark:text-zinc-300">Lançamento mais antigo:</span> {dataHora(d.mais_antigo_em)}</p>
                  </div>
                  {d.ultimo_erro && (
                    <p className="text-[11px] font-semibold text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 rounded-xl px-3 py-2 break-words">
                      Último erro: {d.ultimo_erro}
                    </p>
                  )}

                  {(d.itens || []).length === 0 ? (
                    <p className="text-xs font-bold text-zinc-400">Nenhum lançamento pendente neste aparelho.</p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="text-[10px] uppercase tracking-wider text-zinc-400 text-left">
                            <th className="py-2 pr-3 font-black">Módulo</th>
                            <th className="py-2 pr-3 font-black">Ação</th>
                            <th className="py-2 pr-3 font-black">Registro</th>
                            <th className="py-2 pr-3 font-black">Lançado em</th>
                            <th className="py-2 font-black">Situação</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-zinc-100 dark:divide-zinc-900">
                          {d.itens.map((it, idx) => (
                            <tr key={`${it.id ?? idx}`} className="align-top">
                              <td className="py-2 pr-3 font-bold text-zinc-800 dark:text-zinc-200 whitespace-nowrap">{ROTULO_ENTIDADE_SYNC[it.entidade] || it.entidade}</td>
                              <td className="py-2 pr-3 text-zinc-600 dark:text-zinc-400 whitespace-nowrap">{ROTULO_ACAO_SYNC[it.acao] || it.acao}</td>
                              <td className="py-2 pr-3 text-zinc-600 dark:text-zinc-400">{it.descricao || '—'}</td>
                              <td className="py-2 pr-3 text-zinc-500 whitespace-nowrap">{dataHora(it.criado_em)}</td>
                              <td className="py-2">
                                {it.falhou
                                  ? <span className="text-red-600 dark:text-red-400 font-semibold break-words">{it.erro || 'Recusado pelo servidor'}{it.tentativas > 0 ? ` (${it.tentativas} tentativa${it.tentativas > 1 ? 's' : ''})` : ''}</span>
                                  : <span className="text-amber-600 dark:text-amber-400 font-semibold">Aguardando envio</span>}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      {d.pendentes > d.itens.length && (
                        <p className="text-[10px] text-zinc-400 mt-2">Mostrando os {d.itens.length} mais antigos de {d.pendentes}.</p>
                      )}
                    </div>
                  )}

                  {isAdmin && d.pendentes === 0 && (
                    <button onClick={() => remover(d)} className="flex items-center gap-1.5 text-[11px] font-bold text-zinc-400 hover:text-red-600 transition-colors">
                      <Trash2 size={13} /> Remover aparelho da lista
                    </button>
                  )}
                </div>
              )}
            </div>
          )
        })}
      </div>

      <p className="text-[11px] text-zinc-400 leading-snug">
        Cada aparelho atualiza esta lista sozinho quando tem internet (na hora que a fila muda e a cada 5 minutos). Aparelho sem internet mostra o último estado conhecido. O sistema reenvia os pendentes a cada minuto e os recusados com espera crescente (5 min, 10 min, 20 min… até 6 h).
      </p>
    </div>
  )
}
