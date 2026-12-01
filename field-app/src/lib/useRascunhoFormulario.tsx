import { useEffect, useMemo, useRef, useState } from "react";
import { Cloud, FileClock, Smartphone, Trash2 } from "lucide-react";
import { useAuth } from "@/components/auth-context";
import { useOffline } from "@/components/offline-provider";
import {
  useAutoSalvar,
  melhorRascunho,
  listarRascunhosLocais,
  lerRascunhosNuvem,
  descartarRascunho,
  concluirRascunho,
  limparMarcadoresFoto,
  contemFotoDeOutroAparelho,
  idDispositivo,
  type Rascunho,
} from "@/lib/rascunhos";
import { IndicadorRascunho } from "@/components/IndicadorRascunho";
import { ActionSheet } from "../ui/primitives/ActionSheet";
import { ConfirmDialog } from "../ui/primitives/ConfirmDialog";
import { useToast } from "../ui/primitives/Toast";

// Rascunho com salvamento automático para os formulários do app (mesmo comportamento da OS):
// aparelho (IndexedDB, com fotos) + nuvem (sem fotos), reabre sozinho depois de recarregar,
// "Em preenchimento" com Continuar/Descartar, saída com opção de manter o rascunho.

type Opts<F> = {
  /** Tipo do formulário na tabela de rascunhos (ex.: "lavagem"). */
  tipo: string;
  form: F;
  setForm: (f: F | ((p: F) => F)) => void;
  aberto: boolean;
  setAberto: (v: boolean) => void;
  /** id do registro em edição (null = novo). */
  idRegistro?: string | null;
  /** Texto curto pro card "Em preenchimento" (ex.: placa). */
  rotulo: (f: F) => string;
  /** Completa o form restaurado com campos novos (rascunhos antigos). */
  normalizar?: (f: any) => F;
  /** Chaves do rascunho antigo (localStorage) pra migrar uma vez. */
  legado?: { draft: string; aberto?: string; ler?: (raw: any) => any };
  /** Contexto extra guardado junto (ex.: qual ficha estava aberta) e reaplicado ao restaurar. */
  extra?: () => any;
  aplicarExtra?: (extra: any) => void;
};

/** Mantém fotos que chegaram da câmera antes do rascunho carregar (página recarregada). */
function mesclarFotos(rascunho: any, atual: any): any {
  if (!atual || typeof atual !== "object") return rascunho;
  const r = { ...rascunho };
  for (const [k, v] of Object.entries(atual)) {
    if (typeof v === "string" && v.startsWith("data:") && v !== rascunho?.[k]) r[k] = v;
    else if (Array.isArray(v) && v.some((x) => typeof x === "string" && x.startsWith("data:"))) {
      const base: any[] = Array.isArray(rascunho?.[k]) ? rascunho[k] : [];
      r[k] = [...base, ...v.filter((x) => typeof x === "string" && x.startsWith("data:") && !base.includes(x))];
    }
  }
  return r;
}

