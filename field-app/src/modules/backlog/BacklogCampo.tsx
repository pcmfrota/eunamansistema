// Backlog de campo — a tela simples dos mecânicos (e uma aba a mais pro PCM/gestão).
//
// Mecânico: vê os backlogs por placa e módulo e LANÇA uma pendência com o mínimo: data, placa,
// descrição, criticidade e fotos de evidência. Origem CEMMEC automática e o mecânico que lançou
// vem do cadastro de colaboradores (sugere o usuário logado); dá pra pedir exclusão ao admin. O registro sai marcado como "a completar" (complemento_pendente) e aparece pro
// PCM/gestão, que preenche o resto no formulário completo (BacklogModal) — ao salvar lá, a marca
// sai. Depois de lançar abre a Ficha de Backlog (lib/fichaBacklog.ts) pra baixar/compartilhar.
//
// Offline primeiro: rascunho protegido (useRascunhoFormulario), fotos na fila de envio
// (lib/fotosEnvio.ts) e o registro na fila de sincronização quando sem internet.
import React, { useEffect, useMemo, useState } from "react";
import { AlertTriangle, ClipboardList, FileText, Pencil, Plus, RefreshCcw, Search, Trash2, Zap } from "lucide-react";
import { useAuth } from "@/components/auth-context";
import { useOffline } from "@/components/offline-provider";
import { localDb } from "@/lib/offline-db";
import { SearchableSelect } from "@/components/SearchableSelect";
import FichaPreviewModal from "@/components/FichaPreviewModal";
import { salvarOuCompartilharBlob } from "@/lib/pdf-share";
import { guardarFotoParaEnvio, resolverFotoParaFicha, useSituacaoFoto } from "@/lib/fotosEnvio";
import { htmlFichaBacklog, gerarBlobFichaBacklog, numeroBacklog, type BacklogParaFicha } from "@/lib/fichaBacklog";
import { cn } from "@/lib/utils";
import { getBacklog, getSolicitacoesExclusaoBacklog, upsertBacklogItem } from "./actions";
import BacklogSolicitarExclusaoModal from "./BacklogSolicitarExclusaoModal";
import { rotuloColaborador } from "@/lib/colaboradores";
import { encolherFotoBase64 } from "../os/pdfFichaOS";
import { useNativeCamera, compressPhoto } from "../../lib/nativeCamera";
import { useRascunhoFormulario } from "../../lib/useRascunhoFormulario";
import { BottomSheet } from "../../ui/primitives/BottomSheet";
import { Card } from "../../ui/primitives/ListRow";
import { Fab } from "../../ui/primitives/Fab";
import { useToast } from "../../ui/primitives/Toast";
import { CHAVE_ABRIR_BACKLOG } from "../../ui/primitives/OfflineSyncSheet";
import { FotosEvidencia, FotoExpandidaOverlay } from "../../ui/primitives/FotosEvidencia";

/** Origem dos lançamentos feitos pelo mecânico de campo (mesma grafia já usada no backlog). */
export const ORIGEM_MECANICO = "CEMMEC";
const MAX_FOTOS = 4;

type Placa = { id: string; placa: string; modulo: string | null; area?: string | null };
type Colaborador = { id: string; nome: string; matricula?: string | null; status?: string | null };

const agoraLocal = () => {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};

const FORM_VAZIO = { data_evidencia: "", frota: "", criticidade: "B", descricao: "", evidencia_imagens: [] as string[], colaborador_id: "" };
type FormCampo = typeof FORM_VAZIO;

// UUID v4 com crypto.getRandomValues (randomUUID não existe em todo WebView/file://). O id é
// gerado no aparelho: o mesmo lançamento reenviado pela fila offline não vira duplicado.
function novoUuid(): string {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

const normalizar = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toUpperCase();

const fmtData = (v?: string | null) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(String(v || ""));
  if (!m) return "—";
  return `${m[3]}/${m[2]}/${m[1]}${m[4] ? ` ${m[4]}:${m[5]}` : ""}`;
};

const statusDe = (i: any) => String(i.status || "PENDENTE").toUpperCase();
const ehPendente = (i: any) => !/^(ENCERRAD|CONCLU)/.test(statusDe(i));

