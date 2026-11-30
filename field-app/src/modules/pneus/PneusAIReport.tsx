'use client';

import React, { useMemo, useState } from 'react';
import {
  BrainCircuit,
  TrendingDown,
  AlertOctagon,
  CheckCircle2,
  FileText,
  Zap,
  ArrowRight,
  Target,
  BarChart3,
  Waves,
  Share2,
  X
} from 'lucide-react';
import { baixarOuCompartilharPdf } from '@/lib/pdf-share';
import { calcCondicaoPneu } from '@/src/models/pneus';
import { BottomSheet } from '../../ui/primitives/BottomSheet';

interface Inspecao {
  id: string;
  equipamento_id: string;
  data_inspecao: string;
  km_atual: number | null;
  de: number | null; dd: number | null; tei: number | null; tee: number | null; tdi: number | null; tde: number | null;
  tei1: number | null; tee1: number | null; tdi1: number | null; tde1: number | null; estepe: number | null;
  condicao: string;
  equipamentos?: { placa: string };
}

interface PneusAIReportProps {
  inspecoes: Inspecao[];
  onClose: () => void;
}

export default function PneusAIReport({ inspecoes, onClose }: PneusAIReportProps) {
  const analysis = useMemo(() => {
    if (!inspecoes.length) return null;

    const latestByEq = Object.values(inspecoes.reduce((acc, current) => {
      if (!acc[current.equipamento_id] || current.data_inspecao > acc[current.equipamento_id].data_inspecao) {
        acc[current.equipamento_id] = current;
      }
      return acc;
    }, {} as Record<string, Inspecao>));

    const totalVehicles = latestByEq.length;
    const criticalVehicles = latestByEq.filter(i => calcCondicaoPneu(i) === 'CRITICO');
    const warningVehicles = latestByEq.filter(i => calcCondicaoPneu(i) === 'RECAPAGEM');
    const goodVehicles = latestByEq.filter(i => calcCondicaoPneu(i) === 'BOM');

    // Média de sulco geral
    const posicoes = ['de','dd','tei','tee','tdi','tde','tei1','tee1','tdi1','tde1','estepe'];
    let sum = 0;
    let count = 0;
    latestByEq.forEach(i => {
      posicoes.forEach(p => {
        const val = (i as any)[p];
        if (val != null) { sum += val; count++; }
      });
    });
    const avgSulco = count > 0 ? (sum / count).toFixed(1) : "0";

    return {
      totalVehicles,
      criticalCount: criticalVehicles.length,
      warningCount: warningVehicles.length,
      goodCount: goodVehicles.length,
      avgSulco,
      criticalList: criticalVehicles.map(v => v.equipamentos?.placa).filter(Boolean),
    };
  }, [inspecoes]);

  const [gerandoPdf, setGerandoPdf] = useState<"download" | "share" | null>(null);

  const downloadReportPDF = async (modo: "download" | "share" = "download") => {
    const element = document.getElementById("ai-report-content");
    if (!element) return;

    setGerandoPdf(modo);
    try {
      await baixarOuCompartilharPdf(
        element,
        "Relatorio_Inteligencia_Pneus.pdf",
        "Relatório de Inteligência de Pneus",
        `Relatório de Inteligência de Pneus — ${analysis?.totalVehicles ?? 0} veículos analisados`,
        modo,
        { margin: [10, 10, 10, 10], image: { type: 'jpeg', quality: 0.98 }, html2canvas: { scale: 2, useCORS: true, logging: false }, jsPDF: { unit: 'mm', format: 'a4', orientation: 'landscape' } }
      );
    } finally {
      setGerandoPdf(null);
    }
  };

  if (!analysis) return null;

  return (
    <BottomSheet open onClose={onClose} title="Relatório de Inteligência" fullHeight>
        {/* Corpo do Relatório */}
        <div id="ai-report-content" className="space-y-6">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-amber-500 rounded-xl">
              <Zap size={20} className="text-white" />
            </div>
            <p className="text-zinc-400 text-xs font-bold tracking-wide">Análise avançada da frota baseada em {inspecoes.length} registros</p>
          </div>

          {/* Dashboard Rápido */}
          <div className="grid grid-cols-2 gap-3">
            <div className="p-4 bg-zinc-900 rounded-2xl border border-zinc-800 space-y-1">
              <span className="text-[9px] font-black uppercase text-zinc-500 tracking-widest">Frota Analisada</span>
              <div className="text-2xl font-black text-zinc-100">{analysis.totalVehicles} <span className="text-xs text-zinc-500">unids</span></div>
            </div>
            <div className={`p-4 rounded-2xl border space-y-1 ${analysis.criticalCount > 0 ? 'bg-red-950/20 border-red-900/50' : 'bg-zinc-900 border-zinc-800'}`}>
              <span className="text-[9px] font-black uppercase text-zinc-500 tracking-widest">Críticos/Troca</span>
              <div className={`text-2xl font-black ${analysis.criticalCount > 0 ? 'text-red-400' : 'text-zinc-400'}`}>{analysis.criticalCount}</div>
            </div>
            <div className="p-4 bg-zinc-900 rounded-2xl border border-zinc-800 space-y-1">
              <span className="text-[9px] font-black uppercase text-zinc-500 tracking-widest">Média Sulco</span>
              <div className="text-2xl font-black text-amber-500">{analysis.avgSulco} <span className="text-xs font-medium text-zinc-500">mm</span></div>
            </div>
            <div className="p-4 bg-zinc-900 rounded-2xl border border-zinc-800 space-y-1">
              <span className="text-[9px] font-black uppercase text-zinc-500 tracking-widest">Saúde Frota</span>
              <div className="text-2xl font-black text-emerald-500">{Math.round((analysis.goodCount / analysis.totalVehicles) * 100)}%</div>
            </div>
          </div>

          {/* Seção Estratégica */}
          <div className="space-y-6">

            {/* Insights IA */}
            <div className="space-y-4">
              <div className="flex items-center gap-3">
                <BarChart3 className="text-blue-500" size={18} />
                <h3 className="text-sm font-black uppercase tracking-tight text-zinc-100">Insights Estratégicos</h3>
              </div>

              <div className="space-y-4">
                {analysis.criticalCount > 0 && (
                  <InsightCard 
                    icon={<AlertOctagon size={20} className="text-red-500" />}
                    title="Ação Imediata Necessária"
                    desc={`Identificamos ${analysis.criticalCount} veículos com sulco de até 4.0mm. Estes pneus representam risco de segurança e multa.`}
                    color="red"
                  />
                )}
                <InsightCard 
                  icon={<TrendingDown size={20} className="text-orange-500" />}
                  title="Otimização de Vida Útil"
                  desc="Recomendamos rodízio preventivo para veículos com desgaste irregular (diferença > 2.0mm entre eixos)."
                  color="orange"
                />
                <InsightCard 
                  icon={<Target size={20} className="text-blue-500" />}
                  title="Foco Operacional"
                  desc="Aumentar a frequência de inspeção bi-semanal para placas com sulco entre 5mm-6mm (recapagem) para prever compras."
                  color="blue"
                />
              </div>
            </div>

            {/* Recomendações Técnicas */}
            <div className="bg-zinc-900 p-8 rounded-[2rem] border border-zinc-800 shadow-xl space-y-6">
              <h3 className="text-lg font-black uppercase text-zinc-50 flex items-center gap-3">
                <Waves className="text-orange-500" size={20} />
                Próximos Passos
              </h3>
              
              <div className="space-y-5">
                <StepItem 
                  num="01" 
                  title="Agendar Manutenção" 
                  text={analysis.criticalList.length > 0 ? `Substituir pneus das placas: ${analysis.criticalList.join(', ')}.` : "Nenhuma substituição emergencial pendente." }
                />
                <StepItem 
                  num="02" 
                  title="Revisão de Calibragem" 
                  text="Implementar checklist de pressão diária para reduzir desgaste lateral observado nos dados." 
                />
                <StepItem 
                  num="03" 
                  title="Treinamento de Equipe" 
                  text="Reforçar técnica de medição com paquímetro eletrônico para registros mais precisos." 
                />
              </div>

              <div className="pt-4 space-y-3" data-html2canvas-ignore="true">
                 <button onClick={() => downloadReportPDF("download")} disabled={!!gerandoPdf} className="w-full py-4 bg-orange-600 hover:bg-orange-700 text-white rounded-2xl font-black text-sm uppercase tracking-widest shadow-lg shadow-orange-900/40 transition-all flex items-center justify-center gap-3 group disabled:opacity-60">
                   {gerandoPdf === "download" ? "Gerando..." : "Baixar Relatório Executivo (PDF)"}
                   <ArrowRight size={18} className="group-hover:translate-x-1 transition-transform" />
                 </button>
                 <button onClick={() => downloadReportPDF("share")} disabled={!!gerandoPdf} className="w-full py-4 bg-emerald-600 hover:bg-emerald-700 text-white rounded-2xl font-black text-sm uppercase tracking-widest shadow-lg shadow-emerald-900/40 transition-all flex items-center justify-center gap-3 group disabled:opacity-60">
                   <Share2 size={18} />
                   {gerandoPdf === "share" ? "Gerando..." : "Compartilhar PDF"}
                 </button>
              </div>
            </div>

          </div>
        </div>

        <p className="text-center text-[9px] font-black uppercase text-zinc-600 tracking-[0.3em] pt-2 pb-1">Gerado por EUNAMAN IA Engine • © 2026</p>
    </BottomSheet>
  );
}

function InsightCard({ icon, title, desc, color }: { icon: React.ReactNode, title: string, desc: string, color: string }) {
  const colorMap: any = {
    red: "bg-red-950/20 text-red-400 border-red-900/50",
    orange: "bg-amber-950/20 text-amber-400 border-amber-900/50",
    blue: "bg-blue-950/20 text-blue-400 border-blue-900/50",
  };
  return (
    <div className={`p-5 rounded-2xl border flex gap-4 ${colorMap[color]}`}>
      <div className="shrink-0 pt-1">{icon}</div>
      <div className="space-y-1">
        <h4 className="font-black text-sm uppercase tracking-tight">{title}</h4>
        <p className="text-xs opacity-80 leading-relaxed font-medium">{desc}</p>
      </div>
    </div>
  );
}

function StepItem({ num, title, text }: { num: string, title: string, text: string }) {
  return (
    <div className="flex gap-4">
      <div className="text-xl font-black text-orange-500/50 leading-none">{num}</div>
      <div className="space-y-1">
        <h5 className="text-zinc-50 text-sm font-black uppercase tracking-tight">{title}</h5>
        <p className="text-zinc-400 text-[11px] font-medium leading-relaxed">{text}</p>
      </div>
    </div>
  );
}

