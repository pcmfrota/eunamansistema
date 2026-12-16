"use client";
import { useState, useEffect, useRef, useMemo, useCallback } from "react";
import { X, CheckCircle2, AlertTriangle, ListChecks, Check, FlipHorizontal, Maximize2 } from "lucide-react";
import { SearchableSelect } from '@/components/SearchableSelect';

// ─── Componente de Câmera In-Page ────────────────────────────────────────────
// Usa getUserMedia para tirar foto sem sair da página (evita reload no mobile)
function CameraModal({ onCapture, onClose }: { onCapture: (dataUrl: string) => void; onClose: () => void }) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [facingMode, setFacingMode] = useState<"environment" | "user">("environment");
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [captured, setCaptured] = useState<string | null>(null);

  const startCamera = useCallback(async (mode: "environment" | "user") => {
    setReady(false);
    setError(null);
    // Para stream anterior
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(t => t.stop());
      streamRef.current = null;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: mode, width: { ideal: 1280 }, height: { ideal: 960 } },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        videoRef.current.onloadedmetadata = () => {
          videoRef.current?.play();
          setReady(true);
        };
      }
    } catch (err: any) {
      setError("Não foi possível acessar a câmera. Verifique as permissões.");
    }
  }, []);

  useEffect(() => {
    startCamera(facingMode);
    return () => {
      streamRef.current?.getTracks().forEach(t => t.stop());
    };
  }, [facingMode, startCamera]);

  const handleCapture = () => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas) return;
    const MAX = 800;
    let w = video.videoWidth;
    let h = video.videoHeight;
    if (w > h) { if (w > MAX) { h = Math.round(h * MAX / w); w = MAX; } }
    else        { if (h > MAX) { w = Math.round(w * MAX / h); h = MAX; } }
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, w, h);
    const dataUrl = canvas.toDataURL("image/jpeg", 0.6);
    setCaptured(dataUrl);
    // Para o stream enquanto mostra preview
    streamRef.current?.getTracks().forEach(t => t.stop());
  };

  const handleConfirm = () => {
    if (captured) onCapture(captured);
    onClose();
  };

  const handleRetake = () => {
    setCaptured(null);
    startCamera(facingMode);
  };

  const toggleCamera = () => {
    setFacingMode(prev => prev === "environment" ? "user" : "environment");
    setCaptured(null);
  };

  return (
    <div className="fixed inset-0 z-[300] flex items-center justify-center bg-black/90 backdrop-blur-sm">
      <div className="relative w-full max-w-md flex flex-col gap-3 p-4">
        {/* Header */}
        <div className="flex items-center justify-between">
          <span className="text-white font-semibold text-sm">📷 Tirar Foto</span>
          <button type="button" onClick={() => { streamRef.current?.getTracks().forEach(t => t.stop()); onClose(); }}
            className="text-white/70 hover:text-white transition-colors p-1">
            <X size={22} />
          </button>
        </div>

        {error ? (
          <div className="text-center py-12">
            <p className="text-red-400 text-sm mb-4">{error}</p>
            <button type="button" onClick={() => startCamera(facingMode)}
              className="px-4 py-2 bg-blue-600 text-white rounded-lg text-sm">Tentar novamente</button>
          </div>
        ) : captured ? (
          // Preview da foto capturada
          <>
            <div className="rounded-xl overflow-hidden bg-black aspect-[4/3] w-full">
              <img src={captured} alt="Preview" className="w-full h-full object-contain" />
            </div>
            <div className="flex gap-3 justify-center">
              <button type="button" onClick={handleRetake}
                className="flex-1 py-3 rounded-xl bg-zinc-700 text-white font-semibold text-sm hover:bg-zinc-600 transition-colors">
                🔄 Nova Foto
              </button>
              <button type="button" onClick={handleConfirm}
                className="flex-1 py-3 rounded-xl bg-emerald-600 text-white font-semibold text-sm hover:bg-emerald-500 transition-colors">
                ✅ Usar Esta
              </button>
            </div>
          </>
        ) : (
          // Viewfinder da câmera
          <>
            <div className="rounded-xl overflow-hidden bg-black aspect-[4/3] w-full relative">
              <video ref={videoRef} autoPlay playsInline muted
                className="w-full h-full object-cover" />
              {!ready && (
                <div className="absolute inset-0 flex items-center justify-center">
                  <div className="w-8 h-8 border-2 border-white border-t-transparent rounded-full animate-spin" />
                </div>
              )}
            </div>
            <div className="flex gap-3 items-center justify-center">
              <button type="button" onClick={toggleCamera}
                className="p-3 rounded-full bg-zinc-700/80 text-white hover:bg-zinc-600 transition-colors" title="Virar câmera">
                <FlipHorizontal size={20} />
              </button>
              <button type="button" onClick={handleCapture} disabled={!ready}
                className="w-16 h-16 rounded-full bg-white border-4 border-zinc-300 shadow-lg flex items-center justify-center hover:scale-105 active:scale-95 transition-transform disabled:opacity-50">
                <div className="w-11 h-11 rounded-full bg-zinc-900" />
              </button>
              <div className="w-12" />{/* Spacer */}
            </div>
          </>
        )}

        {/* Canvas oculto para captura */}
        <canvas ref={canvasRef} className="hidden" />
      </div>
    </div>
  );
}
import { criarOrdemServico, atualizarOrdemServico } from "./actions";
import { encerrarBacklogs } from "@/app/backlog/actions";
import { criarColaborador } from "@/app/base-frotas/actions";
import { opcoesMecanicos, valorMecanico, resolverMecanico, type Colaborador } from "@/lib/colaboradores";
import { dataLocal } from "@/lib/tempoAtividades";
import { useOffline } from "@/components/offline-provider";
import { useAuth } from "@/components/auth-context";
import { IndicadorRascunho } from "@/components/IndicadorRascunho";
import { CARGOS_ASSINATURA } from "@/lib/fichaAssinaturas";
import { pendenciasFechamentoOS, mensagemPendencias, fechandoOS, errosDatasOS, mensagemErrosDatas } from "@/lib/osObrigatorios";
import { salvarRascunho, melhorRascunho, descartarRascunho, concluirRascunho, useProtecaoRascunho, estadoDaSync, idDispositivo, listarRascunhosLocais, lerRascunhosNuvem, limparMarcadoresFoto, type EstadoSalvamento, type Rascunho } from "@/lib/rascunhos";
import EtapasAtividade, { etapasIniciais, resumoEtapas, etapaSemCodigoMaoObraSite, type EtapaAtividade } from "./EtapasAtividade";
import { localDb, serializeFormData } from "@/lib/offline-db";
import { TIPOS_MANUTENCAO, MOTIVO_PREVENTIVA, classeDoTipo, ehTipoManutencao } from "@/lib/tipoManutencao";

type OS = {
  id: string;
  numero_os: string;
  placa: string | null;
  modulo: string | null;
  status: string | null;
  data_abertura: string;
  data_fechamento: string | null;
  horas_manutencao: number | null;
  descricao: string | null;
  horimetro: number | null;
  km: number | null;
  foto_horimetro?: string | null;
  foto_km?: string | null;
  operacao_tipo: string | null;
  local: string | null;
  classe: string | null;
  tipo_manutencao?: string | null;
  foi_enviado_reserva: boolean | null;
  motivo: string | null;
  sistema: string | null;
  sub_sistema: string | null;
  componente: string | null;
  horario_parada: string | null;
  qual_reserva: string | null;
  horas_reserva_chegou: string | null;
  observacoes: string | null;
  equipamento_id: string;
  assinatura_mecanico?: string | null;
  fotos?: string[] | null;
};

type Equipamento = { id: string; placa: string; modulo?: string; tipo?: string; ultimoHist?: number; categoria?: string; status?: string; };

type CatalogoItem = {
  id: number;
  sistema: string;
  sistema_codigo: number;
  subsistema: string;
  subsistema_codigo: number;
  componente: string;
  componente_codigo: number;
};

interface OSFormModalProps {
  equipamentos: Equipamento[];
  initialData?: OS | null;
  onClose: () => void;
  operacoesTipo?: string[];
  motivos?: string[];
  catalogo?: CatalogoItem[];
  backlogs?: any[];
  colaboradores?: any[];
  fotos: string[];
  setFotos: React.Dispatch<React.SetStateAction<string[]>>;
  fotoHorimetro: string;
  setFotoHorimetro: React.Dispatch<React.SetStateAction<string>>;
  fotoKm: string;
  setFotoKm: React.Dispatch<React.SetStateAction<string>>;
  // Histórico já carregado, usado só pra sugerir/validar o horímetro (não faz nenhuma
  // consulta nova ao servidor). Tipado como any[] de propósito: o componente pai
  // (OSClient) tem seu próprio tipo local "OS", incompatível estruturalmente com o daqui.
  ordensExistentes?: any[];
  // Chamado quando a OS é salva já com status "Fechada" — o pai usa isso pra oferecer
  // compartilhar a ficha em PDF (WhatsApp etc.) assim que o serviço é finalizado.
  onSavedFechada?: (os: any) => void;
}

