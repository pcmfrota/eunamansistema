"use client";

import React from "react";
import { X, Calendar, Gauge, AlertTriangle, CheckCircle, Clock, FileDown, Share2 } from "lucide-react";
import { gerarFichaPneusPDF } from "./pdfBoletim";
import { condicaoPorSulco, normalizarCondicaoPneu, sulcoTailwind, calcCondicaoPneu, CONDICAO_LABEL } from "@/src/models/pneus";
import { BottomSheet } from "../../ui/primitives/BottomSheet";

type Inspecao = {
  id: string;
  equipamento_id: string;
  data_inspecao: string;
  created_at?: string | null;
  km_atual: number | null;
  de: number | null; dd: number | null;
  tei: number | null; tee: number | null; tdi: number | null; tde: number | null;
  tei1: number | null; tee1: number | null; tdi1: number | null; tde1: number | null;
  estepe: number | null;
  // Sulco 1 (lado direito) e Sulco 3 (lado esquerdo) de cada posição — usados na ficha em PDF.
  de_s1?: number | null; de_s3?: number | null;
  dd_s1?: number | null; dd_s3?: number | null;
  tei_s1?: number | null; tei_s3?: number | null;
  tee_s1?: number | null; tee_s3?: number | null;
  tdi_s1?: number | null; tdi_s3?: number | null;
  tde_s1?: number | null; tde_s3?: number | null;
  tei1_s1?: number | null; tei1_s3?: number | null;
  tee1_s1?: number | null; tee1_s3?: number | null;
  tdi1_s1?: number | null; tdi1_s3?: number | null;
  tde1_s1?: number | null; tde1_s3?: number | null;
  estepe_s1?: number | null; estepe_s3?: number | null;
  condicao: string;
  registrado_por_nome?: string | null;
  equipamentos?: { placa: string; tipo?: string | null; modulo?: string | null; categoria?: string | null };
};

// ── Color helpers ────────────────────────────────────────────────────────────
// Faixa de sulco (mm) em 3 níveis (fonte única em src/models/pneus.ts): até 4mm crítico,
// 5-6mm recapagem, acima de 6mm bom.
function sulcoBg(v: number | null): string {
  return sulcoTailwind(v);
}

function sulcoGlow(v: number | null): string {
  if (v == null) return "";
  const c = condicaoPorSulco(v);
  if (c === "CRITICO") return "shadow-lg shadow-red-500/40";
  if (c === "RECAPAGEM") return "shadow-lg shadow-yellow-400/40";
  return "shadow-lg shadow-emerald-500/40";
}

function condColor(c: string) {
  const cond = normalizarCondicaoPneu(c, "BOM");
  return cond === "BOM" ? " bg-emerald-500/10 text-emerald-400 border-emerald-900/30"
       : cond === "RECAPAGEM" ? " border-yellow-200 bg-yellow-500/10 text-yellow-400"
       : " border-red-200 bg-red-500/10 text-red-400";
}

function fmtDate(s: string | null) {
  if (!s) return "—";
  const [y, m, d] = s.split("T")[0].split("-");
  return `${d}/${m}/${y}`;
}

// ── Tire Cell ─────────────────────────────────────────────────────────────────
// Mostra as 3 medições do pneu na ordem do lançamento: D = Dir. (Sulco 1), M = Meio
// (Sulco 2) e E = Esq. (Sulco 3). Cada faixa tem a cor do próprio valor; o brilho segue
// o Meio, que é o valor que define a condição. Células estreitas pra caber no celular.
function Tire({ label, s1, value, s3 }: { label: string; s1?: number | null; value: number | null; s3?: number | null }) {
  const cells: [string, number | null | undefined][] = [["D", s1], ["M", value], ["E", s3]];
  const algum = cells.some(([, v]) => v != null);
  return (
    <div className="flex flex-col items-center gap-0.5">
      <div
        className={`flex rounded-lg overflow-hidden border-2 gap-px ${algum
          ? `border-transparent bg-zinc-950 ${sulcoGlow(value)}`
          : "border-dashed border-zinc-700 bg-zinc-900"}`}
      >
        {cells.map(([tag, v]) => (
          <div
            key={tag}
            className={`${tag === "M" ? "w-[22px]" : "w-[18px]"} h-12 flex flex-col items-center justify-center ${v != null ? sulcoBg(v) : (algum ? "bg-zinc-800 text-zinc-500" : "text-zinc-500")}`}
          >
            <span className="text-[7px] font-bold opacity-70 leading-none">{tag}</span>
            <span className={`font-black leading-tight ${tag === "M" ? "text-xs" : "text-[11px]"}`}>{v ?? "—"}</span>
          </div>
        ))}
      </div>
      <span className="text-[8px] font-black uppercase tracking-widest text-zinc-400">{label}</span>
    </div>
  );
}

