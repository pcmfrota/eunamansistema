"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { ArrowUp, ArrowDown, FileClock, Smartphone, Cloud } from "lucide-react";
import { useAutoSalvar, melhorRascunho, listarRascunhosLocais, lerRascunhosNuvem, descartarRascunho, concluirRascunho, limparMarcadoresFoto, contemFotoDeOutroAparelho, type Rascunho } from "@/lib/rascunhos";
import { IndicadorRascunho } from "@/components/IndicadorRascunho";
import { CARGOS_ASSINATURA } from "@/lib/fichaAssinaturas";
import { pendenciasFechamentoOS, mensagemPendencias, fechandoOS, errosDatasOS, mensagemErrosDatas } from "@/lib/osObrigatorios";
import { Wrench, Plus, Trash2, Eye, Search, Pencil, CheckCircle2, Camera, FolderOpen, CalendarClock, CheckCheck, ShieldCheck, PlayCircle, Lock, ArrowLeft, X, CloudOff } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import { SyncStatusCard } from "../../ui/primitives/SyncStatusCard";
import { BacklogPendentesCard, backlogsDaPlaca, textoBacklog, MAX_FOTOS_BACKLOG } from "./BacklogPendentes";
import { encerrarBacklogs } from "../backlog/actions";
import { HubCard, OSCard, grupoStatus, dentroDoPeriodo, PERIODOS, ROTULO_VISAO, type VisaoOS, type FiltroPeriodo } from "./OSHub";
import { useAuth } from "@/components/auth-context";
import { useOffline } from "@/components/offline-provider";
import { localDb, deserializeToFormData } from "@/lib/offline-db";
import { SearchableSelect } from "@/components/SearchableSelect";
import { ListRow } from "../../ui/primitives/ListRow";
import { BottomSheet } from "../../ui/primitives/BottomSheet";
import { CHAVE_ABRIR_OS_PENDENTE } from "../../ui/primitives/OfflineSyncSheet";
import { ActionSheet, ActionSheetItem } from "../../ui/primitives/ActionSheet";
import { ConfirmDialog } from "../../ui/primitives/ConfirmDialog";
import { EmptyState } from "../../ui/primitives/EmptyState";
import { Fab } from "../../ui/primitives/Fab";
import { useToast } from "../../ui/primitives/Toast";
import { getCurrentLocalDatetime } from "@/src/utils/dateUtils";
import { useNativeCamera, hasNativeCamera, compressPhoto } from "../../lib/nativeCamera";
import { novoUuid } from "../../lib/uuid";

const MAX_FOTOS_SERVICO = 5;
import FichaPreviewModal from "@/components/FichaPreviewModal";
import { gerarHtmlFichaOS, gerarFichaOSPDF, gerarBlobFichaOS, comprimirFotosParaFicha, type OSParaFicha, type FichaComprimida } from "./pdfFichaOS";
import { FotoSlotProtegido } from "../../ui/primitives/FotoSlotProtegido";
import { SeloEnvioFoto } from "../../ui/primitives/SeloEnvioFoto";
import { guardarFotoParaEnvio, useSituacaoFoto, type ContextoFoto } from "@/lib/fotosEnvio";
import { opcoesMecanicos, valorMecanico, resolverMecanico, idMecanicoPorNome, type Colaborador } from "@/lib/colaboradores";
import { ControleTempoEtapa, ResumoTemposOS, SeloStatus, resumoEtapa } from "./TempoEtapa";
import { statusAtividade } from "@/lib/tempoAtividades";
import { codigosProdutivosMaoObra, etapaSemCodigoMaoObra, novoIdEtapa } from "@/lib/maoObraOS";
import { ultimoApontamentoMaoObra, fimEmMinutos, hhmmParaMin, minParaHhmm } from "@/lib/ultimoApontamentoMaoObra";
import { TIPOS_MANUTENCAO, MOTIVO_PREVENTIVA, classeDoTipo, normalizarMotivos } from "@/lib/tipoManutencao";
import { EscolhaTipoOS } from "./EscolhaTipoOS";
import {
  criarOrdemServico,
  atualizarOrdemServico,
  excluirOrdemServico,
  aprovarOrdemServico,
  getOSImagensClient,
  contarOSPorStatus,
} from "./actions";

const STATUS_OPTIONS = ["Aberta", "Programado", "Fechada"] as const;
// Só usado quando a prop `motivos` (lista real, derivada em OSPage.tsx a partir de
// ordens_servico + aux_config — mesma fonte do site, app/os/page.tsx) ainda está vazia —
// mesmo fallback do site (app/os/NovoModal.tsx). Bug anterior: este array chegou a ser a
// ÚNICA lista usada aqui, sem nunca tentar a real, escondendo do mecânico motivos de
// verdade já cadastrados (BASE TEMPO, MOBILIZAÇÃO, OPORTUNIDADE, PROJETO/MELHORIA,
// REVITALIZAÇÃO, FALHA MECÂNICA/OPERACIONAL).
const MOTIVOS_FALLBACK = ["Desgaste Natural", "Quebra Operacional", "Falha Elétrica"];

// Forma "de formulário" de DescricaoAtividade (campos sempre string, nunca null/undefined,
// pra ligar direto em inputs controlados) — convertida pra DescricaoAtividade de verdade só
// na hora de montar o payload (buildFields). Cada bloco de descrição é a atividade de um
// mecânico específico — por isso carrega sua própria assinatura (nome/matrícula/desenho),
// separada da assinatura "Mecânicos Executores" (lista de quem trabalhou na OS como um todo).
type DescricaoAtividadeForm = {
  descricao: string;
  hora_inicio: string;
  hora_fim: string;
  foto: string;
  mecanico_nome: string;
  mecanico_matricula: string;
  mecanico_assinatura: string;
  /** id do colaborador (cadastro central) — vazio em OS antigas, que só têm o nome. */
  mecanico_id?: string;
  /** Data de execução (AAAA-MM-DD); vazia = dia da abertura da OS. */
  data?: string;
  /** Descrição criada a partir de um item de backlog fechado nesta OS. */
  backlog_id?: string;
  /** Código da atividade de mão de obra (catálogo, só produtivos) — gera a ficha de mão de obra. */
  apontamento_codigo?: string;
  /** Identificador fixo da etapa (não muda ao reordenar) — liga a etapa à atividade da ficha. */
  etapa_id?: string;
  /** Pausas gravadas pelo site; o app não edita, só preserva. */
  pausas?: any[];
};
const blankDescricaoAtividade = (): DescricaoAtividadeForm => ({
  descricao: "",
  hora_inicio: "",
  hora_fim: "",
  foto: "",
  mecanico_nome: "",
  mecanico_matricula: "",
  mecanico_assinatura: "",
  mecanico_id: "",
  data: "",
  apontamento_codigo: "",
  etapa_id: novoIdEtapa(),
});

// ── Detalhes da OS guardados no aparelho ──────────────────────────────────────
// A lista de OS não traz etapas, fotos e assinaturas (economia de dados). Para editar offline
// sem apagar esses campos no servidor, a última versão conhecida de cada OS aberta fica em
// aux_config (os_detalhes:<id>). Só leitura de apoio: nunca é enviada sozinha.
const CAMPOS_DETALHE_OS = ["descricoes_atividade", "fotos", "foto_horimetro", "foto_km", "assinatura_mecanico"] as const;
async function guardarDetalhesOS(id: string, origem: any) {
  try {
    if (!id || String(id).startsWith("temp_") || !origem) return;
    const dados: Record<string, any> = {};
    for (const c of CAMPOS_DETALHE_OS) if (c in origem) dados[c] = origem[c];
    if (!("descricoes_atividade" in dados)) return;
    await localDb.put("aux_config", { id: `os_detalhes:${id}`, dados, em: Date.now() });
  } catch (e) {
    console.warn("[OS] guardar detalhes:", e);
  }
}
async function lerDetalhesOS(id: string): Promise<any | null> {
  try {
    const r = await localDb.get<any>("aux_config", `os_detalhes:${id}`);
    return r?.dados && "descricoes_atividade" in r.dados ? r.dados : null;
  } catch {
    return null;
  }
}
/** Criação de OS offline ainda na fila (inclusive com falha), pelo número provisório. */
async function acharCriacaoPendenteOS(numeroOs: string | null | undefined): Promise<any | null> {
  if (!numeroOs) return null;
  try {
    const fila = await localDb.getAll<any>("sync_queue");
    return fila.find((q) => q.entity === "os" && q.action === "create" && q.payload?.temp_numero_os === numeroOs) || null;
  } catch {
    return null;
  }
}

// Qual bloco de "Descrições da Atividade" deve abrir primeiro: o primeiro ainda sem texto
// (continua de onde parou), ou o último se todos já estiverem preenchidos.
function indexPrimeiraDescricaoIncompleta(blocos: DescricaoAtividadeForm[]): number {
  const idx = blocos.findIndex((b) => !b.descricao.trim());
  return idx >= 0 ? idx : Math.max(0, blocos.length - 1);
}

// 5 papéis de aprovação — "Supervisor de Manutenção" é o único realmente novo; os outros 4
// já existiam no site (app/os/NovoModal.tsx, CARGOS_LABELS) e agora também aqui, com os
// mesmos campos (nome + matrícula + assinatura) pra ficar idêntico nas duas plataformas.
const CARGOS_LABELS: Record<string, string> = {
  encarregado: "Encarregado / Supervisor",
  pcm: "PCM / Planejamento",
  operador: "Operador / Motorista",
  supervisor_suzano: "Supervisor / Autorizador / Suzano",
  supervisor_manutencao: "Supervisor de Manutenção",
};
type CargoDado = { nome: string; matricula: string; assinatura: string };
const blankCargoDado = (): CargoDado => ({ nome: "", matricula: "", assinatura: "" });
const blankCargos = (): Record<string, CargoDado> =>
  Object.fromEntries(Object.keys(CARGOS_LABELS).map((k) => [k, blankCargoDado()]));

// Com o selo da situação do envio (Salva no celular / Aguardando internet / Enviando /
// Enviada / Falhou) e, pra foto ainda não enviada, a cópia do aparelho na miniatura.
function FotoSlot({ label, url, onCapture, onClear }: { label: string; url?: string; onCapture: () => void; onClear: () => void }) {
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

// Assinatura por toque/mouse num canvas — mesmo padrão já usado em Lubrificação/Lavagens.
function SignaturePad({ label, value, onChange }: { label: string; value: string; onChange: (dataUrl: string) => void }) {
  const canvasRef = React.useRef<HTMLCanvasElement>(null);
  const drawingRef = React.useRef(false);
  const hasDrawnRef = React.useRef(false);

  useEffect(() => {
    const ctx = canvasRef.current?.getContext("2d");
    if (!ctx) return;
    ctx.strokeStyle = "#f59e0b";
    ctx.lineWidth = 2.5;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
  }, []);

  // Redesenha a assinatura já salva (e limpa quando o valor for apagado por fora). Sem isso,
  // o canvas só mostrava o que o próprio usuário riscasse NA HORA — reabrir um cargo/
  // descrição que tinha sido recolhido (o componente desmonta e remonta do zero) sempre
  // vinha com o canvas em branco mesmo com a assinatura intacta em `value`, parecendo que
  // tinha "sumido sozinha". Mesma correção aplicada em components/SignaturePad.tsx (usado
  // pelo site) — esta aqui é uma cópia local só do field-app, por isso precisa do fix também.
  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!ctx || !canvas) return;
    if (!value) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      hasDrawnRef.current = false;
      return;
    }
    const img = new Image();
    img.onload = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      hasDrawnRef.current = true;
    };
    img.src = value;
  }, [value]);

  const getPos = (e: React.MouseEvent | React.TouchEvent) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    const point = "touches" in e ? e.touches[0] : (e as React.MouseEvent);
    return { x: (point.clientX - rect.left) * (canvas.width / rect.width), y: (point.clientY - rect.top) * (canvas.height / rect.height) };
  };

  const start = (e: React.MouseEvent | React.TouchEvent) => {
    e.preventDefault();
    drawingRef.current = true;
    const ctx = canvasRef.current?.getContext("2d");
    if (!ctx) return;
    const { x, y } = getPos(e);
    ctx.beginPath();
    ctx.moveTo(x, y);
  };

  const move = (e: React.MouseEvent | React.TouchEvent) => {
    if (!drawingRef.current) return;
    e.preventDefault();
    const ctx = canvasRef.current?.getContext("2d");
    if (!ctx) return;
    const { x, y } = getPos(e);
    ctx.lineTo(x, y);
    ctx.stroke();
    hasDrawnRef.current = true;
  };

  const end = () => {
    if (!drawingRef.current) return;
    drawingRef.current = false;
    if (hasDrawnRef.current && canvasRef.current) onChange(canvasRef.current.toDataURL("image/png"));
  };

  const limpar = () => {
    const ctx = canvasRef.current?.getContext("2d");
    if (ctx && canvasRef.current) ctx.clearRect(0, 0, canvasRef.current.width, canvasRef.current.height);
    hasDrawnRef.current = false;
    onChange("");
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <label className="text-xs font-bold text-zinc-400">{label}</label>
        {value && (
          <button type="button" onClick={limpar} className="text-[10px] font-black text-red-400 uppercase tracking-widest">
            Limpar
          </button>
        )}
      </div>
      <div className="rounded-xl border border-zinc-800 bg-white overflow-hidden">
        <canvas
          ref={canvasRef}
          width={600}
          height={160}
          className="w-full h-[120px] touch-none cursor-crosshair"
          onMouseDown={start}
          onMouseMove={move}
          onMouseUp={end}
          onMouseLeave={end}
          onTouchStart={start}
          onTouchMove={move}
          onTouchEnd={end}
        />
      </div>
    </div>
  );
}

function blankForm() {
  return {
    horario_parada: "",
    data_abertura: getCurrentLocalDatetime(),
    data_fechamento: "",
    status: "Aberta",
    equipamento_id: "",
    placa: "",
    modulo: "",
    horimetro: "",
    km: "",
    operacao_tipo: "",
    local: "",
    foto_horimetro: "",
    foto_km: "",
    descricoes_atividade: [blankDescricaoAtividade()] as DescricaoAtividadeForm[],
    /** PREVENTIVA | CORRETIVA PROGRAMADA | CORRETIVA EMERGENCIAL (lib/tipoManutencao.ts). */
    tipo_manutencao: "" as string,
    motivo: "",
    observacoes: "",
    cargos: blankCargos(),
    cargosPulados: [] as string[],
    fotos: [] as string[],
    /** Itens de backlog da placa que esta OS resolve — encerrados ao salvar. */
    backlogs_fechar: [] as string[],
    /** Fotos de evidência por backlog fechado (vão pra evidencia_imagens_conclusao). */
    backlog_fotos: {} as Record<string, string[]>,
    /** Fotos da janela "Fechar item" aberta agora (a câmera devolve pra cá). */
    backlog_fotos_tmp: [] as string[],
  };
}

