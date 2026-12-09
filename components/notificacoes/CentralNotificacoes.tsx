'use client'

// Central de notificações — usada igual no site (Next.js) e no app de campo (Vite).
//
// As notificações nascem no BANCO: gatilhos próprios em ordens_servico, backlog e
// historico_horimetros (20261207000000_central_notificacoes.sql) e um gatilho genérico
// nas demais tabelas de lançamento (20261209020000_notificacoes_todos_modulos.sql),
// uma linha por destinatário, só depois que o registro chega ao servidor. Aqui só se
// lê, escuta em tempo real (Supabase Realtime, com consulta periódica de reserva),
// toca o bipe, mostra o toast e abre o registro de origem.
//
// O que muda entre site e app vem por props do provider: como navegar até o link e uma
// classe extra nos elementos soltos (portal) — no app, "tema-web" mantém as cores do site.

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { BatteryCharging, Bell, BellOff, CalendarClock, CalendarDays, Check, CheckCheck, CircleDot, ClipboardCheck, ClipboardList, DollarSign, Droplet, Droplets, FileCheck, FileText, Filter, Fuel, Gauge, HardHat, ListChecks, Settings, ShieldAlert, Trash2, Truck, Volume2, VolumeX, Wrench, X } from 'lucide-react'
import { createClient } from '@/utils/supabase/client'
import { useAuth } from '@/components/auth-context'

export type Notificacao = {
  id: string
  tipo: string
  titulo: string
  mensagem: string | null
  link: string | null
  lida: boolean
  criado_em: string
  modulo: string | null
  registro_id: string | null
  placa: string | null
  ator_nome: string | null
  dados: Record<string, any> | null
}

export type PreferenciasNotificacao = {
  som: boolean
  visual: boolean
  push: boolean
  modulos_desativados: string[]
}

const PREFS_PADRAO: PreferenciasNotificacao = { som: true, visual: true, push: false, modulos_desativados: [] }
const COLUNAS = 'id, tipo, titulo, mensagem, link, lida, criado_em, modulo, registro_id, placa, ator_nome, dados'
const LIMITE = 100
const DIAS_RETENCAO = 30
const INTERVALO_BIPE_MS = 2500
const DURACAO_TOAST_MS = 12000