function getLocalDT() {
  const now = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${p(now.getMonth()+1)}-${p(now.getDate())}T${p(now.getHours())}:${p(now.getMinutes())}`;
}

export default function OSFormModal({
  equipamentos, initialData, onClose,
  operacoesTipo = [], motivos = [], catalogo = [],
  backlogs = [],
  colaboradores = [],
  fotos,
  setFotos,
  fotoHorimetro,
  setFotoHorimetro,
  fotoKm,
  setFotoKm,
  ordensExistentes = [],
  onSavedFechada,
}: OSFormModalProps) {
  const { isOnline } = useOffline();
  const { user } = useAuth();
  const userId = user?.id || null;
  // Descrições por etapas (mesmo formato do app de campo). "Carregadas" = dá pra regravar as
  // etapas com segurança (OS nova, ou edição que buscou descricoes_atividade).
  const [etapas, setEtapas] = useState<EtapaAtividade[]>(() => etapasIniciais(initialData));
  const etapasCarregadas = !initialData || Array.isArray((initialData as any)?.descricoes_atividade);
  // Rascunho (lib/rascunhos.ts): uma chave por formulário — edição = edit:<id>; OS nova no
  // site = nova:web-<aparelho> (reabrir "Nova OS" continua de onde parou).
  const [chaveRascunho, setChaveRascunho] = useState<string>(() => (initialData ? `edit:${initialData.id}` : `nova:web-${idDispositivo()}`));
  const [estadoRascunho, setEstadoRascunho] = useState<EstadoSalvamento>("ocioso");
  const [ultimoSalvo, setUltimoSalvo] = useState<number | null>(null);
  const [outrosRascunhos, setOutrosRascunhos] = useState<Rascunho<any>[]>([]);
  // Dentro do app Android (ponte nativa EunamanApp), o modal mostra só os campos
  // essenciais pro lançamento rápido em campo; os de classificação/escritório
  // (Tipo de Manutenção, Reserva, Sistema/Sub-Sistema/Componente) ficam ocultos
  // via CSS (não desmontados) pra não zerar valor já salvo ao editar no celular.
  const isAndroidApp = typeof window !== "undefined" && (
    !!(window as any).EunamanApp ||
    (typeof navigator !== "undefined" && navigator.userAgent.includes("EunamanApp"))
  );
  const [loading, setLoading] = useState(false);
  const isSubmitting = useRef(false); // Guard contra duplo clique
  const [fotoExpandida, setFotoExpandida] = useState<string | null>(null);
  const [equip, setEquip] = useState<Equipamento | null>(null);
  const [operacaoTipo, setOperacaoTipo] = useState(initialData?.operacao_tipo || "");
  const [foiReserva, setFoiReserva] = useState(initialData?.foi_enviado_reserva || false);
  const [sistema, setSistema] = useState(initialData?.sistema || "");
  const [subSistema, setSubSistema] = useState(initialData?.sub_sistema || "");
  const [componente, setComponente] = useState(initialData?.componente || "");
  const [dataAbertura, setDataAbertura] = useState(initialData?.data_abertura?.slice(0,16) || getLocalDT());
  const [dataFechamento, setDataFechamento] = useState(initialData?.data_fechamento?.slice(0,16) || "");
  const [status, setStatus] = useState(initialData?.status || "Aberta");
  // Asterisco nos campos que passam a ser obrigatórios quando a OS está sendo fechada (lib/osObrigatorios.ts).
  const obrigFechar = fechandoOS({ status, data_fechamento: dataFechamento }) ? " *" : "";
  const [mecanicos, setMecanicos] = useState<string[]>(
    (initialData as any)?.mecanicos?.length ? (initialData as any).mecanicos : [""]
  );
  type SigPadTarget = number | 'encarregado' | 'pcm' | 'operador' | 'supervisor_suzano' | 'supervisor_manutencao' | false;
  // showSigPad: índice numérico = mecânico, string = cargo fixo, false = fechado
  const [showSigPad, setShowSigPad] = useState<SigPadTarget>(false);
  // Nome/matrícula sendo digitados no sig-pad ativo no momento (mecânico: nome vem travado
  // do dropdown já escolhido; cargo: nome é digitado livremente, é quem assinou aquele papel).
  const [sigNome, setSigNome] = useState("");
  const [sigMatricula, setSigMatricula] = useState("");

  // Assinaturas dos mecânicos (array indexado)
  // Assinaturas dos cargos fixos (objeto, por nome/matrícula/assinatura — ver CargoDado)
  // Só PCM, Sup. Manutenção EUN e Ass. Suzano assinam (lib/fichaAssinaturas.ts). Encarregado
  // e Operador saíram da tela, mas o que já foi assinado neles continua em sigCargos e é
  // regravado como estava.
  const CARGOS_LABELS: Record<string, string> = Object.fromEntries(CARGOS_ASSINATURA.map((c) => [c.key, c.label]));
  type CargoDado = { nome: string; matricula: string; assinatura: string };
  const blankCargoDado = (): CargoDado => ({ nome: "", matricula: "", assinatura: "" });
  const parseInitialSigsAndCargos = () => {
    const raw = initialData?.assinatura_mecanico || "";
    if (!raw) return { mecanicos: [] as string[], matriculas: [] as string[], cargos: {} as Record<string, CargoDado> };
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return { mecanicos: parsed, matriculas: [], cargos: {} };
      if (parsed && typeof parsed === 'object' && 'mecanicos' in parsed) {
        const cargosRaw: Record<string, any> = parsed.cargos || {};
        const cargos: Record<string, CargoDado> = {};
        // Compat: formato anterior gravava cada cargo como string simples (só a assinatura).
        Object.entries(cargosRaw).forEach(([key, val]) => {
          cargos[key] = typeof val === 'string' ? { nome: '', matricula: '', assinatura: val } : { ...blankCargoDado(), ...(val as any) };
        });
        return { mecanicos: parsed.mecanicos || [], matriculas: parsed.matriculas || [], cargos };
      }
    } catch {}
    return { mecanicos: [raw], matriculas: [], cargos: {} }; // compat. string simples
  };
  const initParsed = parseInitialSigsAndCargos();
  const [assinaturas, setAssinaturas] = useState<string[]>(initParsed.mecanicos);
  const [matriculas, setMatriculas] = useState<string[]>(initParsed.matriculas);
  const [sigCargos, setSigCargos] = useState<Record<string, CargoDado>>(initParsed.cargos);
  // Aprovações dos cargos fixos ficam suspensas (uma por vez, na ordem de CARGOS_LABELS):
  // assina ou pula, e só então a próxima aparece. "pularCargos" marca quem foi pulado
  // (sem assinatura) pra não travar o fluxo esperando por alguém que não vai assinar.
  const [pularCargos, setPularCargos] = useState<Set<string>>(new Set());
  const cargoResolvido = (key: string) => !!sigCargos[key]?.assinatura || pularCargos.has(key);
  const cargoAtivo = Object.keys(CARGOS_LABELS).find(key => !cargoResolvido(key)) || null;
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [isDrawing, setIsDrawing] = useState(false);
  const [resolvedBacklogs, setResolvedBacklogs] = useState<Set<string>>(new Set());
  const [showCameraModal, setShowCameraModal] = useState(false);

  // Lista de colaboradores usada nos selects de mecânico — cópia local pra poder incluir
  // na hora um nome recém-cadastrado, sem precisar recarregar a página.
  const [colaboradoresLocal, setColaboradoresLocal] = useState(colaboradores);
  const [showAddColaborador, setShowAddColaborador] = useState(false);
  const [novoNomeColaborador, setNovoNomeColaborador] = useState("");
  const [novaMatriculaColaborador, setNovaMatriculaColaborador] = useState("");
  // id (cadastro central de colaboradores) de cada mecânico, na mesma ordem de `mecanicos`.
  // OS antiga só com nome: liga ao cadastro quando o nome bate com um mecânico.
  const [mecanicosIds, setMecanicosIds] = useState<string[]>(() =>
    ((initialData as any)?.mecanicos?.length ? (initialData as any).mecanicos : [""]).map((nome: string) => {
      const v = valorMecanico(null, nome, colaboradores as Colaborador[]);
      return v.startsWith("nome:") ? "" : v;
    })
  );
  const escolherMecanico = (idx: number, valor: string) => {
    const r = resolverMecanico(valor, colaboradoresLocal as Colaborador[]);
    if (r.nome && mecanicos.some((m, i) => i !== idx && m.trim().toUpperCase() === r.nome.toUpperCase())) {
      alert(`${r.nome} já está nesta OS.`);
      return;
    }
    setMecanicos((prev) => { const c = [...prev]; c[idx] = r.nome; return c; });
    setMecanicosIds((prev) => { const c = [...prev]; while (c.length <= idx) c.push(""); c[idx] = r.id || ""; return c; });
    if (r.id) setMatriculas((prev) => { const c = [...prev]; while (c.length <= idx) c.push(""); c[idx] = r.matricula; return c; });
  };
  const [addingColaborador, setAddingColaborador] = useState(false);

  // Quando o mecânico não está na lista: cadastra o nome completo na base de
  // colaboradores (pra aparecer nas próximas buscas) e já preenche o próximo slot vazio.
  const handleAdicionarColaborador = async () => {
    const nome = novoNomeColaborador.trim();
    if (!nome) return;
    setAddingColaborador(true);
    try {
      const matricula = novaMatriculaColaborador.trim();
      if (matricula && (colaboradoresLocal as Colaborador[]).some((c) => String(c.matricula ?? "").trim() === matricula)) {
        alert(`A matrícula ${matricula} já pertence a outro colaborador.`);
        return;
      }
      const res = await criarColaborador({ nome, matricula: matricula || undefined, tipo: "MECÂNICO", status: "Ativo" });
      if (res && "error" in res) {
        alert("Erro ao cadastrar colaborador: " + res.error);
        return;
      }
      const novo = (res as any)?.data as Colaborador | undefined;
      if (novo?.id) {
        setColaboradoresLocal(prev => [...prev, novo]);
        const idxVazio = mecanicos.findIndex(m => !m.trim());
        const idx = idxVazio >= 0 ? idxVazio : mecanicos.length < 5 ? mecanicos.length : -1;
        if (idx >= 0) {
          setMecanicos(prev => { const c = [...prev]; c[idx] = novo.nome; return c; });
          setMecanicosIds(prev => { const c = [...prev]; while (c.length <= idx) c.push(""); c[idx] = novo.id; return c; });
          setMatriculas(prev => { const c = [...prev]; while (c.length <= idx) c.push(""); c[idx] = String(novo.matricula ?? ""); return c; });
        }
      }
      setNovoNomeColaborador("");
      setNovaMatriculaColaborador("");
      setShowAddColaborador(false);
    } finally {
      setAddingColaborador(false);
    }
  };

  const formRef = useRef<HTMLFormElement | null>(null);
  const [isInitialized, setIsInitialized] = useState(false);
  const debounceTimerRef = useRef<NodeJS.Timeout | null>(null);

  const draftKey = initialData ? `os_draft_edit_${initialData.id}` : "os_draft_new";

  // Rascunho só nasce de alteração de verdade. Antes, o auto-salvamento rodava assim que o
  // formulário abria (efeito de fotos/assinaturas com isInitialized), então só ABRIR uma OS
  // pra editar/conferir e fechar no X já deixava um rascunho "Em preenchimento" pra sempre.
  // Até o usuário interagir, o estado atual vira a referência (absorve os ajustes automáticos
  // da abertura); depois, só grava se o conteúdo diferir dela. Rascunho restaurado sempre grava.
  const rascRestauradoRef = useRef(false);
  const rascInteragiuRef = useRef(false);
  const rascBaseRef = useRef<string | null>(null);

  // Aplica no formulário um rascunho (formato do site). Campos de texto são não-controlados,
  // então são escritos direto nos inputs depois do render.
  const aplicarDraftWeb = (d: any) => {
          rascRestauradoRef.current = true;
          if (Array.isArray(d.etapas) && d.etapas.length) setEtapas(d.etapas);
          if (d.equipamento_id) {
            const eq = equipamentos.find(e => e.id === d.equipamento_id) || null;
            setEquip(eq);
          }
          if (d.operacaoTipo !== undefined) setOperacaoTipo(d.operacaoTipo);
          if (d.foiReserva !== undefined) setFoiReserva(d.foiReserva);
          if (d.sistema !== undefined) setSistema(d.sistema);
          if (d.subSistema !== undefined) setSubSistema(d.subSistema);
          if (d.componente !== undefined) setComponente(d.componente);
          if (d.dataAbertura !== undefined) setDataAbertura(d.dataAbertura);
          if (d.dataFechamento !== undefined) setDataFechamento(d.dataFechamento);
          if (d.status !== undefined) setStatus(d.status);
          if (d.mecanicos !== undefined) setMecanicos(d.mecanicos);
          if (d.mecanicosIds !== undefined) setMecanicosIds(d.mecanicosIds);
          if (d.assinaturas !== undefined) setAssinaturas(d.assinaturas);
          else if (d.assinaturaDataUrl !== undefined) setAssinaturas(d.assinaturaDataUrl ? [d.assinaturaDataUrl] : []);
          if (d.matriculas !== undefined) setMatriculas(d.matriculas);
          if (d.sigCargos !== undefined) {
            // Mescla com blankCargoDado() pra rascunhos salvos antes de nome/matrícula
            // existirem (formato antigo: cada cargo era só uma string de assinatura).
            const migrado: Record<string, CargoDado> = {};
            Object.entries(d.sigCargos as Record<string, any>).forEach(([key, val]) => {
              migrado[key] = typeof val === 'string' ? { nome: '', matricula: '', assinatura: val } : { ...blankCargoDado(), ...val };
            });
            setSigCargos(migrado);
          }
          if (d.resolvedBacklogs !== undefined) setResolvedBacklogs(new Set(d.resolvedBacklogs));
          if (d.fotos !== undefined) {
            setFotos((prev) => {
              const uniquePhotos = [...d.fotos];
              prev.forEach((photo) => {
                if (!uniquePhotos.includes(photo)) {
                  uniquePhotos.push(photo);
                }
              });
              return uniquePhotos;
            });
          }
          if (d.fotoHorimetro !== undefined && d.fotoHorimetro) setFotoHorimetro(d.fotoHorimetro);
          if (d.fotoKm !== undefined && d.fotoKm) setFotoKm(d.fotoKm);

          setTimeout(() => {
            if (formRef.current) {
              const form = formRef.current;
              if (d.horario_parada !== undefined) {
                const el = form.querySelector('[name="horario_parada"]') as HTMLInputElement;
                if (el) el.value = d.horario_parada;
              }
              if (d.horimetro !== undefined) {
                const el = form.querySelector('[name="horimetro"]') as HTMLInputElement;
                if (el) el.value = d.horimetro;
              }
              if (d.km !== undefined) {
                const el = form.querySelector('[name="km"]') as HTMLInputElement;
                if (el) el.value = d.km;
              }
              if (d.local !== undefined) {
                const el = form.querySelector('[name="local"]') as HTMLInputElement;
                if (el) el.value = d.local;
              }
              if (d.classe !== undefined) {
                const el = form.querySelector('[name="classe"]') as HTMLSelectElement;
                if (el) el.value = d.classe;
              }
              if (d.qual_reserva !== undefined) {
                const el = form.querySelector('[name="qual_reserva"]') as HTMLSelectElement;
                if (el) el.value = d.qual_reserva;
              }
              if (d.horas_reserva_chegou !== undefined) {
                const el = form.querySelector('[name="horas_reserva_chegou"]') as HTMLInputElement;
                if (el) el.value = d.horas_reserva_chegou;
              }
              if (d.motivo !== undefined) {
                const el = form.querySelector('[name="motivo"]') as HTMLSelectElement;
                if (el) el.value = d.motivo;
              }
              if (d.observacoes !== undefined) {
                const el = form.querySelector('[name="observacoes"]') as HTMLTextAreaElement;
                if (el) el.value = d.observacoes;
              }
            }
            setIsInitialized(true);
          }, 50);
  };

  // Rascunho vindo do app de campo (formato `form` do app) -> formato deste formulário.
  const webDeApp = (pf: any) => {
    if (!pf) return null;
    return {
      horario_parada: pf.horario_parada, status: pf.status, horimetro: pf.horimetro, km: pf.km, local: pf.local,
      motivo: pf.motivo, observacoes: pf.observacoes, equipamento_id: pf.equipamento_id, operacaoTipo: pf.operacao_tipo,
      dataAbertura: pf.data_abertura, dataFechamento: pf.data_fechamento, sigCargos: pf.cargos, fotos: pf.fotos || [],
      fotoHorimetro: pf.foto_horimetro, fotoKm: pf.foto_km, etapas: pf.descricoes_atividade,
    };
  };

  // Sincronização, conflitos entre aparelhos e versões (lib/rascunhos.ts). Conflito resolvido /
  // versão restaurada: o formulário recebe os dados — campos comuns vêm de `form` (formato do
  // app, já combinado), o restante do estado deste formulário de `web`.
  const protecaoRascunho = useProtecaoRascunho({
    userId,
    tipo: "os",
    chave: chaveRascunho,
    aberto: true,
    online: isOnline,
    aplicar: (d: any) => {
      const web = d?.web ? limparMarcadoresFoto(d.web) : {};
      const comum = d?.form ? webDeApp(limparMarcadoresFoto(d.form)) : {};
      aplicarDraftWeb({ ...web, ...comum });
    },
  });

  // Continua aqui uma OS nova começada em outro aparelho (app ou outro navegador).
  const continuarRascunho = (r: Rascunho<any>) => {
    const d = r.dados?.web ? limparMarcadoresFoto(r.dados.web) : webDeApp(limparMarcadoresFoto(r.dados?.form));
    if (!d) return;
    setChaveRascunho(r.chave);
    setOutrosRascunhos([]);
    aplicarDraftWeb(d);
  };

  const clearDraft = async (motivo: "descartado" | "concluido" = "descartado") => {
    try {
      if (userId) await (motivo === "concluido" ? concluirRascunho : descartarRascunho)(userId, "os", chaveRascunho, isOnline);
      await localDb.delete("aux_config", draftKey);
      localStorage.removeItem("eunaman_active_os_draft_key");
    } catch (err) {
      console.warn("Erro ao limpar rascunho:", err);
    }
  };

  // Cancelar: pergunta antes de apagar. Fechar no X mantém o rascunho salvo.
  const handleCancel = async () => {
    if (isInitialized && !confirm("Descartar o que foi preenchido nesta OS?\n\nOK = descartar  ·  Cancelar = continuar editando")) return;
    await clearDraft();
    onClose();
  };
  const fecharMantendoRascunho = () => {
    saveDraft();
    onClose();
  };

  const saveDraft = () => {
    if (typeof window === "undefined" || !formRef.current) return;
    const fd = new FormData(formRef.current);
    const draftData = {
      horario_parada: fd.get("horario_parada") as string,
      status: fd.get("status") as string,
      horimetro: fd.get("horimetro") as string,
      km: fd.get("km") as string,
      local: fd.get("local") as string,
      classe: fd.get("classe") as string,
      qual_reserva: fd.get("qual_reserva") as string,
      horas_reserva_chegou: fd.get("horas_reserva_chegou") as string,
      descricao: resumoEtapas(etapas),
      etapas,
      motivo: fd.get("motivo") as string,
      observacoes: fd.get("observacoes") as string,
      
      equipamento_id: equip?.id || "",
      operacaoTipo,
      foiReserva,
      sistema,
      subSistema,
      componente,
      dataAbertura,
      dataFechamento,
      mecanicos,
      mecanicosIds,
      assinaturas,
      matriculas,
      sigCargos,
      resolvedBacklogs: Array.from(resolvedBacklogs),
      fotos,
      fotoHorimetro,
      fotoKm,
    };
    if (!rascRestauradoRef.current) {
      const atual = JSON.stringify(draftData);
      if (!rascInteragiuRef.current || rascBaseRef.current === null) {
        rascBaseRef.current = atual;
        return;
      }
      if (atual === rascBaseRef.current) return;
    }
    if (!userId) {
      localDb.put("aux_config", { id: draftKey, draftData }).catch(err => {
        console.warn("Falha ao salvar rascunho no IndexedDB:", err);
      });
      return;
    }
    // Mesmo formato do app de campo em `form` (o rascunho abre nos dois); `web` guarda o
    // estado completo deste formulário.
    const form = {
      horario_parada: draftData.horario_parada || "",
      data_abertura: dataAbertura, data_fechamento: dataFechamento, status: draftData.status || status,
      equipamento_id: equip?.id || "", placa: equip?.placa || "", modulo: equip?.modulo || "",
      horimetro: draftData.horimetro || "", km: draftData.km || "", operacao_tipo: operacaoTipo,
      local: draftData.local || "", foto_horimetro: fotoHorimetro, foto_km: fotoKm,
      descricoes_atividade: etapas, motivo: draftData.motivo || "", observacoes: draftData.observacoes || "",
      cargos: sigCargos, cargosPulados: [], fotos, backlogs_fechar: [], backlog_fotos: {}, backlog_fotos_tmp: [],
    };
    setEstadoRascunho("salvando");
    salvarRascunho(userId, "os", chaveRascunho, { form, editingId: initialData?.id ?? null, placa: equip?.placa || "", web: draftData }, { online: isOnline, registroId: initialData?.id ?? null })
      .then(({ estado, rascunho }) => { setEstadoRascunho(estado); setUltimoSalvo(rascunho.atualizadoEm); })
      .catch(err => { console.warn("Falha ao salvar rascunho:", err); setEstadoRascunho("erro"); });
  };

  const saveDraftDebounced = () => {
    if (!isInitialized) return;
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
    }
    debounceTimerRef.current = setTimeout(() => {
      saveDraft();
    }, 500);
  };

  useEffect(() => {
    const initializeForm = async () => {
      if (typeof window === "undefined") return;

      try {
        localStorage.setItem("eunaman_active_os_draft_key", draftKey);
      } catch (err) {
        console.warn("Erro ao definir active draft key no localStorage:", err);
      }

      try {
        let draft: { id?: string; draftData: any } | null = null;
        if (userId) {
          const r = await melhorRascunho<any>(userId, "os", chaveRascunho, isOnline);
          if (r) draft = { draftData: r.dados?.web ? limparMarcadoresFoto(r.dados.web) : webDeApp(limparMarcadoresFoto(r.dados?.form)) };
        }
        if (!draft) draft = await localDb.get<{ id: string; draftData: any }>("aux_config", draftKey);
        if (draft && draft.draftData) {
          aplicarDraftWeb(draft.draftData);
          return;
        }
      } catch (err) {
        console.error("Erro ao carregar rascunho:", err);
      }

      if (initialData?.equipamento_id) {
        const eq = equipamentos.find(e => e.id === initialData.equipamento_id) || null;
        setEquip(eq);
        if (!initialData.operacao_tipo && eq) {
          setOperacaoTipo(eq.tipo || "");
        }
      }
      setIsInitialized(true);
    };

    initializeForm();

    return () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (initialData || !userId) return;
    let ativo = true;
    (async () => {
      const locais = await listarRascunhosLocais<any>(userId, "os");
      let nuvem: Rascunho<any>[] = [];
      if (isOnline) { try { nuvem = await lerRascunhosNuvem<any>("os"); } catch {} }
      const porChave = new Map<string, Rascunho<any>>();
      for (const r of [...nuvem, ...locais]) {
        if (!r.chave.startsWith("nova:") || r.chave === chaveRascunho || r.userId !== userId) continue;
        const a = porChave.get(r.chave);
        if (!a || r.atualizadoEm > a.atualizadoEm) porChave.set(r.chave, r);
      }
      if (ativo) setOutrosRascunhos(Array.from(porChave.values()).sort((a, b) => b.atualizadoEm - a.atualizadoEm));
    })();
    return () => { ativo = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, isOnline]);

  // Fechar/atualizar a aba com gravação ainda em andamento (ou falhou): o navegador pergunta.
  useEffect(() => {
    if (estadoRascunho !== "salvando" && estadoRascunho !== "erro") return;
    const aviso = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", aviso);
    return () => window.removeEventListener("beforeunload", aviso);
  }, [estadoRascunho]);

  // Aba oculta / fechando: grava na hora.
  useEffect(() => {
    if (!isInitialized) return;
    const agora = () => { if (document.visibilityState === "hidden") saveDraft(); };
    document.addEventListener("visibilitychange", agora);
    return () => document.removeEventListener("visibilitychange", agora);
  });

  // Primeira interação do usuário (digitar, tocar, escolher): a partir daqui, diferença em
  // relação à referência é alteração de verdade e vira rascunho.
  useEffect(() => {
    const marcar = () => { rascInteragiuRef.current = true; };
    const eventos = ["input", "change", "pointerdown", "keydown"];
    eventos.forEach((e) => document.addEventListener(e, marcar, true));
    return () => eventos.forEach((e) => document.removeEventListener(e, marcar, true));
  }, []);

  // Auto-salvamento com debounce para inputs de texto e seleções rápidas
  useEffect(() => {
    if (isInitialized) {
      saveDraftDebounced();
    }
  }, [
    isInitialized,
    equip,
    operacaoTipo,
    foiReserva,
    sistema,
    subSistema,
    componente,
    dataAbertura,
    dataFechamento,
    mecanicos,
    mecanicosIds,
    sigCargos,
    resolvedBacklogs,
    etapas
  ]);

  // Auto-salvamento imediato para fotos e assinaturas (operações de arquivos)
  useEffect(() => {
    if (isInitialized) {
      saveDraft();
    }
  }, [isInitialized, fotos, assinaturas, matriculas, sigCargos, fotoHorimetro, fotoKm]);

  // Filter open backlogs for the selected vehicle (equip?.placa)
  const openBacklogs = useMemo(() => {
    if (!equip?.placa) return [];
    return (backlogs || []).filter(item => {
      const isSamePlate = item.frota && item.frota.toUpperCase() === equip.placa.toUpperCase();
      const st = String(item.status || '').toUpperCase().trim();
      const isNotClosed = st !== 'ENCERRADO' && st !== 'CONCLUIDO' && st !== 'CONCLUÍDO' && st !== 'ENCERRADA';
      return isSamePlate && isNotClosed;
    });
  }, [backlogs, equip?.placa]);

  // Filter heavy fleet & active equipments (categoria == 'PESADA' and status != 'INATIVO')
  // We always include the currently selected equipment if editing to prevent UI issues
  const filteredEquipamentos = useMemo(() => {
    return equipamentos.filter(eq => {
      if (initialData && eq.id === initialData.equipamento_id) return true;
      const isHeavy = eq.categoria && eq.categoria.toUpperCase() === "PESADA";
      const isActive = eq.status && eq.status.toUpperCase() !== "INATIVO";
      return isHeavy && isActive;
    });
  }, [equipamentos, initialData]);

  // Catálogo invertido: busca começa pelo Componente (lista geral, com busca por nome) e
  // Sistema/Sub-Sistema são derivados automaticamente. A maioria dos componentes pertence
  // a uma única combinação (sistema, subsistema); um punhado (ex: "BOMBAS") aparece em mais
  // de uma — nesses casos pedimos pra escolher qual combinação se aplica.
  const componentesUnicos = useMemo(() => Array.from(new Set(catalogo.map(c => c.componente))).sort(), [catalogo]);

  const combosParaComponente = (nome: string) => {
    const seen = new Set<string>();
    const combos: { sistema: string; subsistema: string }[] = [];
    catalogo.forEach(c => {
      if (c.componente !== nome) return;
      const key = `${c.sistema}|||${c.subsistema}`;
      if (!seen.has(key)) { seen.add(key); combos.push({ sistema: c.sistema, subsistema: c.subsistema }); }
    });
    return combos;
  };

  const combinacoesComponente = useMemo(
    () => (componente ? combosParaComponente(componente) : []),
    [catalogo, componente]
  );

  const handleComponenteChange = (val: string) => {
    setComponente(val);
    const combos = combosParaComponente(val);
    if (combos.length === 1) {
      setSistema(combos[0].sistema);
      setSubSistema(combos[0].subsistema);
    } else {
      // Ambíguo (ou vazio) — espera a escolha explícita da combinação abaixo.
      setSistema("");
      setSubSistema("");
    }
  };

  // Calcular tempo total de manutenção
  const diffMin = (() => {
    if (!dataAbertura || !dataFechamento) return 0;
    const d = Math.floor((new Date(dataFechamento).getTime() - new Date(dataAbertura).getTime()) / 60000);
    return d > 0 ? d : 0;
  })();
  const tempoFmt = `${String(Math.floor(diffMin/60)).padStart(2,"0")}:${String(diffMin%60).padStart(2,"0")}`;

  const handleEquipChange = (id: string) => {
    const eq = equipamentos.find(e => e.id === id) || null;
    setEquip(eq);
    if (eq) {
      setOperacaoTipo(eq.tipo || "");
    }
  };

  // Último horímetro já lançado pra essa placa (excluindo a própria OS em edição) — base
  // pra bloquear um valor menor que o anterior e pra sugerir uma estimativa de horímetro
  // atual assumindo ~24h/dia de operação desde o último lançamento.
  const ultimoRegistroHorimetro = useMemo(() => {
    if (!equip?.placa) return null;
    const relevantes = ordensExistentes
      .filter(o => o.placa === equip.placa && o.id !== initialData?.id && o.horimetro != null && !isNaN(Number(o.horimetro)))
      .sort((a, b) => new Date(b.data_abertura).getTime() - new Date(a.data_abertura).getTime());
    return relevantes[0] || null;
  }, [ordensExistentes, equip?.placa, initialData?.id]);

  const projecaoHorimetro = useMemo(() => {
    if (!ultimoRegistroHorimetro) return null;
    const dataRef = ultimoRegistroHorimetro.data_fechamento || ultimoRegistroHorimetro.data_abertura;
    const horasDecorridas = Math.max(0, (Date.now() - new Date(dataRef).getTime()) / 3600000);
    return Math.round((Number(ultimoRegistroHorimetro.horimetro) + horasDecorridas) * 10) / 10;
  }, [ultimoRegistroHorimetro]);

  // Foto ativa no momento de abrir a câmera: "fotos" (geral), "horimetro" ou "km" — a ponte
  // nativa do APK só devolve um resultado genérico, então precisa saber por fora (localStorage,
  // sobrevive a reload da Activity) pra qual campo essa captura deve ir.
  const [cameraTarget, setCameraTarget] = useState<"fotos" | "horimetro" | "km">("fotos");
  const abrirCamera = (target: "fotos" | "horimetro" | "km") => {
    setCameraTarget(target);
    saveDraft();
    if (typeof window !== "undefined") {
      localStorage.setItem("eunaman_os_active_photo_field", target === "fotos" ? "" : target);
      if ((window as any).EunamanCamera) {
        (window as any).EunamanCamera.openCamera();
        return;
      }
    }
    setShowCameraModal(true);
  };

  // ─── Assinatura Digital Canvas Draw Logic ──────────────────────────────────
  const startDrawing = (e: React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.strokeStyle = '#1e3a8a'; // Caneta azul escura
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const rect = canvas.getBoundingClientRect();
    let clientX, clientY;
    if ('touches' in e) {
      clientX = e.touches[0].clientX;
      clientY = e.touches[0].clientY;
    } else {
      clientX = e.clientX;
      clientY = e.clientY;
    }

    // O canvas é esticado por CSS (w-full/h-full) pra caber em containers de larguras
    // diferentes (celular estreito vs. desktop), mas o buffer de desenho continua fixo em
    // 340x176 — sem essa escala, o traço sai desalinhado do dedo/cursor em telas menores.
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;

    ctx.beginPath();
    ctx.moveTo((clientX - rect.left) * scaleX, (clientY - rect.top) * scaleY);
    setIsDrawing(true);
  };

  const draw = (e: React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>) => {
    if (!isDrawing) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const rect = canvas.getBoundingClientRect();
    let clientX, clientY;
    if ('touches' in e) {
      if (e.cancelable) e.preventDefault();
      clientX = e.touches[0].clientX;
      clientY = e.touches[0].clientY;
    } else {
      clientX = e.clientX;
      clientY = e.clientY;
    }

    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;

    ctx.lineTo((clientX - rect.left) * scaleX, (clientY - rect.top) * scaleY);
    ctx.stroke();
  };

  const stopDrawing = () => {
    setIsDrawing(false);
  };

  const clearCanvas = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  };

  const saveSignature = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (showSigPad === false) return;
    
    // Validar se o canvas não está em branco
    const blank = document.createElement('canvas');
    blank.width = canvas.width;
    blank.height = canvas.height;
    if (canvas.toDataURL() === blank.toDataURL()) {
      alert("Por favor, faça a assinatura antes de salvar.");
      return;
    }
    if (!sigNome.trim() || !sigMatricula.trim()) {
      alert("Preencha Nome e Matrícula antes de assinar.");
      return;
    }

    if (typeof showSigPad === 'number') {
      // Mecânico
      const idx = showSigPad;
      setAssinaturas(prev => { const next = [...prev]; next[idx] = canvas.toDataURL(); return next; });
      setMatriculas(prev => { const next = [...prev]; next[idx] = sigMatricula.trim(); return next; });
    } else {
      // Cargo fixo
      const key = showSigPad;
      setSigCargos(prev => ({ ...prev, [key]: { nome: sigNome.trim(), matricula: sigMatricula.trim(), assinatura: canvas.toDataURL() } }));
    }
    setShowSigPad(false);
    setSigNome("");
    setSigMatricula("");
  };


  const removeFoto = (index: number) => {
    setFotos((prev) => prev.filter((_, i) => i !== index));
  };

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();

    // Guard contra duplo clique / duplo submit
    if (isSubmitting.current) return;

    // Horímetro menor que o último lançado só avisa agora — não bloqueia mais o salvamento.
    // Vira opcional confirmar e seguir mesmo assim (ex: troca de instrumento, correção de lançamento).
    const horimetroInformadoRaw = new FormData(e.currentTarget).get("horimetro") as string;
    const horimetroInformado = horimetroInformadoRaw ? parseFloat(horimetroInformadoRaw) : NaN;
    if (ultimoRegistroHorimetro && !isNaN(horimetroInformado) && horimetroInformado < Number(ultimoRegistroHorimetro.horimetro)) {
      const continuarMesmoAssim = confirm(
        `O horímetro informado (${horimetroInformado}h) é menor que o último registrado para ${equip?.placa} ` +
        `(${ultimoRegistroHorimetro.horimetro}h em ${new Date(ultimoRegistroHorimetro.data_abertura).toLocaleDateString('pt-BR')}). ` +
        `Deseja salvar assim mesmo?`
      );
      if (!continuarMesmoAssim) return;
    }

    if (!etapas.some(x => x.descricao.trim())) {
      alert("Descreva o que foi feito em pelo menos uma etapa (Descrições da Atividade).");
      return;
    }

    // OS fechada: horímetro, KM, local, motivo, início/término de cada atividade e mecânico
    // executor com assinatura (lib/osObrigatorios.ts — mesma regra do app). Aberta salva sem eles.
    {
      const fdv = new FormData(e.currentTarget);
      const errosDatas = errosDatasOS({
        horario_parada: fdv.get("horario_parada") as string,
        data_abertura: dataAbertura,
        data_fechamento: dataFechamento,
      });
      if (errosDatas.length) {
        alert(mensagemErrosDatas(errosDatas));
        return;
      }
      const faltas = pendenciasFechamentoOS({
        status,
        data_fechamento: dataFechamento,
        horimetro: fdv.get("horimetro") as string,
        km: fdv.get("km") as string,
        local: fdv.get("local") as string,
        motivo: fdv.get("motivo") as string,
        etapas,
        mecanicos: mecanicos.map((nome, i) => ({ nome, assinatura: assinaturas[i] || "" })),
      });
      if (faltas.length) {
        alert(mensagemPendencias(faltas));
        return;
      }
      // Etapa com mecânico vira mão de obra produtiva na ficha dele: precisa do código da atividade.
      const semCodigo = etapas.findIndex(etapaSemCodigoMaoObraSite);
      if (semCodigo >= 0) {
        alert(`Etapa ${String(semCodigo + 1).padStart(2, "0")}: escolha a atividade de mão de obra.`);
        return;
      }
    }

    isSubmitting.current = true;
    setLoading(true);

    try {
      const fd = new FormData(e.currentTarget);
      fd.set("descricao", resumoEtapas(etapas));
      if (etapasCarregadas) fd.set("descricoes_atividade", JSON.stringify(etapas.filter(x => x.descricao.trim() || x.foto || x.hora_inicio)));
      fd.set("placa", equip?.placa || "");
      // CRÍTICO: módulo é readOnly — precisa ser setado manualmente no FormData
      fd.set("modulo", equip?.modulo || "");
      fd.set("horas_manutencao", String(Number((diffMin/60).toFixed(2))));
      fd.set("sistema", sistema);
      fd.set("sub_sistema", subSistema);
      fd.set("componente", componente);
      fd.set("foto_horimetro", fotoHorimetro);
      fd.set("foto_km", fotoKm);
      // Serializa assinaturas (mecânicos + cargos) num JSON estruturado
      fd.set("assinatura_mecanico", JSON.stringify({ mecanicos: assinaturas, matriculas, cargos: sigCargos }));
      fd.set("mecanicos_ids", JSON.stringify(mecanicosIds.filter((id, i) => id && (mecanicos[i] || "").trim())));

      // Mecânicos: envia cada nome individualmente
      mecanicos.forEach((nome, idx) => {
        fd.set(`mecanico_${idx + 1}`, nome.trim());
      });

      // Fotos do serviço: envia as fotos
      fotos.forEach((foto) => {
        fd.append("fotos", foto);
      });

      const handleSaveOffline = async () => {
        const dataFechamentoVal = (fd.get("data_fechamento") as string) || null;
        let savedOfflineOS: any = null;
        if (initialData) {
          // Editar OS Offline
          const serialized = serializeFormData(fd);
          const osNum = initialData.numero_os;
          
          // Se houver backlogs selecionados para encerramento
          if (resolvedBacklogs.size > 0) {
            const dataConclusao = dataFechamentoVal || getLocalDT();
            for (const backlogId of resolvedBacklogs) {
              const backlog = backlogs.find(b => b.id === backlogId);
              if (backlog) {
                const updatedBk = {
                  ...backlog,
                  status: "ENCERRADO",
                  os: osNum,
                  data_conclusao: dataConclusao,
                  _isPendingSync: true
                };
                await localDb.put("backlog", updatedBk);
                await localDb.addToQueue("backlog", "update", updatedBk);
              }
            }
            window.dispatchEvent(new CustomEvent("offline-db-updated-backlog"));
          }

          const updatedOS = {
            ...initialData,
            ...serialized,
            horimetro: fd.get("horimetro") ? parseFloat(fd.get("horimetro") as string) : null,
            km: fd.get("km") ? parseFloat(fd.get("km") as string) : null,
            horas_manutencao: Number((diffMin/60).toFixed(2)),
            foi_enviado_reserva: fd.get("foi_enviado_reserva") === "on",
            fotos: fotos,
            foto_horimetro: fotoHorimetro,
            foto_km: fotoKm,
            _isPendingSync: true
          };
          await localDb.put("ordens_servico", updatedOS);
          await localDb.addToQueue("os", "update", { id: initialData.id, ...serialized });
          savedOfflineOS = updatedOS;
        } else {
          // Criar OS Offline
          const tempId = `temp_os_${Date.now()}`;
          const tempNum = `OS-OFF-${Math.floor(Math.random() * 9000) + 1000}`;
          
          // Adicionar o número temporário no FormData para ser salvo e enfileirado no sync
          fd.set("temp_numero_os", tempNum);
          const serialized = serializeFormData(fd);

          // Se houver backlogs selecionados para encerramento
          if (resolvedBacklogs.size > 0) {
            const dataConclusao = dataFechamentoVal || getLocalDT();
            for (const backlogId of resolvedBacklogs) {
              const backlog = backlogs.find(b => b.id === backlogId);
              if (backlog) {
                const updatedBk = {
                  ...backlog,
                  status: "ENCERRADO",
                  os: tempNum,
                  data_conclusao: dataConclusao,
                  _isPendingSync: true
                };
                await localDb.put("backlog", updatedBk);
                await localDb.addToQueue("backlog", "update", updatedBk);
              }
            }
            window.dispatchEvent(new CustomEvent("offline-db-updated-backlog"));
          }

          const newOS = {
            id: tempId,
            numero_os: tempNum,
            placa: equip?.placa || "",
            modulo: equip?.modulo || "",
            status: fd.get("status") as string || "Aberta",
            data_abertura: fd.get("data_abertura") as string,
            data_fechamento: dataFechamentoVal,
            horas_manutencao: Number((diffMin/60).toFixed(2)),
            descricao: fd.get("descricao") as string,
            horimetro: fd.get("horimetro") ? parseFloat(fd.get("horimetro") as string) : null,
            km: fd.get("km") ? parseFloat(fd.get("km") as string) : null,
            operacao_tipo: fd.get("operacao_tipo") as string,
            local: fd.get("local") as string,
            classe: fd.get("classe") as string || "CORRETIVA",
            tipo_manutencao: ehTipoManutencao(fd.get("tipo_manutencao")) ? (fd.get("tipo_manutencao") as string) : null,
            foi_enviado_reserva: fd.get("foi_enviado_reserva") === "on",
            motivo: fd.get("motivo") as string,
            sistema: sistema,
            sub_sistema: subSistema,
            componente: componente,
            mecanicos: mecanicos.filter(m => m.trim() !== ""),
            mecanicos_ids: mecanicosIds.filter((id, i) => id && (mecanicos[i] || "").trim()),
            horario_parada: (fd.get("horario_parada") as string) || null,
            qual_reserva: (fd.get("qual_reserva") as string) || null,
            horas_reserva_chegou: (fd.get("horas_reserva_chegou") as string) || null,
            observacoes: fd.get("observacoes") as string,
            equipamento_id: fd.get("equipamento_id") as string,
            assinatura_mecanico: JSON.stringify({ mecanicos: assinaturas, matriculas, cargos: sigCargos }),
            fotos: fotos,
            foto_horimetro: fotoHorimetro,
            foto_km: fotoKm,
            _isPendingSync: true
          };
          await localDb.put("ordens_servico", newOS);
          await localDb.addToQueue("os", "create", serialized);
          savedOfflineOS = newOS;
        }

        // Notifica as tabelas e fecha o modal
        window.dispatchEvent(new CustomEvent("offline-db-updated-sync_queue"));
        window.dispatchEvent(new CustomEvent("offline-db-updated-ordens_servico"));
        await clearDraft("concluido");
        onClose();
        if (savedOfflineOS?.status === "Fechada" && onSavedFechada) {
          onSavedFechada(savedOfflineOS);
        } else {
          alert("Ordem de serviço salva com sucesso (Offline)!");
        }
      };

      if (isOnline) {
        try {
          const res = initialData
            ? await atualizarOrdemServico(initialData.id, fd)
            : await criarOrdemServico(fd);

          if (res && typeof res === "object" && "error" in res) {
            console.warn("[OS] Falha ao salvar online, tentando offline...", res.error);
            await handleSaveOffline();
            return;
          }

          // Se houver backlogs selecionados para encerramento
          if (resolvedBacklogs.size > 0 && res && typeof res === "object" && "numero_os" in res) {
            const osNum = (res as any).numero_os;
            const dataConclusao = (fd.get("data_fechamento") as string) || getLocalDT();

            // Chamar action de fechamento dos backlogs no Supabase
            const encRes = await encerrarBacklogs(Array.from(resolvedBacklogs), osNum, dataConclusao);
            if (encRes && "error" in encRes) {
              console.error("Erro ao encerrar backlogs no servidor:", encRes.error);
            }

            // Atualizar localmente no IndexedDB
            for (const backlogId of resolvedBacklogs) {
              const backlog = backlogs.find(b => b.id === backlogId);
              if (backlog) {
                await localDb.put("backlog", {
                  ...backlog,
                  status: "ENCERRADO",
                  os: osNum,
                  data_conclusao: dataConclusao
                });
              }
            }
            window.dispatchEvent(new CustomEvent("offline-db-updated-backlog"));
          }

          // Salvo com sucesso no Supabase — atualiza cache local sem bloquear
          try {
            if (res && typeof res === "object" && "id" in res) {
              await localDb.put("ordens_servico", res);
            }
          } catch (cacheErr) {
            // Erro no cache local é não-crítico: o dado já foi salvo no servidor
            console.warn("[Cache] Falha ao atualizar IndexedDB (não-crítico):", cacheErr);
          }

          window.dispatchEvent(new CustomEvent("offline-db-updated-ordens_servico"));
          // Avisos da mão de obra gerada pela OS (etapa que não entrou inteira na ficha etc.). Só leitura.
          let avisoMaoObra = "";
          try {
            const osId = res && typeof res === "object" && "id" in res ? String((res as any).id) : "";
            if (osId) {
              const { createClient } = await import("@/utils/supabase/client");
              const { data: pend } = await createClient()
                .from("mao_obra_os_pendencias")
                .select("etapa, mecanico, mensagem")
                .eq("os_id", osId)
                .order("etapa");
              if (pend?.length) {
                avisoMaoObra = "Atenção na mão de obra:\n" + pend
                  .map((p: any) => `• Etapa ${String(p.etapa ?? "").padStart(2, "0")}${p.mecanico ? ` (${p.mecanico})` : ""}: ${p.mensagem}`)
                  .join("\n");
              }
            }
          } catch { /* aviso opcional */ }
          await clearDraft("concluido");
          onClose();
          if (res && typeof res === "object" && (res as any).status === "Fechada" && onSavedFechada) {
            onSavedFechada(res);
            if (avisoMaoObra) alert(avisoMaoObra);
          } else {
            alert("Ordem de serviço salva com sucesso!" + (avisoMaoObra ? "\n\n" + avisoMaoObra : ""));
          }
        } catch (err: any) {
          console.error("[OS] Erro critico no salvamento online, caindo para offline:", err);
          await handleSaveOffline();
        }
      } else {
        await handleSaveOffline();
      }
    } catch (error: any) {
      console.error("Erro inesperado no handleSubmit:", error);
      alert("Erro inesperado ao salvar a OS. Tente novamente.");
    } finally {
      setLoading(false);
      isSubmitting.current = false;
    }
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm">
      <div className="bg-white dark:bg-zinc-950 rounded-xl border border-zinc-200 dark:border-zinc-800 p-6 w-full max-w-2xl shadow-2xl overflow-y-auto max-h-[92vh]">
        {/* Header */}
        <div className="flex justify-between items-center mb-6">
          <h2 className="text-lg font-semibold text-zinc-900 dark:text-zinc-100">
            {initialData ? "Editar OS" : "Nova OS"}
          </h2>
          <button type="button" onClick={fecharMantendoRascunho} title="Fechar (o rascunho fica salvo)" className="text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200 transition-colors">
            <X size={20} />
          </button>
        </div>
        <div className="-mt-3 mb-4 flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800">
          <IndicadorRascunho
            estado={protecaoRascunho.statusSync === "conflito" ? "conflito" : estadoRascunho === "aguardando_sync" || estadoRascunho === "sincronizado" ? estadoDaSync(protecaoRascunho) : estadoRascunho}
            ultimoSalvo={ultimoSalvo}
            online={isOnline}
            onTentarDeNovo={saveDraft}
            protecao={protecaoRascunho}
          />
        </div>
        {!initialData && outrosRascunhos.length > 0 && (
          <div className="mb-4 p-3 rounded-lg border border-amber-200 dark:border-amber-900/50 bg-amber-50 dark:bg-amber-900/10 space-y-2">
            <p className="text-xs font-semibold text-amber-800 dark:text-amber-300">Você tem OS em preenchimento em outro aparelho:</p>
            {outrosRascunhos.map((r) => {
              const f = r.dados?.form || {};
              const n = (f.descricoes_atividade || []).filter((x: any) => String(x?.descricao || "").trim()).length;
              return (
                <div key={r.chave} className="flex items-center justify-between gap-2 text-sm">
                  <span className="text-zinc-700 dark:text-zinc-300 truncate">
                    <b>{f.placa || "sem placa"}</b> · {n} {n === 1 ? "etapa" : "etapas"} · salvo {new Date(r.atualizadoEm).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}
                  </span>
                  <button type="button" onClick={() => continuarRascunho(r)} className="shrink-0 px-3 py-1.5 text-xs font-medium rounded-lg bg-amber-600 text-white hover:bg-amber-700">Continuar este</button>
                </div>
              );
            })}
          </div>
        )}

        <form ref={formRef} onSubmit={handleSubmit} onChange={saveDraftDebounced} onInput={saveDraftDebounced} className="flex flex-col gap-4">

          {/* Datas */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pb-4 border-b border-zinc-100 dark:border-zinc-800">
            <Field label="Horário Real da Parada *">
              <input name="horario_parada" type="datetime-local" required
                defaultValue={initialData?.horario_parada?.slice(0,16) || ""}
                className={`${I} border-red-200 dark:border-red-800`} />
            </Field>
            <Field label="Início Manutenção *">
              <input name="data_abertura" type="datetime-local" required
                value={dataAbertura} onChange={e => setDataAbertura(e.target.value)}
                className={I} />
            </Field>
            <Field label="Fechamento da OS">
              <input name="data_fechamento" type="datetime-local"
                value={dataFechamento}
                onChange={e => {
                  setDataFechamento(e.target.value);
                  if (e.target.value) setStatus("Fechada");
                }}
                className={I} />
            </Field>
          </div>

          {/* Status + Placa */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label="Status *">
              <select name="status" required value={status} onChange={e => setStatus(e.target.value)} className={I}>
                <option>Aberta</option>
                <option>Programado</option>
                <option>Fechada</option>
              </select>
            </Field>
            <Field label="Placa *">
              <SearchableSelect 
                name="equipamento_id"
                options={filteredEquipamentos.map(eq => ({ value: eq.id, label: eq.placa }))}
                value={equip?.id || ""} 
                onChange={val => handleEquipChange(val)}
              />
            </Field>
          </div>

          {/* Módulo só leitura - puxado automaticamente da placa */}
          <Field label="Módulo (automático pela placa)">
            <input type="text" name="modulo" readOnly value={equip?.modulo || ""}
              placeholder="Selecione a placa para puxar o módulo..."
              className={`${I} bg-zinc-100 dark:bg-zinc-800 cursor-not-allowed text-emerald-700 dark:text-emerald-400 font-semibold`} />
          </Field>

          {/* Horímetro, KM, Operação, Local */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <Field label={`Horímetro${obrigFechar}`}>
              <input name="horimetro" type="number" step="0.1"
                defaultValue={initialData?.horimetro ?? equip?.ultimoHist ?? ""}
                className={I} />
              {ultimoRegistroHorimetro && (
                <p className="text-[10px] text-zinc-400 mt-1 leading-tight">
                  Último: {ultimoRegistroHorimetro.horimetro}h ({new Date(ultimoRegistroHorimetro.data_abertura).toLocaleDateString('pt-BR')})
                  {projecaoHorimetro != null && <> · Estimativa 24h/dia: ~{projecaoHorimetro}h</>}
                </p>
              )}
            </Field>
            <Field label={`KM${obrigFechar}`}>
              <input name="km" type="number" step="0.1"
                defaultValue={initialData?.km ?? ""}
                className={I} />
            </Field>
            <Field label="Operação (Tipo)">
              <input name="operacao_tipo" type="text" list="lista-op"
                value={operacaoTipo} onChange={e => setOperacaoTipo(e.target.value)}
                className={I} />
              <datalist id="lista-op">
                {operacoesTipo.map(o => <option key={o} value={o} />)}
              </datalist>
            </Field>
            <Field label={`Local da Atividade${obrigFechar}`}>
              <input name="local" type="text" placeholder="Onde foi feito o serviço?"
                defaultValue={initialData?.local || ""}
                className={I} />
            </Field>
          </div>

          {/* Fotos opcionais do horímetro e do KM */}
          <div className="grid grid-cols-2 gap-3">
            <FotoOpcional
              label="Foto do Horímetro (Opcional)"
              url={fotoHorimetro}
              onCapture={() => abrirCamera("horimetro")}
              onClear={() => setFotoHorimetro("")}
              inputId="foto-horimetro-galeria"
              onFileSelect={(dataUrl) => setFotoHorimetro(dataUrl)}
            />
            <FotoOpcional
              label="Foto do KM (Opcional)"
              url={fotoKm}
              onCapture={() => abrirCamera("km")}
              onClear={() => setFotoKm("")}
              inputId="foto-km-galeria"
              onFileSelect={(dataUrl) => setFotoKm(dataUrl)}
            />
          </div>

          {/* Tipo de Manutenção + Reserva — só Escritório (Web) */}
          <div className={`grid grid-cols-1 sm:grid-cols-2 gap-3 items-center ${isAndroidApp ? "hidden" : ""}`}>
            <Field label="Tipo de Manutenção">
              <select
                name="tipo_manutencao"
                defaultValue={initialData?.tipo_manutencao || ""}
                onChange={(e) => {
                  // A classe acompanha o tipo (PREVENTIVA / CORRETIVA), mesma regra do app.
                  const classe = classeDoTipo(e.target.value);
                  const el = e.currentTarget.form?.querySelector('[name="classe"]') as HTMLSelectElement | null;
                  if (classe && el) el.value = classe;
                  const mot = e.currentTarget.form?.querySelector('[name="motivo"]') as HTMLSelectElement | HTMLInputElement | null;
                  if (e.target.value === "PREVENTIVA" && mot) mot.value = MOTIVO_PREVENTIVA;
                }}
                className={I}
              >
                <option value="">Não informado</option>
                {TIPOS_MANUTENCAO.map((t) => (
                  <option key={t.valor} value={t.valor}>{t.rotulo}</option>
                ))}
              </select>
            </Field>
            <Field label="Classe">
              <select name="classe" defaultValue={initialData?.classe || "CORRETIVA"} className={I}>
                <option value="CORRETIVA">CORRETIVA</option>
                <option value="PREVENTIVA">PREVENTIVA</option>
                <option value="PREDITIVA">PREDITIVA</option>
                <option value="REFORMA">REFORMA</option>
              </select>
            </Field>
            <div className="pt-4 flex items-center gap-3">
              <label className="relative inline-flex items-center cursor-pointer">
                <input type="checkbox" name="foi_enviado_reserva"
                  checked={foiReserva}
                  onChange={e => setFoiReserva(e.target.checked)}
                  className="sr-only peer" />
                <div className="w-11 h-6 bg-zinc-200 dark:bg-zinc-700 rounded-full peer peer-checked:bg-blue-600 after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:after:translate-x-5" />
                <span className="ml-3 text-sm font-medium text-zinc-700 dark:text-zinc-300">
                  Foi enviado reserva?
                  <br /><span className="text-[10px] text-zinc-400 font-normal">Impacta o medidor de parada operacional</span>
                </span>
              </label>
            </div>
          </div>

          {/* Reserva details — só Escritório (Web) */}
          {foiReserva && (
            <div className={`grid grid-cols-1 sm:grid-cols-2 gap-3 p-4 rounded-lg bg-orange-50 dark:bg-orange-900/10 border border-orange-200 dark:border-orange-800 ${isAndroidApp ? "hidden" : ""}`}>
              <Field label="Qual o Caminhão Reserva?">
                <select name="qual_reserva" required
                  defaultValue={initialData?.qual_reserva || ""}
                  className={`${I} border-orange-200`}>
                  <option value="">Selecione...</option>
                  {equipamentos.map(eq => (
                    <option key={`r-${eq.id}`} value={eq.placa}>{eq.placa}</option>
                  ))}
                </select>
              </Field>
              <Field label="Que Horas o Reserva Chegou?">
                <input name="horas_reserva_chegou" type="datetime-local" required
                  defaultValue={initialData?.horas_reserva_chegou?.slice(0,16) || ""}
                  className={`${I} border-orange-200`} />
              </Field>
            </div>
          )}

          {/* Vínculo de Backlogs da Placa */}
          {equip?.placa && (
            <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/50 dark:bg-zinc-900/30 flex flex-col gap-3 animate-in fade-in slide-in-from-top-2 duration-300">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <ListChecks className="text-blue-500 dark:text-blue-400" size={18} />
                  <span className="text-xs font-bold uppercase tracking-wider text-zinc-700 dark:text-zinc-300">
                    Backlogs Pendentes ({openBacklogs.length})
                  </span>
                </div>
                {openBacklogs.length === 0 && (
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/20 px-2 py-0.5 rounded-full">
                    <CheckCircle2 size={12} /> Sem pendências
                  </span>
                )}
              </div>

              {openBacklogs.length > 0 ? (
                <div className="flex flex-col gap-2 max-h-[180px] overflow-y-auto pr-1 custom-scrollbar">
                  <p className="text-[11px] text-zinc-500 dark:text-zinc-400 font-medium">
                    Selecione os backlogs que foram resolvidos nesta manutenção para encerrá-los automaticamente:
                  </p>
                  {openBacklogs.map((item) => {
                    const isSelected = resolvedBacklogs.has(item.id);
                    return (
                      <div
                        key={item.id}
                        onClick={() => {
                          setResolvedBacklogs(prev => {
                            const next = new Set(prev);
                            if (next.has(item.id)) next.delete(item.id);
                            else next.add(item.id);
                            return next;
                          });
                        }}
                        className={`flex items-start gap-3 p-3 rounded-xl border transition-all cursor-pointer ${
                          isSelected
                            ? "border-emerald-500/50 bg-emerald-50/20 dark:bg-emerald-950/10"
                            : "border-zinc-200 dark:border-zinc-800 hover:border-zinc-300 dark:hover:border-zinc-700 bg-white dark:bg-zinc-900/40"
                        }`}
                      >
                        <div className={`mt-0.5 w-4.5 h-4.5 rounded-md border flex items-center justify-center transition-all ${
                          isSelected
                            ? "bg-emerald-500 border-emerald-500 text-white"
                            : "border-zinc-300 dark:border-zinc-700 text-transparent"
                        }`}>
                          <Check size={12} className="stroke-[3]" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className={`text-xs font-bold leading-relaxed ${isSelected ? "text-emerald-900 dark:text-emerald-400" : "text-zinc-800 dark:text-zinc-200"}`}>
                            {item.descricao || "Sem descrição"}
                          </p>
                          <div className="flex items-center gap-2 mt-1.5">
                            {item.criticidade === 'A' ? (
                              <span className="relative inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[9px] font-black uppercase tracking-wider bg-red-100 dark:bg-red-950/30 text-red-600 dark:text-red-400 border border-red-200 dark:border-red-900/30">
                                <span className="flex h-1.5 w-1.5 relative">
                                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75"></span>
                                  <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-red-500"></span>
                                </span>
                                Crítico A
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded-md text-[9px] font-black uppercase tracking-wider bg-amber-50 dark:bg-amber-950/20 text-amber-600 dark:text-amber-500 border border-amber-200 dark:border-amber-900/20">
                                Normal B
                              </span>
                            )}
                            <span className="text-[10px] text-zinc-400 font-medium font-mono">
                              Evidência: {item.data_evidencia ? new Date(item.data_evidencia).toLocaleDateString('pt-BR') : '-'}
                            </span>
                            {item.colaborador && (
                              <span className="text-[10px] text-zinc-400 font-semibold uppercase">
                                • {item.colaborador}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="text-center py-4 bg-white dark:bg-zinc-900/20 border border-zinc-150 dark:border-zinc-800 rounded-xl">
                  <p className="text-xs text-zinc-400 dark:text-zinc-500 font-medium">
                    Nenhum backlog pendente ou programado encontrado para esta placa.
                  </p>
                </div>
              )}
            </div>
          )}

          {/* Descrição */}
          <EtapasAtividade etapas={etapas} onChange={setEtapas} dataPadrao={dataLocal(dataAbertura)} obrigatorio={!!obrigFechar} />

          {/* Motivo */}
          <Field label={`Motivo${obrigFechar}`}>
            <select name="motivo" defaultValue={initialData?.motivo || ""} className={I}>
              <option value="">Selecione</option>
              {motivos.map(m => <option key={m} value={m}>{m}</option>)}
              {motivos.length === 0 && (
                <>
                  <option>Desgaste Natural</option>
                  <option>Quebra Operacional</option>
                  <option>Falha Elétrica</option>
                </>
              )}
            </select>
          </Field>

          {/* Mecânicos */}
          <div className="p-4 rounded-lg bg-emerald-50 dark:bg-emerald-900/10 border border-emerald-200 dark:border-emerald-800">
            <div className="flex items-center justify-between mb-3">
              <p className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 uppercase tracking-wider">
                🔧 Mecânicos Executores
              </p>
              {mecanicos.length < 5 && (
                <button
                  type="button"
                  onClick={() => { setMecanicos(prev => [...prev, ""]); setMecanicosIds(prev => [...prev, ""]); setMatriculas(prev => [...prev, ""]); }}
                  className="text-xs text-emerald-700 dark:text-emerald-400 hover:text-emerald-900 dark:hover:text-emerald-200 font-medium flex items-center gap-1 transition-colors"
                >
                  <span className="text-base leading-none">+</span> Adicionar mecânico
                </button>
              )}
            </div>
            <div className="flex flex-col gap-2">
              {mecanicos.map((nome, idx) => (
                <div key={idx} className="flex items-center gap-2">
                  <span className="text-xs text-zinc-400 w-4 shrink-0">{idx + 1}.</span>
                  <div className="flex-1">
                    {/* Só mecânicos ATIVOS do cadastro central; os já escolhidos não aparecem de novo. */}
                    <SearchableSelect
                      options={opcoesMecanicos(colaboradoresLocal as Colaborador[], {
                        excluirIds: mecanicosIds.filter((_, i) => i !== idx),
                        atual: { id: mecanicosIds[idx], nome, matricula: matriculas[idx] },
                      })}
                      value={valorMecanico(mecanicosIds[idx], nome, colaboradoresLocal as Colaborador[])}
                      onChange={val => escolherMecanico(idx, val)}
                      placeholder={`Buscar mecânico ${idx + 1} por nome ou matrícula...`}
                    />
                  </div>
                  {mecanicos.length > 1 && (
                    <button
                      type="button"
                      onClick={() => {
                        setMecanicos(prev => prev.filter((_, i) => i !== idx));
                        setMecanicosIds(prev => prev.filter((_, i) => i !== idx));
                        setAssinaturas(prev => prev.filter((_, i) => i !== idx));
                        setMatriculas(prev => prev.filter((_, i) => i !== idx));
                      }}
                      className="text-red-400 hover:text-red-600 transition-colors text-lg leading-none px-1"
                      title="Remover"
                    >
                      ×
                    </button>
                  )}
                </div>
              ))}
            </div>

            {/* Colaborador não está na lista — cadastra o nome completo na base */}
            {showAddColaborador ? (
              <div className="flex items-center gap-2 mt-2">
                <input
                  type="text"
                  value={novoNomeColaborador}
                  onChange={e => setNovoNomeColaborador(e.target.value)}
                  placeholder="Nome completo do mecânico..."
                  className={`${I} text-sm`}
                  autoFocus
                />
                <input
                  type="text"
                  value={novaMatriculaColaborador}
                  onChange={e => setNovaMatriculaColaborador(e.target.value)}
                  placeholder="Matrícula"
                  className={`${I} text-sm w-28 shrink-0`}
                />
                <button
                  type="button"
                  onClick={handleAdicionarColaborador}
                  disabled={addingColaborador || !novoNomeColaborador.trim()}
                  className="shrink-0 px-3 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold rounded-lg text-xs transition-colors"
                >
                  {addingColaborador ? "Salvando..." : "Adicionar"}
                </button>
                <button
                  type="button"
                  onClick={() => { setShowAddColaborador(false); setNovoNomeColaborador(""); }}
                  className="shrink-0 text-zinc-400 hover:text-zinc-600 text-lg leading-none px-1"
                >
                  ×
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setShowAddColaborador(true)}
                className="mt-2 text-[11px] text-emerald-700 dark:text-emerald-400 hover:underline font-medium"
              >
                Não achou o mecânico? Cadastrar novo mecânico
              </button>
            )}

            {/* Assinaturas individuais por mecânico */}
            {mecanicos.some(m => m.trim() !== "") && (
              <div className="mt-4 pt-4 border-t border-emerald-200 dark:border-emerald-800/40 flex flex-col gap-3">
                <p className="text-[11px] font-bold text-emerald-800 dark:text-emerald-400 uppercase tracking-wide">
                  ✍️ Assinaturas Digitais
                </p>
                {mecanicos.map((nome, idx) => {
                  if (!nome.trim()) return null;
                  const sig = assinaturas[idx] || "";
                  return (
                    <div key={idx} className="flex items-center justify-between gap-3 p-3 bg-white dark:bg-zinc-900/50 border border-emerald-100 dark:border-emerald-900/30 rounded-xl">
                      <div className="flex-1 min-w-0">
                        <p className="text-[11px] font-semibold text-emerald-800 dark:text-emerald-300 truncate">
                          🔧 {nome}{matriculas[idx] ? ` — Mat. ${matriculas[idx]}` : ""}
                        </p>
                        {sig ? (
                          <div className="mt-1.5 flex items-center gap-2">
                            <div className="p-1.5 bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-lg shadow-sm">
                              <img src={sig} alt={`Assinatura ${nome}`} className="h-9 object-contain max-w-[140px]" />
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                setAssinaturas(prev => { const next = [...prev]; next[idx] = ""; return next; });
                              }}
                              className="text-red-400 hover:text-red-600 text-lg leading-none px-1 transition-colors"
                              title="Remover assinatura"
                            >×</button>
                          </div>
                        ) : (
                          <p className="text-[10px] text-zinc-400 mt-0.5">Sem assinatura</p>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          // Limpa o canvas antes de abrir
                          setTimeout(() => {
                            const canvas = canvasRef.current;
                            if (canvas) {
                              const ctx = canvas.getContext('2d');
                              ctx?.clearRect(0, 0, canvas.width, canvas.height);
                            }
                          }, 50);
                          setSigNome(nome);
                          setSigMatricula(matriculas[idx] || "");
                          setShowSigPad(idx);
                        }}
                        className="shrink-0 px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-lg text-xs transition-colors shadow-sm"
                      >
                        {sig ? "Alterar" : "Assinar"}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            {/* ── Assinaturas dos Cargos Fixos — uma de cada vez, na ordem; assina ou
                 pula e a próxima aparece. As que ainda não chegaram na vez ficam
                 suspensas (esmaecidas, sem ação disponível). ── */}
            <div className="mt-4 pt-4 border-t border-emerald-200 dark:border-emerald-800/40 flex flex-col gap-3">
              <p className="text-[11px] font-bold text-zinc-700 dark:text-zinc-300 uppercase tracking-wide">
                📋 Aprovações / Assinaturas de Responsáveis
              </p>
              {(Object.entries(CARGOS_LABELS) as [string, string][]).map(([key, label]) => {
                const dado = sigCargos[key];
                const sig = dado?.assinatura || "";
                const pulado = pularCargos.has(key);
                const resolvido = !!sig || pulado;
                const ativo = key === cargoAtivo;

                const abrirAssinatura = () => {
                  setTimeout(() => {
                    const canvas = canvasRef.current;
                    if (canvas) { const ctx = canvas.getContext('2d'); ctx?.clearRect(0, 0, canvas.width, canvas.height); }
                  }, 50);
                  setSigNome(dado?.nome || "");
                  setSigMatricula(dado?.matricula || "");
                  setShowSigPad(key as SigPadTarget);
                };

                // Ainda não chegou a vez — mostra só o nome, suspenso/esmaecido.
                if (!resolvido && !ativo) {
                  return (
                    <div key={key} className="flex items-center gap-3 p-3 bg-zinc-50 dark:bg-zinc-900/30 border border-dashed border-zinc-200 dark:border-zinc-800 rounded-xl opacity-50">
                      <p className="text-[11px] font-semibold text-zinc-500 dark:text-zinc-500 truncate flex-1">{label}</p>
                      <span className="text-[10px] text-zinc-400 uppercase tracking-wide">Aguardando</span>
                    </div>
                  );
                }

                // Resolvido (assinado ou pulado) — resumo compacto, com opção de reabrir.
                if (resolvido) {
                  return (
                    <div key={key} className="flex items-center justify-between gap-3 p-3 bg-white dark:bg-zinc-900/50 border border-zinc-200 dark:border-zinc-700 rounded-xl">
                      <div className="flex-1 min-w-0">
                        <p className="text-[11px] font-semibold text-zinc-700 dark:text-zinc-300 truncate">{label}</p>
                        {sig ? (
                          <div className="mt-1.5 flex items-center gap-2">
                            <div className="shrink-0">
                              <p className="text-[10px] font-semibold text-zinc-600 dark:text-zinc-400 truncate max-w-[140px]">{dado?.nome}</p>
                              {dado?.matricula && <p className="text-[9px] text-zinc-400">Mat. {dado.matricula}</p>}
                            </div>
                            <div className="p-1.5 bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-lg shadow-sm">
                              <img src={sig} alt={`Assinatura ${label}`} className="h-9 object-contain max-w-[140px]" />
                            </div>
                            <button
                              type="button"
                              onClick={() => setSigCargos(prev => { const n = {...prev}; delete n[key]; return n; })}
                              className="text-red-400 hover:text-red-600 text-lg leading-none px-1 transition-colors"
                              title="Remover assinatura"
                            >×</button>
                          </div>
                        ) : (
                          <p className="text-[10px] text-amber-500 mt-0.5 font-semibold uppercase tracking-wide">Pulado — sem assinatura</p>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => { setPularCargos(prev => { const n = new Set(prev); n.delete(key); return n; }); abrirAssinatura(); }}
                        className="shrink-0 px-3 py-2 bg-zinc-700 hover:bg-zinc-800 text-white font-bold rounded-lg text-xs transition-colors shadow-sm"
                      >
                        {sig ? "Alterar" : "Assinar"}
                      </button>
                    </div>
                  );
                }

                // Ativo — a vez dele agora: assina ou pula.
                return (
                  <div key={key} className="flex items-center justify-between gap-3 p-3 bg-emerald-50/50 dark:bg-emerald-950/10 border-2 border-emerald-300 dark:border-emerald-700 rounded-xl">
                    <div className="flex-1 min-w-0">
                      <p className="text-[11px] font-black text-emerald-800 dark:text-emerald-400 truncate">{label}</p>
                      <p className="text-[10px] text-zinc-400 mt-0.5">Sem assinatura</p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => setPularCargos(prev => new Set(prev).add(key))}
                        className="px-3 py-2 text-zinc-500 hover:text-zinc-700 dark:hover:text-zinc-300 font-bold text-xs transition-colors"
                      >
                        Pular
                      </button>
                      <button
                        type="button"
                        onClick={abrirAssinatura}
                        className="px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-lg text-xs transition-colors shadow-sm"
                      >
                        Assinar
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            <input type="hidden" name="assinatura_mecanico" value={JSON.stringify({ mecanicos: assinaturas, matriculas, cargos: sigCargos })} />
          </div>

          {/* Componente / Sistema / Sub-Sistema — busca começa pelo componente — só Escritório (Web) */}
          <div className={`p-4 rounded-lg bg-zinc-50 dark:bg-zinc-900/60 border border-zinc-200 dark:border-zinc-800 ${isAndroidApp ? "hidden" : ""}`}>
            <p className="text-[11px] font-semibold text-zinc-400 uppercase tracking-wider mb-3">Componente / Sistema / Sub-Sistema</p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <Field label="Componente">
                <SearchableSelect
                  options={componentesUnicos.map(c => ({ value: c, label: c }))}
                  value={componente}
                  onChange={handleComponenteChange}
                  placeholder="Digite pra buscar o componente..."
                />
              </Field>
              {combinacoesComponente.length > 1 ? (
                <div className="sm:col-span-2">
                  <Field label="Onde esse componente se aplica? *">
                    <select
                      value={sistema && subSistema ? `${sistema}|||${subSistema}` : ""}
                      onChange={e => {
                        const [s, sub] = e.target.value.split("|||");
                        setSistema(s || "");
                        setSubSistema(sub || "");
                      }}
                      className={I}
                    >
                      <option value="">Selecione...</option>
                      {combinacoesComponente.map(combo => (
                        <option key={`${combo.sistema}|||${combo.subsistema}`} value={`${combo.sistema}|||${combo.subsistema}`}>
                          {combo.sistema} → {combo.subsistema}
                        </option>
                      ))}
                    </select>
                  </Field>
                </div>
              ) : (
                <>
                  <Field label="Sistema (automático)">
                    <input type="text" readOnly value={sistema} placeholder="—"
                      className={`${I} bg-zinc-100 dark:bg-zinc-800 cursor-not-allowed text-emerald-700 dark:text-emerald-400 font-semibold`} />
                  </Field>
                  <Field label="Sub-Sistema (automático)">
                    <input type="text" readOnly value={subSistema} placeholder="—"
                      className={`${I} bg-zinc-100 dark:bg-zinc-800 cursor-not-allowed text-emerald-700 dark:text-emerald-400 font-semibold`} />
                  </Field>
                </>
              )}
            </div>
          </div>

          {/* Observações */}
          <Field label="Observações">
            <textarea name="observacoes" rows={2}
              defaultValue={initialData?.observacoes || ""}
              className={`${I} resize-none`} />
          </Field>

          {/* Fotos do Serviço */}
          <div className="p-4 rounded-lg bg-zinc-50 dark:bg-zinc-900/40 border border-zinc-200 dark:border-zinc-800">
            <div className="flex items-center justify-between mb-3">
              <div>
                <p className="text-[11px] font-semibold text-zinc-700 dark:text-zinc-300 uppercase tracking-wider">
                  📸 Fotos do Serviço Feito ({fotos.length}/5)
                </p>
                <p className="text-[10px] text-zinc-400 mt-0.5">
                  Adicione até 5 fotos para incluir na ordem de serviço
                </p>
              </div>
              {fotos.length < 5 && (
                <div className="flex items-center gap-2">
                  <label
                    htmlFor="fotos-galeria"
                    onClick={saveDraft}
                    className="cursor-pointer text-xs font-semibold text-blue-600 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300 flex items-center gap-1 transition-colors"
                  >
                    <span className="text-base leading-none font-bold">+</span> Galeria
                  </label>
                  <span className="text-zinc-350 dark:text-zinc-650 text-xs">|</span>
                  <button
                    type="button"
                    onClick={() => abrirCamera("fotos")}
                    className="cursor-pointer text-xs font-semibold text-emerald-600 dark:text-emerald-400 hover:text-emerald-800 dark:hover:text-emerald-300 flex items-center gap-1 transition-colors bg-transparent border-0 p-0"
                  >
                    📷 Tirar Foto
                  </button>
                </div>
              )}
            </div>

            {fotos.length > 0 ? (
              <div className="grid grid-cols-3 sm:grid-cols-5 gap-2 mt-2">
                {fotos.map((foto, idx) => (
                  <div
                    key={idx}
                    className="relative group aspect-square rounded-lg overflow-hidden border border-zinc-200 dark:border-zinc-800 bg-black cursor-zoom-in"
                    onClick={() => setFotoExpandida(foto)}
                  >
                    <img src={foto} alt={`Foto ${idx + 1}`} className="w-full h-full object-cover" />
                    <div className="absolute inset-0 bg-black/0 group-hover:bg-black/30 transition-colors flex items-center justify-center pointer-events-none">
                      <Maximize2 size={18} className="text-white opacity-0 group-hover:opacity-100 transition-opacity" />
                    </div>
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); removeFoto(idx); }}
                      className="absolute top-1 right-1 p-1 bg-red-600 hover:bg-red-700 text-white rounded-full transition-colors shadow"
                      title="Remover Foto"
                    >
                      <X size={10} className="stroke-[3]" />
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <div className="text-center py-4 bg-white dark:bg-zinc-950/20 border border-zinc-200 dark:border-zinc-900 rounded-lg">
                <p className="text-xs text-zinc-400 dark:text-zinc-500">Nenhuma foto adicionada ainda.</p>
              </div>
            )}
          </div>

          {/* Tempo total */}
          <div className="p-3 bg-blue-50 dark:bg-blue-900/20 border border-blue-100 dark:border-blue-800 rounded-lg text-sm text-blue-800 dark:text-blue-300 font-medium">
            Tempo Total de Manutenção: <span className="font-bold">{tempoFmt}</span>
          </div>

          {/* Botões */}
          <div className="flex justify-end gap-3 pt-3 border-t border-zinc-100 dark:border-zinc-800">
            <button type="button" onClick={handleCancel}
              className="px-4 py-2 text-sm rounded-lg text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800">
              Cancelar
            </button>
            <button type="submit" disabled={loading}
              className="px-5 py-2 text-sm font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed shadow-sm">
              {loading ? "Salvando..." : initialData ? "Salvar Alterações" : "Criar OS"}
            </button>
          </div>
        </form>
      </div>

      {/* ── Modal de Câmera In-Page ── */}
      {showCameraModal && (
        <CameraModal
          onCapture={(dataUrl) => {
            if (cameraTarget === "horimetro") { setFotoHorimetro(dataUrl); return; }
            if (cameraTarget === "km") { setFotoKm(dataUrl); return; }
            if (fotos.length >= 5) {
              alert("Você pode lançar no máximo 5 fotos.");
              return;
            }
            setFotos((prev) => {
              if (prev.includes(dataUrl)) return prev;
              return [...prev, dataUrl];
            });
          }}
          onClose={() => setShowCameraModal(false)}
        />
      )}

      {/* ── Modal de Assinatura Digital (Signature Pad) ── */}
      {showSigPad !== false && (
        <div className="fixed inset-0 z-[200] flex items-center justify-center p-4 bg-zinc-950/75 backdrop-blur-md animate-in fade-in duration-200">
          <div className="bg-white dark:bg-zinc-950 rounded-2xl border border-zinc-200 dark:border-zinc-800 p-6 w-full max-w-sm shadow-2xl flex flex-col gap-4 animate-in zoom-in-95 duration-200">
            <div>
              <h3 className="font-bold text-zinc-900 dark:text-zinc-100 text-lg">
                Assinatura Digital
              </h3>
              <p className="text-xs text-zinc-500 mt-0.5">
                Assine com o dedo ou mouse no quadro abaixo
              </p>
            </div>

            {/* Nome + Matrícula — mecânico já vem com o nome travado (escolhido no
                dropdown acima); cargo fixo digita livremente quem está assinando */}
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-[10px] font-bold text-zinc-500 uppercase">Nome</label>
                <input
                  type="text"
                  value={sigNome}
                  onChange={e => setSigNome(e.target.value)}
                  readOnly={typeof showSigPad === 'number'}
                  placeholder="Nome completo"
                  className={`${I} text-sm ${typeof showSigPad === 'number' ? 'bg-zinc-100 dark:bg-zinc-800 cursor-not-allowed' : ''}`}
                />
              </div>
              <div>
                <label className="text-[10px] font-bold text-zinc-500 uppercase">Matrícula</label>
                <input
                  type="text"
                  value={sigMatricula}
                  onChange={e => setSigMatricula(e.target.value)}
                  placeholder="Matrícula"
                  className={`${I} text-sm`}
                />
              </div>
            </div>

            {/* Canvas Area */}
            <div className="relative border-2 border-dashed border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900 rounded-xl overflow-hidden h-[180px] flex items-center justify-center">
              <canvas
                ref={canvasRef}
                width={340}
                height={176}
                onMouseDown={startDrawing}
                onMouseMove={draw}
                onMouseUp={stopDrawing}
                onMouseLeave={stopDrawing}
                onTouchStart={startDrawing}
                onTouchMove={(e) => {
                  if (e.cancelable) e.preventDefault();
                  draw(e);
                }}
                onTouchEnd={stopDrawing}
                className="absolute inset-0 w-full h-full cursor-crosshair touch-none"
              />
            </div>

            {/* Actions */}
            {showSigPad !== false && (
              <p className="text-[11px] text-center font-semibold -mt-1"
                style={{ color: typeof showSigPad === 'string' ? '#1e40af' : '#1a5c1a' }}
              >
                {typeof showSigPad === 'string'
                  ? `✍️ ${CARGOS_LABELS[showSigPad] || showSigPad}`
                  : `🔧 ${mecanicos[showSigPad] || `Mecânico ${showSigPad + 1}`}`
                }
              </p>
            )}
            <div className="flex gap-2 justify-end">
              <button
                type="button"
                onClick={() => {
                  setShowSigPad(false);
                  setIsDrawing(false);
                  setSigNome("");
                  setSigMatricula("");
                }}
                className="px-4 py-2 text-xs font-bold rounded-lg border border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-900 transition-colors"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={clearCanvas}
                className="px-4 py-2 text-xs font-bold rounded-lg border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/20 transition-colors"
              >
                Limpar
              </button>
              <button
                type="button"
                onClick={saveSignature}
                className="px-4 py-2 text-xs font-bold rounded-lg bg-blue-600 hover:bg-blue-700 text-white transition-colors shadow-sm"
              >
                Confirmar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Foto ampliada (evidência de serviço) ── */}
      {fotoExpandida && (
        <div
          className="fixed inset-0 z-[400] flex items-center justify-center p-4 bg-zinc-950/95 backdrop-blur-sm"
          onClick={() => setFotoExpandida(null)}
        >
          <button
            type="button"
            onClick={() => setFotoExpandida(null)}
            className="absolute top-4 right-4 p-2 rounded-full bg-white/10 hover:bg-white/20 text-white transition-colors"
          >
            <X size={22} />
          </button>
          <img src={fotoExpandida} alt="Foto ampliada" className="max-w-full max-h-full object-contain rounded-lg" onClick={(e) => e.stopPropagation()} />
        </div>
      )}
    </div>
  );
}

const I = "w-full px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-sm text-zinc-900 dark:text-zinc-100 outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-400 transition-all";

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label className="text-xs font-medium text-zinc-500 dark:text-zinc-400">{label}</label>
      {children}
    </div>
  );
}

// Slot de foto único e obrigatório (horímetro / km) — diferente do array "Fotos do
// Serviço", que é opcional e aceita até 5. Câmera nativa/in-page via onCapture; galeria via
// input de arquivo direto (comprime no cliente antes de guardar).
function FotoOpcional({ label, url, onCapture, onClear, inputId, onFileSelect }: {
  label: string;
  url: string;
  onCapture: () => void;
  onClear: () => void;
  inputId: string;
  onFileSelect: (dataUrl: string) => void;
}) {
  const handleFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const src = ev.target?.result as string;
      const img = new Image();
      img.src = src;
      img.onload = () => {
        const canvas = document.createElement("canvas");
        const MAX = 800;
        let w = img.width, h = img.height;
        if (w > h) { if (w > MAX) { h *= MAX / w; w = MAX; } }
        else { if (h > MAX) { w *= MAX / h; h = MAX; } }
        canvas.width = w; canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.drawImage(img, 0, 0, w, h);
          onFileSelect(canvas.toDataURL("image/jpeg", 0.6));
        } else {
          onFileSelect(src);
        }
      };
      img.onerror = () => onFileSelect(src);
    };
    reader.readAsDataURL(file);
    e.target.value = "";
  };

  return (
    <div className="flex flex-col gap-1.5">
      <label className="text-xs font-medium text-zinc-500 dark:text-zinc-400">{label}</label>
      {url ? (
        <div className="relative aspect-video rounded-lg overflow-hidden border border-zinc-200 dark:border-zinc-800 bg-black">
          <img src={url} alt={label} className="w-full h-full object-cover" />
          <button type="button" onClick={onClear} title="Remover foto"
            className="absolute top-1 right-1 p-1 bg-red-600 hover:bg-red-700 text-white rounded-full transition-colors shadow">
            <X size={10} className="stroke-[3]" />
          </button>
        </div>
      ) : (
        <div className="flex items-center gap-3 p-3 rounded-lg border border-dashed border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-900/50">
          <label htmlFor={inputId} className="cursor-pointer text-xs font-semibold text-blue-600 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300">
            Galeria
          </label>
          <input id={inputId} type="file" accept="image/*" className="hidden" onChange={handleFile} />
          <span className="text-zinc-300 dark:text-zinc-700 text-xs">|</span>
          <button type="button" onClick={onCapture}
            className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 hover:text-emerald-800 dark:hover:text-emerald-300 bg-transparent border-0 p-0">
            📷 Tirar Foto
          </button>
        </div>
      )}
    </div>
  );
}