function MiniFoto({ src }: { src: string }) {
  const s = useSituacaoFoto(src);
  return <img src={s.exibir || src} alt="" className="w-11 h-11 rounded-lg object-cover border border-zinc-800 shrink-0" />;
}

// ── Ficha de Backlog: pré-visualização + Baixar / Compartilhar / Fechar ─────────
function FichaBacklogViewer({ item, onClose }: { item: BacklogParaFicha; onClose: () => void }) {
  const [ficha, setFicha] = useState<BacklogParaFicha | null>(null);
  const [alta, setAlta] = useState<Map<string, string>>(new Map());
  const [ocupado, setOcupado] = useState<string | null>("Preparando a ficha...");
  const blobRef = React.useRef<Promise<Blob> | null>(null);

  useEffect(() => {
    let ativo = true;
    (async () => {
      const mapa = new Map<string, string>();
      const fotos = await Promise.all(
        (item.evidencia_imagens || []).filter(Boolean).map(async (f) => {
          const original = (await resolverFotoParaFicha(f)) || f;
          const pequena = await encolherFotoBase64(original);
          if (pequena !== original) mapa.set(pequena, original);
          return pequena;
        })
      );
      if (!ativo) return;
      const pronta = { ...item, evidencia_imagens: fotos };
      setAlta(mapa);
      setFicha(pronta);
      setOcupado(null);
      // Já deixa o PDF sendo gerado em segundo plano (Baixar/Compartilhar ficam instantâneos).
      blobRef.current = gerarBlobFichaBacklog(pronta);
      blobRef.current.catch(() => { blobRef.current = null; });
    })();
    return () => { ativo = false; };
  }, [item]);

  const nomeArquivo = `Backlog_${(item.frota || "").replace(/\W+/g, "")}_${numeroBacklog(item)}.pdf`;
  const exportar = async (modo: "download" | "share") => {
    if (!ficha) return;
    setOcupado(modo === "share" ? "Preparando para compartilhar..." : "Gerando PDF...");
    try {
      const blob = await (blobRef.current || (blobRef.current = gerarBlobFichaBacklog(ficha)));
      await salvarOuCompartilharBlob(blob, nomeArquivo, `Backlog ${item.frota || ""}`, `Ficha de Backlog — ${item.frota || ""}: ${item.descricao || ""}`, modo);
    } catch (e: any) {
      alert("Erro ao gerar o PDF do backlog: " + (e?.message || String(e)));
    } finally {
      setOcupado(null);
    }
  };

  return (
    <>
      {ficha && (
        <FichaPreviewModal
          html={htmlFichaBacklog(ficha)}
          resolverImagemAmpliada={(src) => alta.get(src) || src}
          onClose={onClose}
          onDownload={() => exportar("download")}
          onShare={() => exportar("share")}
        />
      )}
      {ocupado && (
        <div className="fixed inset-0 z-[300] bg-black/60 flex items-center justify-center">
          <div className="px-5 py-4 rounded-2xl bg-zinc-900 border border-zinc-700 text-sm font-bold text-zinc-100 flex items-center gap-3">
            <RefreshCcw size={16} className="animate-spin text-indigo-400" /> {ocupado}
          </div>
        </div>
      )}
    </>
  );
}

