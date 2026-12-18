"use client";

// Checklist Mecânico (entrega/recebimento) — Comboio, Pipa, Multifuncional e Munck (app do celular).
//
// Formato novo, no padrão da Inspeção de Frota MEC (lib/checklistMecanico.ts): seções em sanfona
// com C / NC / NA (pneus: N / M / F / NA) e "marcar os que faltam como Conforme". Item NC (ou pneu
// F) pede defeito, criticidade e foto; "Adicionar pendência" lança pendências extras (com foto).
// "Finalizar" abre a ficha; o mecânico confere, concorda e assina, e só então grava. Ao gravar,
// cada NC / pneu F / pendência vira um backlog PENDENTE (feito pelo banco, na mesma gravação).
//
// Offline primeiro: rascunho automático (com fotos), fotos na fila de envio e o checklist na
// fila de sincronização quando sem internet. Os ids nascem no aparelho: reenvio não duplica.
//
// Checklists antigos (antes desta versão, sem versao_checklist) continuam abrindo no visualizador
// antigo, com a configuração antiga (app/checklist-mecanicos/checklistConfig.ts).
import React, { useEffect, useMemo, useState } from "react";
import { CheckCircle2, ChevronDown, ChevronRight, ClipboardCheck, Eye, FileText, Plus, Search, Trash2 } from "lucide-react";
import { useAuth } from "@/components/auth-context";
import { useOffline } from "@/components/offline-provider";
import { localDb } from "@/lib/offline-db";
import { SearchableSelect } from "@/components/SearchableSelect";
import { SignaturePad } from "@/components/SignaturePad";
import FichaPreviewModal from "@/components/FichaPreviewModal";
import { guardarFotoParaEnvio, resolverFotoParaFicha } from "@/lib/fotosEnvio";
import { rotuloColaborador } from "@/lib/colaboradores";
import { salvarOuCompartilharBlob } from "@/lib/pdf-share";
import { cn } from "@/lib/utils";
import {
  getComboioConfig,
  getPipaConfig,
  getMultifuncionalConfig,
  getMunckConfig,
  ChecklistGroup,
  ChecklistItem,
} from "@/app/checklist-mecanicos/checklistConfig";
import {
  TIPOS_CHECKLIST_MECANICO,
  VERSAO_CHECKLIST_MECANICO,
  ehChecklistNovo,
  etapaChecklistPronta,
  respostaGeraBacklog,
  rotuloItemChecklist,
  secoesChecklistMecanico,
  tipoChecklistDoEquipamento,
  type PendenciaExtra,
  type RespostaChecklist,
  type TipoChecklistMecanico,
} from "@/lib/checklistMecanico";
import {
  gerarBlobFichaChecklistMecanico,
  htmlFichaChecklistMecanico,
  numeroChecklistMecanico,
  type ChecklistMecanicoParaFicha,
} from "@/lib/fichaChecklistMecanico";
import { excluirChecklistMecanico, salvarChecklistMecanicoNovo, type ChecklistMecanicoPayload } from "./actions";
import { ehErroTemporario } from "../../lib/errosSync";
import { novoUuid } from "../../lib/uuid";
import { numeroBR } from "../../lib/numero";
import { useNativeCamera, compressPhoto } from "../../lib/nativeCamera";
import { useRascunhoFormulario } from "../../lib/useRascunhoFormulario";
import { ListRow } from "../../ui/primitives/ListRow";
import { BottomSheet } from "../../ui/primitives/BottomSheet";
import { ActionSheet, ActionSheetItem } from "../../ui/primitives/ActionSheet";
import { ConfirmDialog } from "../../ui/primitives/ConfirmDialog";
import { EmptyState } from "../../ui/primitives/EmptyState";
import { Fab } from "../../ui/primitives/Fab";
import { useToast } from "../../ui/primitives/Toast";
import { FotosEvidencia, FotoExpandidaOverlay } from "../../ui/primitives/FotosEvidencia";
import { FotoSlotProtegido } from "../../ui/primitives/FotoSlotProtegido";
import { SeloEnvioFoto } from "../../ui/primitives/SeloEnvioFoto";
import { useSituacaoFoto } from "@/lib/fotosEnvio";

/** KM / horímetro do painel: vazio ou 0 = não informado (null, sem exigir foto). NaN = inválido. */
const leituraPainel = (v: string): number | null => { const n = numeroBR(v); return n === 0 ? null : n; };

// Foto do painel (KM / horímetro) — mesmo componente da OS, com o selo da situação do envio.
function FotoPainel({ label, url, onCapture, onClear }: { label: string; url?: string; onCapture: () => void; onClear: () => void }) {
  const situacao = useSituacaoFoto(url);
  const { isOnline } = useOffline();
  return (
    <FotoSlotProtegido
      label={label}
      url={url}
      exibir={situacao.exibir}
      selo={<SeloEnvioFoto situacao={situacao} online={isOnline} />}
      onCapture={onCapture}
      onClear={onClear}
      className="w-full h-28 rounded-xl border border-dashed border-zinc-700 bg-zinc-900 overflow-hidden"
    />
  );
}

export type VeiculoChecklist = { id: string; placa: string; tipo: string | null; modelo: string | null; modulo: string | null; area: string | null; categoria: string | null };
export type MecanicoChecklist = { id: string; nome: string; matricula: string | null };

const MAX_FOTOS = 3;
const TURNOS = ["1º TURNO", "2º TURNO", "3º TURNO", "ADMINISTRATIVO"];

const pad = (n: number) => String(n).padStart(2, "0");
const hojeISO = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const agoraHora = () => { const d = new Date(); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const fmtBR = (iso?: string | null) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || "")); return m ? `${m[3]}/${m[2]}/${m[1]}` : "—"; };
const normalizar = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toUpperCase();

// ───────────────────────── visualizador dos checklists ANTIGOS ─────────────────────────
function getConfigAntiga(tipo: string): ChecklistGroup[] {
  switch (tipo) {
    case "Comboio": return getComboioConfig();
    case "Pipa": return getPipaConfig();
    case "Multifuncional": return getMultifuncionalConfig();
    case "Munck": return getMunckConfig();
    default: return [];
  }
}
function SeloAntigo({ v }: { v?: string }) {
  return (
    <span className={cn("inline-block min-w-[30px] text-center px-1.5 py-0.5 rounded-md text-[10px] font-black",
      v === "C" || v === "N" ? "bg-emerald-600/20 text-emerald-400" : v === "NC" || v === "F" ? "bg-red-600 text-white" : v === "M" ? "bg-amber-600/30 text-amber-300" : v === "NA" ? "bg-zinc-700 text-zinc-300" : "bg-zinc-800 text-zinc-500")}>
      {v || "—"}
    </span>
  );
}
function ItemAntigo({ item, respostas }: { item: ChecklistItem; respostas: Record<string, string> }) {
  let linhas: { rotulo: string; chave: string }[] = [];
  if (item.type === "pneus") linhas = ["DD", "DE", "TD1E", "TD1I", "TD2E", "TD2I", "TE1E", "TE1I", "TE2E", "TE2I"].map((p) => ({ rotulo: p, chave: `pneu_${p}` }));
  else if (item.type === "barras") linhas = ["Lateral Direita", "Lateral Esquerda", "Traseira"].map((s) => ({ rotulo: s, chave: `barras_${s.replace(" ", "_").toLowerCase()}` }));
  else if (item.type === "cinto") linhas = ["Motorista", "Passageiro"].map((s) => ({ rotulo: s, chave: `cinto_${s.toLowerCase()}` }));
  else if (item.type === "iluminacao") linhas = ["Lado Direito Dianteiro", "Lado Esquerdo Dianteiro", "Lado Direito Traseiro", "Lado Esquerdo Traseiro"].map((s) => ({ rotulo: s, chave: `luz_${s.replace(/ /g, "_").toLowerCase()}` }));
  else if (item.type === "multi" && item.subItems) linhas = item.subItems.map((s) => ({ rotulo: s.label, chave: `${item.id}_${s.id}` }));
  else linhas = [{ rotulo: "", chave: item.id }];
  const obs = respostas[`${item.id}_obs`];
  return (
    <div className="p-3 bg-zinc-900 border border-zinc-800 rounded-2xl space-y-1.5">
      <p className="text-xs font-black text-zinc-300">{item.label}</p>
      {linhas.map((l) => (
        <div key={l.chave} className="flex items-center gap-2">
          <span className="text-[11px] font-bold text-zinc-400 flex-1">{l.rotulo}</span>
          <SeloAntigo v={respostas[l.chave]} />
        </div>
      ))}
      {obs && <p className="text-[11px] text-zinc-400">Obs: {obs}</p>}
    </div>
  );
}