/** Módulos que geram notificação (a ordem é a dos filtros). Novo módulo: só acrescentar aqui e criar o gatilho. */
export const MODULOS_NOTIFICACAO: { modulo: string; rotulo: string; Icone: typeof Bell; cor: string }[] = [
  { modulo: '/os', rotulo: 'Ordens de Serviço', Icone: FileText, cor: 'text-blue-600 bg-blue-50 dark:text-blue-400 dark:bg-blue-950/40' },
  { modulo: '/preventivas', rotulo: 'Horímetro e KM', Icone: Gauge, cor: 'text-emerald-600 bg-emerald-50 dark:text-emerald-400 dark:bg-emerald-950/40' },
  { modulo: '/backlog', rotulo: 'Backlog', Icone: ClipboardList, cor: 'text-amber-600 bg-amber-50 dark:text-amber-400 dark:bg-amber-950/40' },
  { modulo: '/controladoria-frota', rotulo: 'Controladoria', Icone: ShieldAlert, cor: 'text-rose-600 bg-rose-50 dark:text-rose-400 dark:bg-rose-950/40' },
  { modulo: '/pneus', rotulo: 'Boletim de Pneus', Icone: CircleDot, cor: 'text-zinc-600 bg-zinc-100 dark:text-zinc-300 dark:bg-zinc-800' },
  { modulo: '/mao-de-obra', rotulo: 'Mão de Obra', Icone: HardHat, cor: 'text-orange-600 bg-orange-50 dark:text-orange-400 dark:bg-orange-950/40' },
  { modulo: '/checklist-mecanicos', rotulo: 'Checklist Mecânicos', Icone: ClipboardCheck, cor: 'text-violet-600 bg-violet-50 dark:text-violet-400 dark:bg-violet-950/40' },
  { modulo: '/programacao-mecanica', rotulo: 'Programação Mecânica', Icone: Wrench, cor: 'text-indigo-600 bg-indigo-50 dark:text-indigo-400 dark:bg-indigo-950/40' },
  { modulo: '/programacao-preventiva', rotulo: 'Prog. Preventiva', Icone: CalendarClock, cor: 'text-indigo-600 bg-indigo-50 dark:text-indigo-400 dark:bg-indigo-950/40' },
  { modulo: '/base-frotas', rotulo: 'Base de Frotas', Icone: Truck, cor: 'text-zinc-600 bg-zinc-100 dark:text-zinc-300 dark:bg-zinc-800' },
  { modulo: '/calendario', rotulo: 'Calendário Suzano', Icone: CalendarDays, cor: 'text-zinc-600 bg-zinc-100 dark:text-zinc-300 dark:bg-zinc-800' },
  { modulo: '/lavagens', rotulo: 'Lavagens', Icone: Droplets, cor: 'text-sky-600 bg-sky-50 dark:text-sky-400 dark:bg-sky-950/40' },
  { modulo: '/lubrificacao', rotulo: 'Lubrificação', Icone: Droplet, cor: 'text-lime-700 bg-lime-50 dark:text-lime-400 dark:bg-lime-950/40' },
  { modulo: '/captacao', rotulo: 'Captação de Água', Icone: Droplets, cor: 'text-teal-600 bg-teal-50 dark:text-teal-400 dark:bg-teal-950/40' },
  { modulo: '/documentos', rotulo: 'Documentos', Icone: FileCheck, cor: 'text-violet-600 bg-violet-50 dark:text-violet-400 dark:bg-violet-950/40' },
  { modulo: '/checklist-frota', rotulo: 'Checklist de Frota', Icone: ListChecks, cor: 'text-violet-600 bg-violet-50 dark:text-violet-400 dark:bg-violet-950/40' },
  { modulo: '/controle-filtros', rotulo: 'Filtros', Icone: Filter, cor: 'text-teal-600 bg-teal-50 dark:text-teal-400 dark:bg-teal-950/40' },
  { modulo: '/controle-baterias', rotulo: 'Baterias', Icone: BatteryCharging, cor: 'text-lime-700 bg-lime-50 dark:text-lime-400 dark:bg-lime-950/40' },
  { modulo: '/custos', rotulo: 'Custos', Icone: DollarSign, cor: 'text-orange-600 bg-orange-50 dark:text-orange-400 dark:bg-orange-950/40' },
  { modulo: '/insumos', rotulo: 'Insumos', Icone: Fuel, cor: 'text-sky-600 bg-sky-50 dark:text-sky-400 dark:bg-sky-950/40' },
]
const metaModulo = (m: string | null) =>
  MODULOS_NOTIFICACAO.find(x => x.modulo === m) || { modulo: '', rotulo: 'Sistema', Icone: Bell, cor: 'text-zinc-600 bg-zinc-100 dark:text-zinc-300 dark:bg-zinc-800' }

const pad = (n: number) => String(n).padStart(2, '0')
export function horarioNotificacao(iso: string): string {
  const d = new Date(iso)
  if (isNaN(d.getTime())) return ''
  const hoje = new Date()
  const hora = `${pad(d.getHours())}:${pad(d.getMinutes())}`
  return d.toDateString() === hoje.toDateString() ? `hoje ${hora}` : `${pad(d.getDate())}/${pad(d.getMonth() + 1)} ${hora}`
}

