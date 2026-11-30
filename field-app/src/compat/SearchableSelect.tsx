import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Plus, Search, X } from "lucide-react";
import { BottomSheet } from "../ui/primitives/BottomSheet";

// Seletor com busca do app de campo (placa, mecânico, colaborador...). Substitui, só no app,
// o components/SearchableSelect.tsx do site: lá a lista abria logo abaixo do campo e, no
// celular, ficava escondida atrás do teclado. Aqui a busca abre numa janela de baixo pra cima
// com o campo de pesquisa no topo e os resultados logo embaixo — sempre acima do teclado.
// Mesmas props do original, então todos os módulos passam a usar sem mudar nada neles.

export interface Option {
  value: string;
  label: string;
}

const normalizar = (s: string) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[\s-]/g, "");

export function SearchableSelect({
  options,
  value,
  onChange,
  placeholder = "Selecione...",
  className,
  disabled,
  name,
  onAddNew,
}: {
  options: Option[];
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
  disabled?: boolean;
  name?: string;
  onAddNew?: (nome: string) => void | Promise<void>;
}) {
  const [aberto, setAberto] = useState(false);
  const [busca, setBusca] = useState("");
  const [adicionando, setAdicionando] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const selecionado = options.find((o) => o.value === value);
  const titulo = placeholder.replace(/\.{3}|…/g, "").trim() || "Selecionar";

  const filtradas = useMemo(() => {
    const t = normalizar(busca);
    if (!t) return options;
    // Começa com o termo primeiro (ex.: "TCA" acha TCA4B23 antes de PTCA...), depois contém.
    const comeca: Option[] = [];
    const contem: Option[] = [];
    for (const o of options) {
      const l = normalizar(o.label);
      if (l.startsWith(t)) comeca.push(o);
      else if (l.includes(t) || normalizar(o.value).includes(t)) contem.push(o);
    }
    return [...comeca, ...contem];
  }, [options, busca]);

  useEffect(() => {
    if (!aberto) return;
    setBusca("");
    // Lista curta cabe na tela: não abre o teclado à toa. Lista longa: já foca a busca.
    if (options.length > 8) {
      const t = setTimeout(() => inputRef.current?.focus(), 250);
      return () => clearTimeout(t);
    }
  }, [aberto, options.length]);

  const escolher = (v: string) => {
    onChange(v);
    setAberto(false);
  };

  const podeAdicionar =
    !!onAddNew && busca.trim().length > 0 && !options.some((o) => normalizar(o.label) === normalizar(busca));

  return (
    <div className={`relative w-full ${className || ""}`}>
      {name && <input type="hidden" name={name} value={value} />}
      <button
        type="button"
        disabled={disabled}
        onClick={() => setAberto(true)}
        className="w-full flex items-center justify-between gap-2 px-3.5 py-3 rounded-xl border border-zinc-800 bg-zinc-900 text-left text-sm font-semibold disabled:opacity-50"
        style={{ minHeight: 48 }}
      >
        <span className={`truncate ${selecionado ? "text-zinc-100" : "text-zinc-500"}`}>{selecionado ? selecionado.label : placeholder}</span>
        <ChevronDown size={16} className="shrink-0 text-zinc-500" />
      </button>

      <BottomSheet open={aberto} onClose={() => setAberto(false)} title={titulo} fullHeight>
        <div className="flex flex-col h-full">
          {/* Busca fixa no topo da janela */}
          <div className="sticky top-0 z-10 -mx-4 px-4 pb-3 bg-zinc-900">
            <div className="flex items-center gap-2 px-3.5 rounded-xl border border-zinc-800 bg-zinc-950" style={{ minHeight: 48 }}>
              <Search size={16} className="shrink-0 text-zinc-500" />
              <input
                ref={(el) => {
                  inputRef.current = el;
                  // A regra global de input do site usa background !important — tira aqui.
                  if (el) {
                    el.style.setProperty("background-color", "transparent", "important");
                    el.style.setProperty("border-color", "transparent", "important");
                  }
                }}
                value={busca}
                onChange={(e) => setBusca(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && filtradas.length > 0) escolher(filtradas[0].value);
                }}
                placeholder="Pesquisar..."
                enterKeyHint="search"
                autoCapitalize="characters"
                autoCorrect="off"
                spellCheck={false}
                className="flex-1 min-w-0 py-3 text-base font-semibold text-zinc-100 outline-none placeholder:text-zinc-600"
              />
              {busca && (
                <button type="button" onClick={() => { setBusca(""); inputRef.current?.focus(); }} aria-label="Limpar busca" className="text-zinc-500 p-1">
                  <X size={16} />
                </button>
              )}
            </div>
            <p className="mt-2 text-[11px] font-semibold text-zinc-500">
              {filtradas.length} {filtradas.length === 1 ? "resultado" : "resultados"}
              {busca && filtradas.length > 0 ? " · Enter escolhe o primeiro" : ""}
            </p>
          </div>

          <div className="space-y-1.5 pb-4">
            {filtradas.map((o) => {
              const ativo = o.value === value;
              return (
                <button
                  key={o.value}
                  type="button"
                  onClick={() => escolher(o.value)}
                  className={`w-full flex items-center justify-between gap-2 px-3.5 rounded-xl border text-left text-sm font-bold active:bg-zinc-800 ${
                    ativo ? "border-amber-500/50 bg-amber-500/10 text-amber-400" : "border-zinc-800 bg-zinc-950 text-zinc-100"
                  }`}
                  style={{ minHeight: 52 }}
                >
                  <span className="truncate">{o.label}</span>
                  {ativo && <Check size={18} className="shrink-0" />}
                </button>
              );
            })}

            {filtradas.length === 0 && !podeAdicionar && (
              <p className="py-10 text-center text-sm font-semibold text-zinc-500">Nada encontrado para "{busca}"</p>
            )}

            {podeAdicionar && (
              <button
                type="button"
                disabled={adicionando}
                onClick={async () => {
                  setAdicionando(true);
                  try {
                    await onAddNew!(busca.trim());
                    setAberto(false);
                  } finally {
                    setAdicionando(false);
                  }
                }}
                className="w-full flex items-center gap-2 px-3.5 rounded-xl border border-dashed border-emerald-500/50 text-sm font-bold text-emerald-400 disabled:opacity-50"
                style={{ minHeight: 52 }}
              >
                <Plus size={16} /> {adicionando ? "Adicionando..." : `Adicionar "${busca.trim()}"`}
              </button>
            )}
          </div>
        </div>
      </BottomSheet>
    </div>
  );
}
