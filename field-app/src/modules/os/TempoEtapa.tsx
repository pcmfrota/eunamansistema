import { useEffect, useState } from "react";
import { Clock, Pause, Play, Plus, Square, Timer, Trash2, Users } from "lucide-react";
import {
  acoes,
  agoraLocal,
  avisosAtividade,
  fmtDuracao,
  resumoTempos,
  ROTULO_STATUS,
  statusAtividade,
  tempoAtividade,
  type AtividadeTempo,
  type Pausa,
  type StatusAtividade,
} from "@/lib/tempoAtividades";

// Controle de tempo de cada etapa da OS (app de campo) e quadro de totais. Regras em
// lib/tempoAtividades.ts (as mesmas do site, do PDF e das views do banco).

const labelCls = "block text-xs font-bold text-zinc-400 mb-1.5";
const inputCls = "w-full px-3.5 rounded-xl bg-zinc-950 border border-zinc-800 text-zinc-50 text-sm outline-none focus:border-amber-600";

const COR_STATUS: Record<StatusAtividade, string> = {
  nao_iniciada: "bg-zinc-800 text-zinc-400",
  em_andamento: "bg-sky-500/15 text-sky-400",
  pausada: "bg-amber-500/15 text-amber-400",
  concluida: "bg-emerald-500/15 text-emerald-400",
};

/** Re-renderiza a cada 30 s (tempo da atividade em andamento). */
function useAgora(ativo: boolean) {
  const [agora, setAgora] = useState(() => agoraLocal().absoluto);
  useEffect(() => {
    if (!ativo) return;
    const t = setInterval(() => setAgora(agoraLocal().absoluto), 30000);
    return () => clearInterval(t);
  }, [ativo]);
  // o tique só força a re-renderização; o valor é sempre lido na hora (senão, ao iniciar
  // num minuto depois de abrir a tela, o "agora" ficaria antes do início e o tempo sumiria)
  return Math.max(agora, agoraLocal().absoluto);
}

