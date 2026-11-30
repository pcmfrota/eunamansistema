import type { ElementType, ReactNode } from "react";
import { ChevronRight, CloudOff } from "lucide-react";

// Tela inicial do módulo OS no app: cards Nova / Abertas / Programadas / Fechadas (e Validação
// pra quem aprova). Peças só de apresentação — a lógica (lista, formulário, offline) continua em
// OSClient.tsx.

export type VisaoOS = "hub" | "aberta" | "programado" | "fechada" | "validacao";

/** Status normalizado (o banco tem "Aberta" / "Programado" / "Fechada", às vezes em outra caixa). */
export function grupoStatus(o: any): "aberta" | "programado" | "fechada" | "outra" {
  const s = String(o?.status || "Aberta").trim().toLowerCase();
  if (s.startsWith("fechad") || s === "encerrada" || s === "concluida" || s === "concluída") return "fechada";
  if (s.startsWith("programad")) return "programado";
  if (s.startsWith("abert") || s === "em andamento") return "aberta";
  return "outra";
}

export const ROTULO_VISAO: Record<Exclude<VisaoOS, "hub">, string> = {
  aberta: "OS Abertas",
  programado: "OS Programadas",
  fechada: "OS Fechadas",
  validacao: "Aguardando validação",
};

/** Cor por status — sempre acompanhada de texto (nunca só a cor). */
export const COR_STATUS: Record<"aberta" | "programado" | "fechada" | "outra", { texto: string; fundo: string; barra: string; rotulo: string }> = {
  aberta: { texto: "text-orange-400", fundo: "bg-orange-500/10", barra: "bg-orange-500", rotulo: "Aberta" },
  programado: { texto: "text-violet-400", fundo: "bg-violet-500/10", barra: "bg-violet-500", rotulo: "Programada" },
  fechada: { texto: "text-emerald-400", fundo: "bg-emerald-500/10", barra: "bg-emerald-500", rotulo: "Fechada" },
  outra: { texto: "text-zinc-400", fundo: "bg-zinc-500/10", barra: "bg-zinc-600", rotulo: "Outro" },
};

const toDate = (iso?: string | null) => {
  if (!iso) return null;
  const d = new Date(iso);
  return isNaN(d.getTime()) ? null : d;
};