// ─── Bipe (Web Audio, sem arquivo de som) ───────────────────────────────────
// Navegadores e WebView só liberam áudio depois de um toque/clique do usuário: o
// contexto é criado/retomado no primeiro toque e fica pronto para os próximos bipes.
let audioCtx: AudioContext | null = null
function prepararAudio() {
  try {
    if (!audioCtx) {
      const AC = (window as any).AudioContext || (window as any).webkitAudioContext
      if (AC) audioCtx = new AC()
    }
    if (audioCtx?.state === 'suspended') void audioCtx.resume()
  } catch { /* sem áudio */ }
}
function tocarBipe() {
  try {
    prepararAudio()
    if (!audioCtx || audioCtx.state !== 'running') return
    const t0 = audioCtx.currentTime
    ;[[880, 0], [1175, 0.11]].forEach(([freq, atraso]) => {
      const osc = audioCtx!.createOscillator()
      const ganho = audioCtx!.createGain()
      osc.type = 'sine'
      osc.frequency.value = freq
      ganho.gain.setValueAtTime(0, t0 + atraso)
      ganho.gain.linearRampToValueAtTime(0.12, t0 + atraso + 0.015)
      ganho.gain.exponentialRampToValueAtTime(0.0001, t0 + atraso + 0.1)
      osc.connect(ganho).connect(audioCtx!.destination)
      osc.start(t0 + atraso)
      osc.stop(t0 + atraso + 0.12)
    })
  } catch { /* sem áudio */ }
}

// ─── Contexto ───────────────────────────────────────────────────────────────
type ContextoNotificacoes = {
  ativo: boolean
  itens: Notificacao[]
  naoLidas: number
  prefs: PreferenciasNotificacao
  modulosPermitidos: typeof MODULOS_NOTIFICACAO
  classeRaiz: string
  abrir: (n: Notificacao) => void
  marcarLida: (id: string) => void
  marcarTodasLidas: () => void
  excluir: (id: string) => void
  limparAntigas: () => void
  salvarPrefs: (p: Partial<PreferenciasNotificacao>) => void
  recarregar: () => void
  testarBipe: () => void
}

const Ctx = createContext<ContextoNotificacoes | null>(null)
export const useCentralNotificacoes = () => useContext(Ctx)