export default function OSClient({
  equipamentos,
  colaboradores,
  ordensIniciais,
  motivos = [],
  backlogs = [],
  catalogoMaoObra = [],
}: {
  backlogs?: any[];
  /** Catálogo de apontamentos de mão de obra (só os produtivos aparecem na etapa). */
  catalogoMaoObra?: any[];
  equipamentos: any[];
  colaboradores: any[];
  ordensIniciais: any[];
  motivos?: string[];
}) {
  const { isOnline } = useOffline();
  const { profile, user } = useAuth();
  const userId = (user as any)?.id || (profile as any)?.id || null;
  const toast = useToast();

  const role = (profile?.role || "").toLowerCase().trim();
  // Aprovação em duas etapas — PCM e Supervisor de Manutenção validam separadamente (mesma
  // regra de actions.ts/etapasExigidas; admin valida qualquer etapa pendente).
  const podeAprovarPcm = role === "admin" || role === "pcm";
  const podeAprovarSupervisor = role === "admin" || role === "supervisor_manutencao";
  const podeAprovar = podeAprovarPcm || podeAprovarSupervisor;
  const podeCriar = role !== "visitante";
  const podeExcluir = role === "admin" || role === "pcm" || role === "gestao";

  // Etapa (se houver) que o cargo do usuário autoriza validar NESTA OS especificamente.
  const podeAprovarEstaOS = (o: any) => {
    if (role === "admin") return o.aprovado === false;
    if (role === "pcm") return o.aprovado_pcm === false;
    if (role === "supervisor_manutencao") return o.aprovado_supervisor === false;
    return false;
  };
  // Etapa a enviar pro servidor: admin aprova de uma vez tudo que estiver pendente (etapa
  // indefinida = aprovarOrdemServico resolve sozinho); PCM/Supervisor validam só a própria.
  const minhaEtapaAprovacao = (): "pcm" | "supervisor" | undefined => {
    if (role === "pcm") return "pcm";
    if (role === "supervisor_manutencao") return "supervisor";
    return undefined;
  };

  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
  }, []);

  const [ordens, setOrdens] = useState<any[]>(ordensIniciais);
  const [busca, setBusca] = useState("");
  // Tela atual vai na URL (#/os?v=aberta) — o botão voltar do Android volta pros cards.
  const [params, setParams] = useSearchParams();
  const visaoUrl = params.get("v") as VisaoOS | null;
  const visao: VisaoOS = visaoUrl && ["aberta", "programado", "fechada", "validacao"].includes(visaoUrl) ? visaoUrl : "hub";
  const [periodo, setPeriodo] = useState<FiltroPeriodo>("todas");
  const irPara = (v: VisaoOS) => {
    setBusca("");
    setPeriodo("todas");
    // Voltar pros cards = voltar no histórico (senão o botão do Android "reabria" a lista).
    if (v === "hub") {
      if ((window.history.state?.idx ?? 0) > 0) window.history.back();
      else setParams({}, { replace: true });
    } else setParams({ v });
  };
  const [agora, setAgora] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setAgora(Date.now()), 60000);
    return () => clearInterval(t);
  }, []);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState(blankForm());
  // OS nova: antes do formulário, a escolha do tipo de manutenção + motivo.
  const [escolhaInicial, setEscolhaInicial] = useState(false);
  // Motivos sem repetição (" BASE TEMPO" e "BASE TEMPO" eram dois itens), sempre com BASE TEMPO.
  const listaMotivos = useMemo(
    () => normalizarMotivos([...(motivos.length ? motivos : MOTIVOS_FALLBACK), MOTIVO_PREVENTIVA]),
    [motivos]
  );
  const [salvando, setSalvando] = useState(false);
  // Qual cargo de "Aprovações" está com os campos abertos agora — as linhas começam
  // suspensas (só o nome do papel) e só abrem nome/matrícula/assinatura ao tocar.
  const [cargoExpandido, setCargoExpandido] = useState<string | null>(null);
  // Mesma ideia, pra "Descrições da Atividade": só um bloco aberto por vez. Ao concluir um
  // (botão "Concluir Descrição"), recolhe e abre o próximo — criando um novo em branco se
  // esse era o último. null = nenhum aberto (ex: ao editar uma OS já toda preenchida).
  const [descricaoExpandida, setDescricaoExpandida] = useState<number | null>(0);

  // Último horário apontado do mecânico no dia (ficha de mão de obra + outras etapas desta OS).
  // Ao escolher o mecânico da etapa, o Início já vem com esse horário se ainda estiver vazio.
  // Só leitura: não mexe na ficha. Chave = etapa_id (não muda ao reordenar).
  type UltimoMO = { nome: string; data: string; carregando: boolean; hora: string | null; fonte: string | null; emAberto: string | null; aplicado: boolean };
  const [ultimoMO, setUltimoMO] = useState<Record<string, UltimoMO>>({});
  const formRef = useRef(form);
  formRef.current = form;
  const buscarUltimoHorarioMecanico = async (idx: number, nome: string, matricula: string) => {
    const etapa = formRef.current.descricoes_atividade[idx];
    if (!etapa) return;
    const chave = etapa.etapa_id || `i${idx}`;
    const nomeN = nome.trim().toUpperCase();
    if (!nomeN) {
      setUltimoMO((p) => { const n = { ...p }; delete n[chave]; return n; });
      return;
    }
    const data = (etapa.data || (formRef.current.data_abertura || "").slice(0, 10) || getCurrentLocalDatetime().slice(0, 10)).slice(0, 10);
    setUltimoMO((p) => ({ ...p, [chave]: { nome, data, carregando: true, hora: null, fonte: null, emAberto: null, aplicado: false } }));

    const r = await ultimoApontamentoMaoObra({ nome, matricula, data, online: isOnline });

    // Outras etapas desta OS (ainda não gravadas) do mesmo mecânico no mesmo dia.
    const atual = formRef.current;
    let minOS: number | null = null;
    atual.descricoes_atividade.forEach((d, j) => {
      if (j === idx || (d.mecanico_nome || "").trim().toUpperCase() !== nomeN) return;
      const dd = (d.data || (atual.data_abertura || "").slice(0, 10)).slice(0, 10);
      if (dd !== data) return;
      const fim = fimEmMinutos(d.hora_inicio, d.hora_fim);
      if (fim != null && (minOS == null || fim > minOS)) minOS = fim;
    });
    const minFicha = hhmmParaMin(r.hora);
    let hora: string | null = r.hora;
    let fonte: string | null = r.ficha ? `ficha ${r.ficha}` : (r.hora ? "ficha de mão de obra" : null);
    if (minOS != null && (minFicha == null || minOS > minFicha)) {
      hora = minParaHhmm(minOS);
      fonte = "outra etapa desta OS";
    }

    // Preenche o Início só se continuar vazio e o mecânico da etapa ainda for o mesmo.
    let aplicado = false;
    const alvo = atual.descricoes_atividade.findIndex((d) => (d.etapa_id || "") === (etapa.etapa_id || "") && !!etapa.etapa_id);
    const iAlvo = alvo >= 0 ? alvo : idx;
    const e2 = atual.descricoes_atividade[iAlvo];
    if (hora && e2 && !e2.hora_inicio && (e2.mecanico_nome || "").trim().toUpperCase() === nomeN) {
      aplicado = true;
      setForm((p) => {
        const arr = [...p.descricoes_atividade];
        if (!arr[iAlvo] || arr[iAlvo].hora_inicio) return p;
        arr[iAlvo] = { ...arr[iAlvo], hora_inicio: hora as string };
        return { ...p, descricoes_atividade: arr };
      });
    }
    setUltimoMO((p) => (p[chave]?.nome !== nome ? p : { ...p, [chave]: { nome, data, carregando: false, hora, fonte, emAberto: r.emAberto, aplicado } }));
  };

  const [actionItem, setActionItem] = useState<any>(null);
  // Ficha oficial (mesmo layout do site, ver pdfFichaOS.ts) — visualizar/baixar/compartilhar.
  const [fichaData, setFichaData] = useState<OSParaFicha | null>(null);
  // Foto pequena (na ficha) -> original em resolução cheia — pra foto ampliada não ficar
  // borrada (ver comprimirFotosParaFicha/FichaPreviewModal).
  const [fichaAltaResolucao, setFichaAltaResolucao] = useState<Map<string, string> | null>(null);
  // Texto do overlay de carregamento — null = escondido. Cobre tanto "abrir a ficha" (busca +
  // encolhe as fotos) quanto o raro caso de ainda não ter o PDF em cache ao clicar em Baixar/
  // Compartilhar.
  const [fichaBusyMsg, setFichaBusyMsg] = useState<string | null>(null);
  // Cache do PDF já gerado por OS — evita rodar html2canvas/jsPDF de novo (o gargalo real) a
  // cada clique em Baixar/Compartilhar da MESMA ficha sem mudanças. Guarda a Promise (não só
  // o Blob) pra também cobrir o caso de clicar enquanto a geração em segundo plano ainda está
  // rodando — nesse caso só espera a mesma Promise em vez de começar uma segunda em paralelo.
  // A chave inclui uma assinatura do conteúdo (JSON.stringify da própria ficha): qualquer
  // alteração (foto nova, assinatura, validação) já muda a assinatura e invalida sozinho.
  // Espera 2 frames de animação — tempo suficiente pro navegador pintar um estado (ex: o
  // overlay de spinner) já aplicado por um setState antes de rodar algo pesado em seguida
  // (html2canvas), que trava a thread principal e não deixa nenhuma pintura pendente aparecer.
  const aguardarRepaint = () =>
    new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  const fichaPdfCacheRef = useRef<Map<string, { assinatura: string; promise: Promise<Blob> }>>(new Map());
  const getOrGerarBlobFicha = (os: OSParaFicha): Promise<Blob> => {
    const assinatura = JSON.stringify(os);
    const cache = fichaPdfCacheRef.current.get(os.id);
    if (cache && cache.assinatura === assinatura) return cache.promise;
    const promise = gerarBlobFichaOS(os);
    fichaPdfCacheRef.current.set(os.id, { assinatura, promise });
    return promise;
  };
  // Cache dos dados já buscados (fotos/assinatura/descrições — o que demora é a ida ao
  // Supabase, não ficou no card da lista de propósito) e já comprimidos pra ficha. Guarda a
  // Promise (não só o resultado) pra dar pra PRÉ-buscar assim que o usuário toca na linha da
  // OS (abre o ActionSheet) — na hora em que ele de fato toca em "Ver Ficha", a busca já
  // pode ter terminado em segundo plano, sem nem precisar mostrar o spinner. `resolvido`
  // marca quando já terminou, só pra decidir se mostra "Carregando ficha..." ou não. Uma vez
  // fechada/validada, a OS não muda mais, então reusar aqui é seguro.
  const fichaDadosCacheRef = useRef<Map<string, { promise: Promise<FichaComprimida>; resolvido?: FichaComprimida }>>(new Map());
  const carregarDadosFicha = (o: any) => {
    const cacheKey = String(o.id);
    const existente = fichaDadosCacheRef.current.get(cacheKey);
    if (existente) return existente;
    const entry = {} as { promise: Promise<FichaComprimida>; resolvido?: FichaComprimida };
    entry.promise = (async () => {
      let fotosExtra: any = {};
      if (isOnline && !cacheKey.startsWith("temp_")) {
        const res = await getOSImagensClient(o.id);
        if (res && "data" in res && res.data) fotosExtra = res.data;
      }
      const resultado = await comprimirFotosParaFicha({ ...o, ...fotosExtra });
      entry.resolvido = resultado;
      return resultado;
    })();
    fichaDadosCacheRef.current.set(cacheKey, entry);
    return entry;
  };
  // Dispara a busca assim que o usuário toca na OS na lista (antes mesmo de tocar em "Ver
  // Ficha" no ActionSheet) — puro ganho de tempo, não mostra nada na tela por si só.
  const prefetchFichaDados = (o: any) => {
    if (!o?.id || String(o.id).startsWith("temp_")) return;
    carregarDadosFicha(o).promise.catch(() => {
      fichaDadosCacheRef.current.delete(String(o.id));
    });
  };
  const [confirmDelete, setConfirmDelete] = useState<any>(null);

  // Fechar o formulário (X, toque fora ou voltar do Android) com alterações não salvas pede
  // confirmação — antes, voltar descartava tudo sem aviso.
  const formOriginalRef = useRef<string>("");
  // Rascunho restaurado (app reaberto com o formulário aberto) conta como alterado.
  const rascunhoRestauradoRef = useRef(false);
  const [confirmarDescarte, setConfirmarDescarte] = useState(false);
  const [opcoesSaida, setOpcoesSaida] = useState(false);
  useEffect(() => {
    if (sheetOpen) formOriginalRef.current = rascunhoRestauradoRef.current ? "" : JSON.stringify(form);
    rascunhoRestauradoRef.current = false;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sheetOpen]);
  const fecharFormulario = (): boolean | void => {
    if (salvando) return false;
    if (JSON.stringify(form) !== formOriginalRef.current) {
      // Já está salvo como rascunho (salvamento automático) — pergunta o que fazer.
      void salvarRascunhoAgora();
      setOpcoesSaida(true);
      return false;
    }
    setSheetOpen(false);
  };

  useEffect(() => setOrdens(ordensIniciais), [ordensIniciais]);

  // Online: guarda no aparelho os detalhes das OS ainda não fechadas — as que o mecânico pode
  // precisar fechar/editar depois, sem sinal. Uma busca por OS enquanto a tela estiver aberta.
  const detalhesBuscadosRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!isOnline) return;
    const alvo = ordens
      .filter((o) => o?.id && !String(o.id).startsWith("temp_") && o.status !== "Fechada" && !detalhesBuscadosRef.current.has(String(o.id)))
      .slice(0, 30);
    if (!alvo.length) return;
    alvo.forEach((o) => detalhesBuscadosRef.current.add(String(o.id)));
    void (async () => {
      for (const o of alvo) {
        const res = await getOSImagensClient(o.id);
        if (res && "data" in res && res.data) await guardarDetalhesOS(o.id, res.data);
        else detalhesBuscadosRef.current.delete(String(o.id));
      }
    })();
  }, [isOnline, ordens]);

  // OS é só da frota pesada (mesma regra do site, app/os/NovoModal.tsx: categoria PESADA).
  // A placa já gravada numa OS antiga continua na lista, pra edição não perder o valor.
  const placasOptions = useMemo(
    () =>
      equipamentos
        .filter((e) => String(e.categoria || "").trim().toUpperCase() === "PESADA" || e.id === form.equipamento_id)
        .map((e) => ({ value: e.id, label: e.placa }))
        .sort((x, y) => x.label.localeCompare(y.label)),
    [equipamentos, form.equipamento_id]
  );

  const pendentesValidacao = useMemo(() => ordens.filter((o) => podeAprovarEstaOS(o)), [ordens, role]);

  const porGrupo = useMemo(() => {
    const g = { aberta: [] as any[], programado: [] as any[], fechada: [] as any[] };
    ordens.forEach((o) => {
      const k = grupoStatus(o);
      if (k !== "outra") g[k].push(o);
    });
    return g;
  }, [ordens]);

  // Total do servidor (online) — o aparelho só guarda as 1.000 OS mais recentes.
  // Guarda o último total visto online pra continuar mostrando o número real sem internet.
  const [totaisServidor, setTotaisServidor] = useState<{ aberta: number; programado: number; fechada: number } | null>(() => {
    try {
      return JSON.parse(localStorage.getItem("eunaman_os_totais_servidor") || "null");
    } catch {
      return null;
    }
  });
  useEffect(() => {
    if (!isOnline) return;
    let ativo = true;
    contarOSPorStatus().then((t) => {
      if (!ativo || !t) return;
      setTotaisServidor(t);
      try {
        localStorage.setItem("eunaman_os_totais_servidor", JSON.stringify(t));
      } catch {}
    });
    return () => { ativo = false; };
  }, [isOnline, ordens]);
  // Só Fechadas passa do limite de 1.000 guardadas no aparelho; Abertas/Programadas locais já
  // estão completas e refletem na hora o que foi feito offline.
  const total = (k: "aberta" | "programado" | "fechada") =>
    k === "fechada" ? Math.max(porGrupo[k].length, totaisServidor?.[k] ?? 0) : porGrupo[k].length;

  const resumo = useMemo(() => {
    const hojeIni = new Date(agora);
    hojeIni.setHours(0, 0, 0, 0);
    const amanhaIni = hojeIni.getTime() + 86400000;
    const mesIni = new Date(hojeIni.getFullYear(), hojeIni.getMonth(), 1).getTime();
    const dt = (v?: string) => (v ? new Date(v).getTime() : NaN);
    return {
      abertasMais24h: porGrupo.aberta.filter((o) => agora - dt(o.data_abertura) > 24 * 3600000).length,
      programadasHoje: porGrupo.programado.filter((o) => dt(o.data_abertura) >= hojeIni.getTime() && dt(o.data_abertura) < amanhaIni).length,
      fechadasHoje: porGrupo.fechada.filter((o) => dt(o.data_fechamento) >= hojeIni.getTime()).length,
      fechadasMes: porGrupo.fechada.filter((o) => dt(o.data_fechamento) >= mesIni).length,
      naoSincronizadas: ordens.filter((o) => o._isPendingSync).length,
    };
  }, [porGrupo, ordens, agora]);

  const listaFiltrada = useMemo(() => {
    if (visao === "hub") return [];
    const base = visao === "validacao" ? pendentesValidacao : porGrupo[visao];
    const termo = busca.trim().toLowerCase();
    const dataRef = (o: any): string => (visao === "fechada" ? o.data_fechamento || o.data_abertura : o.data_abertura) || "";
    return [...base]
      .filter((o) => !termo || [o.placa, o.numero_os, o.modulo, o.motivo, o.local].some((c) => String(c || "").toLowerCase().includes(termo)))
      .filter((o) => dentroDoPeriodo(dataRef(o), periodo, new Date(agora)))
      // Programadas: a mais próxima primeiro; abertas: a mais antiga (mais urgente) primeiro; fechadas/validação: a mais recente.
      .sort((a, b) =>
        visao === "programado" || visao === "aberta" ? dataRef(a).localeCompare(dataRef(b)) : dataRef(b).localeCompare(dataRef(a))
      );
  }, [porGrupo, pendentesValidacao, visao, busca, periodo, agora]);

  const recentes = useMemo(
    () => [...ordens].sort((a, b) => (b.data_abertura || "").localeCompare(a.data_abertura || "")).slice(0, 5),
    [ordens]
  );

  // ── Ponte nativa da câmera (EunamanCamera) — serviço único em lib/nativeCamera.ts ──
  const aplicarFotoCamera = (alvo: string, compressed: string) => {
    if (alvo === "foto_horimetro" || alvo === "foto_km") {
      setForm((p) => ({ ...p, [alvo]: compressed }));
    } else if (alvo === "fotos:+") {
      // Várias de uma vez (botão "+ Adicionar"): cada foto do lote chega aqui separada.
      setForm((p) => {
        const atuais = p.fotos.filter(Boolean);
        if (atuais.length >= MAX_FOTOS_SERVICO) return p;
        return { ...p, fotos: [...atuais, compressed] };
      });
    } else if (alvo.startsWith("fotos:")) {
      const idx = Number(alvo.split(":")[1]);
      setForm((p) => {
        const arr = [...p.fotos];
        arr[idx] = compressed;
        return { ...p, fotos: arr };
      });
    } else if (alvo === "backlog:+") {
      setForm((p) => {
        const atuais = p.backlog_fotos_tmp || [];
        if (atuais.length >= MAX_FOTOS_BACKLOG) return p;
        return { ...p, backlog_fotos_tmp: [...atuais, compressed] };
      });
    } else if (alvo.startsWith("descricao:")) {
      const idx = Number(alvo.split(":")[1]);
      setForm((p) => {
        const arr = [...p.descricoes_atividade];
        if (arr[idx]) arr[idx] = { ...arr[idx], foto: compressed };
        return { ...p, descricoes_atividade: arr };
      });
    }
  };
  const { openCamera: abrirCameraNativa } = useNativeCamera("eunaman_os_active_photo_field", (alvo, compressed) => {
    if (!hasRestoredRef.current) fotosNaFilaRef.current.push({ alvo, foto: compressed });
    else aplicarFotoCamera(alvo, compressed);
  });

  // ── Rascunho do formulário (sobrevive ao reload que o Android dá na Activity
  // enquanto o app de Câmera nativo está em primeiro plano, pra liberar memória —
  // comum em aparelhos com pouca RAM) — mesmo padrão de CaptacaoClient.tsx. Sem isso,
  // a foto tirada volta certinho (via EunamanCamera.getPendingPhoto acima) mas fica
  // anexada a um formulário em branco atrás de uma folha fechada: pro usuário parece
  // que "o app recarregou e perdeu tudo".
  const hasRestoredRef = React.useRef(false);
  // Fotos que a câmera devolve antes do rascunho terminar de carregar (página recarregada
  // pelo Android ao voltar da câmera): aplicadas depois, senão o rascunho as sobrescreveria.
  const fotosNaFilaRef = useRef<{ alvo: string; foto: string }[]>([]);

  // ── Rascunho com salvamento automático (lib/rascunhos.ts) ───────────────
  // Aparelho (IndexedDB, com fotos) + Supabase (sem fotos, pra outro aparelho). Uma chave por
  // formulário: OS nova = "nova:<uuid fixo>", edição = "edit:<id>" — reabrir nunca duplica.
  const [chaveRascunho, setChaveRascunho] = useState<string>(() => `nova:${Date.now()}`);
  const formSujo = sheetOpen && JSON.stringify(form) !== formOriginalRef.current;
  const dadosRascunho = useMemo(() => ({ form, editingId, placa: form.placa }), [form, editingId]);
  const {
    estado: estadoRascunho,
    ultimoSalvo,
    salvarAgora: salvarRascunhoAgora,
    protecao: protecaoRascunho,
  } = useAutoSalvar({
    userId,
    tipo: "os",
    chave: chaveRascunho,
    dados: dadosRascunho,
    ativo: sheetOpen && hasRestoredRef.current && formSujo,
    online: isOnline,
    registroId: editingId,
    aberto: sheetOpen,
    // Conflito resolvido / versão restaurada / alterações de outro aparelho: atualiza a tela.
    aplicar: (d: any) => {
      const pf = limparMarcadoresFoto(d?.form);
      if (!pf) return;
      const descricoes = (pf.descricoes_atividade || []).map((x: any) => ({ ...blankDescricaoAtividade(), ...x }));
      setForm({
        ...blankForm(),
        ...pf,
        cargos: { ...blankCargos(), ...(pf.cargos || {}) },
        descricoes_atividade: descricoes.length ? descricoes : [blankDescricaoAtividade()],
      });
    },
  });

  // Ponteiro síncrono (localStorage) de "formulário aberto" — pra reabrir sozinho quando a
  // página recarrega (câmera). O conteúdo em si fica no IndexedDB.
  useEffect(() => {
    if (!mounted || !hasRestoredRef.current) return;
    try {
      if (sheetOpen) localStorage.setItem("eunaman_os_rascunho_aberto", JSON.stringify({ chave: chaveRascunho, em: Date.now() }));
      else {
        localStorage.removeItem("eunaman_os_rascunho_aberto");
        localStorage.removeItem("eunaman_os_backlog_fechar");
      }
    } catch {}
  }, [sheetOpen, chaveRascunho, mounted]);

  // Rascunhos em aberto (deste e de outros aparelhos) — mostrados nos cards da OS.
  const [rascunhos, setRascunhos] = useState<Rascunho<any>[]>([]);
  const recarregarRascunhos = async () => {
    if (!userId) return;
    const locais = await listarRascunhosLocais<any>(userId, "os");
    let nuvem: Rascunho<any>[] = [];
    if (isOnline) {
      try { nuvem = (await lerRascunhosNuvem<any>("os")).filter((r) => r.userId === userId); } catch {}
    }
    const porChave = new Map<string, Rascunho<any>>();
    for (const r of [...nuvem, ...locais]) {
      const atual = porChave.get(r.chave);
      if (!atual || r.atualizadoEm > atual.atualizadoEm || (r.atualizadoEm === atual.atualizadoEm && !r.daNuvem)) porChave.set(r.chave, r);
    }
    setRascunhos(Array.from(porChave.values()).sort((a, b) => b.atualizadoEm - a.atualizadoEm));
  };
  useEffect(() => {
    if (!sheetOpen) void recarregarRascunhos();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sheetOpen, userId, isOnline]);

  const aplicarRascunho = (r: Rascunho<any>) => {
    const d = limparMarcadoresFoto(r.dados);
    const pf = d?.form || {};
    const descricoes = (pf.descricoes_atividade || []).map((x: any) => ({ ...blankDescricaoAtividade(), ...x }));
    setForm({
      ...blankForm(),
      ...pf,
      cargos: { ...blankCargos(), ...(pf.cargos || {}) },
      descricoes_atividade: descricoes.length ? descricoes : [blankDescricaoAtividade()],
    });
    setEditingId(d?.editingId ?? null);
    setChaveRascunho(r.chave);
    setDescricaoExpandida(indexPrimeiraDescricaoIncompleta(descricoes.length ? descricoes : [blankDescricaoAtividade()]));
    rascunhoRestauradoRef.current = true;
    setEscolhaInicial(false);
    setSheetOpen(true);
    if (r.daNuvem && contemFotoDeOutroAparelho(r.dados)) {
      toast.show("Rascunho de outro aparelho: as fotos ficaram no aparelho onde foram tiradas.", "info");
    }
  };

  // Ao abrir a tela: se o formulário estava aberto (página recarregada pela câmera, app
  // fechado no meio), reabre sozinho com o último estado salvo.
  useEffect(() => {
    if (!mounted || !userId) return;
    let ativo = true;
    (async () => {
      try {
        // Migração do formato antigo (localStorage) — uma vez só.
        const antigo = localStorage.getItem("eunaman_os_form_draft");
        if (antigo && localStorage.getItem("eunaman_os_sheet_open") === "true") {
          const parsed = JSON.parse(antigo);
          if (parsed?.form && ativo) {
            aplicarRascunho({ userId, tipo: "os", chave: parsed.editingId ? `edit:${parsed.editingId}` : `nova:${Date.now()}`, versao: 0, atualizadoEm: Date.now(), dados: parsed, dispositivo: "", statusSync: "local" });
          }
        } else {
          const ponteiro = JSON.parse(localStorage.getItem("eunaman_os_rascunho_aberto") || "null");
          if (ponteiro?.chave) {
            const r = await melhorRascunho<any>(userId, "os", ponteiro.chave, isOnline);
            if (r && ativo) aplicarRascunho(r);
          }
        }
        localStorage.removeItem("eunaman_os_form_draft");
        localStorage.removeItem("eunaman_os_sheet_open");
      } catch (e) {
        console.error("Erro ao restaurar rascunho da OS:", e);
      } finally {
        hasRestoredRef.current = true;
        // Fotos que chegaram da câmera enquanto o rascunho carregava.
        const fila = fotosNaFilaRef.current.splice(0);
        if (fila.length) setTimeout(() => fila.forEach(({ alvo, foto }) => aplicarFotoCamera(alvo, foto)), 0);
        void recarregarRascunhos();
      }
    })();
    return () => { ativo = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mounted, userId]);

  const [rascunhoParaDescartar, setRascunhoParaDescartar] = useState<Rascunho<any> | null>(null);
  const descartarRascunhoAtual = async () => {
    if (userId) await descartarRascunho(userId, "os", chaveRascunho, isOnline);
  };

  // Tocar na foto com o campo de horímetro/KM em foco dispara o blur (que pede a foto) E o
  // toque — duas câmeras seguidas, e a segunda descartava a foto da primeira. Ignora a repetição.
  const ultimaCameraRef = useRef(0);
  const abrirCamera = (alvo: string, max = 1, galeria = false) => {
    if (Date.now() - ultimaCameraRef.current < 1500) return;
    ultimaCameraRef.current = Date.now();
    if (alvo === "foto_horimetro" || alvo === "foto_km") fotoPedidaRef.current.add(alvo);
    // Grava o rascunho JÁ (a câmera pode fazer o Android recarregar a página).
    void salvarRascunhoAgora();
    abrirCameraNativa(alvo, () => toast.show("Câmera nativa disponível apenas no aplicativo instalado.", "info"), { max, galeria });
  };

  const abrirNovo = (preset?: Partial<ReturnType<typeof blankForm>>) => {
    setEditingId(null);
    setChaveRascunho(`nova:${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
    const novoForm = { ...blankForm(), ...(preset || {}) };
    setForm(novoForm);
    setCargoExpandido(null);
    setDescricaoExpandida(indexPrimeiraDescricaoIncompleta(novoForm.descricoes_atividade));
    setEscolhaInicial(true);
    setSheetOpen(true);
  };

  const abrirEdicao = async (o: any, preset?: Partial<ReturnType<typeof blankForm>>) => {
    // Já existe rascunho desta OS: continua dele (não perde o que foi digitado antes).
    const rasc = !preset && rascunhos.find((r) => r.chave === `edit:${o.id}`);
    if (rasc) {
      aplicarRascunho(rasc);
      toast.show("Continuando o rascunho desta OS.", "info");
      return;
    }
    // Etapas, fotos e assinaturas não vêm na lista (economia de dados): sem elas, salvar
    // mandaria esses campos VAZIOS pro servidor e apagaria o que já existe (e os apontamentos
    // de mão de obra gerados pela OS). Só abre a edição com os detalhes em mãos: do servidor,
    // do próprio registro (OS criada/editada neste aparelho) ou da cópia guardada no aparelho.
    let fotosExtra: any = {};
    const ehTemp = String(o.id).startsWith("temp_");
    let detalhesOk = ehTemp || Array.isArray(o.descricoes_atividade);
    if (isOnline && !ehTemp) {
      const res = await getOSImagensClient(o.id);
      if (res && "data" in res && res.data) {
        fotosExtra = res.data;
        detalhesOk = true;
        void guardarDetalhesOS(o.id, res.data);
      }
    }
    if (!ehTemp && !("descricoes_atividade" in fotosExtra) && !Array.isArray(o.descricoes_atividade)) {
      const guardado = await lerDetalhesOS(o.id);
      if (guardado) { fotosExtra = guardado; detalhesOk = true; }
    }
    if (!detalhesOk) {
      toast.show(
        isOnline
          ? "Não foi possível carregar as etapas e fotos desta OS. Tente de novo."
          : "Sem internet: as etapas, fotos e assinaturas desta OS não estão neste aparelho. Conecte-se para editar.",
        "error",
        6000
      );
      return;
    }
    setChaveRascunho(`edit:${o.id}`);
    setEditingId(o.id);
    setEscolhaInicial(false);
    setCargoExpandido(null);
    let assinaturasSalvas: string[] = [];
    let matriculasSalvas: string[] = [];
    let cargosSalvos: Record<string, CargoDado> = blankCargos();
    let cargosPuladosSalvos: string[] = [];
    try {
      const parsed = JSON.parse(o.assinatura_mecanico || fotosExtra.assinatura_mecanico || "{}");
      assinaturasSalvas = Array.isArray(parsed.mecanicos) ? parsed.mecanicos : [];
      matriculasSalvas = Array.isArray(parsed.matriculas) ? parsed.matriculas : [];
      if (Array.isArray(parsed.cargosPulados)) cargosPuladosSalvos = parsed.cargosPulados;
      if (parsed.cargos && typeof parsed.cargos === "object") {
        // Compatibilidade: formato anterior gravava cada cargo como string simples (só a
        // assinatura, sem nome/matrícula) — tanto vindo do site quanto de versões antigas.
        Object.entries(parsed.cargos as Record<string, any>).forEach(([key, val]) => {
          if (!(key in cargosSalvos)) return;
          cargosSalvos[key] = typeof val === "string" ? { nome: "", matricula: "", assinatura: val } : { ...blankCargoDado(), ...val };
        });
      }
    } catch {}
    // Mecânicos "legado" (de antes da assinatura por descrição existir, quando havia uma
    // lista separada "Mecânicos Executores") — sem seção própria pra editar mais, só usados
    // abaixo pra pré-preencher o mecânico de cada bloco de descrição que ainda não tiver um
    // (por índice), pra não esconder/perder uma assinatura antiga já feita.
    const mecanicosLegado = Array.isArray(o.mecanicos) ? o.mecanicos : [];
    // descricoes_atividade (como fotos/foto_horimetro/foto_km) fica de fora da listagem em
    // massa por ter fotos — só vem em fotosExtra, buscado sob demanda acima. OS antigas
    // (gravadas antes desse campo existir) continuam editáveis: monta um único bloco a
    // partir do texto legado de `descricao`, sem perder nada.
    const descricoesOrigem = Array.isArray(fotosExtra.descricoes_atividade) && fotosExtra.descricoes_atividade.length > 0
      ? fotosExtra.descricoes_atividade
      : o.descricoes_atividade;
    const descricoesSalvas: DescricaoAtividadeForm[] =
      Array.isArray(descricoesOrigem) && descricoesOrigem.length > 0
        ? descricoesOrigem.map((d: any, i: number) => ({
            ...blankDescricaoAtividade(),
            ...(d && typeof d === "object" ? d : {}),
            data: d?.data || "",
            descricao: d?.descricao || "",
            hora_inicio: d?.hora_inicio || "",
            hora_fim: d?.hora_fim || "",
            foto: d?.foto || "",
            mecanico_nome: d?.mecanico_nome || mecanicosLegado[i] || "",
            mecanico_matricula: d?.mecanico_matricula || matriculasSalvas[i] || "",
            mecanico_assinatura: d?.mecanico_assinatura || assinaturasSalvas[i] || "",
          }))
        : [{ ...blankDescricaoAtividade(), descricao: o.descricao || "", mecanico_nome: mecanicosLegado[0] || "", mecanico_matricula: matriculasSalvas[0] || "", mecanico_assinatura: assinaturasSalvas[0] || "" }];
    setForm({
      horario_parada: (o.horario_parada || "").slice(0, 16),
      data_abertura: (o.data_abertura || "").slice(0, 16),
      data_fechamento: (o.data_fechamento || "").slice(0, 16),
      status: o.status || "Aberta",
      equipamento_id: o.equipamento_id || "",
      placa: o.placa || "",
      modulo: o.modulo || "",
      horimetro: o.horimetro != null ? String(o.horimetro) : "",
      km: o.km != null ? String(o.km) : "",
      operacao_tipo: o.operacao_tipo || "",
      local: o.local || "",
      foto_horimetro: fotosExtra.foto_horimetro || o.foto_horimetro || "",
      foto_km: fotosExtra.foto_km || o.foto_km || "",
      descricoes_atividade: descricoesSalvas,
      tipo_manutencao: o.tipo_manutencao || "",
      motivo: String(o.motivo || "").trim(),
      observacoes: o.observacoes || "",
      cargos: cargosSalvos,
      cargosPulados: cargosPuladosSalvos,
      fotos: fotosExtra.fotos || o.fotos || [],
      backlogs_fechar: [],
      backlog_fotos: {},
      backlog_fotos_tmp: [],
      ...(preset || {}),
    });
    setDescricaoExpandida(indexPrimeiraDescricaoIncompleta(descricoesSalvas));
    setSheetOpen(true);
  };

  // "Ver Detalhes" também precisa buscar sob demanda (mesmo motivo de abrirEdicao acima):
  // fotos/foto_horimetro/foto_km/descricoes_atividade ficam fora da listagem em massa.
  const abrirVisualizacao = async (o: any) => {
    const cacheKey = String(o.id);
    const entry = carregarDadosFicha(o);
    // Só mostra o spinner quando a busca/compressão ainda não terminou — se o usuário já
    // tinha tocado na linha da OS (ver prefetchFichaDados) e demorou pra tocar em "Ver
    // Ficha", isso aqui já pode estar pronto, e abre instantâneo sem spinner nenhum.
    if (!entry.resolvido) setFichaBusyMsg("Carregando ficha...");
    try {
      const resultado = await entry.promise;
      setFichaData(resultado.ficha);
      setFichaAltaResolucao(resultado.altaResolucao);
      // NÃO gera o PDF em segundo plano aqui: html2canvas trava a thread principal por um
      // tempo perceptível (mesmo com fotos já comprimidas), e como isso rodava assim que a
      // prévia aparecia, qualquer toque no X pra fechar ou em Compartilhar logo em seguida
      // ficava sem resposta até o html2canvas terminar — parecendo o app travado. A geração
      // só acontece agora quando o usuário de fato clica em Baixar/Compartilhar (com o
      // spinner "Gerando PDF..."/"Preparando..." já previsto pra essa espera).
    } catch (err: any) {
      console.error("Erro ao abrir a ficha da OS:", err);
      toast.show("Erro ao abrir a ficha: " + (err?.message || String(err)), "error");
      fichaDadosCacheRef.current.delete(cacheKey);
    } finally {
      setFichaBusyMsg(null);
    }
  };

  // Veio de um toque num item pendente de OS no sheet de sincronização (ver
  // ui/primitives/OfflineSyncSheet.tsx) — abre a ficha dessa OS específica assim que ela
  // aparecer na lista local. Roda a cada mudança em `ordens` (não só no mount) porque a
  // lista pode ainda estar carregando/sincronizando no instante exato da navegação.
  // O mesmo pedido também vem do toque numa notificação (App.tsx → useNavegarNotificacao),
  // e aí a tela de OS pode já estar aberta: o evento "eunaman:abrir-registro" refaz a busca.
  const abrirOSPendenteRef = useRef<() => void>(() => {});
  abrirOSPendenteRef.current = () => {
    let pedido: { numero_os: string | null; id: string | null } | null = null;
    try {
      const raw = sessionStorage.getItem(CHAVE_ABRIR_OS_PENDENTE);
      if (raw) pedido = JSON.parse(raw);
    } catch {}
    if (!pedido) return;
    const alvo = ordens.find(
      (o) => (pedido!.numero_os && o.numero_os === pedido!.numero_os) || (pedido!.id && o.id === pedido!.id)
    );
    if (alvo) {
      abrirVisualizacao(alvo);
      try {
        sessionStorage.removeItem(CHAVE_ABRIR_OS_PENDENTE);
      } catch {}
    }
  };
  useEffect(() => {
    abrirOSPendenteRef.current();
  }, [ordens]);
  useEffect(() => {
    const aoAbrir = (e: Event) => {
      if (String((e as CustomEvent).detail || "").startsWith("/os?")) abrirOSPendenteRef.current();
    };
    window.addEventListener("eunaman:abrir-registro", aoAbrir);
    return () => window.removeEventListener("eunaman:abrir-registro", aoAbrir);
  }, []);

  const onSelecionarPlaca = (equipamentoId: string) => {
    const eq = equipamentos.find((e) => e.id === equipamentoId);
    setForm((p) => {
      // Trocou de placa: os backlogs marcados eram da placa anterior — sai deles e das descrições geradas.
      const semBacklog = p.descricoes_atividade.filter((d) => !d.backlog_id);
      return {
        ...p, equipamento_id: equipamentoId, placa: eq?.placa || "", modulo: eq?.modulo || "", // Categoria do caminhão = tipo do equipamento (COMBOIO, PIPA, MUNCK...) — mesmo valor que o
        // site grava em operacao_tipo (antes o app gravava "PESADA"/"LEVE").
        operacao_tipo: eq?.tipo || eq?.categoria || "",
        backlogs_fechar: [],
        descricoes_atividade: p.backlogs_fechar.length ? (semBacklog.length ? semBacklog : [blankDescricaoAtividade()]) : p.descricoes_atividade,
      };
    });
  };

  // ── Backlog pendente da placa ─────────────────────────────────────────────
  const backlogsPendentes = useMemo(
    () => backlogsDaPlaca(backlogs, form.equipamento_id, form.placa),
    [backlogs, form.equipamento_id, form.placa]
  );
  const [fotoBacklogProcessando, setFotoBacklogProcessando] = useState(false);
  const galeriaFotoBacklog = async (file: File) => {
    setFotoBacklogProcessando(true);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(r.result as string);
        r.onerror = () => reject(r.error);
        r.readAsDataURL(file);
      });
      const comprimida = await compressPhoto(dataUrl);
      setForm((p) => ((p.backlog_fotos_tmp || []).length >= MAX_FOTOS_BACKLOG ? p : { ...p, backlog_fotos_tmp: [...(p.backlog_fotos_tmp || []), comprimida] }));
    } catch (err) {
      console.error("Erro ao processar foto do backlog:", err);
    } finally {
      setFotoBacklogProcessando(false);
    }
  };
  const fecharBacklogNaOS = (b: any, horaInicio: string, horaFim: string, fotos: string[]) => {
    const id = String(b.id);
    setForm((p) => {
      if (p.backlogs_fechar.includes(id)) return p;
      // A 1ª foto também vira a foto da descrição gerada (aparece na ficha da OS).
      const bloco: DescricaoAtividadeForm = { ...blankDescricaoAtividade(), descricao: `[Backlog] ${textoBacklog(b)}`, hora_inicio: horaInicio, hora_fim: horaFim, foto: fotos[0] || "", backlog_id: id };
      const arr = [...p.descricoes_atividade];
      // Reaproveita o primeiro bloco se ainda estiver em branco.
      const vazio = arr.findIndex((d) => !d.descricao.trim() && !d.hora_inicio && !d.hora_fim && !d.foto && !d.backlog_id);
      if (vazio >= 0) arr[vazio] = { ...arr[vazio], ...bloco, mecanico_nome: arr[vazio].mecanico_nome, mecanico_matricula: arr[vazio].mecanico_matricula, mecanico_assinatura: arr[vazio].mecanico_assinatura };
      else arr.push(bloco);
      return {
        ...p,
        descricoes_atividade: arr,
        backlogs_fechar: [...p.backlogs_fechar, id],
        backlog_fotos: { ...(p.backlog_fotos || {}), [id]: fotos },
        backlog_fotos_tmp: [],
      };
    });
    setDescricaoExpandida(null);
    toast.show("Item adicionado à OS — será encerrado ao salvar.", "success");
  };
  const desfazerBacklogNaOS = (b: any) => {
    const id = String(b.id);
    setForm((p) => {
      const arr = p.descricoes_atividade.filter((d) => d.backlog_id !== id);
      const { [id]: _removida, ...outrasFotos } = p.backlog_fotos || {};
      return { ...p, descricoes_atividade: arr.length ? arr : [blankDescricaoAtividade()], backlogs_fechar: p.backlogs_fechar.filter((x) => x !== id), backlog_fotos: outrasFotos };
    });
  };

  // Ao terminar de digitar o horímetro/KM, já pede a foto do painel (uma vez por campo).
  const fotoPedidaRef = useRef<Set<string>>(new Set());
  const pedirFotoSeFaltar = (campo: "foto_horimetro" | "foto_km", valor: string) => {
    if (!valor.trim() || form[campo] || fotoPedidaRef.current.has(campo)) return;
    fotoPedidaRef.current.add(campo);
    abrirCamera(campo);
  };
  useEffect(() => {
    if (sheetOpen) fotoPedidaRef.current = new Set();
  }, [sheetOpen]);

  // Encerra no backlog os itens fechados nesta OS (online direto; offline vai pra fila).
  const encerrarBacklogsDaOS = async (numeroOS: string) => {
    const ids = form.backlogs_fechar;
    if (!ids.length) return;
    const dataConclusao = (form.data_fechamento || form.data_abertura || getCurrentLocalDatetime()).slice(0, 10);
    const itens = backlogs.filter((b) => ids.includes(String(b.id)));
    const fotosDe = (b: any): string[] => (form.backlog_fotos || {})[String(b.id)] || [];
    const encerrado = (b: any) => {
      const fotos = fotosDe(b);
      return {
        ...b, status: "ENCERRADO", os: numeroOS, data_conclusao: dataConclusao,
        ...(fotos.length ? { evidencia_imagens_conclusao: [...(b.evidencia_imagens_conclusao || []), ...fotos].slice(-MAX_FOTOS_BACKLOG) } : {}),
      };
    };
    try {
      const realIds = ids.filter((id) => !id.startsWith("temp_"));
      if (isOnline && realIds.length === ids.length) {
        const res = await encerrarBacklogs(ids, numeroOS, dataConclusao);
        if (res && "error" in res) throw new Error(res.error);
        // Evidência após conclusão (só os itens que receberam foto).
        const { createClient } = await import("@/utils/supabase/client");
        for (const b of itens) {
          if (!fotosDe(b).length) continue;
          const { error } = await createClient()
            .from("backlog")
            .update({ evidencia_imagens_conclusao: encerrado(b).evidencia_imagens_conclusao })
            .eq("id", b.id);
          if (error) throw new Error(error.message);
        }
        for (const b of itens) await localDb.put("backlog", encerrado(b));
      } else {
        for (const b of itens) {
          const { _isPendingSync, ...limpo } = b;
          await localDb.addToQueue("backlog", "update", encerrado(limpo));
          await localDb.put("backlog", { ...encerrado(b), _isPendingSync: true });
        }
        window.dispatchEvent(new CustomEvent("offline-db-updated-sync_queue"));
      }
      window.dispatchEvent(new CustomEvent("offline-db-updated-backlog"));
      toast.show(`${ids.length} ${ids.length === 1 ? "item do backlog encerrado" : "itens do backlog encerrados"}.`, "success");
    } catch (err: any) {
      toast.show("OS salva, mas não foi possível encerrar o backlog: " + (err?.message || String(err)), "error");
    }
  };

  const horasManutencao = useMemo(() => {
    if (!form.data_abertura || !form.data_fechamento) return 0;
    const diffMin = Math.floor((new Date(form.data_fechamento).getTime() - new Date(form.data_abertura).getTime()) / 60000);
    return diffMin > 0 ? Number((diffMin / 60).toFixed(2)) : 0;
  }, [form.data_abertura, form.data_fechamento]);

  // Lista de mecânicos/matrículas/assinaturas da OS — derivada das assinaturas por
  // descrição de atividade (não existe mais um campo separado "Mecânicos Executores": cada
  // descrição já é a atividade de um mecânico específico, então repetir a mesma pessoa numa
  // lista à parte era redundante). Um mesmo nome em descrições diferentes conta uma vez só,
  // com a primeira matrícula/assinatura preenchida que aparecer.
  const mecanicosDerivados = useMemo(() => {
    const vistos = new Map<string, { matricula: string; assinatura: string; id: string }>();
    form.descricoes_atividade.forEach((d) => {
      const nome = d.mecanico_nome.trim();
      if (!nome || vistos.has(nome)) return;
      // OS antiga (só nome): liga ao cadastro pelo nome ao salvar.
      vistos.set(nome, { matricula: d.mecanico_matricula.trim(), assinatura: d.mecanico_assinatura, id: d.mecanico_id || idMecanicoPorNome(nome, colaboradores as Colaborador[]) });
    });
    const nomes = Array.from(vistos.keys());
    return {
      nomes,
      ids: Array.from(new Set(nomes.map((n) => vistos.get(n)!.id).filter(Boolean))),
      matriculas: nomes.map((n) => vistos.get(n)!.matricula),
      assinaturas: nomes.map((n) => vistos.get(n)!.assinatura),
    };
  }, [form.descricoes_atividade, colaboradores]);

  // Desfaz o JSON.stringify de descricoes_atividade (ver buildFields) pro registro local
  // otimista (lista/ficha) — a fila/FormData precisa da string (mesmo parse do caminho
  // online em actions.ts), mas guardar a string direto no registro local quebrava a ficha
  // (comprimirFotosParaFicha espera um array de verdade).
  const parseDescricoesAtividadeJSON = (raw: unknown): any[] => {
    if (Array.isArray(raw)) return raw;
    if (typeof raw !== "string") return [];
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  };

  // Monta o mapa de campos "achatado" (mesma convenção de app/os/actions.ts: mecanico_1..5,
  // fotos como múltiplos valores) usado tanto pro FormData (caminho online) quanto pro
  // payload da fila offline — nunca via fd.entries()/Object.fromEntries, que colapsa
  // chaves repetidas (perderia todas as fotos além da última).
  const buildFields = (f: typeof form = form) => {
    const fields: Record<string, any> = {
      equipamento_id: f.equipamento_id,
      placa: f.placa,
      modulo: f.modulo,
      status: f.data_fechamento ? "Fechada" : f.status,
      data_abertura: f.data_abertura,
      data_fechamento: f.data_fechamento || null,
      horimetro: f.horimetro || null,
      km: f.km || null,
      foto_horimetro: f.foto_horimetro || null,
      foto_km: f.foto_km || null,
      operacao_tipo: f.operacao_tipo,
      local: f.local,
      descricao: f.descricoes_atividade
        .map((d) => d.descricao.trim())
        .filter(Boolean)
        .map((texto, i) => `${i + 1}) ${texto}`)
        .join("\n\n"),
      descricoes_atividade: JSON.stringify(
        f.descricoes_atividade
          .filter((d) => d.descricao.trim() || d.hora_inicio || d.hora_fim || d.foto || d.mecanico_nome || d.mecanico_assinatura)
          .map((d) => ({
            descricao: d.descricao,
            hora_inicio: d.hora_inicio || null,
            hora_fim: d.hora_fim || null,
            foto: d.foto || null,
            mecanico_nome: d.mecanico_nome || null,
            mecanico_matricula: d.mecanico_matricula || null,
            mecanico_assinatura: d.mecanico_assinatura || null,
            mecanico_id: d.mecanico_id || idMecanicoPorNome(d.mecanico_nome, colaboradores as Colaborador[]) || null,
            backlog_id: d.backlog_id || null,
            data: d.data || null,
            apontamento_codigo: d.apontamento_codigo || null,
            etapa_id: d.etapa_id || null,
            ...(Array.isArray(d.pausas) && d.pausas.length ? { pausas: d.pausas } : {}),
          }))
      ),
      tipo_manutencao: f.tipo_manutencao,
      motivo: f.motivo,
      observacoes: f.observacoes,
      horario_parada: f.horario_parada,
      horas_manutencao: horasManutencao,
      assinatura_mecanico: JSON.stringify({
        mecanicos: mecanicosDerivados.assinaturas,
        matriculas: mecanicosDerivados.matriculas,
        cargos: f.cargos,
        cargosPulados: f.cargosPulados,
      }),
      fotos: f.fotos.filter(Boolean),
      // Relação OS -> colaboradores (cadastro central) pelo id.
      mecanicos_ids: JSON.stringify(mecanicosDerivados.ids),
    };
    mecanicosDerivados.nomes.forEach((nome, idx) => {
      fields[`mecanico_${idx + 1}`] = nome;
    });
    return fields;
  };

  const etapasPreenchidas = form.descricoes_atividade.filter((d) => d.descricao.trim()).length;
  const codigosMaoObra = useMemo(() => codigosProdutivosMaoObra(catalogoMaoObra), [catalogoMaoObra]);
  const [etapaParaExcluir, setEtapaParaExcluir] = useState<number | null>(null);
  const adicionarEtapa = () =>
    setForm((p) => {
      const arr = [...p.descricoes_atividade, blankDescricaoAtividade()];
      setDescricaoExpandida(arr.length - 1);
      return { ...p, descricoes_atividade: arr };
    });
  const moverEtapa = (idx: number, dir: -1 | 1) =>
    setForm((p) => {
      const arr = [...p.descricoes_atividade];
      const j = idx + dir;
      if (j < 0 || j >= arr.length) return p;
      [arr[idx], arr[j]] = [arr[j], arr[idx]];
      return { ...p, descricoes_atividade: arr };
    });
  const excluirEtapa = (idx: number) => {
    const removida = form.descricoes_atividade[idx];
    setForm((p) => {
      const arr = p.descricoes_atividade.filter((_, i) => i !== idx);
      // Etapa que fechava um backlog: o backlog volta a ficar pendente.
      const bl = removida?.backlog_id;
      return {
        ...p,
        descricoes_atividade: arr.length ? arr : [blankDescricaoAtividade()],
        ...(bl ? { backlogs_fechar: p.backlogs_fechar.filter((x) => x !== bl) } : {}),
      };
    });
    setDescricaoExpandida(null);
  };

  const temDescricaoPreenchida = useMemo(
    () => form.descricoes_atividade.some((d) => d.descricao.trim()),
    [form.descricoes_atividade]
  );

  const guardarFotosDaOS = async (f: typeof form): Promise<typeof form> => {
    const numero = editingId ? ordens.find((o) => o.id === editingId)?.numero_os || null : null;
    const ctx = (campo: string): ContextoFoto => ({ modulo: "os", registro: numero, placa: f.placa || null, campo, usuarioId: userId });
    const foto_horimetro = await guardarFotoParaEnvio(f.foto_horimetro, ctx("Horímetro"));
    const foto_km = await guardarFotoParaEnvio(f.foto_km, ctx("KM"));
    const fotos: string[] = [];
    for (let i = 0; i < f.fotos.length; i++) fotos.push(await guardarFotoParaEnvio(f.fotos[i], ctx(`Evidência ${i + 1}`)));
    const descricoes_atividade: typeof f.descricoes_atividade = [];
    for (let i = 0; i < f.descricoes_atividade.length; i++) {
      const d = f.descricoes_atividade[i];
      descricoes_atividade.push(d.foto ? { ...d, foto: await guardarFotoParaEnvio(d.foto, ctx(`Atividade ${i + 1}`)) } : d);
    }
    return { ...f, foto_horimetro, foto_km, fotos, descricoes_atividade };
  };

  // Depois de gravar a OS online: o banco já gerou a mão de obra das etapas. Se alguma etapa
  // não entrou inteira na ficha (horário já apontado em outra atividade, atividade em andamento
  // encerrada etc.), mostra o motivo. Só leitura; qualquer falha aqui é ignorada.
  const avisarPendenciasMaoObra = async (osId: string) => {
    try {
      const { createClient } = await import("@/utils/supabase/client");
      const { data } = await createClient()
        .from("mao_obra_os_pendencias")
        .select("etapa, mecanico, mensagem")
        .eq("os_id", osId)
        .order("etapa");
      if (!data?.length) return;
      const texto = data
        .map((p: any) => `Etapa ${String(p.etapa ?? "").padStart(2, "0")}${p.mecanico ? ` (${p.mecanico})` : ""}: ${p.mensagem}`)
        .join("  ·  ");
      toast.show(`Mão de obra: ${texto}`, "info", 12000);
    } catch { /* aviso opcional */ }
  };

  const handleSalvar = async () => {
    if (!editingId && !form.tipo_manutencao) {
      toast.show("Escolha o tipo de manutenção da OS.", "error");
      return;
    }
    if (!form.equipamento_id || !form.horario_parada || !form.data_abertura || !temDescricaoPreenchida) {
      toast.show("Preencha Placa, Horário da Parada, Início da Manutenção e ao menos uma Descrição.", "error");
      return;
    }
    const errosDatas = errosDatasOS(form);
    if (errosDatas.length) {
      toast.show(mensagemErrosDatas(errosDatas), "error");
      return;
    }
    // OS fechada: horímetro, KM, local, motivo e, em cada atividade, início/término, mecânico
    // e assinatura (lib/osObrigatorios.ts — mesma regra do site). Aberta salva sem eles.
    const faltasFechamento = pendenciasFechamentoOS({
      status: form.status,
      data_fechamento: form.data_fechamento,
      horimetro: form.horimetro,
      km: form.km,
      local: form.local,
      motivo: form.motivo,
      etapas: form.descricoes_atividade,
    });
    if (faltasFechamento.length) {
      toast.show(mensagemPendencias(faltasFechamento), "error");
      return;
    }
    // Cada etapa com mecânico/horário vira mão de obra produtiva: precisa do código da atividade.
    const etapaSemCodigo = form.descricoes_atividade.findIndex(etapaSemCodigoMaoObra);
    if (etapaSemCodigo >= 0) {
      toast.show(`Etapa ${String(etapaSemCodigo + 1).padStart(2, "0")}: escolha a atividade de mão de obra.`, "error");
      setDescricaoExpandida(etapaSemCodigo);
      return;
    }
    setSalvando(true);
    try {
      // Fotos: guardadas no aparelho (fila de envio) e trocadas pelo endereço final no
      // Storage — a OS salva na hora e as fotos sobem em segundo plano (lib/fotosEnvio.ts).
      const fields = buildFields(await guardarFotosDaOS(form));
      const mecanicosArray = mecanicosDerivados.nomes;
      // Registro gravado (servidor ou local) — usado pra abrir a ficha ao finalizar a OS.
      let registroSalvo: any = null;

      if (editingId && String(editingId).startsWith("temp_os_")) {
        // OS criada offline e ainda não enviada: a alteração entra na própria criação que está
        // na fila (o id temporário não existe no servidor — um "update" separado era recusado
        // e a edição, ex. o fechamento, se perdia).
        const current = ordens.find((o) => o.id === editingId);
        const itemCriacao = await acharCriacaoPendenteOS(current?.numero_os);
        if (!itemCriacao) {
          toast.show("Esta OS acabou de ser enviada ao servidor. Feche, atualize a lista e edite de novo.", "error", 6000);
          setSalvando(false);
          return;
        }
        const { failed: _f, errorMessage: _e, failedAt: _fa, ...semFalha } = itemCriacao;
        await localDb.put("sync_queue", { ...semFalha, payload: { ...itemCriacao.payload, ...fields, temp_numero_os: itemCriacao.payload.temp_numero_os } });
        const updated = {
          ...current,
          ...fields,
          descricoes_atividade: parseDescricoesAtividadeJSON(fields.descricoes_atividade),
          mecanicos: mecanicosArray,
          _isPendingSync: true,
        };
        registroSalvo = updated;
        await localDb.put("ordens_servico", updated);
        setOrdens((prev) => prev.map((o) => (o.id === editingId ? updated : o)));
        window.dispatchEvent(new CustomEvent("offline-db-updated-sync_queue"));
        toast.show("OS atualizada — será enviada junto com a criação.", "success");
        await encerrarBacklogsDaOS(current?.numero_os || "");
      } else if (isOnline) {
        const fd = deserializeToFormData(fields);
        const res = editingId ? await atualizarOrdemServico(editingId, fd) : await criarOrdemServico(fd);
        if (res && "error" in res) {
          toast.show("Erro ao salvar: " + res.error, "error");
          setSalvando(false);
          return;
        }
        const saved = res as any;
        registroSalvo = saved;
        await localDb.put("ordens_servico", saved);
        if (saved?.id && Array.isArray(saved.descricoes_atividade)) void guardarDetalhesOS(saved.id, saved);
        setOrdens((prev) => (editingId ? prev.map((o) => (o.id === editingId ? saved : o)) : [saved, ...prev]));
        toast.show(editingId ? "OS atualizada!" : "OS criada!", "success");
        await encerrarBacklogsDaOS(saved.numero_os);
        if (saved?.id) void avisarPendenciasMaoObra(String(saved.id));
      } else if (editingId) {
        const current = ordens.find((o) => o.id === editingId);
        // fields.descricoes_atividade é uma STRING (JSON.stringify, ver buildFields — é o
        // formato que o FormData/fila offline espera pra reaproveitar o mesmo parse do
        // caminho online). Pro registro LOCAL exibido na lista/ficha precisa virar array de
        // novo, senão comprimirFotosParaFicha (que espera array) quebra ao abrir a ficha.
        const updated = {
          ...current,
          ...fields,
          ...(classeDoTipo(fields.tipo_manutencao) ? { classe: classeDoTipo(fields.tipo_manutencao) } : { tipo_manutencao: current?.tipo_manutencao ?? null }),
          descricoes_atividade: parseDescricoesAtividadeJSON(fields.descricoes_atividade),
          mecanicos: mecanicosArray,
          _isPendingSync: true,
        };
        registroSalvo = updated;
        await localDb.put("ordens_servico", updated);
        void guardarDetalhesOS(editingId, updated);
        await localDb.addToQueue("os", "update", { id: editingId, ...fields });
        setOrdens((prev) => prev.map((o) => (o.id === editingId ? updated : o)));
        window.dispatchEvent(new CustomEvent("offline-db-updated-sync_queue"));
        toast.show("OS atualizada offline — sincroniza quando a conexão voltar.", "success");
        await encerrarBacklogsDaOS(current?.numero_os || "");
      } else {
        const tempId = `temp_os_${Date.now()}`;
        const tempNum = `OS-OFF-${Math.floor(Math.random() * 9000) + 1000}`;
        const optimistic = {
          id: tempId,
          numero_os: tempNum,
          ...fields,
          descricoes_atividade: parseDescricoesAtividadeJSON(fields.descricoes_atividade),
          classe: classeDoTipo(fields.tipo_manutencao) || "CORRETIVA",
          foi_enviado_reserva: false,
          mecanicos: mecanicosArray,
          aprovado: false,
          _isPendingSync: true,
        };
        registroSalvo = optimistic;
        await localDb.put("ordens_servico", optimistic);
        await localDb.addToQueue("os", "create", { ...fields, temp_numero_os: tempNum, id_cliente: novoUuid() });
        setOrdens((prev) => [optimistic, ...prev]);
        window.dispatchEvent(new CustomEvent("offline-db-updated-sync_queue"));
        toast.show("OS criada offline — sincroniza quando a conexão voltar.", "success");
        await encerrarBacklogsDaOS(tempNum);
      }
      window.dispatchEvent(new CustomEvent("offline-db-updated-ordens_servico"));
      // OS gravada (no aparelho e na fila): o rascunho não é mais necessário.
      if (userId) await concluirRascunho(userId, "os", chaveRascunho, isOnline);
      setSheetOpen(false);
      if (registroSalvo?.id) {
        // A ficha guardada em cache (por id) ficou desatualizada com esta gravação.
        fichaDadosCacheRef.current.delete(String(registroSalvo.id));
        // OS finalizada: abre a ficha em PDF com Baixar / Compartilhar / Fechar — a mesma
        // tela de "Ver Ficha / Compartilhar" da lista.
        if (fields.status === "Fechada") abrirVisualizacao(registroSalvo);
      }
    } finally {
      setSalvando(false);
    }
  };

  const handleAprovar = async (o: any) => {
    if (String(o.id).startsWith("temp_os_")) {
      toast.show("Esta OS ainda não foi enviada ao servidor. Aprove depois que ela sincronizar.", "error", 6000);
      return;
    }
    const etapa = minhaEtapaAprovacao();
    if (isOnline) {
      const res = await aprovarOrdemServico(o.id, etapa);
      if (res && "error" in res) {
        toast.show("Erro ao aprovar: " + res.error, "error");
        return;
      }
      const saved = res as any;
      await localDb.put("ordens_servico", saved);
      setOrdens((prev) => prev.map((x) => (x.id === o.id ? saved : x)));
    } else {
      const updated = {
        ...o,
        ...(!etapa || etapa === "pcm" ? { aprovado_pcm: true } : {}),
        ...(!etapa || etapa === "supervisor" ? { aprovado_supervisor: true } : {}),
        _isPendingSync: true,
      };
      updated.aprovado = updated.aprovado_pcm === true && updated.aprovado_supervisor === true;
      await localDb.put("ordens_servico", updated);
      await localDb.addToQueue("os", "approve", { id: o.id, etapa });
      setOrdens((prev) => prev.map((x) => (x.id === o.id ? updated : x)));
      window.dispatchEvent(new CustomEvent("offline-db-updated-sync_queue"));
    }
    window.dispatchEvent(new CustomEvent("offline-db-updated-ordens_servico"));
    toast.show("OS aprovada.", "success");
  };

  const handleExcluir = async (o: any) => {
    const isTempLocal = String(o.id).startsWith("temp_os_");
    if (isTempLocal) {
      const queueItem = await acharCriacaoPendenteOS(o.numero_os);
      if (queueItem?.id !== undefined) await localDb.removeFromQueue(queueItem.id);
    } else if (isOnline) {
      const res = await excluirOrdemServico(o.id);
      if (res && "error" in res) {
        toast.show("Erro ao excluir: " + res.error, "error");
        return;
      }
    } else {
      await localDb.addToQueue("os", "delete", o.id);
      window.dispatchEvent(new CustomEvent("offline-db-updated-sync_queue"));
    }
    await localDb.delete("ordens_servico", o.id);
    setOrdens((prev) => prev.filter((x) => x.id !== o.id));
    window.dispatchEvent(new CustomEvent("offline-db-updated-ordens_servico"));
    toast.show("OS excluída.", "success");
  };

  // Asterisco nos campos que passam a ser obrigatórios quando a OS está sendo fechada.
  const obrigFechar = fechandoOS(form) ? " *" : "";

  const inputCls =
    "w-full px-3.5 py-3 rounded-xl border border-zinc-800 bg-zinc-900 text-zinc-100 text-sm font-semibold focus:ring-2 focus:ring-amber-500 outline-none placeholder:text-zinc-600";
  const labelCls = "block text-xs font-bold text-zinc-400 mb-1.5";

  const statusColor = (status: string) =>
    status === "Fechada" ? "text-emerald-400" : status === "Programado" ? "text-blue-400" : status === "Cancelada" ? "text-zinc-500" : "text-amber-400";

  const actionSheetItems: ActionSheetItem[] = actionItem
    ? [
        ...(podeCriar && grupoStatus(actionItem) === "programado"
          ? [{ key: "iniciar", label: "Iniciar manutenção (abrir OS)", icon: PlayCircle, onSelect: () => abrirEdicao(actionItem, { status: "Aberta", data_abertura: getCurrentLocalDatetime() }) } as ActionSheetItem]
          : []),
        ...(podeCriar && grupoStatus(actionItem) === "aberta"
          ? [{ key: "fechar", label: "Fechar OS", icon: Lock, onSelect: () => abrirEdicao(actionItem, { status: "Fechada", data_fechamento: getCurrentLocalDatetime() }) } as ActionSheetItem]
          : []),
        { key: "ver", label: "Ver Ficha / Compartilhar", icon: Eye, onSelect: () => abrirVisualizacao(actionItem) },
        ...(podeCriar ? [{ key: "editar", label: "Editar", icon: Pencil, onSelect: () => abrirEdicao(actionItem) } as ActionSheetItem] : []),
        ...(podeAprovarEstaOS(actionItem)
          ? [{ key: "aprovar", label: "Aprovar", icon: CheckCircle2, onSelect: () => handleAprovar(actionItem) } as ActionSheetItem]
          : []),
        ...(podeExcluir
          ? [{ key: "excluir", label: "Excluir", icon: Trash2, destructive: true, onSelect: () => setConfirmDelete(actionItem) } as ActionSheetItem]
          : []),
      ]
    : [];

  return (
    <div className="min-h-full p-4 space-y-4 pb-28">
      {visao === "hub" ? (
        <>
          {!isOnline && (
            <div className="flex items-center gap-2 px-3.5 py-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 text-xs font-bold text-amber-300">
              <CloudOff size={14} className="shrink-0" /> Sem conexão — o que você lançar fica salvo no aparelho e sobe sozinho quando a internet voltar.
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            {podeCriar && <HubCard icon={Plus} titulo="Nova OS" detalhe="Abrir ordem de serviço" cor="" destaque onClick={() => abrirNovo()} />}
            <HubCard
              icon={FolderOpen}
              titulo="Abertas"
              valor={total("aberta")}
              detalhe={resumo.abertasMais24h ? `${resumo.abertasMais24h} há mais de 24 h` : "Em manutenção agora"}
              cor="bg-orange-500/15 text-orange-400"
              onClick={() => irPara("aberta")}
            />
            <HubCard
              icon={CalendarClock}
              titulo="Programadas"
              valor={total("programado")}
              detalhe={resumo.programadasHoje ? `${resumo.programadasHoje} para hoje` : "Manutenções agendadas"}
              cor="bg-violet-500/15 text-violet-400"
              onClick={() => irPara("programado")}
            />
            <HubCard
              icon={CheckCheck}
              titulo="Fechadas"
              valor={total("fechada")}
              detalhe={`${resumo.fechadasHoje} hoje · ${resumo.fechadasMes} no mês`}
              cor="bg-emerald-500/15 text-emerald-400"
              onClick={() => irPara("fechada")}
            />
            {podeAprovar && (
              <div className={podeCriar ? "col-span-2" : ""}>
              <HubCard
                icon={ShieldCheck}
                titulo="Validação"
                valor={pendentesValidacao.length}
                detalhe="Aguardando sua aprovação"
                cor="bg-sky-500/15 text-sky-400"
                onClick={() => irPara("validacao")}
              />
              </div>
            )}
          </div>

          <SyncStatusCard />

          {rascunhos.length > 0 && (
            <div className="space-y-2">
              <p className="text-[11px] font-black uppercase tracking-wider text-amber-500">
                Em preenchimento ({rascunhos.length})
              </p>
              {rascunhos.map((r) => {
                const pf = r.dados?.form || {};
                const etapas = (pf.descricoes_atividade || []).filter((d: any) => String(d?.descricao || "").trim()).length;
                const outro = r.daNuvem && r.dispositivo !== (typeof localStorage !== "undefined" ? localStorage.getItem("eunaman_dispositivo_id") : "");
                const quando = new Date(r.atualizadoEm);
                return (
                  <div key={r.chave} className="rounded-2xl border border-amber-500/40 bg-amber-500/5 p-3.5 space-y-2.5">
                    <div className="flex items-start gap-3">
                      <div className="p-2 rounded-xl bg-amber-500/15 text-amber-400 shrink-0"><FileClock size={18} /></div>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-black text-zinc-50 truncate">
                          {r.chave.startsWith("edit:") ? "Edição de OS" : "Nova OS"} · {pf.placa || "sem placa"}
                        </p>
                        <p className="text-[11px] text-zinc-400">
                          {etapas} {etapas === 1 ? "etapa" : "etapas"} · salvo {quando.toLocaleDateString("pt-BR")} às {quando.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}
                        </p>
                        <p className="text-[10px] font-bold text-zinc-500 flex items-center gap-1 mt-0.5">
                          {outro ? <><Cloud size={11} /> De outro aparelho</> : <><Smartphone size={11} /> Neste aparelho{r.statusSync === "sincronizado" ? " · sincronizado" : r.statusSync === "conflito" ? " · alterado também em outro aparelho" : " · aguardando sincronização"}</>}
                        </p>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <button type="button" onClick={() => aplicarRascunho(r)} className="rounded-xl bg-amber-600 active:bg-amber-700 text-xs font-black text-white" style={{ minHeight: 44 }}>
                        Continuar
                      </button>
                      <button type="button" onClick={() => setRascunhoParaDescartar(r)} className="rounded-xl border border-zinc-800 bg-zinc-900 text-xs font-bold text-zinc-300" style={{ minHeight: 44 }}>
                        Descartar
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <div className="space-y-2">
            <p className="text-[11px] font-black uppercase tracking-wider text-zinc-500">Últimas OS</p>
            {recentes.length === 0 ? (
              <EmptyState icon={Wrench} title="Nenhuma OS ainda" description="Toque em Nova OS para abrir a primeira ordem de serviço." />
            ) : (
              recentes.map((o) => (
                <OSCard
                  key={o.id}
                  o={o}
                  agora={agora}
                  onClick={() => {
                    setActionItem(o);
                    prefetchFichaDados(o);
                  }}
                />
              ))
            )}
          </div>
        </>
      ) : (
        <>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => irPara("hub")}
              aria-label="Voltar para os cards"
              className="flex items-center justify-center rounded-xl border border-zinc-800 bg-zinc-900 text-zinc-300 active:bg-zinc-800"
              style={{ minWidth: 44, minHeight: 44 }}
            >
              <ArrowLeft size={18} />
            </button>
            <div className="min-w-0">
              <p className="text-base font-black text-zinc-50 leading-tight">{ROTULO_VISAO[visao]}</p>
              <p className="text-[11px] font-semibold text-zinc-500">
                {listaFiltrada.length} {listaFiltrada.length === 1 ? "ordem" : "ordens"}
                {visao === "aberta" && resumo.abertasMais24h > 0 ? ` · ${resumo.abertasMais24h} há mais de 24 h` : ""}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 px-3.5 py-3 rounded-xl border border-zinc-800 bg-zinc-900">
            <Search size={16} className="text-zinc-500" />
            <input
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
              placeholder="Buscar placa, nº da OS, módulo ou motivo..."
              // A regra global de input (background !important) deixava a busca branca no tema escuro do app.
              ref={(el) => {
                if (!el) return;
                el.style.setProperty("background-color", "transparent", "important");
                el.style.setProperty("border-color", "transparent", "important");
                el.style.setProperty("color", "#f4f4f5", "important");
              }}
              className="flex-1 min-w-0 bg-transparent text-sm font-semibold text-zinc-100 outline-none placeholder:text-zinc-600"
            />
            {busca && (
              <button type="button" onClick={() => setBusca("")} aria-label="Limpar busca" className="text-zinc-500">
                <X size={16} />
              </button>
            )}
          </div>

          <div className="flex gap-2 overflow-x-auto -mx-1 px-1">
            {PERIODOS.map((p) => (
              <button
                key={p.key}
                type="button"
                onClick={() => setPeriodo(p.key)}
                className={`shrink-0 px-3.5 py-2 rounded-full text-xs font-bold border ${
                  periodo === p.key ? "bg-amber-600 border-amber-500 text-white" : "bg-zinc-900 border-zinc-800 text-zinc-400"
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          {visao !== "validacao" && total(visao) > porGrupo[visao].length && (
            <p className="text-[11px] font-semibold text-zinc-500">
              Mostrando as {porGrupo[visao].length.toLocaleString("pt-BR")} mais recentes guardadas no aparelho (de {total(visao).toLocaleString("pt-BR")} no sistema).
            </p>
          )}

          {listaFiltrada.length === 0 ? (
            <EmptyState
              icon={Wrench}
              title={busca || periodo !== "todas" ? "Nada encontrado com esse filtro" : "Nenhuma OS aqui"}
              description={visao === "aberta" ? "Toque em Nova OS para abrir uma ordem de serviço." : visao === "programado" ? "Toque em Programar OS para agendar uma manutenção." : undefined}
            />
          ) : (
            <div className="space-y-2">
              {listaFiltrada.map((o) => (
                <OSCard
                  key={o.id}
                  o={o}
                  agora={agora}
                  onClick={() => {
                    setActionItem(o);
                    // Já começa a buscar/comprimir a ficha assim que o ActionSheet abre — ganha o
                    // tempo de reação do usuário até ele de fato tocar em "Ver Ficha".
                    prefetchFichaDados(o);
                  }}
                />
              ))}
            </div>
          )}

          {podeCriar && visao === "aberta" && <Fab onClick={() => abrirNovo()} icon={<Plus size={20} />} label="Nova OS" />}
          {podeCriar && visao === "programado" && (
            <Fab onClick={() => abrirNovo({ status: "Programado" })} icon={<CalendarClock size={20} />} label="Programar OS" />
          )}
        </>
      )}

      {/* ─── FORMULÁRIO ─── */}
      <BottomSheet open={sheetOpen} onClose={fecharFormulario} title={editingId ? "Editar OS" : escolhaInicial ? "Nova OS · Tipo de manutenção" : "Nova OS"} fullHeight>
        {escolhaInicial && !editingId ? (
          <EscolhaTipoOS
            tipo={form.tipo_manutencao}
            motivo={form.motivo}
            motivos={listaMotivos}
            onEscolher={(tipo, motivo) => setForm((p) => ({ ...p, tipo_manutencao: tipo, motivo }))}
            onContinuar={() => setEscolhaInicial(false)}
          />
        ) : (
        <div className="space-y-4 pb-4">
          <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800">
            <IndicadorRascunho estado={formSujo || protecaoRascunho.statusSync === "conflito" ? estadoRascunho : "ocioso"} ultimoSalvo={ultimoSalvo} online={isOnline} onTentarDeNovo={() => void salvarRascunhoAgora()} protecao={protecaoRascunho} />
          </div>
          <div>
            <label className={labelCls}>Horário Real da Parada *</label>
            <input
              type="datetime-local"
              value={form.horario_parada}
              onChange={(e) => setForm((p) => ({ ...p, horario_parada: e.target.value }))}
              className={inputCls}
            />
          </div>

          {/* Um campo abaixo do outro (lado a lado ficava apertado no celular). */}
          <div>
            <label className={labelCls}>{form.status === "Programado" ? "Data programada *" : "Início Manutenção *"}</label>
            <input
              type="datetime-local"
              value={form.data_abertura}
              onChange={(e) => setForm((p) => ({ ...p, data_abertura: e.target.value }))}
              className={inputCls}
            />
          </div>

          <div>
            <label className={labelCls}>Fechamento</label>
            <input
              type="datetime-local"
              value={form.data_fechamento}
              onChange={(e) => setForm((p) => ({ ...p, data_fechamento: e.target.value, status: e.target.value ? "Fechada" : p.status }))}
              className={inputCls}
            />
          </div>

          <div>
            <label className={labelCls}>Status *</label>
            <select value={form.status} onChange={(e) => setForm((p) => ({ ...p, status: e.target.value }))} className={inputCls}>
              {STATUS_OPTIONS.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
          </div>

          <div>
            <label className={labelCls}>Placa *</label>
            <SearchableSelect value={form.equipamento_id} onChange={onSelecionarPlaca} options={placasOptions} placeholder="Selecione o equipamento..." />
          </div>

          {/* Preenchida sozinha ao escolher a placa (dá pra corrigir se precisar). */}
          <div>
            <label className={labelCls}>Categoria</label>
            <input
              value={form.operacao_tipo}
              onChange={(e) => setForm((p) => ({ ...p, operacao_tipo: e.target.value.toUpperCase() }))}
              placeholder={form.equipamento_id ? "" : "Escolha a placa"}
              className={inputCls}
            />
          </div>

          {/* Horímetro e KM com a foto do painel logo abaixo — ao terminar de digitar, a câmera abre sozinha. */}
          <div className="space-y-2">
            <label className={labelCls}>Horímetro{obrigFechar}</label>
            <input
              type="number"
              inputMode="decimal"
              step="0.1"
              value={form.horimetro}
              onChange={(e) => setForm((p) => ({ ...p, horimetro: e.target.value }))}
              onBlur={(e) => pedirFotoSeFaltar("foto_horimetro", e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
              className={inputCls}
            />
            <FotoSlot label="Foto do horímetro" url={form.foto_horimetro} onCapture={() => abrirCamera("foto_horimetro")} onClear={() => setForm((p) => ({ ...p, foto_horimetro: "" }))} />
          </div>

          <div className="space-y-2">
            <label className={labelCls}>KM{obrigFechar}</label>
            <input
              type="number"
              inputMode="decimal"
              step="0.1"
              value={form.km}
              onChange={(e) => setForm((p) => ({ ...p, km: e.target.value }))}
              onBlur={(e) => pedirFotoSeFaltar("foto_km", e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
              className={inputCls}
            />
            <FotoSlot label="Foto do KM" url={form.foto_km} onCapture={() => abrirCamera("foto_km")} onClear={() => setForm((p) => ({ ...p, foto_km: "" }))} />
          </div>


          <div>
            <label className={labelCls}>Local da Atividade{obrigFechar}</label>
            <input value={form.local} onChange={(e) => setForm((p) => ({ ...p, local: e.target.value }))} placeholder="Onde foi feito o serviço?" className={inputCls} />
          </div>

          <BacklogPendentesCard
            pendentes={backlogsPendentes}
            selecionados={form.backlogs_fechar}
            onFechar={fecharBacklogNaOS}
            onDesfazer={desfazerBacklogNaOS}
            inputCls={inputCls}
            fotos={form.backlog_fotos_tmp || []}
            fotoProcessando={fotoBacklogProcessando}
            onCapturarFoto={(restantes) => abrirCamera("backlog:+", restantes)}
            onGaleriaFoto={galeriaFotoBacklog}
            onGaleriaNativa={(restantes) => abrirCamera("backlog:+", restantes, true)}
            onRemoverFoto={(idx) => setForm((p) => ({ ...p, backlog_fotos_tmp: (p.backlog_fotos_tmp || []).filter((_, i) => i !== idx) }))}
            onLimparFotos={() => setForm((p) => ({ ...p, backlog_fotos_tmp: [] }))}
          />

          {/* Descrições da atividade por ETAPAS — cada etapa com descrição, horário, foto e
              mecânico. Mesmo padrão visual dos demais campos do formulário. */}
          <div className="space-y-2.5">
            <div className="flex items-end justify-between gap-2">
              <div>
                <label className={labelCls + " mb-0"}>Descrições da Atividade *</label>
                <p className="text-[11px] text-zinc-500">
                  {etapasPreenchidas} de {form.descricoes_atividade.length} {form.descricoes_atividade.length === 1 ? "etapa preenchida" : "etapas preenchidas"}
                </p>
              </div>
            </div>

            <ResumoTemposOS etapas={form.descricoes_atividade} dataPadrao={(form.data_abertura || "").slice(0, 10)} />

            {form.descricoes_atividade.map((bloco, idx) => {
              const numero = String(idx + 1).padStart(2, "0");
              const total = form.descricoes_atividade.length;
              const atualizar = (campo: keyof DescricaoAtividadeForm, valor: string) =>
                setForm((p) => {
                  const arr = [...p.descricoes_atividade];
                  arr[idx] = { ...arr[idx], [campo]: valor };
                  return { ...p, descricoes_atividade: arr };
                });
              const preenchida = !!bloco.descricao.trim();

              // ── Etapa recolhida: resumo + ações ──
              if (idx !== descricaoExpandida) {
                return (
                  <div key={idx} className={`rounded-xl border ${preenchida ? "border-zinc-800" : "border-amber-500/40"} bg-zinc-900`}>
                    <button
                      type="button"
                      onClick={() => setDescricaoExpandida(idx)}
                      className="w-full flex items-start gap-3 p-3.5 text-left"
                    >
                      <span className={`shrink-0 mt-0.5 flex items-center justify-center w-8 h-8 rounded-lg text-[11px] font-black ${preenchida ? "bg-emerald-500/15 text-emerald-400" : "bg-amber-500/15 text-amber-400"}`}>
                        {numero}
                      </span>
                      <span className="flex-1 min-w-0">
                        <span className="block text-[10px] font-black uppercase tracking-wide text-zinc-500">
                          Etapa {numero}{bloco.backlog_id ? " · Backlog" : ""}
                        </span>
                        {bloco.hora_inicio && (
                          <span className="block mt-0.5"><SeloStatus status={statusAtividade(bloco)} /></span>
                        )}
                        <span className={`block text-sm font-semibold truncate ${preenchida ? "text-zinc-100" : "text-amber-400"}`}>
                          {preenchida ? bloco.descricao.trim() : "Toque para preencher"}
                        </span>
                        {(bloco.hora_inicio || bloco.mecanico_nome || bloco.foto) && (
                          <span className="block text-[11px] text-zinc-500 truncate mt-0.5">
                            {[
                              bloco.hora_inicio && resumoEtapa(bloco, (form.data_abertura || "").slice(0, 10)),
                              bloco.mecanico_nome,
                              bloco.foto && "com foto",
                            ].filter(Boolean).join(" · ")}
                          </span>
                        )}
                      </span>
                      {preenchida ? <CheckCircle2 size={18} className="text-emerald-500 shrink-0 mt-1" /> : <Pencil size={16} className="text-amber-400 shrink-0 mt-1" />}
                    </button>
                    <div className="flex items-center justify-end gap-1 px-2 pb-2 -mt-1">
                      <button type="button" disabled={idx === 0} onClick={() => moverEtapa(idx, -1)} aria-label="Subir etapa" className="p-2 rounded-lg text-zinc-400 active:bg-zinc-800 disabled:opacity-30">
                        <ArrowUp size={16} />
                      </button>
                      <button type="button" disabled={idx === total - 1} onClick={() => moverEtapa(idx, 1)} aria-label="Descer etapa" className="p-2 rounded-lg text-zinc-400 active:bg-zinc-800 disabled:opacity-30">
                        <ArrowDown size={16} />
                      </button>
                      {total > 1 && (
                        <button type="button" onClick={() => setEtapaParaExcluir(idx)} aria-label="Excluir etapa" className="p-2 rounded-lg text-red-400 active:bg-red-500/10">
                          <Trash2 size={16} />
                        </button>
                      )}
                    </div>
                  </div>
                );
              }

              // ── Etapa aberta: edição ──
              return (
                <div key={idx} className="rounded-xl border border-amber-500/60 bg-zinc-900 p-3.5 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2">
                      <span className="flex items-center justify-center w-8 h-8 rounded-lg bg-amber-500/15 text-amber-400 text-[11px] font-black">{numero}</span>
                      <span className="text-xs font-black uppercase tracking-wide text-zinc-100">Etapa {numero}{bloco.backlog_id ? " · Backlog" : ""}</span>
                    </span>
                    <button type="button" onClick={() => setDescricaoExpandida(null)} className="text-[11px] font-black text-zinc-400 uppercase px-2 py-1">
                      Recolher
                    </button>
                  </div>

                  <div>
                    <label className={labelCls}>O que foi feito *</label>
                    <textarea
                      value={bloco.descricao}
                      onChange={(e) => atualizar("descricao", e.target.value)}
                      rows={3}
                      placeholder="Descreva a falha ou a manutenção desta etapa..."
                      className={inputCls + " resize-y leading-relaxed"}
                    />
                  </div>

                  {/* Atividade de mão de obra: todo serviço da OS é produtivo. Ao salvar a OS,
                      a etapa vira atividade na ficha de mão de obra do mecânico (lib/maoObraOS.ts). */}
                  <div>
                    <label className={labelCls}>Atividade de mão de obra *</label>
                    <select
                      value={bloco.apontamento_codigo || ""}
                      onChange={(e) => atualizar("apontamento_codigo", e.target.value)}
                      className={inputCls}
                    >
                      <option value="">Selecione a atividade...</option>
                      {bloco.apontamento_codigo && !codigosMaoObra.some((c) => c.codigo === bloco.apontamento_codigo) && (
                        <option value={bloco.apontamento_codigo}>{bloco.apontamento_codigo}</option>
                      )}
                      {codigosMaoObra.map((c) => (
                        <option key={c.codigo} value={c.codigo}>{c.codigo} - {c.descricao}</option>
                      ))}
                    </select>
                    <p className="mt-1 text-[11px] text-zinc-500 px-1">Produtivo. Ao salvar a OS, entra na ficha de mão de obra do mecânico.</p>
                  </div>

                  <ControleTempoEtapa
                    etapa={bloco}
                    obrigatorio={!!obrigFechar}
                    dataPadrao={(form.data_abertura || "").slice(0, 10)}
                    onChange={(nova) =>
                      setForm((p) => {
                        const arr = [...p.descricoes_atividade];
                        arr[idx] = { ...arr[idx], data: nova.data || "", hora_inicio: nova.hora_inicio || "", hora_fim: nova.hora_fim || "" };
                        return { ...p, descricoes_atividade: arr };
                      })
                    }
                  />

                  <div>
                    <label className={labelCls}>Foto da etapa</label>
                    <FotoSlot
                      label="Foto desta etapa"
                      url={bloco.foto}
                      onCapture={() => abrirCamera(`descricao:${idx}`)}
                      onClear={() => atualizar("foto", "")}
                    />
                  </div>

                  {/* Mecânico responsável POR ESTA etapa (cada etapa pode ser de um mecânico). */}
                  <div className="space-y-2">
                    <label className={labelCls + " mb-0"}>Mecânico desta etapa{obrigFechar}</label>
                    {/* Só mecânicos ATIVOS do cadastro central (colaboradores); nome + matrícula vêm de lá. */}
                    <SearchableSelect
                      value={valorMecanico(bloco.mecanico_id, bloco.mecanico_nome, colaboradores as Colaborador[])}
                      onChange={(v) => {
                        const r = resolverMecanico(v, colaboradores as Colaborador[]);
                        setForm((p) => {
                          const arr = [...p.descricoes_atividade];
                          arr[idx] = { ...arr[idx], mecanico_id: r.id || "", mecanico_nome: r.nome, mecanico_matricula: r.id ? r.matricula : arr[idx].mecanico_matricula };
                          return { ...p, descricoes_atividade: arr };
                        });
                        // depois do setForm: o formRef pega o mecânico novo no próximo render
                        setTimeout(() => { void buscarUltimoHorarioMecanico(idx, r.nome, r.matricula || bloco.mecanico_matricula || ""); }, 0);
                      }}
                      options={opcoesMecanicos(colaboradores as Colaborador[], { atual: { id: bloco.mecanico_id, nome: bloco.mecanico_nome, matricula: bloco.mecanico_matricula } })}
                      placeholder="Buscar mecânico por nome ou matrícula..."
                    />
                    {(() => {
                      const u = ultimoMO[bloco.etapa_id || `i${idx}`];
                      if (!u || !bloco.mecanico_nome.trim() || u.nome.trim().toUpperCase() !== bloco.mecanico_nome.trim().toUpperCase()) return null;
                      const hoje = getCurrentLocalDatetime().slice(0, 10);
                      const dia = u.data === hoje ? "hoje" : `em ${u.data.slice(8, 10)}/${u.data.slice(5, 7)}`;
                      if (u.carregando) return <p className="text-[11px] text-zinc-500 px-1">Buscando último apontamento de mão de obra...</p>;
                      return (
                        <div className="rounded-lg border border-sky-500/30 bg-sky-500/10 px-3 py-2 space-y-1">
                          {u.hora ? (
                            <>
                              <p className="text-[11px] text-sky-300">
                                Último apontamento {dia}: <b>{u.hora}</b>{u.fonte ? ` (${u.fonte})` : ""}.
                                {u.aplicado && bloco.hora_inicio === u.hora ? " Início preenchido com esse horário." : ""}
                              </p>
                              {bloco.hora_inicio !== u.hora && (
                                <button
                                  type="button"
                                  onClick={() => atualizar("hora_inicio", u.hora as string)}
                                  className="text-[11px] font-black uppercase tracking-wide text-sky-300 underline"
                                >
                                  Usar {u.hora} no início
                                </button>
                              )}
                            </>
                          ) : (
                            <p className="text-[11px] text-zinc-400">Sem apontamento de mão de obra desse mecânico {dia}.</p>
                          )}
                          {u.emAberto && (
                            <p className="text-[11px] text-amber-400">A ficha tem uma atividade sem término desde {u.emAberto}. Confira na ficha de mão de obra.</p>
                          )}
                        </div>
                      );
                    })()}
                    {bloco.mecanico_nome.trim() && (
                      <p className="text-[11px] font-semibold text-zinc-400 px-1">
                        {bloco.mecanico_matricula ? `Matrícula ${bloco.mecanico_matricula}` : "Matrícula não cadastrada — atualize no cadastro de colaboradores (Base de Frotas)."}
                      </p>
                    )}
                    {bloco.mecanico_nome.trim() && (
                      <SignaturePad label={`Assinatura — ${bloco.mecanico_nome}`} value={bloco.mecanico_assinatura} onChange={(v) => atualizar("mecanico_assinatura", v)} />
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      if (!bloco.descricao.trim()) {
                        toast.show("Descreva o que foi feito nesta etapa antes de concluir.", "error");
                        return;
                      }
                      if (etapaSemCodigoMaoObra(bloco)) {
                        toast.show("Escolha a atividade de mão de obra desta etapa.", "error");
                        return;
                      }
                      setDescricaoExpandida(null);
                    }}
                    className="w-full rounded-xl bg-amber-600 active:bg-amber-700 text-white text-sm font-black"
                    style={{ minHeight: 48 }}
                  >
                    Concluir etapa {numero}
                  </button>
                </div>
              );
            })}

            <button
              type="button"
              onClick={adicionarEtapa}
              className="w-full flex items-center justify-center gap-2 rounded-xl border border-dashed border-zinc-700 bg-zinc-900 text-sm font-bold text-zinc-300 active:bg-zinc-800"
              style={{ minHeight: 48 }}
            >
              <Plus size={16} /> Adicionar etapa {String(form.descricoes_atividade.length + 1).padStart(2, "0")}
            </button>
          </div>

          <div>
            <label className={labelCls}>Tipo de manutenção{editingId ? "" : " *"}</label>
            <select
              value={form.tipo_manutencao}
              onChange={(e) => {
                const tipo = e.target.value;
                setForm((p) => ({
                  ...p,
                  tipo_manutencao: tipo,
                  // Preventiva = BASE TEMPO; saindo dela, o motivo volta a ser escolhido.
                  motivo: tipo === "PREVENTIVA" ? MOTIVO_PREVENTIVA : p.tipo_manutencao === "PREVENTIVA" ? "" : p.motivo,
                }));
              }}
              className={inputCls}
            >
              <option value="">{editingId ? "Não informado" : "Selecione..."}</option>
              {TIPOS_MANUTENCAO.map((t) => (
                <option key={t.valor} value={t.valor}>{t.rotulo}</option>
              ))}
            </select>
          </div>

          <div>
            <label className={labelCls}>Motivo{obrigFechar}{form.tipo_manutencao === "PREVENTIVA" ? " · automático na preventiva" : ""}</label>
            <select
              value={form.motivo}
              disabled={form.tipo_manutencao === "PREVENTIVA"}
              onChange={(e) => setForm((p) => ({ ...p, motivo: e.target.value }))}
              className={`${inputCls} disabled:opacity-70`}
            >
              <option value="">Selecione...</option>
              {listaMotivos.map((m) => (
                <option key={m} value={m}>{m}</option>
              ))}
              {form.motivo && !listaMotivos.includes(form.motivo) && <option value={form.motivo}>{form.motivo}</option>}
            </select>
          </div>

          {/* Aprovações / Assinaturas de Responsáveis — PCM, Sup. Manutenção EUN e Ass. Suzano (Encarregado e Operador saíram da tela, mas
              o que já foi assinado neles continua guardado na OS), cada um com
              nome + matrícula + assinatura própria. Quem efetivamente aprova a OS no fluxo
              de validação (duas etapas) é feito por cargo de login (ver podeAprovar acima) —
              esta seção é o registro em papel/assinatura de quem esteve envolvido. */}
          <div className="p-3.5 rounded-xl bg-zinc-900/60 border border-zinc-800 space-y-3">
            <p className="text-[11px] font-black text-zinc-300 uppercase tracking-wide">Aprovações / Assinaturas de Responsáveis</p>
            {CARGOS_ASSINATURA.map(({ key, label }) => {
              const dado = form.cargos[key] || blankCargoDado();
              const pulado = form.cargosPulados.includes(key);
              const expandido = cargoExpandido === key;

              // Pulado — linha compacta, só com a opção de reabrir.
              if (pulado) {
                return (
                  <div key={key} className="p-3 rounded-xl bg-zinc-900 border border-zinc-800 flex items-center justify-between">
                    <span className="text-[10px] font-black text-zinc-400 uppercase">{label}</span>
                    <button
                      type="button"
                      onClick={() => setForm((p) => ({ ...p, cargosPulados: p.cargosPulados.filter((k) => k !== key) }))}
                      className="text-[10px] font-black text-amber-500 uppercase"
                    >
                      Pulado — reabrir
                    </button>
                  </div>
                );
              }

              // Suspenso (padrão) — só o nome do cargo + status; toca pra abrir os campos.
              if (!expandido) {
                return (
                  <div
                    key={key}
                    onClick={() => setCargoExpandido(key)}
                    className="p-3 rounded-xl bg-zinc-900 border border-zinc-800 flex items-center justify-between cursor-pointer"
                  >
                    <div className="flex-1 min-w-0">
                      <span className="text-[10px] font-black text-zinc-400 uppercase block">{label}</span>
                      {dado.assinatura ? (
                        <span className="text-[10px] font-bold text-emerald-400">
                          ✅ {dado.nome}{dado.matricula ? ` — Mat. ${dado.matricula}` : ""}
                        </span>
                      ) : (
                        <span className="text-[10px] text-zinc-500">Toque para assinar</span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setForm((p) => ({ ...p, cargosPulados: [...p.cargosPulados, key] }));
                      }}
                      className="text-[10px] font-black text-zinc-500 uppercase shrink-0 ml-2"
                    >
                      Pular
                    </button>
                  </div>
                );
              }

              // Expandido — campos de nome/matrícula/assinatura abertos pra edição.
              return (
                <div key={key} className="p-3 rounded-xl bg-zinc-900 border border-amber-700/50 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-black text-amber-500 uppercase">{label}</span>
                    <button type="button" onClick={() => setCargoExpandido(null)} className="text-[10px] font-black text-zinc-500 uppercase">
                      Fechar
                    </button>
                  </div>
                  <input
                    value={dado.nome}
                    onChange={(e) =>
                      setForm((p) => ({ ...p, cargos: { ...p.cargos, [key]: { ...dado, nome: e.target.value } } }))
                    }
                    placeholder="Nome completo"
                    className={inputCls}
                  />
                  <input
                    value={dado.matricula}
                    onChange={(e) =>
                      setForm((p) => ({ ...p, cargos: { ...p.cargos, [key]: { ...dado, matricula: e.target.value } } }))
                    }
                    placeholder="Matrícula"
                    className={inputCls}
                  />
                  {dado.nome.trim() && (
                    <SignaturePad
                      label={`Assinatura — ${label}`}
                      value={dado.assinatura}
                      onChange={(v) => setForm((p) => ({ ...p, cargos: { ...p.cargos, [key]: { ...dado, assinatura: v } } }))}
                    />
                  )}
                </div>
              );
            })}
          </div>

          <div>
            <label className={labelCls}>Observações</label>
            <textarea value={form.observacoes} onChange={(e) => setForm((p) => ({ ...p, observacoes: e.target.value }))} rows={3} className={inputCls} />
          </div>

          {/* Fotos do serviço */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <label className={labelCls}>Fotos do Serviço ({form.fotos.filter(Boolean).length}/{MAX_FOTOS_SERVICO})</label>
              {form.fotos.filter(Boolean).length < MAX_FOTOS_SERVICO && (
                <button
                  type="button"
                  onClick={() => {
                    const restantes = MAX_FOTOS_SERVICO - form.fotos.filter(Boolean).length;
                    if (hasNativeCamera()) {
                      abrirCamera("fotos:+", restantes);
                    } else {
                      // Navegador (fora do APK): mantém o slot vazio pra escolher arquivo.
                      setForm((p) => ({ ...p, fotos: [...p.fotos, ""] }));
                    }
                  }}
                  className="text-[10px] font-black text-amber-500 uppercase"
                >
                  + Adicionar
                </button>
              )}
            </div>
            {form.fotos.length > 0 && (
              <div className="grid grid-cols-3 gap-2">
                {form.fotos.map((url, idx) => (
                  <FotoSlot
                    key={idx}
                    label={`Foto ${idx + 1}`}
                    url={url}
                    onCapture={() => abrirCamera(`fotos:${idx}`)}
                    onClear={() => setForm((p) => ({ ...p, fotos: p.fotos.filter((_, i) => i !== idx) }))}
                  />
                ))}
              </div>
            )}
          </div>

          <button
            onClick={handleSalvar}
            disabled={salvando || !form.equipamento_id || !temDescricaoPreenchida}
            className="w-full py-3.5 rounded-xl text-sm font-black text-white bg-amber-600 active:bg-amber-700 disabled:opacity-60"
          >
            {salvando ? "Salvando..." : editingId ? "Salvar Alterações" : "Abrir OS"}
          </button>
        </div>
        )}
      </BottomSheet>

      {fichaBusyMsg && (
        <div className="fixed inset-0 z-[1300] flex flex-col items-center justify-center bg-zinc-950/90 backdrop-blur-md text-zinc-50">
          <div className="w-10 h-10 border-4 border-amber-500 border-t-transparent rounded-full animate-spin" />
          <p className="mt-3 text-sm font-bold text-zinc-300">{fichaBusyMsg}</p>
        </div>
      )}

      {/* ─── FICHA OFICIAL (visualizar / baixar / compartilhar) — mesmo layout do site ─── */}
      {fichaData && (
        <FichaPreviewModal
          html={gerarHtmlFichaOS(fichaData)}
          resolverImagemAmpliada={(src) => fichaAltaResolucao?.get(src) || src}
          onClose={() => setFichaData(null)}
          onDownload={async () => {
            // Repetir Baixar/Compartilhar da MESMA ficha sem mudanças reusa o PDF do cache
            // (quase instantâneo); senão, o html2canvas (pesado) vai rodar agora.
            const assinatura = JSON.stringify(fichaData);
            const jaPronto = fichaPdfCacheRef.current.get(fichaData.id)?.assinatura === assinatura;
            if (!jaPronto) {
              setFichaBusyMsg("Gerando PDF...");
              // Dá 2 frames pro navegador pintar o spinner ANTES do html2canvas travar a
              // thread principal — sem isso o clique parecia não fazer nada (sem spinner
              // nenhum) até o PDF terminar de gerar.
              await aguardarRepaint();
            }
            try {
              const blob = await getOrGerarBlobFicha(fichaData);
              await gerarFichaOSPDF(fichaData, "download", blob);
            } finally {
              setFichaBusyMsg(null);
            }
          }}
          onShare={async () => {
            const assinatura = JSON.stringify(fichaData);
            const jaPronto = fichaPdfCacheRef.current.get(fichaData.id)?.assinatura === assinatura;
            if (!jaPronto) {
              setFichaBusyMsg("Preparando ficha para compartilhamento...");
              await aguardarRepaint();
            }
            try {
              const blob = await getOrGerarBlobFicha(fichaData);
              await gerarFichaOSPDF(fichaData, "share", blob);
            } finally {
              setFichaBusyMsg(null);
            }
          }}
        />
      )}


      <ActionSheet open={!!actionItem} onClose={() => setActionItem(null)} title={actionItem ? `OS ${actionItem.numero_os}` : undefined} items={actionSheetItems} />

      <ActionSheet
        open={opcoesSaida}
        onClose={() => setOpcoesSaida(false)}
        title="Sair da OS?"
        items={[
          { key: "manter", label: "Sair — o rascunho fica salvo", icon: FileClock, onSelect: () => { void salvarRascunhoAgora(); setSheetOpen(false); } },
          { key: "descartar", label: "Descartar o que foi preenchido", icon: Trash2, destructive: true, onSelect: () => setConfirmarDescarte(true) },
        ]}
      />
      <ConfirmDialog
        open={etapaParaExcluir !== null}
        onClose={() => setEtapaParaExcluir(null)}
        onConfirm={() => { if (etapaParaExcluir !== null) excluirEtapa(etapaParaExcluir); }}
        title={`Excluir a etapa ${String((etapaParaExcluir ?? 0) + 1).padStart(2, "0")}?`}
        description={etapaParaExcluir !== null && form.descricoes_atividade[etapaParaExcluir]?.backlog_id ? "Ela fechava um item do backlog — o item volta a ficar pendente." : "O texto, horários, foto e assinatura desta etapa serão apagados."}
        confirmLabel="Excluir etapa"
        destructive
      />
      <ConfirmDialog
        open={!!rascunhoParaDescartar}
        onClose={() => setRascunhoParaDescartar(null)}
        onConfirm={async () => {
          if (rascunhoParaDescartar && userId) await descartarRascunho(userId, "os", rascunhoParaDescartar.chave, isOnline);
          setRascunhoParaDescartar(null);
          void recarregarRascunhos();
          toast.show("Rascunho descartado.", "success");
        }}
        title="Descartar este rascunho?"
        description="Ele vai para a lixeira (Central de sincronização) e pode ser recuperado por 15 dias."
        confirmLabel="Descartar"
        destructive
      />
      <ConfirmDialog
        open={confirmarDescarte}
        onClose={() => setConfirmarDescarte(false)}
        onConfirm={async () => {
          await descartarRascunhoAtual();
          setSheetOpen(false);
        }}
        title={editingId ? "Descartar as alterações?" : "Descartar esta OS?"}
        description="O que você preencheu vai para a lixeira (Central de sincronização) e pode ser recuperado por 15 dias."
        confirmLabel="Descartar"
        cancelLabel="Continuar editando"
        destructive
      />
      <ConfirmDialog
        open={!!confirmDelete}
        onClose={() => setConfirmDelete(null)}
        onConfirm={() => confirmDelete && handleExcluir(confirmDelete)}
        title="Excluir OS"
        description="Esta ação não pode ser desfeita. Backlogs vinculados a esta OS não serão excluídos."
        destructive
      />
    </div>
  );
}