// ───────────────────────── formulário novo ─────────────────────────
type RespostaForm = { r: RespostaChecklist; obs?: string; crit?: "A" | "B"; fotos?: string[]; backlog_id?: string };
type FormChecklist = {
  id: string;
  placa: string;
  equipamento_id: string | null;
  tipo: TipoChecklistMecanico | "";
  data_checklist: string;
  movimento: string;
  hora_inicio: string;
  km: string;
  horimetro: string;
  foto_km: string;
  foto_horimetro: string;
  turno: string;
  mecanico_id: string;
  /** Outros mecânicos executantes (ids de colaborador; "" = linha ainda sem escolha). */
  auxiliares_ids: string[];
  respostas: Record<string, RespostaForm>;
  pendencias: PendenciaExtra[];
};
const FORM_VAZIO: FormChecklist = {
  id: "", placa: "", equipamento_id: null, tipo: "", data_checklist: "", movimento: "", hora_inicio: "", km: "", horimetro: "",
  foto_km: "", foto_horimetro: "", turno: "", mecanico_id: "", auxiliares_ids: [], respostas: {}, pendencias: [],
};
type CampoPainel = "foto_km" | "foto_horimetro";

const BOTOES_CNC: { r: RespostaChecklist; on: string }[] = [
  { r: "C", on: "bg-emerald-600 border-emerald-500 text-white" },
  { r: "NC", on: "bg-red-600 border-red-500 text-white" },
  { r: "NA", on: "bg-zinc-600 border-zinc-500 text-white" },
];
const BOTOES_PNEU: { r: RespostaChecklist; on: string }[] = [
  { r: "N", on: "bg-emerald-600 border-emerald-500 text-white" },
  { r: "M", on: "bg-amber-600 border-amber-500 text-white" },
  { r: "F", on: "bg-red-600 border-red-500 text-white" },
  { r: "NA", on: "bg-zinc-600 border-zinc-500 text-white" },
];

/** Ficha pronta pra exibir: fotos (e assinatura) trocadas pela cópia local quando existir. */
async function fichaComFotosLocais(d: ChecklistMecanicoParaFicha): Promise<ChecklistMecanicoParaFicha> {
  const local = async (f: string) => (await resolverFotoParaFicha(f)) || f;
  const respostas: ChecklistMecanicoParaFicha["respostas"] = {};
  for (const [k, r] of Object.entries(d.respostas || {})) {
    respostas[k] = r && typeof r === "object" && r.fotos?.length ? { ...r, fotos: await Promise.all(r.fotos.map(local)) } : r;
  }
  const pendencias = await Promise.all((d.pendencias || []).map(async (p) => ({ ...p, fotos: await Promise.all((p.fotos || []).map(local)) })));
  const assinatura = d.assinatura_mecanico ? await local(d.assinatura_mecanico) : d.assinatura_mecanico;
  const foto_km = d.foto_km ? await local(d.foto_km) : d.foto_km;
  const foto_horimetro = d.foto_horimetro ? await local(d.foto_horimetro) : d.foto_horimetro;
  return { ...d, respostas, pendencias, assinatura_mecanico: assinatura, foto_km, foto_horimetro };
}