// ── Tela ─────────────────────────────────────────────────────────────────────
export default function BacklogCampo({
  placas,
  colaboradores,
  modoGestao = false,
  onCompletar,
  itens: itensExternos,
}: {
  placas: Placa[];
  colaboradores: Colaborador[];
  /** PCM/gestão: mostra "A completar" com o botão de completar no formulário completo. */
  modoGestao?: boolean;
  onCompletar?: (item: any) => void;
  /** Lista já carregada pela tela de backlog (modo gestão) — fica sempre igual à dela. */
  itens?: any[];
}) {
  const { profile, user } = useAuth() as any;
  const { isOnline } = useOffline();
  const toast = useToast();
  const userId: string | null = user?.id || profile?.id || null;

  const [itemsProprios, setItems] = useState<any[]>([]);
  const items = itensExternos ?? itemsProprios;
  const [atualizando, setAtualizando] = useState(false);
  const [modulo, setModulo] = useState("");
  const [busca, setBusca] = useState("");
  const [soPendentes, setSoPendentes] = useState(true);
  const [fichaItem, setFichaItem] = useState<any | null>(null);
  // Exclusão: o mecânico só solicita; o admin aprova na aba "Exclusões" (mesmo fluxo do backlog).
  const [pedirExclusao, setPedirExclusao] = useState<any | null>(null);
  const [exclusaoPendente, setExclusaoPendente] = useState<Set<string>>(new Set());
  const carregarExclusoes = async () => {
    try {
      const res: any = await getSolicitacoesExclusaoBacklog();
      if (!res?.error && Array.isArray(res?.data)) {
        setExclusaoPendente(new Set(res.data.filter((r: any) => r.status === "PENDENTE").map((r: any) => String(r.backlog_id))));
      }
    } catch (e) { console.warn("[BacklogCampo] exclusões:", e); }
  };

  // ── dados (aparelho primeiro; servidor quando houver internet) ──
  const lerLocal = async () => {
    try {
      const d = await localDb.getAll<any>("backlog");
      d.sort((a, b) => String(b.data_evidencia || "").localeCompare(String(a.data_evidencia || "")));
      setItems(d);
    } catch (e) { console.warn("[BacklogCampo] local:", e); }
  };
  const atualizar = async () => {
    await lerLocal();
    if (!isOnline) return;
    setAtualizando(true);
    try {
      const res: any = await getBacklog(5000);
      if (!res?.error && Array.isArray(res?.data)) {
        // Mantém os lançados neste aparelho que ainda estão na fila de sincronização.
        const locais = (await localDb.getAll<any>("backlog").catch(() => [])).filter((x: any) => x._isPendingSync);
        const ids = new Set(res.data.map((x: any) => String(x.id)));
        const juntos = [...locais.filter((x: any) => !ids.has(String(x.id))), ...res.data];
        juntos.sort((a, b) => String(b.data_evidencia || "").localeCompare(String(a.data_evidencia || "")));
        setItems(juntos);
        await localDb.saveMany("backlog", res.data).catch(() => undefined);
      }
      await carregarExclusoes();
    } finally {
      setAtualizando(false);
    }
  };
  useEffect(() => { void atualizar(); }, [isOnline]);
  useEffect(() => {
    const f = () => void lerLocal();
    window.addEventListener("offline-db-updated-backlog", f);
    window.addEventListener("offline-sync-completed", f);
    return () => {
      window.removeEventListener("offline-db-updated-backlog", f);
      window.removeEventListener("offline-sync-completed", f);
    };
  }, []);

  // Toque numa notificação de backlog (App.tsx → useNavegarNotificacao): abre a ficha do
  // item assim que ele estiver na lista (pode chegar só depois do refresh do servidor).
  const [pedidoAbrir, setPedidoAbrir] = useState<string | null>(() => {
    try { return sessionStorage.getItem(CHAVE_ABRIR_BACKLOG); } catch { return null; }
  });
  useEffect(() => {
    const aoAbrir = (e: Event) => {
      if (!String((e as CustomEvent).detail || "").startsWith("/backlog?")) return;
      try { setPedidoAbrir(sessionStorage.getItem(CHAVE_ABRIR_BACKLOG)); } catch {}
    };
    window.addEventListener("eunaman:abrir-registro", aoAbrir);
    return () => window.removeEventListener("eunaman:abrir-registro", aoAbrir);
  }, []);
  useEffect(() => {
    if (!pedidoAbrir) return;
    const alvo = items.find((i) => String(i.id) === pedidoAbrir);
    if (!alvo) return;
    setFichaItem(alvo);
    setPedidoAbrir(null);
    try { sessionStorage.removeItem(CHAVE_ABRIR_BACKLOG); } catch {}
  }, [pedidoAbrir, items]);

  // ── filtros / agrupamento por placa ──
  const placaPorNome = useMemo(() => new Map(placas.map((p) => [String(p.placa).toUpperCase(), p])), [placas]);
  const moduloDe = (i: any) => i.modulo || placaPorNome.get(String(i.frota || "").toUpperCase())?.modulo || "";
  const modulos = useMemo(() => {
    const s = new Set<string>();
    placas.forEach((p) => p.modulo && s.add(p.modulo));
    items.forEach((i) => { const m = moduloDe(i); if (m) s.add(m); });
    return Array.from(s).sort();
  }, [placas, items]);

  const filtrados = useMemo(() => {
    const b = normalizar(busca);
    return items.filter((i) => {
      if (soPendentes && !ehPendente(i)) return false;
      if (modulo && moduloDe(i) !== modulo) return false;
      if (b && !normalizar(String(i.frota || "")).includes(b) && !normalizar(String(i.descricao || "")).includes(b)) return false;
      return true;
    });
  }, [items, busca, modulo, soPendentes, placaPorNome]);

  const grupos = useMemo(() => {
    const m = new Map<string, any[]>();
    filtrados.forEach((i) => {
      const k = String(i.frota || "SEM PLACA").toUpperCase();
      if (!m.has(k)) m.set(k, []);
      m.get(k)!.push(i);
    });
    return Array.from(m.entries())
      .map(([placa, lista]) => ({ placa, lista, modulo: moduloDe(lista[0]), criticos: lista.filter((x) => String(x.criticidade).toUpperCase() === "A" && ehPendente(x)).length }))
      .sort((a, b) => b.criticos - a.criticos || b.lista.length - a.lista.length || a.placa.localeCompare(b.placa));
  }, [filtrados]);

  const aCompletar = useMemo(() => items.filter((i) => i.complemento_pendente === true), [items]);

  // ── lançamento ──
  const [sheetOpen, setSheetOpen] = useState(false);
  const [form, setForm] = useState<FormCampo>(FORM_VAZIO);
  const [salvando, setSalvando] = useState(false);
  const [fotoProcessando, setFotoProcessando] = useState(false);
  const [fotoExpandida, setFotoExpandida] = useState<string | null>(null);

  const rascunho = useRascunhoFormulario({
    tipo: "backlog_campo",
    form,
    setForm: setForm as any,
    aberto: sheetOpen,
    setAberto: setSheetOpen,
    idRegistro: null,
    rotulo: (f: FormCampo) => f.frota || "",
    normalizar: (f: any) => ({ ...FORM_VAZIO, ...f, evidencia_imagens: Array.isArray(f?.evidencia_imagens) ? f.evidencia_imagens : [] }),
  });

  const { openCamera } = useNativeCamera("eunaman_backlog_campo_foto", (_campo, dataUrl) => {
    setForm((p) => (p.evidencia_imagens.length >= MAX_FOTOS ? p : { ...p, evidencia_imagens: [...p.evidencia_imagens, dataUrl] }));
  });
  const restantes = MAX_FOTOS - form.evidencia_imagens.length;

  const adicionarArquivo = async (file: File) => {
    if (restantes <= 0) return;
    setFotoProcessando(true);
    try {
      const dataUrl = await new Promise<string>((ok, erro) => {
        const r = new FileReader();
        r.onload = () => ok(String(r.result));
        r.onerror = () => erro(r.error);
        r.readAsDataURL(file);
      });
      const comp = await compressPhoto(dataUrl);
      setForm((p) => (p.evidencia_imagens.length >= MAX_FOTOS ? p : { ...p, evidencia_imagens: [...p.evidencia_imagens, comp] }));
    } catch (e) {
      console.error("[BacklogCampo] foto:", e);
      toast.show("Não foi possível usar essa foto.", "error");
    } finally {
      setFotoProcessando(false);
    }
  };

  const abrirLancamento = () => {
    rascunho.novo();
    setForm({ ...FORM_VAZIO, data_evidencia: agoraLocal(), colaborador_id: mecanicoDoUsuario() });
    setSheetOpen(true);
  };

  // Mecânicos ativos do cadastro (colaboradores tipo MECÂNICO), pra registrar quem lançou.
  const mecanicosAtivos = useMemo(
    () =>
      colaboradores
        .filter((c) => c.nome?.trim() && (!c.status || normalizar(c.status) === "ATIVO"))
        .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR")),
    [colaboradores]
  );
  const opcoesMecanicos = useMemo(
    () => mecanicosAtivos.map((c) => ({ value: c.id, label: rotuloColaborador({ nome: c.nome, matricula: c.matricula }) })),
    [mecanicosAtivos]
  );
  // Sugestão: o mecânico do cadastro com o mesmo nome do usuário logado.
  const mecanicoDoUsuario = (): string => {
    const nome = String(profile?.full_name || "").trim();
    if (!nome) return "";
    const alvo = normalizar(nome);
    const exato = mecanicosAtivos.find((c) => normalizar(c.nome) === alvo);
    if (exato) return exato.id;
    // Nome abreviado no perfil ("Aldy Aguiar" x "ALDY DE JESUS AGUIAR JUNIOR"):
    // todas as palavras do usuário no nome do cadastro, e só vale se um único bater.
    const toks = alvo.split(/\s+/).filter(Boolean);
    if (toks.length < 2) return "";
    const cand = mecanicosAtivos.filter((c) => {
      const n = normalizar(c.nome).split(/\s+/);
      return toks.every((t) => n.includes(t));
    });
    return cand.length === 1 ? cand[0].id : "";
  };
  const nomeColaborador = (): string => {
    const escolhido = colaboradores.find((c) => c.id === form.colaborador_id);
    if (escolhido) return escolhido.nome.trim();
    const nome = String(profile?.full_name || "").trim();
    if (!nome) return "";
    const alvo = normalizar(nome);
    const achado = colaboradores.find((c) => normalizar(c.nome) === alvo);
    return achado?.nome || nome;
  };

  const salvar = async () => {
    if (!form.data_evidencia) { toast.show("Informe a data.", "error"); return; }
    if (!form.frota) { toast.show("Selecione a placa.", "error"); return; }
    if (mecanicosAtivos.length && !form.colaborador_id) { toast.show("Selecione o mecânico que está lançando.", "error"); return; }
    if (!form.descricao.trim()) { toast.show("Descreva a pendência.", "error"); return; }
    if (!form.evidencia_imagens.length) { toast.show("Tire pelo menos uma foto de evidência.", "error"); return; }
    setSalvando(true);
    try {
      const pl = placaPorNome.get(form.frota.toUpperCase());
      const id = novoUuid();
      const fotos: string[] = [];
      for (let i = 0; i < form.evidencia_imagens.length; i++) {
        fotos.push(await guardarFotoParaEnvio(form.evidencia_imagens[i], { modulo: "backlog", placa: form.frota, campo: `Evidência ${i + 1}`, registro: "Backlog", usuarioId: userId }));
      }
      const item = {
        id,
        data_evidencia: form.data_evidencia,
        frota: form.frota,
        modulo: pl?.modulo || "",
        campo_base: pl?.area || "",
        descricao: form.descricao.trim(),
        criticidade: form.criticidade,
        origem: ORIGEM_MECANICO,
        colaborador: nomeColaborador(),
        status: "PENDENTE",
        evidencia_imagens: fotos,
        complemento_pendente: true,
        lancado_por: userId,
      };
      let salvo: any = null;
      if (isOnline) {
        try {
          const res: any = await upsertBacklogItem(item);
          if (!res?.error) salvo = (Array.isArray(res.data) ? res.data[0] : res.data) || item;
        } catch (e) {
          console.warn("[BacklogCampo] online falhou, vai pela fila:", e);
        }
      }
      if (salvo) {
        await localDb.put("backlog", salvo).catch(() => undefined);
        toast.show("Backlog lançado!", "success");
      } else {
        salvo = { ...item, _isPendingSync: true };
        await localDb.put("backlog", salvo);
        await localDb.addToQueue("backlog", "create", item);
        window.dispatchEvent(new CustomEvent("offline-db-updated-sync_queue"));
        toast.show("Backlog salvo no celular — envia quando a internet voltar.", "success");
      }
      window.dispatchEvent(new CustomEvent("offline-db-updated-backlog"));
      await rascunho.concluir();
      setSheetOpen(false);
      setFichaItem(salvo);
    } catch (e: any) {
      console.error("[BacklogCampo] salvar:", e);
      toast.show("Erro ao salvar: " + (e?.message || String(e)), "error");
    } finally {
      setSalvando(false);
    }
  };

  const opcoesPlacas = useMemo(
    () => placas.map((p) => ({ value: p.placa, label: `${p.placa}${p.modulo ? ` · ${p.modulo}` : ""}` })).sort((a, b) => a.label.localeCompare(b.label)),
    [placas]
  );
  const placaSel = placaPorNome.get(form.frota.toUpperCase());

  const inputCls = "w-full px-3 py-3 bg-zinc-900 border border-zinc-800 rounded-xl text-sm font-bold text-zinc-100 outline-none focus:ring-2 focus:ring-indigo-500";
  const labelCls = "block text-[10px] font-black uppercase tracking-widest text-zinc-400 mb-1.5";

  const CardItem = ({ i }: { i: any }) => {
    const critico = String(i.criticidade).toUpperCase() === "A";
    const fotos: string[] = (i.evidencia_imagens || []).filter(Boolean);
    return (
      <div className="p-3 rounded-xl bg-zinc-950 border border-zinc-800 space-y-2">
        <button type="button" onClick={() => setFichaItem(i)} className="w-full flex items-start gap-2.5 text-left">
          <span className={cn("shrink-0 mt-0.5 w-6 h-6 rounded-lg flex items-center justify-center text-[11px] font-black", critico ? "bg-red-600 text-white" : "bg-sky-700 text-white")}>
            {critico ? "A" : "B"}
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-[13px] font-bold text-zinc-100 leading-snug line-clamp-3">{i.descricao || "—"}</p>
            <p className="text-[11px] font-semibold text-zinc-500 mt-1">
              {fmtData(i.data_evidencia)} · {i.origem || "—"} · {statusDe(i)}
              {i.colaborador ? ` · ${i.colaborador}` : ""}
            </p>
            <div className="flex flex-wrap gap-1 mt-1">
              {i.complemento_pendente && <span className="px-1.5 py-0.5 rounded-md bg-amber-500/15 text-amber-400 text-[10px] font-black">A completar (PCM)</span>}
              {i._isPendingSync && <span className="px-1.5 py-0.5 rounded-md bg-zinc-800 text-zinc-300 text-[10px] font-black">No celular · aguardando envio</span>}
              {exclusaoPendente.has(String(i.id)) && <span className="px-1.5 py-0.5 rounded-md bg-red-500/15 text-red-400 text-[10px] font-black">Exclusão solicitada · aguardando admin</span>}
            </div>
          </div>
          {fotos[0] && <MiniFoto src={fotos[0]} />}
        </button>
        <div className="flex gap-2">
          <button type="button" onClick={() => setFichaItem(i)} className="flex-1 flex items-center justify-center gap-1.5 py-2 rounded-lg bg-zinc-800 text-[11px] font-black text-zinc-200">
            <FileText size={13} /> Ficha / compartilhar
          </button>
          {!modoGestao && !i._isPendingSync && !exclusaoPendente.has(String(i.id)) && (
            <button
              type="button"
              onClick={() => {
                if (!isOnline) { toast.show("Conecte-se à internet para solicitar a exclusão.", "error"); return; }
                setPedirExclusao(i);
              }}
              className="flex-1 flex items-center justify-center gap-1.5 py-2 rounded-lg bg-red-500/10 border border-red-500/30 text-[11px] font-black text-red-400"
            >
              <Trash2 size={13} /> Solicitar exclusão
            </button>
          )}
          {modoGestao && onCompletar && (
            <button type="button" onClick={() => onCompletar(i)} className="flex-1 flex items-center justify-center gap-1.5 py-2 rounded-lg bg-indigo-600 text-[11px] font-black text-white">
              <Pencil size={13} /> {i.complemento_pendente ? "Completar" : "Editar"}
            </button>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className={cn("space-y-4", modoGestao ? "" : "p-4 pb-28")}>
      {!modoGestao && (
        <Card className="p-4 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[10px] font-black text-zinc-500 uppercase tracking-widest flex items-center gap-1.5">
              <ClipboardList size={12} className="text-indigo-500" /> Backlog de campo
            </p>
            <p className="text-[11px] font-bold text-zinc-300 mt-1">Pendências por placa e módulo</p>
          </div>
          <button
            onClick={() => void atualizar()}
            disabled={atualizando}
            aria-label="Atualizar"
            className="flex items-center justify-center rounded-xl text-zinc-400 active:bg-zinc-800 disabled:opacity-40"
            style={{ minWidth: "var(--tap-min)", minHeight: "var(--tap-min)" }}
          >
            <RefreshCcw size={18} className={atualizando ? "animate-spin" : ""} />
          </button>
        </Card>
      )}

      {!modoGestao && rascunho.cards}

      {modoGestao && (
        <section className="space-y-2">
          <h3 className="text-[11px] font-black uppercase tracking-wider text-amber-500 flex items-center gap-1.5">
            <AlertTriangle size={13} /> Lançados pelos mecânicos · a completar ({aCompletar.length})
          </h3>
          {aCompletar.length === 0 ? (
            <p className="text-[11px] font-semibold text-zinc-500">Nenhum lançamento aguardando complemento.</p>
          ) : (
            aCompletar.map((i) => <CardItem key={i.id} i={i} />)
          )}
        </section>
      )}

      {/* Filtros */}
      <div className="space-y-2">
        <div className="relative">
          <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-500" />
          <input
            type="text"
            placeholder="Buscar placa ou descrição..."
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
            className="w-full pl-10 pr-4 bg-zinc-900 border border-zinc-800 rounded-xl text-xs font-bold text-zinc-100 outline-none focus:ring-2 focus:ring-indigo-500 placeholder:text-zinc-600"
            style={{ minHeight: "var(--tap-min)" }}
          />
        </div>
        <div className="flex gap-1.5 overflow-x-auto no-scrollbar -mx-1 px-1">
          {["", ...modulos].map((m) => (
            <button
              key={m || "todos"}
              type="button"
              onClick={() => setModulo(m)}
              className={cn("shrink-0 px-3 py-1.5 rounded-full text-[11px] font-black border", modulo === m ? "bg-indigo-600 border-indigo-500 text-white" : "bg-zinc-900 border-zinc-800 text-zinc-400")}
            >
              {m || "Todos os módulos"}
            </button>
          ))}
        </div>
        <div className="flex gap-1.5">
          {[{ v: true, t: "Pendentes" }, { v: false, t: "Todos" }].map((o) => (
            <button
              key={o.t}
              type="button"
              onClick={() => setSoPendentes(o.v)}
              className={cn("px-3 py-1.5 rounded-lg text-[11px] font-black border", soPendentes === o.v ? "bg-zinc-100 text-zinc-900 border-zinc-100" : "bg-zinc-900 text-zinc-400 border-zinc-800")}
            >
              {o.t}
            </button>
          ))}
          <span className="ml-auto self-center text-[11px] font-bold text-zinc-500">{filtrados.length} itens · {grupos.length} placas</span>
        </div>
      </div>

      {/* Por placa */}
      {grupos.length === 0 ? (
        <p className="text-center text-xs font-semibold text-zinc-500 py-10">Nenhum backlog encontrado.</p>
      ) : (
        grupos.map((g) => (
          <details key={g.placa} className="rounded-2xl border border-zinc-800 bg-zinc-900 overflow-hidden" open={grupos.length <= 3}>
            <summary className="flex items-center gap-3 p-3 cursor-pointer list-none">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-black text-zinc-100">{g.placa}</p>
                <p className="text-[11px] font-semibold text-zinc-500">{g.modulo || "Sem módulo"}</p>
              </div>
              {g.criticos > 0 && <span className="px-2 py-0.5 rounded-md bg-red-600/20 text-red-400 text-[11px] font-black">{g.criticos} crítico{g.criticos > 1 ? "s" : ""}</span>}
              <span className="px-2 py-0.5 rounded-md bg-zinc-800 text-zinc-200 text-[11px] font-black">{g.lista.length}</span>
            </summary>
            <div className="p-2 pt-0 space-y-2">
              {g.lista.map((i) => <CardItem key={i.id} i={i} />)}
            </div>
          </details>
        ))
      )}

      <Fab onClick={abrirLancamento} icon={<Plus size={20} />} label="Lançar backlog" />

      {/* Lançamento simples */}
      <BottomSheet open={sheetOpen} onClose={rascunho.fechar} title="Lançar backlog" fullHeight>
        <div className="space-y-4 pb-4">
          <div>{rascunho.indicador}</div>

          <div>
            <label className={labelCls}>Data da evidência *</label>
            <div className="flex gap-2">
              <input type="datetime-local" value={form.data_evidencia} onChange={(e) => setForm((p) => ({ ...p, data_evidencia: e.target.value }))} className={inputCls} />
              <button type="button" onClick={() => setForm((p) => ({ ...p, data_evidencia: agoraLocal() }))} className="shrink-0 px-3 rounded-xl bg-zinc-800 text-[11px] font-black text-zinc-200 flex items-center gap-1">
                <Zap size={12} /> Agora
              </button>
            </div>
          </div>

          <div>
            <label className={labelCls}>Placa *</label>
            <SearchableSelect options={opcoesPlacas} value={form.frota} onChange={(v: string) => setForm((p) => ({ ...p, frota: v }))} placeholder="Selecione a placa..." />
            {placaSel && (
              <p className="text-[11px] font-semibold text-zinc-500 mt-1">
                Módulo: {placaSel.modulo || "—"}{placaSel.area ? ` · ${placaSel.area}` : ""}
              </p>
            )}
          </div>

          <div>
            <label className={labelCls}>Criticidade da pendência *</label>
            <div className="grid grid-cols-2 gap-2">
              {[{ v: "A", t: "A - CRÍTICO", on: "bg-red-600 border-red-500 text-white" }, { v: "B", t: "B - NORMAL", on: "bg-sky-700 border-sky-600 text-white" }].map((o) => (
                <button
                  key={o.v}
                  type="button"
                  onClick={() => setForm((p) => ({ ...p, criticidade: o.v }))}
                  className={cn("py-3 rounded-xl border text-xs font-black", form.criticidade === o.v ? o.on : "bg-zinc-900 border-zinc-800 text-zinc-400")}
                >
                  {o.t}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className={labelCls}>Descrição da pendência *</label>
            <textarea
              value={form.descricao}
              onChange={(e) => setForm((p) => ({ ...p, descricao: e.target.value }))}
              rows={4}
              placeholder="O que foi encontrado? Ex.: vazamento de óleo no cilindro da grua"
              className={inputCls + " resize-none"}
            />
          </div>

          <div>
            <label className={labelCls}>Origem</label>
            <input value={ORIGEM_MECANICO} readOnly className={inputCls + " opacity-70"} />
          </div>

          <div>
            <label className={labelCls}>Lançado por (mecânico){opcoesMecanicos.length ? " *" : ""}</label>
            <SearchableSelect
              options={opcoesMecanicos}
              value={form.colaborador_id}
              onChange={(v: string) => setForm((p) => ({ ...p, colaborador_id: v }))}
              placeholder={opcoesMecanicos.length ? "Selecione o mecânico..." : "Cadastro de mecânicos não carregado"}
            />
          </div>

          <div>
            <label className={labelCls}>Evidência da pendência * — {form.evidencia_imagens.length}/{MAX_FOTOS}</label>
            <FotosEvidencia
              fotos={form.evidencia_imagens}
              max={MAX_FOTOS}
              processando={fotoProcessando}
              onCapturar={() => { void rascunho.salvarAgora(); openCamera("evidencia", () => toast.show("Câmera disponível apenas no aplicativo instalado.", "info"), { max: restantes }); }}
              onGaleria={(file) => void adicionarArquivo(file)}
              onGaleriaNativa={() => { void rascunho.salvarAgora(); openCamera("evidencia", () => {}, { max: restantes, galeria: true }); }}
              onRemover={(idx) => setForm((p) => ({ ...p, evidencia_imagens: p.evidencia_imagens.filter((_, k) => k !== idx) }))}
              onExpandir={setFotoExpandida}
            />
          </div>

          <button
            type="button"
            onClick={salvar}
            disabled={salvando}
            className="w-full py-4 rounded-2xl bg-indigo-600 text-white text-sm font-black disabled:opacity-50"
          >
            {salvando ? "Salvando..." : "Salvar backlog"}
          </button>
          <p className="text-[11px] font-semibold text-zinc-500 text-center">Depois de salvar, o PCM completa as demais informações.</p>
        </div>
      </BottomSheet>

      <FotoExpandidaOverlay foto={fotoExpandida} onClose={() => setFotoExpandida(null)} />
      {rascunho.dialogos}
      {fichaItem && <FichaBacklogViewer item={fichaItem} onClose={() => setFichaItem(null)} />}
      <BacklogSolicitarExclusaoModal
        isOpen={!!pedirExclusao}
        items={pedirExclusao ? [pedirExclusao] : []}
        onClose={() => setPedirExclusao(null)}
        onSubmitted={() => {
          if (pedirExclusao) setExclusaoPendente((p) => new Set(p).add(String(pedirExclusao.id)));
          void carregarExclusoes();
        }}
      />
    </div>
  );
}
