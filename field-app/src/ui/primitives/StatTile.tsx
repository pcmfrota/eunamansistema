import type { ElementType, ReactNode } from "react";

const ACCENT_CLASS: Record<"amber" | "emerald" | "red" | "zinc", string> = {
  amber: "text-amber-500 bg-amber-500/10",
  emerald: "text-emerald-500 bg-emerald-500/10",
  red: "text-red-500 bg-red-500/10",
  zinc: "text-zinc-400 bg-zinc-500/10",
};

export function StatTile({
  icon: Icon,
  label,
  value,
  accent = "amber",
  hint,
}: {
  // ElementType (não ComponentType<{size}>) de propósito: o tipo de ícone real do
  // lucide-react (LucideIcon) é incompatível por variância de `propTypes` com
  // ComponentType<{size?: number}> em TS strict — confirmado na Fase 5 (toda tela nova
  // que passa um ícone lucide pra uma prop ComponentType<...> quebra o tsc). ElementType
  // aceita qualquer componente real sem essa fricção.
  icon: ElementType;
  label: string;
  value: ReactNode;
  accent?: "amber" | "emerald" | "red" | "zinc";
  /** Linha opcional de detalhe embaixo do rótulo (ex.: uma média). */
  hint?: ReactNode;
}) {
  return (
    // Empilhado (ícone em cima, número embaixo): cabe em grade de 3 colunas no celular sem
    // cortar o número com "..." (antes "28.000 L" virava "28....").
    <div className="flex flex-col gap-2 p-3 bg-zinc-900 border border-zinc-800 rounded-2xl min-w-0">
      <div className={`self-start p-1.5 rounded-lg ${ACCENT_CLASS[accent]}`}>
        <Icon size={16} />
      </div>
      <div className="min-w-0">
        <p className="text-base font-black text-zinc-50 leading-tight tabular-nums [overflow-wrap:anywhere]">{value}</p>
        <p className="mt-0.5 text-[10px] font-bold uppercase tracking-wide text-zinc-500 leading-tight">{label}</p>
        {hint != null && (
          <p className="mt-1 text-[9px] font-bold uppercase tracking-wide text-zinc-500 leading-tight">{hint}</p>
        )}
      </div>
    </div>
  );
}
