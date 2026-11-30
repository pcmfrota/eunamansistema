import { useEffect, useRef } from "react";

// "Voltar por etapa": janelas (BottomSheet, menus, confirmações, fichas) e sub-telas internas
// dos módulos entram no histórico do WebView. Assim o botão/gesto voltar do Android (que chama
// webView.goBack()) fecha primeiro a janela de cima, depois a sub-tela, e só então sai da tela —
// como nos apps profissionais. Antes, abrir "Nova OS" e voltar saía direto pro Início.
//
// Como funciona: cada etapa aberta faz history.pushState (mesma URL, estado marcado). Voltar
// dispara popstate -> fecha a etapa do topo. Fechar pelo X/código consome a entrada com
// history.back(). As operações no histórico passam por uma fila, porque history.back() é
// assíncrono — sem isso, "fecha um menu e abre um formulário" no mesmo toque se atropelava.

type Etapa = { id: number; fechar: () => boolean | void; url: string };

const pilha: Etapa[] = [];
let proximoId = 1;
let fila: Promise<void> = Promise.resolve();
let aguardandoVolta: (() => void) | null = null;
let iniciado = false;

const enfileirar = (op: () => Promise<void> | void) => {
  fila = fila.then(op).catch(() => {});
};

function voltarUm(): Promise<void> {
  return new Promise((resolve) => {
    const fim = () => {
      if (aguardandoVolta === fim) aguardandoVolta = null;
      resolve();
    };
    aguardandoVolta = fim;
    history.back();
    setTimeout(fim, 500); // segurança, se o popstate não vier
  });
}

function empilharEntrada(id: number) {
  history.pushState({ ...(history.state || {}), __etapa: id }, "", location.href);
}

function iniciar() {
  if (iniciado || typeof window === "undefined") return;
  iniciado = true;
  window.addEventListener("popstate", () => {
    // Volta feita por nós mesmos (fechou pelo X/código): só consome a entrada.
    const estado = history.state?.__etapa as number | undefined;
    if (aguardandoVolta) {
      aguardandoVolta();
      // Se a volta caiu numa entrada morta (ex.: duas janelas fechadas de uma vez), pula ela também.
      if (estado && !pilha.some((e) => e.id === estado)) enfileirar(voltarUm);
      return;
    }
    const topo = pilha[pilha.length - 1];
    if (topo && estado !== topo.id) {
      // Usuário voltou: a entrada da etapa do topo saiu do histórico -> fecha essa etapa.
      pilha.pop();
      const vetou = topo.fechar() === false;
      if (vetou) {
        // Ex.: formulário com dados não salvos pediu confirmação — a etapa continua aberta.
        pilha.push(topo);
        enfileirar(() => empilharEntrada(topo.id));
      }
      return;
    }
    // Caiu numa entrada de etapa que já não existe (ex.: trocou de tela com a janela aberta):
    // pula ela, pra o usuário não precisar apertar voltar "no vazio".
    if (estado && !pilha.some((e) => e.id === estado)) enfileirar(voltarUm);
  });
}

/**
 * Enquanto `aberto`, a etapa fica no histórico: voltar chama `fechar`. Se `fechar` retornar
 * false, o fechamento é cancelado (a etapa continua aberta).
 */
export function useVoltarFecha(aberto: boolean, fechar: () => boolean | void) {
  const fecharRef = useRef(fechar);
  fecharRef.current = fechar;
  useEffect(() => {
    if (!aberto) return;
    iniciar();
    const etapa: Etapa = { id: proximoId++, fechar: () => fecharRef.current(), url: location.href };
    pilha.push(etapa);
    enfileirar(() => empilharEntrada(etapa.id));
    return () => {
      const i = pilha.indexOf(etapa);
      if (i < 0) return; // já fechada pelo voltar
      pilha.splice(i, 1);
      // Fechou pelo X/código: consome a entrada — só se ainda estamos na mesma tela (se a rota
      // mudou com a janela aberta, voltar levaria de volta à tela anterior; a entrada fica
      // "morta" e é pulada pelo popstate acima).
      enfileirar(() => {
        if (location.href === etapa.url && history.state?.__etapa === etapa.id) return voltarUm();
      });
    };
  }, [aberto]);
}
