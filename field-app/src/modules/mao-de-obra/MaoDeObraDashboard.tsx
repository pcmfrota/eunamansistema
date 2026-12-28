"use client";

import React, { useMemo, useRef, useState } from "react";
import jsPDF from "jspdf";
import html2canvas from "html2canvas";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  Legend,
  LabelList
} from "recharts";
import { BarChart2, Clock, Users, TrendingUp, ClipboardList, Download, Loader2, CheckCircle2, Percent, AlertCircle } from "lucide-react";
import { findPeriodoSuzano, MONTHS_PT, anosParaFiltro, mesesDoAno } from "@/lib/calendario-suzano";
import { salvarOuCompartilharBlob } from "@/lib/pdf-share";
import type { FichaMaoObraItem, AtividadeJornada } from "./FichaPDFModal";
import { StatTile } from "../../ui/primitives/StatTile";
import { getCurrentLocalDate } from "@/src/utils/dateUtils";
import { lerAssinaturaJornada } from "@/lib/maoObraJornada";

const PRODUTIVO_COLOR = "#4f46e5"; // indigo — paleta padrão do projeto
const OCIOSO_COLOR = "#f97316"; // laranja — usado como "Improdutivo" na exibição
const NAO_APONTADO_COLOR = "#94a3b8"; // slate — tempo da jornada sem nenhum registro
const PIE_COLORS = ["#4f46e5", "#10b981", "#f97316", "#0ea5e9", "#a855f7", "#ec4899", "#14b8a6", "#eab308", "#ef4444", "#64748b", "#a1a1aa"];

// Duração da jornada (início/fim do dia) menos o total apontado — mesmo cálculo já usado
// no relatório individual (FichaPDFModal), aqui agregado pro dashboard.
function calcNaoApontado(f: FichaMaoObraItem): number {
  if (!f.hora_inicio_jornada || !f.hora_fim_jornada) return 0;
  const [h1, m1] = f.hora_inicio_jornada.split(":").map(Number);
  const [h2, m2] = f.hora_fim_jornada.split(":").map(Number);
  if ([h1, m1, h2, m2].some(v => isNaN(v))) return 0;
  let totalMin = (h2 * 60 + m2) - (h1 * 60 + m1);
  if (totalMin < 0) totalMin += 24 * 60;
  const duracaoJornada = totalMin / 60;
  const apontado = f.tempo_total_horas || 0;
  return Math.max(0, Number((duracaoJornada - apontado).toFixed(2)));
}

// Formata o valor de uma barra/fatia só quando há algo relevante pra mostrar — evita poluir
// o gráfico com rótulos "0h" em toda barra vazia.
const horasLabel = (v: any) => (typeof v === "number" && v > 0 ? `${v}h` : "");
const minutosParaHoras = (min: number) => {
  const h = Math.floor((min || 0) / 60);
  const m = (min || 0) % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
};

interface Props {
  fichas: FichaMaoObraItem[];
  apontamentos?: AtividadeJornada[];
  colaboradores?: any[];
  calendario?: any[];
}

