'use client'

import React, { useState, useMemo, useEffect, useRef, useCallback } from 'react'
import { createPortal } from 'react-dom'
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
  PieChart, Pie, Cell, Legend, LabelList
} from 'recharts'
import {
  TrendingUp, TrendingDown, Layers, MapPin, Tag, Wrench, ShieldAlert,
  ArrowRight, Search, Filter, X, ChevronRight, ChevronLeft, ChevronDown, Edit3, Trash2, RefreshCw, Clock,
  Maximize2, FileDown, Loader2
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { mesAnoOperacional, anosParaFiltro, mesesDoAno } from '@/lib/calendario-suzano'
import { MultiSelect } from '@/components/MultiSelect'
import { CheckboxMultiSelect } from '@/components/checkbox-multi-select'
import { calcularTipoPedido, DETALHAMENTO_PEDIDO_SUGESTOES } from './classificacaoTecnica'
import { baixarOuCompartilharPdf } from '@/lib/pdf-share'

interface Props {
  items: any[]
  placas: any[]
  calendario?: any[]
  onEdit: (item: any) => void
  onDelete: (id: string) => void
  onQuickView: (item: any) => void
}

const CRITICIDADE_COLORS: Record<string, { bg: string, text: string, chart: string }> = {
  'A': { bg: 'bg-[#fde8e8] dark:bg-red-950/40 border-red-200 dark:border-red-900/50', text: 'text-[#e74c3c] dark:text-red-400', chart: '#f05252' },
  'B': { bg: 'bg-[#ebf5fb] dark:bg-blue-950/40 border-blue-200 dark:border-blue-900/50', text: 'text-[#3498db] dark:text-blue-400', chart: '#2563eb' },
  'C': { bg: 'bg-[#eafaf1] dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-900/50', text: 'text-[#16a34a] dark:text-emerald-400', chart: '#16a34a' },
}

const STATUS_COLORS: Record<string, { bg: string, text: string }> = {
  'PENDENTE': { bg: 'bg-[#fef9c3] dark:bg-yellow-950/40 border-[#fef08a]', text: 'text-[#ca8a04] dark:text-yellow-400' },
  'PROGRAMADO': { bg: 'bg-[#dcfce7] dark:bg-emerald-950/40 border-[#bbf7d0]', text: 'text-[#16a34a] dark:text-emerald-400' },
  'ENCERRADO': { bg: 'bg-[#e2e8f0] dark:bg-zinc-800 border-[#cbd5e1]', text: 'text-[#475569] dark:text-zinc-400' }
}

const MONTHS_PT = [
  'janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho',
  'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'
]

function parseHours(val: any): number {
  if (!val) return 0;
  const str = String(val).toLowerCase().trim();
  if (!str) return 0;

  // Formato com horas e minutos (ex: "4h 30m" ou "4h30m" ou "4h 30min")
  const matchHM = str.match(/^(\d+(?:[.,]\d+)?)\s*h(?:oras?)?\s*(\d+(?:[.,]\d+)?)\s*m(?:in(?:utos?)?)?$/i);
  if (matchHM) {
    const h = parseFloat(matchHM[1].replace(',', '.'));
    const m = parseFloat(matchHM[2].replace(',', '.'));
    return (isNaN(h) ? 0 : h) + (isNaN(m) ? 0 : m / 60);
  }

  // Formato apenas minutos (ex: "30m" ou "30min" ou "45m")
  const matchM = str.match(/^(\d+(?:[.,]\d+)?)\s*m(?:in(?:utos?)?)?$/i);
  if (matchM) {
    const m = parseFloat(matchM[1].replace(',', '.'));
    return isNaN(m) ? 0 : m / 60;
  }

  // Valor numérico ou apenas horas (ex: "4h", "4.5h", "4,5")
  const cleaned = str.replace(/[^\d.,]/g, '').replace(',', '.');
  const num = parseFloat(cleaned);
  return isNaN(num) ? 0 : num;
}

// Número da semana ISO a partir de uma data (chave de agrupamento dos gráficos de
// "tempo médio por semana" — mesmo conceito da coluna SEMANA da planilha original, só que
// calculado ao vivo a partir de data_evidencia em vez de confiar numa coluna gravada que
// poderia ficar dessincronizada.
function getSemanaISO(dataStr: string): { ano: number; semana: number } {
  const [y, m, dd] = dataStr.split('T')[0].split('-').map(Number)
  const d = new Date(y, (m || 1) - 1, dd || 1)
  d.setHours(0, 0, 0, 0)
  d.setDate(d.getDate() + 4 - (d.getDay() || 7))
  const yearStart = new Date(d.getFullYear(), 0, 1)
  return { ano: d.getFullYear(), semana: Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7) }
}

// Agrupa médias por semana ISO separando os anos (S05 de 2026 ≠ S05 de 2027).
// O rótulo só leva o ano quando há mais de um ano no gráfico.
function mediaPorSemana(acc: Record<string, { ano: number; semana: number; soma: number; qtd: number }>) {
  const lista = Object.values(acc).sort((a, b) => a.ano - b.ano || a.semana - b.semana)
  const variosAnos = new Set(lista.map(v => v.ano)).size > 1
  return lista.map(v => ({
    name: variosAnos ? `S${v.semana}/${String(v.ano).slice(-2)}` : `S${v.semana}`,
    semana: v.semana,
    value: Number((v.soma / v.qtd).toFixed(1)),
  }))
}

// Diferença em dias entre duas datas (string YYYY-MM-DD ou ISO) — null se alguma faltar.
function diasEntreDatas(inicio?: string | null, fim?: string | null): number | null {
  if (!inicio || !fim) return null
  const d1 = new Date(String(inicio).split('T')[0])
  const d2 = new Date(String(fim).split('T')[0])
  if (isNaN(d1.getTime()) || isNaN(d2.getTime())) return null
  return Math.round((d2.getTime() - d1.getTime()) / 86400000)
}

function formatAIMarkdown(text: string) {
  return text.split('\n').map((line, i) => {
    let isBullet = false;
    let cleanLine = line;
    if (line.trim().startsWith('- ')) {
      isBullet = true;
      cleanLine = line.trim().substring(2);
    }
    const parts = cleanLine.split('**');
    const formattedParts = parts.map((part, j) => {
      if (j % 2 === 1) {
        return <strong key={j} className="text-emerald-400 font-extrabold">{part}</strong>;
      }
      return part;
    });
    if (isBullet) {
      return (
        <div key={i} className="flex items-start gap-2 mb-1.5 pl-2 text-xs leading-relaxed text-zinc-350 dark:text-zinc-300">
          <span className="text-emerald-400 font-black mt-0.5">•</span>
          <div>{formattedParts}</div>
        </div>
      );
    }
    return (
      <p key={i} className="mb-2 text-xs leading-relaxed text-zinc-350 dark:text-zinc-300">
        {formattedParts}
      </p>
    );
  });
}

