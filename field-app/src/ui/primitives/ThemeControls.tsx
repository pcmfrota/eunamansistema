import { Moon, Sun, SmartphoneNfc } from "lucide-react";
import { useTema, type PreferenciaTema } from "../../lib/theme";

/** Botão rápido no topo: alterna claro <-> escuro (fixa a escolha do usuário). */
export function ThemeToggleButton() {
  const { tema, definir } = useTema();
  const escuro = tema === "escuro";
  return (
    <button
      type="button"
      onClick={() => definir(escuro ? "claro" : "escuro")}
      aria-label={escuro ? "Mudar para modo claro" : "Mudar para modo escuro"}
      className="flex items-center justify-center rounded-xl border border-zinc-800 bg-zinc-900 text-zinc-300 active:bg-zinc-800 mr-1.5"
      style={{ minWidth: "var(--tap-min)", minHeight: "var(--tap-min)" }}
    >
      {escuro ? <Sun size={17} /> : <Moon size={17} />}
    </button>
  );
}

const OPCOES: { v: PreferenciaTema; l: string; Icone: typeof Sun }[] = [
  { v: "sistema", l: "Automático", Icone: SmartphoneNfc },
  { v: "claro", l: "Claro", Icone: Sun },
  { v: "escuro", l: "Escuro", Icone: Moon },
];

/** Seletor completo (Início): Automático segue o modo do celular. */
export function AparenciaSelector() {
  const { preferencia, tema, definir } = useTema();
  return (
    <div className="rounded-2xl border border-zinc-800 bg-zinc-900 p-3.5 space-y-2.5">
      <div className="flex items-center justify-between">
        <p className="text-sm font-black text-zinc-50">Aparência</p>
        <p className="text-[11px] font-semibold text-zinc-500">
          {preferencia === "sistema" ? `Seguindo o celular · ${tema === "escuro" ? "escuro" : "claro"}` : "Escolhido por você"}
        </p>
      </div>
      <div className="grid grid-cols-3 gap-1.5 rounded-xl bg-zinc-950 p-1">
        {OPCOES.map(({ v, l, Icone }) => {
          const ativo = preferencia === v;
          return (
            <button
              key={v}
              type="button"
              onClick={() => definir(v)}
              aria-pressed={ativo}
              className={`flex flex-col items-center justify-center gap-1 rounded-lg py-2 text-[11px] font-bold transition-colors ${
                ativo ? "bg-[color:var(--brand-solid)] text-white shadow" : "text-zinc-400 active:bg-zinc-800"
              }`}
              style={{ minHeight: 52 }}
            >
              <Icone size={16} />
              {l}
            </button>
          );
        })}
      </div>
    </div>
  );
}
