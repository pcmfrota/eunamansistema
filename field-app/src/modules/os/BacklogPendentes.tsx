import { useState } from "react";
import { AlertTriangle, CheckCircle2, ChevronRight, ClipboardList, Undo2 } from "lucide-react";
import { BottomSheet } from "../../ui/primitives/BottomSheet";

// Backlogs pendentes da placa escolhida na OS. Tocar num item pede o horário inicial e final
// do serviço, vira uma "Descrição da Atividade" da OS e o backlog é encerrado ao salvar a OS
// (online na hora; offline entra na fila e sobe junto com a OS).

const ENCERRADOS = ["ENCERRADO", "ENCERRADA", "CONCLUIDO", "CONCLUÍDO", "CONCLUIDA", "CONCLUÍDA", "CANCELADO", "CANCELADA"];

export function backlogPendente(b: any): boolean {
  return !ENCERRADOS.includes(String(b?.status || "").trim().toUpperCase());
}

const norm = (s: unknown) => String(s || "").replace(/[\s-]/g, "").toUpperCase();

/** Pendentes da placa: casa por equipamento_id ou pelo texto da frota (backlog importado). */
export function backlogsDaPlaca(backlogs: any[], equipamentoId: string, placa: string): any[] {
  if (!equipamentoId && !placa) return [];
  const p = norm(placa);
  return backlogs
    .filter((b) => backlogPendente(b) && ((equipamentoId && b.equipamento_id === equipamentoId) || (p && norm(b.frota) === p)))
    .sort((a, b) => {
      const ca = String(a.criticidade || a.prioridade || "Z").toUpperCase();
      const cb = String(b.criticidade || b.prioridade || "Z").toUpperCase();
      return ca.localeCompare(cb) || String(a.data_evidencia || "").localeCompare(String(b.data_evidencia || ""));
    });
}

export const textoBacklog = (b: any) => String(b?.descricao || b?.falha || "Item de backlog").trim();

function diasAberto(b: any): number | null {
  const d = b?.data_evidencia || b?.created_at;
  if (!d) return null;
  const t = new Date(String(d).slice(0, 10) + "T12:00:00").getTime();
  return isNaN(t) ? null : Math.max(0, Math.floor((Date.now() - t) / 86400000));
}

function Criticidade({ b }: { b: any }) {
  const c = String(b.criticidade || b.prioridade || "").trim().toUpperCase().slice(0, 1);
  if (!c) return null;
  const cor = c === "A" ? "bg-red-500/15 text-red-400" : c === "B" ? "bg-blue-500/15 text-blue-400" : "bg-zinc-500/15 text-zinc-400";
  return <span className={`shrink-0 px-1.5 py-0.5 rounded text-[10px] font-black ${cor}`}>{c}</span>;
}

