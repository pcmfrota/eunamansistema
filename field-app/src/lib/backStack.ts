import { useEffect, useRef } from "react";

// "Voltar por etapa": janelas (BottomSheet, menus, confirmações, fichas) e sub-telas internas
// dos módulos ficam numa pilha. O botão/gesto voltar do Android pergunta primeiro ao app
// (EunamanActivity.handleBackNavigation -> window.__eunamanVoltar()) se há uma etapa aberta:
// se houver, fecha só a de cima; senão, segue o histórico normal das rotas.
//
// Primeira versão usava history.pushState por etapa, mas o Chromium/WebView IGNORA no voltar
// as entradas criadas sem toque do usuário (ex.: formulário restaurado do rascunho ao reabrir
// o app) — o voltar minimizava o app. Perguntar ao JS direto não tem esse problema.

// prioridade: janelas (1) ficam sempre acima de sub-telas (0), mesmo quando as duas abrem
// juntas (ex.: rascunho restaurado reabre a ficha E o formulário no mesmo instante).
type Etapa = { id: number; fechar: () => boolean | void; prioridade: number };

function indiceDoTopo(): number {
  let i = -1;
  pilha.forEach((e, j) => { if (i < 0 || e.prioridade >= pilha[i].prioridade) i = j; });
  return i;
}

const pilha: Etapa[] = [];
let proximoId = 1;

/** Fecha a etapa de cima. Retorna true se havia etapa (o voltar foi "consumido"). */
export function voltarEtapa(): boolean {
  const iTopo = indiceDoTopo();
  if (iTopo < 0) return false;
  const topo = pilha[iTopo];
  pilha.splice(iTopo, 1);
  // fechar() pode retornar false (ex.: formulário com dados não salvos pede confirmação):
  // a etapa continua aberta.
  if (topo.fechar() === false && !pilha.includes(topo)) {
    // A confirmação aberta dentro de fechar() já se empilhou por cima; recoloca esta abaixo dela.
    const i = pilha.findIndex((e) => e.id > topo.id);
    if (i < 0) pilha.push(topo);
    else pilha.splice(i, 0, topo);
  }
  return true;
}

/**
 * Sem etapa aberta e sem tela anterior no histórico (ex.: app reaberto direto numa tela de
 * módulo), voltar leva ao Início em vez de minimizar o app — só no Início é que minimiza.
 */
export function voltarParaInicio(): boolean {
  const idx = (window.history.state?.idx as number | undefined) ?? 0;
  const hash = window.location.hash || "";
  if (idx > 0 || hash === "" || hash.startsWith("#/menu") || hash === "#/") return false;
  window.location.replace("#/menu");
  return true;
}

if (typeof window !== "undefined") {
  (window as any).__eunamanVoltar = () => voltarEtapa() || voltarParaInicio();
  // Componentes compartilhados com o site (components/) entram na pilha sem importar este arquivo.
  (window as any).__eunamanEmpilharVoltar = (fechar: () => boolean | void, prioridade = 1) => {
    const etapa: Etapa = { id: proximoId++, fechar, prioridade };
    pilha.push(etapa);
    return () => {
      const i = pilha.indexOf(etapa);
      if (i >= 0) pilha.splice(i, 1);
    };
  };
  // Fora do APK (navegador comum), Esc também volta uma etapa.
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && pilha.length) {
      e.preventDefault();
      voltarEtapa();
    }
  });
}

/**
 * Enquanto `aberto`, a etapa fica na pilha: voltar chama `fechar`. Se `fechar` retornar
 * false, o fechamento é cancelado (a etapa continua aberta).
 */
export function useVoltarFecha(aberto: boolean, fechar: () => boolean | void, prioridade = 0) {
  const fecharRef = useRef(fechar);
  fecharRef.current = fechar;
  useEffect(() => {
    if (!aberto) return;
    const etapa: Etapa = { id: proximoId++, fechar: () => fecharRef.current(), prioridade };
    pilha.push(etapa);
    return () => {
      const i = pilha.indexOf(etapa);
      if (i >= 0) pilha.splice(i, 1);
    };
  }, [aberto]);
}
