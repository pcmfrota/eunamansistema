import { ArrowRight, CalendarClock, ShieldCheck, Siren } from "lucide-react";
import { cn } from "@/lib/utils";
import { TIPOS_MANUTENCAO, MOTIVO_PREVENTIVA } from "@/lib/tipoManutencao";

// Primeira tela de uma OS NOVA: o tipo de manutenção e o motivo. Preventiva fixa o motivo
// em BASE TEMPO. Só depois disso o formulário completo da OS aparece (OSClient.tsx).

const ICONE: Record<string, typeof ShieldCheck> = {
  PREVENTIVA: ShieldCheck,
  "CORRETIVA PROGRAMADA": CalendarClock,
  "CORRETIVA EMERGENCIAL": Siren,
};

const COR: Record<string, string> = {
  PREVENTIVA: "border-emerald-500 bg-emerald-500/10 text-emerald-300",
  "CORRETIVA PROGRAMADA": "border-sky-500 bg-sky-500/10 text-sky-300",
  "CORRETIVA EMERGENCIAL": "border-red-500 bg-red-500/10 text-red-300",
};

export function EscolhaTipoOS({
  tipo,
  motivo,
  motivos,
  onEscolher,
  onContinuar,
}: {
  tipo: string;
  motivo: string;
  motivos: string[];
  onEscolher: (tipo: string, motivo: string) => void;
  onContinuar: () => void;
}) {
  const preventiva = tipo === "PREVENTIVA";
  const pronto = !!tipo && !!motivo;

  return (
    <div className="space-y-5 pb-4">
      <div className="space-y-2">
        <p className="text-[11px] font-black uppercase tracking-wider text-zinc-400">1. Tipo de manutenção *</p>
        {TIPOS_MANUTENCAO.map((t) => {
          const Icone = ICONE[t.valor];
          const ativo = tipo === t.valor;
          return (
            <button
              key={t.valor}
              type="button"
              onClick={() => {
                if (t.valor === "PREVENTIVA") onEscolher(t.valor, MOTIVO_PREVENTIVA);
                // Saindo da preventiva: BASE TEMPO não vale mais automaticamente.
                else onEscolher(t.valor, preventiva ? "" : motivo);
              }}
              className={cn(
                "w-full flex items-center gap-3 px-4 rounded-xl border-2 text-left text-sm font-black transition-colors",
                ativo ? COR[t.valor] : "border-zinc-800 bg-zinc-900 text-zinc-200 active:bg-zinc-800"
              )}
              style={{ minHeight: 56 }}
            >
              <Icone size={20} className="shrink-0" />
              {t.rotulo}
            </button>
          );
        })}
      </div>

      <div className="space-y-2">
        <p className="text-[11px] font-black uppercase tracking-wider text-zinc-400">2. Motivo *</p>
        {preventiva ? (
          <div className="px-3.5 py-3 rounded-xl border border-emerald-700 bg-emerald-500/10 text-sm font-black text-emerald-300">
            {MOTIVO_PREVENTIVA} <span className="font-semibold text-emerald-400/80">· automático na preventiva</span>
          </div>
        ) : (
          <select
            value={motivo}
            disabled={!tipo}
            onChange={(e) => onEscolher(tipo, e.target.value)}
            className="w-full px-3.5 py-3 rounded-xl border border-zinc-800 bg-zinc-900 text-zinc-100 text-sm font-semibold focus:ring-2 focus:ring-amber-500 outline-none disabled:opacity-50"
          >
            <option value="">{tipo ? "Selecione o motivo..." : "Escolha o tipo primeiro"}</option>
            {motivos.map((m) => (
              <option key={m} value={m}>{m}</option>
            ))}
          </select>
        )}
      </div>

      <button
        type="button"
        onClick={onContinuar}
        disabled={!pronto}
        className="w-full flex items-center justify-center gap-2 py-3.5 rounded-xl text-sm font-black text-white bg-amber-600 active:bg-amber-700 disabled:opacity-40"
      >
        Continuar para a OS <ArrowRight size={16} />
      </button>
    </div>
  );
}