export default function ChecklistMecanicosClient({
  frota,
  mecanicos,
  checklistsIniciais,
}: {
  frota: VeiculoChecklist[];
  mecanicos: MecanicoChecklist[];
  checklistsIniciais: any[];
}) {
  const { isOnline } = useOffline();
  const { user, profile, filialId } = useAuth() as any;
  const toast = useToast();
  const userId: string | null = user?.id || profile?.id || null;

  const role = (profile?.role || "").toLowerCase().trim();
  // Equipe de PCM é cadastrada como "pcm" (ninguém tem "gestao") — precisa estar aqui.
  const podeCriar = ["mecanico", "admin", "administrador", "pcm", "gestao"].includes(role);
  const podeExcluir = ["admin", "administrador", "pcm", "gestao"].includes(role);

  const [checklists, setChecklists] = useState<any[]>(checklistsIniciais);
  const [busca, setBusca] = useState("");
  const [actionItem, setActionItem] = useState<any>(null);
  const [viewItem, setViewItem] = useState<any>(null);
  const [confirmDelete, setConfirmDelete] = useState<any>(null);
  const [fotoExpandida, setFotoExpandida] = useState<string | null>(null);
  const [fichaAberta, setFichaAberta] = useState<ChecklistMecanicoParaFicha | null>(null);

  useEffect(() => setChecklists(checklistsIniciais), [checklistsIniciais]);

  const listaFiltrada = useMemo(() => {
    const b = normalizar(busca);
    return [...checklists]
      .filter((c) => !b || normalizar(c.placa || "").includes(b) || normalizar(c.tipo_caminhao || "").includes(b))
      .sort((a, b2) => String(b2.criado_em || "").localeCompare(String(a.criado_em || "")));
  }, [checklists, busca]);

  // ── formulário ──
  const [sheetOpen, setSheetOpen] = useState(false);
  const [form, setForm] = useState<FormChecklist>(FORM_VAZIO);
  const [secaoAberta, setSecaoAberta] = useState<string | null>("cab");
  const [salvando, setSalvando] = useState(false);
  const [fotoProcessando, setFotoProcessando] = useState<string | null>(null);

  const rascunho = useRascunhoFormulario({
    tipo: "checklist_mecanico",
    form,
    setForm: setForm as any,
    aberto: sheetOpen,
    setAberto: setSheetOpen,
    idRegistro: null,
    rotulo: (f: FormChecklist) => (f.placa ? `${f.placa} · ${f.tipo || ""}` : ""),
    normalizar: (f: any) => ({
      ...FORM_VAZIO, ...f,
      respostas: f?.respostas && typeof f.respostas === "object" ? f.respostas : {},
      pendencias: Array.isArray(f?.pendencias) ? f.pendencias : [],
    }),
  });

  const veiculoForm = frota.find((v) => v.placa === form.placa);
  const secoes = useMemo(() => secoesChecklistMecanico(form.tipo), [form.tipo]);
  const totalItens = useMemo(() => secoes.reduce((s, x) => s + x.itens.length, 0), [secoes]);
  const contResp = useMemo(() => {
    let c = 0, nc = 0, na = 0;
    for (const s of secoes) for (const it of s.itens) {
      const r = form.respostas[it.id]?.r;
      if (respostaGeraBacklog(r)) nc++; else if (r === "NA") na++; else if (r) c++;
    }
    return { c, nc, na, feitos: c + nc + na };
  }, [secoes, form.respostas]);
  const nPendencias = form.pendencias.length;

  const setResposta = (itemId: string, patch: Partial<RespostaForm>) =>
    setForm((p) => {
      const atual = p.respostas[itemId] || ({} as RespostaForm);
      const novo = { ...atual, ...patch } as RespostaForm;
      if (respostaGeraBacklog(novo.r)) {
        if (!novo.backlog_id) novo.backlog_id = novoUuid();
        if (!novo.crit) novo.crit = "B";
      }
      return { ...p, respostas: { ...p.respostas, [itemId]: novo } };
    });

  const tudoConforme = (secaoId: string) => {
    const s = secoes.find((x) => x.id === secaoId);
    if (!s) return;
    setForm((p) => {
      const r = { ...p.respostas };
      for (const it of s.itens) if (!r[it.id]?.r) r[it.id] = { r: it.pneu ? "N" : "C" };
      return { ...p, respostas: r };
    });
    const i = secoes.findIndex((x) => x.id === secaoId);
    abrirEtapa(secoes[i + 1]?.id || "pend");
  };

  // Abre uma etapa e rola até o começo dela.
  const abrirEtapa = (id: string) => {
    setSecaoAberta(id);
    setTimeout(() => document.getElementById(`ck-sec-${id}`)?.scrollIntoView({ behavior: "smooth", block: "start" }), 150);
  };

  // Etapa terminada (tudo respondido; NC com defeito e foto) recolhe sozinha e abre a próxima.
  // Só na passagem de "incompleta" para "pronta" — reabrir uma etapa pronta para conferir não a fecha.
  // Se a pessoa ainda estiver digitando dentro dela, espera sair do campo.
  const formRef = React.useRef(form);
  formRef.current = form;
  const secaoAbertaRef = React.useRef(secaoAberta);
  secaoAbertaRef.current = secaoAberta;
  const prontasAntesRef = React.useRef<Record<string, boolean>>({});
  const avancoRef = React.useRef<number | null>(null);
  useEffect(() => {
    const antes = prontasAntesRef.current;
    const agora: Record<string, boolean> = {};
    for (const s of secoes) agora[s.id] = etapaChecklistPronta(s.itens, form.respostas);
    prontasAntesRef.current = agora;
    const id = secaoAberta;
    if (!sheetOpen || !id || !agora[id] || antes[id] !== false) return;
    if (avancoRef.current) window.clearTimeout(avancoRef.current);
    const tentar = () => {
      avancoRef.current = null;
      if (secaoAbertaRef.current !== id) return;
      const s = secoes.find((x) => x.id === id);
      if (!s || !etapaChecklistPronta(s.itens, formRef.current.respostas)) return;
      const ativo = document.activeElement as HTMLElement | null;
      if (ativo && (ativo.tagName === "INPUT" || ativo.tagName === "TEXTAREA") && document.getElementById(`ck-sec-${id}`)?.contains(ativo)) {
        ativo.addEventListener("blur", () => { avancoRef.current = window.setTimeout(tentar, 300); }, { once: true });
        return;
      }
      const i = secoes.findIndex((x) => x.id === id);
      const proxima = secoes.slice(i + 1).find((x) => !etapaChecklistPronta(x.itens, formRef.current.respostas));
      abrirEtapa(proxima?.id || "pend");
    };
    avancoRef.current = window.setTimeout(tentar, 700);
  }, [form.respostas, secoes]); // eslint-disable-line react-hooks/exhaustive-deps

  const setPendencia = (id: string, patch: Partial<PendenciaExtra>) =>
    setForm((p) => ({ ...p, pendencias: p.pendencias.map((x) => (x.id === id ? { ...x, ...patch } : x)) }));
  const adicionarPendencia = () =>
    setForm((p) => ({ ...p, pendencias: [...p.pendencias, { id: novoUuid(), desc: "", crit: "B", fotos: [] }] }));
  const removerPendencia = (id: string) => setForm((p) => ({ ...p, pendencias: p.pendencias.filter((x) => x.id !== id) }));

  // Foto: alvo "item:<id>", "pend:<id>" ou "foto_km" / "foto_horimetro" (painel, uma foto só).
  const anexarFoto = (alvo: string, dataUrl: string) =>
    setForm((p) => {
      if (alvo === "foto_km" || alvo === "foto_horimetro") return { ...p, [alvo]: dataUrl };
      if (alvo.startsWith("pend:")) {
        const id = alvo.slice(5);
        return { ...p, pendencias: p.pendencias.map((x) => (x.id === id && (x.fotos || []).length < MAX_FOTOS ? { ...x, fotos: [...(x.fotos || []), dataUrl] } : x)) };
      }
      const itemId = alvo.startsWith("item:") ? alvo.slice(5) : alvo;
      const atual = p.respostas[itemId];
      if (!atual || (atual.fotos || []).length >= MAX_FOTOS) return p;
      return { ...p, respostas: { ...p.respostas, [itemId]: { ...atual, fotos: [...(atual.fotos || []), dataUrl] } } };
    });
  const { openCamera } = useNativeCamera("eunaman_checklist_mecanico_foto", (alvo, dataUrl) => anexarFoto(alvo, dataUrl));
  const adicionarArquivo = async (alvo: string, file: File) => {
    setFotoProcessando(alvo);
    try {
      const dataUrl = await new Promise<string>((ok, erro) => {
        const r = new FileReader();
        r.onload = () => ok(String(r.result));
        r.onerror = () => erro(r.error);
        r.readAsDataURL(file);
      });
      anexarFoto(alvo, await compressPhoto(dataUrl));
    } catch {
      toast.show("Não foi possível usar essa foto.", "error");
    } finally {
      setFotoProcessando(null);
    }
  };

  const abrirCameraPainel = (campo: CampoPainel) => {
    void rascunho.salvarAgora();
    openCamera(campo, () => toast.show("Câmera disponível apenas no aplicativo instalado.", "info"), { max: 1 });
  };
  // Ao terminar de digitar o KM / horímetro, já pede a foto do painel (uma vez por campo), como na OS.
  const fotoPedidaRef = React.useRef<Set<string>>(new Set());
  const pedirFotoSeFaltar = (campo: CampoPainel, valor: string) => {
    if (leituraPainel(valor) === null || form[campo] || fotoPedidaRef.current.has(campo)) return;
    fotoPedidaRef.current.add(campo);
    abrirCameraPainel(campo);
  };
  useEffect(() => {
    if (sheetOpen) fotoPedidaRef.current = new Set();
  }, [sheetOpen]);

  const mecanicoDoUsuario = (): string => {
    const nome = normalizar(String(profile?.full_name || ""));
    if (!nome) return "";
    const exato = mecanicos.find((c) => normalizar(c.nome) === nome);
    if (exato) return exato.id;
    const toks = nome.split(/\s+/).filter(Boolean);
    if (toks.length < 2) return "";
    const cand = mecanicos.filter((c) => { const n = normalizar(c.nome).split(/\s+/); return toks.every((t) => n.includes(t)); });
    return cand.length === 1 ? cand[0].id : "";
  };

  const abrirNovo = () => {
    rascunho.novo();
    setForm({ ...FORM_VAZIO, id: novoUuid(), data_checklist: hojeISO(), hora_inicio: agoraHora(), mecanico_id: mecanicoDoUsuario() });
    setSecaoAberta("cab");
    setSheetOpen(true);
  };

  const onSelecionarPlaca = (placa: string) => {
    const v = frota.find((x) => x.placa === placa);
    const tipo = v ? tipoChecklistDoEquipamento(v.tipo) : null;
    setForm((p) => ({ ...p, placa, equipamento_id: v?.id || null, tipo: tipo || (p.placa === placa ? p.tipo : ""), respostas: p.placa === placa ? p.respostas : {} }));
  };
  const onSelecionarTipo = (tipo: TipoChecklistMecanico) => {
    if (tipo === form.tipo) return;
    if (Object.keys(form.respostas).length && !confirm("Trocar o tipo apaga as respostas já marcadas. Continuar?")) return;
    setForm((p) => ({ ...p, tipo, respostas: {} }));
  };

  const placasOptions = useMemo(
    () => frota.map((v) => ({ value: v.placa, label: `${v.placa}${v.tipo ? ` · ${v.tipo}` : ""}${v.modulo ? ` · ${v.modulo}` : ""}` })),
    [frota]
  );
  const opcoesMecanicos = useMemo(
    () => mecanicos.slice().sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR")).map((c) => ({ value: c.id, label: rotuloColaborador({ nome: c.nome, matricula: c.matricula }) })),
    [mecanicos]
  );

  // ── Finalizar → conferir → concordar e assinar → gravar ──
  const [revisao, setRevisao] = useState<ChecklistMecanicoParaFicha | null>(null);
  const [concordo, setConcordo] = useState(false);
  const [assinatura, setAssinatura] = useState("");

  // Abre a seção e rola até o item com problema (o accordion monta depois do setState).
  const irPara = (secaoId: string, elId?: string) => {
    setSecaoAberta(secaoId);
    if (!elId) return;
    setTimeout(() => document.getElementById(elId)?.scrollIntoView({ behavior: "smooth", block: "center" }), 120);
  };

  const validar = () => {
    if (!form.placa) { toast.show("Selecione a placa.", "error"); setSecaoAberta("cab"); return null; }
    const tipo = form.tipo as TipoChecklistMecanico;
    if (!tipo) { toast.show("Selecione o tipo de caminhão.", "error"); setSecaoAberta("cab"); return null; }
    if (!form.data_checklist) { toast.show("Informe a data.", "error"); setSecaoAberta("cab"); return null; }
    if (form.data_checklist > hojeISO()) { toast.show("A data não pode ser futura.", "error"); setSecaoAberta("cab"); return null; }
    if (!form.movimento) { toast.show("Marque se é ENTRADA ou LIBERAÇÃO.", "error"); setSecaoAberta("cab"); return null; }
    const mec = mecanicos.find((m) => m.id === form.mecanico_id);
    const nomeMecanico = mec?.nome || String(profile?.full_name || "").trim();
    if (mecanicos.length && !mec) { toast.show("Selecione o mecânico executante.", "error"); setSecaoAberta("cab"); return null; }
    const auxIds = Array.isArray(form.auxiliares_ids) ? form.auxiliares_ids : [];
    const auxiliares: { nome: string; matricula: string | null }[] = [];
    for (let k = 0; k < auxIds.length; k++) {
      const m = mecanicos.find((x) => x.id === auxIds[k]);
      if (!m) { toast.show(`Selecione o ${k + 2}º mecânico executante (ou remova).`, "error"); irPara("cab", `ck-aux-${k}`); return null; }
      if (m.id === form.mecanico_id || auxIds.indexOf(m.id) !== k) { toast.show(`${m.nome} já está como executante.`, "error"); irPara("cab", `ck-aux-${k}`); return null; }
      auxiliares.push({ nome: m.nome, matricula: m.matricula || null });
    }
    const km = leituraPainel(form.km);
    if (km !== null && Number.isNaN(km)) { toast.show("KM inválido. Use só números (ex.: 12345,6).", "error"); setSecaoAberta("cab"); return null; }
    if (km !== null && !form.foto_km) { toast.show("Tire a foto do KM (painel).", "error"); irPara("cab", "ck-foto-km"); return null; }
    const hor = leituraPainel(form.horimetro);
    if (hor !== null && Number.isNaN(hor)) { toast.show("Horímetro inválido. Use só números (ex.: 1234,5).", "error"); setSecaoAberta("cab"); return null; }
    if (hor !== null && !form.foto_horimetro) { toast.show("Tire a foto do horímetro (painel).", "error"); irPara("cab", "ck-foto-hor"); return null; }
    for (const s of secoes) {
      for (const it of s.itens) {
        const r = form.respostas[it.id];
        if (!r?.r) { toast.show(`Falta responder: ${rotuloItemChecklist(it)}`, "error"); irPara(s.id, `ck-it-${it.id}`); return null; }
        if (respostaGeraBacklog(r.r) && !String(r.obs || "").trim()) { toast.show(`Descreva o defeito: ${rotuloItemChecklist(it)}`, "error"); irPara(s.id, `ck-it-${it.id}`); return null; }
        if (respostaGeraBacklog(r.r) && !(r.fotos || []).length) { toast.show(`Tire a foto: ${rotuloItemChecklist(it)}`, "error"); irPara(s.id, `ck-it-${it.id}`); return null; }
      }
    }
    for (let k = 0; k < form.pendencias.length; k++) {
      const p = form.pendencias[k];
      if (!String(p.desc || "").trim()) { toast.show(`Descreva a pendência ${k + 1} (ou remova).`, "error"); irPara("pend", `ck-pend-${p.id}`); return null; }
      if (!(p.fotos || []).length) { toast.show(`Tire a foto da pendência ${k + 1}.`, "error"); irPara("pend", `ck-pend-${p.id}`); return null; }
    }
    return { tipo, mec, nomeMecanico, auxiliares, km, hor };
  };

  const finalizar = () => {
    const v = validar();
    if (!v) return;
    const respostas: ChecklistMecanicoParaFicha["respostas"] = {};
    for (const s of secoes) for (const it of s.itens) {
      const r = form.respostas[it.id];
      respostas[it.id] = respostaGeraBacklog(r.r) ? { r: r.r, obs: String(r.obs || "").trim(), crit: r.crit === "A" ? "A" : "B", fotos: r.fotos || [] } : { r: r.r };
    }
    setConcordo(false);
    setAssinatura("");
    setRevisao({
      id: form.id, placa: form.placa, tipo_caminhao: v.tipo, data_checklist: form.data_checklist, movimento: form.movimento,
      local: veiculoForm?.modulo || veiculoForm?.area || null, marca_modelo: veiculoForm?.modelo || null, km: v.km,
      horimetro: v.hor, foto_km: v.km !== null ? form.foto_km || null : null, foto_horimetro: v.hor !== null ? form.foto_horimetro || null : null,
      turno: form.turno || null, mecanico: v.nomeMecanico, mecanico_matricula: v.mec?.matricula || null, mecanicos_auxiliares: v.auxiliares,
      hora_inicio: form.hora_inicio || null, hora_fim: agoraHora(), respostas,
      pendencias: form.pendencias.map((p) => ({ ...p, desc: p.desc.trim() })),
    });
  };

  const salvar = async () => {
    if (!revisao) return;
    if (!concordo) { toast.show("Marque que conferiu a ficha e concorda com os dados.", "error"); return; }
    if (!assinatura) { toast.show("Falta a assinatura do mecânico.", "error"); return; }
    const v = validar();
    if (!v) { setRevisao(null); return; }
    const { tipo } = v;

    setSalvando(true);
    try {
      const ctx = (campo: string) => ({ modulo: "checklist-mecanicos", placa: form.placa, campo, registro: "Checklist Mecânico", usuarioId: userId });
      const respostas: Record<string, any> = {};
      const todasFotos: string[] = [];
      for (const s of secoes) {
        for (const it of s.itens) {
          const r = form.respostas[it.id];
          if (!respostaGeraBacklog(r.r)) { respostas[it.id] = { r: r.r }; continue; }
          const fotos: string[] = [];
          for (let i = 0; i < (r.fotos || []).length; i++) fotos.push(await guardarFotoParaEnvio(r.fotos![i], ctx(`Item ${it.id} foto ${i + 1}`)));
          todasFotos.push(...fotos);
          const obs = String(r.obs || "").trim();
          respostas[it.id] = {
            r: r.r, obs, crit: r.crit === "A" ? "A" : "B", fotos, backlog_id: r.backlog_id || novoUuid(),
            desc: `CHECKLIST MECÂNICO ${tipo.toUpperCase()} - ${rotuloItemChecklist(it)}${r.r === "F" ? " (PNEU FIM DE VIDA)" : ""} | ${obs}`,
          };
        }
      }
      const pendencias: PendenciaExtra[] = [];
      for (let k = 0; k < form.pendencias.length; k++) {
        const p = form.pendencias[k];
        const fotos: string[] = [];
        for (let i = 0; i < (p.fotos || []).length; i++) fotos.push(await guardarFotoParaEnvio(p.fotos[i], ctx(`Pendência ${k + 1} foto ${i + 1}`)));
        todasFotos.push(...fotos);
        pendencias.push({ id: p.id, desc: p.desc.trim(), crit: p.crit === "A" ? "A" : "B", fotos });
      }
      // Foto do painel só vai junto quando o valor foi informado.
      const fotoKmUrl = v.km !== null && form.foto_km ? await guardarFotoParaEnvio(form.foto_km, ctx("KM")) : null;
      const fotoHorUrl = v.hor !== null && form.foto_horimetro ? await guardarFotoParaEnvio(form.foto_horimetro, ctx("Horímetro")) : null;
      if (fotoKmUrl) todasFotos.push(fotoKmUrl);
      if (fotoHorUrl) todasFotos.push(fotoHorUrl);
      const assinaturaUrl = await guardarFotoParaEnvio(assinatura, ctx("Assinatura do mecânico"));
      const concordouEm = new Date().toISOString();
      const payload: ChecklistMecanicoPayload = {
        id: form.id || novoUuid(),
        placa: form.placa,
        equipamento_id: form.equipamento_id,
        tipo_caminhao: tipo,
        versao_checklist: VERSAO_CHECKLIST_MECANICO,
        data_checklist: form.data_checklist,
        movimento: form.movimento || null,
        local: revisao.local || null,
        co: veiculoForm?.categoria || null,
        marca_modelo: revisao.marca_modelo || null,
        km: v.km,
        horimetro: v.hor,
        foto_km: fotoKmUrl,
        foto_horimetro: fotoHorUrl,
        turno: form.turno || null,
        mecanico: v.nomeMecanico,
        mecanico_matricula: v.mec?.matricula || null,
        mecanicos_auxiliares: v.auxiliares,
        hora_inicio: revisao.hora_inicio || null,
        hora_fim: revisao.hora_fim || agoraHora(),
        status: "Fechado",
        respostas,
        pendencias,
        pendencias_adicionais: pendencias.map((p) => p.desc).join("\n"),
        fotos: todasFotos,
        total_itens: totalItens,
        qtd_conforme: contResp.c,
        qtd_nc: contResp.nc,
        qtd_na: contResp.na,
        qtd_backlogs: contResp.nc + pendencias.length,
        assinatura_mecanico: assinaturaUrl,
        concordou_em: concordouEm,
        criado_por_nome: String(profile?.full_name || "").trim() || null,
        filial_id: filialId || "MATRIZ",
      };

      let enviado = false;
      if (isOnline) {
        const res = await salvarChecklistMecanicoNovo(payload);
        if (res.success) enviado = true;
        else if (!ehErroTemporario(new Error(res.error))) {
          toast.show("O servidor recusou o checklist: " + res.error, "error");
          return; // continua aberto, com o rascunho, pra corrigir
        }
      }
      if (!enviado) {
        await localDb.addToQueue("checklists_mecanicos", "register", payload);
        window.dispatchEvent(new CustomEvent("offline-db-updated-sync_queue"));
      }
      // Cópia local pra lista (o sincronismo troca pela do servidor — mesmo id, sem duplicar).
      const registro = { ...payload, criado_em: new Date().toISOString(), _isPendingSync: !enviado };
      await localDb.put("checklists_mecanicos", registro);
      setChecklists((prev) => [registro, ...prev.filter((x) => x.id !== registro.id)]);
      window.dispatchEvent(new CustomEvent("offline-db-updated-checklists_mecanicos"));

      await rascunho.concluir();
      const fichaFinal = { ...revisao, id: payload.id, assinatura_mecanico: assinatura, concordou_em: concordouEm };
      setRevisao(null);
      setSheetOpen(false);
      setFichaAberta(fichaFinal);
      const n = payload.qtd_backlogs;
      toast.show(
        (enviado ? "Checklist registrado" : "Checklist salvo no celular, envia quando a internet voltar") +
          (n ? ` · ${n} backlog${n > 1 ? "s" : ""} gerado${n > 1 ? "s" : ""}` : ""),
        "success"
      );
    } catch (e: any) {
      console.error("[ChecklistMecanico] salvar:", e);
      toast.show("Erro ao salvar: " + (e?.message || String(e)), "error");
    } finally {
      setSalvando(false);
    }
  };

  const abrirRegistro = async (c: any) => {
    if (!ehChecklistNovo(c)) { setViewItem(c); return; }
    try {
      setFichaAberta(await fichaComFotosLocais({ ...c, pendencias: Array.isArray(c.pendencias) ? c.pendencias : [] }));
    } catch (e: any) {
      toast.show("Não foi possível abrir a ficha: " + (e?.message || String(e)), "error");
    }
  };

  const handleExcluir = async (c: any) => {
    if (isOnline) {
      const res = await excluirChecklistMecanico(c.id);
      if (res && "error" in res) {
        toast.show("Erro ao excluir: " + res.error, "error");
        return;
      }
    } else {
      await localDb.addToQueue("checklists_mecanicos", "delete", c.id);
      window.dispatchEvent(new CustomEvent("offline-db-updated-sync_queue"));
    }
    await localDb.delete("checklists_mecanicos", c.id);
    setChecklists((prev) => prev.filter((x) => x.id !== c.id));
    window.dispatchEvent(new CustomEvent("offline-db-updated-checklists_mecanicos"));
    toast.show("Checklist excluído. Os backlogs gerados por ele continuam no Backlog.", "success");
  };

  const actionSheetItems: ActionSheetItem[] = actionItem
    ? [
        { key: "ver", label: ehChecklistNovo(actionItem) ? "Ver ficha" : "Ver detalhes", icon: ehChecklistNovo(actionItem) ? FileText : Eye, onSelect: () => void abrirRegistro(actionItem) },
        ...(podeExcluir && !actionItem._isPendingSync
          ? [{ key: "excluir", label: "Excluir", icon: Trash2, destructive: true, onSelect: () => setConfirmDelete(actionItem) }]
          : []),
      ]
    : [];

  const inputCls = "w-full px-3 py-3 bg-zinc-900 border border-zinc-800 rounded-xl text-sm font-bold text-zinc-100 outline-none focus:ring-2 focus:ring-amber-500";
  const labelCls = "block text-[10px] font-black uppercase tracking-widest text-zinc-400 mb-1.5";

  const CabecalhoSecao = ({ id, titulo, info, extra }: { id: string; titulo: string; info?: React.ReactNode; extra?: React.ReactNode }) => (
    <button type="button" onClick={() => setSecaoAberta((s) => (s === id ? null : id))} className="w-full flex items-center gap-2 p-3 text-left">
      {secaoAberta === id ? <ChevronDown size={16} className="text-zinc-400 shrink-0" /> : <ChevronRight size={16} className="text-zinc-400 shrink-0" />}
      <span className="flex-1 min-w-0 text-[13px] font-black text-zinc-100 leading-tight">{titulo}</span>
      {extra}
      {info}
    </button>
  );

  const blocoDefeito = ({ alvo, obs, crit, fotos, onObs, onCrit, onFotos, aviso, placeholder }: {
    alvo: string; obs: string; crit: "A" | "B"; fotos: string[]; aviso: string; placeholder: string;
    onObs: (v: string) => void; onCrit: (v: "A" | "B") => void; onFotos: (f: string[]) => void;
  }) => (
    <div className="mt-2.5 space-y-2.5">
      <p className="text-[11px] font-bold text-red-300">{aviso}</p>
      <textarea value={obs} onChange={(e) => onObs(e.target.value)} rows={2} placeholder={placeholder} className={inputCls + " resize-none"} />
      <div className="grid grid-cols-2 gap-2">
        {[{ v: "A" as const, t: "A - CRÍTICO", on: "bg-red-600 border-red-500 text-white" }, { v: "B" as const, t: "B - NORMAL", on: "bg-sky-700 border-sky-600 text-white" }].map((o) => (
          <button key={o.v} type="button" onClick={() => onCrit(o.v)} className={cn("py-2 rounded-lg border text-[11px] font-black", crit === o.v ? o.on : "bg-zinc-900 border-zinc-800 text-zinc-400")}>
            {o.t}
          </button>
        ))}
      </div>
      <FotosEvidencia
        fotos={fotos}
        max={MAX_FOTOS}
        processando={fotoProcessando === alvo}
        onCapturar={() => { void rascunho.salvarAgora(); openCamera(alvo, () => toast.show("Câmera disponível apenas no aplicativo instalado.", "info"), { max: MAX_FOTOS - fotos.length }); }}
        onGaleria={(file) => void adicionarArquivo(alvo, file)}
        onGaleriaNativa={() => { void rascunho.salvarAgora(); openCamera(alvo, () => {}, { max: MAX_FOTOS - fotos.length, galeria: true }); }}
        onRemover={(idx) => onFotos(fotos.filter((_, k) => k !== idx))}
        onExpandir={setFotoExpandida}
      />
    </div>
  );

  return (
    <div className="min-h-full p-4 space-y-3 pb-24">
      {!sheetOpen && rascunho.cards}

      <div className="flex items-center gap-2 px-3.5 py-3 rounded-xl border border-zinc-800 bg-zinc-900">
        <Search size={16} className="text-zinc-500" />
        <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar placa ou tipo..." className="flex-1 bg-transparent text-sm font-semibold text-zinc-100 outline-none placeholder:text-zinc-600" />
      </div>

      {listaFiltrada.length === 0 ? (
        <EmptyState icon={ClipboardCheck} title="Nenhum checklist encontrado" description="Toque em Novo Checklist para começar." />
      ) : (
        <div className="space-y-2">
          {listaFiltrada.map((c) => {
            const novo = ehChecklistNovo(c);
            const data = fmtBR(c.data_checklist || c.criado_em);
            const nBl = Number(c.qtd_backlogs || 0);
            return (
              <ListRow
                key={c.id}
                icon={<ClipboardCheck size={18} />}
                title={`${c.tipo_caminhao} · ${c.placa}`}
                subtitle={
                  novo
                    ? `${data}${c.movimento ? ` · ${c.movimento}` : ""} · ${c.mecanico || "—"} · ${nBl ? `${nBl} backlog${nBl > 1 ? "s" : ""}` : "sem pendências"}${c._isPendingSync ? " · no celular, aguardando envio" : ""}`
                    : `${data} · ${c.status || "Fechado"} · formato antigo`
                }
                onClick={() => setActionItem(c)}
                rightSlot={<ChevronRight size={16} className="text-zinc-600" />}
              />
            );
          })}
        </div>
      )}

      {podeCriar && <Fab onClick={abrirNovo} icon={<Plus size={20} />} label="Novo Checklist" />}

      {/* ─── FORMULÁRIO ─── */}
      <BottomSheet open={sheetOpen} onClose={rascunho.fechar} title={form.placa ? `Checklist ${form.placa}` : "Novo checklist"} fullHeight>
        <div className="space-y-3 pb-6">
          <div>{rascunho.indicador}</div>

          {form.tipo && (
            <div className="rounded-2xl border border-zinc-800 bg-zinc-950 p-3">
              <div className="flex items-center justify-between text-[11px] font-black">
                <span className="text-zinc-300">Checklist {form.tipo}</span>
                <span className="text-zinc-400">{contResp.feitos}/{totalItens} itens</span>
              </div>
              <div className="h-2 rounded-full bg-zinc-800 mt-2 overflow-hidden">
                <div className="h-full bg-emerald-600 transition-all" style={{ width: `${totalItens ? (contResp.feitos / totalItens) * 100 : 0}%` }} />
              </div>
              <div className="flex gap-3 mt-2 text-[11px] font-bold">
                <span className="text-emerald-400">C {contResp.c}</span>
                <span className="text-red-400">NC {contResp.nc}</span>
                <span className="text-zinc-400">NA {contResp.na}</span>
                <span className="text-amber-400 ml-auto">Pendências {nPendencias}</span>
              </div>
            </div>
          )}

          {/* Cabeçalho */}
          <div className="rounded-2xl border border-zinc-800 bg-zinc-900 overflow-hidden">
            <CabecalhoSecao id="cab" titulo="Dados do checklist" info={<span className="text-[10px] font-bold text-zinc-500">{fmtBR(form.data_checklist)}</span>} />
            {secaoAberta === "cab" && (
              <div className="p-3 pt-0 space-y-3">
                <div>
                  <label className={labelCls}>Placa *</label>
                  <SearchableSelect value={form.placa} onChange={onSelecionarPlaca} options={placasOptions} placeholder="Selecione o caminhão..." />
                  {veiculoForm && <p className="text-[11px] font-semibold text-zinc-500 mt-1">{veiculoForm.tipo || "—"}{veiculoForm.modelo ? ` · ${veiculoForm.modelo}` : ""}{veiculoForm.modulo ? ` · ${veiculoForm.modulo}` : ""}</p>}
                </div>
                <div>
                  <label className={labelCls}>Tipo de caminhão *</label>
                  <div className="grid grid-cols-2 gap-2">
                    {TIPOS_CHECKLIST_MECANICO.map((t) => (
                      <button key={t} type="button" onClick={() => onSelecionarTipo(t)}
                        className={cn("py-2.5 rounded-xl text-xs font-black uppercase", form.tipo === t ? "bg-amber-600 text-white" : "bg-zinc-950 border border-zinc-800 text-zinc-400")}>
                        {t}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <label className={labelCls}>Entrada ou liberação *</label>
                  <div className="grid grid-cols-2 gap-2">
                    {["ENTRADA", "LIBERAÇÃO"].map((m) => (
                      <button key={m} type="button" onClick={() => setForm((p) => ({ ...p, movimento: m }))}
                        className={cn("py-2.5 rounded-xl text-xs font-black", form.movimento === m ? "bg-amber-600 text-white" : "bg-zinc-950 border border-zinc-800 text-zinc-400")}>
                        {m}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div><label className={labelCls}>Data *</label><input type="date" max={hojeISO()} value={form.data_checklist} onChange={(e) => setForm((p) => ({ ...p, data_checklist: e.target.value }))} className={inputCls} /></div>
                  <div><label className={labelCls}>Hora início</label><input type="time" value={form.hora_inicio} onChange={(e) => setForm((p) => ({ ...p, hora_inicio: e.target.value }))} className={inputCls} /></div>
                  <div className="col-span-2">
                    <label className={labelCls}>Turno</label>
                    <select value={form.turno} onChange={(e) => setForm((p) => ({ ...p, turno: e.target.value }))} className={inputCls}>
                      <option value="">—</option>
                      {TURNOS.map((t) => <option key={t} value={t}>{t}</option>)}
                    </select>
                  </div>
                </div>
                {/* KM e horímetro com a foto do painel logo abaixo — ao terminar de digitar, a câmera abre sozinha. */}
                <div className="grid grid-cols-2 gap-2">
                  <div id="ck-foto-km" className="space-y-2">
                    <label className={labelCls}>KM</label>
                    <input inputMode="decimal" value={form.km} onChange={(e) => setForm((p) => ({ ...p, km: e.target.value }))}
                      onBlur={(e) => pedirFotoSeFaltar("foto_km", e.target.value)}
                      onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} className={inputCls} />
                    <FotoPainel label="Foto do KM" url={form.foto_km} onCapture={() => abrirCameraPainel("foto_km")} onClear={() => setForm((p) => ({ ...p, foto_km: "" }))} />
                  </div>
                  <div id="ck-foto-hor" className="space-y-2">
                    <label className={labelCls}>Horímetro</label>
                    <input inputMode="decimal" value={form.horimetro} onChange={(e) => setForm((p) => ({ ...p, horimetro: e.target.value }))}
                      onBlur={(e) => pedirFotoSeFaltar("foto_horimetro", e.target.value)}
                      onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} className={inputCls} />
                    <FotoPainel label="Foto do horímetro" url={form.foto_horimetro} onCapture={() => abrirCameraPainel("foto_horimetro")} onClear={() => setForm((p) => ({ ...p, foto_horimetro: "" }))} />
                  </div>
                </div>
                <div>
                  <label className={labelCls}>Executante (mecânico) *</label>
                  <SearchableSelect options={opcoesMecanicos} value={form.mecanico_id} onChange={(v: string) => setForm((p) => ({ ...p, mecanico_id: v }))} placeholder="Selecione o mecânico..." />
                </div>
                {(form.auxiliares_ids || []).map((idAux, k) => (
                  <div key={k} id={`ck-aux-${k}`}>
                    <label className={labelCls}>{k + 2}º executante (mecânico)</label>
                    <div className="flex gap-2 items-center">
                      <div className="flex-1 min-w-0">
                        <SearchableSelect options={opcoesMecanicos.filter((o) => o.value === idAux || (o.value !== form.mecanico_id && !form.auxiliares_ids.includes(o.value)))}
                          value={idAux} onChange={(v: string) => setForm((p) => ({ ...p, auxiliares_ids: p.auxiliares_ids.map((x, j) => (j === k ? v : x)) }))} placeholder="Selecione o mecânico..." />
                      </div>
                      <button type="button" aria-label="Remover mecânico" onClick={() => setForm((p) => ({ ...p, auxiliares_ids: p.auxiliares_ids.filter((_, j) => j !== k) }))}
                        className="w-11 h-11 shrink-0 rounded-xl border border-zinc-700 text-red-400 flex items-center justify-center"><Trash2 size={16} /></button>
                    </div>
                  </div>
                ))}
                <button type="button" onClick={() => setForm((p) => ({ ...p, auxiliares_ids: [...(p.auxiliares_ids || []), ""] }))}
                  className="w-full py-2.5 rounded-xl border border-dashed border-zinc-600 text-xs font-bold text-zinc-300 flex items-center justify-center gap-1.5">
                  <Plus size={14} /> Adicionar mecânico executante
                </button>
                {form.tipo && (
                  <button type="button" onClick={() => secoes[0] && abrirEtapa(secoes[0].id)} className="w-full py-3 rounded-xl bg-zinc-800 text-xs font-black text-zinc-100">Começar checklist</button>
                )}
              </div>
            )}
          </div>

          {/* Seções */}
          {secoes.map((s) => {
            const feitos = s.itens.filter((it) => form.respostas[it.id]?.r).length;
            const ncs = s.itens.filter((it) => respostaGeraBacklog(form.respostas[it.id]?.r)).length;
            const completa = feitos === s.itens.length;
            return (
              <div key={s.id} id={`ck-sec-${s.id}`} className={cn("rounded-2xl border bg-zinc-900 overflow-hidden scroll-mt-2", completa ? "border-emerald-700/40" : "border-zinc-800")}>
                <CabecalhoSecao
                  id={s.id}
                  titulo={s.titulo}
                  extra={ncs > 0 ? <span className="px-1.5 py-0.5 rounded-md bg-red-600/20 text-red-400 text-[10px] font-black">{ncs} NC</span> : undefined}
                  info={<span className={cn("text-[11px] font-black shrink-0", completa ? "text-emerald-400" : "text-zinc-500")}>{completa ? <CheckCircle2 size={16} /> : `${feitos}/${s.itens.length}`}</span>}
                />
                {secaoAberta === s.id && (
                  <div className="p-2 pt-0 space-y-2">
                    {!completa && (
                      <button type="button" onClick={() => tudoConforme(s.id)} className="w-full py-2.5 rounded-xl border border-emerald-700/50 bg-emerald-600/10 text-[12px] font-black text-emerald-400">
                        {s.itens[0]?.pneu ? "Marcar os que faltam como Normal (N)" : "Marcar os que faltam como Conforme"}
                      </button>
                    )}
                    {s.itens.map((it, idx) => {
                      const resp = form.respostas[it.id];
                      const novoGrupo = idx === 0 || s.itens[idx - 1].num !== it.num || s.itens[idx - 1].grupo !== it.grupo;
                      const botoes = it.pneu ? BOTOES_PNEU : BOTOES_CNC;
                      return (
                        <React.Fragment key={it.id}>
                          {novoGrupo && it.campo && (
                            <p className="px-1 pt-1 text-[11px] font-black text-zinc-400 leading-snug"><span className="text-zinc-500 mr-1">{it.num}</span>{it.grupo}</p>
                          )}
                          <div id={`ck-it-${it.id}`} className={cn("rounded-xl border p-2.5", respostaGeraBacklog(resp?.r) ? "border-red-700/50 bg-red-950/20" : "border-zinc-800 bg-zinc-950")}>
                            <p className="text-[12.5px] font-semibold text-zinc-200 leading-snug">
                              {it.campo ? it.campo : <><span className="font-black text-zinc-500 mr-1">{it.num}</span>{it.grupo}</>}
                            </p>
                            <div className={cn("grid gap-2 mt-2", botoes.length === 4 ? "grid-cols-4" : "grid-cols-3")}>
                              {botoes.map((b) => (
                                <button key={b.r} type="button" onClick={() => setResposta(it.id, { r: b.r })}
                                  className={cn("py-2.5 rounded-lg border text-[13px] font-black", resp?.r === b.r ? b.on : "bg-zinc-900 border-zinc-800 text-zinc-400")}>
                                  {b.r}
                                </button>
                              ))}
                            </div>
                            {respostaGeraBacklog(resp?.r) && (
                              blocoDefeito({
                                alvo: `item:${it.id}`,
                                obs: resp.obs || "",
                                crit: resp.crit === "A" ? "A" : "B",
                                fotos: resp.fotos || [],
                                aviso: resp.r === "F" ? "Pneu em fim de vida vai para o Backlog. Descreva e tire a foto." : "Este item vai para o Backlog. Descreva o defeito e tire a foto.",
                                placeholder: "Qual o defeito e a ação necessária?",
                                onObs: (v) => setResposta(it.id, { obs: v }),
                                onCrit: (v) => setResposta(it.id, { crit: v }),
                                onFotos: (f) => setResposta(it.id, { fotos: f }),
                              })
                            )}
                          </div>
                        </React.Fragment>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}

          {/* Pendências extras */}
          {form.tipo && (
            <div id="ck-sec-pend" className={cn("rounded-2xl border bg-zinc-900 overflow-hidden scroll-mt-2", nPendencias ? "border-amber-700/50" : "border-zinc-800")}>
              <CabecalhoSecao id="pend" titulo="Pendências adicionais" info={<span className="text-[11px] font-black text-zinc-500 shrink-0">{nPendencias}</span>} />
              {secaoAberta === "pend" && (
                <div className="p-2 pt-0 space-y-2">
                  <p className="px-1 text-[11px] font-semibold text-zinc-500">Algo que não está no checklist? Adicione aqui. Cada pendência vira um backlog.</p>
                  {form.pendencias.map((p, k) => (
                    <div key={p.id} id={`ck-pend-${p.id}`} className="rounded-xl border border-amber-700/40 bg-amber-950/10 p-2.5">
                      <div className="flex items-center justify-between">
                        <span className="text-[12px] font-black text-amber-300">Pendência {k + 1}</span>
                        <button type="button" onClick={() => removerPendencia(p.id)} className="p-1.5 rounded-lg text-red-400 active:bg-red-950/40" aria-label="Remover pendência"><Trash2 size={15} /></button>
                      </div>
                      {blocoDefeito({
                        alvo: `pend:${p.id}`,
                        obs: p.desc,
                        crit: p.crit === "A" ? "A" : "B",
                        fotos: p.fotos || [],
                        aviso: "Vai para o Backlog. Descreva a pendência e tire a foto.",
                        placeholder: "Ex.: para-choque amassado lado esquerdo",
                        onObs: (v) => setPendencia(p.id, { desc: v }),
                        onCrit: (v) => setPendencia(p.id, { crit: v }),
                        onFotos: (f) => setPendencia(p.id, { fotos: f }),
                      })}
                    </div>
                  ))}
                  <button type="button" onClick={adicionarPendencia} className="w-full py-3 rounded-xl border border-dashed border-amber-600/60 text-amber-400 text-xs font-black flex items-center justify-center gap-2">
                    <Plus size={16} /> Adicionar pendência
                  </button>
                </div>
              )}
            </div>
          )}

          {form.tipo && (
            <>
              <button type="button" onClick={finalizar} disabled={salvando} className="w-full py-4 rounded-2xl bg-amber-600 text-white text-sm font-black disabled:opacity-50">
                Finalizar checklist
              </button>
              <p className="text-[11px] font-semibold text-zinc-500 text-center">Abre a ficha com tudo o que foi lançado para o mecânico conferir, concordar e assinar.</p>
            </>
          )}
        </div>
      </BottomSheet>

      {/* Conferência: ficha + aceite + assinatura. Só aqui o checklist é gravado. */}
      <BottomSheet open={!!revisao} onClose={() => { if (!salvando) setRevisao(null); }} title={revisao ? `Conferir ficha · ${revisao.placa}` : "Conferir ficha"} fullHeight>
        {revisao && (
          <div className="space-y-3 pb-6">
            <div className="rounded-2xl border border-zinc-800 bg-white overflow-hidden">
              <div style={{ width: "100%", overflow: "hidden" }}>
                <div style={{ width: 800, zoom: Math.min(1, (window.innerWidth - 34) / 800) } as React.CSSProperties}
                  dangerouslySetInnerHTML={{ __html: htmlFichaChecklistMecanico({ ...revisao, assinatura_mecanico: assinatura || null }, { aguardandoAssinatura: true }) }} />
              </div>
            </div>
            <div className="rounded-2xl border border-zinc-800 bg-zinc-900 p-3 space-y-3">
              <div className="grid grid-cols-4 gap-2 text-center">
                <div className="rounded-xl bg-zinc-950 p-2"><p className="text-lg font-black text-emerald-400">{contResp.c}</p><p className="text-[9px] font-black uppercase text-zinc-500">C</p></div>
                <div className="rounded-xl bg-zinc-950 p-2"><p className="text-lg font-black text-red-400">{contResp.nc}</p><p className="text-[9px] font-black uppercase text-zinc-500">NC</p></div>
                <div className="rounded-xl bg-zinc-950 p-2"><p className="text-lg font-black text-zinc-300">{contResp.na}</p><p className="text-[9px] font-black uppercase text-zinc-500">NA</p></div>
                <div className="rounded-xl bg-zinc-950 p-2"><p className="text-lg font-black text-amber-400">{contResp.nc + nPendencias}</p><p className="text-[9px] font-black uppercase text-zinc-500">Backlogs</p></div>
              </div>
              <label className="flex items-start gap-3 p-3 rounded-xl bg-zinc-950 border border-zinc-800">
                <input type="checkbox" checked={concordo} onChange={(e) => setConcordo(e.target.checked)} className="mt-0.5 w-5 h-5 accent-emerald-600 shrink-0" />
                <span className="text-[12px] font-bold text-zinc-200 leading-snug">
                  Eu, {revisao.mecanico || "mecânico executante"}, conferi a ficha e concordo com todos os dados lançados neste checklist.
                </span>
              </label>
              <SignaturePad value={assinatura} onChange={setAssinatura} label="Assinatura do mecânico" required />
              <div className="grid grid-cols-2 gap-2">
                <button type="button" disabled={salvando} onClick={() => setRevisao(null)} className="py-3.5 rounded-2xl border border-zinc-700 bg-zinc-900 text-zinc-200 text-xs font-black disabled:opacity-50">
                  Voltar e corrigir
                </button>
                <button type="button" disabled={salvando || !concordo || !assinatura} onClick={salvar} className="py-3.5 rounded-2xl bg-emerald-600 text-white text-xs font-black disabled:opacity-40">
                  {salvando ? "Salvando..." : contResp.nc + nPendencias > 0 ? `Assinar e salvar (${contResp.nc + nPendencias} backlog${contResp.nc + nPendencias > 1 ? "s" : ""})` : "Assinar e salvar"}
                </button>
              </div>
            </div>
          </div>
        )}
      </BottomSheet>

      {/* ─── VISUALIZAÇÃO DOS CHECKLISTS ANTIGOS (somente leitura) ─── */}
      <BottomSheet open={!!viewItem} onClose={() => setViewItem(null)} title={viewItem ? `Checklist · ${viewItem.placa}` : undefined} fullHeight>
        {viewItem && (
          <div className="space-y-3 pb-4">
            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <div className="p-3 bg-zinc-900 border border-zinc-800 rounded-xl">
                <p className="text-[10px] font-bold text-zinc-500 uppercase">Tipo</p>
                <p className="font-black text-zinc-100">{viewItem.tipo_caminhao}</p>
              </div>
              <div className="p-3 bg-zinc-900 border border-zinc-800 rounded-xl">
                <p className="text-[10px] font-bold text-zinc-500 uppercase">Data</p>
                <p className="font-black text-zinc-100">{fmtBR(viewItem.data_checklist || viewItem.criado_em)}</p>
              </div>
            </div>
            {getConfigAntiga(viewItem.tipo_caminhao).map((g) => (
              <div key={g.id} className="space-y-2">
                <p className="text-[11px] font-black uppercase tracking-wide text-zinc-500 px-1">{g.title}</p>
                <div className="space-y-2">
                  {g.items.map((item) => <ItemAntigo key={item.id} item={item} respostas={viewItem.respostas || {}} />)}
                </div>
              </div>
            ))}
            {viewItem.pendencias_adicionais && (
              <div>
                <p className={labelCls}>Pendências adicionais</p>
                <p className="text-xs text-zinc-300 whitespace-pre-wrap p-3 bg-zinc-900 border border-zinc-800 rounded-xl">{viewItem.pendencias_adicionais}</p>
              </div>
            )}
            {viewItem.fotos?.length > 0 && (
              <div>
                <p className={labelCls}>Fotos</p>
                <div className="grid grid-cols-2 gap-2.5">
                  {viewItem.fotos.map((foto: string, idx: number) => (
                    <button key={idx} type="button" onClick={() => setFotoExpandida(foto)} className="aspect-video rounded-xl overflow-hidden border border-zinc-800">
                      <img src={foto} className="w-full h-full object-cover" />
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </BottomSheet>

      {fichaAberta && (
        <FichaPreviewModal
          html={htmlFichaChecklistMecanico(fichaAberta)}
          onClose={() => setFichaAberta(null)}
          onDownload={async () => {
            try {
              const blob = await gerarBlobFichaChecklistMecanico(fichaAberta);
              await salvarOuCompartilharBlob(blob, `Checklist_${fichaAberta.tipo_caminhao}_${fichaAberta.placa}_${fichaAberta.data_checklist}_${numeroChecklistMecanico(fichaAberta)}.pdf`, "Checklist Mecânico", `Checklist ${fichaAberta.placa}`, "download");
            } catch (e: any) { toast.show("Erro ao gerar o PDF: " + (e?.message || String(e)), "error"); }
          }}
          onShare={async () => {
            try {
              const blob = await gerarBlobFichaChecklistMecanico(fichaAberta);
              await salvarOuCompartilharBlob(blob, `Checklist_${fichaAberta.tipo_caminhao}_${fichaAberta.placa}_${fichaAberta.data_checklist}_${numeroChecklistMecanico(fichaAberta)}.pdf`, "Checklist Mecânico", `Checklist ${fichaAberta.placa}`, "share");
            } catch (e: any) { toast.show("Erro ao gerar o PDF: " + (e?.message || String(e)), "error"); }
          }}
        />
      )}

      <ActionSheet open={!!actionItem} onClose={() => setActionItem(null)} title={actionItem ? `Checklist · ${actionItem.placa}` : undefined} items={actionSheetItems} />

      <ConfirmDialog
        open={!!confirmDelete}
        onClose={() => setConfirmDelete(null)}
        onConfirm={() => confirmDelete && handleExcluir(confirmDelete)}
        title="Excluir checklist"
        description="Os backlogs gerados por ele não são excluídos (continuam no Backlog)."
        destructive
      />

      <FotoExpandidaOverlay foto={fotoExpandida} onClose={() => setFotoExpandida(null)} />
      {rascunho.dialogos}
    </div>
  );
}