export function NotificacoesProvider({
  children,
  navegar,
  classeRaiz = '',
}: {
  children: ReactNode
  /** Abre o link da notificação (rota do site; o app traduz para as telas dele). */
  navegar: (link: string, n: Notificacao) => void
  classeRaiz?: string
}) {
  const { user, permissions, isAdmin } = useAuth() as any
  const uid: string | undefined = user?.id
  const supabase = useMemo(() => createClient(), [])
  const [itens, setItens] = useState<Notificacao[]>([])
  const [prefs, setPrefs] = useState<PreferenciasNotificacao>(PREFS_PADRAO)
  const [toasts, setToasts] = useState<Notificacao[]>([])
  const [aviso, setAviso] = useState<string | null>(null)
  const vistos = useRef<Set<string>>(new Set())
  const carregouUmaVez = useRef(false)
  const ultimoBipe = useRef(0)
  const prefsRef = useRef(prefs)
  prefsRef.current = prefs

  const temAcesso = useCallback(
    (modulo: string | null) => !modulo || isAdmin || (Array.isArray(permissions) && permissions.includes(modulo)),
    [isAdmin, permissions]
  )

  // Chegada de notificação nova: lista, toast e bipe (um bipe só para várias juntas).
  const receber = useCallback((novas: Notificacao[]) => {
    const ineditas = novas.filter(n => !vistos.current.has(n.id))
    if (!ineditas.length) return
    ineditas.forEach(n => vistos.current.add(n.id))
    setItens(prev => {
      const ids = new Set(prev.map(p => p.id))
      return [...ineditas.filter(n => !ids.has(n.id)), ...prev]
        .sort((a, b) => b.criado_em.localeCompare(a.criado_em))
        .slice(0, LIMITE)
    })
    if (!carregouUmaVez.current) return
    const p = prefsRef.current
    if (p.visual) setToasts(prev => [...ineditas.slice(0, 3), ...prev].slice(0, 3))
    if (p.som && Date.now() - ultimoBipe.current > INTERVALO_BIPE_MS) {
      ultimoBipe.current = Date.now()
      tocarBipe()
    }
  }, [])

  const carregar = useCallback(async () => {
    if (!uid) return
    try {
      const { data, error } = await supabase
        .from('notificacoes')
        .select(COLUNAS)
        .eq('destinatario_id', uid)
        .is('excluida_em', null)
        .order('criado_em', { ascending: false })
        .limit(LIMITE)
      if (error) throw error
      const lista = (data || []) as Notificacao[]
      if (!carregouUmaVez.current) {
        lista.forEach(n => vistos.current.add(n.id))
        setItens(lista)
        carregouUmaVez.current = true
      } else {
        receber(lista)
        // Atualiza "lida" vinda de outro aparelho do mesmo usuário.
        const porId = new Map(lista.map(n => [n.id, n]))
        setItens(prev => prev.map(n => (porId.has(n.id) ? { ...n, lida: porId.get(n.id)!.lida } : n)))
      }
    } catch (e) {
      console.warn('[Notificações] carregar:', e)
    }
  }, [uid, supabase, receber])

  // Carga inicial, preferências, tempo real e consulta de reserva.
  useEffect(() => {
    if (!uid) return
    carregouUmaVez.current = false
    vistos.current = new Set()
    void carregar()
    void (async () => {
      const { data } = await supabase.from('notificacoes_preferencias').select('som, visual, push, modulos_desativados').eq('user_id', uid).maybeSingle()
      if (data) setPrefs({ ...PREFS_PADRAO, ...data, modulos_desativados: data.modulos_desativados || [] })
    })()

    const canal = supabase
      .channel(`notificacoes-${uid}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notificacoes', filter: `destinatario_id=eq.${uid}` },
        (payload: any) => { const n = payload?.new as Notificacao; if (n?.id && !(n as any).excluida_em) receber([n]) })
      .subscribe()

    const intervalo = setInterval(() => { if (document.visibilityState === 'visible') void carregar() }, 60000)
    const aoVoltar = () => { if (document.visibilityState === 'visible') void carregar() }
    window.addEventListener('online', aoVoltar)
    document.addEventListener('visibilitychange', aoVoltar)
    return () => {
      clearInterval(intervalo)
      window.removeEventListener('online', aoVoltar)
      document.removeEventListener('visibilitychange', aoVoltar)
      supabase.removeChannel(canal)
    }
  }, [uid, supabase, carregar, receber])

  // Libera o áudio no primeiro toque/clique (regra dos navegadores).
  useEffect(() => {
    const liberar = () => prepararAudio()
    window.addEventListener('pointerdown', liberar)
    window.addEventListener('keydown', liberar)
    return () => { window.removeEventListener('pointerdown', liberar); window.removeEventListener('keydown', liberar) }
  }, [])

  // Toasts somem sozinhos.
  useEffect(() => {
    if (!toasts.length) return
    const t = setTimeout(() => setToasts(prev => prev.slice(0, -1)), DURACAO_TOAST_MS)
    return () => clearTimeout(t)
  }, [toasts])
  useEffect(() => {
    if (!aviso) return
    const t = setTimeout(() => setAviso(null), 4000)
    return () => clearTimeout(t)
  }, [aviso])

  const atualizar = useCallback(async (ids: string[], campos: Record<string, any>) => {
    if (!uid || !ids.length) return
    const { error } = await supabase.from('notificacoes').update(campos).eq('destinatario_id', uid).in('id', ids)
    if (error) console.warn('[Notificações] atualizar:', error.message)
  }, [uid, supabase])

  const marcarLida = useCallback((id: string) => {
    setItens(prev => prev.map(n => (n.id === id ? { ...n, lida: true } : n)))
    void atualizar([id], { lida: true })
  }, [atualizar])

  const marcarTodasLidas = useCallback(() => {
    if (!uid) return
    setItens(prev => prev.map(n => ({ ...n, lida: true })))
    void supabase.from('notificacoes').update({ lida: true }).eq('destinatario_id', uid).eq('lida', false)
  }, [uid, supabase])

  // Excluir = some da visualização do usuário (o lançamento de origem não é tocado).
  const excluir = useCallback((id: string) => {
    setItens(prev => prev.filter(n => n.id !== id))
    setToasts(prev => prev.filter(n => n.id !== id))
    void atualizar([id], { excluida_em: new Date().toISOString(), lida: true })
  }, [atualizar])

  const limparAntigas = useCallback(() => {
    if (!uid) return
    const limite = new Date(Date.now() - DIAS_RETENCAO * 86400000).toISOString()
    setItens(prev => prev.filter(n => !(n.lida && n.criado_em < limite)))
    void supabase.from('notificacoes').update({ excluida_em: new Date().toISOString() })
      .eq('destinatario_id', uid).eq('lida', true).lt('criado_em', limite).is('excluida_em', null)
  }, [uid, supabase])

  const salvarPrefs = useCallback((p: Partial<PreferenciasNotificacao>) => {
    if (!uid) return
    setPrefs(prev => {
      const novo = { ...prev, ...p }
      void supabase.from('notificacoes_preferencias').upsert({ user_id: uid, ...novo, atualizado_em: new Date().toISOString() })
      return novo
    })
  }, [uid, supabase])

  const abrir = useCallback((n: Notificacao) => {
    if (!n.lida) marcarLida(n.id)
    setToasts(prev => prev.filter(t => t.id !== n.id))
    if (!temAcesso(n.modulo)) {
      setAviso('Você não tem autorização para acessar este registro.')
      return
    }
    if (n.link) navegar(n.link, n)
  }, [marcarLida, temAcesso, navegar])

  const modulosPermitidos = useMemo(() => MODULOS_NOTIFICACAO.filter(m => temAcesso(m.modulo)), [temAcesso])

  const valor: ContextoNotificacoes = {
    ativo: !!uid,
    itens,
    naoLidas: itens.filter(n => !n.lida).length,
    prefs,
    modulosPermitidos,
    classeRaiz,
    abrir,
    marcarLida,
    marcarTodasLidas,
    excluir,
    limparAntigas,
    salvarPrefs,
    recarregar: () => void carregar(),
    testarBipe: () => { prepararAudio(); setTimeout(tocarBipe, 50) },
  }

  return (
    <Ctx.Provider value={valor}>
      {children}
      <ToastsNotificacoes toasts={toasts} aviso={aviso} onAbrir={abrir} onFechar={id => setToasts(prev => prev.filter(t => t.id !== id))} onFecharAviso={() => setAviso(null)} classeRaiz={classeRaiz} />
    </Ctx.Provider>
  )
}

// ─── Toasts ─────────────────────────────────────────────────────────────────
function ToastsNotificacoes({ toasts, aviso, onAbrir, onFechar, onFecharAviso, classeRaiz }: {
  toasts: Notificacao[]; aviso: string | null; classeRaiz: string
  onAbrir: (n: Notificacao) => void; onFechar: (id: string) => void; onFecharAviso: () => void
}) {
  const [montado, setMontado] = useState(false)
  useEffect(() => setMontado(true), [])
  if (!montado || (!toasts.length && !aviso)) return null
  return createPortal(
    <div className={`${classeRaiz} fixed z-[1000] left-3 right-3 top-[calc(env(safe-area-inset-top,0px)+40px)] sm:left-auto sm:right-4 sm:top-auto sm:bottom-4 sm:w-[360px] flex flex-col gap-2 pointer-events-none`}>
      {aviso && (
        <div className="pointer-events-auto flex items-start gap-2 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/80 p-3 shadow-lg">
          <ShieldAlert size={18} className="text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
          <p className="flex-1 text-sm font-semibold text-red-700 dark:text-red-300">{aviso}</p>
          <button onClick={onFecharAviso} className="text-red-400 hover:text-red-600"><X size={16} /></button>
        </div>
      )}
      {toasts.map(n => {
        const { Icone, cor } = metaModulo(n.modulo)
        return (
          <div key={n.id} className="pointer-events-auto rounded-xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 shadow-xl p-3 animate-in slide-in-from-bottom-2 duration-200">
            <div className="flex items-start gap-3">
              <div className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${cor}`}><Icone size={18} /></div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-bold text-zinc-900 dark:text-zinc-100">{n.titulo}</p>
                {n.mensagem && <p className="text-xs text-zinc-600 dark:text-zinc-300 mt-0.5 line-clamp-2">{n.mensagem}</p>}
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-1">
                  {[n.placa, n.ator_nome && `por ${n.ator_nome}`, horarioNotificacao(n.criado_em)].filter(Boolean).join(' · ')}
                </p>
              </div>
              <button onClick={() => onFechar(n.id)} className="text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200"><X size={16} /></button>
            </div>
            {n.link && (
              <button onClick={() => onAbrir(n)} className="mt-2 w-full rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold py-2">
                Visualizar
              </button>
            )}
          </div>
        )
      })}
    </div>,
    document.body
  )
}