export function useRascunhoFormulario<F>({ tipo, form, setForm, aberto, setAberto, idRegistro, rotulo, normalizar, legado, extra, aplicarExtra }: Opts<F>) {
  const { user, profile } = useAuth() as any;
  const userId: string | null = user?.id || profile?.id || null;
  const { isOnline } = useOffline();
  const toast = useToast();

  const novaChave = () => `nova:${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const [chave, setChave] = useState<string>(novaChave);
  const restauradoRef = useRef(false);
  const prontoRef = useRef(false);
  const originalRef = useRef<string>("");
  const [opcoesSaida, setOpcoesSaida] = useState(false);
  const [confirmarDescarte, setConfirmarDescarte] = useState(false);
  const [paraDescartar, setParaDescartar] = useState<Rascunho<any> | null>(null);
  const [rascunhos, setRascunhos] = useState<Rascunho<any>[]>([]);
  const ponteiro = `eunaman_rasc_aberto_${tipo}`;

  // Chave do formulário: edição = edit:<id>; novo = nova:<único> (definida ao abrir).
  const chaveAtual = idRegistro ? `edit:${idRegistro}` : chave;

  // "Sujo" = mudou desde que abriu (rascunho restaurado conta como sujo).
  useEffect(() => {
    if (aberto) originalRef.current = restauradoRef.current ? "" : JSON.stringify(form);
    restauradoRef.current = false;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aberto]);
  const sujo = aberto && JSON.stringify(form) !== originalRef.current;

  const extraAtual = extra ? extra() : undefined;
  const extraJson = JSON.stringify(extraAtual ?? null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const dados = useMemo(() => ({ form, idRegistro: idRegistro ?? null, rotulo: rotulo(form), extra: extraAtual }), [form, idRegistro, extraJson]);
  const { estado, ultimoSalvo, salvarAgora, protecao } = useAutoSalvar({
    userId, tipo, chave: chaveAtual, dados, ativo: aberto && prontoRef.current && sujo, online: isOnline, registroId: idRegistro ?? null,
    aberto,
    // Conflito resolvido / versão restaurada / alterações de outro aparelho: atualiza a tela.
    aplicar: (d: any) => {
      if (!d?.form) return;
      if (aplicarExtra && d.extra !== undefined) aplicarExtra(d.extra);
      setForm(normalizar ? normalizar(limparMarcadoresFoto(d.form)) : limparMarcadoresFoto(d.form));
    },
  });

  // Ponteiro síncrono "formulário aberto" — reabre depois de recarregar (câmera).
  useEffect(() => {
    if (!prontoRef.current) return;
    try {
      if (aberto) localStorage.setItem(ponteiro, JSON.stringify({ chave: chaveAtual }));
      else localStorage.removeItem(ponteiro);
    } catch {}
  }, [aberto, chaveAtual, ponteiro]);

  const recarregar = async () => {
    if (!userId) return;
    const locais = await listarRascunhosLocais<any>(userId, tipo);
    let nuvem: Rascunho<any>[] = [];
    if (isOnline) {
      try { nuvem = (await lerRascunhosNuvem<any>(tipo)).filter((r) => r.userId === userId); } catch {}
    }
    const porChave = new Map<string, Rascunho<any>>();
    for (const r of [...nuvem, ...locais]) {
      const a = porChave.get(r.chave);
      if (!a || r.atualizadoEm > a.atualizadoEm || (r.atualizadoEm === a.atualizadoEm && !r.daNuvem)) porChave.set(r.chave, r);
    }
    setRascunhos(Array.from(porChave.values()).sort((a, b) => b.atualizadoEm - a.atualizadoEm));
  };
  useEffect(() => {
    if (!aberto) void recarregar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aberto, userId, isOnline]);

  const aplicar = (r: Rascunho<any>) => {
    const bruto = limparMarcadoresFoto(r.dados?.form);
    const f = normalizar ? normalizar(bruto) : bruto;
    setChave(r.chave.startsWith("edit:") ? novaChave() : r.chave);
    restauradoRef.current = true;
    if (aplicarExtra) aplicarExtra(r.dados?.extra);
    setForm((atual: F) => mesclarFotos(f, atual));
    setAberto(true);
    if (r.daNuvem && contemFotoDeOutroAparelho(r.dados)) toast.show("Rascunho de outro aparelho: as fotos ficaram no aparelho onde foram tiradas.", "info");
  };

  // Ao montar: migra o rascunho antigo ou reabre o formulário que estava aberto.
  useEffect(() => {
    if (!userId) return;
    let ativo = true;
    (async () => {
      try {
        const antigo = legado ? localStorage.getItem(legado.draft) : null;
        const estavaAberto = legado?.aberto ? localStorage.getItem(legado.aberto) === "true" : !!antigo;
        if (antigo && estavaAberto) {
          const raw = JSON.parse(antigo);
          const f = legado?.ler ? legado.ler(raw) : raw;
          if (f && ativo) aplicar({ userId, tipo, chave: novaChave(), versao: 0, atualizadoEm: Date.now(), dados: { form: f }, dispositivo: idDispositivo(), statusSync: "local" });
        } else {
          const p = JSON.parse(localStorage.getItem(ponteiro) || "null");
          if (p?.chave) {
            const r = await melhorRascunho<any>(userId, tipo, p.chave, isOnline);
            if (r && ativo) aplicar(r);
          }
        }
        if (legado) {
          localStorage.removeItem(legado.draft);
          if (legado.aberto) localStorage.removeItem(legado.aberto);
        }
      } catch (e) {
        console.error(`Erro ao restaurar rascunho (${tipo}):`, e);
      } finally {
        prontoRef.current = true;
        void recarregar();
      }
    })();
    return () => { ativo = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  const descartarAtual = async () => {
    if (userId) await descartarRascunho(userId, tipo, chaveAtual, isOnline);
  };
  const concluirAtual = async () => {
    if (userId) await concluirRascunho(userId, tipo, chaveAtual, isOnline);
  };

  return {
    estado,
    /** Chamar ao abrir um formulário NOVO (gera chave nova; edição usa o id). */
    novo: () => setChave(novaChave()),
    /** Rascunho existente desta edição (pra continuar dele ao abrir a edição). */
    rascunhoDaEdicao: (id: string) => rascunhos.find((r) => r.chave === `edit:${id}`) || null,
    continuar: aplicar,
    /** Grava já (ex.: antes de abrir a câmera). */
    salvarAgora,
    /** onClose do BottomSheet: com alterações, pergunta (rascunho já está salvo). */
    fechar: (): boolean | void => {
      if (sujo) {
        void salvarAgora();
        setOpcoesSaida(true);
        return false;
      }
      setAberto(false);
    },
    /** Chamar depois de salvar com sucesso (apaga o rascunho). */
    concluir: concluirAtual,

    indicador: (
      <div className="flex items-center px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800">
        <IndicadorRascunho estado={sujo || protecao.statusSync === "conflito" ? estado : "ocioso"} ultimoSalvo={ultimoSalvo} online={isOnline} onTentarDeNovo={() => void salvarAgora()} protecao={protecao} />
      </div>
    ),

    cards:
      rascunhos.length > 0 ? (
        <div className="space-y-2">
          <p className="text-[11px] font-black uppercase tracking-wider text-amber-500">Em preenchimento ({rascunhos.length})</p>
          {rascunhos.map((r) => {
            const outro = r.daNuvem && r.dispositivo !== idDispositivo();
            const q = new Date(r.atualizadoEm);
            return (
              <div key={r.chave} className="rounded-2xl border border-amber-500/40 bg-amber-500/5 p-3.5 space-y-2.5">
                <div className="flex items-start gap-3">
                  <div className="p-2 rounded-xl bg-amber-500/15 text-amber-400 shrink-0"><FileClock size={18} /></div>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-black text-zinc-50 truncate">
                      {r.chave.startsWith("edit:") ? "Edição" : "Novo registro"} · {r.dados?.rotulo || "sem identificação"}
                    </p>
                    <p className="text-[11px] text-zinc-400">
                      salvo {q.toLocaleDateString("pt-BR")} às {q.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}
                    </p>
                    <p className="text-[10px] font-bold text-zinc-500 flex items-center gap-1 mt-0.5">
                      {outro ? <><Cloud size={11} /> De outro aparelho</> : <><Smartphone size={11} /> Neste aparelho{r.statusSync === "sincronizado" ? " · sincronizado" : r.statusSync === "conflito" ? " · alterado também em outro aparelho" : " · aguardando sincronização"}</>}
                    </p>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button type="button" onClick={() => aplicar(r)} className="rounded-xl bg-amber-600 active:bg-amber-700 text-xs font-black text-white" style={{ minHeight: 44 }}>Continuar</button>
                  <button type="button" onClick={() => setParaDescartar(r)} className="rounded-xl border border-zinc-800 bg-zinc-900 text-xs font-bold text-zinc-300" style={{ minHeight: 44 }}>Descartar</button>
                </div>
              </div>
            );
          })}
        </div>
      ) : null,

    dialogos: (
      <>
        <ActionSheet
          open={opcoesSaida}
          onClose={() => setOpcoesSaida(false)}
          title="Sair do formulário?"
          items={[
            { key: "manter", label: "Sair — o rascunho fica salvo", icon: FileClock, onSelect: () => { void salvarAgora(); setAberto(false); } },
            { key: "descartar", label: "Descartar o que foi preenchido", icon: Trash2, destructive: true, onSelect: () => setConfirmarDescarte(true) },
          ]}
        />
        <ConfirmDialog
          open={confirmarDescarte}
          onClose={() => setConfirmarDescarte(false)}
          onConfirm={async () => { await descartarAtual(); setAberto(false); }}
          title="Descartar o que foi preenchido?"
          description="O rascunho vai para a lixeira (Central de sincronização) e pode ser recuperado por 15 dias."
          confirmLabel="Descartar"
          cancelLabel="Continuar editando"
          destructive
        />
        <ConfirmDialog
          open={!!paraDescartar}
          onClose={() => setParaDescartar(null)}
          onConfirm={async () => {
            if (paraDescartar && userId) await descartarRascunho(userId, tipo, paraDescartar.chave, isOnline);
            setParaDescartar(null);
            void recarregar();
            toast.show("Rascunho descartado.", "success");
          }}
          title="Descartar este rascunho?"
          description="Ele vai para a lixeira (Central de sincronização) e pode ser recuperado por 15 dias."
          confirmLabel="Descartar"
          destructive
        />
      </>
    ),
  };
}