// ── Axle pair (outer | inner) ─────────────────────────────────────────────────
function AxleSide({ outer, outerLabel, inner, innerLabel, reverse }: {
  outer: number | null; outerLabel: string;
  inner: number | null; innerLabel: string;
  reverse?: boolean;
}) {
  const items = [
    <Tire key="i" label={innerLabel} value={inner} />,
    <Tire key="o" label={outerLabel} value={outer} />,
  ];
  return (
    <div className={`flex items-center gap-1 ${reverse ? "flex-row-reverse" : "flex-row"}`}>
      {reverse ? items : items.reverse()}
    </div>
  );
}

// ── Truck body SVG element ────────────────────────────────────────────────────
function TruckBody({ hasEixo2, isLeve }: { hasEixo2: boolean; isLeve?: boolean }) {
  return (
    <div className="flex flex-col items-center justify-between w-24 mx-3 select-none">
      {/* Cab */}
      <div className="w-16 h-8 bg-gradient-to-b from-zinc-600 to-zinc-700 rounded-t-2xl rounded-b-sm shadow-inner flex items-center justify-center">
        <div className="w-10 h-4 bg-zinc-500 rounded-sm opacity-60" />
      </div>
      {/* Engine block */}
      <div className="w-20 h-3 bg-zinc-700 rounded-sm" />
      {/* Chassis */}
      <div className={`w-6 ${hasEixo2 ? "h-28" : "h-16"} bg-zinc-600 rounded-sm flex flex-col items-center justify-center gap-2`}>
        <div className="w-full h-1 bg-zinc-500 rounded" />
        {hasEixo2 && <div className="w-full h-1 bg-zinc-500 rounded" />}
      </div>
      {/* Rear bumper */}
      <div className="w-20 h-3 bg-zinc-700 rounded-sm" />
      {/* Spare label */}
      <div className="text-[8px] font-black text-zinc-400 uppercase tracking-widest mt-1">EST</div>
    </div>
  );
}

// ── Main Modal ───────────────────────────────────────────────────────────────
interface Props {
  inspecao: Inspecao | null;
  onClose: () => void;
}

