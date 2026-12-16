// Inspeção de Frota MEC — checklist quinzenal de campo da frota pesada (app do celular).
//
// Tela 1 (Placas): cada caminhão com a situação do ciclo de 15 dias (vencida, vence hoje,
// perto de vencer, em dia, sem inspeção), mais urgente primeiro. Toque na placa = nova inspeção.
// Tela 2 (Lançadas): inspeções dos últimos 60 dias.
//
// Formulário: seções em sanfona com C / NC / NA em botões grandes e "Tudo conforme" por seção.
// Item NC pede a descrição do defeito, a criticidade e a foto: ao salvar, cada NC vira um
// backlog (origem MVE, "a completar" pelo PCM) e a placa é marcada no calendário da
// Programação Mecânica — as duas coisas feitas pelo banco, na mesma gravação da inspeção.
//
// Offline primeiro: rascunho automático (com fotos), fotos na fila de envio e a inspeção na
// fila de sincronização quando sem internet. O id da inspeção e de cada backlog nasce no
// aparelho, então o reenvio não duplica nada.
import React, { useEffect, useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronRight, ClipboardCheck, Clock, Search, XCircle } from "lucide-react";
import { useAuth } from "@/components/auth-context";
import { useOffline } from "@/components/offline-provider";
import { localDb } from "@/lib/offline-db";
import { SearchableSelect } from "@/components/SearchableSelect";
import { guardarFotoParaEnvio } from "@/lib/fotosEnvio";
import { rotuloColaborador } from "@/lib/colaboradores";
import { cn } from "@/lib/utils";
import {
  CICLO_INSPECAO_DIAS,
  ORDEM_SITUACAO,
  ROTULO_SITUACAO,
  TIPOS_INSPECAO_MEC,
  VERSAO_CHECKLIST_MEC,
  rotuloItemInspecaoMec,
  secoesInspecaoMec,
  situacaoInspecao,
  tipoInspecaoDoEquipamento,
  type RespostaItem,
  type SituacaoInspecao,
  type TipoInspecaoMec,
} from "@/lib/inspecaoFrotaMec";
import { ehErroTemporario } from "../../lib/errosSync";
import { novoUuid } from "../../lib/uuid";
import { numeroBR } from "../../lib/numero";
import { useNativeCamera, compressPhoto } from "../../lib/nativeCamera";
import { useRascunhoFormulario } from "../../lib/useRascunhoFormulario";
import { BottomSheet } from "../../ui/primitives/BottomSheet";
import { SegmentedTabs } from "../../ui/primitives/SegmentedTabs";
import { useToast } from "../../ui/primitives/Toast";
import { FotosEvidencia, FotoExpandidaOverlay } from "../../ui/primitives/FotosEvidencia";
import {
  buscarInspecoesRecentes,
  buscarUltimasInspecoes,
  salvarInspecaoMec,
  type InspecaoMecPayload,
  type InspecaoMecResumo,
} from "./actions";

export type VeiculoInspecao = { id: string; placa: string; tipo: string | null; modelo: string | null; modulo: string | null; area: string | null };
export type MecanicoInspecao = { id: string; nome: string; matricula: string | null };

const MAX_FOTOS_NC = 3;
const CACHE_ULTIMAS = "eunaman_inspecao_mec_ultimas";
const CACHE_RECENTES = "eunaman_inspecao_mec_recentes";
const TURNOS = ["1º TURNO", "2º TURNO", "3º TURNO", "ADMINISTRATIVO"];

type RespostaForm = { r: RespostaItem; obs?: string; crit?: "A" | "B"; fotos?: string[]; backlog_id?: string };
type FormInspecao = {
  id: string;
  placa: string;
  equipamento_id: string | null;
  tipo: TipoInspecaoMec | "";
  data_inspecao: string;
  hora_inicio: string;
  hora_fim: string;
  frota_prefixo: string;
  numero_os: string;
  km_inicial: string;
  km_final: string;
  horimetro: string;
  motorista: string;
  mecanico_id: string;
  turno: string;
  respostas: Record<string, RespostaForm>;
  resultado: "" | "aprovado" | "com_pendencia" | "reprovado";
  veiculo_liberado: "" | "sim" | "nao";
  prioridade_nc: "" | "baixa" | "media" | "alta" | "critica";
  servico_executado: string;
  pecas_utilizadas: string;
  pendencias_retorno: string;
  data_prevista: string;
  observacoes: string;
  supervisor: string;
};

const FORM_VAZIO: FormInspecao = {
  id: "", placa: "", equipamento_id: null, tipo: "", data_inspecao: "", hora_inicio: "", hora_fim: "",
  frota_prefixo: "", numero_os: "", km_inicial: "", km_final: "", horimetro: "", motorista: "", mecanico_id: "",
  turno: "", respostas: {}, resultado: "", veiculo_liberado: "", prioridade_nc: "", servico_executado: "",
  pecas_utilizadas: "", pendencias_retorno: "", data_prevista: "", observacoes: "", supervisor: "",
};

const pad = (n: number) => String(n).padStart(2, "0");
const hojeISO = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const agoraHora = () => { const d = new Date(); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const fmtBR = (iso?: string | null) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || "")); return m ? `${m[3]}/${m[2]}/${m[1]}` : "—"; };
const fmtCurto = (iso?: string | null) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || "")); return m ? `${m[3]}/${m[2]}` : "—"; };
const normalizar = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toUpperCase();