export function BacklogPendentesCard({
  pendentes,
  selecionados,
  onFechar,
  onDesfazer,
  inputCls,
}: {
  pendentes: any[];
  /** id do backlog -> já marcado pra fechar nesta OS */
  selecionados: string[];
  onFechar: (b: any, horaInicio: string, horaFim: string) => void;
  onDesfazer: (b: any) => void;
  inputCls: string;
}) {
  const [aberto, setAberto] = useState<any | null>(null);
  const [ini, setIni] = useState("");
  const [fim, setFim] = useState("");
  const [erro, setErro] = useState("");

  if (!pendentes.length) return null;
  const faltam = pendentes.filter((b) => !selecionados.includes(String(b.id))).length;

  const abrir = (b: any) => {
    setAberto(b);
    setIni("");
    setFim("");
    setErro("");
  };
  const confirmar = () => {
    if (!ini || !fim) return setErro("Informe o horário inicial e o final.");
    if (fim <= ini) return setErro("O horário final precisa ser depois do inicial.");
    onFechar(aberto, ini, fim);
    setAberto(null);
  };

  return (
    <div className="p-3.5 rounded-xl bg-sky-500/5 border border-sky-500/30 space-y-2.5">
      <div className="flex items-start gap-2">
        <ClipboardList size={16} className="text-sky-400 shrink-0 mt-0.5" />
        <div className="min-w-0">
          <p className="text-[11px] font-black text-sky-400 uppercase tracking-wide">
            Backlog pendente desta placa ({pendentes.length})
          </p>
          <p className="text-[11px] text-zinc-400">
            {faltam ? "Toque num item que foi resolvido nesta OS para fechá-lo." : "Todos os itens serão encerrados ao salvar a OS."}
          </p>
        </div>
      </div>

      {pendentes.map((b) => {
        const marcado = selecionados.includes(String(b.id));
        const dias = diasAberto(b);
        return (
          <div
            key={b.id}
            className={`flex items-center gap-2.5 p-3 rounded-xl border ${marcado ? "bg-emerald-500/10 border-emerald-500/30" : "bg-zinc-900 border-zinc-800"}`}
          >
            <button type="button" onClick={() => (marcado ? undefined : abrir(b))} className="flex-1 min-w-0 text-left" disabled={marcado}>
              <div className="flex items-center gap-1.5">
                <Criticidade b={b} />
                <p className={`text-xs font-bold truncate ${marcado ? "text-emerald-300" : "text-zinc-100"}`}>{textoBacklog(b)}</p>
              </div>
              <p className="text-[10px] text-zinc-500 mt-0.5">
                {marcado ? (
                  <span className="inline-flex items-center gap-1 font-bold text-emerald-400">
                    <CheckCircle2 size={11} /> Será encerrado ao salvar a OS
                  </span>
                ) : (
                  <>
                    {dias != null ? `Aberto há ${dias} ${dias === 1 ? "dia" : "dias"}` : "Pendente"}
                    {b.modulo ? ` · ${b.modulo}` : ""}
                    {dias != null && dias > 15 && (
                      <span className="inline-flex items-center gap-0.5 ml-1 text-amber-400 font-bold">
                        <AlertTriangle size={10} /> atrasado
                      </span>
                    )}
                  </>
                )}
              </p>
            </button>
            {marcado ? (
              <button type="button" onClick={() => onDesfazer(b)} aria-label="Desfazer" className="shrink-0 flex items-center gap-1 text-[10px] font-black text-zinc-400 uppercase px-1" style={{ minHeight: 36 }}>
                <Undo2 size={13} /> Desfazer
              </button>
            ) : (
              <button type="button" onClick={() => abrir(b)} className="shrink-0 flex items-center gap-0.5 text-[10px] font-black text-sky-400 uppercase" style={{ minHeight: 36 }}>
                Fechar <ChevronRight size={14} />
              </button>
            )}
          </div>
        );
      })}

      <BottomSheet open={!!aberto} onClose={() => setAberto(null)} title="Fechar item do backlog">
        {aberto && (
          <div className="space-y-4 pb-2">
            <div className="p-3 rounded-xl bg-zinc-950 border border-zinc-800">
              <div className="flex items-center gap-1.5">
                <Criticidade b={aberto} />
                <p className="text-sm font-bold text-zinc-100">{textoBacklog(aberto)}</p>
              </div>
              {aberto.detalhamento && <p className="text-xs text-zinc-400 mt-1">{aberto.detalhamento}</p>}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-zinc-400 mb-1.5">Horário inicial *</label>
                <input type="time" value={ini} onChange={(e) => { setIni(e.target.value); setErro(""); }} className={inputCls} />
              </div>
              <div>
                <label className="block text-xs font-bold text-zinc-400 mb-1.5">Horário final *</label>
                <input type="time" value={fim} onChange={(e) => { setFim(e.target.value); setErro(""); }} className={inputCls} />
              </div>
            </div>
            {erro && <p className="text-xs font-bold text-red-400">{erro}</p>}
            <p className="text-[11px] text-zinc-500">O item vira uma descrição desta OS e o backlog é encerrado quando você salvar a OS.</p>
            <button
              type="button"
              onClick={confirmar}
              className="w-full rounded-xl bg-emerald-600 active:bg-emerald-700 text-sm font-black text-white"
              style={{ minHeight: 48 }}
            >
              Fechar item
            </button>
          </div>
        )}
      </BottomSheet>
    </div>
  );
}