export default function PneuEsquemaModal({ inspecao, onClose }: Props) {
  if (!inspecao) return null;

  const ins = inspecao;
  const placa = ins.equipamentos?.placa ?? "—";
  const modulo = ins.equipamentos?.modulo ?? "";
  const categoria = ins.equipamentos?.categoria ?? "PESADA";
  const isLeve = categoria.toUpperCase() === "LEVE";

  // Calcula a condição ao vivo a partir do Sulco 2 (meio) de cada posição, em vez de
  // confiar no campo salvo — assim bate com as cores das caixinhas do esquema mesmo em
  // boletins lançados antes de alguma mudança de regra. "PENDENTE" é um marcador sintético
  // (veículo nunca inspecionado, ver PneusClient), não uma condição de sulco de verdade.
  const isPendente = ins.condicao === "PENDENTE";
  const condicaoAtual = isPendente ? null : calcCondicaoPneu(ins);

  const hasEixo2 = !isLeve && (
    ins.tei1 != null || ins.tee1 != null || ins.tdi1 != null || ins.tde1 != null
  );

  const allValues = [ins.de, ins.dd, ins.tei, ins.tee, ins.tdi, ins.tde,
    ins.tei1, ins.tee1, ins.tdi1, ins.tde1, ins.estepe].filter(v => v != null) as number[];
  const avgSulco = allValues.length
    ? Math.round((allValues.reduce((a,b) => a+b, 0) / allValues.length) * 10) / 10
    : null;

  return (
    <BottomSheet open onClose={onClose} title={placa} fullHeight>
        {/* Header */}
        <div className="flex items-start justify-between pb-3">
          <div className="flex items-center gap-3">
            <div className="p-3 bg-amber-500/10 rounded-2xl">
              <span className="text-2xl">🚛</span>
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <span className={`px-2.5 py-1 rounded-full text-[10px] font-black tracking-widest border ${
                  isPendente
                    ? "text-zinc-400 bg-zinc-900 border-zinc-700"
                    : condColor(condicaoAtual!)
                }`}>
                  {isPendente ? "PENDENTE" : CONDICAO_LABEL[condicaoAtual!]}
                </span>
              </div>
              <div className="flex items-center gap-3 mt-1 text-[10px] font-bold text-zinc-500 uppercase tracking-wide flex-wrap">
                {modulo && <span>📍 {modulo}</span>}
                <span className="flex items-center gap-1"><Calendar size={11} /> {fmtDate(ins.data_inspecao)}</span>
                {ins.km_atual && <span className="flex items-center gap-1"><Gauge size={11} /> {ins.km_atual.toLocaleString()} km</span>}
              </div>
            </div>
          </div>
        </div>

        {/* Stats bar */}
        <div className="px-6 py-3 bg-zinc-900/60 border-b border-zinc-800 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs font-bold shrink-0">
          {avgSulco != null && (
            <div className="flex items-center gap-2">
              <div className={`w-2 h-2 rounded-full ${avgSulco >= 10 ? "bg-emerald-500" : avgSulco >= 6 ? "bg-yellow-400" : avgSulco >= 3 ? "bg-orange-400" : "bg-red-500"}`} />
              <span className="text-zinc-500">Média Sulco:</span>
              <span className=" text-zinc-50">{avgSulco} mm</span>
            </div>
          )}
          <div className="flex items-center gap-2">
            <span className="text-zinc-500">Posições:</span>
            <span className=" text-zinc-50">{allValues.length} preenchidas</span>
          </div>
          <div className="flex flex-wrap gap-3 text-[9px] font-black text-zinc-400">
            <span>D Dir. · M Meio · E Esq.</span>
            <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded bg-emerald-500 inline-block" /> &gt;6mm Bom</span>
            <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded bg-yellow-400 inline-block" /> 5-6mm Recap.</span>
            <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded bg-red-500 inline-block" /> ≤4mm Crít.</span>
          </div>
        </div>

        {/* Schematic */}
        <div className="px-1 py-6 flex-1 overflow-y-auto custom-scrollbar">
          <div className="flex flex-col items-center gap-6">

            {/* ── FRENTE label */}
            <div className="flex items-center gap-3 w-full justify-center">
              <div className="flex-1 h-px bg-zinc-800" />
              <span className="text-[9px] font-black text-zinc-400 uppercase tracking-widest px-3">▲ FRENTE</span>
              <div className="flex-1 h-px bg-zinc-800" />
            </div>

            {/* ── Eixo Frontal */}
            <div className="flex flex-col items-center gap-1 w-full">
              <span className="text-[9px] font-black text-zinc-400 uppercase tracking-widest mb-2">Eixo Frontal</span>
              <div className="flex items-end justify-center gap-0">
                {/* Left side */}
                <div className="flex items-center">
                  <Tire label="DE" s1={ins.de_s1} value={ins.de} s3={ins.de_s3} />
                  <div className="w-2 h-1 bg-zinc-700 rounded mx-0.5" />
                </div>
                {/* Truck front */}
                <div className="flex flex-col items-center w-16 relative">
                  <div className="w-full h-8 bg-gradient-to-b from-zinc-700 to-zinc-600 rounded-t-3xl rounded-b-sm flex items-center justify-center shadow-inner">
                    <div className="w-10 h-4 bg-zinc-500 rounded-sm opacity-70" />
                  </div>
                  <div className="w-6 h-16 bg-zinc-700 rounded-sm mt-0" />
                </div>
                {/* Right side */}
                <div className="flex items-center">
                  <div className="w-2 h-1 bg-zinc-700 rounded mx-0.5" />
                  <Tire label="DD" s1={ins.dd_s1} value={ins.dd} s3={ins.dd_s3} />
                </div>
              </div>
            </div>

            {/* ── Eixo 1 */}
            <div className="flex flex-col items-center gap-1 w-full">
              <span className="text-[9px] font-black text-zinc-400 uppercase tracking-widest mb-2">Eixo 1</span>
              <div className="flex items-center justify-center">
                {/* Left dual tires */}
                <div className="flex items-center gap-0.5">
                  <Tire label="TEE" s1={ins.tee_s1} value={ins.tee} s3={ins.tee_s3} />
                  <Tire label="TEI" s1={ins.tei_s1} value={ins.tei} s3={ins.tei_s3} />
                  <div className="w-2 h-1 bg-zinc-700 rounded mx-0.5" />
                </div>
                {/* Chassis bar */}
                <div className="w-4 h-3 bg-zinc-600 rounded-sm flex items-center justify-center">
                  <div className="w-4 h-4 rounded-full bg-zinc-500 border-2 border-zinc-700 shadow" />
                </div>
                {/* Right dual tires */}
                <div className="flex items-center gap-0.5">
                  <div className="w-2 h-1 bg-zinc-700 rounded mx-0.5" />
                  <Tire label="TDI" s1={ins.tdi_s1} value={ins.tdi} s3={ins.tdi_s3} />
                  <Tire label="TDE" s1={ins.tde_s1} value={ins.tde} s3={ins.tde_s3} />
                </div>
              </div>
            </div>

            {/* ── Eixo 2 (only for heavy trucks with data) */}
            {!isLeve && (
              <div className="flex flex-col items-center gap-1 w-full">
                <span className="text-[9px] font-black text-zinc-400 uppercase tracking-widest mb-2">Eixo 2</span>
                <div className="flex items-center justify-center">
                  {/* Left dual tires */}
                  <div className="flex items-center gap-0.5">
                    <Tire label="TEE1" s1={ins.tee1_s1} value={ins.tee1} s3={ins.tee1_s3} />
                    <Tire label="TEI1" s1={ins.tei1_s1} value={ins.tei1} s3={ins.tei1_s3} />
                    <div className="w-2 h-1 bg-zinc-700 rounded mx-0.5" />
                  </div>
                  {/* Chassis bar */}
                  <div className="w-4 h-3 bg-zinc-600 rounded-sm flex items-center justify-center">
                    <div className="w-4 h-4 rounded-full bg-zinc-500 border-2 border-zinc-700 shadow" />
                  </div>
                  {/* Right dual tires */}
                  <div className="flex items-center gap-0.5">
                    <div className="w-2 h-1 bg-zinc-700 rounded mx-0.5" />
                    <Tire label="TDI1" s1={ins.tdi1_s1} value={ins.tdi1} s3={ins.tdi1_s3} />
                    <Tire label="TDE1" s1={ins.tde1_s1} value={ins.tde1} s3={ins.tde1_s3} />
                  </div>
                </div>
              </div>
            )}

            {/* ── TRASEIRA label */}
            <div className="flex items-center gap-3 w-full justify-center">
              <div className="flex-1 h-px bg-zinc-800" />
              <span className="text-[9px] font-black text-zinc-400 uppercase tracking-widest px-3">▼ TRASEIRA</span>
              <div className="flex-1 h-px bg-zinc-800" />
            </div>

            {/* ── Estepe */}
            <div className="flex flex-col items-center gap-2">
              <span className="text-[9px] font-black text-zinc-400 uppercase tracking-widest">Estepe</span>
              <Tire label="EST" s1={ins.estepe_s1} value={ins.estepe} s3={ins.estepe_s3} />
            </div>

          </div>
        </div>

        {/* Footer */}
        <div className="flex flex-col gap-3 pt-3 pb-2 mt-2 border-t border-zinc-800">
          <div className="text-[10px] font-bold text-zinc-500 uppercase tracking-widest flex items-center gap-2 flex-wrap">
            <Clock size={11} />
            Inspeção: {fmtDate(ins.data_inspecao)}
            <span className="normal-case font-semibold text-zinc-500">
              · Registrado por {ins.registrado_por_nome || "—"}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => gerarFichaPneusPDF(ins)}
              className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 bg-amber-600 active:bg-amber-700 text-white rounded-xl text-xs font-black uppercase tracking-widest"
              style={{ minHeight: "var(--tap-min)" }}
            >
              <FileDown size={14} /> Baixar PDF
            </button>
            <button
              onClick={() => gerarFichaPneusPDF(ins, "share")}
              className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 bg-emerald-600 active:bg-emerald-700 text-white rounded-xl text-xs font-black uppercase tracking-widest"
              style={{ minHeight: "var(--tap-min)" }}
            >
              <Share2 size={14} /> Compartilhar
            </button>
          </div>
        </div>
    </BottomSheet>
  );
}