// ─── Sino + central ─────────────────────────────────────────────────────────
type Filtro = 'todas' | 'nao_lidas' | string

export function SinoNotificacoes({ className = '' }: { className?: string }) {
  const c = useCentralNotificacoes()
  const [aberto, setAberto] = useState(false)
  const [config, setConfig] = useState(false)
  const [filtro, setFiltro] = useState<Filtro>('todas')
  const [rect, setRect] = useState<DOMRect | null>(null)
  const botaoRef = useRef<HTMLButtonElement>(null)
  const painelRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!aberto) return
    const posicionar = () => botaoRef.current && setRect(botaoRef.current.getBoundingClientRect())
    posicionar()
    const fora = (e: MouseEvent | TouchEvent) => {
      const alvo = e.target as Node
      if (painelRef.current?.contains(alvo) || botaoRef.current?.contains(alvo)) return
      setAberto(false)
    }
    window.addEventListener('resize', posicionar)
    window.addEventListener('scroll', posicionar, true)
    document.addEventListener('mousedown', fora)
    document.addEventListener('touchstart', fora)
    return () => {
      window.removeEventListener('resize', posicionar)
      window.removeEventListener('scroll', posicionar, true)
      document.removeEventListener('mousedown', fora)
      document.removeEventListener('touchstart', fora)
    }
  }, [aberto])

  if (!c?.ativo) return null

  const lista = c.itens.filter(n =>
    filtro === 'todas' ? true : filtro === 'nao_lidas' ? !n.lida : n.modulo === filtro)

  // Posição: no celular ocupa a largura da tela; no computador, ao lado do botão sem sair da tela.
  const largura = 380
  const estreito = typeof window !== 'undefined' && window.innerWidth < 640
  const estilo: React.CSSProperties = estreito || !rect
    ? { left: 8, right: 8, top: (rect?.bottom ?? 56) + 8 }
    : {
        top: Math.min(rect.bottom + 8, window.innerHeight - 200),
        left: Math.max(8, Math.min(rect.left, window.innerWidth - largura - 8)),
        width: largura,
      }

  const chip = (ativo: boolean) =>
    `px-2.5 py-1 rounded-full text-[11px] font-bold whitespace-nowrap border transition-colors ${ativo
      ? 'bg-blue-600 border-blue-600 text-white'
      : 'border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800'}`

  return (
    <>
      <button
        ref={botaoRef}
        onClick={() => { setAberto(v => !v); setConfig(false); c.recarregar() }}
        className={`relative p-2 rounded-lg text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:text-zinc-100 dark:hover:bg-zinc-800 transition-colors ${className}`}
        title="Notificações"
        aria-label={`Notificações${c.naoLidas ? ` (${c.naoLidas} não lidas)` : ''}`}
      >
        <Bell size={18} />
        {c.naoLidas > 0 && (
          <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white text-[10px] font-black flex items-center justify-center">
            {c.naoLidas > 9 ? '9+' : c.naoLidas}
          </span>
        )}
      </button>

      {aberto && typeof document !== 'undefined' && createPortal(
        <div ref={painelRef} style={estilo}
          className={`${c.classeRaiz} fixed z-[999] max-h-[75vh] flex flex-col rounded-xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 shadow-2xl overflow-hidden`}>
          <div className="flex items-center gap-2 px-4 py-3 border-b border-zinc-100 dark:border-zinc-800">
            <p className="flex-1 font-bold text-sm text-zinc-900 dark:text-zinc-100">
              {config ? 'Preferências de notificação' : 'Notificações'}
              {!config && c.naoLidas > 0 && <span className="ml-1.5 text-xs font-semibold text-zinc-500">({c.naoLidas} não lidas)</span>}
            </p>
            {!config && c.naoLidas > 0 && (
              <button onClick={c.marcarTodasLidas} title="Marcar todas como lidas" className="p-1.5 rounded-lg text-zinc-500 hover:text-blue-600 hover:bg-blue-50 dark:hover:bg-zinc-800"><CheckCheck size={16} /></button>
            )}
            <button onClick={() => setConfig(v => !v)} title="Preferências" className={`p-1.5 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800 ${config ? 'text-blue-600' : 'text-zinc-500'}`}><Settings size={16} /></button>
            <button onClick={() => setAberto(false)} className="p-1.5 rounded-lg text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800"><X size={16} /></button>
          </div>

          {config ? <PainelPreferencias /> : (
            <>
              <div className="shrink-0 flex gap-1.5 px-3 py-2 overflow-x-auto border-b border-zinc-100 dark:border-zinc-800">
                <button className={chip(filtro === 'todas')} onClick={() => setFiltro('todas')}>Todas</button>
                <button className={chip(filtro === 'nao_lidas')} onClick={() => setFiltro('nao_lidas')}>Não lidas</button>
                {/* Filtros: OS, Horímetro e Backlog sempre; os demais módulos só quando há aviso dele na lista. */}
                {c.modulosPermitidos.filter(m => ['/os', '/preventivas', '/backlog'].includes(m.modulo) || c.itens.some(n => n.modulo === m.modulo)).map(m => (
                  <button key={m.modulo} className={chip(filtro === m.modulo)} onClick={() => setFiltro(m.modulo)}>
                    {m.modulo === '/os' ? 'OS' : m.rotulo}
                  </button>
                ))}
              </div>

              <div className="flex-1 overflow-y-auto divide-y divide-zinc-100 dark:divide-zinc-800">
                {lista.length === 0 && (
                  <div className="py-10 flex flex-col items-center gap-2 text-zinc-400">
                    <BellOff size={22} />
                    <p className="text-xs font-semibold">Nenhuma notificação{filtro === 'nao_lidas' ? ' não lida' : ''}.</p>
                  </div>
                )}
                {lista.map(n => {
                  const { Icone, cor } = metaModulo(n.modulo)
                  return (
                    <div key={n.id} className={`group flex gap-3 px-4 py-3 ${n.lida ? '' : 'bg-blue-50/60 dark:bg-blue-950/20'}`}>
                      <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${cor}`}><Icone size={16} /></div>
                      <button onClick={() => { c.abrir(n); setAberto(false) }} className="flex-1 min-w-0 text-left">
                        <p className={`text-[13px] leading-snug ${n.lida ? 'font-semibold text-zinc-700 dark:text-zinc-300' : 'font-bold text-zinc-900 dark:text-zinc-100'}`}>
                          {!n.lida && <span className="inline-block w-1.5 h-1.5 rounded-full bg-blue-600 mr-1.5 align-middle" />}
                          {n.titulo}
                        </p>
                        {n.mensagem && <p className="text-xs text-zinc-600 dark:text-zinc-400 mt-0.5 line-clamp-2">{n.mensagem}</p>}
                        <p className="text-[11px] text-zinc-400 mt-1">
                          {[n.placa, n.ator_nome && `por ${n.ator_nome}`, horarioNotificacao(n.criado_em)].filter(Boolean).join(' · ')}
                        </p>
                      </button>
                      <div className="flex flex-col gap-1 shrink-0">
                        {!n.lida && (
                          <button onClick={() => c.marcarLida(n.id)} title="Marcar como lida" className="p-1 rounded text-zinc-400 hover:text-blue-600"><Check size={14} /></button>
                        )}
                        <button onClick={() => c.excluir(n.id)} title="Remover da minha lista" className="p-1 rounded text-zinc-400 hover:text-red-600"><Trash2 size={14} /></button>
                      </div>
                    </div>
                  )
                })}
              </div>

              <div className="px-4 py-2 border-t border-zinc-100 dark:border-zinc-800 flex justify-between items-center">
                <span className="text-[10px] text-zinc-400">Remover só tira da sua lista; o lançamento continua.</span>
                <button onClick={c.limparAntigas} className="text-[11px] font-bold text-zinc-500 hover:text-red-600 whitespace-nowrap ml-2">Limpar lidas +{DIAS_RETENCAO}d</button>
              </div>
            </>
          )}
        </div>,
        document.body
      )}
    </>
  )
}

function Alternar({ ligado, onChange, rotulo, descricao, Icone }: { ligado: boolean; onChange: (v: boolean) => void; rotulo: string; descricao?: string; Icone?: typeof Bell }) {
  return (
    <button onClick={() => onChange(!ligado)} className="w-full flex items-center gap-3 px-4 py-2.5 text-left hover:bg-zinc-50 dark:hover:bg-zinc-800/60">
      {Icone && <Icone size={16} className="text-zinc-500 shrink-0" />}
      <span className="flex-1 min-w-0">
        <span className="block text-[13px] font-semibold text-zinc-800 dark:text-zinc-200">{rotulo}</span>
        {descricao && <span className="block text-[11px] text-zinc-500">{descricao}</span>}
      </span>
      <span className={`w-9 h-5 rounded-full p-0.5 transition-colors ${ligado ? 'bg-blue-600' : 'bg-zinc-300 dark:bg-zinc-700'}`}>
        <span className={`block w-4 h-4 rounded-full bg-white shadow transition-transform ${ligado ? 'translate-x-4' : ''}`} />
      </span>
    </button>
  )
}

function PainelPreferencias() {
  const c = useCentralNotificacoes()!
  const p = c.prefs
  return (
    <div className="flex-1 overflow-y-auto py-1">
      <Alternar ligado={p.som} onChange={v => { c.salvarPrefs({ som: v }); if (v) c.testarBipe() }} rotulo="Som (bipe)" descricao="Toca um bipe curto quando chega notificação" Icone={p.som ? Volume2 : VolumeX} />
      <Alternar ligado={p.visual} onChange={v => c.salvarPrefs({ visual: v })} rotulo="Alerta na tela" descricao="Mostra o aviso flutuante ao chegar" Icone={Bell} />
      <p className="px-4 pt-3 pb-1 text-[10px] font-bold uppercase tracking-wider text-zinc-400">Módulos que acompanho</p>
      {c.modulosPermitidos.map(m => (
        <Alternar key={m.modulo} Icone={m.Icone} rotulo={m.rotulo}
          ligado={!p.modulos_desativados.includes(m.modulo)}
          onChange={v => c.salvarPrefs({ modulos_desativados: v ? p.modulos_desativados.filter(x => x !== m.modulo) : [...p.modulos_desativados, m.modulo] })} />
      ))}
      <p className="px-4 pt-3 pb-3 text-[11px] text-zinc-500">
        Você só recebe notificações dos módulos liberados para você. Avisos com o aplicativo fechado (push) chegam numa próxima etapa.
      </p>
    </div>
  )
}