/** "há 3 h", "há 2 dias" — tempo desde a abertura (OS aberta) ou desde o fechamento. */
export function tempoDesde(iso?: string | null, agora = Date.now()): string {
  const d = toDate(iso);
  if (!d) return "";
  const min = Math.max(0, Math.floor((agora - d.getTime()) / 60000));
  if (min < 60) return `há ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `há ${h} h`;
  const dias = Math.floor(h / 24);
  return `há ${dias} ${dias === 1 ? "dia" : "dias"}`;
}

/** Duração entre duas datas em "5 h 20 min". */
export function duracao(ini?: string | null, fim?: string | null): string {
  const a = toDate(ini), b = toDate(fim);
  if (!a || !b) return "";
  const min = Math.max(0, Math.round((b.getTime() - a.getTime()) / 60000));
  const h = Math.floor(min / 60), m = min % 60;
  return h ? `${h} h${m ? ` ${m} min` : ""}` : `${m} min`;
}

export function dataHora(iso?: string | null): string {
  const d = toDate(iso);
  if (!d) return "—";
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getDate())}/${p(d.getMonth() + 1)} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export type FiltroPeriodo = "todas" | "hoje" | "7d" | "30d";
export const PERIODOS: { key: FiltroPeriodo; label: string }[] = [
  { key: "todas", label: "Todas" },
  { key: "hoje", label: "Hoje" },
  { key: "7d", label: "7 dias" },
  { key: "30d", label: "30 dias" },
];

export function dentroDoPeriodo(iso: string | null | undefined, p: FiltroPeriodo, agora = new Date()): boolean {
  if (p === "todas") return true;
  const d = toDate(iso);
  if (!d) return false;
  const ini = new Date(agora);
  ini.setHours(0, 0, 0, 0);
  if (p === "7d") ini.setDate(ini.getDate() - 6);
  if (p === "30d") ini.setDate(ini.getDate() - 29);
  return d >= ini;
}

export function HubCard({
  icon: Icon,
  titulo,
  valor,
  detalhe,
  cor,
  destaque = false,
  onClick,
}: {
  icon: ElementType;
  titulo: string;
  valor?: ReactNode;
  detalhe?: ReactNode;
  cor: string;
  destaque?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`relative w-full flex flex-col justify-between gap-3 p-4 rounded-2xl border text-left overflow-hidden transition-transform active:scale-[0.97] ${
        destaque ? "bg-amber-600 border-amber-500 text-white" : "bg-zinc-900 border-zinc-800"
      }`}
      style={{ minHeight: 132 }}
    >
      <div className="flex items-start justify-between w-full">
        <div className={`p-2.5 rounded-xl ${destaque ? "bg-white/20 text-white" : cor}`}>
          <Icon size={22} />
        </div>
        <ChevronRight size={18} className={destaque ? "text-white/80" : "text-zinc-600"} />
      </div>
      <div className="min-w-0">
        {valor !== undefined && <p className={`text-3xl font-black leading-none tabular-nums ${destaque ? "text-white" : "text-zinc-50"}`}>{valor}</p>}
        <p className={`mt-1 text-sm font-black ${destaque ? "text-white" : "text-zinc-200"}`}>{titulo}</p>
        {detalhe && <p className={`mt-0.5 text-[11px] font-semibold truncate ${destaque ? "text-white/80" : "text-zinc-500"}`}>{detalhe}</p>}
      </div>
    </button>
  );
}

/** Cartão de uma OS na lista: barra de cor do status, placa em destaque, número, tempo e pendências. */
export function OSCard({ o, onClick, agora }: { o: any; onClick: () => void; agora: number }) {
  const g = grupoStatus(o);
  const cor = COR_STATUS[g];
  const pendAprov = o.aprovado === false && g === "fechada";
  const linhaTempo =
    g === "fechada"
      ? `Fechada ${dataHora(o.data_fechamento)}${o.data_abertura && o.data_fechamento ? ` · ${duracao(o.data_abertura, o.data_fechamento)} de manutenção` : ""}`
      : g === "programado"
      ? `Programada para ${dataHora(o.data_abertura)}`
      : `Aberta ${dataHora(o.data_abertura)} · ${tempoDesde(o.data_abertura, agora)}`;
  return (
    <button
      type="button"
      onClick={onClick}
      className="w-full flex items-stretch rounded-2xl border border-zinc-800 bg-zinc-900 text-left overflow-hidden active:bg-zinc-800"
    >
      <span className={`w-1.5 shrink-0 ${cor.barra}`} />
      <div className="flex-1 min-w-0 p-3.5 space-y-1">
        <div className="flex items-center gap-2">
          <p className="text-base font-black text-zinc-50 truncate">{o.placa || "—"}</p>
          <span className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wide ${cor.texto} ${cor.fundo}`}>{cor.rotulo}</span>
          {o._isPendingSync && (
            <span className="ml-auto flex items-center gap-1 text-[10px] font-bold text-amber-400">
              <CloudOff size={12} /> Não sincronizada
            </span>
          )}
        </div>
        <p className="text-xs font-bold text-zinc-400 truncate">
          {o.numero_os || "—"}
          {o.modulo ? ` · ${o.modulo}` : ""}
          {o.motivo ? ` · ${o.motivo}` : ""}
        </p>
        <p className="text-[11px] text-zinc-500 truncate">{linhaTempo}</p>
        {pendAprov && (
          <p className="text-[10px] font-black uppercase tracking-wide text-amber-400">
            Aguardando validação{o.aprovado_pcm === false ? " · PCM" : ""}{o.aprovado_supervisor === false ? " · Supervisor" : ""}
          </p>
        )}
      </div>
      <div className="flex items-center pr-3">
        <ChevronRight size={16} className="text-zinc-600" />
      </div>
    </button>
  );
}
