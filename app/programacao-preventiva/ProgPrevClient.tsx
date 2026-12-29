"use client"

import { useState, useTransition, useMemo, useCallback, useRef } from "react"
import jsPDF from "jspdf"
import html2canvas from "html2canvas"
import {
  ResponsiveContainer, ComposedChart, Bar, Line, XAxis, YAxis,
  CartesianGrid, Tooltip as ReTooltip, Legend, Cell, PieChart, Pie, BarChart, LabelList
} from "recharts"
import { SearchableSelect } from '@/components/SearchableSelect'
import { CheckboxMultiSelect } from '@/components/checkbox-multi-select'
import { Plus, Pencil, Trash2, Check, X, Calendar, ChevronLeft, ChevronRight, RefreshCw, ShieldOff, Download, Upload, CalendarClock, FileDown, Loader2 } from "lucide-react"
import { useAuth } from "@/components/auth-context"
import type { ProgSemanal } from "./actions"
import {
  criarProgSemanal, atualizarProgSemanal, excluirProgSemanal,
  atualizarStatusProgSemanal,
} from "./actions"
import { useOffline } from "@/components/offline-provider"
import { localDb } from "@/lib/offline-db"
import { mondayOfISOWeek, sundayOfISOWeek } from "./week-utils"
import * as XLSX from "xlsx"
import ImportProgPrevModal from "./ImportProgPrevModal"

// ─── Constants ───────────────────────────────────────────────────────────────
const MESES = ["Janeiro","Fevereiro","Março","Abril","Maio","Junho","Julho","Agosto","Setembro","Outubro","Novembro","Dezembro"]
const MESES_A = ["Jan","Fev","Mar","Abr","Mai","Jun","Jul","Ago","Set","Out","Nov","Dez"]
const ORDINAL = ["","1ª","2ª","3ª","4ª","5ª","6ª"]
const CATS = ["COMBOIO","MUNCK","PIPA","MULI","MULT","CARREGAMENTO","OUTROS"]
const STATUS_OPT = ["PROGRAMADO","EM ANDAMENTO","CONCLUÍDO","REPROGRAMADO","CANCELADO"]
const TIPO_OPT   = ["PREVENTIVA","DOCUMENTAÇÃO"]
const PIE_COLORS = ["#22c55e","#3b82f6","#f59e0b","#ef4444","#8b5cf6"]
// Colunas da tabela semanal — igual à planilha externa (inclui Tipo de Manutenção e OBS)
const ROW_GRID_COLUMNS = "4% 6% 5% 6% 6% 7% 7% 7% 4% 6% 9% 4% 6% 8% 1fr 4%"

// ─── ISO Week Utilities (client side) ────────────────────────────────────────
function isoWeekClient(dateStr: string): number {
  const date = new Date(dateStr + "T12:00:00")
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()))
  const dayNum = d.getUTCDay() || 7
  d.setUTCDate(d.getUTCDate() + 4 - dayNum)
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1))
  return Math.ceil((((d.getTime() - yearStart.getTime()) / 86400000) + 1) / 7)
}

function mondayClient(week: number, year: number): string {
  const jan4 = new Date(Date.UTC(year, 0, 4))
  const dayNum = jan4.getUTCDay() || 7
  const monday = new Date(jan4)
  monday.setUTCDate(jan4.getUTCDate() - dayNum + 1 + (week - 1) * 7)
  return monday.toISOString().slice(0, 10)
}

function sundayClient(week: number, year: number): string {
  const mon = new Date(mondayClient(week, year) + "T12:00:00")
  mon.setUTCDate(mon.getUTCDate() + 6)
  return mon.toISOString().slice(0, 10)
}

function fmtBR(d: string | null | undefined): string {
  if (!d) return "—"
  const [y, m, dd] = d.split("-")
  return `${dd}/${m}/${y}`
}

function toDate(s: string): Date { return new Date(s + "T12:00:00") }

// ─── Período operacional (calendário Suzano a partir de 2027) ───────────────
// Comparação por texto "AAAA-MM-DD": evita fuso e o Invalid Date de concatenar horário duas vezes.
type PeriodoCal = { mes: number; ano: number; data_inicio: string; data_fim: string }

function hojeLocalISO(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
}

function somarDias(dataISO: string, dias: number): string {
  const d = toDate(dataISO)
  d.setDate(d.getDate() + dias)
  return d.toISOString().slice(0, 10)
}

/** Segunda-feira da semana que contém a data. */
function segundaDaSemana(dataISO: string): string {
  const dow = toDate(dataISO).getDay()
  return somarDias(dataISO, -(dow === 0 ? 6 : dow - 1))
}

function periodoContem(c: { data_inicio: string; data_fim: string }, dataISO: string): boolean {
  return String(c.data_inicio).slice(0, 10) <= dataISO && dataISO <= String(c.data_fim).slice(0, 10)
}

/**
 * Mês operacional de uma semana. Os períodos Suzano começam no meio da semana, então uma
 * semana pode tocar dois meses: fica no mês preferido (o que está aberto na tela) se a semana
 * encostar nele; senão, no período que contém o início ou o fim da semana.
 */
function periodoDaSemana<T extends { mes: number; data_inicio: string; data_fim: string }>(
  ini: string, fim: string, cal: T[], mesPreferido?: number | null
): T | undefined {
  const sobrepoe = (c: T) => String(c.data_inicio).slice(0, 10) <= fim && ini <= String(c.data_fim).slice(0, 10)
  return (mesPreferido != null ? cal.find(c => c.mes === mesPreferido && sobrepoe(c)) : undefined)
    ?? cal.find(c => periodoContem(c, ini))
    ?? cal.find(c => periodoContem(c, fim))
}

/** Ordem cronológica de lançamentos (a semana ISO 53 de dezembro vem antes da semana 1). */
function ordemCronologica(a: { data_inicio: string | null; semana_iso: number | null }, b: { data_inicio: string | null; semana_iso: number | null }): number {
  const da = a.data_inicio ?? "", db = b.data_inicio ?? ""
  if (da && db && da !== db) return da < db ? -1 : 1
  return (a.semana_iso ?? 0) - (b.semana_iso ?? 0)
}

type WeekInfo = { semana_iso: number; data_inicio: string; data_fim: string; semana_numero: number }

function getSemanasDoMes(
  cal: { data_inicio: string; data_fim: string } | undefined,
  ano: number
): WeekInfo[] {
  if (!cal) return []
  const ini = toDate(cal.data_inicio)
  const fim = toDate(cal.data_fim)

  // Vai até a segunda-feira da semana que contém data_inicio
  const iniDay = ini.getDay()
  const monday = new Date(ini)
  monday.setDate(ini.getDate() - (iniDay === 0 ? 6 : iniDay - 1))

  const weeks: WeekInfo[] = []
  let cur = new Date(monday)
  let n = 1

  while (cur <= fim) {
    const sunday = new Date(cur)
    sunday.setDate(cur.getDate() + 6)
    weeks.push({
      semana_iso:    isoWeekClient(cur.toISOString().slice(0, 10)),
      data_inicio:   cur.toISOString().slice(0, 10),
      data_fim:      sunday.toISOString().slice(0, 10),
      semana_numero: n++,
    })
    cur.setDate(cur.getDate() + 7)
  }
  return weeks
}

// ─── Shared UI ───────────────────────────────────────────────────────────────
const inp = "w-full px-3 py-2 text-sm rounded-lg border border-gray-300 bg-gray-50 text-gray-900 outline-none focus:ring-2 focus:ring-green-500/30 focus:border-green-500"
const lbl = "text-[10px] font-bold text-gray-500 uppercase tracking-widest mb-1 block"

function ChartTooltip({ active, payload, label }: any) {
  if (!active || !payload?.length) return null
  return (
    <div className="bg-white border border-gray-200 rounded-xl px-4 py-2.5 shadow-xl">
      <p className="text-[10px] font-bold text-gray-500 mb-1">{label}</p>
      {payload.map((p: any, i: number) => (
        <p key={i} style={{ color: p.color ?? p.fill ?? "#22c55e" }} className="text-sm font-bold">
          {p.name}: <span className="text-gray-800">{p.value != null ? `${p.value}%` : "—"}</span>
        </p>
      ))}
    </div>
  )
}

/** Cor da faixa lateral da linha e da bolinha do resumo, por status. */
const COR_STATUS_LINHA: Record<string, string> = {
  "CONCLUÍDO": "#10b981",
  "PROGRAMADO": "#9ca3af",
  "EM ANDAMENTO": "#3b82f6",
  "REPROGRAMADO": "#f59e0b",
  "CANCELADO": "#ef4444",
}

const StatusBadge = ({ status }: { status: string }) => {
  const cl: Record<string, string> = {
    "CONCLUÍDO":    "bg-emerald-100 text-emerald-700 border-emerald-300 shadow-sm",
    "PROGRAMADO":   "bg-gray-100 text-gray-700 border-gray-300 shadow-sm",
    "EM ANDAMENTO": "bg-blue-100 text-blue-700 border-blue-300 shadow-sm",
    "REPROGRAMADO": "bg-amber-100 text-amber-700 border-amber-300 shadow-sm",
    "CANCELADO":    "bg-red-100 text-red-700 border-red-300 shadow-sm",
  }
  return (
    <span className={`text-[10px] font-black px-2.5 py-1 rounded-full border uppercase tracking-wider whitespace-nowrap ${cl[status] ?? "bg-gray-100 text-gray-700 border-gray-300 shadow-sm"}`}>
      {status}
    </span>
  )
}

// ─── TABS ───────────────────────────────────────────────────────────────────
type Tab = "prog-semanal" | "planejamento" | "semanais" | "provisionamento" | "resumo"
const TABS: { id: Tab; label: string }[] = [
  { id: "prog-semanal",    label: "📅 Programação Semanal" },
  { id: "planejamento",    label: "📊 Planejamento Mensal" },
  { id: "semanais",        label: "📈 Metas Semanais" },
  { id: "provisionamento", label: "🔧 Provisionamento" },
  { id: "resumo",          label: "🗓️ Resumo Anual" },
]

const ISO_CALENDAR_2026 = [
  { mes: 1, data_inicio: "2025-12-29", data_fim: "2026-02-01" },
  { mes: 2, data_inicio: "2026-02-02", data_fim: "2026-03-01" },
  { mes: 3, data_inicio: "2026-03-02", data_fim: "2026-03-29" },
  { mes: 4, data_inicio: "2026-03-30", data_fim: "2026-05-03" },
  { mes: 5, data_inicio: "2026-05-04", data_fim: "2026-05-31" },
  { mes: 6, data_inicio: "2026-06-01", data_fim: "2026-06-28" },
  { mes: 7, data_inicio: "2026-06-29", data_fim: "2026-08-02" },
  { mes: 8, data_inicio: "2026-08-03", data_fim: "2026-08-30" },
  { mes: 9, data_inicio: "2026-08-31", data_fim: "2026-09-27" },
  { mes: 10, data_inicio: "2026-09-28", data_fim: "2026-11-01" },
  { mes: 11, data_inicio: "2026-11-02", data_fim: "2026-11-29" },
  { mes: 12, data_inicio: "2026-11-30", data_fim: "2027-01-03" },
]