// Cartão de gráfico com botão de expandir (tela cheia) — definido fora do componente
// principal de propósito: se ficasse dentro, seria recriado a cada render e o React
// desmontaria/remontaria o modal, perdendo o estado de "expandido" a cada atualização
// dos dados do dashboard.
function ChartCard({
  title,
  subtitle,
  titleColor,
  headerExtra,
  compactHeight,
  hasData = true,
  emptyMessage = 'Sem dados suficientes',
  scrollable = false,
  minWidth,
  aboveChart,
  bare = false,
  children,
}: {
  title: string
  subtitle?: string
  titleColor: string
  headerExtra?: React.ReactNode
  compactHeight: number
  hasData?: boolean
  emptyMessage?: string
  scrollable?: boolean
  minWidth?: number
  aboveChart?: React.ReactNode
  // Pula a casca do cartão (fundo/borda/padding) — usado quando o gráfico já está
  // dentro de outro cartão maior (ex: o painel de Mecânicos, que tem gráfico + lista
  // lado a lado dentro do mesmo cartão).
  bare?: boolean
  children: React.ReactNode
}) {
  const [expanded, setExpanded] = useState(false)
  const [mounted, setMounted] = useState(false)
  useEffect(() => { setMounted(true) }, [])

  useEffect(() => {
    if (!expanded) return
    const handler = (e: KeyboardEvent) => { if (e.key === 'Escape') setExpanded(false) }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [expanded])

  const body = !hasData ? (
    <div className="h-full flex items-center justify-center text-[10px] font-bold text-zinc-400 uppercase tracking-widest">{emptyMessage}</div>
  ) : scrollable ? (
    <div className="w-full h-full overflow-x-auto custom-scrollbar">
      <div className="h-full" style={{ minWidth }}>{children}</div>
    </div>
  ) : children

  const header = (
    <div className={cn('flex items-center justify-between border-l-4 pl-3 mb-4 flex-wrap gap-2', titleColor)}>
      <div>
        <h3 className="text-xs font-black uppercase tracking-widest text-zinc-800 dark:text-zinc-200">{title}</h3>
        {subtitle && <p className="text-[8px] text-zinc-400 font-bold uppercase tracking-widest mt-0.5">{subtitle}</p>}
      </div>
      <div className="flex items-center gap-2 flex-wrap">
        {headerExtra}
        <button
          type="button"
          onClick={() => setExpanded(true)}
          className="p-1.5 rounded-lg text-zinc-400 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/30 transition-colors shrink-0"
          title="Expandir gráfico"
        >
          <Maximize2 size={14} />
        </button>
      </div>
    </div>
  )

  // O modal usa altura fixa em % da viewport (não pixels fixos do gráfico) e layout flex
  // em coluna — o gráfico ocupa o espaço que sobrar depois do cabeçalho e do conteúdo
  // acima dele (aboveChart), então tudo cabe proporcionalmente na tela sem cortar nada
  // nem precisar rolar, em qualquer tamanho de tela.
  const modal = expanded && mounted && createPortal(
    <div
      className="fixed inset-0 z-[999] flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm animate-in fade-in duration-150"
      onClick={() => setExpanded(false)}
    >
      <div
        className="relative w-full max-w-6xl h-[88vh] max-h-[900px] flex flex-col bg-white dark:bg-[#12141c] rounded-3xl shadow-2xl border border-zinc-200 dark:border-zinc-800 p-6 animate-in zoom-in-95 duration-150"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 mb-4 flex-wrap shrink-0">
          <div>
            <h3 className="text-sm font-black uppercase tracking-widest text-zinc-800 dark:text-zinc-200">{title}</h3>
            {subtitle && <p className="text-[9px] text-zinc-400 font-bold uppercase tracking-widest mt-0.5">{subtitle}</p>}
          </div>
          <div className="flex items-center gap-3 flex-wrap">
            {headerExtra}
            <button
              type="button"
              onClick={() => setExpanded(false)}
              className="p-2 rounded-xl hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 transition-colors"
              title="Fechar"
            >
              <X size={18} />
            </button>
          </div>
        </div>
        {aboveChart && <div className="shrink-0">{aboveChart}</div>}
        <div className="flex-1 min-h-0 w-full">
          {body}
        </div>
      </div>
    </div>,
    document.body
  )

  if (bare) {
    return (
      <>
        {header}
        {aboveChart}
        <div style={{ height: compactHeight }} className="w-full">
          {body}
        </div>
        {modal}
      </>
    )
  }

  return (
    <div className="bg-white dark:bg-[#12141c] border border-zinc-200 dark:border-zinc-800 rounded-3xl p-6 shadow-sm flex flex-col justify-between">
      {header}
      {aboveChart}
      <div style={{ height: compactHeight }} className="w-full">
        {body}
      </div>
      {modal}
    </div>
  )
}

export default function BacklogDashboard({ items, placas, calendario = [], onEdit, onDelete, onQuickView }: Props) {
  const currentPeriod = useMemo(() => {
    const today = new Date().toISOString().split('T')[0];
    const period = Array.isArray(calendario) ? calendario.find(p => p && p.data_inicio <= today && p.data_fim >= today) : null;
    if (period) return period;
    
    const now = new Date();
    return {
      ano: now.getFullYear(),
      mes: now.getMonth() + 1
    };
  }, [calendario]);

  const defaultMonthName = useMemo(() => {
    const months = [
      'janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho',
      'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'
    ];
    return months[Number(currentPeriod.mes) - 1] || 'janeiro';
  }, [currentPeriod]);

  const defaultYearString = useMemo(() => {
    return String(currentPeriod.ano);
  }, [currentPeriod]);

  // Global Filters
  const [filterStatuses, setFilterStatuses] = useState<string[]>(['PENDENTE', 'PROGRAMADO', 'ENCERRADO'])
  const [filterCriticidade, setFilterCriticidade] = useState<string[]>([])
  const [filterFornecedor, setFilterFornecedor] = useState<string[]>([])
  const [filterArea, setFilterArea] = useState<string[]>([])
  const [filterModulo, setFilterModulo] = useState<string[]>([])
  const [filterDetalhamento, setFilterDetalhamento] = useState<string[]>([])
  const [filterAno, setFilterAno] = useState(defaultYearString)
  const [filterMes, setFilterMes] = useState(defaultMonthName)
  const [showStatusDropdown, setShowStatusDropdown] = useState(false)
  const [search, setSearch] = useState('')
  // Painel de filtros fica fechado por padrão (discreto) — só expande ao clicar.
  const [showFiltros, setShowFiltros] = useState(false)
  const dashboardRef = useRef<HTMLDivElement>(null)
  const [gerandoPdf, setGerandoPdf] = useState(false)

  async function handleBaixarPdf() {
    if (!dashboardRef.current || gerandoPdf) return
    setGerandoPdf(true)
    try {
      const periodo = `${filterMes}_${filterAno}`.replace(/\s+/g, '_')
      await baixarOuCompartilharPdf(
        dashboardRef.current,
        `Backlog_Dashboard_${periodo}.pdf`,
        'Dashboard do Backlog',
        `Dashboard do Backlog — ${filterMes}/${filterAno}`,
        'download',
        { jsPDF: { orientation: 'landscape', unit: 'mm', format: 'a4' }, adaptPageToContent: true }
      )
    } finally {
      setGerandoPdf(false)
    }
  }

  // Pagination states for dashboard table
  const [currentPage, setCurrentPage] = useState(1)
  const itemsPerPage = 10

  const [filterMecanico, setFilterMecanico] = useState<string[]>([])
  const [mecanicosExpanded, setMecanicosExpanded] = useState(false)
  const [mecanicosMounted, setMecanicosMounted] = useState(false)
  useEffect(() => { setMecanicosMounted(true) }, [])
  const [filterDataInicio, setFilterDataInicio] = useState('')
  const [filterDataFim, setFilterDataFim] = useState('')
  const [filterOrigens, setFilterOrigens] = useState<string[]>([])
  const [filterTipos, setFilterTipos] = useState<string[]>([])

  // Map database status and criticidade to target dashboard schema
  const mappedItems = useMemo(() => {
    const placasMap = new Map(placas.map(p => [p.placa, p]));
    return items.map(item => {
      // 1. Map Status
      let mappedStatus = 'PENDENTE'
      const statusLower = String(item.status || '').toLowerCase()
      const progLower = String(item.status_programacao || '').toLowerCase()
      if (statusLower === 'encerrada' || statusLower === 'concluída' || statusLower === 'concluido' || statusLower === 'encerrado') {
        mappedStatus = 'ENCERRADO'
      } else if (progLower === 'programado' || statusLower === 'programada' || statusLower === 'programado') {
        mappedStatus = 'PROGRAMADO'
      }

      // 2. Map Criticidade — preserva "C" (baixa) quando presente (ex: registros antigos
      // importados da planilha), já que o formulário atual só deixa escolher A/B.
      let mappedCriticidade = String(item.criticidade || 'B').toUpperCase().trim()
      if (mappedCriticidade === 'A' || mappedCriticidade === 'INTERDIÇÃO' || mappedCriticidade === 'INTERDICAO' || mappedCriticidade === 'ALTA') {
        mappedCriticidade = 'A'
      } else if (mappedCriticidade === 'C' || mappedCriticidade === 'BAIXA') {
        mappedCriticidade = 'C'
      } else {
        mappedCriticidade = 'B'
      }

      // 3. Find equipment area registered in "base de frotas"
      const eq = placasMap.get(item.frota)
      const mappedArea = String(eq?.area || item.campo_base || 'REPOSIÇÃO').toUpperCase()

      // 3b. Tipo de equipamento: toda placa cadastrada tem um tipo na Base de Frota — usa
      // ele por prioridade, só cai pro campo solto do próprio backlog (quase sempre vazio,
      // e era por isso que o gráfico "Backlog por Tipo" mostrava quase tudo como "N/A").
      const mappedTipo = String(eq?.tipo || item.tipo || 'N/A').toUpperCase().trim() || 'N/A'

      // 4. Mapped month and year (período operacional Suzano, não mês civil)
      let mappedMonth = 'janeiro'
      let mappedYear = '2026'
      if (item.data_evidencia) {
        const periodo = mesAnoOperacional(item.data_evidencia, calendario)
        if (periodo.mes) mappedMonth = periodo.mes
        if (periodo.ano) mappedYear = periodo.ano
      } else if (item.mes) {
        // Fallback for string mes/ano
        const mIdx = parseInt(item.mes) - 1
        if (mIdx >= 0 && mIdx < 12) mappedMonth = MONTHS_PT[mIdx]
        if (item.ano) mappedYear = String(item.ano)
      }

      // 5. Calculate aging (Dias em Aberto)
      let diasAberto = 0
      let diasFechado: number | null = null
      let diasPendente: number | null = null
      if (item.data_evidencia) {
        const start = new Date(item.data_evidencia.split('T')[0])
        const end = mappedStatus === 'ENCERRADO' && item.data_conclusao
          ? new Date(item.data_conclusao.split('T')[0])
          : new Date() // Today
        const diff = end.getTime() - start.getTime()
        diasAberto = Math.max(0, Math.ceil(diff / (1000 * 60 * 60 * 24)))
        if (mappedStatus === 'ENCERRADO') {
          diasFechado = diasAberto
        } else {
          diasPendente = diasAberto
        }
      }

      return {
        ...item,
        mappedStatus,
        mappedCriticidade,
        mappedArea,
        mappedTipo,
        mappedMonth,
        mappedYear,
        diasAberto,
        diasFechado,
        diasPendente
      }
    })
  }, [items, placas, calendario])

  // Extract unique filters options from the fully mapped list
  const filterOptions = useMemo(() => {
    const fornecedores = new Set<string>()
    const areas = new Set<string>()
    const modulos = new Set<string>()
    const anos = new Set<string>()
    const mecanicos = new Set<string>()
    const origens = new Set<string>()
    const tipos = new Set<string>()

    mappedItems.forEach(i => {
      if (i.fornecedor) fornecedores.add(i.fornecedor)
      if (i.mappedArea) areas.add(i.mappedArea)
      if (i.modulo) modulos.add(i.modulo)
      if (i.mappedYear) anos.add(i.mappedYear)
      if (i.colaborador) mecanicos.add(i.colaborador)
      if (i.origem) origens.add(String(i.origem).toUpperCase().trim())
      if (i.mappedTipo) tipos.add(i.mappedTipo)
    })

    return {
      fornecedores: Array.from(fornecedores).sort(),
      areas: Array.from(areas).sort(),
      modulos: Array.from(modulos).sort(),
      anos: Array.from(anos).sort(),
      mecanicos: Array.from(mecanicos).sort(),
      origens: Array.from(origens).sort(),
      tipos: Array.from(tipos).sort()
    }
  }, [mappedItems])

  // Apply all filters except Mechanic
  // Todos os filtros, exceto Mecânico. ignorarMes=true é usado pela Tendência Mensal,
  // que precisa mostrar o ano inteiro e só destacar o mês escolhido.
  const passaFiltros = useCallback((item: any, ignorarMes = false): boolean => {
    {
      // 1. Status Multi-select
      if (filterStatuses.length > 0 && !filterStatuses.includes(item.mappedStatus)) return false

      // 2. Criticidade
      if (filterCriticidade.length > 0 && !filterCriticidade.includes(item.mappedCriticidade)) return false

      // 3. Fornecedor
      if (filterFornecedor.length > 0 && !filterFornecedor.includes(item.fornecedor)) return false

      // 4. Area
      if (filterArea.length > 0 && !filterArea.includes(item.mappedArea)) return false

      // 5. Modulo
      if (filterModulo.length > 0 && !filterModulo.includes(item.modulo)) return false

      // 5b. Detalhamento do Pedido
      if (filterDetalhamento.length > 0 && !filterDetalhamento.includes(item.detalhamento || 'NÃO INFORMADO')) return false

      // 6. Ano (Data)
      if (filterAno && item.mappedYear !== filterAno) return false

      // 6c. Mês (Data)
      if (!ignorarMes && filterMes && item.mappedMonth !== filterMes) return false

      // 6d. Origem (multi-select)
      if (filterOrigens.length > 0 && !filterOrigens.includes(String(item.origem || '').toUpperCase().trim())) return false

      // 6e. Tipo (multi-select)
      if (filterTipos.length > 0 && !filterTipos.includes(item.mappedTipo)) return false

      // 6b. Date Range Filter
      if (filterDataInicio || filterDataFim) {
        if (!item.data_evidencia) return false;
        const itemDate = item.data_evidencia.split('T')[0];
        if (filterDataInicio && itemDate < filterDataInicio) return false;
        if (filterDataFim && itemDate > filterDataFim) return false;
      }

      // 8. Search text
      if (search) {
        const q = search.toLowerCase()
        const matchFrota = String(item.frota || '').toLowerCase().includes(q)
        const matchDesc = String(item.descricao || '').toLowerCase().includes(q)
        const matchTag = String(item.tag || '').toLowerCase().includes(q)
        if (!matchFrota && !matchDesc && !matchTag) return false
      }

      return true
    }
  }, [filterStatuses, filterCriticidade, filterFornecedor, filterArea, filterModulo, filterDetalhamento, filterAno, filterMes, filterOrigens, filterTipos, filterDataInicio, filterDataFim, search])

  const filteredWithoutMechanic = useMemo(() => mappedItems.filter(item => passaFiltros(item)), [mappedItems, passaFiltros])

  // Quantos filtros estão ativos além do padrão — mostrado como selo no botão
  // quando o painel de filtros está fechado, pra não esconder que algo está filtrando.
  const activeFilterCount = useMemo(() => {
    let count = 0
    if (filterStatuses.length > 0 && filterStatuses.length < 3) count++
    if (filterCriticidade.length > 0) count++
    if (filterFornecedor.length > 0) count++
    if (filterArea.length > 0) count++
    if (filterModulo.length > 0) count++
    if (filterDetalhamento.length > 0) count++
    if (filterMecanico.length > 0) count++
    if (filterOrigens.length > 0) count++
    if (filterTipos.length > 0) count++
    if (filterDataInicio) count++
    if (filterDataFim) count++
    if (search) count++
    return count
  }, [filterStatuses, filterCriticidade, filterFornecedor, filterArea, filterModulo, filterDetalhamento, filterMecanico, filterOrigens, filterTipos, filterDataInicio, filterDataFim, search])

  // Apply all filters including Mechanic
  const filtered = useMemo(() => {
    if (filterMecanico.length === 0) return filteredWithoutMechanic
    return filteredWithoutMechanic.filter(item => filterMecanico.includes(item.colaborador || 'Sem Mecânico'))
  }, [filteredWithoutMechanic, filterMecanico])

  // Reset pagination to first page on filter changes
  useEffect(() => {
    setCurrentPage(1)
  }, [filtered])

  const totalPages = Math.ceil(filtered.length / itemsPerPage)
  const paginatedFiltered = useMemo(() => {
    return filtered.slice((currentPage - 1) * itemsPerPage, currentPage * itemsPerPage)
  }, [filtered, currentPage])

  // KPIs
  const kpiConcluidas = useMemo(() => filtered.filter(i => i.mappedStatus === 'ENCERRADO').length, [filtered])
  const kpiPendentes = useMemo(() => filtered.filter(i => i.mappedStatus === 'PENDENTE').length, [filtered])
  const kpiProgramados = useMemo(() => filtered.filter(i => i.mappedStatus === 'PROGRAMADO').length, [filtered])
  const kpiTotal = filtered.length

  // Calculate Average process times
  const avgCriacaoProg = useMemo(() => {
    const validItems = filtered.filter(i => i.data_evidencia && i.data_programacao && i.mappedStatus !== 'ENCERRADO')
    if (validItems.length === 0) return '—'
    const sum = validItems.reduce((acc, i) => {
      const start = new Date(i.data_evidencia.split('T')[0])
      const end = new Date(i.data_programacao.split('T')[0])
      const diff = (end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24)
      return acc + (diff > 0 ? diff : 0)
    }, 0)
    return (sum / validItems.length).toFixed(2).replace('.', ',')
  }, [filtered])

  const avgProgEncerr = useMemo(() => {
    const validItems = filtered.filter(i => i.data_programacao && i.data_conclusao && i.mappedStatus === 'ENCERRADO')
    if (validItems.length === 0) return '—'
    const sum = validItems.reduce((acc, i) => {
      const start = new Date(i.data_programacao.split('T')[0])
      const end = new Date(i.data_conclusao.split('T')[0])
      const diff = (end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24)
      return acc + (diff > 0 ? diff : 0)
    }, 0)
    return (sum / validItems.length).toFixed(2).replace('.', ',')
  }, [filtered])

  // Donut: Etiqueta por Criticidade
  const donutData = useMemo(() => {
    const map: Record<string, number> = { 'A': 0, 'B': 0, 'C': 0 }
    filtered.forEach(i => {
      if (map[i.mappedCriticidade] !== undefined) {
        map[i.mappedCriticidade]++
      }
    })
    return Object.entries(map).map(([name, value]) => ({ name, value }))
  }, [filtered])

  // Horizontal Bar Chart: Etiqueta por Área
  const barAreaData = useMemo(() => {
    const map: Record<string, number> = {}
    filtered.forEach(i => {
      const key = i.mappedArea || 'REPOSIÇÃO'
      map[key] = (map[key] || 0) + 1
    })
    return Object.entries(map)
      .sort((a, b) => b[1] - a[1])
      .map(([name, value]) => ({ name, value }))
  }, [filtered])

  // Horizontal Bar Chart: Etiqueta por Módulo
  const barModuloData = useMemo(() => {
    const map: Record<string, number> = {}
    filtered.forEach(i => {
      const key = i.modulo || 'N/A'
      map[key] = (map[key] || 0) + 1
    })
    return Object.entries(map)
      .sort((a, b) => b[1] - a[1])
      .map(([name, value]) => ({ name, value }))
  }, [filtered])

  // Horizontal Bar Chart: Etiqueta por Detalhamento do Pedido — mostra placa/descrição/
  // detalhamento do pedido dos itens ao clicar numa barra (filtra a lista de Detalhamento).
  const barDetalhamentoData = useMemo(() => {
    const map: Record<string, number> = {}
    filtered.forEach(i => {
      const key = i.detalhamento || 'NÃO INFORMADO'
      map[key] = (map[key] || 0) + 1
    })
    return Object.entries(map)
      .sort((a, b) => b[1] - a[1])
      .map(([name, value]) => ({ name, value }))
  }, [filtered])

  // Tendência Mensal: Encerradas x Pendentes, mês a mês, ano inteiro
  const trendStatusData = useMemo(() => {
    const map: Record<string, { name: string; encerrado: number; pendente: number }> = {}
    MONTHS_PT.forEach(m => { map[m] = { name: m, encerrado: 0, pendente: 0 } })
    const base = mappedItems.filter(i =>
      passaFiltros(i, true) && (filterMecanico.length === 0 || filterMecanico.includes(i.colaborador || 'Sem Mecânico'))
    )
    base.forEach(i => {
      if (map[i.mappedMonth] !== undefined) {
        if (i.mappedStatus === 'ENCERRADO') map[i.mappedMonth].encerrado++
        else map[i.mappedMonth].pendente++
      }
    })
    return MONTHS_PT.map(name => map[name])
  }, [mappedItems, passaFiltros, filterMecanico])

  // Aggregate statistics per mechanic/colaborador
  const mechanicStats = useMemo(() => {
    const statsMap: Record<string, {
      name: string;
      pendente: number;
      programado: number;
      encerrado: number;
      total: number;
      totalAging: number;
      agingCount: number;
    }> = {}

    // Aggregate from the filtered list (except mechanic filter)
    filteredWithoutMechanic.forEach(i => {
      const name = i.colaborador || 'Sem Mecânico'
      if (!statsMap[name]) {
        statsMap[name] = {
          name,
          pendente: 0,
          programado: 0,
          encerrado: 0,
          total: 0,
          totalAging: 0,
          agingCount: 0
        }
      }
      
      statsMap[name].total++
      if (i.mappedStatus === 'PENDENTE') statsMap[name].pendente++
      else if (i.mappedStatus === 'PROGRAMADO') statsMap[name].programado++
      else if (i.mappedStatus === 'ENCERRADO') statsMap[name].encerrado++

      if (i.diasAberto !== undefined && i.mappedStatus !== 'ENCERRADO') {
        statsMap[name].totalAging += i.diasAberto
        statsMap[name].agingCount++
      }
    })

    return Object.values(statsMap)
      .map(s => ({
        ...s,
        avgAging: s.agingCount > 0 ? Math.round(s.totalAging / s.agingCount) : 0
      }))
      .sort((a, b) => b.total - a.total) // most backlogs first
  }, [filteredWithoutMechanic])

  // Get top 8 mechanics for the chart
  const topMechanicChartData = useMemo(() => {
    return mechanicStats.slice(0, 8)
  }, [mechanicStats])

  // ─── BACKLOG POR TIPO DE EQUIPAMENTO (Concluído x Pendente empilhado) ───
  const barTipoStackData = useMemo(() => {
    const map: Record<string, { name: string; concluido: number; pendente: number }> = {}
    filtered.forEach(i => {
      const key = i.mappedTipo
      if (!map[key]) map[key] = { name: key, concluido: 0, pendente: 0 }
      if (i.mappedStatus === 'ENCERRADO') map[key].concluido++
      else map[key].pendente++
    })
    return Object.values(map).sort((a, b) => (b.concluido + b.pendente) - (a.concluido + a.pendente))
  }, [filtered])

  // ─── STATUS DO BACKLOG POR PLACA (Concluído x Pendente lado a lado, todas as placas) ───
  const barPlacaStackData = useMemo(() => {
    const map: Record<string, { name: string; concluido: number; pendente: number }> = {}
    filtered.forEach(i => {
      const key = i.frota || 'SEM PLACA'
      if (!map[key]) map[key] = { name: key, concluido: 0, pendente: 0 }
      if (i.mappedStatus === 'ENCERRADO') map[key].concluido++
      else map[key].pendente++
    })
    return Object.values(map)
      .sort((a, b) => (b.concluido + b.pendente) - (a.concluido + a.pendente))
  }, [filtered])

  const placaResumo = useMemo(() => ({
    total: filtered.length,
    critA: filtered.filter(i => i.mappedCriticidade === 'A').length,
    critB: filtered.filter(i => i.mappedCriticidade === 'B').length,
    concluidas: filtered.filter(i => i.mappedStatus === 'ENCERRADO').length,
    pendentes: filtered.filter(i => i.mappedStatus !== 'ENCERRADO').length,
  }), [filtered])

  // ─── HORAS DE BACKLOG PENDENTE ACUMULADAS POR PLACA (alimenta a Provisão de Impacto na DM) ───
  const horasPorPlacaData = useMemo(() => {
    const map: Record<string, { name: string; horasCriticas: number; horasNormais: number }> = {}
    filtered.filter(i => i.mappedStatus !== 'ENCERRADO').forEach(item => {
      const key = item.frota || 'SEM PLACA'
      if (!map[key]) map[key] = { name: key, horasCriticas: 0, horasNormais: 0 }
      const horas = parseHours(item.tempo_execucao)
      if (item.mappedCriticidade === 'A') map[key].horasCriticas += horas
      else map[key].horasNormais += horas
    })
    return Object.values(map)
      .map(d => ({
        ...d,
        horasCriticas: Number(d.horasCriticas.toFixed(1)),
        horasNormais: Number(d.horasNormais.toFixed(1)),
        total: Number((d.horasCriticas + d.horasNormais).toFixed(1)),
      }))
      .filter(d => d.total > 0)
      .sort((a, b) => b.total - a.total)
  }, [filtered])

  // ─── PROG. E EXECUÇÃO / RCS ───────────────────────────────────────────────

  // Tempo médio (dias) entre a evidência e a data de programação, por semana da evidência.
  const tempoMedioProgPorSemana = useMemo(() => {
    const acc: Record<string, { ano: number; semana: number; soma: number; qtd: number }> = {}
    filtered.forEach(i => {
      const dias = diasEntreDatas(i.data_evidencia, i.data_programacao)
      if (dias === null || dias < 0) return
      const { ano, semana } = getSemanaISO(i.data_evidencia)
      const chave = `${ano}-${semana}`
      if (!acc[chave]) acc[chave] = { ano, semana, soma: 0, qtd: 0 }
      acc[chave].soma += dias
      acc[chave].qtd++
    })
    return mediaPorSemana(acc)
  }, [filtered])

  // Tempo médio (dias) entre a evidência e a conclusão, por semana da evidência.
  const tempoMedioResolucaoPorSemana = useMemo(() => {
    const acc: Record<string, { ano: number; semana: number; soma: number; qtd: number }> = {}
    filtered.forEach(i => {
      const dias = diasEntreDatas(i.data_evidencia, i.data_conclusao)
      if (dias === null || dias < 0) return
      const { ano, semana } = getSemanaISO(i.data_evidencia)
      const chave = `${ano}-${semana}`
      if (!acc[chave]) acc[chave] = { ano, semana, soma: 0, qtd: 0 }
      acc[chave].soma += dias
      acc[chave].qtd++
    })
    return mediaPorSemana(acc)
  }, [filtered])

  // Tipo de Pedido (URGENTE/NORMAL/PROGRAMADO) — mesmo cálculo já usado no formulário,
  // aplicado aqui item a item e agregado.
  const tipoPedidoPieData = useMemo(() => {
    const map: Record<string, number> = { URGENTE: 0, NORMAL: 0, PROGRAMADO: 0 }
    filtered.forEach(i => {
      const tipo = calcularTipoPedido(i.data_evidencia, i.data_nec_material)
      if (tipo && map[tipo] !== undefined) map[tipo]++
    })
    return Object.entries(map).filter(([, v]) => v > 0).map(([name, value]) => ({ name, value }))
  }, [filtered])

  const TIPO_PEDIDO_COLORS: Record<string, string> = { URGENTE: '#dc2626', NORMAL: '#ca8a04', PROGRAMADO: '#16a34a' }

  // Tempo médio (dias) entre a evidência e a abertura da RC, por tipo de equipamento.
  const tempoMedioAberturaReqData = useMemo(() => {
    const acc: Record<string, { soma: number; qtd: number }> = {}
    filtered.forEach(i => {
      const dias = diasEntreDatas(i.data_evidencia, i.data_rc)
      if (dias === null || dias < 0) return
      const key = i.mappedTipo
      if (!acc[key]) acc[key] = { soma: 0, qtd: 0 }
      acc[key].soma += dias
      acc[key].qtd++
    })
    return Object.entries(acc)
      .map(([name, v]) => ({ name, value: Number((v.soma / v.qtd).toFixed(1)) }))
      .sort((a, b) => b.value - a.value)
  }, [filtered])

  // Situação RC (ATENDE / NÃO ATENDE / SEM PREVISÃO / SEM REQUISIÇÃO) — calculada e
  // gravada automaticamente no formulário (ver app/backlog/classificacaoTecnica.ts).
  const situacaoRcData = useMemo(() => {
    const map: Record<string, number> = {}
    filtered.forEach(i => {
      const v = String(i.situacao_rc || '').toUpperCase().trim()
      if (!v) return
      map[v] = (map[v] || 0) + 1
    })
    return Object.entries(map)
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value)
  }, [filtered])

  const SITUACAO_RC_COLORS: Record<string, string> = {
    'ATENDE': '#16a34a',
    'NÃO ATENDE': '#dc2626',
    'SEM PREVISÃO': '#ca8a04',
    'SEM REQUISIÇÃO': '#64748b',
  }

  const selectedPeriod = useMemo(() => {
    const months = [
      'janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho',
      'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'
    ];
    const mIdx = months.indexOf(filterMes.toLowerCase()) + 1;
    const yVal = Number(filterAno);
    
    if (mIdx > 0 && yVal > 0) {
      const cal = calendario.find(p => p && Number(p.mes) === mIdx && Number(p.ano) === yVal);
      if (cal) return { ...cal, mes: Number(cal.mes), ano: Number(cal.ano) };
    }
    
    const today = new Date();
    const targetMonth = mIdx > 0 ? mIdx : today.getMonth() + 1;
    const targetYear = yVal > 0 ? yVal : today.getFullYear();
    const data_inicio = `${targetYear}-${String(targetMonth).padStart(2, '0')}-01`;
    const diasNoMes = new Date(targetYear, targetMonth, 0).getDate();
    const data_fim = `${targetYear}-${String(targetMonth).padStart(2, '0')}-${String(diasNoMes).padStart(2, '0')}`;
    return {
      mes: targetMonth,
      ano: targetYear,
      data_inicio,
      data_fim
    };
  }, [calendario, filterMes, filterAno]);

  const diasMes = useMemo(() => {
    if (!selectedPeriod) return 30;
    const start = new Date(selectedPeriod.data_inicio + 'T00:00:00');
    const end = new Date(selectedPeriod.data_fim + 'T23:59:59');
    const diff = Math.max(0, end.getTime() - start.getTime());
    return Math.floor(diff / 86400000) + 1;
  }, [selectedPeriod]);

  const activeFleet = useMemo(() => {
    const today = new Date();
    const mesAtualRef = today.getMonth() + 1;
    const anoAtualRef = today.getFullYear();
    
    const eqTimestamps = placas
      .map(eq => eq.created_at ? new Date(eq.created_at).getTime() : null)
      .filter((t): t is number => t !== null);
    const minCreatedAt = eqTimestamps.length > 0 ? Math.min(...eqTimestamps) : Date.now();
    const baselineThreshold = minCreatedAt + 7 * 24 * 60 * 60 * 1000;

    const inicioTime = new Date(selectedPeriod.data_inicio + 'T00:00:00').getTime();
    const fimTime = new Date(selectedPeriod.data_fim + 'T23:59:59').getTime();

    return placas.filter(eq => {
      const p = eq.placa?.toUpperCase().trim();
      if (!p || ["QWE-5555", "QWE-5556", "XYZ-3876", "XYZ-9876", "ABC-1234"].includes(p)) return false;

      // 1. Filtro temporal de criação
      const createdAt = eq.created_at ? new Date(eq.created_at).getTime() : 0;
      const isPeriodBeforeSystemInit = fimTime < minCreatedAt;

      if (isPeriodBeforeSystemInit) {
        if (createdAt > baselineThreshold) return false;
      } else {
        if (createdAt > fimTime) return false;
      }

      // 2. Filtro temporal de deleção
      if (eq.deleted_at) {
        const deletedAt = new Date(eq.deleted_at).getTime();
        if (deletedAt < inicioTime) return false;
      }

      // 3. Filtro de Inativos no mês corrente
      const isPastMonth = selectedPeriod.ano < anoAtualRef || (selectedPeriod.ano === anoAtualRef && selectedPeriod.mes < mesAtualRef);
      if (!isPastMonth) {
        const isCurrentlyInactive = String(eq.status || '').toUpperCase().trim() === "INATIVO";
        if (isCurrentlyInactive) return false;
      }

      // 4. Filtro por Categoria: na DM operacional pesada, apenas categoria PESADA é considerada.
      const eqCat = (eq.categoria || "").toUpperCase().trim();
      if (eqCat !== "PESADA") return false;

      return true;
    });
  }, [placas, selectedPeriod]);

  const numMaquinas = activeFleet.length || 1;
  const horasTotaisFrota = numMaquinas * diasMes * 24;

  const parsedBacklogHours = useMemo(() => {
    const activeItems = filtered.filter(i => i.mappedStatus !== 'ENCERRADO');
    
    let totalHoras = 0;
    let horasCriticas = 0;
    let horasNormais = 0;

    activeItems.forEach(item => {
      const horas = parseHours(item.tempo_execucao);
      totalHoras += horas;
      if (item.mappedCriticidade === 'A') {
        horasCriticas += horas;
      } else {
        horasNormais += horas;
      }
    });

    return {
      totalHoras,
      horasCriticas,
      horasNormais
    };
  }, [filtered]);

  const aiExplanation = useMemo(() => {
    const { totalHoras, horasCriticas, horasNormais } = parsedBacklogHours;
    const activeItems = filtered.filter(i => i.mappedStatus !== 'ENCERRADO');

    if (totalHoras === 0 || activeItems.length === 0) {
      return "Olá! Sou o **Assistente de IA EUNAMAN**. Atualmente, o seu backlog está zerado ou sem tempos estimados preenchidos. Isso significa que a **Disponibilidade Mecânica (DM)** da frota está operando sem riscos previstos associados a pendências em aberto. Parabéns pela eficiência!";
    }

    const moduloMaisAfetado = (() => {
      const modCounts: Record<string, number> = {};
      activeItems.forEach(i => {
        const mod = i.modulo || 'N/A';
        const h = parseHours(i.tempo_execucao);
        modCounts[mod] = (modCounts[mod] || 0) + h;
      });
      const sorted = Object.entries(modCounts).sort((a,b) => b[1] - a[1]);
      return sorted[0] ? { name: sorted[0][0], horas: sorted[0][1] } : null;
    })();

    const pctImpactoPlan = ((totalHoras / horasTotaisFrota) * 100).toFixed(2);
    const projCorretivo = (horasCriticas * 1.8) + (horasNormais * 0.5);
    const pctImpactoCorr = ((projCorretivo / horasTotaisFrota) * 100).toFixed(2);

    let diagnostic = `Com base nas **${totalHoras} horas** de backlog acumuladas para a frota de **${numMaquinas} máquinas** (tempo total de operação de **${horasTotaisFrota}h** no mês), realizei a seguinte simulação de impacto na **Disponibilidade Mecânica (DM)**: \n\n`;
    
    diagnostic += `1. **Cenário A - Parada Planejada (Prevenção):** Se você parar todas as máquinas de forma controlada para resolver as pendências preventivamente, haverá uma queda temporária de **-${pctImpactoPlan}%** na DM. Esta é a melhor escolha para a saúde dos equipamentos.\n`;
    
    diagnostic += `2. **Cenário B - Risco de Quebra (Corretivo):** Se as pendências continuarem em aberto, o risco de falhas catastróficas (com fator de risco de 1.8x para Criticidade A) projeta um downtime inesperado de **${projCorretivo.toFixed(1)}h**, o que pode derrubar a DM em até **-${pctImpactoCorr}%** devido a quebras em operação.\n\n`;

    if (moduloMaisAfetado && moduloMaisAfetado.name !== 'N/A') {
      diagnostic += `⚠️ **Recomendação de Foco:** O **${moduloMaisAfetado.name}** concentra o maior volume de horas de backlog (**${moduloMaisAfetado.horas}h**). Sugiro priorizar as ordens deste módulo com **Criticidade A** para reduzir rapidamente a projeção de downtime corretivo de ${projCorretivo.toFixed(1)}h.\n\n`;
    } else {
      diagnostic += `💡 **Recomendação de Foco:** Priorize a resolução dos itens de **Criticidade A** para mitigar imediatamente os maiores riscos de indisponibilidade indesejada da frota.\n\n`;
    }

    // List of active items
    diagnostic += `📋 **Detalhamento das Pendências Ativas:**\n`;
    const sortedActive = [...activeItems].sort((a, b) => {
      if (a.mappedCriticidade === 'A' && b.mappedCriticidade !== 'A') return -1;
      if (a.mappedCriticidade !== 'A' && b.mappedCriticidade === 'A') return 1;
      const hA = parseHours(a.tempo_execucao);
      const hB = parseHours(b.tempo_execucao);
      return hB - hA;
    });

    const displayItems = sortedActive.slice(0, 10);
    displayItems.forEach(item => {
      const h = parseHours(item.tempo_execucao);
      const critLabel = item.mappedCriticidade === 'A' ? 'Crit. A (Crítico)' : 'Crit. B (Normal)';
      diagnostic += `- **${item.frota || 'Sem Placa'}** (${item.modulo || 'Sem Módulo'}): ${item.descricao || 'Sem Descrição'} | Tempo: **${h}h** (${critLabel})\n`;
    });

    if (sortedActive.length > 10) {
      diagnostic += `- *E mais ${sortedActive.length - 10} pendências no backlog...*\n`;
    }

    return diagnostic;
  }, [parsedBacklogHours, filtered, numMaquinas, horasTotaisFrota]);

  return (
    <div ref={dashboardRef} className="flex flex-col gap-4 w-full text-zinc-800 dark:text-zinc-100">

      {/* ─── ROW 1: PAINEL DE ETIQUETAS (Filtros — retrátil, fechado por padrão) ─── */}
      <div className="w-full">
        <div className="bg-white dark:bg-[#12141c] border border-zinc-200 dark:border-zinc-800 rounded-2xl p-4 shadow-sm flex flex-col">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div>
              <h2 className="text-xl font-black uppercase tracking-tight text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
                PAINEL DE ETIQUETAS
              </h2>
              <p className="text-[10px] text-zinc-500 font-bold uppercase tracking-widest mt-0.5">
                ENCERRADOS X PENDÊNCIA
              </p>
            </div>

            <div className="flex items-center gap-3 self-end lg:self-center">
              {/* Baixa a tela inteira do dashboard (KPIs + gráficos, no estado atual dos
                  filtros) como PDF — mesmo helper já usado nas fichas do sistema. */}
              <button
                type="button"
                onClick={handleBaixarPdf}
                disabled={gerandoPdf}
                className="flex items-center gap-2 px-3 py-1.5 rounded-xl border text-[10px] font-black uppercase tracking-widest transition-colors bg-zinc-50 dark:bg-[#1e2028] border-zinc-200 dark:border-zinc-800 text-zinc-500 hover:text-zinc-700 dark:hover:text-zinc-300 disabled:opacity-60"
              >
                {gerandoPdf ? <Loader2 size={13} className="animate-spin" /> : <FileDown size={13} />}
                {gerandoPdf ? 'Gerando...' : 'Baixar PDF'}
              </button>

              {/* Botão de Filtros — retrátil e discreto, selo mostra quantos estão ativos */}
              <button
                type="button"
                onClick={() => setShowFiltros(v => !v)}
                className={cn(
                  "flex items-center gap-2 px-3 py-1.5 rounded-xl border text-[10px] font-black uppercase tracking-widest transition-colors",
                  showFiltros
                    ? "bg-[#00a859]/10 border-[#00a859]/30 text-[#00a859] dark:text-[#2ecc71]"
                    : "bg-zinc-50 dark:bg-[#1e2028] border-zinc-200 dark:border-zinc-800 text-zinc-500 hover:text-zinc-700 dark:hover:text-zinc-300"
                )}
              >
                <Filter size={13} />
                Filtros
                {activeFilterCount > 0 && (
                  <span className="px-1.5 py-0.5 rounded-full bg-[#00a859] text-white text-[8px] leading-none">
                    {activeFilterCount}
                  </span>
                )}
                <ChevronDown size={13} className={cn("transition-transform", showFiltros && "rotate-180")} />
              </button>

              {/* Stylized Suzano Logo */}
              <div className="flex items-center gap-2">
                <span className="text-xs font-black uppercase tracking-widest text-[#00a859] dark:text-[#2ecc71] italic">
                  suzano
                </span>
                <span className="w-4 h-4 bg-[#00a859] dark:bg-[#2ecc71] rounded-tl-full rounded-br-full" />
              </div>
            </div>
          </div>

          {showFiltros && (
          <>
          {/* Grid de Filtros */}
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3 mt-4">
            
            {/* Filtro Status Multi-select */}
            <div className="relative">
              <span className="text-[9px] font-black text-zinc-400 uppercase tracking-widest block mb-1">Status</span>
              <button 
                onClick={() => setShowStatusDropdown(!showStatusDropdown)}
                className="w-full px-3 py-2 bg-zinc-50 dark:bg-[#1e2028] border border-zinc-200 dark:border-zinc-800 rounded-xl text-left text-xs font-black uppercase tracking-wider flex items-center justify-between"
              >
                <span className="truncate">
                  {filterStatuses.length === 0 ? 'Todos' : `${filterStatuses.length} Sel.`}
                </span>
                <ChevronDown size={14} className="opacity-40" />
              </button>
              
              {showStatusDropdown && (
                <div className="absolute left-0 mt-2 w-48 bg-white dark:bg-[#12141c] border border-zinc-200 dark:border-zinc-800 rounded-2xl p-3 shadow-2xl z-50 flex flex-col gap-2">
                  {['PENDENTE', 'PROGRAMADO', 'ENCERRADO'].map(status => {
                    const active = filterStatuses.includes(status)
                    return (
                      <label key={status} className="flex items-center gap-2.5 text-[10px] font-black text-zinc-600 dark:text-zinc-300 uppercase tracking-wider cursor-pointer hover:text-green-500 transition-colors">
                        <input 
                          type="checkbox"
                          checked={active}
                          onChange={() => {
                            if (active) setFilterStatuses(filterStatuses.filter(s => s !== status))
                            else setFilterStatuses([...filterStatuses, status])
                          }}
                          className="w-3.5 h-3.5 rounded border-zinc-300 text-green-600 focus:ring-green-500"
                        />
                        {status}
                      </label>
                    )
                  })}
                  <div className="border-t border-zinc-100 dark:border-zinc-800 pt-2 mt-1 flex justify-between">
                    <button 
                      onClick={() => setFilterStatuses([])}
                      className="text-[8px] font-bold text-red-500 hover:underline uppercase"
                    >
                      Limpar
                    </button>
                    <button 
                      onClick={() => setFilterStatuses(['PENDENTE', 'PROGRAMADO', 'ENCERRADO'])}
                      className="text-[8px] font-bold text-blue-500 hover:underline uppercase"
                    >
                      Todos
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Criticidade */}
            <div>
              <span className="text-[9px] font-black text-zinc-400 uppercase tracking-widest block mb-1">Criticidade</span>
              <CheckboxMultiSelect
                values={filterCriticidade}
                onChange={setFilterCriticidade}
                options={[
                  { value: 'A', label: 'A - Crítico' },
                  { value: 'B', label: 'B - Normal' },
                  { value: 'C', label: 'C - Baixa' },
                ]}
                placeholder="Todos"
                className="w-full [&>button]:w-full [&>button]:max-w-none"
              />
            </div>

            {/* Origem (multi-select) */}
            <div>
              <span className="text-[9px] font-black text-zinc-400 uppercase tracking-widest block mb-1">Origem</span>
              <MultiSelect
                options={filterOptions.origens.map(o => ({ value: o, label: o }))}
                values={filterOrigens}
                onChange={setFilterOrigens}
                placeholder="Todos"
                className="[&>div]:py-1 [&>div]:min-h-[34px] [&>div]:text-xs"
              />
            </div>

            {/* Tipo (multi-select) */}
            <div>
              <span className="text-[9px] font-black text-zinc-400 uppercase tracking-widest block mb-1">Tipo</span>
              <MultiSelect
                options={filterOptions.tipos.map(t => ({ value: t, label: t }))}
                values={filterTipos}
                onChange={setFilterTipos}
                placeholder="Todos"
                className="[&>div]:py-1 [&>div]:min-h-[34px] [&>div]:text-xs"
              />
            </div>

            {/* Fornecedor */}
            <div>
              <span className="text-[9px] font-black text-zinc-400 uppercase tracking-widest block mb-1">Fornecedor</span>
              <CheckboxMultiSelect
                values={filterFornecedor}
                onChange={setFilterFornecedor}
                options={filterOptions.fornecedores.map(f => ({ value: f, label: f }))}
                placeholder="Todos"
                className="w-full [&>button]:w-full [&>button]:max-w-none"
              />
            </div>

            {/* Área */}
            <div>
              <span className="text-[9px] font-black text-zinc-400 uppercase tracking-widest block mb-1">Área</span>
              <CheckboxMultiSelect
                values={filterArea}
                onChange={setFilterArea}
                options={filterOptions.areas.map(a => ({ value: a, label: a }))}
                placeholder="Todos"
                className="w-full [&>button]:w-full [&>button]:max-w-none"
              />
            </div>

            {/* Módulo */}
            <div>
              <span className="text-[9px] font-black text-zinc-400 uppercase tracking-widest block mb-1">Módulo</span>
              <CheckboxMultiSelect
                values={filterModulo}
                onChange={setFilterModulo}
                options={filterOptions.modulos.map(m => ({ value: m, label: m }))}
                placeholder="Todos"
                className="w-full [&>button]:w-full [&>button]:max-w-none"
              />
            </div>

            {/* Ano */}
            <div>
              <span className="text-[9px] font-black text-zinc-400 uppercase tracking-widest block mb-1">Ano</span>
              <select
                value={filterAno}
                onChange={e => setFilterAno(e.target.value)}
                className="w-full px-3 py-2 bg-zinc-50 dark:bg-[#1e2028] border border-zinc-200 dark:border-zinc-800 rounded-xl text-xs font-black outline-none cursor-pointer"
              >
                <option value="">Todos</option>
                {anosParaFiltro(calendario, [...filterOptions.anos, filterAno]).map(y => (
                  <option key={y} value={y}>{y}</option>
                ))}
              </select>
            </div>

            {/* Mês */}
            <div>
              <span className="text-[9px] font-black text-zinc-400 uppercase tracking-widest block mb-1">Mês</span>
              <select
                value={filterMes}
                onChange={e => setFilterMes(e.target.value)}
                className="w-full px-3 py-2 bg-zinc-50 dark:bg-[#1e2028] border border-zinc-200 dark:border-zinc-800 rounded-xl text-xs font-black outline-none cursor-pointer"
              >
                <option value="">Todos</option>
                {mesesDoAno(calendario, filterAno).map(n => MONTHS_PT[n - 1]).map(m => (
                  <option key={m} value={m}>{m.toUpperCase()}</option>
                ))}
              </select>
            </div>

            {/* Mecânico */}
            <div>
              <span className="text-[9px] font-black text-zinc-400 uppercase tracking-widest block mb-1">Mecânico</span>
              <CheckboxMultiSelect
                values={filterMecanico}
                onChange={setFilterMecanico}
                options={filterOptions.mecanicos.map(mec => ({ value: mec, label: mec }))}
                placeholder="Todos"
                className="w-full [&>button]:w-full [&>button]:max-w-none"
              />
            </div>

            {/* De (Data) */}
            <div>
              <span className="text-[9px] font-black text-zinc-400 uppercase tracking-widest block mb-1">De</span>
              <input 
                type="date"
                value={filterDataInicio}
                onChange={e => setFilterDataInicio(e.target.value)}
                className="w-full px-3 py-2 bg-zinc-50 dark:bg-[#1e2028] border border-zinc-200 dark:border-zinc-800 rounded-xl text-xs font-black outline-none cursor-pointer"
              />
            </div>

            {/* Até (Data) */}
            <div>
              <span className="text-[9px] font-black text-zinc-400 uppercase tracking-widest block mb-1">Até</span>
              <input 
                type="date"
                value={filterDataFim}
                onChange={e => setFilterDataFim(e.target.value)}
                className="w-full px-3 py-2 bg-zinc-50 dark:bg-[#1e2028] border border-zinc-200 dark:border-zinc-800 rounded-xl text-xs font-black outline-none cursor-pointer"
              />
            </div>

          </div>

          {/* Barra de Pesquisa Rápida */}
          <div className="relative mt-4 group">
            <Search size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-400 group-focus-within:text-green-500 transition-colors" />
            <input
              type="text"
              placeholder="BUSCAR BACKLOG POR PLACA, DESCRIÇÃO OU TAG..."
              value={search}
              onChange={e => setSearch(e.target.value)}
              className="w-full pl-10 pr-6 py-2 bg-zinc-50 dark:bg-[#1e2028] border border-zinc-200 dark:border-zinc-800 rounded-xl text-[10px] font-black uppercase tracking-widest focus:ring-2 focus:ring-green-500/20 focus:border-green-500 outline-none transition-all shadow-sm"
            />
          </div>
          </>
          )}
        </div>
      </div>

      {/* ─── ROW 2: FILA DE CARDS DE KPI ─────────────────────────────────────────── */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 w-full">
        {/* Card: CONCLUÍDAS */}
        <div className="bg-white dark:bg-[#12141c] border border-zinc-200 dark:border-zinc-800 rounded-3xl p-5 flex items-stretch gap-4 relative overflow-hidden shadow-sm">
          <div className="w-1.5 bg-blue-600 rounded-full shrink-0" />
          <div className="flex flex-col justify-between py-1">
            <div>
              <p className="text-[10px] font-black text-zinc-500 dark:text-zinc-400 uppercase tracking-widest">Concluídas</p>
              <p className="text-3xl font-black text-blue-600 dark:text-blue-400 tracking-tight mt-1">{kpiConcluidas}</p>
            </div>
            <div className="h-4" />
          </div>
        </div>

        {/* Card: PENDENTES */}
        <div className="bg-white dark:bg-[#12141c] border border-zinc-200 dark:border-zinc-800 rounded-3xl p-5 flex items-stretch gap-4 relative overflow-hidden shadow-sm">
          <div className="w-1.5 bg-[#00a859] rounded-full shrink-0" />
          <div className="flex flex-col justify-between py-1">
            <div>
              <p className="text-[10px] font-black text-zinc-500 dark:text-zinc-400 uppercase tracking-widest">Pendentes</p>
              <p className="text-3xl font-black text-blue-600 dark:text-blue-400 tracking-tight mt-1">{kpiPendentes}</p>
            </div>
            <p className="text-[9px] text-zinc-400 font-bold uppercase tracking-wide mt-2">
              Média Criação &gt; Progr <span className="font-black text-zinc-600 dark:text-zinc-400">{avgCriacaoProg}</span>
            </p>
          </div>
        </div>

        {/* Card: PROGRAMADO */}
        <div className="bg-white dark:bg-[#12141c] border border-zinc-200 dark:border-zinc-800 rounded-3xl p-5 flex items-stretch gap-4 relative overflow-hidden shadow-sm">
          <div className="w-1.5 bg-blue-600 rounded-full shrink-0" />
          <div className="flex flex-col justify-between py-1">
            <div>
              <p className="text-[10px] font-black text-zinc-500 dark:text-zinc-400 uppercase tracking-widest">Programado</p>
              <p className="text-3xl font-black text-blue-600 dark:text-blue-400 tracking-tight mt-1">{kpiProgramados}</p>
            </div>
            <p className="text-[9px] text-zinc-400 font-bold uppercase tracking-wide mt-2">
              Média Prog &gt; Encerr <span className="font-black text-zinc-600 dark:text-zinc-400">{avgProgEncerr}</span>
            </p>
          </div>
        </div>

        {/* Card: TOTAL */}
        <div className="bg-white dark:bg-[#12141c] border border-zinc-200 dark:border-zinc-800 rounded-3xl p-5 flex items-stretch gap-4 relative overflow-hidden shadow-sm">
          <div className="w-1.5 bg-[#00a859] rounded-full shrink-0" />
          <div className="flex flex-col justify-between py-1">
            <div>
              <p className="text-[10px] font-black text-zinc-500 dark:text-zinc-400 uppercase tracking-widest">Total</p>
              <p className="text-3xl font-black text-blue-600 dark:text-blue-400 tracking-tight mt-1">{kpiTotal}</p>
            </div>
            <div className="h-4" />
          </div>
        </div>
      </div>


      {/* ─── ROW 3: GRÁFICOS (Criticidade, Área, Módulos) — agrupados juntos ─── */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4 w-full">

        {/* Card: ETIQUETA POR CRITICIDADE */}
        <ChartCard
          title="ETIQUETA POR CRITICIDADE"
          subtitle="Clique numa fatia para filtrar"
          titleColor="border-cyan-500"
          compactHeight={200}
          headerExtra={
            <div className="flex flex-wrap gap-x-2 gap-y-1">
              {Object.entries(CRITICIDADE_COLORS).map(([name, col]) => (
                <span key={name} className="flex items-center gap-1 text-[8px] font-bold uppercase tracking-wider text-zinc-500">
                  <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: col.chart }} />
                  {name}
                </span>
              ))}
            </div>
          }
        >
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie
                data={donutData}
                cx="50%"
                cy="50%"
                innerRadius={50}
                outerRadius={70}
                paddingAngle={3}
                dataKey="value"
                nameKey="name"
                label={({ name, value }) => value > 0 ? `${name} ${value}` : ''}
                labelLine={false}
                onClick={(entry: any) => setFilterCriticidade(prev => prev.length === 1 && prev[0] === entry.name ? [] : [entry.name])}
                cursor="pointer"
              >
                {donutData.map((entry, idx) => (
                  <Cell
                    key={idx}
                    fill={CRITICIDADE_COLORS[entry.name]?.chart || '#cbd5e1'}
                    stroke={filterCriticidade.includes(entry.name) ? '#0f172a' : 'transparent'}
                    strokeWidth={filterCriticidade.includes(entry.name) ? 2 : 0}
                    cursor="pointer"
                  />
                ))}
              </Pie>
              <Tooltip
                content={({ active, payload }: any) => {
                  if (!active || !payload?.length) return null
                  const data = payload[0]
                  return (
                    <div className="bg-zinc-950/90 text-white px-3 py-1.5 rounded-xl border border-zinc-800 text-[10px] font-black uppercase tracking-wider">
                      CRITICIDADE {data.name}: <span className="text-cyan-400">{data.value}</span>
                    </div>
                  )
                }}
              />
            </PieChart>
          </ResponsiveContainer>
        </ChartCard>

        {/* Card: ETIQUETA POR ÁREA */}
        <ChartCard title="ETIQUETA POR ÁREA" subtitle="Clique numa barra para filtrar" titleColor="border-blue-600" compactHeight={200}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={barAreaData}
              layout="vertical"
              margin={{ left: -10, right: 30, top: 10, bottom: 10 }}
            >
              <CartesianGrid strokeDasharray="3 3" stroke="#27272a" horizontal={false} opacity={0.1} />
              <XAxis type="number" hide />
              <YAxis
                dataKey="name"
                type="category"
                tick={{ fill: '#a1a1aa', fontSize: 9, fontWeight: 900 }}
                axisLine={false}
                tickLine={false}
                width={110}
              />
              <Tooltip
                cursor={{ fill: 'rgba(255,255,255,0.05)' }}
                content={({ active, payload }: any) => {
                  if (!active || !payload?.length) return null
                  const data = payload[0]
                  return (
                    <div className="bg-zinc-950/90 text-white px-3 py-1.5 rounded-xl border border-zinc-800 text-[10px] font-black uppercase tracking-wider">
                      {data.name}: <span className="text-blue-400">{data.value}</span>
                    </div>
                  )
                }}
              />
              <Bar
                dataKey="value"
                radius={[0, 4, 4, 0]}
                label={{ position: 'right', fill: '#71717a', fontSize: 10, fontWeight: 900 }}
                barSize={14}
                cursor="pointer"
                onClick={(entry: any) => setFilterArea(prev => prev.length === 1 && prev[0] === entry.name ? [] : [entry.name])}
              >
                {barAreaData.map((entry, idx) => (
                  <Cell key={idx} fill="#0055b8" opacity={filterArea.length > 0 && !filterArea.includes(entry.name) ? 0.35 : 1} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </ChartCard>

        {/* Card: ETIQUETA POR MÓDULOS */}
        <ChartCard title="ETIQUETA POR MÓDULOS" subtitle="Clique numa barra para filtrar" titleColor="border-[#00a859]" compactHeight={200}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={barModuloData}
              layout="vertical"
              margin={{ left: -10, right: 30, top: 10, bottom: 10 }}
            >
              <CartesianGrid strokeDasharray="3 3" stroke="#27272a" horizontal={false} opacity={0.1} />
              <XAxis type="number" hide />
              <YAxis
                dataKey="name"
                type="category"
                tick={{ fill: '#a1a1aa', fontSize: 9, fontWeight: 900 }}
                axisLine={false}
                tickLine={false}
                width={110}
              />
              <Tooltip
                cursor={{ fill: 'rgba(255,255,255,0.05)' }}
                content={({ active, payload }: any) => {
                  if (!active || !payload?.length) return null
                  const data = payload[0]
                  return (
                    <div className="bg-zinc-950/90 text-white px-3 py-1.5 rounded-xl border border-zinc-800 text-[10px] font-black uppercase tracking-wider">
                      {data.name}: <span className="text-[#00a859]">{data.value}</span>
                    </div>
                  )
                }}
              />
              <Bar
                dataKey="value"
                radius={[0, 4, 4, 0]}
                label={{ position: 'right', fill: '#71717a', fontSize: 10, fontWeight: 900 }}
                barSize={14}
                cursor="pointer"
                onClick={(entry: any) => setFilterModulo(prev => prev.length === 1 && prev[0] === entry.name ? [] : [entry.name])}
              >
                {barModuloData.map((entry, idx) => (
                  <Cell key={idx} fill="#00a859" opacity={filterModulo.length > 0 && !filterModulo.includes(entry.name) ? 0.35 : 1} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </ChartCard>

      </div>

      {/* ─── ROW 3.3: ETIQUETA POR DETALHAMENTO DO PEDIDO (largo — labels longos, até 15 status) ─── */}
      <div className="grid grid-cols-1 gap-4 w-full">
        <ChartCard
          title="ETIQUETA POR DETALHAMENTO DO PEDIDO"
          subtitle="Placa, descrição e status do pedido — clique numa barra para filtrar"
          titleColor="border-violet-600"
          compactHeight={Math.max(220, barDetalhamentoData.length * 32)}
        >
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={barDetalhamentoData}
              layout="vertical"
              margin={{ left: -10, right: 30, top: 10, bottom: 10 }}
            >
              <CartesianGrid strokeDasharray="3 3" stroke="#27272a" horizontal={false} opacity={0.1} />
              <XAxis type="number" hide />
              <YAxis
                dataKey="name"
                type="category"
                tick={{ fill: '#a1a1aa', fontSize: 9, fontWeight: 900 }}
                axisLine={false}
                tickLine={false}
                width={200}
              />
              <Tooltip
                cursor={{ fill: 'rgba(255,255,255,0.05)' }}
                content={({ active, payload }: any) => {
                  if (!active || !payload?.length) return null
                  const data = payload[0]
                  return (
                    <div className="bg-zinc-950/90 text-white px-3 py-1.5 rounded-xl border border-zinc-800 text-[10px] font-black uppercase tracking-wider">
                      {data.name}: <span className="text-violet-400">{data.value}</span>
                    </div>
                  )
                }}
              />
              <Bar
                dataKey="value"
                radius={[0, 4, 4, 0]}
                label={{ position: 'right', fill: '#71717a', fontSize: 10, fontWeight: 900 }}
                barSize={14}
                cursor="pointer"
                onClick={(entry: any) => setFilterDetalhamento(prev => prev.length === 1 && prev[0] === entry.name ? [] : [entry.name])}
              >
                {barDetalhamentoData.map((entry, idx) => (
                  <Cell key={idx} fill="#7c3aed" opacity={filterDetalhamento.length > 0 && !filterDetalhamento.includes(entry.name) ? 0.35 : 1} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </ChartCard>
      </div>

      {/* ─── ROW 3.4: TENDÊNCIA MENSAL — ENCERRADAS X PENDENTES (ano inteiro, largo) ─── */}
      <div className="grid grid-cols-1 gap-4 w-full">
        <ChartCard
          title="TENDÊNCIA MENSAL — ENCERRADAS X PENDENTES"
          subtitle="Clique num mês para filtrar"
          titleColor="border-[#0055b8]"
          compactHeight={300}
          scrollable
          minWidth={Math.max(700, trendStatusData.length * 90)}
        >
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={trendStatusData} margin={{ top: 10, right: 10, left: -20, bottom: 10 }} barGap={4} barCategoryGap="25%">
              <CartesianGrid strokeDasharray="3 3" stroke="#27272a" vertical={false} opacity={0.1} />
              <XAxis dataKey="name" tick={{ fill: '#a1a1aa', fontSize: 9, fontWeight: 900 }} axisLine={false} tickLine={false} />
              <YAxis tick={{ fill: '#a1a1aa', fontSize: 9, fontWeight: 900 }} axisLine={false} tickLine={false} allowDecimals={false} />
              <Tooltip
                cursor={{ fill: 'rgba(255,255,255,0.05)' }}
                content={({ active, payload }: any) => {
                  if (!active || !payload?.length) return null
                  const data = payload[0].payload
                  return (
                    <div className="bg-zinc-950/90 text-white px-3 py-1.5 rounded-xl border border-zinc-800 text-[10px] font-black uppercase tracking-wider">
                      {data.name}: <span className="text-emerald-400">{data.encerrado} encerr.</span> / <span className="text-red-400">{data.pendente} pend.</span>
                    </div>
                  )
                }}
              />
              <Legend
                verticalAlign="top"
                align="right"
                height={24}
                iconType="circle"
                iconSize={8}
                wrapperStyle={{ fontSize: 9, fontWeight: 900, textTransform: 'uppercase', letterSpacing: '0.05em' }}
              />
              <Bar dataKey="encerrado" name="Encerrado" radius={[4, 4, 0, 0]} barSize={22} cursor="pointer" onClick={(entry: any) => setFilterMes(prev => prev === entry.name ? '' : entry.name)}>
                <LabelList dataKey="encerrado" position="top" fill="#16a34a" fontSize={10} fontWeight={900} formatter={(v: number) => v > 0 ? v : ''} />
                {trendStatusData.map((entry, idx) => (
                  <Cell key={idx} fill="#16a34a" opacity={filterMes && filterMes !== entry.name ? 0.3 : 1} />
                ))}
              </Bar>
              <Bar dataKey="pendente" name="Pendente" radius={[4, 4, 0, 0]} barSize={22} cursor="pointer" onClick={(entry: any) => setFilterMes(prev => prev === entry.name ? '' : entry.name)}>
                <LabelList dataKey="pendente" position="top" fill="#dc2626" fontSize={10} fontWeight={900} formatter={(v: number) => v > 0 ? v : ''} />
                {trendStatusData.map((entry, idx) => (
                  <Cell key={idx} fill="#dc2626" opacity={filterMes && filterMes !== entry.name ? 0.3 : 1} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </ChartCard>
      </div>

      {/* ─── ROW 3.5: BACKLOG POR TIPO DE EQUIPAMENTO ─── */}
      <div className="grid grid-cols-1 gap-4 w-full">
        <ChartCard
          title="BACKLOG POR TIPO DE EQUIPAMENTO"
          subtitle="Clique numa barra para filtrar"
          titleColor="border-emerald-600"
          compactHeight={320}
          headerExtra={
            <div className="flex items-center gap-3">
              <span className="flex items-center gap-1 text-[8px] font-bold uppercase tracking-wider text-zinc-500">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-600" /> Concluído
              </span>
              <span className="flex items-center gap-1 text-[8px] font-bold uppercase tracking-wider text-zinc-500">
                <span className="w-1.5 h-1.5 rounded-full bg-red-600" /> Pendente
              </span>
            </div>
          }
        >
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={barTipoStackData}
              layout="vertical"
              margin={{ left: -10, right: 40, top: 10, bottom: 10 }}
              barGap={3}
              barCategoryGap="30%"
            >
              <CartesianGrid strokeDasharray="3 3" stroke="#27272a" horizontal={false} opacity={0.1} />
              <XAxis type="number" hide />
              <YAxis
                dataKey="name"
                type="category"
                tick={{ fill: '#a1a1aa', fontSize: 9, fontWeight: 900 }}
                axisLine={false}
                tickLine={false}
                width={120}
              />
              <Tooltip
                cursor={{ fill: 'rgba(255,255,255,0.05)' }}
                content={({ active, payload }: any) => {
                  if (!active || !payload?.length) return null
                  const data = payload[0].payload
                  return (
                    <div className="bg-zinc-950/90 text-white px-3 py-1.5 rounded-xl border border-zinc-800 text-[10px] font-black uppercase tracking-wider">
                      {data.name}: <span className="text-emerald-400">{data.concluido} concl.</span> / <span className="text-red-400">{data.pendente} pend.</span>
                    </div>
                  )
                }}
              />
              <Bar
                dataKey="concluido"
                name="Concluído"
                radius={[0, 4, 4, 0]}
                barSize={12}
                cursor="pointer"
                onClick={(entry: any) => setFilterTipos(prev => prev.includes(entry.name) ? prev.filter(t => t !== entry.name) : [...prev, entry.name])}
              >
                <LabelList dataKey="concluido" position="right" fill="#16a34a" fontSize={10} fontWeight={900} formatter={(v: number) => v > 0 ? v : ''} />
                {barTipoStackData.map((entry, idx) => (
                  <Cell key={idx} fill="#16a34a" opacity={filterTipos.length > 0 && !filterTipos.includes(entry.name) ? 0.3 : 1} />
                ))}
              </Bar>
              <Bar
                dataKey="pendente"
                name="Pendente"
                radius={[0, 4, 4, 0]}
                barSize={12}
                cursor="pointer"
                onClick={(entry: any) => setFilterTipos(prev => prev.includes(entry.name) ? prev.filter(t => t !== entry.name) : [...prev, entry.name])}
              >
                <LabelList dataKey="pendente" position="right" fill="#dc2626" fontSize={10} fontWeight={900} formatter={(v: number) => v > 0 ? v : ''} />
                {barTipoStackData.map((entry, idx) => (
                  <Cell key={idx} fill="#dc2626" opacity={filterTipos.length > 0 && !filterTipos.includes(entry.name) ? 0.3 : 1} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </ChartCard>
      </div>

      {/* ─── ROW 3.6: STATUS DO BACKLOG POR PLACA (Concluído x Pendente lado a lado) ─── */}
      <div className="grid grid-cols-1 gap-4 w-full">
        <ChartCard
          title="STATUS DO BACKLOG POR PLACA"
          subtitle="Clique numa placa para filtrar"
          titleColor="border-blue-600"
          compactHeight={320}
          scrollable
          minWidth={Math.max(700, barPlacaStackData.length * 70)}
          headerExtra={
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="px-2 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 text-[8px] font-black uppercase">Total {placaResumo.total}</span>
              <span className="px-2 py-0.5 rounded bg-red-100 dark:bg-red-950/40 text-red-600 dark:text-red-400 text-[8px] font-black uppercase">Crit. A {placaResumo.critA}</span>
              <span className="px-2 py-0.5 rounded bg-yellow-100 dark:bg-yellow-950/40 text-yellow-700 dark:text-yellow-400 text-[8px] font-black uppercase">Crit. B {placaResumo.critB}</span>
            </div>
          }
          aboveChart={
            <div className="grid grid-cols-2 gap-3 mb-5">
              <div className="flex items-center gap-3 p-4 rounded-2xl bg-emerald-50 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-900/40">
                <span className="w-3 h-3 rounded-full bg-emerald-600 shrink-0" />
                <div>
                  <p className="text-[9px] font-black uppercase tracking-widest text-emerald-700 dark:text-emerald-400">Concluídas</p>
                  <p className="text-2xl font-black text-emerald-700 dark:text-emerald-400 leading-none mt-1">{placaResumo.concluidas}</p>
                </div>
              </div>
              <div className="flex items-center gap-3 p-4 rounded-2xl bg-red-50 dark:bg-red-950/20 border border-red-200 dark:border-red-900/40">
                <span className="w-3 h-3 rounded-full bg-red-600 shrink-0" />
                <div>
                  <p className="text-[9px] font-black uppercase tracking-widest text-red-700 dark:text-red-400">Pendentes</p>
                  <p className="text-2xl font-black text-red-700 dark:text-red-400 leading-none mt-1">{placaResumo.pendentes}</p>
                </div>
              </div>
            </div>
          }
        >
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={barPlacaStackData} margin={{ top: 10, right: 10, left: -20, bottom: 30 }} barGap={4} barCategoryGap="25%">
              <CartesianGrid strokeDasharray="3 3" stroke="#27272a" vertical={false} opacity={0.1} />
              <XAxis dataKey="name" tick={{ fill: '#a1a1aa', fontSize: 9, fontWeight: 900 }} axisLine={false} tickLine={false} angle={-45} textAnchor="end" interval={0} height={60} />
              <YAxis tick={{ fill: '#a1a1aa', fontSize: 9, fontWeight: 900 }} axisLine={false} tickLine={false} allowDecimals={false} />
              <Tooltip
                cursor={{ fill: 'rgba(255,255,255,0.05)' }}
                content={({ active, payload }: any) => {
                  if (!active || !payload?.length) return null
                  const data = payload[0].payload
                  return (
                    <div className="bg-zinc-950/90 text-white px-3 py-1.5 rounded-xl border border-zinc-800 text-[10px] font-black uppercase tracking-wider">
                      {data.name}: <span className="text-emerald-400">{data.concluido} concl.</span> / <span className="text-red-400">{data.pendente} pend.</span>
                    </div>
                  )
                }}
              />
              <Legend
                verticalAlign="top"
                align="right"
                height={24}
                iconType="circle"
                iconSize={8}
                wrapperStyle={{ fontSize: 9, fontWeight: 900, textTransform: 'uppercase', letterSpacing: '0.05em' }}
              />
              <Bar
                dataKey="concluido"
                name="Concluído"
                radius={[4, 4, 0, 0]}
                barSize={18}
                cursor="pointer"
                onClick={(entry: any) => setSearch(prev => prev === entry.name ? '' : entry.name)}
              >
                <LabelList dataKey="concluido" position="top" fill="#16a34a" fontSize={10} fontWeight={900} formatter={(v: number) => v > 0 ? v : ''} />
                {barPlacaStackData.map((entry, idx) => (
                  <Cell key={idx} fill="#16a34a" opacity={search && search !== entry.name ? 0.3 : 1} />
                ))}
              </Bar>
              <Bar
                dataKey="pendente"
                name="Pendente"
                radius={[4, 4, 0, 0]}
                barSize={18}
                cursor="pointer"
                onClick={(entry: any) => setSearch(prev => prev === entry.name ? '' : entry.name)}
              >
                <LabelList dataKey="pendente" position="top" fill="#dc2626" fontSize={10} fontWeight={900} formatter={(v: number) => v > 0 ? v : ''} />
                {barPlacaStackData.map((entry, idx) => (
                  <Cell key={idx} fill="#dc2626" opacity={search && search !== entry.name ? 0.3 : 1} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </ChartCard>
      </div>

      {/* ─── ROW 3.7: HORAS DE BACKLOG PENDENTE ACUMULADAS POR PLACA ─── */}
      <div className="grid grid-cols-1 gap-4 w-full">
        <ChartCard
          title="HORAS DE BACKLOG PENDENTE POR PLACA"
          subtitle="Horas acumuladas em aberto (Crítica A x Normal) — clique numa placa para filtrar"
          titleColor="border-indigo-600"
          compactHeight={320}
          hasData={horasPorPlacaData.length > 0}
          scrollable
          minWidth={Math.max(700, horasPorPlacaData.length * 70)}
          headerExtra={
            <span className="px-2 py-0.5 rounded bg-indigo-100 dark:bg-indigo-950/40 text-indigo-600 dark:text-indigo-400 text-[8px] font-black uppercase">
              Total {parsedBacklogHours.totalHoras.toFixed(1)}h
            </span>
          }
        >
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={horasPorPlacaData} margin={{ top: 20, right: 10, left: -20, bottom: 30 }} barCategoryGap="25%">
              <CartesianGrid strokeDasharray="3 3" stroke="#27272a" vertical={false} opacity={0.1} />
              <XAxis dataKey="name" tick={{ fill: '#a1a1aa', fontSize: 9, fontWeight: 900 }} axisLine={false} tickLine={false} angle={-45} textAnchor="end" interval={0} height={60} />
              <YAxis tick={{ fill: '#a1a1aa', fontSize: 9, fontWeight: 900 }} axisLine={false} tickLine={false} unit="h" />
              <Tooltip
                cursor={{ fill: 'rgba(255,255,255,0.05)' }}
                content={({ active, payload }: any) => {
                  if (!active || !payload?.length) return null
                  const data = payload[0].payload
                  return (
                    <div className="bg-zinc-950/90 text-white px-3 py-1.5 rounded-xl border border-zinc-800 text-[10px] font-black uppercase tracking-wider">
                      {data.name}: <span className="text-red-400">{data.horasCriticas}h crít.</span> / <span className="text-amber-400">{data.horasNormais}h normal</span> = {data.total}h
                    </div>
                  )
                }}
              />
              <Legend
                verticalAlign="top"
                align="right"
                height={24}
                iconType="circle"
                iconSize={8}
                wrapperStyle={{ fontSize: 9, fontWeight: 900, textTransform: 'uppercase', letterSpacing: '0.05em' }}
              />
              <Bar
                dataKey="horasCriticas"
                name="Crítica A"
                stackId="horas"
                radius={[0, 0, 0, 0]}
                barSize={28}
                cursor="pointer"
                onClick={(entry: any) => setSearch(prev => prev === entry.name ? '' : entry.name)}
              >
                {horasPorPlacaData.map((entry, idx) => (
                  <Cell key={idx} fill="#dc2626" opacity={search && search !== entry.name ? 0.3 : 1} />
                ))}
              </Bar>
              <Bar
                dataKey="horasNormais"
                name="Normal"
                stackId="horas"
                radius={[4, 4, 0, 0]}
                barSize={28}
                cursor="pointer"
                onClick={(entry: any) => setSearch(prev => prev === entry.name ? '' : entry.name)}
              >
                <LabelList dataKey="total" position="top" fill="#4f46e5" fontSize={10} fontWeight={900} formatter={(v: number) => `${v}h`} />
                {horasPorPlacaData.map((entry, idx) => (
                  <Cell key={idx} fill="#f59e0b" opacity={search && search !== entry.name ? 0.3 : 1} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </ChartCard>
      </div>

      {/* ─── ROW 4: DETALHAMENTO DO BACKLOG ─────────────────────────────────────────── */}
      <div className="bg-white dark:bg-[#12141c] border border-zinc-200 dark:border-zinc-800 rounded-3xl shadow-sm overflow-hidden flex flex-col w-full">
        <div className="px-6 py-4 border-b border-zinc-100 dark:border-zinc-800 bg-zinc-50/50 dark:bg-zinc-900/30 flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-xs font-black uppercase tracking-widest text-zinc-800 dark:text-zinc-200">
            DETALHAMENTO DO BACKLOG
          </h3>
          <div className="flex items-center gap-3">
            {/* Filtro rápido por Detalhamento do Pedido, direto acima da tabela — o mesmo
                campo também filtra ao clicar numa barra do gráfico "Etiqueta por
                Detalhamento do Pedido" (compartilham o estado filterDetalhamento). */}
            <CheckboxMultiSelect
              values={filterDetalhamento}
              onChange={setFilterDetalhamento}
              options={DETALHAMENTO_PEDIDO_SUGESTOES.map(d => ({ value: d, label: d }))}
              placeholder="Detalhamento: Todos"
              className="[&>button]:text-[9px] [&>button]:py-1.5"
            />
            <span className="text-[8px] font-black uppercase tracking-widest px-2 py-0.5 bg-zinc-100 dark:bg-zinc-800 text-zinc-500 rounded">
              {filtered.length} itens listados
            </span>
          </div>
        </div>

        <div className="overflow-x-auto custom-scrollbar max-h-[360px]">
          <table className="w-full text-left border-collapse text-[10px] font-semibold">
            <thead>
              <tr className="bg-zinc-50 dark:bg-[#161822] text-zinc-400 border-b border-zinc-100 dark:border-zinc-800 font-bold uppercase tracking-wider">
                <th className="px-4 py-3">Placa / TAG</th>
                <th className="px-4 py-3">Módulo</th>
                <th className="px-4 py-3">Motivo do Status</th>
                <th className="px-4 py-3 text-center">Criticidade</th>
                <th className="px-4 py-3 text-center">Status</th>
                <th className="px-4 py-3">Detalhamento do Pedido</th>
                <th className="px-4 py-3 text-center">Abertura</th>
                <th className="px-4 py-3 text-center">Fechamento</th>
                <th className="px-4 py-3 text-right">Dias Fechado</th>
                <th className="px-4 py-3 text-right">Dias Pendente</th>
                <th className="px-4 py-3 text-right">Tempo Est.</th>
                <th className="px-4 py-3 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-50 dark:divide-zinc-800/50">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={12} className="px-4 py-12 text-center text-zinc-400 font-bold uppercase tracking-widest italic">
                    Nenhum backlog correspondente aos filtros ativos.
                  </td>
                </tr>
              ) : (
                paginatedFiltered.map((item) => {
                  const prioColor = CRITICIDADE_COLORS[item.mappedCriticidade] || { bg: 'bg-zinc-100', text: 'text-zinc-500' }
                  const statColor = STATUS_COLORS[item.mappedStatus] || { bg: 'bg-zinc-100 border-zinc-200', text: 'text-zinc-500' }

                  let agingBg = 'bg-emerald-50 dark:bg-emerald-950/20 text-emerald-700 dark:text-emerald-400'
                  if (item.diasPendente !== null) {
                    if (item.diasPendente > 30) {
                      agingBg = 'bg-red-50 dark:bg-red-950/20 text-red-600 dark:text-red-400'
                    } else if (item.diasPendente > 15) {
                      agingBg = 'bg-amber-50 dark:bg-amber-950/20 text-amber-600 dark:text-amber-400'
                    }
                  }

                  return (
                    <tr
                      key={item.id}
                      className="hover:bg-zinc-50/50 dark:hover:bg-zinc-900/20 transition-all cursor-pointer group"
                      onClick={() => onQuickView(item)}
                    >
                      <td className="px-4 py-3 font-black text-zinc-900 dark:text-zinc-50">
                        <span className="flex items-center gap-1.5">
                          {item.frota}
                          {item._isPendingSync && (
                            <span className="inline-flex items-center gap-1 text-[8px] text-amber-500 font-bold" title="Pendente de sincronização offline">
                              <RefreshCw size={8} className="animate-spin" />
                            </span>
                          )}
                        </span>
                        {item.tag && <span className="block text-[8px] text-zinc-400 font-bold mt-0.5">{item.tag}</span>}
                      </td>
                      <td className="px-4 py-3 text-zinc-500 dark:text-zinc-400 uppercase font-bold">
                        {item.modulo || 'N/A'}
                      </td>
                      <td className="px-4 py-3 max-w-[200px] truncate text-zinc-600 dark:text-zinc-400 font-bold">
                        {item.descricao || '—'}
                      </td>
                      <td className="px-4 py-3 text-center">
                        <span className={cn("px-2 py-0.5 rounded text-[8px] font-black uppercase tracking-widest", prioColor.bg, prioColor.text)}>
                          {item.mappedCriticidade}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-center">
                        <span className={cn("px-2 py-0.5 rounded border text-[8px] font-black uppercase tracking-widest", statColor.bg, statColor.text)}>
                          {item.mappedStatus}
                        </span>
                      </td>
                      <td className="px-4 py-3 max-w-[180px] truncate text-zinc-600 dark:text-zinc-400 font-bold">
                        {item.detalhamento || '—'}
                      </td>
                      <td className="px-4 py-3 text-center text-zinc-500 dark:text-zinc-400 font-bold font-mono whitespace-nowrap">
                        {item.data_evidencia ? item.data_evidencia.split('T')[0].split('-').reverse().join('/') : '—'}
                      </td>
                      <td className="px-4 py-3 text-center text-zinc-500 dark:text-zinc-400 font-bold font-mono whitespace-nowrap">
                        {item.data_conclusao ? item.data_conclusao.split('T')[0].split('-').reverse().join('/') : '—'}
                      </td>
                      <td className="px-4 py-3 text-right font-mono">
                        {item.diasFechado !== null ? (
                          <span className="px-2 py-0.5 rounded font-black bg-zinc-100 dark:bg-zinc-800/80 text-zinc-600 dark:text-zinc-400 text-[9px]">
                            {item.diasFechado} d
                          </span>
                        ) : '—'}
                      </td>
                      <td className="px-4 py-3 text-right font-mono">
                        {item.diasPendente !== null ? (
                          <span className={cn("px-2 py-0.5 rounded font-black text-[9px]", agingBg)}>
                            {item.diasPendente} d
                          </span>
                        ) : '—'}
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-bold text-zinc-600 dark:text-zinc-400">
                        {item.tempo_execucao || '—'}
                      </td>
                      <td className="px-4 py-3 text-right" onClick={e => e.stopPropagation()}>
                        <div className="flex justify-end items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                          <button
                            onClick={() => onEdit(item)}
                            className="p-1 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-400 hover:text-blue-500 rounded transition-colors"
                            title="Editar"
                          >
                            <Edit3 size={12} />
                          </button>
                          <button
                            onClick={() => onDelete(item.id)}
                            className="p-1 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-400 hover:text-red-500 rounded transition-colors"
                            title="Excluir"
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Footer */}
        {totalPages > 1 && (
          <div className="p-3 border-t border-zinc-100 dark:border-zinc-800/80 flex items-center justify-between bg-zinc-50/30 dark:bg-zinc-900/10">
            <p className="text-[9px] font-bold text-zinc-500 uppercase tracking-widest">
              Página {currentPage} de {totalPages}
            </p>
            <div className="flex gap-1.5">
              <button
                onClick={() => setCurrentPage(prev => Math.max(1, prev - 1))}
                disabled={currentPage === 1}
                className="p-1 border border-zinc-200 dark:border-zinc-800 rounded-lg hover:bg-white dark:hover:bg-zinc-900 disabled:opacity-50 transition-all font-bold text-zinc-600 dark:text-zinc-400"
              >
                <ChevronLeft size={14} />
              </button>
              <button
                onClick={() => setCurrentPage(prev => Math.min(totalPages, prev + 1))}
                disabled={currentPage === totalPages}
                className="p-1 border border-zinc-200 dark:border-zinc-800 rounded-lg hover:bg-white dark:hover:bg-zinc-900 disabled:opacity-50 transition-all font-bold text-zinc-600 dark:text-zinc-400"
              >
                <ChevronRight size={14} />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* ─── ROW 5: MECÂNICOS ─────────────────────────────────────────── */}
      {(() => {
        const mecanicosGrid = (chartHeight: number) => (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Gráfico Recharts de Barras Empilhadas */}
            <div className="lg:col-span-2 bg-zinc-50/50 dark:bg-zinc-950/20 border border-zinc-150 dark:border-zinc-900 rounded-2xl p-4" style={{ height: chartHeight }}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={topMechanicChartData}
                  margin={{ top: 20, right: 10, left: -20, bottom: 5 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#27272a" vertical={false} opacity={0.1} />
                  <XAxis dataKey="name" tick={{ fill: '#a1a1aa', fontSize: 9, fontWeight: 900 }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fill: '#a1a1aa', fontSize: 9, fontWeight: 900 }} axisLine={false} tickLine={false} />
                  <Tooltip
                    cursor={{ fill: 'rgba(255,255,255,0.03)' }}
                    content={({ active, payload }: any) => {
                      if (!active || !payload?.length) return null
                      const data = payload[0].payload
                      return (
                        <div className="bg-zinc-950/95 text-white p-4 rounded-2xl border border-zinc-800 text-[10px] font-black uppercase tracking-wider flex flex-col gap-1.5 shadow-2xl">
                          <span className="text-indigo-400 border-b border-zinc-800 pb-1 mb-1 font-extrabold">{data.name}</span>
                          <span className="flex items-center justify-between gap-4">Pendentes: <span className="text-yellow-400 font-extrabold">{data.pendente}</span></span>
                          <span className="flex items-center justify-between gap-4">Programados: <span className="text-green-400 font-extrabold">{data.programado}</span></span>
                          <span className="flex items-center justify-between gap-4">Encerrados: <span className="text-zinc-400 font-extrabold">{data.encerrado}</span></span>
                          <span className="flex items-center justify-between gap-4 text-orange-400 border-t border-zinc-800 pt-1 mt-1 font-extrabold">Média Aging: <span>{data.avgAging} dias</span></span>
                        </div>
                      )
                    }}
                  />
                  <Legend
                    verticalAlign="top"
                    height={36}
                    wrapperStyle={{ fontSize: 9, fontWeight: 900, textTransform: 'uppercase', letterSpacing: '0.1em' }}
                  />
                  <Bar dataKey="pendente" name="Pendente" stackId="a" fill="#ca8a04" />
                  <Bar dataKey="programado" name="Programado" stackId="a" fill="#16a34a" />
                  <Bar dataKey="encerrado" name="Encerrado" stackId="a" fill="#475569" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>

            {/* Listagem de cards de mecânicos */}
            <div className="flex flex-col gap-2 overflow-y-auto custom-scrollbar pr-1" style={{ maxHeight: chartHeight }}>
              <span className="text-[9px] font-black text-zinc-400 uppercase tracking-widest block mb-1">Selecione para Filtrar</span>
              {mechanicStats.map(s => {
                const isSelected = filterMecanico.includes(s.name);
                return (
                  <div
                    key={s.name}
                    onClick={() => setFilterMecanico(prev => prev.length === 1 && prev[0] === s.name ? [] : [s.name])}
                    className={cn(
                      "p-3 rounded-2xl border transition-all cursor-pointer flex items-center justify-between hover:scale-[1.02] shadow-sm select-none",
                      isSelected
                        ? "bg-indigo-600 border-indigo-500 text-white shadow-indigo-600/20"
                        : "bg-zinc-50/50 dark:bg-zinc-900/40 border-zinc-150 dark:border-zinc-800 hover:bg-zinc-100 dark:hover:bg-zinc-800/60 text-zinc-700 dark:text-zinc-300"
                    )}
                  >
                    <div>
                      <p className="text-[10px] font-black uppercase tracking-tight">{s.name}</p>
                      <p className={cn("text-[8px] font-bold mt-0.5", isSelected ? "text-indigo-200" : "text-zinc-400")}>
                        Média de Pendências: <span className="font-extrabold">{s.avgAging} dias em aberto</span>
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className={cn("px-1.5 py-0.5 rounded text-[8px] font-black", isSelected ? "bg-white/10 text-white" : "bg-zinc-200 dark:bg-zinc-800 text-zinc-500")}>
                        Total: {s.total}
                      </span>
                      <div className="flex gap-0.5">
                        <span className="w-1.5 h-1.5 rounded-full bg-yellow-500" title={`Pendentes: ${s.pendente}`} />
                        <span className="w-1.5 h-1.5 rounded-full bg-green-500" title={`Programados: ${s.programado}`} />
                        <span className="w-1.5 h-1.5 rounded-full bg-slate-500" title={`Encerrados: ${s.encerrado}`} />
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        )

        return (
          <div className="bg-white dark:bg-[#12141c] border border-zinc-200 dark:border-zinc-800 rounded-3xl p-6 shadow-sm flex flex-col gap-4 w-full">
            <div className="flex items-center justify-between border-l-4 border-indigo-600 pl-3 flex-wrap gap-2">
              <div>
                <h3 className="text-xs font-black uppercase tracking-widest text-zinc-800 dark:text-zinc-200">
                  DISTRIBUIÇÃO DE ETIQUETAS POR MECÂNICO
                </h3>
                <p className="text-[9px] text-zinc-500 font-bold uppercase tracking-widest mt-0.5">
                  Visão de Pendentes, Programados e Encerrados
                </p>
              </div>
              <div className="flex items-center gap-2">
                {filterMecanico.length > 0 && (
                  <button
                    onClick={() => setFilterMecanico([])}
                    className="text-[9px] font-black text-red-500 hover:text-red-400 uppercase tracking-widest border border-red-500/20 px-3 py-1 rounded-xl bg-red-500/5 transition-colors"
                  >
                    ✕ Limpar Filtro
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setMecanicosExpanded(true)}
                  className="p-1.5 rounded-lg text-zinc-400 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/30 transition-colors shrink-0"
                  title="Expandir"
                >
                  <Maximize2 size={14} />
                </button>
              </div>
            </div>

            {mecanicosGrid(320)}

            {mecanicosExpanded && mecanicosMounted && createPortal(
              <div
                className="fixed inset-0 z-[999] flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm animate-in fade-in duration-150"
                onClick={() => setMecanicosExpanded(false)}
              >
                <div
                  className="relative w-full max-w-6xl max-h-[90vh] overflow-y-auto custom-scrollbar bg-white dark:bg-[#12141c] rounded-3xl shadow-2xl border border-zinc-200 dark:border-zinc-800 p-6 animate-in zoom-in-95 duration-150"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="flex items-center justify-between gap-3 mb-5 flex-wrap">
                    <div>
                      <h3 className="text-sm font-black uppercase tracking-widest text-zinc-800 dark:text-zinc-200">
                        DISTRIBUIÇÃO DE ETIQUETAS POR MECÂNICO
                      </h3>
                      <p className="text-[9px] text-zinc-400 font-bold uppercase tracking-widest mt-0.5">
                        Visão de Pendentes, Programados e Encerrados
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setMecanicosExpanded(false)}
                      className="p-2 rounded-xl hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 transition-colors"
                      title="Fechar"
                    >
                      <X size={18} />
                    </button>
                  </div>
                  {mecanicosGrid(500)}
                </div>
              </div>,
              document.body
            )}
          </div>
        )
      })()}

      {/* ─── PROVISÃO DE DISPONIBILIDADE MECÂNICA (DM) & ASSISTENTE DE IA ─── */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 w-full animate-in fade-in duration-700">
        {/* Coluna 1: Métricas de Provisão (DM) */}
        <div className="lg:col-span-1 bg-white dark:bg-[#12141c] border border-zinc-200 dark:border-zinc-800 rounded-3xl p-5 flex flex-col justify-between shadow-sm">
          <div>
            <div className="border-l-4 border-indigo-500 pl-3 mb-4">
              <h3 className="text-xs font-black uppercase tracking-widest text-zinc-800 dark:text-zinc-200">
                PROVISÃO DE IMPACTO NA DM
              </h3>
              <p className="text-[9px] text-zinc-500 font-bold uppercase tracking-widest mt-0.5">
                Simulações baseadas nas horas de backlog
              </p>
            </div>

            <div className="space-y-4">
              {/* Card 1: Horas de Backlog */}
              <div className="p-3 bg-zinc-50 dark:bg-[#1c1e26] border border-zinc-200 dark:border-zinc-800/80 rounded-2xl flex items-center justify-between">
                <div>
                  <p className="text-[9px] font-black text-zinc-400 uppercase tracking-wider">Horas de Backlog Ativo</p>
                  <p className="text-xl font-black text-zinc-800 dark:text-zinc-100 mt-0.5">{parsedBacklogHours.totalHoras} hrs</p>
                </div>
                <div className="p-2 bg-indigo-50 dark:bg-indigo-950/40 text-indigo-600 dark:text-indigo-400 rounded-xl">
                  <Clock size={20} />
                </div>
              </div>

              {/* Card 2: Cenário A Planejado */}
              <div className="p-3 bg-zinc-50 dark:bg-[#1c1e26] border border-zinc-200 dark:border-zinc-800/80 rounded-2xl flex items-center justify-between">
                <div>
                  <p className="text-[9px] font-black text-zinc-400 uppercase tracking-wider">Cenário A (Planejado)</p>
                  <p className="text-sm font-bold text-zinc-500 dark:text-zinc-400 mt-0.5">
                    Queda Prevista: <span className="text-amber-600 dark:text-amber-400 font-black">-{((parsedBacklogHours.totalHoras / horasTotaisFrota) * 100).toFixed(2)}%</span>
                  </p>
                </div>
                <div className="p-2 bg-amber-50 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400 rounded-xl">
                  <TrendingDown size={20} />
                </div>
              </div>

              {/* Card 3: Cenário B Corretivo */}
              <div className="p-3 bg-zinc-50 dark:bg-[#1c1e26] border border-zinc-200 dark:border-zinc-800/80 rounded-2xl flex items-center justify-between">
                <div>
                  <p className="text-[9px] font-black text-zinc-400 uppercase tracking-wider">Cenário B (Risco de Quebra)</p>
                  <p className="text-sm font-bold text-zinc-500 dark:text-zinc-400 mt-0.5">
                    Queda Projetada: <span className="text-red-600 dark:text-red-400 font-black">-{(((parsedBacklogHours.horasCriticas * 1.8 + parsedBacklogHours.horasNormais * 0.5) / horasTotaisFrota) * 100).toFixed(2)}%</span>
                  </p>
                </div>
                <div className="p-2 bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-400 rounded-xl">
                  <ShieldAlert size={20} />
                </div>
              </div>
            </div>
          </div>

          <div className="text-[9px] text-zinc-400 dark:text-zinc-500 font-medium leading-normal mt-4 border-t border-zinc-100 dark:border-zinc-800/80 pt-3">
            * Projeção baseada em frota de {numMaquinas} máquinas operando 24h/dia (total de {horasTotaisFrota}h/mês). Fator de corretiva projeta 1.8h de indisponibilidade por hora crítica de backlog devido ao tempo de socorro e quebra.
          </div>
        </div>

        {/* Coluna 2: Assistente de IA EUNAMAN */}
        <div className="lg:col-span-2 bg-[#12141c] border border-zinc-200 dark:border-zinc-800 rounded-3xl p-6 shadow-sm flex flex-col justify-between relative overflow-hidden group">
          <div className="absolute -right-24 -top-24 w-48 h-48 bg-indigo-500/5 rounded-full blur-3xl" />

          <div>
            <div className="flex items-center justify-between mb-4 border-b border-zinc-100 dark:border-zinc-800/80 pb-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-100 dark:border-indigo-900 rounded-2xl flex items-center justify-center text-white relative shadow-sm">
                  <span className="text-xl">🤖</span>
                  <span className="absolute bottom-0 right-0 w-2.5 h-2.5 bg-emerald-500 border-2 border-white dark:border-[#12141c] rounded-full animate-pulse" />
                </div>
                <div>
                  <h3 className="text-sm font-black text-indigo-600 dark:text-indigo-400 uppercase tracking-wide">
                    Assistente de IA EUNAMAN
                  </h3>
                  <p className="text-[9px] text-zinc-500 font-bold uppercase tracking-widest">
                    Análise Preditiva & Diagnóstico
                  </p>
                </div>
              </div>

              <span className="px-2 py-0.5 bg-indigo-50 dark:bg-indigo-950/20 border border-indigo-150 dark:border-indigo-900 rounded-full text-[8px] font-black uppercase text-indigo-600 dark:text-indigo-400 tracking-widest shadow-sm">
                Modelo Ativo
              </span>
            </div>

            <div className="max-h-[220px] overflow-y-auto pr-1 custom-scrollbar">
              {formatAIMarkdown(aiExplanation)}
            </div>
          </div>

          <div className="flex items-center gap-2 mt-4 pt-3 border-t border-zinc-100 dark:border-zinc-850">
            <span className="text-[8px] text-zinc-400 font-black uppercase tracking-widest">Ações sugeridas:</span>
            <span className="text-[9px] text-indigo-600 dark:text-indigo-400 font-bold flex items-center gap-0.5">
              Priorizar backlogs com Criticidade A
            </span>
          </div>
        </div>
      </div>

      {/* ─── ROW 6: PROG. E EXECUÇÃO / RCS ─────────────────────────────────────────── */}
      <div className="flex flex-col gap-4 w-full">
        <div className="border-l-4 border-rose-600 pl-3">
          <h2 className="text-xl font-black uppercase tracking-tight text-zinc-900 dark:text-zinc-100">
            PROG. E EXECUÇÃO / RCS
          </h2>
          <p className="text-[10px] text-zinc-500 font-bold uppercase tracking-widest mt-0.5">
            Tempo de programação, resolução e situação das requisições de compra
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 w-full">
          {/* Card: TEMPO MÉDIO P/ PROG. MANUTENÇÃO */}
          <ChartCard
            title="TEMPO MÉDIO P/ PROG. MANUTENÇÃO"
            subtitle="Dias entre evidência e programação, por semana"
            titleColor="border-indigo-600"
            compactHeight={220}
            hasData={tempoMedioProgPorSemana.length > 0}
          >
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={tempoMedioProgPorSemana} margin={{ top: 10, right: 10, left: -20, bottom: 5 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#27272a" vertical={false} opacity={0.1} />
                <XAxis dataKey="name" tick={{ fill: '#a1a1aa', fontSize: 8, fontWeight: 900 }} axisLine={false} tickLine={false} interval={Math.ceil(tempoMedioProgPorSemana.length / 15)} />
                <YAxis tick={{ fill: '#a1a1aa', fontSize: 9, fontWeight: 900 }} axisLine={false} tickLine={false} />
                <Tooltip
                  cursor={{ fill: 'rgba(255,255,255,0.05)' }}
                  content={({ active, payload }: any) => {
                    if (!active || !payload?.length) return null
                    const data = payload[0].payload
                    return (
                      <div className="bg-zinc-950/90 text-white px-3 py-1.5 rounded-xl border border-zinc-800 text-[10px] font-black uppercase tracking-wider">
                        {data.name}: <span className="text-indigo-400">{data.value} dias</span>
                      </div>
                    )
                  }}
                />
                <Bar dataKey="value" fill="#4f46e5" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </ChartCard>

          {/* Card: TEMPO MÉDIO RESOLUÇÃO */}
          <ChartCard
            title="TEMPO MÉDIO RESOLUÇÃO"
            subtitle="Dias entre evidência e conclusão, por semana"
            titleColor="border-rose-600"
            compactHeight={220}
            hasData={tempoMedioResolucaoPorSemana.length > 0}
          >
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={tempoMedioResolucaoPorSemana} margin={{ top: 10, right: 10, left: -20, bottom: 5 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#27272a" vertical={false} opacity={0.1} />
                <XAxis dataKey="name" tick={{ fill: '#a1a1aa', fontSize: 8, fontWeight: 900 }} axisLine={false} tickLine={false} interval={Math.ceil(tempoMedioResolucaoPorSemana.length / 15)} />
                <YAxis tick={{ fill: '#a1a1aa', fontSize: 9, fontWeight: 900 }} axisLine={false} tickLine={false} />
                <Tooltip
                  cursor={{ fill: 'rgba(255,255,255,0.05)' }}
                  content={({ active, payload }: any) => {
                    if (!active || !payload?.length) return null
                    const data = payload[0].payload
                    return (
                      <div className="bg-zinc-950/90 text-white px-3 py-1.5 rounded-xl border border-zinc-800 text-[10px] font-black uppercase tracking-wider">
                        {data.name}: <span className="text-rose-400">{data.value} dias</span>
                      </div>
                    )
                  }}
                />
                <Bar dataKey="value" fill="#e11d48" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </ChartCard>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4 w-full">
          {/* Card: TIPO DE PEDIDO */}
          <ChartCard
            title="TIPO DE PEDIDO"
            titleColor="border-amber-500"
            compactHeight={200}
            hasData={tipoPedidoPieData.length > 0}
          >
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={tipoPedidoPieData}
                  cx="50%"
                  cy="50%"
                  innerRadius={45}
                  outerRadius={70}
                  paddingAngle={3}
                  dataKey="value"
                  nameKey="name"
                  label={({ value }) => value}
                  labelLine={false}
                >
                  {tipoPedidoPieData.map((entry, idx) => (
                    <Cell key={idx} fill={TIPO_PEDIDO_COLORS[entry.name] || '#cbd5e1'} stroke="transparent" />
                  ))}
                </Pie>
                <Tooltip
                  content={({ active, payload }: any) => {
                    if (!active || !payload?.length) return null
                    const data = payload[0]
                    return (
                      <div className="bg-zinc-950/90 text-white px-3 py-1.5 rounded-xl border border-zinc-800 text-[10px] font-black uppercase tracking-wider">
                        {data.name}: <span className="text-amber-400">{data.value}</span>
                      </div>
                    )
                  }}
                />
                <Legend wrapperStyle={{ fontSize: 9, fontWeight: 900, textTransform: 'uppercase' }} />
              </PieChart>
            </ResponsiveContainer>
          </ChartCard>

          {/* Card: TEMPO MÉDIO P/ ABERTURA DE REQUISIÇÃO */}
          <ChartCard
            title="TEMPO MÉDIO P/ ABERTURA DE REQUISIÇÃO"
            subtitle="Dias entre evidência e Data da RC, por tipo"
            titleColor="border-cyan-600"
            compactHeight={200}
            hasData={tempoMedioAberturaReqData.length > 0}
          >
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={tempoMedioAberturaReqData} layout="vertical" margin={{ left: -10, right: 30, top: 10, bottom: 10 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#27272a" horizontal={false} opacity={0.1} />
                <XAxis type="number" hide />
                <YAxis dataKey="name" type="category" tick={{ fill: '#a1a1aa', fontSize: 9, fontWeight: 900 }} axisLine={false} tickLine={false} width={80} />
                <Tooltip
                  cursor={{ fill: 'rgba(255,255,255,0.05)' }}
                  content={({ active, payload }: any) => {
                    if (!active || !payload?.length) return null
                    const data = payload[0].payload
                    return (
                      <div className="bg-zinc-950/90 text-white px-3 py-1.5 rounded-xl border border-zinc-800 text-[10px] font-black uppercase tracking-wider">
                        {data.name}: <span className="text-cyan-400">{data.value} dias</span>
                      </div>
                    )
                  }}
                />
                <Bar dataKey="value" fill="#0891b2" radius={[0, 4, 4, 0]} barSize={14} label={{ position: 'right', fill: '#71717a', fontSize: 9, fontWeight: 900 }} />
              </BarChart>
            </ResponsiveContainer>
          </ChartCard>

          {/* Card: SITUAÇÃO R.C */}
          <ChartCard
            title="SITUAÇÃO R.C"
            titleColor="border-emerald-600"
            compactHeight={200}
            hasData={situacaoRcData.length > 0}
          >
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={situacaoRcData} layout="vertical" margin={{ left: -10, right: 40, top: 10, bottom: 10 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#27272a" horizontal={false} opacity={0.1} />
                <XAxis type="number" hide />
                <YAxis dataKey="name" type="category" tick={{ fill: '#a1a1aa', fontSize: 9, fontWeight: 900 }} axisLine={false} tickLine={false} width={95} />
                <Tooltip
                  cursor={{ fill: 'rgba(255,255,255,0.05)' }}
                  content={({ active, payload }: any) => {
                    if (!active || !payload?.length) return null
                    const data = payload[0].payload
                    return (
                      <div className="bg-zinc-950/90 text-white px-3 py-1.5 rounded-xl border border-zinc-800 text-[10px] font-black uppercase tracking-wider">
                        {data.name}: <span className="text-emerald-400">{data.value}</span>
                      </div>
                    )
                  }}
                />
                <Bar dataKey="value" radius={[0, 4, 4, 0]} barSize={16} label={{ position: 'right', fill: '#71717a', fontSize: 10, fontWeight: 900 }}>
                  {situacaoRcData.map((entry, idx) => (
                    <Cell key={idx} fill={SITUACAO_RC_COLORS[entry.name] || '#94a3b8'} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </ChartCard>
        </div>
      </div>

    </div>
  )
}