export default function MaoDeObraDashboard({ fichas = [], apontamentos = [], colaboradores = [], calendario = [] }: Props) {
  const currentPeriod = useMemo(() => {
    const today = getCurrentLocalDate();
    const period = Array.isArray(calendario) ? calendario.find(p => p && p.data_inicio <= today && p.data_fim >= today) : null;
    if (period) return period;
    const now = new Date();
    return { ano: now.getFullYear(), mes: now.getMonth() + 1 };
  }, [calendario]);

  const defaultMonthName = useMemo(() => MONTHS_PT[Number(currentPeriod.mes) - 1] || "janeiro", [currentPeriod]);
  const defaultYearString = useMemo(() => String(currentPeriod.ano), [currentPeriod]);

  const [filterMes, setFilterMes] = useState(defaultMonthName);
  const [filterAno, setFilterAno] = useState(defaultYearString);
  const [filterColaborador, setFilterColaborador] = useState("");
  const [exportandoPdf, setExportandoPdf] = useState(false);
  // Envolve todo o conteúdo do relatório (KPIs + gráficos + tabelas) — é essa área que vira
  // a imagem capturada pelo html2canvas na exportação em PDF, sem incluir a barra de filtros.
  const reportRef = useRef<HTMLDivElement>(null);
  // Filtro exclusivo da seção "Atividades e Observações" abaixo — não afeta os gráficos
  // acima, só o detalhamento apontamento-por-apontamento (junto com o colaborador, permite
  // abrir exatamente o dia de um único colaborador).
  const [filterDia, setFilterDia] = useState("");

  // Período personalizado (De/Até): quando preenchido, vale mais que o mês/ano do calendário
  // Suzano acima — dá pra olhar uma janela de datas qualquer, sem ficar preso a um RF inteiro.
  const [filtroDataInicio, setFiltroDataInicio] = useState("");
  const [filtroDataFim, setFiltroDataFim] = useState("");
  const periodoPersonalizadoAtivo = Boolean(filtroDataInicio && filtroDataFim);

  // Período selecionado: usa o intervalo real do calendário Suzano (RF'XX) quando existe, senão cai pro mês civil.
  const selectedPeriodo = useMemo(() => {
    if (periodoPersonalizadoAtivo) {
      return { mes: null, ano: null, data_inicio: filtroDataInicio, data_fim: filtroDataFim };
    }

    const mIdx = MONTHS_PT.indexOf(filterMes.toLowerCase()) + 1;
    const yVal = Number(filterAno);

    if (mIdx > 0 && yVal > 0) {
      const cal = (calendario || []).find(p => p && Number(p.mes) === mIdx && Number(p.ano) === yVal);
      if (cal) return cal;
    }

    const today = new Date();
    const targetMonth = mIdx > 0 ? mIdx : today.getMonth() + 1;
    const targetYear = yVal > 0 ? yVal : today.getFullYear();
    const data_inicio = `${targetYear}-${String(targetMonth).padStart(2, "0")}-01`;
    const diasNoMes = new Date(targetYear, targetMonth, 0).getDate();
    const data_fim = `${targetYear}-${String(targetMonth).padStart(2, "0")}-${String(diasNoMes).padStart(2, "0")}`;
    return { mes: targetMonth, ano: targetYear, data_inicio, data_fim };
  }, [calendario, filterMes, filterAno, periodoPersonalizadoAtivo, filtroDataInicio, filtroDataFim]);

  const anoOptions = useMemo(() => {
    const anos = new Set<string>();
    (fichas || []).forEach(f => {
      const d = f.data_jornada || f.created_at?.split("T")[0];
      if (d) anos.add(d.split("-")[0]);
    });
    // Só os anos com calendário Suzano cadastrado (fichas/selecionado só enquanto o calendário não carrega).
    return anosParaFiltro(calendario, [...Array.from(anos), filterAno]);
  }, [fichas, calendario, filterAno]);

  const colaboradorOptions = useMemo(
    () => Array.from(new Set((fichas || []).map(f => f.mecanico_nome).filter(Boolean))).sort(),
    [fichas]
  );

  const fichasFiltradas = useMemo(() => {
    return (fichas || []).filter(f => {
      const d = f.data_jornada || f.created_at?.split("T")[0];
      if (!d) return false;
      if (d < selectedPeriodo.data_inicio || d > selectedPeriodo.data_fim) return false;
      if (filterColaborador && f.mecanico_nome !== filterColaborador) return false;
      return true;
    });
  }, [fichas, selectedPeriodo, filterColaborador]);

  const kpis = useMemo(() => {
    const finalizadas = fichasFiltradas.filter(f => f.status === "Finalizado").length;
    const horasTotais = fichasFiltradas.reduce((acc, f) => acc + (f.tempo_total_horas || 0), 0);
    const horasProdutivas = fichasFiltradas.reduce((acc, f) => acc + (f.tempo_produtivo_horas || 0), 0);
    const horasOciosas = fichasFiltradas.reduce((acc, f) => acc + (f.tempo_ocioso_horas || 0), 0);
    const horasNaoApontadas = fichasFiltradas.reduce((acc, f) => acc + calcNaoApontado(f), 0);
    const produtividade = horasTotais > 0 ? Math.round((horasProdutivas / horasTotais) * 100) : 0;
    const colaboradoresAtivos = new Set(fichasFiltradas.map(f => f.mecanico_nome)).size;
    return {
      finalizadas,
      horasTotais: Number(horasTotais.toFixed(1)),
      horasProdutivas: Number(horasProdutivas.toFixed(1)),
      horasOciosas: Number(horasOciosas.toFixed(1)),
      horasNaoApontadas: Number(horasNaoApontadas.toFixed(1)),
      produtividade,
      colaboradoresAtivos
    };
  }, [fichasFiltradas]);

  // Horas por dia dentro do período selecionado
  const dadosPorDia = useMemo(() => {
    const map: Record<string, { produtivo: number; ocioso: number; naoApontado: number }> = {};
    fichasFiltradas.forEach(f => {
      const d = f.data_jornada || f.created_at?.split("T")[0];
      if (!d) return;
      if (!map[d]) map[d] = { produtivo: 0, ocioso: 0, naoApontado: 0 };
      map[d].produtivo += f.tempo_produtivo_horas || 0;
      map[d].ocioso += f.tempo_ocioso_horas || 0;
      map[d].naoApontado += calcNaoApontado(f);
    });
    return Object.entries(map)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([data, v]) => ({
        data: data.split("-").reverse().slice(0, 2).join("/"),
        produtivo: Number(v.produtivo.toFixed(2)),
        ocioso: Number(v.ocioso.toFixed(2)),
        naoApontado: Number(v.naoApontado.toFixed(2))
      }));
  }, [fichasFiltradas]);

  // Tendência mensal — todas as fichas, agrupadas pelo período Suzano de cada data_jornada
  const dadosPorMes = useMemo(() => {
    const map: Record<string, { ano: number; mes: number; produtivo: number; ocioso: number; naoApontado: number }> = {};
    (fichas || []).forEach(f => {
      const d = f.data_jornada || f.created_at?.split("T")[0];
      if (!d) return;
      const periodo = findPeriodoSuzano(d, calendario);
      const ano = periodo ? Number(periodo.ano) : Number(d.split("-")[0]);
      const mes = periodo ? Number(periodo.mes) : Number(d.split("-")[1]);
      const key = `${ano}-${String(mes).padStart(2, "0")}`;
      if (!map[key]) map[key] = { ano, mes, produtivo: 0, ocioso: 0, naoApontado: 0 };
      map[key].produtivo += f.tempo_produtivo_horas || 0;
      map[key].ocioso += f.tempo_ocioso_horas || 0;
      map[key].naoApontado += calcNaoApontado(f);
    });
    return Object.entries(map)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([, v]) => ({
        mes: `${(MONTHS_PT[v.mes - 1] || "-").slice(0, 3)}/${String(v.ano).slice(2)}`,
        produtivo: Number(v.produtivo.toFixed(2)),
        ocioso: Number(v.ocioso.toFixed(2)),
        naoApontado: Number(v.naoApontado.toFixed(2))
      }));
  }, [fichas, calendario]);

  // Distribuição por tipo de atividade, no período selecionado.
  // Fonte primária é a lista de apontamentos individuais; cai para o JSONB
  // legado (ficha.atividades) só para fichas antigas sem nenhum apontamento próprio.
  const dadosPorTipo = useMemo(() => {
    const map: Record<string, number> = {};
    const jornadaIds = new Set(fichasFiltradas.map(f => f.id));
    const jornadasComApontamento = new Set<string>();

    (apontamentos || []).forEach(a => {
      if (!a.jornada_id || !jornadaIds.has(a.jornada_id)) return;
      jornadasComApontamento.add(a.jornada_id);
      const minutos = typeof a.tempo_gasto_minutos === "number" ? a.tempo_gasto_minutos : 0;
      if (!minutos) return;
      map[a.tipo_atividade] = (map[a.tipo_atividade] || 0) + minutos / 60;
    });

    fichasFiltradas.forEach(f => {
      if (jornadasComApontamento.has(f.id)) return;
      (f.atividades || []).forEach(a => {
        if (!a.tempo_gasto) return;
        const [h, m] = a.tempo_gasto.split(":").map(Number);
        if (isNaN(h) || isNaN(m)) return;
        map[a.tipo_atividade] = (map[a.tipo_atividade] || 0) + h + m / 60;
      });
    });

    return Object.entries(map)
      .map(([name, value]) => ({ name, value: Number(value.toFixed(2)) }))
      .sort((a, b) => b.value - a.value);
  }, [fichasFiltradas, apontamentos]);

  const totalHorasPorTipo = useMemo(() => dadosPorTipo.reduce((s, d) => s + d.value, 0) || 1, [dadosPorTipo]);

  // Ranking por colaborador — mostra, para cada um, quanto da carga horária da jornada
  // (início/fim apontados) foi produtivo, improdutivo, e quanto ficou sem nenhum registro.
  const ranking = useMemo(() => {
    const map: Record<string, { produtivo: number; ocioso: number; naoApontado: number; total: number }> = {};
    fichasFiltradas.forEach(f => {
      const nome = f.mecanico_nome || "Sem nome";
      if (!map[nome]) map[nome] = { produtivo: 0, ocioso: 0, naoApontado: 0, total: 0 };
      map[nome].produtivo += f.tempo_produtivo_horas || 0;
      map[nome].ocioso += f.tempo_ocioso_horas || 0;
      map[nome].naoApontado += calcNaoApontado(f);
      map[nome].total += f.tempo_total_horas || 0;
    });
    return Object.entries(map)
      .map(([nome, v]) => ({
        nome,
        produtivo: Number(v.produtivo.toFixed(1)),
        ocioso: Number(v.ocioso.toFixed(1)),
        naoApontado: Number(v.naoApontado.toFixed(1)),
        total: Number(v.total.toFixed(1)),
        pct: v.total > 0 ? Math.round((v.produtivo / v.total) * 100) : 0
      }))
      .sort((a, b) => b.total - a.total);
  }, [fichasFiltradas]);

  // Seção "Sem apontamento": só jornadas FINALIZADAS (uma jornada aberta ainda tem horas
  // futuras que não podem contar como falta de lançamento). As lacunas e a justificativa
  // vêm do que o mecânico confirmou na assinatura (somente leitura, nada é gravado).
  const semApontamento = useMemo(() => {
    const finalizadas = fichasFiltradas.filter(f => f.status === "Finalizado");
    let horasJornada = 0;
    let horasSem = 0;
    let justificadas = 0;
    const linhas = finalizadas
      .map(f => {
        const sem = calcNaoApontado(f);
        const apontado = f.tempo_total_horas || 0;
        horasJornada += sem + apontado;
        horasSem += sem;
        const assin = lerAssinaturaJornada(f.assinatura_mecanico);
        const justificativa = (assin?.justificativa_lacunas || "").trim();
        if (sem > 0 && justificativa) justificadas += 1;
        return {
          id: f.id,
          data: f.data_jornada || f.created_at?.split("T")[0] || "",
          colaborador: f.mecanico_nome || "Sem nome",
          jornada: `${f.hora_inicio_jornada || "-"} às ${f.hora_fim_jornada || "-"}`,
          apontado: Number(apontado.toFixed(2)),
          sem,
          lacunas: (assin?.lacunas || []).map(l => `${l.inicio}–${l.fim}`).join(", "),
          justificativa,
        };
      })
      .filter(l => l.sem > 0)
      .sort((a, b) => (a.data !== b.data ? b.data.localeCompare(a.data) : b.sem - a.sem));
    return {
      horas: Number(horasSem.toFixed(1)),
      pct: horasJornada > 0 ? Math.round((horasSem / horasJornada) * 100) : 0,
      jornadasComLacuna: linhas.length,
      totalFinalizadas: finalizadas.length,
      justificadas,
      linhas,
    };
  }, [fichasFiltradas]);

  // Proporção geral Produtivo x Improdutivo x Não Apontado, no período selecionado
  const dadosProdutivoImprodutivo = useMemo(
    () => [
      { name: "Produtivo", value: kpis.horasProdutivas },
      { name: "Improdutivo", value: kpis.horasOciosas },
      { name: "Não Apontado", value: kpis.horasNaoApontadas }
    ],
    [kpis]
  );

  // Horas por colaborador (produtivo x improdutivo x não apontado) — mesma base do ranking, em gráfico
  const dadosPorColaborador = useMemo(
    () => ranking.map(r => ({ nome: r.nome, produtivo: r.produtivo, ocioso: r.ocioso, naoApontado: r.naoApontado })),
    [ranking]
  );

  // Distribuição por Tipo de Manutenção (Corretiva Emergencial/Programada, Preventiva, Preditiva)
  const dadosPorTipoManutencao = useMemo(() => {
    const jornadaIds = new Set(fichasFiltradas.map(f => f.id));
    const map: Record<string, number> = {};
    (apontamentos || []).forEach(a => {
      if (!a.jornada_id || !jornadaIds.has(a.jornada_id) || !a.tipo_manutencao) return;
      const minutos = typeof a.tempo_gasto_minutos === "number" ? a.tempo_gasto_minutos : 0;
      map[a.tipo_manutencao] = (map[a.tipo_manutencao] || 0) + minutos / 60;
    });
    return Object.entries(map)
      .map(([name, value]) => ({ name, value: Number(value.toFixed(2)) }))
      .sort((a, b) => b.value - a.value);
  }, [fichasFiltradas, apontamentos]);

  // Detalhamento apontamento-por-apontamento (Atividades e Observações), respeitando o
  // período/colaborador filtrados acima mais o filtro de "Dia" exclusivo dessa seção.
  const apontamentosDetalhados = useMemo(() => {
    const fichaById: Record<string, FichaMaoObraItem> = {};
    fichasFiltradas.forEach(f => { fichaById[f.id] = f; });

    type Linha = {
      id: string; data: string; colaborador: string; hora_inicio: string; hora_fim: string;
      tipo_atividade: string; minutos: number; descricao: string; placa?: string;
    };
    const linhas: Linha[] = [];

    (apontamentos || []).forEach(a => {
      if (!a.jornada_id) return;
      const f = fichaById[a.jornada_id];
      if (!f) return;
      const data = f.data_jornada || f.created_at?.split("T")[0] || "";
      if (filterDia && data !== filterDia) return;
      linhas.push({
        id: a.id,
        data,
        colaborador: f.mecanico_nome,
        hora_inicio: a.hora_inicio || "-",
        hora_fim: a.hora_fim || "-",
        tipo_atividade: a.tipo_atividade,
        minutos: typeof a.tempo_gasto_minutos === "number" ? a.tempo_gasto_minutos : 0,
        descricao: a.descricao || "",
        placa: a.placa,
      });
    });

    // Fallback legado: fichas sem nenhum apontamento próprio, usando o JSONB antigo.
    const jornadasComApontamento = new Set((apontamentos || []).map(a => a.jornada_id).filter(Boolean));
    fichasFiltradas.forEach(f => {
      if (jornadasComApontamento.has(f.id)) return;
      const data = f.data_jornada || f.created_at?.split("T")[0] || "";
      if (filterDia && data !== filterDia) return;
      (f.atividades || []).forEach(a => {
        const [h, m] = (a.tempo_gasto || "0:00").split(":").map(Number);
        linhas.push({
          id: a.id,
          data,
          colaborador: f.mecanico_nome,
          hora_inicio: a.hora_inicio || "-",
          hora_fim: a.hora_fim || "-",
          tipo_atividade: a.tipo_atividade,
          minutos: (isNaN(h) ? 0 : h * 60) + (isNaN(m) ? 0 : m),
          descricao: a.descricao || "",
          placa: a.placa,
        });
      });
    });

    return linhas.sort((x, y) => {
      if (x.data !== y.data) return y.data.localeCompare(x.data);
      if (x.colaborador !== y.colaborador) return x.colaborador.localeCompare(y.colaborador);
      return (x.hora_inicio || "").localeCompare(y.hora_inicio || "");
    });
  }, [fichasFiltradas, apontamentos, filterDia]);

  // Quando dia + colaborador estão os dois selecionados, dá pra identificar a jornada exata
  // e mostrar o cabeçalho dela (horário do turno, status, observação da jornada).
  const fichaUnicaSelecionada = useMemo(() => {
    if (!filterDia || !filterColaborador) return null;
    return fichasFiltradas.find(f => (f.data_jornada || f.created_at?.split("T")[0]) === filterDia) || null;
  }, [fichasFiltradas, filterDia, filterColaborador]);

  const selectCls =
    "px-3 py-3 rounded-xl border border-zinc-800 bg-zinc-800 text-zinc-100 text-xs font-semibold outline-none";

  // Baixa o dashboard inteiro (KPIs + todos os gráficos + tabelas, exatamente como está na
  // tela, já filtrado) em PDF — tira uma "foto" real do layout renderizado (html2canvas) e
  // encaixa em página(s) A4 (jsPDF), quebrando em várias páginas quando o conteúdo é mais
  // alto que uma folha.
  const handleExportarPdf = async () => {
    if (!reportRef.current) return;
    setExportandoPdf(true);
    try {
      const canvas = await html2canvas(reportRef.current, {
        scale: 2,
        useCORS: true,
        backgroundColor: "#ffffff",
        logging: false,
        // As tabelas de Ranking e de Atividades/Observações têm altura limitada com scroll
        // na tela (max-h + overflow-y-auto) — sem isso, o PDF sairia cortado, mostrando só
        // a fatia visível. Expande essas duas só no clone usado pra captura.
        onclone: (clonedDoc: Document) => {
          clonedDoc.querySelectorAll<HTMLElement>('[data-pdf-expand="true"]').forEach(el => {
            el.style.maxHeight = "none";
            el.style.overflow = "visible";
          });
        }
      });

      const pdf = new jsPDF("p", "mm", "a4");
      const pageWidth = pdf.internal.pageSize.getWidth();
      const pageHeight = pdf.internal.pageSize.getHeight();
      const imgWidth = pageWidth;
      const imgHeight = (canvas.height * imgWidth) / canvas.width;
      const imgData = canvas.toDataURL("image/jpeg", 0.95);

      let heightLeft = imgHeight;
      let position = 0;
      pdf.addImage(imgData, "JPEG", 0, position, imgWidth, imgHeight);
      heightLeft -= pageHeight;

      while (heightLeft > 0) {
        position = heightLeft - imgHeight;
        pdf.addPage();
        pdf.addImage(imgData, "JPEG", 0, position, imgWidth, imgHeight);
        heightLeft -= pageHeight;
      }

      const periodoLabel = periodoPersonalizadoAtivo
        ? `${filtroDataInicio.split("-").reverse().join("-")}_a_${filtroDataFim.split("-").reverse().join("-")}`
        : `${filterMes}_${filterAno}`;
      const filename = `Dashboard_Mao_de_Obra_${periodoLabel}.pdf`;
      const blob: Blob = pdf.output("blob");

      await salvarOuCompartilharBlob(
        blob,
        filename,
        "Dashboard de Mão de Obra",
        `Dashboard de Mão de Obra — período ${periodoLabel}`,
        "download"
      );
    } catch (err) {
      console.error("Erro ao gerar PDF do dashboard:", err);
      alert("Erro ao gerar o PDF do dashboard.");
    } finally {
      setExportandoPdf(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Filtros */}
      <div className="bg-zinc-900 p-4 rounded-2xl border border-zinc-800 space-y-2.5">
        <div className="grid grid-cols-2 gap-2">
          {/* Ano primeiro; o mês lista os períodos do ano escolhido */}
          <select
            value={filterAno}
            onChange={e => setFilterAno(e.target.value)}
            disabled={periodoPersonalizadoAtivo}
            className={`${selectCls} disabled:opacity-40 disabled:cursor-not-allowed`}
          >
            {anoOptions.map(a => (
              <option key={a} value={a}>{a}</option>
            ))}
          </select>
          <select
            value={filterMes}
            onChange={e => setFilterMes(e.target.value)}
            disabled={periodoPersonalizadoAtivo}
            className={`${selectCls} disabled:opacity-40 disabled:cursor-not-allowed`}
          >
            {mesesDoAno(calendario, filterAno).map(n => MONTHS_PT[n - 1]).map(m => (
              <option key={m} value={m}>{m.charAt(0).toUpperCase() + m.slice(1)}</option>
            ))}
          </select>
        </div>
        <select value={filterColaborador} onChange={e => setFilterColaborador(e.target.value)} className={`${selectCls} w-full`}>
          <option value="">Todos os Colaboradores</option>
          {colaboradorOptions.map(c => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>

        <div className="flex items-center gap-1.5">
          <span className="text-[10px] font-bold text-zinc-500 uppercase shrink-0">Período</span>
          <input type="date" value={filtroDataInicio} onChange={e => setFiltroDataInicio(e.target.value)} className={`${selectCls} flex-1`} />
          <span className="text-[10px] text-zinc-500">até</span>
          <input type="date" value={filtroDataFim} onChange={e => setFiltroDataFim(e.target.value)} className={`${selectCls} flex-1`} />
          {periodoPersonalizadoAtivo && (
            <button
              type="button"
              onClick={() => { setFiltroDataInicio(""); setFiltroDataFim(""); }}
              title="Limpar período personalizado e voltar ao mês selecionado"
              className="shrink-0 px-2.5 rounded-xl border border-zinc-700 bg-zinc-800 text-[10px] font-bold text-zinc-400 active:text-red-400"
              style={{ minHeight: "var(--tap-min)" }}
            >
              ✕
            </button>
          )}
        </div>

        <p className="text-[10px] text-zinc-500 font-semibold">
          {periodoPersonalizadoAtivo ? "Período personalizado: " : "Período: "}
          {selectedPeriodo.data_inicio?.split("-").reverse().join("/")} — {selectedPeriodo.data_fim?.split("-").reverse().join("/")}
        </p>

        <button
          type="button"
          onClick={handleExportarPdf}
          disabled={exportandoPdf}
          className="w-full flex items-center justify-center gap-2 rounded-xl bg-emerald-600 active:bg-emerald-700 text-white text-xs font-extrabold disabled:opacity-60"
          style={{ minHeight: "var(--tap-min)" }}
        >
          {exportandoPdf ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
          {exportandoPdf ? "Gerando PDF..." : "Baixar PDF do Dashboard"}
        </button>
      </div>

      {/* A partir daqui é o que entra na exportação em PDF (handleExportarPdf) — KPIs,
          todos os gráficos e as tabelas, exatamente como aparecem na tela e já filtrados.
          Fundo claro de propósito (bg-slate-50): é o que o html2canvas captura pro PDF. */}
      <div ref={reportRef} className="space-y-4 bg-slate-50 p-3 rounded-2xl">
      {/* KPI Cards */}
      <div className="grid grid-cols-2 gap-2">
        <StatTile icon={CheckCircle2} label="Jornadas Finalizadas" value={kpis.finalizadas} accent="zinc" />
        <StatTile icon={Clock} label="Horas Apontadas" value={`${kpis.horasTotais}h`} accent="zinc" />
        <StatTile icon={TrendingUp} label="Horas Produtivas" value={`${kpis.horasProdutivas}h`} accent="emerald" />
        <StatTile icon={AlertCircle} label="Horas Improdutivas" value={`${kpis.horasOciosas}h`} accent="amber" />
        <StatTile icon={Clock} label="Não Apontadas" value={`${kpis.horasNaoApontadas}h`} accent="zinc" />
        <StatTile icon={Percent} label="% Produtividade" value={`${kpis.produtividade}%`} accent="emerald" />
        <StatTile icon={Users} label="Colaboradores Ativos" value={kpis.colaboradoresAtivos} accent="amber" />
      </div>

      {/* Gráficos */}
      <div className="grid grid-cols-1 gap-4">
        <div className="p-4 bg-zinc-900 rounded-2xl border border-zinc-800 space-y-3">
          <h3 className="text-xs font-extrabold uppercase text-zinc-200 flex items-center gap-1.5">
            <Clock size={14} /> Horas por Dia (período selecionado)
          </h3>
          <div className="h-56 w-full">
            {dadosPorDia.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={dadosPorDia} barCategoryGap="35%">
                  <CartesianGrid strokeDasharray="3 3" opacity={0.2} />
                  <XAxis dataKey="data" stroke="#888888" fontSize={10} />
                  <YAxis stroke="#888888" fontSize={10} />
                  <Tooltip />
                  <Legend wrapperStyle={{ fontSize: 10 }} />
                  <Bar dataKey="produtivo" name="Produtivo" stackId="a" fill={PRODUTIVO_COLOR} radius={[0, 0, 0, 0]} maxBarSize={70}>
                    <LabelList dataKey="produtivo" position="inside" fill="#fff" fontSize={9} formatter={horasLabel} />
                  </Bar>
                  <Bar dataKey="ocioso" name="Improdutivo" stackId="a" fill={OCIOSO_COLOR} radius={[0, 0, 0, 0]} maxBarSize={70}>
                    <LabelList dataKey="ocioso" position="inside" fill="#fff" fontSize={9} formatter={horasLabel} />
                  </Bar>
                  <Bar dataKey="naoApontado" name="Não Apontado" stackId="a" fill={NAO_APONTADO_COLOR} radius={[4, 4, 0, 0]} maxBarSize={70}>
                    <LabelList dataKey="naoApontado" position="inside" fill="#fff" fontSize={9} formatter={horasLabel} />
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <p className="text-xs text-zinc-500 italic flex items-center justify-center h-full">Sem apontamentos no período.</p>
            )}
          </div>
        </div>

        <div className="p-4 bg-zinc-900 rounded-2xl border border-zinc-800 space-y-3">
          <h3 className="text-xs font-extrabold uppercase text-zinc-200 flex items-center gap-1.5">
            <TrendingUp size={14} /> Tendência Mensal
          </h3>
          <div className="h-56 w-full">
            {dadosPorMes.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={dadosPorMes}>
                  <CartesianGrid strokeDasharray="3 3" opacity={0.2} />
                  <XAxis dataKey="mes" stroke="#888888" fontSize={10} />
                  <YAxis stroke="#888888" fontSize={10} />
                  <Tooltip />
                  <Legend wrapperStyle={{ fontSize: 10 }} />
                  <Bar dataKey="produtivo" name="Produtivo" stackId="a" fill={PRODUTIVO_COLOR} radius={[0, 0, 0, 0]}>
                    <LabelList dataKey="produtivo" position="inside" fill="#fff" fontSize={9} formatter={horasLabel} />
                  </Bar>
                  <Bar dataKey="ocioso" name="Improdutivo" stackId="a" fill={OCIOSO_COLOR} radius={[0, 0, 0, 0]}>
                    <LabelList dataKey="ocioso" position="inside" fill="#fff" fontSize={9} formatter={horasLabel} />
                  </Bar>
                  <Bar dataKey="naoApontado" name="Não Apontado" stackId="a" fill={NAO_APONTADO_COLOR} radius={[4, 4, 0, 0]}>
                    <LabelList dataKey="naoApontado" position="inside" fill="#fff" fontSize={9} formatter={horasLabel} />
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <p className="text-xs text-zinc-500 italic flex items-center justify-center h-full">Sem dados suficientes.</p>
            )}
          </div>
        </div>

        <div className="p-4 bg-zinc-900 rounded-2xl border border-zinc-800 space-y-3">
          <h3 className="text-xs font-extrabold uppercase text-zinc-200 flex items-center gap-1.5">
            <BarChart2 size={14} /> Distribuição por Tipo de Atividade
          </h3>
          <div className="h-64 w-full">
            {dadosPorTipo.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={dadosPorTipo} margin={{ top: 20, bottom: 10 }}>
                  <CartesianGrid strokeDasharray="3 3" opacity={0.2} />
                  <XAxis dataKey="name" stroke="#888888" fontSize={10} interval={0} angle={-25} textAnchor="end" height={70} />
                  <YAxis stroke="#888888" fontSize={10} />
                  <Tooltip formatter={(value: any) => `${value}h (${((Number(value) / totalHorasPorTipo) * 100).toFixed(0)}%)`} />
                  <Bar dataKey="value" name="Horas" radius={[4, 4, 0, 0]}>
                    <LabelList dataKey="value" position="top" fontSize={10} formatter={horasLabel} />
                    {dadosPorTipo.map((entry, index) => (
                      <Cell key={`cell-${index}`} fill={PIE_COLORS[index % PIE_COLORS.length]} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <p className="text-xs text-zinc-500 italic flex items-center justify-center h-full">Sem apontamentos no período.</p>
            )}
          </div>
        </div>

        {/* Produtivo x Improdutivo x Não Apontado (proporção geral) */}
        <div className="p-4 bg-zinc-900 rounded-2xl border border-zinc-800 space-y-3">
          <h3 className="text-xs font-extrabold uppercase text-zinc-200 flex items-center gap-1.5">
            <BarChart2 size={14} /> Produtivo x Improdutivo x Não Apontado
          </h3>
          <div className="h-56 w-full">
            {(kpis.horasTotais > 0 || kpis.horasNaoApontadas > 0) ? (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={dadosProdutivoImprodutivo}
                    cx="50%"
                    cy="50%"
                    innerRadius={50}
                    outerRadius={80}
                    dataKey="value"
                    label={({ name, value, percent }) => `${name}: ${value}h (${(percent * 100).toFixed(0)}%)`}
                  >
                    <Cell fill={PRODUTIVO_COLOR} />
                    <Cell fill={OCIOSO_COLOR} />
                    <Cell fill={NAO_APONTADO_COLOR} />
                  </Pie>
                  <Tooltip />
                  <Legend wrapperStyle={{ fontSize: 10 }} />
                </PieChart>
              </ResponsiveContainer>
            ) : (
              <p className="text-xs text-zinc-500 italic flex items-center justify-center h-full">Sem apontamentos no período.</p>
            )}
          </div>
        </div>

        {/* Distribuição por Tipo de Manutenção */}
        <div className="p-4 bg-zinc-900 rounded-2xl border border-zinc-800 space-y-3">
          <h3 className="text-xs font-extrabold uppercase text-zinc-200 flex items-center gap-1.5">
            <BarChart2 size={14} /> Por Tipo de Manutenção
          </h3>
          <div className="h-56 w-full">
            {dadosPorTipoManutencao.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={dadosPorTipoManutencao} layout="vertical" margin={{ left: 24 }}>
                  <CartesianGrid strokeDasharray="3 3" opacity={0.2} horizontal={false} />
                  <XAxis type="number" stroke="#888888" fontSize={10} />
                  <YAxis type="category" dataKey="name" stroke="#888888" fontSize={9} width={140} />
                  <Tooltip />
                  <Bar dataKey="value" name="Horas" fill={PRODUTIVO_COLOR} radius={[0, 4, 4, 0]} barSize={16}>
                    <LabelList dataKey="value" position="right" fontSize={10} formatter={horasLabel} />
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <p className="text-xs text-zinc-500 italic flex items-center justify-center h-full">Nenhuma atividade com tipo de manutenção informado.</p>
            )}
          </div>
        </div>

        {/* Horas por Colaborador (Produtivo x Improdutivo x Não Apontado) */}
        <div className="p-4 bg-zinc-900 rounded-2xl border border-zinc-800 space-y-3">
          <h3 className="text-xs font-extrabold uppercase text-zinc-200 flex items-center gap-1.5">
            <Users size={14} /> Horas por Colaborador
          </h3>
          <div className="h-64 w-full">
            {dadosPorColaborador.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={dadosPorColaborador}>
                  <CartesianGrid strokeDasharray="3 3" opacity={0.2} />
                  <XAxis
                    dataKey="nome"
                    stroke="#888888"
                    fontSize={9}
                    interval={0}
                    angle={-25}
                    textAnchor="end"
                    height={55}
                    tickFormatter={(v: string) => v?.split(" ")[0] || v}
                  />
                  <YAxis stroke="#888888" fontSize={10} />
                  <Tooltip />
                  <Legend wrapperStyle={{ fontSize: 10, paddingTop: 8 }} />
                  <Bar dataKey="produtivo" name="Produtivo" stackId="a" fill={PRODUTIVO_COLOR} radius={[0, 0, 0, 0]}>
                    <LabelList dataKey="produtivo" position="inside" fill="#fff" fontSize={9} formatter={horasLabel} />
                  </Bar>
                  <Bar dataKey="ocioso" name="Improdutivo" stackId="a" fill={OCIOSO_COLOR} radius={[0, 0, 0, 0]}>
                    <LabelList dataKey="ocioso" position="inside" fill="#fff" fontSize={9} formatter={horasLabel} />
                  </Bar>
                  <Bar dataKey="naoApontado" name="Não Apontado" stackId="a" fill={NAO_APONTADO_COLOR} radius={[4, 4, 0, 0]}>
                    <LabelList dataKey="naoApontado" position="inside" fill="#fff" fontSize={9} formatter={horasLabel} />
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <p className="text-xs text-zinc-500 italic flex items-center justify-center h-full">Sem apontamentos no período.</p>
            )}
          </div>
        </div>

        {/* Ranking por Colaborador */}
        <div className="p-4 bg-zinc-900 rounded-2xl border border-zinc-800 space-y-3">
          <h3 className="text-xs font-extrabold uppercase text-zinc-200 flex items-center gap-1.5">
            <Users size={14} /> Ranking por Colaborador
          </h3>
          {ranking.length > 0 ? (
            <div data-pdf-expand="true" className="overflow-x-auto max-h-64 overflow-y-auto">
              <table className="w-full text-left text-[11px]">
                <thead className="bg-zinc-800 text-zinc-400 font-extrabold uppercase sticky top-0">
                  <tr>
                    <th className="p-2">Colaborador</th>
                    <th className="p-2 text-right">Produtivo</th>
                    <th className="p-2 text-right">Improdutivo</th>
                    <th className="p-2 text-right">Não Apontado</th>
                    <th className="p-2 text-right">Total Apontado</th>
                    <th className="p-2 text-right">%</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-800 text-zinc-200">
                  {ranking.map(r => (
                    <tr key={r.nome}>
                      <td className="p-2 font-bold">{r.nome}</td>
                      <td className="p-2 text-right font-semibold text-indigo-400">{r.produtivo}h</td>
                      <td className="p-2 text-right font-semibold text-orange-400">{r.ocioso}h</td>
                      <td className="p-2 text-right font-semibold text-zinc-400">{r.naoApontado}h</td>
                      <td className="p-2 text-right font-black">{r.total}h</td>
                      <td className="p-2 text-right font-bold text-emerald-400">{r.pct}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-xs text-zinc-500 italic">Sem apontamentos no período.</p>
          )}
        </div>
      </div>

      {/* Sem apontamento — horas da jornada sem nenhuma atividade lançada (falta de
          lançamento), por jornada finalizada, com as lacunas e a justificativa do mecânico.
          Em cartões (não tabela) pra caber na largura do celular. */}
      <div className="bg-zinc-900 rounded-2xl border border-zinc-800">
        <div className="p-4 border-b border-zinc-800 space-y-0.5">
          <h3 className="text-xs font-extrabold uppercase text-zinc-200 flex items-center gap-1.5">
            <AlertCircle size={14} /> Sem Apontamento (falta de lançamento)
          </h3>
          <p className="text-[10px] text-zinc-500 font-semibold">Considera só jornadas finalizadas</p>
        </div>
        <div className="p-4 space-y-3">
          <div className="grid grid-cols-2 gap-2">
            <StatTile icon={Clock} label="Horas Sem Apontamento" value={`${semApontamento.horas}h`} accent={semApontamento.horas > 0 ? "red" : "zinc"} />
            <StatTile icon={Percent} label="% da Jornada" value={`${semApontamento.pct}%`} accent={semApontamento.pct > 0 ? "red" : "zinc"} />
            <StatTile icon={AlertCircle} label="Jornadas com Lacuna" value={`${semApontamento.jornadasComLacuna} de ${semApontamento.totalFinalizadas}`} accent="amber" />
            <StatTile icon={CheckCircle2} label="Justificadas" value={`${semApontamento.justificadas} de ${semApontamento.jornadasComLacuna}`} accent="emerald" />
          </div>
          {semApontamento.linhas.length > 0 ? (
            <div data-pdf-expand="true" className="space-y-2 max-h-96 overflow-y-auto">
              {semApontamento.linhas.map(l => (
                <div key={l.id} className="p-3 rounded-xl bg-zinc-800/60 border border-zinc-800 text-[11px] text-zinc-300 space-y-1">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-bold text-zinc-100 truncate">{l.colaborador}</p>
                      <p className="text-zinc-500">{l.data ? l.data.split("-").reverse().join("/") : "-"} · Jornada {l.jornada}</p>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="font-black text-red-400 text-sm">{minutosParaHoras(Math.round(l.sem * 60))}h</p>
                      <p className="text-[10px] text-zinc-500">apontado {minutosParaHoras(Math.round(l.apontado * 60))}h</p>
                    </div>
                  </div>
                  {l.lacunas && <p className="text-zinc-400">Lacunas: {l.lacunas}</p>}
                  <p className="text-zinc-400">
                    Justificativa: {l.justificativa ? l.justificativa : <span className="italic text-red-400">sem justificativa</span>}
                  </p>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-zinc-500 italic">Nenhuma jornada finalizada com horas sem apontamento no período.</p>
          )}
        </div>
      </div>

      {/* Atividades e Observações — detalhamento apontamento-por-apontamento. Use o
          colaborador no filtro do topo + o "Dia" abaixo pra ver so um colaborador num dia. */}
      <div className="bg-zinc-900 rounded-2xl border border-zinc-800">
        <div className="p-4 border-b border-zinc-800 flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-xs font-extrabold uppercase text-zinc-200 flex items-center gap-1.5">
            <ClipboardList size={14} /> Atividades e Observações
          </h3>
          <div className="flex items-center gap-1.5">
            <span className="text-[10px] font-bold text-zinc-500 uppercase">Dia</span>
            <input
              type="date"
              value={filterDia}
              onChange={e => setFilterDia(e.target.value)}
              className={selectCls}
            />
            {filterDia && (
              <button
                type="button"
                onClick={() => setFilterDia("")}
                title="Limpar filtro de dia"
                className="px-2.5 rounded-xl border border-zinc-700 bg-zinc-800 text-[10px] font-bold text-zinc-400 active:text-red-400"
                style={{ minHeight: "var(--tap-min)" }}
              >
                ✕
              </button>
            )}
          </div>
        </div>

        {fichaUnicaSelecionada && (
          <div className="mx-4 mt-4 p-3 rounded-xl bg-indigo-950/30 border border-indigo-900/40 text-xs text-zinc-300">
            <p>
              <span className="font-black text-zinc-100">{fichaUnicaSelecionada.mecanico_nome}</span>
              {" · "}{fichaUnicaSelecionada.data_jornada?.split("-").reverse().join("/")}
              {" · "}Jornada {fichaUnicaSelecionada.hora_inicio_jornada || "-"} às {fichaUnicaSelecionada.hora_fim_jornada || "-"}
              {" · "}<span className="font-bold">{fichaUnicaSelecionada.status}</span>
            </p>
            {fichaUnicaSelecionada.observacoes && (
              <p className="mt-1 italic text-zinc-400">"{fichaUnicaSelecionada.observacoes}"</p>
            )}
          </div>
        )}

        <div className="p-4">
          {apontamentosDetalhados.length > 0 ? (
            <div data-pdf-expand="true" className="overflow-x-auto max-h-96 overflow-y-auto">
              <table className="w-full text-left text-[11px]">
                <thead className="bg-zinc-800 text-zinc-400 font-extrabold uppercase sticky top-0">
                  <tr>
                    <th className="p-2">Data</th>
                    <th className="p-2">Colaborador</th>
                    <th className="p-2">Horário</th>
                    <th className="p-2">Tipo de Atividade</th>
                    <th className="p-2 text-right">Tempo</th>
                    <th className="p-2">Observação</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-800 text-zinc-200">
                  {apontamentosDetalhados.map(a => (
                    <tr key={a.id}>
                      <td className="p-2 font-semibold whitespace-nowrap">{a.data ? a.data.split("-").reverse().join("/") : "-"}</td>
                      <td className="p-2 font-bold whitespace-nowrap">{a.colaborador}</td>
                      <td className="p-2 whitespace-nowrap">{a.hora_inicio} – {a.hora_fim}</td>
                      <td className="p-2">{a.tipo_atividade}{a.placa ? ` (${a.placa})` : ""}</td>
                      <td className="p-2 text-right font-semibold">{minutosParaHoras(a.minutos)}</td>
                      <td className="p-2 text-zinc-400 max-w-xs">{a.descricao || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-xs text-zinc-500 italic">Nenhum apontamento encontrado para os filtros selecionados.</p>
          )}
        </div>
      </div>
      </div>
    </div>
  );
}