// ════════════════════════════════════════════════════════════════════════
// MAIN COMPONENT
// ════════════════════════════════════════════════════════════════════════
export default function ProgPrevClient({
  progSemanais, calendario, equipamentos, anoAtivo, anosDisponiveis = [], onAnoChange
}: {
  progSemanais: ProgSemanal[]
  calendario: { mes: number; ano: number; data_inicio: string; data_fim: string }[]
  equipamentos: { id: string; placa: string; categoria?: string; tipo?: string; modulo?: string }[]
  anoAtivo: number
  anosDisponiveis?: number[]
  onAnoChange?: (ano: number) => void
}) {
  const { profile } = useAuth()
  const { isOnline } = useOffline()
  const isVisitante = profile?.role === 'visitante'
  const [tab, setTab] = useState<Tab>("prog-semanal")

  // Baixa em PDF exatamente o que está sendo exibido na aba ativa (tabela ou gráficos do
  // Provisionamento) — mesmo padrão do Dashboard de Mão de Obra: html2canvas tira uma "foto"
  // do conteúdo já renderizado e jsPDF encaixa em página(s) A4.
  const [exportandoPdf, setExportandoPdf] = useState(false)
  const reportRef = useRef<HTMLDivElement>(null)

  const handleExportarPdf = async () => {
    if (!reportRef.current) return
    setExportandoPdf(true)
    try {
      const canvas = await html2canvas(reportRef.current, {
        scale: 2,
        useCORS: true,
        backgroundColor: "#ffffff",
        logging: false
      })

      const pdf = new jsPDF("p", "mm", "a4")
      const pageWidth = pdf.internal.pageSize.getWidth()
      const pageHeight = pdf.internal.pageSize.getHeight()
      const imgWidth = pageWidth
      const imgHeight = (canvas.height * imgWidth) / canvas.width
      const imgData = canvas.toDataURL("image/jpeg", 0.95)

      let heightLeft = imgHeight
      let position = 0
      pdf.addImage(imgData, "JPEG", 0, position, imgWidth, imgHeight)
      heightLeft -= pageHeight

      while (heightLeft > 0) {
        position = heightLeft - imgHeight
        pdf.addPage()
        pdf.addImage(imgData, "JPEG", 0, position, imgWidth, imgHeight)
        heightLeft -= pageHeight
      }

      const tabLabel = TABS.find(t => t.id === tab)?.label.replace(/[^\w]+/g, "_") || tab
      pdf.save(`Programacao_Preventiva_${tabLabel}_${MESES[mesAtivo - 1]}_${anoAtivo}.pdf`)
    } catch (err) {
      console.error("Erro ao gerar PDF da Programação Preventiva:", err)
      alert("Erro ao gerar o PDF.")
    } finally {
      setExportandoPdf(false)
    }
  }

  // Calendário dos meses da preventiva: 2026 segue o calendário ISO próprio (lançamentos já
  // feitos nele); a partir de 2027 segue o calendário operacional Suzano (calendario_suzano).
  const calEfetivo = useMemo<PeriodoCal[]>(
    () => anoAtivo === 2026 ? ISO_CALENDAR_2026.map(c => ({ ...c, ano: 2026 })) : calendario,
    [anoAtivo, calendario]
  )

  // Mes operacional ativo (auto detecta pelo dia atual)
  const [mesAtivo, setMesAtivo] = useState<number>(() => {
    const hoje = hojeLocalISO()
    const doHoje = calEfetivo.find(c => periodoContem(c, hoje))?.mes
    if (doHoje) return doHoje
    // Outro ano escolhido: ano passado abre no último mês; ano futuro, no primeiro.
    if (calEfetivo.length) {
      const meses = calEfetivo.map(c => c.mes).sort((a, b) => a - b)
      return String(calEfetivo[0].data_inicio) < hoje ? meses[meses.length - 1] : meses[0]
    }
    return new Date().getMonth() + 1
  })

  const calMes = useMemo(() => calEfetivo.find(c => c.mes === mesAtivo), [calEfetivo, mesAtivo])

  const semanasDoMes = useMemo(() => getSemanasDoMes(calMes, anoAtivo), [calMes, anoAtivo])

  // Semana ativa (ISO week)
  const [semanaIsoAtiva, setSemanaIsoAtiva] = useState<number | null>(null)

  // Semana default: first week of month that has data, or first week of month
  const semanaIsoAtivaResolved = useMemo(() => {
    if (semanaIsoAtiva) return semanaIsoAtiva
    const itensMes = progSemanais.filter(p => p.mes_numero === mesAtivo)
    if (itensMes.length > 0) {
      const primeiro = itensMes.filter(p => p.semana_iso).sort(ordemCronologica)[0]
      if (primeiro?.semana_iso) return primeiro.semana_iso
    }
    return semanasDoMes[0]?.semana_iso ?? isoWeekClient(new Date().toISOString().slice(0, 10))
  }, [semanaIsoAtiva, progSemanais, mesAtivo, semanasDoMes])

  const weekInfo = useMemo(
    () => semanasDoMes.find(w => w.semana_iso === semanaIsoAtivaResolved) ?? semanasDoMes[0],
    [semanasDoMes, semanaIsoAtivaResolved]
  )

  // ── Computed derivations from progSemanais ──────────────────────────
  // 1. Planejamento mensal — por EQUIPAMENTO distinto, igual ao % Execução do
  // Provisionamento (TabProvisionamento): uma placa reprogramada pra outra semana
  // do mesmo mês gera mais de um lançamento/linha, mas é o mesmo caminhão — contar
  // por linha dilui o percentual e não bate com o Provisionamento. Ver mesma lógica
  // em placasUnicas/concluidosEquip logo abaixo, em TabProvisionamento.
  const mensaisComputado = useMemo(() => MESES.map((_, i) => {
    const mes = i + 1
    const itens = progSemanais.filter(p => p.mes_numero === mes)
    if (itens.length === 0) return { mes, mesAbr: MESES_A[i], meta: 100, realizado: null, total: 0, concluidas: 0 }
    const placasUnicas = new Set(itens.map(p => p.placa).filter((v): v is string => !!v))
    const placasConcluidas = new Set(itens.filter(p => p.status === "CONCLUÍDO").map(p => p.placa).filter((v): v is string => !!v))
    const pct = placasUnicas.size > 0 ? Math.round(placasConcluidas.size / placasUnicas.size * 100) : 0
    return { mes, mesAbr: MESES_A[i], meta: 100, realizado: pct, total: placasUnicas.size, concluidas: placasConcluidas.size }
  }), [progSemanais])

  // 2. Metas semanais do mês ativo
  const semanaisComputado = useMemo(() => {
    const itens = progSemanais.filter(p => p.mes_numero === mesAtivo)
    const weekMap = new Map<number, ProgSemanal[]>()
    itens.forEach(p => {
      const w = p.semana_iso ?? 0
      if (w > 0) { if (!weekMap.has(w)) weekMap.set(w, []); weekMap.get(w)!.push(p) }
    })
    // Ordem cronológica: em janeiro a semana ISO 53 (fim de dezembro) vem antes da semana 1.
    const inicioDaSemana = (w: number, rows: ProgSemanal[]) =>
      semanasDoMes.find(s => s.semana_iso === w)?.data_inicio ?? rows.map(r => r.data_inicio ?? "").filter(Boolean).sort()[0] ?? ""
    return Array.from(weekMap.entries())
      .sort(([a, ra], [b, rb]) => { const ia = inicioDaSemana(a, ra), ib = inicioDaSemana(b, rb); return ia && ib && ia !== ib ? (ia < ib ? -1 : 1) : a - b })
      .map(([w, rows], idx) => {
      const concl = rows.filter(r => r.status === "CONCLUÍDO").length
      const pct = Math.round(concl / rows.length * 100)
      const wi = semanasDoMes.find(s => s.semana_iso === w)
      return {
        semana_iso: w,
        semana_numero: wi?.semana_numero ?? (idx + 1),
        label: `${ORDINAL[wi?.semana_numero ?? idx + 1]} Sem`,
        fullLabel: `${ORDINAL[wi?.semana_numero ?? idx + 1]} SEMANA DE ${MESES[mesAtivo - 1].toUpperCase()} (S${w})`,
        data_inicio: wi?.data_inicio ?? rows[0]?.data_inicio ?? null,
        data_fim: wi?.data_fim ?? rows[0]?.data_fim ?? null,
        meta: 100,
        realizado: pct,
        total: rows.length,
        concluidos: concl,
      }
    })
  }, [progSemanais, mesAtivo, semanasDoMes])

  // 3. Provisionamento do mês
  const provComputado = useMemo(() => {
    return progSemanais
      .filter(p => p.mes_numero === mesAtivo)
      .sort(ordemCronologica)
  }, [progSemanais, mesAtivo])

  // 4. Itens da semana ativa
  const itensDaSemana = useMemo(() => {
    return progSemanais.filter(p =>
      p.mes_numero === mesAtivo &&
      (p.semana_iso === semanaIsoAtivaResolved || p.semana_numero === (weekInfo?.semana_numero ?? 0))
    )
  }, [progSemanais, mesAtivo, semanaIsoAtivaResolved, weekInfo])

  const pctSemana = useMemo(() => {
    if (itensDaSemana.length === 0) return 0
    return Math.round(itensDaSemana.filter(p => p.status === "CONCLUÍDO").length / itensDaSemana.length * 100)
  }, [itensDaSemana])

  const handleMesChange = (mes: number) => {
    setMesAtivo(mes)
    setSemanaIsoAtiva(null)
  }

  return (
    <div className="flex flex-col w-full">
      {/* Tab bar */}
      <div className="flex border-b border-gray-200 bg-white overflow-x-auto">
        {TABS.map(t => (
          <button key={t.id} onClick={() => setTab(t.id)}
            className={`px-5 py-3 text-sm font-semibold whitespace-nowrap border-b-2 transition-all ${
              tab === t.id ? "border-green-600 text-green-700" : "border-transparent text-gray-700 hover:text-black"}`}>
            {t.label}
          </button>
        ))}
        <div className="ml-auto flex items-center gap-2 pr-4 shrink-0">
          <button type="button" onClick={handleExportarPdf} disabled={exportandoPdf}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white transition-colors disabled:opacity-60 disabled:cursor-not-allowed">
            {exportandoPdf ? <Loader2 size={13} className="animate-spin" /> : <FileDown size={13} />}
            {exportandoPdf ? "Gerando..." : "Baixar PDF"}
          </button>
          <Calendar size={13} className="text-gray-500" />
          {/* Ano primeiro; o mês lista os períodos do ano escolhido, com as datas */}
          <select value={anoAtivo} onChange={e => onAnoChange?.(Number(e.target.value))}
            disabled={!onAnoChange || anosDisponiveis.length <= 1}
            className="px-2 py-1.5 text-xs font-bold rounded-lg border border-gray-300 bg-gray-50 text-gray-700 outline-none disabled:opacity-70">
            {(anosDisponiveis.length ? anosDisponiveis : [anoAtivo]).map(a => <option key={a} value={a}>Ano: {a}</option>)}
          </select>
          <select value={mesAtivo} onChange={e => handleMesChange(Number(e.target.value))}
            className="px-2 py-1.5 text-xs rounded-lg border border-gray-300 bg-gray-50 text-gray-700 outline-none">
            {(calEfetivo.length ? [...calEfetivo].sort((a, b) => a.mes - b.mes) : MESES.map((_, i) => ({ mes: i + 1, data_inicio: "", data_fim: "" }))).map(c => (
              <option key={c.mes} value={c.mes}>
                Mês Op.: {MESES[c.mes - 1]}{c.data_inicio ? ` (${fmtBR(String(c.data_inicio).slice(0, 10)).slice(0, 5)} a ${fmtBR(String(c.data_fim).slice(0, 10)).slice(0, 5)})` : ""}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div ref={reportRef} className={`p-4 md:p-6 flex flex-col gap-6 bg-gray-50`}>
        {tab === "prog-semanal" && (
          <TabProgSemanal
            itensDaSemana={itensDaSemana}
            pctSemana={pctSemana}
            semanasDoMes={semanasDoMes}
            semanaIsoAtiva={semanaIsoAtivaResolved}
            setSemanaIsoAtiva={setSemanaIsoAtiva}
            weekInfo={weekInfo}
            mesAtivo={mesAtivo}
            anoAtivo={anoAtivo}
            equipamentos={equipamentos}
            calendario={calEfetivo}
            progSemanais={progSemanais}
            isVisitante={isVisitante}
          />
        )}
        {tab === "planejamento" && (
          <TabPlanejamento mensaisComputado={mensaisComputado} anoAtivo={anoAtivo} mesAtivo={mesAtivo} />
        )}
        {tab === "semanais" && (
          <TabSemanais semanaisComputado={semanaisComputado} anoAtivo={anoAtivo} mesAtivo={mesAtivo} />
        )}
        {tab === "resumo" && (
          <TabResumoAnual
            progSemanais={progSemanais}
            calendario={calEfetivo}
            anoAtivo={anoAtivo}
            mesAtivo={mesAtivo}
          />
        )}
        {tab === "provisionamento" && (
          <TabProvisionamento
            provComputado={provComputado}
            semanasDoMes={semanasDoMes}
            mesAtivo={mesAtivo}
            calMes={calMes}
          />
        )}
      </div>
    </div>
  )
}

// ════════════════════════════════════════════════════════════════════════
// TAB: PROGRAMAÇÃO SEMANAL (ENTRY POINT)
// ════════════════════════════════════════════════════════════════════════
function TabProgSemanal({
  itensDaSemana, pctSemana, semanasDoMes, semanaIsoAtiva, setSemanaIsoAtiva,
  weekInfo, mesAtivo, anoAtivo, equipamentos, calendario, progSemanais,
  isVisitante,
}: {
  itensDaSemana: ProgSemanal[]; pctSemana: number
  semanasDoMes: WeekInfo[]; semanaIsoAtiva: number
  setSemanaIsoAtiva: (w: number) => void
  weekInfo: WeekInfo | undefined
  mesAtivo: number; anoAtivo: number
  equipamentos: { id: string; placa: string; categoria?: string; tipo?: string; modulo?: string }[]
  calendario: { mes: number; ano: number; data_inicio: string; data_fim: string }[]
  progSemanais: ProgSemanal[]
  isVisitante: boolean
}) {
  const { isOnline } = useOffline()
  const [showForm, setShowForm] = useState(false)
  const [showImport, setShowImport] = useState(false)
  const [editItem, setEditItem] = useState<ProgSemanal | null>(null)
  const [, startT] = useTransition()

  const handleExport = () => {
    const sorted = [...progSemanais].sort((a, b) => {
      if (a.ano !== b.ano) return a.ano - b.ano
      return ordemCronologica(a, b)
    })

    const linhas: any[] = []
    let semanaAtual: number | null | undefined = undefined
    sorted.forEach(item => {
      if (item.semana_iso !== semanaAtual) {
        semanaAtual = item.semana_iso
        linhas.push({
          "ANO": item.semana_iso != null
            ? `Semana ${item.semana_iso}: ${fmtBR(item.data_inicio)} a ${fmtBR(item.data_fim)}`
            : "Sem semana definida",
        })
      }
      linhas.push({
        "ANO": item.ano,
        "MÊS": `${item.semana_numero ?? ""}° ${MESES[(item.mes_numero ?? 1) - 1] ?? ""}`.trim(),
        "SEMANA": item.semana_iso != null ? `S${item.semana_iso}` : "",
        "PLACA": item.placa ?? "",
        "MÓDULO": item.modulo ?? "",
        "TIPO": item.categoria_operacional ?? "",
        "DATA INICIAL": fmtBR(item.data_inicio_exec),
        "DATA FINAL": fmtBR(item.data_fim_exec ?? item.termino),
        "QTD DIA": item.dias ?? "",
        "HORAS": item.mpbt ?? "",
        "STATUS": item.status ?? "",
        "%": item.percentual != null ? `${item.percentual}%` : "",
        "HORIMETRO DO DIA": item.horimetro_dia ?? "",
        "TIPO DE MANUTENÇÃO": item.tipo ?? "",
        "OBS": item.observacoes ?? "",
      })
    })

    const ws = XLSX.utils.json_to_sheet(linhas)
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, "Programação Preventiva")
    XLSX.writeFile(wb, `programacao_preventiva_${anoAtivo}.xlsx`)
  }

  // Visão: só a semana escolhida (padrão, igual à planilha) ou o mês inteiro separado por semana.
  const [escopo, setEscopo] = useState<"semana" | "mes">("semana")
  const [filtroStatus, setFiltroStatus] = useState<string[]>([])
  const [filtroPlaca, setFiltroPlaca] = useState<string[]>([])
  const [filtroModulo, setFiltroModulo] = useState<string[]>([])
  const [filtroCategoria, setFiltroCategoria] = useState<string[]>([])
  const [filtroTipoManut, setFiltroTipoManut] = useState<string[]>([])
  const [busca, setBusca] = useState("")

  const txt = (v: unknown) => String(v ?? "").trim()
  const itensDoMes = useMemo(() => progSemanais.filter(p => p.mes_numero === mesAtivo), [progSemanais, mesAtivo])
  const itensEscopo = escopo === "mes" ? itensDoMes : itensDaSemana

  // Todos os filtros menos status (o resumo por status usa esta lista para contar)
  const filtrarSemStatus = (list: ProgSemanal[]) => {
    const q = busca.trim().toUpperCase()
    return list.filter(p =>
      (filtroPlaca.length === 0 || filtroPlaca.includes(txt(p.placa))) &&
      (filtroModulo.length === 0 || filtroModulo.includes(txt(p.modulo))) &&
      (filtroCategoria.length === 0 || filtroCategoria.includes(txt(p.categoria_operacional))) &&
      (filtroTipoManut.length === 0 || filtroTipoManut.includes(txt(p.tipo))) &&
      (!q || [p.placa, p.modulo, p.categoria_operacional, p.tipo, p.observacoes, p.mpbt, p.horimetro_dia]
        .some(v => txt(v).toUpperCase().includes(q)))
    )
  }
  const semStatus = filtrarSemStatus(itensEscopo)
  // Ordem estável: data de início da execução, depois placa
  const itensFiltrados = semStatus
    .filter(p => filtroStatus.length === 0 || filtroStatus.includes(p.status))
    .sort((a, b) => ordemCronologica(a, b)
      || txt(a.data_inicio_exec).localeCompare(txt(b.data_inicio_exec))
      || txt(a.placa).localeCompare(txt(b.placa)))

  // Opções dos filtros: só o que existe no mês aberto (mais o que já estiver marcado)
  const opcoesDe = (vals: unknown[], marcados: string[]) =>
    Array.from(new Set([...vals.map(txt).filter(Boolean), ...marcados])).sort().map(v => ({ value: v, label: v }))
  const opPlacas = opcoesDe(itensDoMes.map(p => p.placa), filtroPlaca)
  const opModulos = opcoesDe(itensDoMes.map(p => p.modulo), filtroModulo)
  const opCategorias = opcoesDe(itensDoMes.map(p => p.categoria_operacional), filtroCategoria)
  const opTiposManut = opcoesDe(itensDoMes.map(p => p.tipo), filtroTipoManut)
  const temFiltro = filtroStatus.length + filtroPlaca.length + filtroModulo.length + filtroCategoria.length + filtroTipoManut.length > 0 || !!busca.trim()
  const limparFiltros = () => {
    setFiltroStatus([]); setFiltroPlaca([]); setFiltroModulo([]); setFiltroCategoria([]); setFiltroTipoManut([]); setBusca("")
  }
  const contagemStatus = STATUS_OPT.map(st => ({ st, n: semStatus.filter(p => p.status === st).length }))
  const alternarStatus = (st: string) =>
    setFiltroStatus(prev => prev.includes(st) ? prev.filter(x => x !== st) : [...prev, st])

  // % do cabeçalho: semana (como antes) ou mês inteiro
  const pctMes = itensDoMes.length ? Math.round(itensDoMes.filter(p => p.status === "CONCLUÍDO").length / itensDoMes.length * 100) : 0
  const pctExibido = escopo === "mes" ? pctMes : pctSemana
  const pctColor = pctExibido >= 100 ? "#22c55e" : pctExibido >= 50 ? "#f59e0b" : "#ef4444"
  const ordLabel = escopo === "mes"
    ? `MÊS DE ${MESES[mesAtivo - 1].toUpperCase()}`
    : weekInfo
      ? `${ORDINAL[weekInfo.semana_numero]} SEMANA DE ${MESES[mesAtivo - 1].toUpperCase()}`
      : ""
  const hojeISO = hojeLocalISO()

  // Count items per week for badges
  const countPerWeek = useMemo(() => {
    const map = new Map<number, number>()
    progSemanais.filter(p => p.mes_numero === mesAtivo).forEach(p => {
      const w = p.semana_iso ?? 0
      if (w) map.set(w, (map.get(w) ?? 0) + 1)
    })
    return map
  }, [progSemanais, mesAtivo])

  // Move um lançamento para a semana seguinte (mesmo dia da semana, +7 dias), recalculando
  // ano/mês/semana a partir da nova data e marcando como REPROGRAMADO.
  const handleMoverSemana = (item: ProgSemanal) => {
    if (!item.data_inicio) {
      alert("Não é possível mover: este lançamento não tem uma semana definida.")
      return
    }
    if (!confirm(`Mover ${item.placa ?? "este lançamento"} da semana ${item.semana_iso} para a semana seguinte?`)) return

    startT(async () => {
      try {
        const shiftDate = (d: string | null | undefined) => {
          if (!d) return d ?? null
          const nd = toDate(d)
          nd.setDate(nd.getDate() + 7)
          return nd.toISOString().slice(0, 10)
        }

        const novoInicioSemana = shiftDate(item.data_inicio) as string
        const novoSemanaIso = isoWeekClient(novoInicioSemana)
        // Domingo direto da segunda (+6): sundayClient(53, ano) erra na semana 53 que vira o ano.
        const novoFimSemana = somarDias(novoInicioSemana, 6)

        const periodoCal = periodoDaSemana(novoInicioSemana, novoFimSemana, calendario, item.mes_numero)
        // Ano operacional: o do período (RF'01/2027 começa em dez/2026); sem período, o ano civil.
        const novoAno = periodoCal?.ano ?? toDate(novoInicioSemana).getFullYear()
        const novoMesNumero = periodoCal?.mes ?? item.mes_numero
        const novoSemanaNumero = getSemanasDoMes(periodoCal, novoAno)
          .find(w => w.semana_iso === novoSemanaIso)?.semana_numero ?? item.semana_numero

        const novoFimExec = shiftDate(item.data_fim_exec ?? item.termino)

        const payload: any = {
          ano: novoAno,
          mes_numero: novoMesNumero,
          semana_numero: novoSemanaNumero,
          semana_iso: novoSemanaIso,
          semana_global: novoSemanaIso,
          data_inicio: novoInicioSemana,
          data_fim: novoFimSemana,
          data_inicio_exec: shiftDate(item.data_inicio_exec),
          data_fim_exec: novoFimExec,
          termino: novoFimExec,
          status: "REPROGRAMADO",
          percentual: 0,
        }

        if (isOnline) {
          const res = await atualizarProgSemanal(item.id, payload)
          if (res?.error) {
            alert("Erro ao mover para a próxima semana:\\n" + res.error)
            return
          }
          window.dispatchEvent(new CustomEvent("offline-db-updated-prev_prog_semanal"))
        } else {
          const updated = { ...item, ...payload, _isPendingSync: true }
          await localDb.put("prev_prog_semanal", updated)
          await localDb.addToQueue("prev_prog_semanal", "update", { id: item.id, data: payload })
          window.dispatchEvent(new CustomEvent("offline-db-updated-sync_queue"))
          window.dispatchEvent(new CustomEvent("offline-db-updated-prev_prog_semanal"))
          alert("✅ Movido localmente! Será sincronizado quando a conexão voltar.")
        }
      } catch (err: any) {
        alert("Erro ao mover para a próxima semana:\\n" + (err?.message || String(err)))
      }
    })
  }

  const StatusRow = ({ item }: { item: ProgSemanal }) => {
    const pct = item.status === "CONCLUÍDO" ? 100 : item.status === "PROGRAMADO" || item.status === "REPROGRAMADO" ? 0 : (item.percentual ?? 0)
    const pctCl = pct >= 100 ? "text-emerald-400" : pct > 0 ? "text-amber-400" : "text-red-400"

    return (
      <div className="flex flex-col md:grid text-[10px] border-b border-gray-100 odd:bg-white even:bg-gray-50/60 hover:bg-green-50/60 transition-colors group items-start md:items-center p-3 md:p-0 gap-2 md:gap-0 relative border-l-4"
        style={{ gridTemplateColumns: ROW_GRID_COLUMNS, borderLeftColor: COR_STATUS_LINHA[item.status] ?? "#d1d5db" }}>
        
        {/* Mobile Header: Placa, Módulo, Categoria */}
        <div className="flex md:hidden items-center justify-between w-full mb-1">
          <div className="flex items-center gap-2">
            <span className="font-black text-amber-600 text-sm">{item.placa ?? "—"}</span>
            <span className="bg-gray-100 text-gray-700 px-2 py-0.5 rounded-full font-bold">{item.modulo ?? "—"}</span>
          </div>
          <span className="font-bold text-green-600 bg-green-50 px-2 py-0.5 rounded-full">{item.categoria_operacional ?? "—"}</span>
        </div>

        <div className="hidden md:block px-2 py-2 text-black">{item.ano}</div>
        <div className="hidden md:block px-2 py-2 text-black">{MESES_A[item.mes_numero - 1]?.toUpperCase()}</div>
        <div className="hidden md:block px-2 py-2 font-bold text-black">S{String(item.semana_iso).padStart(2, "0")}</div>
        <div className="hidden md:block px-2 py-2 font-black text-amber-600">{item.placa ?? "—"}</div>
        <div className="hidden md:block px-2 py-2 text-black font-medium truncate">{item.modulo ?? "—"}</div>
        <div className="hidden md:block px-2 py-2 font-bold text-green-700 truncate">{item.categoria_operacional ?? "—"}</div>
        
        {/* Mobile Dates */}
        <div className="flex md:hidden w-full items-center justify-between bg-gray-50 rounded-lg p-2 text-[11px]">
          <div className="flex flex-col gap-0.5">
            <span className="text-gray-400 font-bold text-[9px]">INÍCIO</span>
            <span className="text-gray-700 font-mono">{fmtBR(item.data_inicio_exec)}</span>
          </div>
          <div className="flex flex-col gap-0.5">
            <span className="text-gray-400 font-bold text-[9px]">FIM</span>
            <span className="text-gray-700 font-mono">{fmtBR(item.data_fim_exec ?? item.termino)}</span>
          </div>
          <div className="flex flex-col gap-0.5">
            <span className="text-gray-400 font-bold text-[9px]">DIAS</span>
            <span className="text-gray-700">{item.dias ?? "—"}</span>
          </div>
        </div>

        <div className="hidden md:block px-2 py-2 text-black font-mono">{fmtBR(item.data_inicio_exec)}</div>
        <div className="hidden md:block px-2 py-2 text-black font-mono">{fmtBR(item.data_fim_exec ?? item.termino)}</div>
        <div className="hidden md:block px-2 py-2 text-black text-center">{item.dias ?? "—"}</div>
        
        <div className="md:px-2 md:py-2 text-black truncate flex items-center w-full md:w-auto" title={item.mpbt ?? ""}>
          <span className="md:hidden font-bold text-gray-700 mr-2 w-16">HORAS:</span>
          <span className="truncate">{item.mpbt ?? "—"}</span>
        </div>
        
        <div className="md:px-2 md:py-2 flex items-center w-full md:w-auto mt-1 md:mt-0">
          <span className="md:hidden font-bold text-gray-400 mr-2 w-16">STATUS:</span>
          {!isVisitante ? (
            <button onClick={() => startT(async () => {
              const ns = item.status === "CONCLUÍDO" ? "PROGRAMADO" : "CONCLUÍDO"
              const today = new Date().toISOString().slice(0, 10)
              const extras = ns === "CONCLUÍDO"
                ? { percentual: 100, data_fim_exec: today }
                : { percentual: 0 }
              
              if (isOnline) {
                try {
                  const res = await atualizarStatusProgSemanal(item.id, ns, extras)
                  if (res?.error) {
                    alert("Erro ao atualizar status:\\n" + res.error)
                    return
                  }
                  window.dispatchEvent(new CustomEvent("offline-db-updated-prev_prog_semanal"))
                } catch (err: any) {
                  alert("Erro ao atualizar status:\\n" + (err?.message || String(err)))
                }
              } else {
                const updated = { ...item, status: ns, ...extras, _isPendingSync: true }
                await localDb.put("prev_prog_semanal", updated)
                await localDb.addToQueue("prev_prog_semanal", "update_status_prog_semanal", { id: item.id, status: ns, extras })
                window.dispatchEvent(new CustomEvent("offline-db-updated-prev_prog_semanal"))
                alert("✅ Status atualizado localmente! Será sincronizado assim que a conexão voltar.")
              }
            })} className="hover:opacity-80 transition-opacity">
              <StatusBadge status={item.status} />
              {(item as any)._isPendingSync && (
                <span className="ml-1 text-[8px] text-amber-500 font-black animate-pulse">(OFFLINE)</span>
              )}
            </button>
          ) : (
            <StatusBadge status={item.status} />
          )}
        </div>
        
        <div className={`md:px-2 md:py-2 font-black ${pctCl} md:text-center flex items-center w-full md:w-auto`}>
          <span className="md:hidden font-bold text-gray-400 mr-2 w-16">PROG:</span>
          {pct}%
        </div>
        
        <div className="md:px-2 md:py-2 text-black font-mono md:text-center flex items-center w-full md:w-auto">
          <span className="md:hidden font-bold text-gray-700 mr-2 w-16">HORÍM:</span>
          {item.horimetro_dia ?? "—"}
        </div>

        <div className="md:px-2 md:py-2 text-black font-medium truncate flex items-center w-full md:w-auto" title={item.tipo ?? ""}>
          <span className="md:hidden font-bold text-gray-400 mr-2 w-16">TIPO MANUT.:</span>
          <span className="truncate">{item.tipo ?? "—"}</span>
        </div>

        <div className="md:px-2 md:py-2 text-black truncate flex items-center w-full md:w-auto" title={item.observacoes ?? ""}>
          <span className="md:hidden font-bold text-gray-400 mr-2 w-16">OBS:</span>
          <span className="truncate">{item.observacoes ?? "—"}</span>
        </div>

        {!isVisitante && (
          <div className="md:px-2 md:py-2 flex gap-3 md:gap-1 justify-end md:opacity-0 group-hover:opacity-100 transition-opacity absolute md:relative top-3 right-3 md:top-auto md:right-auto">
            <button onClick={() => handleMoverSemana(item)} title="Mover para a semana seguinte"
              className="p-1.5 md:p-1 bg-white md:bg-transparent shadow-sm md:shadow-none border border-gray-100 md:border-transparent rounded-md text-gray-400 hover:text-blue-600 transition-colors"><CalendarClock size={12} className="md:w-[11px] md:h-[11px]" /></button>
            <button onClick={() => { setEditItem(item); setShowForm(true) }}
              className="p-1.5 md:p-1 bg-white md:bg-transparent shadow-sm md:shadow-none border border-gray-100 md:border-transparent rounded-md text-gray-400 hover:text-gray-800 transition-colors"><Pencil size={12} className="md:w-[11px] md:h-[11px]" /></button>
            <button onClick={() => {
              if (confirm("Excluir este item?")) {
                startT(async () => {
                  if (isOnline) {
                    try {
                      const res = await excluirProgSemanal(item.id)
                      if (res?.error) {
                        alert("Erro ao excluir:\\n" + res.error)
                        return
                      }
                      window.dispatchEvent(new CustomEvent("offline-db-updated-prev_prog_semanal"))
                    } catch (err: any) {
                      alert("Erro ao excluir:\\n" + (err?.message || String(err)))
                    }
                  } else {
                    await localDb.delete("prev_prog_semanal", item.id)
                    await localDb.addToQueue("prev_prog_semanal", "delete", { id: item.id })
                    window.dispatchEvent(new CustomEvent("offline-db-updated-prev_prog_semanal"))
                    alert("✅ Registro excluído localmente! Será sincronizado quando a conexão voltar.")
                  }
                })
              }
            }}
              className="p-1.5 md:p-1 bg-white md:bg-transparent shadow-sm md:shadow-none border border-gray-100 md:border-transparent rounded-md text-gray-400 hover:text-red-400 transition-colors"><Trash2 size={12} className="md:w-[11px] md:h-[11px]" /></button>
          </div>
        )}
      </div>
    )
  }

  const TableHeader = () => (
    <div className="hidden md:grid text-[9px] font-black uppercase tracking-widest border-b bg-green-50 border-green-200 text-black"
      style={{ gridTemplateColumns: ROW_GRID_COLUMNS }}>
      {["ANO","MÊS","SEMANA","PLACA","MÓDULO","TIPO","DATA INICIAL","DATA FINAL","QTD DIA","HORAS","STATUS","%","HORIMETRO DO DIA","TIPO DE MANUTENÇÃO","OBS",""].map((h, i) => (
        <div key={i} className="px-2 py-2.5">{h}</div>
      ))}
    </div>
  )

  return (
    <div className="flex flex-col gap-4">
      {/* Week selector */}
      <div className="flex items-center gap-2 flex-wrap">
        <div className="flex gap-1 flex-wrap">
          {semanasDoMes.map(w => {
            const count = countPerWeek.get(w.semana_iso) ?? 0
            const isActive = escopo === "semana" && w.semana_iso === semanaIsoAtiva
            const ehHoje = w.data_inicio <= hojeISO && hojeISO <= w.data_fim
            
            const itensW = progSemanais.filter(p => p.mes_numero === mesAtivo && (p.semana_iso === w.semana_iso || p.semana_numero === w.semana_numero))
            const conclW = itensW.filter(p => p.status === "CONCLUÍDO").length
            const pctW = itensW.length > 0 ? Math.round((conclW / itensW.length) * 100) : 0
            
            return (
              <button key={w.semana_iso} onClick={() => { setSemanaIsoAtiva(w.semana_iso); setEscopo("semana") }}
                title={`${fmtBR(w.data_inicio)} À ${fmtBR(w.data_fim)} — SEMANA ${w.semana_iso}`}
                className={`relative flex flex-col items-center px-3 py-1.5 rounded-lg text-xs font-bold transition-all border ${
                  isActive
                    ? "bg-green-700 text-white border-green-600 shadow-lg shadow-green-900/30"
                    : "bg-white text-gray-800 border-gray-300 hover:bg-gray-100 hover:text-black"}`}>
                <div className="flex items-center gap-1.5">
                  <span>{ORDINAL[w.semana_numero]} Sem</span>
                  {itensW.length > 0 && (
                    <span className={`text-[10px] px-1.5 py-0.5 font-black rounded-md ${
                      isActive 
                        ? "bg-white/30 text-white" 
                        : pctW >= 100 
                          ? "bg-emerald-100 text-emerald-800" 
                          : pctW >= 50 
                            ? "bg-amber-100 text-amber-700" 
                            : "bg-red-100 text-red-700"
                    }`}>
                      {pctW}%
                    </span>
                  )}
                </div>
                <span className={`text-[10px] font-bold mt-0.5 ${isActive ? "text-green-100" : "text-gray-500"}`}>
                  S{w.semana_iso} · {fmtBR(w.data_inicio).slice(0, 5)}{ehHoje ? " · HOJE" : ""}
                </span>
                {ehHoje && !isActive && <span className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-green-600" />}
                {count > 0 && (
                  <span className={`absolute -top-1.5 -right-1.5 w-4 h-4 rounded-full text-[8px] font-black flex items-center justify-center ${
                    isActive ? "bg-white text-green-700" : "bg-green-600 text-white"}`}>
                    {count}
                  </span>
                )}
              </button>
            )
          })}
        </div>
        <button type="button" onClick={() => setEscopo("mes")}
          title="Ver todas as semanas do mês numa lista só"
          className={`flex flex-col items-center px-3 py-1.5 rounded-lg text-xs font-bold transition-all border ${
            escopo === "mes" ? "bg-green-700 text-white border-green-600 shadow-lg shadow-green-900/30" : "bg-white text-gray-800 border-gray-300 hover:bg-gray-100"}`}>
          <span>Mês inteiro</span>
          <span className={`text-[10px] font-bold mt-0.5 ${escopo === "mes" ? "text-green-100" : "text-gray-500"}`}>{itensDoMes.length} lançamentos</span>
        </button>
        <div className="ml-auto flex items-center gap-2">
          <button onClick={handleExport}
            className="flex items-center gap-2 px-4 py-2 rounded-xl border border-gray-200 bg-white text-gray-600 text-sm font-bold hover:bg-gray-50 transition-colors shadow-sm">
            <Download size={15} /> Exportar
          </button>
          {!isVisitante && (
            <button onClick={() => setShowImport(true)}
              className="flex items-center gap-2 px-4 py-2 rounded-xl border border-gray-200 bg-white text-gray-600 text-sm font-bold hover:bg-gray-50 transition-colors shadow-sm">
              <Upload size={15} /> Importar
            </button>
          )}
          {!isVisitante ? (
            <button onClick={() => { setEditItem(null); setShowForm(true) }}
              className="flex items-center gap-2 px-4 py-2 rounded-xl bg-green-600 text-white text-sm font-bold hover:bg-green-500 transition-colors shadow">
              <Plus size={15} /> Adicionar
            </button>
          ) : (
            <div className="flex items-center gap-2 px-4 py-2 rounded-xl bg-gray-50 border border-gray-200 text-gray-500 text-[11px] font-bold">
              <ShieldOff size={14} /> Somente Leitura
            </div>
          )}
        </div>
      </div>

      <ImportProgPrevModal isOpen={showImport} onClose={() => setShowImport(false)} />

      {/* Filter Bar */}
      <div className="flex flex-col gap-3 bg-white p-3 rounded-xl border border-gray-200 shadow-sm">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[10px] font-black uppercase tracking-widest text-gray-500 mr-1">Filtros</span>
          <div className="relative">
            <input value={busca} onChange={e => setBusca(e.target.value)} placeholder="Buscar placa, obs, horímetro..."
              className="w-56 pl-3 pr-7 py-2 text-xs rounded-lg border border-gray-300 bg-gray-50 text-gray-900 outline-none focus:ring-2 focus:ring-green-500/30 focus:border-green-500" />
            {busca && (
              <button type="button" onClick={() => setBusca("")} className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-700"><X size={12} /></button>
            )}
          </div>
          <CheckboxMultiSelect values={filtroPlaca} onChange={setFiltroPlaca} options={opPlacas} placeholder="TODAS PLACAS" />
          <CheckboxMultiSelect values={filtroModulo} onChange={setFiltroModulo} options={opModulos} placeholder="TODOS MÓDULOS" />
          <CheckboxMultiSelect values={filtroCategoria} onChange={setFiltroCategoria} options={opCategorias} placeholder="TODAS CATEGORIAS" />
          <CheckboxMultiSelect values={filtroTipoManut} onChange={setFiltroTipoManut} options={opTiposManut} placeholder="TODOS TIPOS MANUT." />
          <CheckboxMultiSelect values={filtroStatus} onChange={setFiltroStatus} options={STATUS_OPT.map(s => ({ value: s, label: s }))} placeholder="TODOS STATUS" />
          {temFiltro && (
            <button onClick={limparFiltros}
              className="ml-auto text-[10px] font-bold text-red-500 uppercase tracking-widest hover:bg-red-50 px-2 py-1.5 rounded-lg transition-colors flex items-center gap-1">
              <X size={12} /> Limpar
            </button>
          )}
        </div>
        {/* Resumo por status (clique para filtrar) */}
        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-gray-100">
          <span className="text-[10px] font-bold uppercase tracking-widest text-gray-500 mr-1">
            {escopo === "mes" ? "No mês" : "Na semana"}: {semStatus.length}
          </span>
          {contagemStatus.map(({ st, n }) => {
            const ativo = filtroStatus.includes(st)
            return (
              <button key={st} type="button" onClick={() => alternarStatus(st)} disabled={n === 0 && !ativo}
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[10px] font-black uppercase tracking-wider transition-all disabled:opacity-40 disabled:cursor-default ${
                  ativo ? "bg-gray-900 text-white border-gray-900" : "bg-white text-gray-700 border-gray-300 hover:bg-gray-50"}`}>
                <span className="w-2 h-2 rounded-full" style={{ background: COR_STATUS_LINHA[st] }} />
                {st} <span className={ativo ? "text-white" : "text-gray-900"}>{n}</span>
              </button>
            )
          })}
          {temFiltro && <span className="ml-auto text-[10px] text-gray-500">Exibindo {itensFiltrados.length} de {itensEscopo.length}</span>}
        </div>
      </div>

      {/* Week card — matches Excel layout */}
      <div className="rounded-2xl border border-gray-200 bg-white overflow-hidden shadow-2xl">
        {/* Header */}
        <div className="border-b border-gray-200">
          <div className="flex flex-col md:flex-row items-start justify-between px-4 md:px-6 py-4 bg-white gap-4 md:gap-0">
            {/* Left: % + period */}
            <div>
              <div className="flex flex-wrap md:flex-nowrap items-center gap-2 md:gap-3 mb-1">
                <span className="text-[10px] font-bold text-black uppercase tracking-widest">% Programação</span>
                {escopo === "mes" && semanasDoMes.length > 0 && (
                  <span className="text-red-500 font-black text-sm">
                    {fmtBR(semanasDoMes[0].data_inicio)} À {fmtBR(semanasDoMes[semanasDoMes.length - 1].data_fim)}
                    <span className="ml-2 text-black font-normal text-[11px]">— {semanasDoMes.length} SEMANAS</span>
                  </span>
                )}
                {escopo === "semana" && weekInfo && (
                  <span className="text-red-500 font-black text-sm">
                    {fmtBR(weekInfo.data_inicio)} À {fmtBR(weekInfo.data_fim)}
                    <span className="ml-2 text-black font-normal text-[11px]">— SEMANA {semanaIsoAtiva}</span>
                  </span>
                )}
              </div>
              <p className="text-4xl md:text-5xl font-black leading-none" style={{ color: pctColor }}>
                {pctExibido}%
              </p>
            </div>
            {/* Right: title */}
            <div className="text-left md:text-right w-full md:w-auto pt-3 md:pt-0 border-t border-gray-100 md:border-0 mt-1 md:mt-0">
              <p className="text-lg md:text-xl font-black text-black uppercase tracking-wider leading-tight">
                PROGRAMAÇÃO SEMANAL ({ordLabel})
              </p>
              <p className="text-xs text-black mt-1">
                {ORDINAL[mesAtivo]?.replace("ª","°")} {MESES[mesAtivo - 1]} — {anoAtivo}{escopo === "semana" && <> &nbsp;·&nbsp; SEMANA {semanaIsoAtiva}</>}
              </p>
            </div>
          </div>
        </div>

        {/* Table — uma única lista, igual à planilha */}
        <div className="p-4 flex flex-col gap-3">
          <TableHeader />
          {itensFiltrados.length === 0 ? (
            <div className="py-6 text-center text-gray-500 text-xs">
              {temFiltro ? "Nenhum lançamento com esses filtros." : escopo === "mes" ? "Nenhum lançamento neste mês." : 'Nenhum lançamento nesta semana. Clique em "+ Adicionar".'}
            </div>
          ) : escopo === "semana" ? (
            itensFiltrados.map(item => <StatusRow key={item.id} item={item} />)
          ) : (
            // Mês inteiro: separado por semana, na ordem das datas
            Array.from(itensFiltrados.reduce((m, it) => {
              const k = it.semana_iso ?? 0
              if (!m.has(k)) m.set(k, [])
              m.get(k)!.push(it)
              return m
            }, new Map<number, ProgSemanal[]>()).entries()).map(([w, rows]) => {
              const wi = semanasDoMes.find(x => x.semana_iso === w)
              const concl = rows.filter(r => r.status === "CONCLUÍDO").length
              const pctW = Math.round(concl / rows.length * 100)
              return (
                <div key={w} className="flex flex-col">
                  <div className="flex flex-wrap items-center gap-3 px-3 py-2 rounded-lg bg-green-50 border border-green-200 text-[11px] font-black text-green-900 uppercase tracking-wider">
                    <span>{wi ? `${ORDINAL[wi.semana_numero]} semana` : "Semana"} · S{String(w).padStart(2, "0")}</span>
                    {(wi?.data_inicio || rows[0]?.data_inicio) && (
                      <span className="font-bold text-green-800 normal-case">
                        {fmtBR(wi?.data_inicio ?? rows[0].data_inicio)} a {fmtBR(wi?.data_fim ?? rows[0].data_fim)}
                      </span>
                    )}
                    <span className="ml-auto">{concl}/{rows.length} concluídos · {pctW}%</span>
                  </div>
                  {rows.map(item => <StatusRow key={item.id} item={item} />)}
                </div>
              )
            })
          )}
        </div>
      </div>

      {showForm && (
        <ProgSemanalForm
          item={editItem}
          equipamentos={equipamentos}
          mesAtivo={mesAtivo}
          anoAtivo={anoAtivo}
          semanaIso={semanaIsoAtiva}
          weekInfo={weekInfo}
          semanasDoMes={semanasDoMes}
          calendario={calendario}
          onClose={() => { setShowForm(false); setEditItem(null) }}
        />
      )}
    </div>
  )
}

// ════════════════════════════════════════════════════════════════════════
// TAB: PLANEJAMENTO MENSAL (computed read-only)
// ════════════════════════════════════════════════════════════════════════
function TabPlanejamento({ mensaisComputado, anoAtivo, mesAtivo }: {
  mensaisComputado: { mes: number; mesAbr: string; meta: number; realizado: number | null; total: number; concluidas: number }[]
  anoAtivo: number; mesAtivo: number
}) {
  const chartData = mensaisComputado.map(m => ({ mes: m.mesAbr, META: m.meta, REALIZADO: m.realizado }))
  const mesAtual = mensaisComputado.find(m => m.mes === mesAtivo)

  return (
    <div className="flex flex-col gap-6">
      <p className="text-xl font-black text-gray-900 uppercase text-center tracking-widest">
        KPI de Manutenção — {anoAtivo}
      </p>
      <p className="text-xs text-gray-500 text-center -mt-4">
        Calculado automaticamente a partir dos lançamentos da Programação Semanal
      </p>

      {/* Chart */}
      <div className="rounded-2xl border border-gray-200 bg-white p-5">
        <p className="text-xs font-bold text-gray-600 uppercase tracking-widest mb-4 text-center">
          Resultado Mensal de Programação Preventiva
        </p>
        <ResponsiveContainer width="100%" height={280}>
          <ComposedChart data={chartData} margin={{ top: 24, right: 16, left: -20, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#1a2e1a" vertical={false} />
            <XAxis dataKey="mes" tick={{ fill: "#64748b", fontSize: 11 }} />
            <YAxis tick={{ fill: "#64748b", fontSize: 11 }} unit="%" domain={[0, 110]} />
            <ReTooltip content={<ChartTooltip />} />
            <Legend wrapperStyle={{ fontSize: 11, color: "#94a3b8" }} />
            <Line type="monotone" dataKey="META" stroke="#1e4d2b" strokeWidth={2.5} strokeDasharray="5 5" dot={{ r: 4, fill: "#1e4d2b", strokeWidth: 0 }}>
              <LabelList dataKey="META" position="top" formatter={(val: any) => val != null ? `${val}%` : ""} fill="#1e4d2b" fontSize={11} fontWeight="bold" />
            </Line>
            <Line type="monotone" dataKey="REALIZADO" stroke="#ef4444" strokeWidth={2.5} dot={{ r: 5, fill: "#ef4444", strokeWidth: 0 }} connectNulls={false}>
              <LabelList dataKey="REALIZADO" position="bottom" formatter={(val: any) => val != null ? `${val}%` : ""} fill="#ef4444" fontSize={11} fontWeight="bold" />
            </Line>
          </ComposedChart>
        </ResponsiveContainer>
      </div>

      {/* Table */}
      <div className="rounded-2xl border border-gray-200 bg-white overflow-hidden">
        <div className="p-4 border-b border-gray-200 flex justify-between items-center">
          <p className="text-xs font-bold text-gray-600 uppercase tracking-widest">Metas Mensais</p>
          <span className="text-[10px] text-gray-400">Calculado dos lançamentos semanais</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm min-w-[500px] md:min-w-0">
            <thead>
              <tr className="border-b border-gray-200">
                {["Mês Operacional","Equip. Programados","Concluídos","% Realizado","Status"].map(h => (
                  <th key={h} className={`px-4 py-3 text-[10px] font-bold text-gray-500 uppercase ${h === "Mês Operacional" ? "text-left" : "text-center"}`}>{h}</th>
                ))}
              </tr>
          </thead>
          <tbody className="divide-y divide-zinc-900">
            {mensaisComputado.map(m => {
              const ok = m.realizado != null && m.realizado >= m.meta
              return (
                <tr key={m.mes} className={`transition-colors ${m.mes === mesAtivo ? "bg-green-900/10" : "hover:bg-gray-50/40"}`}>
                  <td className="px-4 py-3 font-semibold text-gray-700">{ORDINAL[m.mes]} {MESES[m.mes - 1]}</td>
                  <td className="px-4 py-3 text-center text-gray-600">{m.realizado != null ? m.total : "—"}</td>
                  <td className="px-4 py-3 text-center text-gray-600">{m.realizado != null ? m.concluidas : "—"}</td>
                  <td className="px-4 py-3 text-center">
                    <span className={`font-bold text-sm px-3 py-0.5 rounded-full ${
                      m.realizado == null ? "text-gray-400"
                        : ok ? "text-emerald-400 bg-emerald-900/20"
                          : "text-red-400 bg-red-900/20"}`}>
                      {m.realizado != null ? `${m.realizado}%` : "—"}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-center text-[10px] font-bold">
                    {m.realizado == null ? <span className="text-gray-400">SEM DADOS</span>
                      : ok ? <span className="text-emerald-400">✅ ATINGIU</span>
                           : <span className="text-red-400">❌ NÃO ATINGIU</span>}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
        </div>
      </div>
    </div>
  )
}

// ════════════════════════════════════════════════════════════════════════
// TAB: METAS SEMANAIS (computed read-only)
// ════════════════════════════════════════════════════════════════════════
function TabSemanais({ semanaisComputado, anoAtivo, mesAtivo }: {
  semanaisComputado: {
    semana_iso: number; semana_numero: number; label: string; fullLabel: string
    data_inicio: string | null; data_fim: string | null
    meta: number; realizado: number; total: number; concluidos: number
  }[]
  anoAtivo: number; mesAtivo: number
}) {
  const chartData = semanaisComputado.map(s => ({
    semana: s.label, META: s.meta, REALIZADO: s.realizado,
    periodo: s.data_inicio ? `${fmtBR(s.data_inicio)} À ${fmtBR(s.data_fim)}` : "—",
  }))

  return (
    <div className="flex flex-col gap-6">
      <p className="text-xl font-black text-gray-900 uppercase text-center tracking-widest">
        Acompanhamento Semanal — {MESES[mesAtivo - 1]} {anoAtivo}
      </p>

      <div className="rounded-2xl border border-gray-200 bg-white p-5">
        {chartData.length > 0 ? (
          <ResponsiveContainer width="100%" height={260}>
            <BarChart data={chartData} margin={{ top: 24, right: 16, left: -20, bottom: 50 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#1a2e1a" vertical={false} />
              <XAxis dataKey="semana" tick={{ fill: "#64748b", fontSize: 11 }} angle={-15} textAnchor="end" interval={0} />
              <YAxis tick={{ fill: "#64748b", fontSize: 11 }} unit="%" domain={[0, 110]} />
              <ReTooltip content={({ active, payload, label }: any) => {
                if (!active || !payload?.length) return null
                const d = payload[0]?.payload
                return (
                  <div className="bg-white border border-gray-200 rounded-xl px-4 py-2.5 shadow-xl">
                    <p className="text-[10px] font-bold text-gray-600 mb-1">{label}</p>
                    <p className="text-[10px] text-gray-500 mb-2">{d?.periodo}</p>
                    {payload.map((p: any, i: number) => (
                      <p key={i} style={{ color: p.fill ?? p.color }} className="text-sm font-bold">
                        {p.name}: {p.value}%
                      </p>
                    ))}
                  </div>
                )
              }} />
              <Legend wrapperStyle={{ fontSize: 11, color: "#94a3b8" }} />
              <Bar dataKey="META" fill="#1e4d2b" radius={[3, 3, 0, 0]}
                label={{ position: "top", fill: "#94a3b8", fontSize: 10, formatter: (v: any) => `${v}%` }} />
              <Bar dataKey="REALIZADO" radius={[3, 3, 0, 0]}
                label={{ position: "top", fill: "#60a5fa", fontSize: 11, fontWeight: 700, formatter: (v: any) => v != null ? `${v}%` : "" }}>
                {chartData.map((_, i) => <Cell key={i} fill={_ .REALIZADO >= 100 ? "#22c55e" : _.REALIZADO >= 50 ? "#f59e0b" : "#ef4444"} />)}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        ) : (
          <div className="flex items-center justify-center h-40 text-gray-400 text-sm">
            Nenhum lançamento em {MESES[mesAtivo - 1]}. Use a aba Programação Semanal para lançar.
          </div>
        )}
      </div>

      {/* Table */}
      <div className="rounded-2xl border border-gray-200 bg-white overflow-hidden">
        <div className="p-4 border-b border-gray-200">
          <p className="text-xs font-bold text-gray-600 uppercase tracking-widest">Resumo por Semana</p>
        </div>
        {semanaisComputado.length === 0 ? (
          <div className="py-10 text-center text-gray-400 text-sm">Sem dados para {MESES[mesAtivo - 1]}</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[600px] md:min-w-0">
              <thead>
                <tr className="border-b border-gray-200">
                  {["Semana","N° ISO","Período","Total","Concluídas","% Realizado","Status"].map(h => (
                    <th key={h} className={`px-4 py-3 text-[10px] font-bold text-gray-500 uppercase ${h === "Semana" || h === "Período" ? "text-left" : "text-center"}`}>{h}</th>
                  ))}
                </tr>
              </thead>
            <tbody className="divide-y divide-zinc-900">
              {semanaisComputado.map(s => {
                const ok = s.realizado >= s.meta
                return (
                  <tr key={s.semana_iso} className="hover:bg-gray-50/30 transition-colors">
                    <td className="px-4 py-3 font-semibold text-gray-700">{s.fullLabel}</td>
                    <td className="px-4 py-3 text-center">
                      <span className="bg-white text-gray-700 px-2 py-0.5 rounded-full text-[11px] font-mono font-bold">
                        S{String(s.semana_iso).padStart(2, "0")}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-gray-500 text-[11px] font-mono">
                      {s.data_inicio ? `${fmtBR(s.data_inicio)} À ${fmtBR(s.data_fim)}` : "—"}
                    </td>
                    <td className="px-4 py-3 text-center text-gray-600">{s.total}</td>
                    <td className="px-4 py-3 text-center text-emerald-400 font-bold">{s.concluidos}</td>
                    <td className="px-4 py-3 text-center">
                      <span className={`font-bold text-sm px-3 py-0.5 rounded-full ${
                        ok ? "text-emerald-400 bg-emerald-900/20" : "text-red-400 bg-red-900/20"}`}>
                        {s.realizado}%
                      </span>
                    </td>
                    <td className="px-4 py-3 text-center text-[10px] font-bold">
                      {ok ? <span className="text-emerald-400">✅ ATINGIU</span> : <span className="text-red-400">❌ ABAIXO</span>}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          </div>
        )}
      </div>
    </div>
  )
}

// ════════════════════════════════════════════════════════════════════════
// TAB: PROVISIONAMENTO (computed read-only)
// ════════════════════════════════════════════════════════════════════════
function TabProvisionamento({ provComputado, semanasDoMes, mesAtivo, calMes }: {
  provComputado: ProgSemanal[]
  semanasDoMes: WeekInfo[]
  mesAtivo: number
  calMes?: { data_inicio: string; data_fim: string }
}) {
  const concluidos  = provComputado.filter(p => p.status === "CONCLUÍDO").length
  const emAndamento = provComputado.filter(p => p.status === "EM ANDAMENTO").length
  const reprog      = provComputado.filter(p => p.status === "REPROGRAMADO").length
  const pct         = provComputado.length > 0 ? Math.round(concluidos / provComputado.length * 100) : 0

  // Cards de KPI (abaixo) contam EQUIPAMENTOS distintos, não lançamentos — uma placa
  // reprogramada aparece em mais de uma semana (mais de uma linha em provComputado), mas
  // continua sendo o mesmo caminhão, então não deve ser contada duas vezes no Total. Já o
  // gráfico "Status" e a tabela "Detalhe por Semana" continuam por lançamento (linha), que é
  // a granularidade certa pra visão semana a semana.
  const placasUnicas = (rows: ProgSemanal[]) => new Set(rows.map(p => p.placa).filter((v): v is string => !!v)).size
  const totalEquip      = placasUnicas(provComputado)
  const concluidosEquip = placasUnicas(provComputado.filter(p => p.status === "CONCLUÍDO"))
  const emAndamentoEquip = placasUnicas(provComputado.filter(p => p.status === "EM ANDAMENTO"))
  const pctEquip        = totalEquip > 0 ? Math.round(concluidosEquip / totalEquip * 100) : 0

  const statusData = [
    { name: "CONCLUÍDO",    value: concluidos  },
    { name: "EM ANDAMENTO", value: emAndamento },
    { name: "REPROG.",      value: reprog       },
    { name: "PROGRAMADO",   value: provComputado.filter(p => p.status === "PROGRAMADO").length },
  ].filter(d => d.value > 0)

  const catData = useMemo(() => {
    const m = new Map<string, number>()
    provComputado.forEach(p => {
      const k = p.categoria_operacional ?? "N/A"
      m.set(k, (m.get(k) ?? 0) + 1)
    })
    return Array.from(m.entries()).map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value)
  }, [provComputado])

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h2 className="text-lg font-black text-gray-900 uppercase tracking-widest">
          Provisionamento das Preventivas — {MESES[mesAtivo - 1]}
        </h2>
        <p className="text-xs text-gray-500 mt-1">
          Periodicidade: COMBOIO 550hr / PIPA – MUNCK – MULT 500hr · Dados da Programação Semanal
        </p>
        {calMes && (
          <p className="text-[11px] text-green-500 mt-0.5">
            📅 {fmtBR(calMes.data_inicio)} → {fmtBR(calMes.data_fim)}
          </p>
        )}
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          { label: "Total", value: totalEquip, color: "#22c55e" },
          { label: "Concluídas", value: concluidosEquip, color: "#22c55e" },
          { label: "Em Andamento", value: emAndamentoEquip, color: "#3b82f6" },
          { label: "% Execução", value: `${pctEquip}%`, color: pctEquip >= 100 ? "#22c55e" : "#f59e0b" },
        ].map(k => (
          <div key={k.label} className="relative rounded-2xl border border-gray-200 bg-white p-4 overflow-hidden">
            <div className="absolute top-0 left-0 bottom-0 w-1 rounded-l-2xl" style={{ background: k.color }} />
            <p className="text-[10px] font-bold text-gray-500 uppercase tracking-widest">{k.label}</p>
            <p className="text-3xl font-black mt-1" style={{ color: k.color }}>{k.value}</p>
          </div>
        ))}
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-2xl border border-gray-200 bg-white p-5">
          <p className="text-xs font-bold text-gray-600 uppercase mb-4 text-center">Status</p>
          {statusData.length > 0 ? (
            <ResponsiveContainer width="100%" height={200}>
              <BarChart data={statusData} margin={{ top: 20, right: 10, left: -20, bottom: 30 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1a2e1a" vertical={false} />
                <XAxis dataKey="name" tick={{ fill: "#64748b", fontSize: 10 }} angle={-20} textAnchor="end" />
                <YAxis tick={{ fill: "#64748b", fontSize: 11 }} allowDecimals={false} />
                <ReTooltip content={<ChartTooltip />} />
                <Bar dataKey="value" name="Qtd" radius={[4, 4, 0, 0]}
                  label={{ position: "top", fill: "#e2e8f0", fontSize: 13, fontWeight: 700 }}>
                  {statusData.map((_, i) => <Cell key={i} fill={PIE_COLORS[i]} />)}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          ) : <div className="flex items-center justify-center h-40 text-gray-400 text-sm">Sem dados</div>}
        </div>

        <div className="rounded-2xl border border-gray-200 bg-white p-5">
          <p className="text-xs font-bold text-gray-600 uppercase mb-4 text-center">Categoria Operacional</p>
          {catData.length > 0 ? (
            <ResponsiveContainer width="100%" height={200}>
              <BarChart data={catData} margin={{ top: 20, right: 10, left: -20, bottom: 30 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1a2e1a" vertical={false} />
                <XAxis dataKey="name" tick={{ fill: "#64748b", fontSize: 10 }} angle={-20} textAnchor="end" />
                <YAxis tick={{ fill: "#64748b", fontSize: 11 }} allowDecimals={false} />
                <ReTooltip content={<ChartTooltip />} />
                <Bar dataKey="value" name="Qtd" fill="#1e4d2b" radius={[4, 4, 0, 0]}
                  label={{ position: "top", fill: "#e2e8f0", fontSize: 13, fontWeight: 700 }} />
              </BarChart>
            </ResponsiveContainer>
          ) : <div className="flex items-center justify-center h-40 text-gray-400 text-sm">Sem dados</div>}
        </div>
      </div>

      {/* Detail table */}
      <div className="rounded-2xl border border-gray-200 bg-white overflow-hidden">
        <div className="p-4 border-b border-gray-200 flex justify-between">
          <p className="text-xs font-bold text-gray-600 uppercase tracking-widest">Detalhe por Semana</p>
          <span className="text-[10px] text-gray-400">{provComputado.length} registros</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-gray-200">
                {["Semana","Período","Categoria","Placa","MPBT","Status","Início","Término","Dias"].map(h => (
                  <th key={h} className="px-4 py-3 text-[10px] font-bold text-gray-500 uppercase text-left">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-900">
              {provComputado.map(p => {
                const wi = semanasDoMes.find(w => w.semana_iso === (p.semana_iso ?? 0))
                return (
                  <tr key={p.id} className="hover:bg-gray-50/30 transition-colors">
                    <td className="px-4 py-3">
                      <span className="bg-white text-gray-700 px-2 py-0.5 rounded-full text-[11px] font-mono font-bold">
                        S{String(p.semana_iso ?? "—").padStart(2, "0")}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-gray-500 text-[11px] font-mono">
                      {wi ? `${fmtBR(wi.data_inicio)} À ${fmtBR(wi.data_fim)}` : "—"}
                    </td>
                    <td className="px-4 py-3">
                      <span className="text-[11px] font-bold text-green-400 bg-green-900/20 px-2 py-0.5 rounded-full">
                        {p.categoria_operacional ?? "—"}
                      </span>
                    </td>
                    <td className="px-4 py-3 font-black text-amber-400">{p.placa ?? "—"}</td>
                    <td className="px-4 py-3 text-gray-600 text-[11px] max-w-[200px] truncate" title={p.mpbt ?? ""}>{p.mpbt ?? "—"}</td>
                    <td className="px-4 py-3"><StatusBadge status={p.status} /></td>
                    <td className="px-4 py-3 text-gray-500 text-[11px] font-mono">{fmtBR(p.data_inicio_exec)}</td>
                    <td className="px-4 py-3 text-gray-500 text-[11px] font-mono">{fmtBR(p.data_fim_exec ?? p.termino)}</td>
                    <td className="px-4 py-3 text-gray-500 text-[11px]">{p.dias ?? "—"}</td>
                  </tr>
                )
              })}
              {provComputado.length === 0 && (
                <tr><td colSpan={9} className="py-12 text-center text-gray-400 text-sm">
                  Nenhum dado em {MESES[mesAtivo - 1]}. Lance dados na aba Programação Semanal.
                </td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

// ════════════════════════════════════════════════════════════════════════
// FORM
// ════════════════════════════════════════════════════════════════════════
function ProgSemanalForm({
  item, equipamentos, mesAtivo, anoAtivo, semanaIso, weekInfo, semanasDoMes, calendario, onClose,
}: {
  item: ProgSemanal | null
  equipamentos: { id: string; placa: string; categoria?: string; tipo?: string; modulo?: string }[]
  mesAtivo: number; anoAtivo: number
  semanaIso: number; weekInfo: WeekInfo | undefined
  semanasDoMes: WeekInfo[]
  calendario: { mes: number; ano: number; data_inicio: string; data_fim: string }[]
  onClose: () => void
}) {
  const [isPending, startT] = useTransition()
  const { isOnline } = useOffline()

  // ── Semana period (week range) ──────────────────────────────────────
  const [semanaIsoForm, setSemanaIsoForm] = useState<string>(
    String(item?.semana_iso ?? semanaIso)
  )
  const [periodoIni, setPeriodoIni] = useState<string>(
    item?.data_inicio ?? weekInfo?.data_inicio ?? ""
  )
  const [periodoFim, setPeriodoFim] = useState<string>(
    item?.data_fim ?? weekInfo?.data_fim ?? ""
  )

  // Auto-fill period from week number
  const calcFromWeekNum = useCallback(() => {
    const w = parseInt(semanaIsoForm)
    if (isNaN(w) || w < 1 || w > 53) return
    // Semanas do mês aberto primeiro: no RF'01/2027 a 1ª semana é a ISO 53 de 2026 (28/12 a 03/01),
    // que mondayClient(53, 2027) jogaria para 2028.
    const doMes = semanasDoMes.find(s => s.semana_iso === w)
    if (doMes) {
      setPeriodoIni(doMes.data_inicio)
      setPeriodoFim(doMes.data_fim)
      return
    }
    setPeriodoIni(mondayClient(w, anoAtivo))
    setPeriodoFim(sundayClient(w, anoAtivo))
  }, [semanaIsoForm, anoAtivo, semanasDoMes])

  // Auto-fill week number from start date
  const calcFromDate = useCallback((dateStr: string) => {
    if (!dateStr) return
    const w = isoWeekClient(dateStr)
    setSemanaIsoForm(String(w))
    setPeriodoFim(somarDias(segundaDaSemana(dateStr), 6))
  }, [])

  // Mês operacional da semana (calendário ISO em 2026, Suzano a partir de 2027)
  const mesNumeroForWeek = useMemo(() => {
    if (!periodoIni) return mesAtivo
    const fim = periodoFim || somarDias(periodoIni, 6)
    return periodoDaSemana(periodoIni, fim, calendario, mesAtivo)?.mes ?? mesAtivo
  }, [periodoIni, periodoFim, calendario, mesAtivo])

  const semNumeroForWeek = useMemo(() => {
    const wi = semanasDoMes.find(w => w.semana_iso === parseInt(semanaIsoForm))
    return wi?.semana_numero ?? 1
  }, [semanasDoMes, semanaIsoForm])

  // ── Item fields ─────────────────────────────────────────────────────
  const [form, setForm] = useState({
    tipo:                  item?.tipo ?? "PREVENTIVA",
    status:                item?.status ?? "PROGRAMADO",
    modulo:                item?.modulo ?? "",
    categoria_operacional: item?.categoria_operacional ?? "COMBOIO",
    placa:                 item?.placa ?? "",
    mpbt:                  item?.mpbt ?? "",
    percentual:            item?.percentual != null ? String(item.percentual) : "",
    data_inicio_exec:      item?.data_inicio_exec ?? "",
    data_fim_exec:         item?.data_fim_exec ?? item?.termino ?? "",
    dias:                  item?.dias != null ? String(item.dias) : "",
    horimetro_dia:         item?.horimetro_dia ?? "",
    observacoes:           item?.observacoes ?? "",
  })

  const set = (k: keyof typeof form, v: string) => setForm(p => ({ ...p, [k]: v }))

  // Auto-set percentual from status
  const handleStatus = (v: string) => {
    set("status", v)
    if (v === "CONCLUÍDO") set("percentual", "100")
    else if (v === "PROGRAMADO" || v === "REPROGRAMADO") set("percentual", "0")
  }

  // Auto-calc dias
  const handleTermino = (v: string) => {
    set("data_fim_exec", v)
    if (form.data_inicio_exec && v) {
      const d1 = toDate(form.data_inicio_exec); const d2 = toDate(v)
      const d = Math.ceil((d2.getTime() - d1.getTime()) / 86400000) + 1
      if (d > 0) set("dias", String(d))
    }
  }

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    const w = parseInt(semanaIsoForm)
    const payload: Omit<ProgSemanal, "id" | "created_at"> = {
      ano: anoAtivo,
      mes_numero:   mesNumeroForWeek,
      semana_numero: semNumeroForWeek,
      semana_iso:    isNaN(w) ? null : w,
      semana_global: isNaN(w) ? null : w,
      data_inicio:   periodoIni || null,
      data_fim:      periodoFim || null,
      modulo:        form.modulo || null,
      categoria_operacional: form.categoria_operacional || null,
      placa:         form.placa || null,
      mpbt:          form.mpbt || null,
      tipo:          form.tipo,
      status:        form.status,
      data_inicio_exec: form.data_inicio_exec || null,
      data_fim_exec:    form.data_fim_exec || null,
      termino:          form.data_fim_exec || null,
      dias:          form.dias ? parseInt(form.dias) : null,
      percentual:    form.percentual ? parseFloat(form.percentual) : null,
      horimetro_dia: form.horimetro_dia || null,
      observacoes:   form.observacoes || null,
    }
    startT(async () => {
      if (isOnline) {
        try {
          const res = item ? await atualizarProgSemanal(item.id, payload) : await criarProgSemanal(payload)
          if (res?.error) {
            alert("Erro ao salvar no banco de dados:\\n" + res.error)
            return
          }
          window.dispatchEvent(new CustomEvent("offline-db-updated-prev_prog_semanal"))
        } catch (err: any) {
          alert("Erro ao salvar no banco de dados:\\n" + (err?.message || String(err)))
          return
        }
      } else {
        const id = item?.id || `temp_${Date.now()}`
        const localData = { ...payload, id, _isPendingSync: true }
        await localDb.put("prev_prog_semanal", localData)
        await localDb.addToQueue("prev_prog_semanal", item ? "update" : "create", item ? { id, data: payload } : payload)
        window.dispatchEvent(new CustomEvent("offline-db-updated-prev_prog_semanal"))
        alert("✅ Programação salva localmente! Será sincronizada assim que você estiver online.")
      }
      onClose()
    })
  }

  // Period display label
  const semanaLabel = semanaIsoForm
    ? `${periodoIni ? fmtBR(periodoIni) : "—"} À ${periodoFim ? fmtBR(periodoFim) : "—"} — SEMANA ${semanaIsoForm}`
    : ""

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">
      <div className="bg-white border border-gray-200 rounded-2xl w-full max-w-2xl shadow-2xl max-h-[95vh] flex flex-col my-auto">
        {/* Header */}
        <div className="flex items-start justify-between p-5 border-b border-gray-200">
          <div>
            <h3 className="font-bold text-gray-900 text-lg">
              {item ? "✏️ Editar" : "➕ Novo"} Lançamento
            </h3>
            {semanaLabel && (
              <p className="text-xs text-red-400 font-bold mt-1">{semanaLabel}</p>
            )}
          </div>
          <button onClick={onClose} className="text-gray-500 hover:text-gray-800 mt-1"><X size={18} /></button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 flex flex-col gap-4 overflow-y-auto">
          {/* Tipo + Status */}
          <div className="flex flex-col md:grid md:grid-cols-2 gap-4">
            <div>
              <label className={lbl}>Tipo de Manutenção</label>
              <select value={form.tipo} onChange={e => set("tipo", e.target.value)} className={inp}>
                {TIPO_OPT.map(t => <option key={t}>{t}</option>)}
              </select>
            </div>
            <div>
              <label className={lbl}>Status</label>
              <select value={form.status} onChange={e => handleStatus(e.target.value)} className={inp}>
                {STATUS_OPT.map(s => <option key={s}>{s}</option>)}
              </select>
            </div>
          </div>

          {/* Semana ISO + Período */}
          <div className="rounded-xl border border-gray-300 bg-gray-50/60 p-4 flex flex-col gap-3">
            <p className={lbl}>Semana & Período</p>
            <div className="flex flex-col md:flex-row gap-3 items-start md:items-end flex-wrap w-full">
              <div className="w-28">
                <label className={lbl}>N° Semana (ISO)</label>
                <input type="number" min={1} max={53} value={semanaIsoForm}
                  onChange={e => setSemanaIsoForm(e.target.value)}
                  onBlur={calcFromWeekNum}
                  className={inp} placeholder="ex: 15" />
              </div>
              <button type="button" onClick={calcFromWeekNum}
                className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-gray-100 text-gray-700 text-xs font-bold hover:bg-zinc-600 transition-colors mb-0.5">
                <RefreshCw size={12} /> Auto-preencher datas
              </button>
              <div className="flex-1 min-w-[180px]">
                <label className={lbl}>Início da Semana (Seg)</label>
                <input type="date" value={periodoIni}
                  onChange={e => { setPeriodoIni(e.target.value); calcFromDate(e.target.value) }}
                  className={inp} />
              </div>
              <div className="flex-1 min-w-[180px]">
                <label className={lbl}>Fim da Semana (Dom)</label>
                <input type="date" value={periodoFim}
                  onChange={e => setPeriodoFim(e.target.value)}
                  className={inp} />
              </div>
            </div>
            {semanaLabel && (
              <p className="text-[11px] text-red-400 font-bold">{semanaLabel}</p>
            )}
          </div>

          {/* Módulo + C.O + Placa */}
          <div className="flex flex-col md:grid md:grid-cols-3 gap-3">
            <div>
              <label className={lbl}>Módulo</label>
              <input type="text" value={form.modulo}
                onChange={e => set("modulo", e.target.value)}
                placeholder="ex: RESERVA, MOD 5" className={inp} />
            </div>
            <div>
              <label className={lbl}>Tipo (C.O)</label>
              <select value={form.categoria_operacional}
                onChange={e => set("categoria_operacional", e.target.value)} className={inp}>
                <option value="">— selecione —</option>
                {CATS.map(c => <option key={c}>{c}</option>)}
              </select>
            </div>
            <div>
              <label className={lbl}>Placa</label>
              <SearchableSelect
                options={equipamentos.map(eq => ({ value: eq.placa, label: eq.placa }))}
                value={form.placa}
                onChange={val => {
                  set("placa", val)
                  // Ao escolher a placa, puxa módulo e tipo (C.O) já cadastrados no
                  // equipamento — só sobrescreve quando o equipamento realmente tem o
                  // dado, pra não apagar um valor digitado à mão (ex: módulo "RESERVA").
                  const eq = equipamentos.find(e => e.placa === val)
                  if (eq?.modulo) set("modulo", eq.modulo)
                  if (eq?.tipo) set("categoria_operacional", eq.tipo)
                }}
              />
            </div>
          </div>

          {/* MPBT */}
          <div>
            <label className={lbl}>Horas — {form.tipo === "PREVENTIVA" ? "Preventivas Programadas" : "Documentação"}</label>
            <input type="text" value={form.mpbt}
              onChange={e => set("mpbt", e.target.value)}
              placeholder={form.tipo === "PREVENTIVA"
                ? "ex: PLANO DE MANUTENÇÃO (REVISÃO DE 500 HORAS)"
                : "ex: LAUDO ELETROMECÂNICO (VENCIMENTO 21/4)"}
              className={inp} />
          </div>

          {/* Execução */}
          <div className="flex flex-col md:grid md:grid-cols-4 gap-3">
            <div>
              <label className={lbl}>% Realizado</label>
              <input type="number" min={0} max={100} step={1} value={form.percentual}
                onChange={e => set("percentual", e.target.value)} className={inp} placeholder="0-100" />
            </div>
            <div>
              <label className={lbl}>Data Inicial</label>
              <input type="date" value={form.data_inicio_exec}
                onChange={e => set("data_inicio_exec", e.target.value)} className={inp} />
            </div>
            <div>
              <label className={lbl}>Data Final</label>
              <input type="date" value={form.data_fim_exec}
                onChange={e => handleTermino(e.target.value)} className={inp} />
            </div>
            <div>
              <label className={lbl}>Dias</label>
              <input type="number" min={0} value={form.dias}
                onChange={e => set("dias", e.target.value)} className={inp} placeholder="auto" />
            </div>
          </div>

          {/* Horímetro + Obs */}
          <div className="flex flex-col md:grid md:grid-cols-2 gap-3">
            <div>
              <label className={lbl}>Horímetro do Dia</label>
              <input type="text" value={form.horimetro_dia}
                onChange={e => set("horimetro_dia", e.target.value)} className={inp} placeholder="ex: 13.095" />
            </div>
            <div>
              <label className={lbl}>Obs</label>
              <input type="text" value={form.observacoes}
                onChange={e => set("observacoes", e.target.value)} className={inp} />
            </div>
          </div>

          {/* Actions */}
          <div className="flex justify-end gap-3 pt-2 border-t border-gray-200">
            <button type="button" onClick={onClose}
              className="px-4 py-2 text-sm rounded-lg border border-gray-300 text-gray-600 hover:bg-white transition-colors">
              Cancelar
            </button>
            <button type="submit" disabled={isPending}
              className={`px-5 py-2 text-sm rounded-lg font-bold transition-colors ${
                isPending ? "bg-green-600/60 cursor-not-allowed text-white flex items-center gap-2" : "bg-green-600 text-white hover:bg-green-500"
              }`}>
              {isPending && <RefreshCw size={14} className="animate-spin" />}
              {isPending ? "Salvando..." : item ? "💾 Salvar" : "➕ Criar"}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

// ════════════════════════════════════════════════════════════════════════
// TAB: RESUMO ANUAL (análise dinâmica mensal e anual — somente leitura)
// ════════════════════════════════════════════════════════════════════════
// Mesma regra do Planejamento Mensal: conta por EQUIPAMENTO no mês (uma placa reprogramada
// várias vezes no mesmo mês é um equipamento só). Realizado = teve algum lançamento CONCLUÍDO
// no mês. Não realizado = mês já encerrado sem conclusão. Em aberto = mês ainda em andamento.
type SituacaoEquip = "REALIZADO" | "NÃO REALIZADO" | "EM ABERTO"
type EquipMes = {
  chave: string
  mes: number
  placa: string
  categoria: string
  modulo: string
  tipo: string
  situacao: SituacaoEquip
  ultimoStatus: string
  lancamentos: number
  reprogramacoes: number
  ultimaSemana: number | null
  ultimoInicio: string | null
  observacoes: string
}

const COR_SITUACAO: Record<SituacaoEquip, string> = {
  "REALIZADO": "#16a34a",
  "NÃO REALIZADO": "#dc2626",
  "EM ABERTO": "#d97706",
}

function TabResumoAnual({ progSemanais, calendario, anoAtivo, mesAtivo }: {
  progSemanais: ProgSemanal[]
  calendario: PeriodoCal[]
  anoAtivo: number
  mesAtivo: number
}) {
  const [visao, setVisao] = useState<"anual" | "mensal">("anual")
  const [mesFoco, setMesFoco] = useState<number>(mesAtivo)
  const [filtroCategoria, setFiltroCategoria] = useState<string[]>([])
  const [filtroModulo, setFiltroModulo] = useState<string[]>([])
  const [filtroTipo, setFiltroTipo] = useState<string[]>([])
  const [listaSituacao, setListaSituacao] = useState<"NÃO REALIZADO" | "REALIZADO" | "EM ABERTO" | "TODOS">("NÃO REALIZADO")

  const hoje = hojeLocalISO()
  const periodoDoMes = useCallback((mes: number) => calendario.find(c => c.mes === mes), [calendario])

  const opcoes = useMemo(() => {
    const uniq = (vals: (string | null | undefined)[]) =>
      Array.from(new Set(vals.map(v => (v || "").trim()).filter(Boolean))).sort().map(v => ({ value: v, label: v }))
    return {
      categorias: uniq(progSemanais.map(p => p.categoria_operacional)),
      modulos: uniq(progSemanais.map(p => p.modulo)),
      tipos: uniq(progSemanais.map(p => p.tipo)),
    }
  }, [progSemanais])

  // Lançamentos após os filtros de categoria/módulo/tipo
  const lancamentos = useMemo(() => progSemanais.filter(p =>
    (filtroCategoria.length === 0 || filtroCategoria.includes((p.categoria_operacional || "").trim())) &&
    (filtroModulo.length === 0 || filtroModulo.includes((p.modulo || "").trim())) &&
    (filtroTipo.length === 0 || filtroTipo.includes((p.tipo || "").trim()))
  ), [progSemanais, filtroCategoria, filtroModulo, filtroTipo])

  // Um registro por equipamento × mês
  const equipMes = useMemo<EquipMes[]>(() => {
    const grupos = new Map<string, ProgSemanal[]>()
    for (const p of lancamentos) {
      const chave = `${p.mes_numero}|${p.placa || p.id}`
      if (!grupos.has(chave)) grupos.set(chave, [])
      grupos.get(chave)!.push(p)
    }
    return Array.from(grupos.entries()).map(([chave, itens]) => {
      const ordenados = [...itens].sort(ordemCronologica)
      const ultimo = ordenados[ordenados.length - 1]
      const concluido = itens.some(i => i.status === "CONCLUÍDO")
      const per = periodoDoMes(ultimo.mes_numero)
      const mesEncerrado = per ? String(per.data_fim).slice(0, 10) < hoje : true
      const situacao: SituacaoEquip = concluido ? "REALIZADO" : mesEncerrado ? "NÃO REALIZADO" : "EM ABERTO"
      return {
        chave,
        mes: ultimo.mes_numero,
        placa: ultimo.placa || "—",
        categoria: (ultimo.categoria_operacional || "—").trim() || "—",
        modulo: (ultimo.modulo || "—").trim() || "—",
        tipo: (ultimo.tipo || "—").trim() || "—",
        situacao,
        ultimoStatus: concluido ? "CONCLUÍDO" : ultimo.status,
        lancamentos: itens.length,
        reprogramacoes: itens.filter(i => i.status === "REPROGRAMADO").length,
        ultimaSemana: ultimo.semana_iso,
        ultimoInicio: ultimo.data_inicio,
        observacoes: ordenados.map(i => i.observacoes).filter(Boolean).join(" | "),
      }
    })
  }, [lancamentos, periodoDoMes, hoje])

  const resumir = (lista: EquipMes[], lancs: ProgSemanal[]) => {
    const programados = lista.length
    const realizados = lista.filter(e => e.situacao === "REALIZADO").length
    const naoRealizados = lista.filter(e => e.situacao === "NÃO REALIZADO").length
    const emAberto = lista.filter(e => e.situacao === "EM ABERTO").length
    return {
      programados, realizados, naoRealizados, emAberto,
      pct: programados > 0 ? Math.round(realizados / programados * 100) : null,
      reprogramacoes: lancs.filter(l => l.status === "REPROGRAMADO").length,
      cancelados: lancs.filter(l => l.status === "CANCELADO").length,
      lancamentos: lancs.length,
    }
  }

  const porMes = useMemo(() => MESES.map((nome, i) => {
    const mes = i + 1
    const r = resumir(equipMes.filter(e => e.mes === mes), lancamentos.filter(l => l.mes_numero === mes))
    return { mes, nome, abr: MESES_A[i], periodo: periodoDoMes(mes), ...r }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [equipMes, lancamentos, periodoDoMes])

  const escopoEquip = visao === "anual" ? equipMes : equipMes.filter(e => e.mes === mesFoco)
  const escopoLanc = visao === "anual" ? lancamentos : lancamentos.filter(l => l.mes_numero === mesFoco)
  const kpi = resumir(escopoEquip, escopoLanc)
  const tituloEscopo = visao === "anual" ? `Ano ${anoAtivo}` : `${MESES[mesFoco - 1]} ${anoAtivo}`

  const porCategoria = useMemo(() => {
    const m = new Map<string, { categoria: string; REALIZADO: number; "NÃO REALIZADO": number; "EM ABERTO": number }>()
    for (const e of escopoEquip) {
      if (!m.has(e.categoria)) m.set(e.categoria, { categoria: e.categoria, REALIZADO: 0, "NÃO REALIZADO": 0, "EM ABERTO": 0 })
      m.get(e.categoria)![e.situacao]++
    }
    return Array.from(m.values()).sort((a, b) =>
      (b.REALIZADO + b["NÃO REALIZADO"] + b["EM ABERTO"]) - (a.REALIZADO + a["NÃO REALIZADO"] + a["EM ABERTO"]))
  }, [escopoEquip])

  const motivosNaoRealizado = useMemo(() => {
    const m = new Map<string, number>()
    for (const e of escopoEquip) if (e.situacao !== "REALIZADO") m.set(e.ultimoStatus, (m.get(e.ultimoStatus) ?? 0) + 1)
    return Array.from(m.entries()).map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value)
  }, [escopoEquip])

  const lista = useMemo(() => escopoEquip
    .filter(e => listaSituacao === "TODOS" || e.situacao === listaSituacao)
    .sort((a, b) => a.mes - b.mes || a.placa.localeCompare(b.placa)), [escopoEquip, listaSituacao])

  const chartMensal = porMes.map(m => ({
    mes: m.abr, mesNum: m.mes,
    REALIZADO: m.realizados, "NÃO REALIZADO": m.naoRealizados, "EM ABERTO": m.emAberto,
    pct: m.pct,
  }))

  const focarMes = (mes: number) => { setMesFoco(mes); setVisao("mensal") }
  const limparFiltros = () => { setFiltroCategoria([]); setFiltroModulo([]); setFiltroTipo([]) }
  const temFiltro = filtroCategoria.length + filtroModulo.length + filtroTipo.length > 0
  const fmtPeriodo = (p?: PeriodoCal) => p ? `${fmtBR(String(p.data_inicio).slice(0, 10)).slice(0, 5)} a ${fmtBR(String(p.data_fim).slice(0, 10)).slice(0, 5)}` : "—"
  const corPct = (pct: number | null) => pct == null ? "text-gray-400" : pct >= 100 ? "text-emerald-700 bg-emerald-50" : pct >= 80 ? "text-amber-700 bg-amber-50" : "text-red-700 bg-red-50"

  const Card = ({ titulo, valor, sub, cor }: { titulo: string; valor: string | number; sub?: string; cor: string }) => (
    <div className="rounded-2xl border border-gray-200 bg-white p-4 flex flex-col gap-1 min-w-0">
      <span className="text-[10px] font-bold text-gray-500 uppercase tracking-widest truncate">{titulo}</span>
      <span className={`text-2xl font-black ${cor}`}>{valor}</span>
      {sub && <span className="text-[10px] text-gray-500 truncate">{sub}</span>}
    </div>
  )

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col items-center gap-1">
        <p className="text-xl font-black text-gray-900 uppercase text-center tracking-widest">Resumo — {tituloEscopo}</p>
        <p className="text-xs text-gray-500 text-center">
          Por equipamento no mês operacional · Realizado = concluído no mês · Não realizado = mês encerrado sem conclusão · Em aberto = mês em andamento
        </p>
      </div>

      {/* Controles: visão + filtros */}
      <div className="rounded-2xl border border-gray-200 bg-white p-4 flex flex-wrap items-center gap-3">
        <div className="inline-flex rounded-lg border border-gray-300 overflow-hidden">
          {(["anual", "mensal"] as const).map(v => (
            <button key={v} type="button" onClick={() => setVisao(v)}
              className={`px-3 py-1.5 text-xs font-bold uppercase ${visao === v ? "bg-green-700 text-white" : "bg-white text-gray-700 hover:bg-gray-50"}`}>
              {v === "anual" ? "Anual" : "Mensal"}
            </button>
          ))}
        </div>
        {visao === "mensal" && (
          <select value={mesFoco} onChange={e => setMesFoco(Number(e.target.value))}
            className="px-2 py-1.5 text-xs font-bold rounded-lg border border-gray-300 bg-gray-50 text-gray-700 outline-none">
            {porMes.map(m => (
              <option key={m.mes} value={m.mes}>{m.nome}{m.periodo ? ` (${fmtPeriodo(m.periodo)})` : ""}</option>
            ))}
          </select>
        )}
        <span className="h-6 w-px bg-gray-200" />
        <CheckboxMultiSelect values={filtroCategoria} onChange={setFiltroCategoria} options={opcoes.categorias} placeholder="Todas Categorias" />
        <CheckboxMultiSelect values={filtroModulo} onChange={setFiltroModulo} options={opcoes.modulos} placeholder="Todos os Módulos" />
        <CheckboxMultiSelect values={filtroTipo} onChange={setFiltroTipo} options={opcoes.tipos} placeholder="Todos os Tipos" />
        {temFiltro && (
          <button type="button" onClick={limparFiltros} className="flex items-center gap-1 px-2 py-1.5 text-xs font-semibold rounded-lg text-red-600 border border-red-200 bg-red-50 hover:bg-red-100">
            <X size={12} /> Limpar
          </button>
        )}
        <span className="ml-auto text-[10px] text-gray-500">Clique num mês do gráfico para ver o detalhe daquele mês</span>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-7 gap-3">
        <Card titulo="Equip. programados" valor={kpi.programados} sub={`${kpi.lancamentos} lançamentos`} cor="text-gray-900" />
        <Card titulo="Realizados" valor={kpi.realizados} cor="text-emerald-700" />
        <Card titulo="Não realizados" valor={kpi.naoRealizados} sub="mês encerrado sem conclusão" cor="text-red-700" />
        <Card titulo="Em aberto" valor={kpi.emAberto} sub="mês em andamento" cor="text-amber-700" />
        <Card titulo="% Execução" valor={kpi.pct != null ? `${kpi.pct}%` : "—"} sub="meta 100%" cor={kpi.pct == null ? "text-gray-400" : kpi.pct >= 100 ? "text-emerald-700" : "text-red-700"} />
        <Card titulo="Reprogramações" valor={kpi.reprogramacoes} sub="lançamentos reprogramados" cor="text-blue-700" />
        <Card titulo="Cancelados" valor={kpi.cancelados} sub="lançamentos cancelados" cor="text-gray-700" />
      </div>

      {/* Gráfico mensal */}
      <div className="rounded-2xl border border-gray-200 bg-white p-5">
        <p className="text-xs font-bold text-gray-600 uppercase tracking-widest mb-4 text-center">
          Realizado × Não realizado por mês operacional — {anoAtivo}
        </p>
        <ResponsiveContainer width="100%" height={300}>
          <BarChart data={chartMensal} margin={{ top: 24, right: 16, left: -20, bottom: 0 }}
            onClick={(e: any) => { const m = e?.activePayload?.[0]?.payload?.mesNum; if (m) focarMes(m) }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" vertical={false} />
            <XAxis dataKey="mes" tick={{ fill: "#64748b", fontSize: 11 }} />
            <YAxis allowDecimals={false} tick={{ fill: "#64748b", fontSize: 11 }} />
            <ReTooltip content={({ active, payload, label }: any) => {
              if (!active || !payload?.length) return null
              const d = payload[0].payload
              return (
                <div className="bg-white border border-gray-200 rounded-xl px-4 py-2.5 shadow-xl text-xs">
                  <p className="font-bold text-gray-700 mb-1">{label} · {d.pct != null ? `${d.pct}% execução` : "sem programação"}</p>
                  <p className="text-emerald-700 font-semibold">Realizados: {d.REALIZADO}</p>
                  <p className="text-red-700 font-semibold">Não realizados: {d["NÃO REALIZADO"]}</p>
                  <p className="text-amber-700 font-semibold">Em aberto: {d["EM ABERTO"]}</p>
                </div>
              )
            }} />
            <Legend wrapperStyle={{ fontSize: 11 }} />
            <Bar dataKey="REALIZADO" name="Realizado" stackId="s" fill={COR_SITUACAO["REALIZADO"]} cursor="pointer">
              {chartMensal.map(d => <Cell key={d.mesNum} opacity={visao === "mensal" && d.mesNum !== mesFoco ? 0.35 : 1} />)}
            </Bar>
            <Bar dataKey="NÃO REALIZADO" name="Não realizado" stackId="s" fill={COR_SITUACAO["NÃO REALIZADO"]} cursor="pointer">
              {chartMensal.map(d => <Cell key={d.mesNum} opacity={visao === "mensal" && d.mesNum !== mesFoco ? 0.35 : 1} />)}
            </Bar>
            <Bar dataKey="EM ABERTO" name="Em aberto" stackId="s" fill={COR_SITUACAO["EM ABERTO"]} radius={[4, 4, 0, 0]} cursor="pointer">
              {chartMensal.map(d => <Cell key={d.mesNum} opacity={visao === "mensal" && d.mesNum !== mesFoco ? 0.35 : 1} />)}
              <LabelList dataKey="pct" position="top" formatter={(v: any) => v != null ? `${v}%` : ""} fill="#374151" fontSize={11} fontWeight="bold" />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>

      {/* Por categoria + motivos */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="rounded-2xl border border-gray-200 bg-white p-5">
          <p className="text-xs font-bold text-gray-600 uppercase tracking-widest mb-4">Por categoria — {tituloEscopo}</p>
          {porCategoria.length === 0 ? <p className="text-sm text-gray-400 text-center py-10">Sem programação no período</p> : (
            <ResponsiveContainer width="100%" height={Math.max(180, porCategoria.length * 38)}>
              <BarChart data={porCategoria} layout="vertical" margin={{ top: 0, right: 24, left: 10, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" horizontal={false} />
                <XAxis type="number" allowDecimals={false} tick={{ fill: "#64748b", fontSize: 11 }} />
                <YAxis type="category" dataKey="categoria" width={110} tick={{ fill: "#374151", fontSize: 11, fontWeight: 600 }} />
                <ReTooltip />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Bar dataKey="REALIZADO" name="Realizado" stackId="c" fill={COR_SITUACAO["REALIZADO"]} />
                <Bar dataKey="NÃO REALIZADO" name="Não realizado" stackId="c" fill={COR_SITUACAO["NÃO REALIZADO"]} />
                <Bar dataKey="EM ABERTO" name="Em aberto" stackId="c" fill={COR_SITUACAO["EM ABERTO"]} radius={[0, 4, 4, 0]} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>
        <div className="rounded-2xl border border-gray-200 bg-white p-5">
          <p className="text-xs font-bold text-gray-600 uppercase tracking-widest mb-4">Situação do que não foi concluído — {tituloEscopo}</p>
          {motivosNaoRealizado.length === 0 ? <p className="text-sm text-emerald-700 font-semibold text-center py-10">Tudo concluído no período</p> : (
            <div className="flex flex-col gap-2">
              {motivosNaoRealizado.map(m => {
                const total = motivosNaoRealizado.reduce((s, x) => s + x.value, 0)
                const pct = Math.round(m.value / total * 100)
                return (
                  <div key={m.name} className="flex items-center gap-3">
                    <div className="w-32 shrink-0"><StatusBadge status={m.name} /></div>
                    <div className="flex-1 h-3 rounded-full bg-gray-100 overflow-hidden">
                      <div className="h-full rounded-full bg-red-500" style={{ width: `${pct}%` }} />
                    </div>
                    <span className="w-20 text-right text-xs font-bold text-gray-700">{m.value} ({pct}%)</span>
                  </div>
                )
              })}
              <p className="text-[10px] text-gray-500 mt-2">Último status do equipamento no mês (não realizados + em aberto).</p>
            </div>
          )}
        </div>
      </div>

      {/* Tabela mensal */}
      <div className="rounded-2xl border border-gray-200 bg-white overflow-hidden">
        <div className="p-4 border-b border-gray-200 flex justify-between items-center">
          <p className="text-xs font-bold text-gray-600 uppercase tracking-widest">Resumo mês a mês — {anoAtivo}</p>
          <span className="text-[10px] text-gray-400">Clique na linha para detalhar o mês</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm min-w-[760px]">
            <thead>
              <tr className="border-b border-gray-200">
                {["Mês operacional", "Período", "Programados", "Realizados", "Não realizados", "Em aberto", "Reprogramações", "% Execução"].map(h => (
                  <th key={h} className={`px-3 py-3 text-[10px] font-bold text-gray-500 uppercase ${h === "Mês operacional" ? "text-left" : "text-center"}`}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {porMes.map(m => (
                <tr key={m.mes} onClick={() => focarMes(m.mes)}
                  className={`cursor-pointer transition-colors ${visao === "mensal" && m.mes === mesFoco ? "bg-green-50" : "hover:bg-gray-50"}`}>
                  <td className="px-3 py-2.5 font-semibold text-gray-800">{ORDINAL[m.mes] ?? `${m.mes}ª`} {m.nome}</td>
                  <td className="px-3 py-2.5 text-center text-gray-500 text-xs">{fmtPeriodo(m.periodo)}</td>
                  <td className="px-3 py-2.5 text-center text-gray-800 font-semibold">{m.programados || "—"}</td>
                  <td className="px-3 py-2.5 text-center text-emerald-700 font-semibold">{m.programados ? m.realizados : "—"}</td>
                  <td className="px-3 py-2.5 text-center text-red-700 font-semibold">{m.programados ? m.naoRealizados : "—"}</td>
                  <td className="px-3 py-2.5 text-center text-amber-700 font-semibold">{m.programados ? m.emAberto : "—"}</td>
                  <td className="px-3 py-2.5 text-center text-blue-700">{m.programados ? m.reprogramacoes : "—"}</td>
                  <td className="px-3 py-2.5 text-center">
                    <span className={`font-bold text-xs px-2.5 py-0.5 rounded-full ${corPct(m.pct)}`}>{m.pct != null ? `${m.pct}%` : "—"}</span>
                  </td>
                </tr>
              ))}
              {(() => {
                const t = resumir(equipMes, lancamentos)
                return (
                  <tr className="bg-gray-100 font-black">
                    <td className="px-3 py-3 text-gray-900">TOTAL {anoAtivo}</td>
                    <td className="px-3 py-3" />
                    <td className="px-3 py-3 text-center text-gray-900">{t.programados}</td>
                    <td className="px-3 py-3 text-center text-emerald-700">{t.realizados}</td>
                    <td className="px-3 py-3 text-center text-red-700">{t.naoRealizados}</td>
                    <td className="px-3 py-3 text-center text-amber-700">{t.emAberto}</td>
                    <td className="px-3 py-3 text-center text-blue-700">{t.reprogramacoes}</td>
                    <td className="px-3 py-3 text-center"><span className={`text-xs px-2.5 py-0.5 rounded-full ${corPct(t.pct)}`}>{t.pct != null ? `${t.pct}%` : "—"}</span></td>
                  </tr>
                )
              })()}
            </tbody>
          </table>
        </div>
      </div>

      {/* Lista detalhada */}
      <div className="rounded-2xl border border-gray-200 bg-white overflow-hidden">
        <div className="p-4 border-b border-gray-200 flex flex-wrap gap-3 justify-between items-center">
          <p className="text-xs font-bold text-gray-600 uppercase tracking-widest">Equipamentos — {tituloEscopo} ({lista.length})</p>
          <div className="inline-flex rounded-lg border border-gray-300 overflow-hidden">
            {(["NÃO REALIZADO", "EM ABERTO", "REALIZADO", "TODOS"] as const).map(v => (
              <button key={v} type="button" onClick={() => setListaSituacao(v)}
                className={`px-3 py-1.5 text-[10px] font-bold uppercase ${listaSituacao === v ? "bg-gray-900 text-white" : "bg-white text-gray-700 hover:bg-gray-50"}`}>
                {v === "TODOS" ? "Todos" : v === "NÃO REALIZADO" ? "Não realizados" : v === "EM ABERTO" ? "Em aberto" : "Realizados"}
              </button>
            ))}
          </div>
        </div>
        <div className="overflow-x-auto max-h-[520px] overflow-y-auto">
          <table className="w-full text-sm min-w-[900px]">
            <thead className="sticky top-0 bg-white">
              <tr className="border-b border-gray-200">
                {["Mês", "Placa", "Categoria", "Módulo", "Tipo", "Situação", "Último status", "Lançamentos", "Última semana", "Observações"].map(h => (
                  <th key={h} className="px-3 py-2.5 text-[10px] font-bold text-gray-500 uppercase text-left">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {lista.length === 0 ? (
                <tr><td colSpan={10} className="px-3 py-8 text-center text-gray-400">Nenhum equipamento nesta situação</td></tr>
              ) : lista.map(e => (
                <tr key={e.chave} className="hover:bg-gray-50">
                  <td className="px-3 py-2 text-gray-700">{MESES_A[e.mes - 1]}</td>
                  <td className="px-3 py-2 font-bold text-gray-900">{e.placa}</td>
                  <td className="px-3 py-2 text-gray-700">{e.categoria}</td>
                  <td className="px-3 py-2 text-gray-700">{e.modulo}</td>
                  <td className="px-3 py-2 text-gray-700">{e.tipo}</td>
                  <td className="px-3 py-2">
                    <span className="text-[10px] font-black px-2 py-0.5 rounded-full text-white" style={{ background: COR_SITUACAO[e.situacao] }}>{e.situacao}</span>
                  </td>
                  <td className="px-3 py-2"><StatusBadge status={e.ultimoStatus} /></td>
                  <td className="px-3 py-2 text-center text-gray-700">{e.lancamentos}{e.reprogramacoes ? ` (${e.reprogramacoes} reprog.)` : ""}</td>
                  <td className="px-3 py-2 text-gray-700">{e.ultimaSemana ? `S${String(e.ultimaSemana).padStart(2, "0")}` : "—"}{e.ultimoInicio ? ` · ${fmtBR(e.ultimoInicio).slice(0, 5)}` : ""}</td>
                  <td className="px-3 py-2 text-gray-600 max-w-[280px] truncate" title={e.observacoes}>{e.observacoes || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