function lerCache<T>(chave: string, padrao: T): T {
  try { const v = localStorage.getItem(chave); return v ? (JSON.parse(v) as T) : padrao; } catch { return padrao; }
}
function gravarCache(chave: string, valor: unknown) {
  try { localStorage.setItem(chave, JSON.stringify(valor)); } catch {}
}

const ESTILO_SITUACAO: Record<SituacaoInspecao, { chip: string; Icone: typeof CheckCircle2 }> = {
  vencida: { chip: "bg-red-600/15 text-red-400 border-red-600/30", Icone: XCircle },
  nunca: { chip: "bg-red-600/10 text-red-300 border-red-600/20", Icone: AlertTriangle },
  vence_hoje: { chip: "bg-amber-500/20 text-amber-300 border-amber-500/40", Icone: Clock },
  perto: { chip: "bg-amber-500/10 text-amber-400 border-amber-500/30", Icone: Clock },
  em_dia: { chip: "bg-emerald-600/10 text-emerald-400 border-emerald-600/30", Icone: CheckCircle2 },
};

function textoPrazo(sit: ReturnType<typeof situacaoInspecao>): string {
  if (sit.situacao === "nunca") return "Nenhuma inspeção registrada";
  if (sit.dias === null) return "";
  if (sit.dias < 0) return `Vencida há ${Math.abs(sit.dias)} dia${Math.abs(sit.dias) > 1 ? "s" : ""} (${fmtCurto(sit.proximaISO)})`;
  if (sit.dias === 0) return "Vence hoje";
  return `Vence em ${sit.dias} dia${sit.dias > 1 ? "s" : ""} (${fmtCurto(sit.proximaISO)})`;
}

const BOTOES_RESPOSTA: { r: RespostaItem; rotulo: string; on: string }[] = [
  { r: "C", rotulo: "C", on: "bg-emerald-600 border-emerald-500 text-white" },
  { r: "NC", rotulo: "NC", on: "bg-red-600 border-red-500 text-white" },
  { r: "NA", rotulo: "NA", on: "bg-zinc-600 border-zinc-500 text-white" },
];

