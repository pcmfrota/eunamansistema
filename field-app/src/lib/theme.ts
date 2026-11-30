import { useEffect, useState } from "react";

// Tema do app de campo: "sistema" segue o modo claro/escuro do Android; "claro"/"escuro"
// fixam a escolha do usuário. A classe "dark" no <html> liga o modo escuro (as cores vêm de
// variáveis em ui/tokens/theme.css, que trocam a paleta inteira conforme o modo).

export type PreferenciaTema = "sistema" | "claro" | "escuro";
export type TemaEfetivo = "claro" | "escuro";

const CHAVE = "eunaman_tema";
const EVENTO = "eunaman:tema-mudou";

type Ponte = { isSystemDark?: () => boolean; setSystemBarsLight?: (claro: boolean) => void };
const ponte = (): Ponte | undefined => (typeof window !== "undefined" ? (window as any).EunamanApp : undefined);

export function lerPreferencia(): PreferenciaTema {
  try {
    const v = localStorage.getItem(CHAVE);
    return v === "claro" || v === "escuro" ? v : "sistema";
  } catch {
    return "sistema";
  }
}

let sistemaEscuroNativo: boolean | null = null;

function sistemaEscuro(): boolean {
  if (sistemaEscuroNativo !== null) return sistemaEscuroNativo;
  try {
    const p = ponte();
    // No APK, o WebView não repassa o tema do Android pro CSS (o tema nativo do app é fixo),
    // então perguntamos direto ao Android. No navegador comum, vale o prefers-color-scheme.
    if (p?.isSystemDark) return !!p.isSystemDark();
  } catch {}
  return typeof window !== "undefined" && !!window.matchMedia?.("(prefers-color-scheme: dark)").matches;
}

export function temaEfetivo(pref = lerPreferencia()): TemaEfetivo {
  if (pref === "claro") return "claro";
  if (pref === "escuro") return "escuro";
  return sistemaEscuro() ? "escuro" : "claro";
}

export function aplicarTema() {
  const tema = temaEfetivo();
  const html = document.documentElement;
  html.classList.toggle("dark", tema === "escuro");
  html.style.colorScheme = tema === "escuro" ? "dark" : "light";
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", tema === "escuro" ? "#09090b" : "#f4f4f5");
  try {
    ponte()?.setSystemBarsLight?.(tema === "claro");
  } catch {}
  window.dispatchEvent(new CustomEvent(EVENTO));
}

export function definirPreferencia(p: PreferenciaTema) {
  const html = document.documentElement;
  html.classList.add("tema-transicao");
  setTimeout(() => html.classList.remove("tema-transicao"), 350);
  try {
    if (p === "sistema") localStorage.removeItem(CHAVE);
    else localStorage.setItem(CHAVE, p);
  } catch {}
  aplicarTema();
}

/** Liga os ouvintes de troca de tema do sistema (Android e navegador). Chamar uma vez no boot. */
export function iniciarTema() {
  aplicarTema();
  (window as any).onEunamanSystemTheme = (escuro: boolean) => {
    sistemaEscuroNativo = !!escuro;
    if (lerPreferencia() === "sistema") aplicarTema();
  };
  try {
    window.matchMedia?.("(prefers-color-scheme: dark)").addEventListener("change", () => {
      if (lerPreferencia() === "sistema") aplicarTema();
    });
  } catch {}
  // Ao voltar pro app (pode ter trocado o tema do Android com o app em segundo plano).
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && lerPreferencia() === "sistema") {
      sistemaEscuroNativo = null;
      aplicarTema();
    }
  });
}

export function useTema() {
  const [pref, setPref] = useState<PreferenciaTema>(lerPreferencia);
  const [efetivo, setEfetivo] = useState<TemaEfetivo>(() => temaEfetivo());
  useEffect(() => {
    const ev = () => {
      setPref(lerPreferencia());
      setEfetivo(temaEfetivo());
    };
    window.addEventListener(EVENTO, ev);
    return () => window.removeEventListener(EVENTO, ev);
  }, []);
  return { preferencia: pref, tema: efetivo, definir: definirPreferencia };
}
