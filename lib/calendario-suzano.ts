/**
 * Períodos operacionais Suzano ("RF'08", "RF'09", ...), tabela `calendario_suzano`.
 * Cada linha define um intervalo de datas civis arbitrário (data_inicio..data_fim) que
 * raramente coincide com o mês civil — por isso "a que mês/RF pertence esta data" nunca
 * pode ser derivado de `Date.getMonth()`, precisa checar contra esses intervalos.
 */

export type PeriodoSuzano = {
  ano: number | string
  mes: number | string
  data_inicio: string
  data_fim: string
}

export const MONTHS_PT = [
  'janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho',
  'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'
]

/** Período Suzano (linha de calendario_suzano) que contém a data informada, ou null se nenhum cadastrado cobre essa data. */
export function findPeriodoSuzano(dataISO: string | null | undefined, calendario: PeriodoSuzano[] | null | undefined): PeriodoSuzano | null {
  if (!dataISO) return null
  const data = dataISO.split('T')[0]
  if (!Array.isArray(calendario)) return null
  return calendario.find(p => p && p.data_inicio <= data && p.data_fim >= data) || null
}

/**
 * Mês/ano "operacional" de uma data: usa o período Suzano que contém a data quando
 * existe um cadastrado em `calendario_suzano`; só cai para o mês civil quando a data
 * não está coberta por nenhum período (ex: dado histórico anterior ao calendário).
 */
export function mesAnoOperacional(dataISO: string | null | undefined, calendario: PeriodoSuzano[] | null | undefined): { mes: string; ano: string } {
  const periodo = findPeriodoSuzano(dataISO, calendario)
  if (periodo) {
    return {
      mes: MONTHS_PT[Number(periodo.mes) - 1] || 'janeiro',
      ano: String(periodo.ano)
    }
  }

  if (!dataISO) return { mes: '', ano: '' }
  const d = new Date(dataISO)
  if (isNaN(d.getTime())) return { mes: '', ano: '' }
  return { mes: MONTHS_PT[d.getMonth()], ano: String(d.getFullYear()) }
}

/** "RF'12/2026" a partir de um período Suzano. */
export function rotuloRF(p: PeriodoSuzano): string {
  return `RF'${String(Number(p.mes)).padStart(2, '0')}/${p.ano}`
}

/** Soma dias a uma data ISO (YYYY-MM-DD), sem depender do fuso da máquina. */
export function somarDiasISO(dataISO: string, dias: number): string {
  const d = new Date(dataISO.slice(0, 10) + 'T00:00:00Z')
  d.setUTCDate(d.getUTCDate() + dias)
  return d.toISOString().slice(0, 10)
}

export type IntervaloOperacional = {
  inicio: string
  fim: string
  /** "RF'12/2026" ou, sem período cadastrado, "Dezembro/2026". */
  rotulo: string
  periodo: PeriodoSuzano | null
}

/**
 * Intervalo operacional que contém a data: o período Suzano (RF) quando cadastrado; senão o
 * mês civil, recortado para não invadir períodos vizinhos já cadastrados.
 */
export function intervaloOperacional(dataISO: string, calendario: PeriodoSuzano[] | null | undefined): IntervaloOperacional {
  const data = dataISO.slice(0, 10)
  const cal = Array.isArray(calendario) ? calendario : []
  const periodo = findPeriodoSuzano(data, cal)
  if (periodo) {
    return { inicio: String(periodo.data_inicio).slice(0, 10), fim: String(periodo.data_fim).slice(0, 10), rotulo: rotuloRF(periodo), periodo }
  }
  const [y, m] = data.split('-').map(Number)
  let inicio = `${y}-${String(m).padStart(2, '0')}-01`
  let fim = somarDiasISO(m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`, -1)
  for (const p of cal) {
    const pi = String(p.data_inicio).slice(0, 10), pf = String(p.data_fim).slice(0, 10)
    if (pf >= inicio && pf < data) inicio = somarDiasISO(pf, 1)
    if (pi <= fim && pi > data) fim = somarDiasISO(pi, -1)
  }
  const nome = MONTHS_PT[m - 1] || ''
  return { inicio, fim, rotulo: `${nome.charAt(0).toUpperCase()}${nome.slice(1)}/${y}`, periodo: null }
}

/**
 * Anos para filtros de dashboard: SÓ os anos que têm calendário Suzano cadastrado (o ano
 * operacional novo aparece assim que o calendário dele é cadastrado, mesmo sem lançamento).
 * Os extras (anos dos dados, ano selecionado) só entram enquanto o calendário ainda não
 * carregou/está vazio, para o filtro não ficar sem opção. Retorna texto, em ordem crescente.
 */
export function anosParaFiltro(
  calendario: PeriodoSuzano[] | null | undefined,
  extras: Array<string | number | null | undefined> = []
): string[] {
  const doCalendario = (Array.isArray(calendario) ? calendario : []).map((p) => Number(p?.ano)).filter((a) => a > 0)
  const base = doCalendario.length > 0 ? doCalendario : extras.map((e) => Number(e)).filter((a) => a > 0)
  return Array.from(new Set(base)).sort((a, b) => a - b).map(String)
}

/**
 * Meses (1..12) do ano escolhido no filtro: os períodos cadastrados no calendário Suzano para
 * aquele ano; sem ano escolhido ou sem calendário daquele ano, os 12 meses.
 */
export function mesesDoAno(calendario: PeriodoSuzano[] | null | undefined, ano: string | number | null | undefined): number[] {
  const a = Number(ano)
  const doAno = a > 0 && Array.isArray(calendario)
    ? Array.from(new Set(calendario.filter((p) => Number(p?.ano) === a).map((p) => Number(p.mes)).filter((m) => m >= 1 && m <= 12)))
    : []
  return doAno.length > 0 ? doAno.sort((x, y) => x - y) : [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]
}