export function SeloStatus({ status }: { status: StatusAtividade }) {
  return <span className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wide ${COR_STATUS[status]}`}>{ROTULO_STATUS[status]}</span>;
}

/** Resumo curto pra etapa recolhida: "08:00–11:00 · 02h30min (pausa 00h30min)". */
export function resumoEtapa(e: AtividadeTempo, dataPadrao?: string | null): string {
  if (!e.hora_inicio) return "";
  const t = tempoAtividade(e, dataPadrao, agoraLocal().absoluto);
  const faixa = `${e.hora_inicio}${e.hora_fim ? `–${e.hora_fim}` : ""}`;
  if (!t) return faixa;
  return `${faixa} · ${fmtDuracao(t.trabalhado)}${t.pausa ? ` (pausa ${fmtDuracao(t.pausa)})` : ""}`;
}

export function ControleTempoEtapa<T extends AtividadeTempo>({
  etapa,
  dataPadrao,
  onChange,
}: {
  etapa: T;
  dataPadrao?: string | null;
  onChange: (nova: T) => void;
}) {
  const status = statusAtividade(etapa);
  const agora = useAgora(status === "em_andamento" || status === "pausada");
  const t = tempoAtividade(etapa, dataPadrao, agora);
  const pausas = etapa.pausas || [];
  const avisos = avisosAtividade(etapa);
  const set = (campos: Partial<AtividadeTempo>) => onChange({ ...etapa, ...campos });
  const setPausa = (i: number, campos: Partial<Pausa>) => set({ pausas: pausas.map((p, j) => (j === i ? { ...p, ...campos } : p)) });

  const botao = "flex-1 flex items-center justify-center gap-1.5 rounded-xl text-xs font-black";
  return (
    <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-3 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-xs font-black uppercase tracking-wide text-zinc-300">
          <Timer size={14} className="text-amber-500" /> Tempo da atividade
        </span>
        <SeloStatus status={status} />
      </div>

      {/* Ações rápidas com o horário de agora */}
      <div className="flex gap-2">
        {status === "nao_iniciada" && (
          <button type="button" onClick={() => onChange(acoes.iniciar(etapa))} className={`${botao} bg-sky-600 active:bg-sky-700 text-white`} style={{ minHeight: 44 }}>
            <Play size={14} /> Iniciar agora
          </button>
        )}
        {status === "em_andamento" && (
          <>
            <button type="button" onClick={() => onChange(acoes.pausar(etapa))} className={`${botao} bg-zinc-800 active:bg-zinc-700 text-zinc-100`} style={{ minHeight: 44 }}>
              <Pause size={14} /> Pausar
            </button>
            <button type="button" onClick={() => onChange(acoes.finalizar(etapa))} className={`${botao} bg-emerald-600 active:bg-emerald-700 text-white`} style={{ minHeight: 44 }}>
              <Square size={13} /> Finalizar
            </button>
          </>
        )}
        {status === "pausada" && (
          <>
            <button type="button" onClick={() => onChange(acoes.retomar(etapa))} className={`${botao} bg-sky-600 active:bg-sky-700 text-white`} style={{ minHeight: 44 }}>
              <Play size={14} /> Retomar
            </button>
            <button type="button" onClick={() => onChange(acoes.finalizar(etapa))} className={`${botao} bg-emerald-600 active:bg-emerald-700 text-white`} style={{ minHeight: 44 }}>
              <Square size={13} /> Finalizar
            </button>
          </>
        )}
      </div>

      {/* Ajuste manual (lançamento depois do serviço) */}
      <div>
        <label className={labelCls}>Data de execução</label>
        <input type="date" value={etapa.data || ""} onChange={(e) => set({ data: e.target.value })} className={inputCls} style={{ minHeight: 44 }} />
        {!etapa.data && dataPadrao && <p className="text-[10px] text-zinc-500 mt-1">Sem data: conta como o dia da abertura da OS.</p>}
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className={labelCls}>Início</label>
          <input type="time" value={etapa.hora_inicio || ""} onChange={(e) => set({ hora_inicio: e.target.value })} className={inputCls} style={{ minHeight: 44 }} />
        </div>
        <div>
          <label className={labelCls}>Término</label>
          <input type="time" value={etapa.hora_fim || ""} onChange={(e) => set({ hora_fim: e.target.value })} className={inputCls} style={{ minHeight: 44 }} />
        </div>
      </div>

      {/* Pausas */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-xs font-bold text-zinc-400">Pausas / interrupções</span>
          <button type="button" onClick={() => set({ pausas: [...pausas, { inicio: "", fim: "" }] })} className="flex items-center gap-1 text-[11px] font-black text-amber-500 px-1 py-1">
            <Plus size={12} /> Registrar pausa
          </button>
        </div>
        {pausas.length === 0 && <p className="text-[11px] text-zinc-600">Nenhuma pausa.</p>}
        {pausas.map((p, i) => (
          <div key={i} className="flex items-end gap-2">
            <div className="flex-1">
              <label className="block text-[10px] font-bold text-zinc-500 mb-1">Pausa {i + 1}</label>
              <input type="time" value={p.inicio || ""} onChange={(e) => setPausa(i, { inicio: e.target.value })} className={inputCls} style={{ minHeight: 40 }} />
            </div>
            <div className="flex-1">
              <label className="block text-[10px] font-bold text-zinc-500 mb-1">Retomada</label>
              <input type="time" value={p.fim || ""} onChange={(e) => setPausa(i, { fim: e.target.value })} className={inputCls} style={{ minHeight: 40 }} />
            </div>
            <button type="button" onClick={() => set({ pausas: pausas.filter((_, j) => j !== i) })} aria-label={`Remover pausa ${i + 1}`} className="p-2.5 rounded-lg text-red-400 active:bg-red-500/10">
              <Trash2 size={16} />
            </button>
          </div>
        ))}
      </div>

      {/* Resultado */}
      <div className="rounded-lg bg-zinc-900 px-3 py-2.5 flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-xs font-bold text-zinc-400">
          <Clock size={13} /> {status === "em_andamento" || status === "pausada" ? "Até agora" : "Tempo trabalhado"}
        </span>
        <span className="text-right">
          <span className="block text-base font-black text-zinc-50 tabular-nums">{t ? fmtDuracao(t.trabalhado) : "—"}</span>
          {t && t.pausa > 0 && <span className="block text-[10px] font-semibold text-amber-500">pausas {fmtDuracao(t.pausa)} descontadas</span>}
          {t?.viraDia && <span className="block text-[10px] font-semibold text-zinc-500">término no dia seguinte</span>}
        </span>
      </div>
      {avisos.map((a) => (
        <p key={a} className="text-[11px] font-semibold text-amber-500">{a}</p>
      ))}
    </div>
  );
}

/** Quadro de totais da OS: tempo corrido x mão de obra x interrupções x por mecânico. */
export function ResumoTemposOS({ etapas, dataPadrao }: { etapas: AtividadeTempo[]; dataPadrao?: string | null }) {
  const algumaAberta = etapas.some((e) => ["em_andamento", "pausada"].includes(statusAtividade(e)));
  const agora = useAgora(algumaAberta);
  const r = resumoTempos(etapas, dataPadrao, agora);
  if (!r.medidas) return null;
  const Caixa = ({ rotulo, valor, dica }: { rotulo: string; valor: string; dica: string }) => (
    <div className="rounded-xl bg-zinc-950 border border-zinc-800 p-2.5">
      <p className="text-[10px] font-black uppercase tracking-wide text-zinc-500">{rotulo}</p>
      <p className="text-sm font-black text-zinc-50 tabular-nums">{valor}</p>
      <p className="text-[10px] text-zinc-500 leading-tight">{dica}</p>
    </div>
  );
  return (
    <div className="rounded-xl border border-zinc-800 bg-zinc-900 p-3 space-y-2.5">
      <p className="flex items-center gap-1.5 text-xs font-black uppercase tracking-wide text-zinc-300">
        <Timer size={14} className="text-amber-500" /> Tempo da manutenção
      </p>
      <div className="grid grid-cols-3 gap-2">
        <Caixa rotulo="Corrido" valor={fmtDuracao(r.corrido)} dica="simultâneas contam 1 vez" />
        <Caixa rotulo="Mão de obra" valor={fmtDuracao(r.maoDeObra)} dica="soma das atividades" />
        <Caixa rotulo="Pausas" valor={fmtDuracao(r.interrupcao)} dica="interrupções" />
      </div>
      {r.porMecanico.length > 0 && (
        <div className="space-y-1">
          <p className="flex items-center gap-1 text-[10px] font-black uppercase tracking-wide text-zinc-500">
            <Users size={11} /> Por mecânico
          </p>
          {r.porMecanico.map((m) => (
            <div key={m.chave} className="flex items-center justify-between text-xs">
              <span className="text-zinc-300 truncate">{m.nome}{m.matricula ? ` · Mat. ${m.matricula}` : ""}</span>
              <span className="font-black text-zinc-100 tabular-nums shrink-0 ml-2">{fmtDuracao(m.minutos)} · {m.atividades} ativ.</span>
            </div>
          ))}
        </div>
      )}
      {r.semHorario > 0 && <p className="text-[10px] text-zinc-500">{r.semHorario} atividade(s) ainda sem horário não entram no total.</p>}
    </div>
  );
}