export default function InspecaoFrotaMecClient({ frota, mecanicos }: { frota: VeiculoInspecao[]; mecanicos: MecanicoInspecao[] }) {
  const { user, profile, filialId } = useAuth() as any;
  const { isOnline } = useOffline();
  const toast = useToast();
  const userId: string | null = user?.id || profile?.id || null;

  const [aba, setAba] = useState<"placas" | "lancadas">("placas");
  const [busca, setBusca] = useState("");
  const [ultimas, setUltimas] = useState<Record<string, string>>(() => lerCache(CACHE_ULTIMAS, {}));
  const [recentes, setRecentes] = useState<InspecaoMecResumo[]>(() => lerCache(CACHE_RECENTES, []));
  const [pendentes, setPendentes] = useState<InspecaoMecResumo[]>([]);

  // Inspeções ainda na fila deste aparelho (sem internet): contam como feitas e aparecem na lista.
  const carregarPendentes = async () => {
    try {
      const fila = await localDb.getAll<any>("sync_queue");
      setPendentes(
        fila
          .filter((q) => q?.entity === "inspecao_frota_mec" && q?.action === "create" && q?.payload?.id)
          .map((q) => ({
            id: q.payload.id, placa: q.payload.placa, tipo_checklist: q.payload.tipo_checklist, data_inspecao: q.payload.data_inspecao,
            mecanico: q.payload.mecanico, qtd_nc: q.payload.qtd_nc, resultado: q.payload.resultado, veiculo_liberado: q.payload.veiculo_liberado,
            _pendente: true,
          }))
      );
    } catch {
      setPendentes([]);
    }
  };

  const atualizarDoServidor = async () => {
    if (!isOnline) return;
    const [u, r] = await Promise.all([buscarUltimasInspecoes(), buscarInspecoesRecentes()]);
    if (u) { setUltimas(u); gravarCache(CACHE_ULTIMAS, u); }
    if (r) { setRecentes(r); gravarCache(CACHE_RECENTES, r); }
  };

  useEffect(() => {
    void carregarPendentes();
    void atualizarDoServidor();
    const aoSincronizar = () => { void carregarPendentes(); void atualizarDoServidor(); };
    window.addEventListener("offline-sync-completed", aoSincronizar);
    window.addEventListener("offline-db-updated-sync_queue", carregarPendentes as any);
    return () => {
      window.removeEventListener("offline-sync-completed", aoSincronizar);
      window.removeEventListener("offline-db-updated-sync_queue", carregarPendentes as any);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOnline]);

  // Última inspeção por placa = maior data entre o servidor e as que estão na fila do aparelho.
  const ultimaPorPlaca = useMemo(() => {
    const m: Record<string, string> = { ...ultimas };
    for (const p of pendentes) {
      const k = String(p.placa || "").toUpperCase();
      if (p.data_inspecao && (!m[k] || p.data_inspecao > m[k])) m[k] = p.data_inspecao;
    }
    return m;
  }, [ultimas, pendentes]);

  const linhas = useMemo(() => {
    const b = normalizar(busca);
    return frota
      .filter((v) => !b || normalizar(v.placa).includes(b) || normalizar(v.tipo || "").includes(b) || normalizar(v.modulo || "").includes(b))
      .map((v) => ({ v, sit: situacaoInspecao(ultimaPorPlaca[v.placa] || null), ultima: ultimaPorPlaca[v.placa] || null }))
      .sort((a, b2) => ORDEM_SITUACAO[a.sit.situacao] - ORDEM_SITUACAO[b2.sit.situacao] || (a.sit.dias ?? 0) - (b2.sit.dias ?? 0) || a.v.placa.localeCompare(b2.v.placa));
  }, [frota, busca, ultimaPorPlaca]);

  const contagem = useMemo(() => {
    const c = { vencida: 0, nunca: 0, vence_hoje: 0, perto: 0, em_dia: 0 } as Record<SituacaoInspecao, number>;
    for (const v of frota) c[situacaoInspecao(ultimaPorPlaca[v.placa] || null).situacao]++;
    return c;
  }, [frota, ultimaPorPlaca]);

  const listaLancadas = useMemo(() => {
    const ids = new Set(recentes.map((r) => r.id));
    return [...pendentes.filter((p) => !ids.has(p.id)), ...recentes];
  }, [recentes, pendentes]);

  // ── formulário ──
  const [sheetOpen, setSheetOpen] = useState(false);
  const [form, setForm] = useState<FormInspecao>(FORM_VAZIO);
  const [secaoAberta, setSecaoAberta] = useState<string | null>("seg");
  const [salvando, setSalvando] = useState(false);
  const [fotoProcessando, setFotoProcessando] = useState<string | null>(null);
  const [fotoExpandida, setFotoExpandida] = useState<string | null>(null);

  const rascunho = useRascunhoFormulario({
    tipo: "inspecao_frota_mec",
    form,
    setForm: setForm as any,
    aberto: sheetOpen,
    setAberto: setSheetOpen,
    idRegistro: null,
    rotulo: (f: FormInspecao) => (f.placa ? `${f.placa} · ${f.tipo ? TIPOS_INSPECAO_MEC[f.tipo as TipoInspecaoMec] : ""}` : ""),
    normalizar: (f: any) => ({ ...FORM_VAZIO, ...f, respostas: f?.respostas && typeof f.respostas === "object" ? f.respostas : {} }),
  });

  const secoes = useMemo(() => (form.tipo ? secoesInspecaoMec(form.tipo as TipoInspecaoMec) : []), [form.tipo]);
  const totalItens = useMemo(() => secoes.reduce((s, x) => s + x.itens.length, 0), [secoes]);
  const contResp = useMemo(() => {
    let c = 0, nc = 0, na = 0;
    for (const s of secoes) for (const it of s.itens) {
      const r = form.respostas[it.id]?.r;
      if (r === "C") c++; else if (r === "NC") nc++; else if (r === "NA") na++;
    }
    return { c, nc, na, feitos: c + nc + na };
  }, [secoes, form.respostas]);

  const setResposta = (itemId: string, patch: Partial<RespostaForm>) =>
    setForm((p) => {
      const atual = p.respostas[itemId] || ({} as RespostaForm);
      const novo = { ...atual, ...patch } as RespostaForm;
      if (novo.r === "NC" && !novo.backlog_id) novo.backlog_id = novoUuid();
      if (novo.r === "NC" && !novo.crit) novo.crit = "B";
      return { ...p, respostas: { ...p.respostas, [itemId]: novo } };
    });

  const tudoConforme = (secaoId: string) => {
    const s = secoes.find((x) => x.id === secaoId);
    if (!s) return;
    setForm((p) => {
      const r = { ...p.respostas };
      for (const it of s.itens) if (!r[it.id]?.r) r[it.id] = { r: "C" };
      return { ...p, respostas: r };
    });
    const i = secoes.findIndex((x) => x.id === secaoId);
    setSecaoAberta(secoes[i + 1]?.id || "resumo");
  };

  const { openCamera } = useNativeCamera("eunaman_inspecao_mec_foto", (itemId, dataUrl) => {
    setForm((p) => {
      const atual = p.respostas[itemId];
      if (!atual) return p;
      const fotos = atual.fotos || [];
      if (fotos.length >= MAX_FOTOS_NC) return p;
      return { ...p, respostas: { ...p.respostas, [itemId]: { ...atual, fotos: [...fotos, dataUrl] } } };
    });
  });

  const adicionarArquivo = async (itemId: string, file: File) => {
    setFotoProcessando(itemId);
    try {
      const dataUrl = await new Promise<string>((ok, erro) => {
        const r = new FileReader();
        r.onload = () => ok(String(r.result));
        r.onerror = () => erro(r.error);
        r.readAsDataURL(file);
      });
      const comp = await compressPhoto(dataUrl);
      setForm((p) => {
        const atual = p.respostas[itemId];
        if (!atual) return p;
        const fotos = atual.fotos || [];
        return fotos.length >= MAX_FOTOS_NC ? p : { ...p, respostas: { ...p.respostas, [itemId]: { ...atual, fotos: [...fotos, comp] } } };
      });
    } catch {
      toast.show("Não foi possível usar essa foto.", "error");
    } finally {
      setFotoProcessando(null);
    }
  };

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

  const abrirInspecao = (v: VeiculoInspecao) => {
    const tipo = tipoInspecaoDoEquipamento(v.tipo);
    if (!tipo) {
      toast.show(`O checklist de ${v.tipo || "este tipo de caminhão"} ainda não foi cadastrado.`, "info");
      return;
    }
    rascunho.novo();
    setForm({ ...FORM_VAZIO, id: novoUuid(), placa: v.placa, equipamento_id: v.id, tipo, data_inspecao: hojeISO(), hora_inicio: agoraHora(), mecanico_id: mecanicoDoUsuario() });
    setSecaoAberta("cab");
    setSheetOpen(true);
  };

  const salvar = async () => {
    const tipo = form.tipo as TipoInspecaoMec;
    if (!form.placa || !tipo) { toast.show("Placa sem checklist.", "error"); return; }
    if (!form.data_inspecao) { toast.show("Informe a data da inspeção.", "error"); setSecaoAberta("cab"); return; }
    if (form.data_inspecao > hojeISO()) { toast.show("A data da inspeção não pode ser futura.", "error"); setSecaoAberta("cab"); return; }
    const mec = mecanicos.find((m) => m.id === form.mecanico_id);
    const nomeMecanico = mec?.nome || String(profile?.full_name || "").trim();
    if (mecanicos.length && !mec) { toast.show("Selecione o mecânico responsável.", "error"); setSecaoAberta("cab"); return; }
    const kmI = numeroBR(form.km_inicial), kmF = numeroBR(form.km_final), hor = numeroBR(form.horimetro);
    if ([kmI, kmF, hor].some((n) => n !== null && Number.isNaN(n))) { toast.show("KM ou horímetro inválido. Use só números (ex.: 12345,6).", "error"); setSecaoAberta("cab"); return; }
    if (kmI !== null && kmF !== null && kmF < kmI) { toast.show("O KM final não pode ser menor que o KM inicial.", "error"); setSecaoAberta("cab"); return; }

    // Todos os itens respondidos; NC com descrição e foto.
    for (const s of secoes) {
      for (const it of s.itens) {
        const r = form.respostas[it.id];
        if (!r?.r) { toast.show(`Falta responder: ${s.id === "seg" ? s.titulo : `${it.id} ${it.texto}`}`, "error"); setSecaoAberta(s.id); return; }
        if (r.r === "NC" && !String(r.obs || "").trim()) { toast.show(`Descreva o defeito do item ${it.id === "seg" ? "de segurança" : it.id}.`, "error"); setSecaoAberta(s.id); return; }
        if (r.r === "NC" && !(r.fotos || []).length) { toast.show(`Tire a foto do item ${it.id === "seg" ? "de segurança" : it.id} (não conforme).`, "error"); setSecaoAberta(s.id); return; }
      }
    }
    if (contResp.nc > 0 && form.resultado === "aprovado") { toast.show("Com item não conforme o resultado não pode ser Aprovado.", "error"); setSecaoAberta("resumo"); return; }
    if (!form.veiculo_liberado) { toast.show("Informe se o veículo foi liberado.", "error"); setSecaoAberta("resumo"); return; }

    setSalvando(true);
    try {
      const respostas: Record<string, any> = {};
      for (const s of secoes) {
        for (const it of s.itens) {
          const r = form.respostas[it.id];
          if (r.r !== "NC") { respostas[it.id] = { r: r.r }; continue; }
          const fotos: string[] = [];
          for (let i = 0; i < (r.fotos || []).length; i++) {
            fotos.push(await guardarFotoParaEnvio(r.fotos![i], { modulo: "inspecao-frota-mec", placa: form.placa, campo: `Item ${it.id} foto ${i + 1}`, registro: "Inspeção MEC", usuarioId: userId }));
          }
          const obs = String(r.obs || "").trim();
          respostas[it.id] = {
            r: "NC", obs, crit: r.crit === "A" ? "A" : "B", fotos, backlog_id: r.backlog_id || novoUuid(),
            desc: `INSPEÇÃO FROTA MEC - ${rotuloItemInspecaoMec(tipo, it.id)} | ${obs}`,
          };
        }
      }
      const resultado = form.resultado || (contResp.nc > 0 ? "com_pendencia" : "aprovado");
      const payload: InspecaoMecPayload = {
        id: form.id || novoUuid(),
        placa: form.placa,
        equipamento_id: form.equipamento_id,
        tipo_checklist: tipo,
        versao_checklist: VERSAO_CHECKLIST_MEC,
        data_inspecao: form.data_inspecao,
        hora_inicio: form.hora_inicio || null,
        hora_fim: form.hora_fim || agoraHora(),
        frota_prefixo: form.frota_prefixo.trim() || null,
        numero_os: form.numero_os.trim() || null,
        km_inicial: kmI, km_final: kmF, horimetro: hor,
        motorista: form.motorista.trim() || null,
        mecanico: nomeMecanico,
        mecanico_matricula: mec?.matricula || null,
        turno: form.turno || null,
        respostas,
        total_itens: totalItens, qtd_conforme: contResp.c, qtd_nc: contResp.nc, qtd_na: contResp.na,
        resultado,
        veiculo_liberado: form.veiculo_liberado === "sim",
        prioridade_nc: contResp.nc > 0 ? form.prioridade_nc || null : null,
        servico_executado: form.servico_executado.trim() || null,
        pecas_utilizadas: form.pecas_utilizadas.trim() || null,
        pendencias_retorno: form.pendencias_retorno.trim() || null,
        data_prevista: form.data_prevista || null,
        observacoes: form.observacoes.trim() || null,
        supervisor: form.supervisor.trim() || null,
        criado_por_nome: String(profile?.full_name || "").trim() || null,
        filial_id: filialId || "MATRIZ",
      };

      let enviado = false;
      if (isOnline) {
        const res = await salvarInspecaoMec(payload);
        if (res.success) enviado = true;
        else if (!ehErroTemporario(new Error(res.error))) {
          toast.show("O servidor recusou a inspeção: " + res.error, "error");
          return; // continua aberta, com o rascunho, pra corrigir
        }
      }
      if (!enviado) {
        await localDb.addToQueue("inspecao_frota_mec", "create", payload);
        window.dispatchEvent(new CustomEvent("offline-db-updated-sync_queue"));
      }
      await rascunho.concluir();
      setSheetOpen(false);
      const nBacklogs = contResp.nc;
      toast.show(
        (enviado ? "Inspeção registrada" : "Inspeção salva no celular, envia quando a internet voltar") +
          (nBacklogs ? ` · ${nBacklogs} backlog${nBacklogs > 1 ? "s" : ""} gerado${nBacklogs > 1 ? "s" : ""}` : ""),
        "success"
      );
      setUltimas((p) => {
        const n = { ...p };
        if (!n[payload.placa] || payload.data_inspecao > n[payload.placa]) n[payload.placa] = payload.data_inspecao;
        gravarCache(CACHE_ULTIMAS, n);
        return n;
      });
      void carregarPendentes();
      if (enviado) void atualizarDoServidor();
    } catch (e: any) {
      console.error("[InspecaoMec] salvar:", e);
      toast.show("Erro ao salvar: " + (e?.message || String(e)), "error");
    } finally {
      setSalvando(false);
    }
  };

  const opcoesMecanicos = useMemo(
    () => mecanicos.slice().sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR")).map((c) => ({ value: c.id, label: rotuloColaborador({ nome: c.nome, matricula: c.matricula }) })),
    [mecanicos]
  );

  const inputCls = "w-full px-3 py-3 bg-zinc-900 border border-zinc-800 rounded-xl text-sm font-bold text-zinc-100 outline-none focus:ring-2 focus:ring-indigo-500";
  const labelCls = "block text-[10px] font-black uppercase tracking-widest text-zinc-400 mb-1.5";
  const veiculoForm = frota.find((v) => v.placa === form.placa);

  const CabecalhoSecao = ({ id, titulo, info, extra }: { id: string; titulo: string; info?: React.ReactNode; extra?: React.ReactNode }) => (
    <button type="button" onClick={() => setSecaoAberta((s) => (s === id ? null : id))} className="w-full flex items-center gap-2 p-3 text-left">
      {secaoAberta === id ? <ChevronDown size={16} className="text-zinc-400 shrink-0" /> : <ChevronRight size={16} className="text-zinc-400 shrink-0" />}
      <span className="flex-1 min-w-0 text-[13px] font-black text-zinc-100 leading-tight">{titulo}</span>
      {extra}
      {info}
    </button>
  );

  return (
    <div className="space-y-3 pb-24">
      <SegmentedTabs
        items={[{ key: "placas", label: "Placas" }, { key: "lancadas", label: `Lançadas${pendentes.length ? ` (${pendentes.length} no celular)` : ""}` }]}
        value={aba}
        onChange={(k) => setAba(k as any)}
      />

      {!sheetOpen && rascunho.cards}

      {aba === "placas" ? (
        <>
          <div className="grid grid-cols-4 gap-2">
            {[
              { k: "vencida", n: contagem.vencida + contagem.nunca, t: "Vencidas", c: "text-red-400" },
              { k: "hoje", n: contagem.vence_hoje, t: "Vence hoje", c: "text-amber-300" },
              { k: "perto", n: contagem.perto, t: `Até ${3} dias`, c: "text-amber-400" },
              { k: "em_dia", n: contagem.em_dia, t: "Em dia", c: "text-emerald-400" },
            ].map((x) => (
              <div key={x.k} className="rounded-xl border border-zinc-800 bg-zinc-900 p-2 text-center">
                <p className={cn("text-lg font-black leading-none", x.c)}>{x.n}</p>
                <p className="text-[10px] font-bold text-zinc-500 mt-1 leading-tight">{x.t}</p>
              </div>
            ))}
          </div>
          <p className="text-[11px] font-semibold text-zinc-500 px-1">
            Inspeção a cada {CICLO_INSPECAO_DIAS} dias por placa. Toque na placa para lançar.
          </p>

          <div className="relative">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500" />
            <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar placa, tipo ou módulo" className={inputCls + " pl-9"} />
          </div>

          {linhas.length === 0 ? (
            <p className="text-center text-xs font-semibold text-zinc-500 py-10">Nenhum caminhão encontrado.</p>
          ) : (
            linhas.map(({ v, sit, ultima }) => {
              const est = ESTILO_SITUACAO[sit.situacao];
              const tipo = tipoInspecaoDoEquipamento(v.tipo);
              return (
                <button key={v.id} type="button" onClick={() => abrirInspecao(v)} className="w-full text-left rounded-2xl border border-zinc-800 bg-zinc-900 p-3 flex items-center gap-3 active:bg-zinc-800">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-black text-zinc-100 font-mono">{v.placa}</span>
                      <span className="text-[10px] font-bold text-zinc-500 uppercase">{v.tipo || "—"}</span>
                    </div>
                    <p className="text-[11px] font-semibold text-zinc-500 mt-0.5">
                      {v.modulo || "Sem módulo"} · Última: {ultima ? fmtBR(ultima) : "nunca"}
                    </p>
                    <p className="text-[11px] font-bold text-zinc-300 mt-0.5">{tipo ? textoPrazo(sit) : "Checklist ainda não cadastrado"}</p>
                  </div>
                  <span className={cn("shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[10px] font-black", est.chip)}>
                    <est.Icone size={12} /> {ROTULO_SITUACAO[sit.situacao]}
                  </span>
                </button>
              );
            })
          )}
        </>
      ) : listaLancadas.length === 0 ? (
        <p className="text-center text-xs font-semibold text-zinc-500 py-10">Nenhuma inspeção nos últimos 60 dias.</p>
      ) : (
        listaLancadas.map((i) => (
          <div key={i.id} className="rounded-2xl border border-zinc-800 bg-zinc-900 p-3">
            <div className="flex items-center gap-2">
              <span className="text-sm font-black text-zinc-100 font-mono">{i.placa}</span>
              <span className="text-[10px] font-bold text-zinc-500 uppercase">{TIPOS_INSPECAO_MEC[i.tipo_checklist as TipoInspecaoMec] || i.tipo_checklist}</span>
              <span className="ml-auto text-[11px] font-bold text-zinc-400">{fmtBR(i.data_inspecao)}</span>
            </div>
            <p className="text-[11px] font-semibold text-zinc-500 mt-1">{i.mecanico || "—"}</p>
            <div className="flex flex-wrap gap-1 mt-1.5">
              <span className={cn("px-1.5 py-0.5 rounded-md text-[10px] font-black", i.qtd_nc > 0 ? "bg-red-600/15 text-red-400" : "bg-emerald-600/15 text-emerald-400")}>
                {i.qtd_nc > 0 ? `${i.qtd_nc} NC · ${i.qtd_nc} backlog${i.qtd_nc > 1 ? "s" : ""}` : "Tudo conforme"}
              </span>
              {i.veiculo_liberado === false && <span className="px-1.5 py-0.5 rounded-md bg-red-600/15 text-red-400 text-[10px] font-black">Veículo não liberado</span>}
              {i._pendente && <span className="px-1.5 py-0.5 rounded-md bg-zinc-800 text-zinc-300 text-[10px] font-black">No celular · aguardando envio</span>}
            </div>
          </div>
        ))
      )}

      <BottomSheet open={sheetOpen} onClose={rascunho.fechar} title={form.placa ? `Inspeção ${form.placa}` : "Inspeção de frota"} fullHeight>
        <div className="space-y-3 pb-6">
          <div>{rascunho.indicador}</div>

          {/* Progresso */}
          <div className="rounded-2xl border border-zinc-800 bg-zinc-950 p-3">
            <div className="flex items-center justify-between text-[11px] font-black">
              <span className="text-zinc-300">{form.tipo ? `Checklist ${TIPOS_INSPECAO_MEC[form.tipo as TipoInspecaoMec]}` : ""}</span>
              <span className="text-zinc-400">{contResp.feitos}/{totalItens} itens</span>
            </div>
            <div className="h-2 rounded-full bg-zinc-800 mt-2 overflow-hidden">
              <div className="h-full bg-emerald-600 transition-all" style={{ width: `${totalItens ? (contResp.feitos / totalItens) * 100 : 0}%` }} />
            </div>
            <div className="flex gap-3 mt-2 text-[11px] font-bold">
              <span className="text-emerald-400">C {contResp.c}</span>
              <span className="text-red-400">NC {contResp.nc}</span>
              <span className="text-zinc-400">NA {contResp.na}</span>
            </div>
          </div>

          {/* Cabeçalho */}
          <div className="rounded-2xl border border-zinc-800 bg-zinc-900 overflow-hidden">
            <CabecalhoSecao id="cab" titulo="Dados da inspeção" info={<span className="text-[10px] font-bold text-zinc-500">{fmtBR(form.data_inspecao)}</span>} />
            {secaoAberta === "cab" && (
              <div className="p-3 pt-0 space-y-3">
                <p className="text-[11px] font-semibold text-zinc-500">
                  {form.placa} · {veiculoForm?.tipo || ""}{veiculoForm?.modulo ? ` · ${veiculoForm.modulo}` : ""}
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <div><label className={labelCls}>Data *</label><input type="date" max={hojeISO()} value={form.data_inspecao} onChange={(e) => setForm((p) => ({ ...p, data_inspecao: e.target.value }))} className={inputCls} /></div>
                  <div><label className={labelCls}>Hora início</label><input type="time" value={form.hora_inicio} onChange={(e) => setForm((p) => ({ ...p, hora_inicio: e.target.value }))} className={inputCls} /></div>
                  <div><label className={labelCls}>KM inicial</label><input inputMode="decimal" value={form.km_inicial} onChange={(e) => setForm((p) => ({ ...p, km_inicial: e.target.value }))} className={inputCls} /></div>
                  <div><label className={labelCls}>KM final</label><input inputMode="decimal" value={form.km_final} onChange={(e) => setForm((p) => ({ ...p, km_final: e.target.value }))} className={inputCls} /></div>
                  <div><label className={labelCls}>Horímetro</label><input inputMode="decimal" value={form.horimetro} onChange={(e) => setForm((p) => ({ ...p, horimetro: e.target.value }))} className={inputCls} /></div>
                  <div><label className={labelCls}>O.S.</label><input value={form.numero_os} onChange={(e) => setForm((p) => ({ ...p, numero_os: e.target.value }))} className={inputCls} /></div>
                  <div><label className={labelCls}>Frota / prefixo</label><input value={form.frota_prefixo} onChange={(e) => setForm((p) => ({ ...p, frota_prefixo: e.target.value }))} className={inputCls} /></div>
                  <div>
                    <label className={labelCls}>Turno</label>
                    <select value={form.turno} onChange={(e) => setForm((p) => ({ ...p, turno: e.target.value }))} className={inputCls}>
                      <option value="">—</option>
                      {TURNOS.map((t) => <option key={t} value={t}>{t}</option>)}
                    </select>
                  </div>
                </div>
                <div>
                  <label className={labelCls}>Mecânico responsável *</label>
                  <SearchableSelect options={opcoesMecanicos} value={form.mecanico_id} onChange={(v: string) => setForm((p) => ({ ...p, mecanico_id: v }))} placeholder="Selecione o mecânico..." />
                </div>
                <div><label className={labelCls}>Motorista / operador</label><input value={form.motorista} onChange={(e) => setForm((p) => ({ ...p, motorista: e.target.value }))} className={inputCls} /></div>
                <button type="button" onClick={() => setSecaoAberta("seg")} className="w-full py-3 rounded-xl bg-zinc-800 text-xs font-black text-zinc-100">Começar checklist</button>
              </div>
            )}
          </div>

          {/* Seções do checklist */}
          {secoes.map((s) => {
            const feitos = s.itens.filter((it) => form.respostas[it.id]?.r).length;
            const ncs = s.itens.filter((it) => form.respostas[it.id]?.r === "NC").length;
            const completa = feitos === s.itens.length;
            return (
              <div key={s.id} className={cn("rounded-2xl border bg-zinc-900 overflow-hidden", completa ? "border-emerald-700/40" : "border-zinc-800")}>
                <CabecalhoSecao
                  id={s.id}
                  titulo={s.id === "seg" ? s.titulo : `${s.id}. ${s.titulo}`}
                  extra={ncs > 0 ? <span className="px-1.5 py-0.5 rounded-md bg-red-600/20 text-red-400 text-[10px] font-black">{ncs} NC</span> : undefined}
                  info={<span className={cn("text-[11px] font-black shrink-0", completa ? "text-emerald-400" : "text-zinc-500")}>{completa ? <CheckCircle2 size={16} /> : `${feitos}/${s.itens.length}`}</span>}
                />
                {secaoAberta === s.id && (
                  <div className="p-2 pt-0 space-y-2">
                    {!completa && (
                      <button type="button" onClick={() => tudoConforme(s.id)} className="w-full py-2.5 rounded-xl border border-emerald-700/50 bg-emerald-600/10 text-[12px] font-black text-emerald-400">
                        Marcar os que faltam como Conforme
                      </button>
                    )}
                    {s.itens.map((it) => {
                      const resp = form.respostas[it.id];
                      const fotos = resp?.fotos || [];
                      return (
                        <div key={it.id} className={cn("rounded-xl border p-2.5", resp?.r === "NC" ? "border-red-700/50 bg-red-950/20" : "border-zinc-800 bg-zinc-950")}>
                          <p className="text-[12.5px] font-semibold text-zinc-200 leading-snug">
                            {s.id !== "seg" && <span className="font-black text-zinc-500 mr-1">{it.id}</span>}
                            {it.texto}
                          </p>
                          <div className="grid grid-cols-3 gap-2 mt-2">
                            {BOTOES_RESPOSTA.map((b) => (
                              <button
                                key={b.r}
                                type="button"
                                onClick={() => setResposta(it.id, { r: b.r })}
                                className={cn("py-2.5 rounded-lg border text-[13px] font-black", resp?.r === b.r ? b.on : "bg-zinc-900 border-zinc-800 text-zinc-400")}
                              >
                                {b.rotulo}
                              </button>
                            ))}
                          </div>
                          {resp?.r === "NC" && (
                            <div className="mt-2.5 space-y-2.5">
                              <p className="text-[11px] font-bold text-red-300">Este item vai para o Backlog. Descreva o defeito e tire a foto.</p>
                              <textarea
                                value={resp.obs || ""}
                                onChange={(e) => setResposta(it.id, { obs: e.target.value })}
                                rows={2}
                                placeholder="Qual o defeito e a ação necessária?"
                                className={inputCls + " resize-none"}
                              />
                              <div className="grid grid-cols-2 gap-2">
                                {[{ v: "A" as const, t: "A - CRÍTICO", on: "bg-red-600 border-red-500 text-white" }, { v: "B" as const, t: "B - NORMAL", on: "bg-sky-700 border-sky-600 text-white" }].map((o) => (
                                  <button key={o.v} type="button" onClick={() => setResposta(it.id, { crit: o.v })} className={cn("py-2 rounded-lg border text-[11px] font-black", (resp.crit || "B") === o.v ? o.on : "bg-zinc-900 border-zinc-800 text-zinc-400")}>
                                    {o.t}
                                  </button>
                                ))}
                              </div>
                              <FotosEvidencia
                                fotos={fotos}
                                max={MAX_FOTOS_NC}
                                processando={fotoProcessando === it.id}
                                onCapturar={() => { void rascunho.salvarAgora(); openCamera(it.id, () => toast.show("Câmera disponível apenas no aplicativo instalado.", "info"), { max: MAX_FOTOS_NC - fotos.length }); }}
                                onGaleria={(file) => void adicionarArquivo(it.id, file)}
                                onGaleriaNativa={() => { void rascunho.salvarAgora(); openCamera(it.id, () => {}, { max: MAX_FOTOS_NC - fotos.length, galeria: true }); }}
                                onRemover={(idx) => setResposta(it.id, { fotos: fotos.filter((_, k) => k !== idx) })}
                                onExpandir={setFotoExpandida}
                              />
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}

          {/* Resumo e liberação */}
          {form.tipo && (
            <div className="rounded-2xl border border-zinc-800 bg-zinc-900 overflow-hidden">
              <CabecalhoSecao id="resumo" titulo="Resumo da inspeção e liberação" info={<ClipboardCheck size={16} className="text-zinc-500" />} />
              {secaoAberta === "resumo" && (
                <div className="p-3 pt-0 space-y-3">
                  <div>
                    <label className={labelCls}>Resultado geral</label>
                    <div className="grid grid-cols-3 gap-2">
                      {[{ v: "aprovado", t: "Aprovado" }, { v: "com_pendencia", t: "C/ pendência" }, { v: "reprovado", t: "Reprovado" }].map((o) => {
                        const atual = form.resultado || (contResp.nc > 0 ? "com_pendencia" : "aprovado");
                        const bloqueado = o.v === "aprovado" && contResp.nc > 0;
                        return (
                          <button key={o.v} type="button" disabled={bloqueado} onClick={() => setForm((p) => ({ ...p, resultado: o.v as any }))}
                            className={cn("py-2.5 rounded-lg border text-[11px] font-black disabled:opacity-30", atual === o.v ? "bg-indigo-600 border-indigo-500 text-white" : "bg-zinc-900 border-zinc-800 text-zinc-400")}>
                            {o.t}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div>
                    <label className={labelCls}>Veículo liberado? *</label>
                    <div className="grid grid-cols-2 gap-2">
                      {[{ v: "sim", t: "Sim", on: "bg-emerald-600 border-emerald-500 text-white" }, { v: "nao", t: "Não", on: "bg-red-600 border-red-500 text-white" }].map((o) => (
                        <button key={o.v} type="button" onClick={() => setForm((p) => ({ ...p, veiculo_liberado: o.v as any }))}
                          className={cn("py-2.5 rounded-lg border text-[12px] font-black", form.veiculo_liberado === o.v ? o.on : "bg-zinc-900 border-zinc-800 text-zinc-400")}>
                          {o.t}
                        </button>
                      ))}
                    </div>
                  </div>
                  {contResp.nc > 0 && (
                    <div>
                      <label className={labelCls}>Prioridade das NC ({contResp.nc})</label>
                      <div className="grid grid-cols-4 gap-2">
                        {[{ v: "baixa", t: "Baixa" }, { v: "media", t: "Média" }, { v: "alta", t: "Alta" }, { v: "critica", t: "Crítica" }].map((o) => (
                          <button key={o.v} type="button" onClick={() => setForm((p) => ({ ...p, prioridade_nc: o.v as any }))}
                            className={cn("py-2.5 rounded-lg border text-[11px] font-black", form.prioridade_nc === o.v ? "bg-amber-600 border-amber-500 text-white" : "bg-zinc-900 border-zinc-800 text-zinc-400")}>
                            {o.t}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  <div><label className={labelCls}>Serviço executado</label><textarea rows={2} value={form.servico_executado} onChange={(e) => setForm((p) => ({ ...p, servico_executado: e.target.value }))} className={inputCls + " resize-none"} /></div>
                  <div><label className={labelCls}>Peças / insumos utilizados</label><textarea rows={2} value={form.pecas_utilizadas} onChange={(e) => setForm((p) => ({ ...p, pecas_utilizadas: e.target.value }))} className={inputCls + " resize-none"} /></div>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="col-span-2"><label className={labelCls}>Pendências para retorno</label><input value={form.pendencias_retorno} onChange={(e) => setForm((p) => ({ ...p, pendencias_retorno: e.target.value }))} className={inputCls} /></div>
                    <div><label className={labelCls}>Data prevista</label><input type="date" value={form.data_prevista} onChange={(e) => setForm((p) => ({ ...p, data_prevista: e.target.value }))} className={inputCls} /></div>
                    <div><label className={labelCls}>Hora término</label><input type="time" value={form.hora_fim} onChange={(e) => setForm((p) => ({ ...p, hora_fim: e.target.value }))} className={inputCls} /></div>
                  </div>
                  <div><label className={labelCls}>Supervisor / encarregado</label><input value={form.supervisor} onChange={(e) => setForm((p) => ({ ...p, supervisor: e.target.value }))} className={inputCls} /></div>
                  <div><label className={labelCls}>Observações gerais</label><textarea rows={3} value={form.observacoes} onChange={(e) => setForm((p) => ({ ...p, observacoes: e.target.value }))} className={inputCls + " resize-none"} /></div>
                </div>
              )}
            </div>
          )}

          <button type="button" onClick={salvar} disabled={salvando} className="w-full py-4 rounded-2xl bg-indigo-600 text-white text-sm font-black disabled:opacity-50">
            {salvando ? "Salvando..." : contResp.nc > 0 ? `Salvar inspeção e gerar ${contResp.nc} backlog${contResp.nc > 1 ? "s" : ""}` : "Salvar inspeção"}
          </button>
          <p className="text-[11px] font-semibold text-zinc-500 text-center">Ao salvar, a placa é marcada no calendário de Inspeção da Frota.</p>
        </div>
      </BottomSheet>

      <FotoExpandidaOverlay foto={fotoExpandida} onClose={() => setFotoExpandida(null)} />
      {rascunho.dialogos}
    </div>
  );
}
