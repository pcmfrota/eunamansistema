"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, Check, CloudOff, History, Image as ImageIcon, Loader2, RotateCcw, Smartphone, UploadCloud, X } from "lucide-react";
import { rotuloCampo, resumoValor, lerCampo, type Protecao, type VersaoRascunho } from "@/lib/rascunhos";

// Painel "Proteção do rascunho" (app de campo e site): situação no aparelho e na nuvem, fotos,
// versões anteriores e a tela de comparação quando o mesmo rascunho foi alterado em dois
// aparelhos. `tema-web` mantém a paleta original no app de campo (que remapeia o zinc).

function hora(ms: number | null | undefined) {
  if (!ms) return "";
  const d = new Date(ms);
  const hoje = new Date().toDateString() === d.toDateString();
  return `${hoje ? "hoje" : d.toLocaleDateString("pt-BR")} às ${d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`;
}

function emQuanto(ms: number) {
  const s = Math.max(0, Math.round((ms - Date.now()) / 1000));
  return s < 60 ? `${s}s` : `${Math.round(s / 60)} min`;
}

type Aba = "situacao" | "versoes" | "conflito";

export function PainelRascunho({ protecao, aberto, onFechar, abaInicial }: { protecao: Protecao; aberto: boolean; onFechar: () => void; abaInicial?: Aba }) {
  const [aba, setAba] = useState<Aba>(abaInicial || (protecao.conflito ? "conflito" : "situacao"));
  const fecharRef = useRef(onFechar);
  fecharRef.current = onFechar;

  useEffect(() => {
    if (aberto) setAba(abaInicial || (protecao.conflito ? "conflito" : "situacao"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aberto]);

  // Voltar do Android fecha este painel primeiro (app de campo).
  useEffect(() => {
    if (!aberto) return;
    const empilhar = (window as any).__eunamanEmpilharVoltar;
    return typeof empilhar === "function" ? empilhar(() => fecharRef.current(), 2) : undefined;
  }, [aberto]);

  if (!aberto) return null;
  const abas: { id: Aba; rotulo: string }[] = [
    ...(protecao.conflito ? [{ id: "conflito" as Aba, rotulo: "Conflito" }] : []),
    { id: "situacao", rotulo: "Situação" },
    { id: "versoes", rotulo: "Versões" },
  ];

  if (typeof document === "undefined") return null;
  // Portal: dentro de janelas com transform (BottomSheet), "fixed" ficaria preso à janela.
  return createPortal(
    <div className="tema-web fixed inset-0 z-[400] flex items-end sm:items-center justify-center" role="dialog" aria-modal="true" aria-label="Proteção do rascunho">
      <div className="absolute inset-0 bg-black/50" onClick={onFechar} />
      <div className="relative w-full sm:max-w-lg max-h-[88vh] flex flex-col rounded-t-2xl sm:rounded-2xl bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 shadow-2xl">
        <div className="flex items-center justify-between px-4 pt-4 pb-2">
          <h2 className="text-base font-black">Proteção do rascunho</h2>
          <button type="button" onClick={onFechar} className="p-2 -mr-2 rounded-full text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800" aria-label="Fechar">
            <X size={18} />
          </button>
        </div>
        <div className="flex gap-1 px-4 pb-2 border-b border-zinc-200 dark:border-zinc-800">
          {abas.map((a) => (
            <button
              key={a.id}
              type="button"
              onClick={() => setAba(a.id)}
              className={`px-3 py-2 rounded-lg text-xs font-bold ${aba === a.id ? (a.id === "conflito" ? "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300" : "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900") : "text-zinc-500"}`}
            >
              {a.rotulo}
            </button>
          ))}
        </div>
        <div className="overflow-y-auto px-4 py-3 pb-6">
          {aba === "situacao" && <Situacao p={protecao} />}
          {aba === "versoes" && <Versoes p={protecao} aoRestaurar={onFechar} />}
          {aba === "conflito" && protecao.conflito && <Comparacao p={protecao} aoResolver={onFechar} />}
          {aba === "conflito" && !protecao.conflito && <p className="text-sm text-emerald-700 dark:text-emerald-400 font-semibold">Conflito resolvido.</p>}
        </div>
      </div>
    </div>,
    document.body
  );
}

function Linha({ icone, titulo, texto, cor }: { icone: React.ReactNode; titulo: string; texto: React.ReactNode; cor?: string }) {
  return (
    <div className="flex gap-3 py-2.5">
      <div className={`mt-0.5 shrink-0 ${cor || "text-zinc-500"}`}>{icone}</div>
      <div className="min-w-0">
        <p className="text-sm font-bold">{titulo}</p>
        <div className="text-xs text-zinc-600 dark:text-zinc-400 mt-0.5">{texto}</div>
      </div>
    </div>
  );
}

function Situacao({ p }: { p: Protecao }) {
  const f = p.fotos;
  const nuvem =
    p.statusSync === "conflito"
      ? { icone: <AlertTriangle size={18} />, cor: "text-amber-600", texto: "Alterado também em outro aparelho — veja a aba Conflito. Nada foi sobrescrito." }
      : p.sincronizando
      ? { icone: <Loader2 size={18} className="animate-spin" />, cor: "text-zinc-500", texto: "Enviando agora…" }
      : p.statusSync === "sincronizado"
      ? { icone: <Check size={18} />, cor: "text-emerald-600", texto: `Sincronizado ${hora(p.sincronizadoEm)}.` }
      : !p.online
      ? { icone: <CloudOff size={18} />, cor: "text-amber-600", texto: "Sem internet. Será enviado sozinho quando a conexão voltar." }
      : p.statusSync === "erro"
      ? {
          icone: <UploadCloud size={18} />,
          cor: "text-amber-600",
          texto: `Não foi possível enviar ainda${p.proximaTentativa ? ` — nova tentativa em ${emQuanto(p.proximaTentativa)}` : ""}.${p.ultimoErro ? ` (${p.ultimoErro})` : ""}`,
        }
      : p.statusSync == null
      ? { icone: <Smartphone size={18} />, cor: "text-zinc-500", texto: "Ainda não há alterações para enviar." }
      : { icone: <UploadCloud size={18} />, cor: "text-amber-600", texto: "Na fila de envio." };

  return (
    <div className="divide-y divide-zinc-100 dark:divide-zinc-800">
      <Linha
        icone={<Smartphone size={18} />}
        cor="text-emerald-600"
        titulo="Neste aparelho"
        texto={p.statusSync ? "Gravado com confirmação. Continua salvo mesmo se o app fechar, a página recarregar ou o celular reiniciar." : "O salvamento automático começa ao preencher."}
      />
      <Linha icone={nuvem.icone} cor={nuvem.cor} titulo="Nuvem (outros aparelhos)" texto={nuvem.texto} />
      <Linha
        icone={<ImageIcon size={18} />}
        cor={f.falhas ? "text-red-600" : f.pendentes || f.enviando ? "text-amber-600" : "text-emerald-600"}
        titulo="Fotos"
        texto={
          f.total === 0 ? (
            "Nenhuma foto neste rascunho."
          ) : (
            <>
              {f.total - f.pendentes - f.enviando - f.falhas} de {f.total} enviada{f.total > 1 ? "s" : ""}
              {f.enviando ? ` · ${f.enviando} enviando` : ""}
              {f.pendentes ? ` · ${f.pendentes} aguardando envio (guardada${f.pendentes > 1 ? "s" : ""} no aparelho)` : ""}
              {f.falhas ? ` · ${f.falhas} com falha no envio (continua${f.falhas > 1 ? "m" : ""} no aparelho)` : ""}
              {f.erros.length > 0 && <span className="block mt-1 text-red-600 dark:text-red-400">{f.erros.join(" · ")}</span>}
            </>
          )
        }
      />
      {(p.statusSync === "erro" || f.falhas > 0 || p.statusSync === "pendente") && p.online && (
        <div className="pt-3">
          <button type="button" onClick={p.tentarAgora} className="w-full rounded-xl bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900 text-sm font-bold py-3">
            Enviar agora
          </button>
        </div>
      )}
    </div>
  );
}

function Versoes({ p, aoRestaurar }: { p: Protecao; aoRestaurar: () => void }) {
  const [lista, setLista] = useState<VersaoRascunho[] | null>(null);
  const [confirmar, setConfirmar] = useState<VersaoRascunho | null>(null);
  const [restaurando, setRestaurando] = useState(false);
  useEffect(() => {
    let ativo = true;
    p.versoes().then((v) => ativo && setLista(v)).catch(() => ativo && setLista([]));
    return () => { ativo = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!lista) return <p className="text-sm text-zinc-500 flex items-center gap-2"><Loader2 size={14} className="animate-spin" /> Carregando versões…</p>;
  if (!lista.length) return <p className="text-sm text-zinc-500">Ainda não há versões anteriores. Elas são guardadas a cada minuto de edição e antes de qualquer substituição.</p>;

  return (
    <div className="space-y-2">
      <p className="text-xs text-zinc-500">Restaurar substitui o que está preenchido; a versão atual fica guardada aqui antes.</p>
      {lista.map((v) => (
        <div key={v.id} className="rounded-xl border border-zinc-200 dark:border-zinc-800 p-3">
          <div className="flex items-start gap-3">
            <History size={16} className="mt-0.5 text-zinc-500 shrink-0" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-bold">{hora(v.em)}</p>
              <p className="text-[11px] text-zinc-500">{v.fonte === "aparelho" ? "Neste aparelho" : "Servidor"} · {v.rotulo}</p>
              <p className="text-[11px] text-zinc-600 dark:text-zinc-400 mt-1 line-clamp-2">{resumoDados(v.dados)}</p>
            </div>
            {confirmar?.id !== v.id && (
              <button type="button" onClick={() => setConfirmar(v)} className="shrink-0 flex items-center gap-1 rounded-lg border border-zinc-300 dark:border-zinc-700 px-2.5 py-1.5 text-xs font-bold">
                <RotateCcw size={12} /> Restaurar
              </button>
            )}
          </div>
          {confirmar?.id === v.id && (
            <div className="mt-3 rounded-lg bg-amber-50 dark:bg-amber-900/30 p-3">
              <p className="text-xs font-semibold text-amber-900 dark:text-amber-200">Substituir o que está preenchido por esta versão?</p>
              <div className="grid grid-cols-2 gap-2 mt-2">
                <button type="button" onClick={() => setConfirmar(null)} className="rounded-lg border border-zinc-300 dark:border-zinc-700 py-2 text-xs font-bold">Cancelar</button>
                <button
                  type="button"
                  disabled={restaurando}
                  onClick={async () => {
                    setRestaurando(true);
                    try { await p.restaurar(v); aoRestaurar(); } finally { setRestaurando(false); }
                  }}
                  className="rounded-lg bg-amber-600 text-white py-2 text-xs font-black disabled:opacity-60"
                >
                  {restaurando ? "Restaurando…" : "Restaurar"}
                </button>
              </div>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

function resumoDados(d: any): string {
  const f = d?.form || d || {};
  const partes: string[] = [];
  for (const k of ["placa", "horimetro", "km", "descricoes_atividade", "observacoes", "motivo"]) {
    if (f[k] != null && f[k] !== "" && !(Array.isArray(f[k]) && !f[k].length)) partes.push(`${rotuloCampo(k)}: ${resumoValor(f[k])}`);
  }
  if (!partes.length) {
    for (const [k, v] of Object.entries(f).slice(0, 4)) if (v != null && v !== "" && typeof v !== "object") partes.push(`${rotuloCampo(k)}: ${resumoValor(v)}`);
  }
  return partes.join(" · ") || "(sem campos preenchidos)";
}

function Comparacao({ p, aoResolver }: { p: Protecao; aoResolver: () => void }) {
  const c = p.conflito!;
  const [local, setLocal] = useState<any>(null);
  const [escolhas, setEscolhas] = useState<Record<string, "local" | "remoto">>({});
  const [salvando, setSalvando] = useState(false);
  useEffect(() => {
    let ativo = true;
    p.dadosAtuais().then((d) => ativo && setLocal(d));
    return () => { ativo = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [c.detectadoEm]);

  const resolver = async (modo: Parameters<Protecao["resolver"]>[0]) => {
    setSalvando(true);
    try { await p.resolver(modo); aoResolver(); } finally { setSalvando(false); }
  };

  return (
    <div className="space-y-3">
      <div className="rounded-xl bg-amber-50 dark:bg-amber-900/30 p-3 text-xs text-amber-900 dark:text-amber-200">
        <p className="font-black text-sm mb-1">Este rascunho foi alterado em outro aparelho</p>
        As duas versões estão guardadas — nada foi sobrescrito. Escolha o que manter em cada campo abaixo.
        {c.atualizadoEm ? <span className="block mt-1">Outro aparelho: {hora(c.atualizadoEm)}.</span> : null}
        {c.doServidor.length > 0 && <span className="block mt-1">{c.doServidor.length} campo(s) alterado(s) só no outro aparelho entram automaticamente.</span>}
      </div>

      {c.campos.map((campo) => {
        const esc = escolhas[campo] || "local";
        const opc = (lado: "local" | "remoto", titulo: string, valor: any) => (
          <button
            type="button"
            onClick={() => setEscolhas((e) => ({ ...e, [campo]: lado }))}
            className={`text-left rounded-xl border-2 p-2.5 ${esc === lado ? "border-amber-500 bg-amber-50 dark:bg-amber-900/20" : "border-zinc-200 dark:border-zinc-800"}`}
          >
            <p className="text-[10px] font-black uppercase tracking-wide text-zinc-500 flex items-center gap-1">
              {esc === lado && <Check size={11} className="text-amber-600" />} {titulo}
            </p>
            <p className="text-xs font-semibold mt-1 break-words">{resumoValor(valor)}</p>
          </button>
        );
        return (
          <div key={campo}>
            <p className="text-xs font-black mb-1.5">{rotuloCampo(campo)}</p>
            <div className="grid grid-cols-2 gap-2">
              {opc("local", "Este aparelho", local ? lerCampo(local, campo) : "…")}
              {opc("remoto", "Outro aparelho", lerCampo(c.dados, campo))}
            </div>
          </div>
        );
      })}

      <div className="space-y-2 pt-2">
        <button type="button" disabled={salvando} onClick={() => resolver(Object.fromEntries(c.campos.map((k) => [k, escolhas[k] || "local"])))} className="w-full rounded-xl bg-amber-600 text-white text-sm font-black py-3 disabled:opacity-60">
          {salvando ? "Aplicando…" : "Aplicar escolhas"}
        </button>
        <div className="grid grid-cols-2 gap-2">
          <button type="button" disabled={salvando} onClick={() => resolver("este")} className="rounded-xl border border-zinc-300 dark:border-zinc-700 text-xs font-bold py-2.5">Tudo deste aparelho</button>
          <button type="button" disabled={salvando} onClick={() => resolver("outro")} className="rounded-xl border border-zinc-300 dark:border-zinc-700 text-xs font-bold py-2.5">Tudo do outro aparelho</button>
        </div>
        <p className="text-[11px] text-zinc-500">A versão não escolhida fica no histórico (aba Versões) e pode ser recuperada.</p>
      </div>
    </div>
  );
}
