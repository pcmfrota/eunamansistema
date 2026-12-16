"use client";

import React, { useState, useEffect, useMemo, useRef } from "react";
import {
  Wrench,
  Plus,
  Filter,
  Clock,
  CheckCircle2,
  AlertCircle,
  Trash2,
  FileText,
  Printer,
  BarChart2,
  PenTool,
  Copy,
  Pencil,
  RefreshCcw,
  Lock,
  Layers,
  ChevronLeft,
  ChevronDown,
  ChevronUp,
  MoreVertical,
  X,
  Cloud,
  CloudOff,
  ShieldCheck,
  Timer
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useAuth } from "@/components/auth-context";
import { useOffline } from "@/components/offline-provider";
import { localDb } from "@/lib/offline-db";
import { ehMecanicoAtivo } from "@/lib/colaboradores";
import { SearchableSelect, Option } from "@/components/SearchableSelect";
import FichaPDFModal, { FichaMaoObraItem, AtividadeJornada, localDaAtividade } from "./FichaPDFModal";
import { useRascunhoAutomatico, lerRascunho, apagarRascunho } from "@/hooks/use-rascunho-automatico";
import { salvarFichaMaoObra, excluirFichaMaoObra, duplicarFichaMaoObra, reabrirJornada, salvarApontamento, excluirApontamento } from "./actions";
import { isAtividadeProdutiva, formatMinutos, formatHorasHM } from "./tiposAtividade";
import { getCurrentLocalDate, getCurrentLocalDatetime } from "@/src/utils/dateUtils";
import MaoDeObraDashboard from "./MaoDeObraDashboard";
import MaoDeObraCatalogos from "./MaoDeObraCatalogos";
import { ListRow, Card } from "../../ui/primitives/ListRow";
import { BottomSheet } from "../../ui/primitives/BottomSheet";
import { ActionSheet, ActionSheetItem } from "../../ui/primitives/ActionSheet";
import { ConfirmDialog } from "../../ui/primitives/ConfirmDialog";
import { StatTile } from "../../ui/primitives/StatTile";
import { EmptyState } from "../../ui/primitives/EmptyState";
import { useToast } from "../../ui/primitives/Toast";
import { useVoltarFecha } from "../../lib/backStack";
import { ehErroTemporario } from "../../lib/errosSync";
import { SignaturePad } from "@/components/SignaturePad";
import {
  calcularLacunas,
  validarHorarioAtividade,
  sugerirProximoInicio,
  intervaloNaJornada,
  janelaJornada,
  duracaoAtividadeMin,
  formatDuracaoMin,
  lerAssinaturaJornada,
  gravarAssinaturaJornada,
  type Lacuna
} from "@/lib/maoObraJornada";

interface MaoDeObraClientProps {
  initialFichas: FichaMaoObraItem[];
  initialApontamentos: AtividadeJornada[];
  equipamentos: any[];
  colaboradores: any[];
  calendario?: any[];
  catalogos?: any[];
  apontamentosCatalogo?: any[];
  userRole?: string;
}

const gerarNumeroFicha = () => `MO-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`;
const hojeStr = () => getCurrentLocalDate();

// Atividade em branco (aberta automaticamente no formulário) não conta como rascunho.
// O horário inicial sugerido automaticamente também não conta (não foi o usuário que digitou).
const atividadeTemConteudo = (a: any) =>
  !!a && !!(a.apontamento_codigo || a.placa || a.descricao || a.hora_fim || a.tipo_manutencao ||
    (a.hora_inicio && a.hora_inicio !== a._inicioSugerido));

// Supervisor e turno ficam fixados no aparelho: a última escolha do usuário já vem
// preenchida nas próximas jornadas; se for outro supervisor/turno, é só escolher de novo.
const CHAVE_PADRAO_JORNADA = "mao_obra:padrao_supervisor_turno";
type PadraoJornada = { supervisor?: string; equipe?: string };
const lerPadraoJornada = (): PadraoJornada => {
  try {
    return JSON.parse(localStorage.getItem(CHAVE_PADRAO_JORNADA) || "{}") || {};
  } catch {
    return {};
  }
};
const gravarPadraoJornada = (p: PadraoJornada) => {
  try {
    localStorage.setItem(CHAVE_PADRAO_JORNADA, JSON.stringify({ ...lerPadraoJornada(), ...p }));
  } catch {
    /* armazenamento indisponível: só não fixa */
  }
};

const gerarId = () =>
  typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `id_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;

// Cálculo do tempo entre dois horários "HH:MM" (trata virada de dia)
// Valor da opção "Atividade fora do módulo" nos seletores de Módulo/Frente da atividade.
const FORA_MODULO = "__FORA_MODULO__";

function calcTempoGasto(inicio?: string, fim?: string): string {
  if (!inicio || !fim) return "";
  const [h1, m1] = inicio.split(":").map(Number);
  const [h2, m2] = fim.split(":").map(Number);
  if (isNaN(h1) || isNaN(m1) || isNaN(h2) || isNaN(m2)) return "";

  let totalMinutes = (h2 * 60 + m2) - (h1 * 60 + m1);
  if (totalMinutes < 0) totalMinutes += 24 * 60;

  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function tempoGastoParaMinutos(tempoGasto?: string): number {
  if (!tempoGasto) return 0;
  const [h, m] = tempoGasto.split(":").map(Number);
  if (isNaN(h) || isNaN(m)) return 0;
  return h * 60 + m;
}

// Duas atividades não podem ocupar o mesmo intervalo de horário — o colaborador só pode
// estar fazendo uma coisa por vez. Compara na linha do tempo da jornada (lib/maoObraJornada),
// que trata a virada de dia da jornada noturna. Atividade sem término (em andamento) ocupa
// do início em diante; início igual ao término não ocupa horário nenhum.
function atividadesSeSobrepoem(a: AtividadeJornada, b: AtividadeJornada, jIni: string, jFim: string): boolean {
  const x = intervaloNaJornada(a, jIni, jFim);
  const y = intervaloNaJornada(b, jIni, jFim);
  if (!x || !y) return false;
  const xe = x.e ?? Infinity;
  const ye = y.e ?? Infinity;
  if (xe === x.s || ye === y.s) return false;
  return x.s < ye && y.s < xe;
}

// tempo_gasto_minutos é a coluna real (fonte de verdade); tempo_gasto (string "HH:MM")
// só existe como conveniência de exibição no rascunho em edição no cliente.
function somarMinutos(lista: AtividadeJornada[]): number {
  const totalMinutos = lista.reduce((acc, a) => {
    if (typeof a.tempo_gasto_minutos === "number") return acc + a.tempo_gasto_minutos;
    return acc + tempoGastoParaMinutos(a.tempo_gasto);
  }, 0);
  return Number((totalMinutos / 60).toFixed(2));
}

type PendingConfirm =
  | { kind: "excluir-atividade"; id: string }
  | { kind: "excluir-ficha"; id: string; numero: string }
  | { kind: "reabrir-ficha"; id: string }
  | { kind: "fechar-ficha"; id: string; numero: string }
  | { kind: "fechar-form" };

export default function MaoDeObraClient({
  initialFichas,
  initialApontamentos,
  equipamentos = [],
  colaboradores = [],
  calendario = [],
  catalogos: initialCatalogos = [],
  apontamentosCatalogo: initialApontamentosCatalogo = [],
  userRole = "mecanico"
}: MaoDeObraClientProps) {
  const { profile, user } = useAuth();
  const { isOnline } = useOffline();
  const toast = useToast();
  const isAdmin = profile?.role === "admin" || userRole === "admin";
  // Gestão vê e acompanha os apontamentos de todos; os demais (mecânicos) só os próprios.
  // A mesma regra está no banco (RLS de fichas_mao_obra / apontamentos_mao_obra).
  const papel = String(profile?.role || userRole || "");
  const veTodos = isAdmin || papel === "pcm" || papel === "supervisor_manutencao";

  const [activeTab, setActiveTab] = useState<"menu" | "form" | "historico" | "dashboard" | "catalogos">("menu");
  // Voltar do Android volta uma etapa (sub-tela -> menu do módulo) em vez de sair da tela.
  useVoltarFecha(activeTab !== "menu", () => setActiveTab("menu"));
  const [actionSheetFichaId, setActionSheetFichaId] = useState<string | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirm | null>(null);
  const [filtrosOpen, setFiltrosOpen] = useState(false);
  const [fichas, setFichas] = useState<FichaMaoObraItem[]>(initialFichas || []);
  const [apontamentos, setApontamentos] = useState<AtividadeJornada[]>(initialApontamentos || []);
  const [catalogos, setCatalogos] = useState<any[]>(initialCatalogos || []);
  const [apontamentosCatalogo, setApontamentosCatalogo] = useState<any[]>(initialApontamentosCatalogo || []);
  const [selectedFichaForPDF, setSelectedFichaForPDF] = useState<FichaMaoObraItem | null>(null);

  // Mantém o estado sincronizado com o que a página carrega do IndexedDB/Supabase —
  // essencial porque vários colaboradores apontam ao mesmo tempo por celulares
  // diferentes: quando o sync roda em segundo plano (o próprio dispositivo gravando
  // localmente, ou puxando dados novos do servidor), essa tela precisa refletir.
  useEffect(() => { setFichas(initialFichas || []); }, [initialFichas]);
  useEffect(() => { setApontamentos(initialApontamentos || []); }, [initialApontamentos]);
  useEffect(() => { setCatalogos(initialCatalogos || []); }, [initialCatalogos]);
  useEffect(() => { setApontamentosCatalogo(initialApontamentosCatalogo || []); }, [initialApontamentosCatalogo]);

  // Estados do Formulário (Jornada do Dia)
  const [editingId, setEditingId] = useState<string | null>(null);
  const [numeroFicha, setNumeroFicha] = useState(gerarNumeroFicha());
  const [statusFicha, setStatusFicha] = useState<"Em andamento" | "Finalizado">("Em andamento");

  // Dados do Colaborador
  const [mecanicoNome, setMecanicoNome] = useState((profile as any)?.nome || (profile as any)?.full_name || "");
  const [mecanicoMatricula, setMecanicoMatricula] = useState("");
  const [equipe, setEquipe] = useState("");
  const [supervisor, setSupervisor] = useState("");
  const [modulo, setModulo] = useState("");
  const [frenteTrabalho, setFrenteTrabalho] = useState("");

  // Jornada do Dia
  const [dataJornada, setDataJornada] = useState(hojeStr());
  const [horaInicioJornada, setHoraInicioJornada] = useState("08:00");
  const [horaFimJornada, setHoraFimJornada] = useState("18:18");

  // Rascunho da atividade sendo apontada agora (uma por vez — registrada imediatamente ao confirmar)
  const [draftAtividade, setDraftAtividade] = useState<AtividadeJornada | null>(null);
  const [savingAtividade, setSavingAtividade] = useState(false);

  // Observações
  const [observacoes, setObservacoes] = useState("");

  // Estados de Filtro do Histórico
  const [filtroMecanico, setFiltroMecanico] = useState("");
  const [filtroPlaca, setFiltroPlaca] = useState("");
  const [filtroCategoria, setFiltroCategoria] = useState("");
  const [filtroSupervisor, setFiltroSupervisor] = useState("");
  const [filtroDataInicio, setFiltroDataInicio] = useState("");
  const [filtroDataFim, setFiltroDataFim] = useState("");
  // Meus apontamentos: Em aberto (ainda lançando) x Fechados
  const [listaStatus, setListaStatus] = useState<"aberto" | "fechado">("aberto");

  const filtrosAtivos = [filtroMecanico, filtroPlaca, filtroCategoria, filtroSupervisor, filtroDataInicio, filtroDataFim].filter(Boolean).length;

  const autoLoadedRef = useRef(false);

  // ─── Rascunho automático ───
  // Tudo o que está na tela de apontamento (cabeçalho da jornada + atividade sendo
  // preenchida) é gravado no aparelho a cada alteração. Se o colaborador sair do app,
  // bloquear a tela ou o app fechar sem querer, ao voltar o formulário reabre como estava.
  const chaveRascunho = user?.id ? `mao-obra:${user.id}` : null;
  const [rascunhoPronto, setRascunhoPronto] = useState(false);
  const [rascunhoRecuperadoEm, setRascunhoRecuperadoEm] = useState<number | null>(null);
  const snapshotRascunho = useMemo(() => ({
    editingId, numeroFicha, statusFicha, mecanicoNome, mecanicoMatricula, equipe, supervisor, modulo,
    frenteTrabalho, dataJornada, horaInicioJornada, horaFimJornada, draftAtividade, observacoes,
    naTelaForm: activeTab === "form"
  }), [editingId, numeroFicha, statusFicha, mecanicoNome, mecanicoMatricula, equipe, supervisor, modulo,
    frenteTrabalho, dataJornada, horaInicioJornada, horaFimJornada, draftAtividade, observacoes, activeTab]);
  useRascunhoAutomatico(chaveRascunho, snapshotRascunho, rascunhoPronto);

  // Formulário novo (sem jornada aberta): já vem com o supervisor e o turno fixados.
  useEffect(() => {
    if (!rascunhoPronto || editingId) return;
    const p = lerPadraoJornada();
    if (p.supervisor) setSupervisor(s => s || p.supervisor!);
    if (p.equipe) setEquipe(e => e || p.equipe!);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rascunhoPronto, editingId]);
  const escolherSupervisor = (v: string) => {
    setSupervisor(v);
    if (v) gravarPadraoJornada({ supervisor: v });
  };
  const escolherEquipe = (v: string) => {
    setEquipe(v);
    if (v) gravarPadraoJornada({ equipe: v });
  };

  useEffect(() => {
    if (!chaveRascunho || rascunhoPronto) return;
    const r = lerRascunho<typeof snapshotRascunho>(chaveRascunho);
    const d = r?.dados;
    const temConteudo = !!d && (atividadeTemConteudo(d.draftAtividade) || !!d.editingId || !!d.observacoes || !!d.equipe ||
      !!d.supervisor || !!d.modulo || !!d.frenteTrabalho || !!d.mecanicoMatricula);
    // Jornada que já foi finalizada (neste ou em outro aparelho) não é reaberta pelo rascunho.
    const fichaFinalizada = !!d?.editingId && fichas.some(f => f.id === d.editingId && f.status === "Finalizado");
    if (r && d && temConteudo && (d.naTelaForm || atividadeTemConteudo(d.draftAtividade)) && !fichaFinalizada) {
      setEditingId(d.editingId);
      setNumeroFicha(d.numeroFicha);
      setStatusFicha(d.statusFicha);
      if (d.mecanicoNome) setMecanicoNome(d.mecanicoNome);
      setMecanicoMatricula(d.mecanicoMatricula || "");
      setEquipe(d.equipe || "");
      setSupervisor(d.supervisor || "");
      setModulo(d.modulo || "");
      setFrenteTrabalho(d.frenteTrabalho || "");
      setDataJornada(d.dataJornada || hojeStr());
      setHoraInicioJornada(d.horaInicioJornada || "08:00");
      setHoraFimJornada(d.horaFimJornada || "18:18");
      setDraftAtividade(d.draftAtividade || null);
      setObservacoes(d.observacoes || "");
      autoLoadedRef.current = true; // não deixa a retomada automática sobrescrever o rascunho
      setActiveTab("form");
      setRascunhoRecuperadoEm(r.salvoEm);
    }
    setRascunhoPronto(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chaveRascunho]);

  // Filtro estrito para exibir apenas placas de Veículos Pesados Ativos ordenados alfabeticamente
  const equipamentosPesadosAtivos = useMemo(() => {
    return (equipamentos || [])
      .filter((e: any) => {
        if (!e || e.deleted_at) return false;
        const cat = (e.categoria || "PESADA").toString().toUpperCase();
        const isPesada = cat === "PESADA" || cat === "FROTA PESADA" || cat.includes("PESADA");
        const st = (e.status || "ATIVO").toString().toUpperCase();
        const isAtivo = st !== "INATIVO" && st !== "BAIXADO" && st !== "DESATIVADO";
        return isPesada && isAtivo;
      })
      .sort((a: any, b: any) => (a.placa || "").localeCompare(b.placa || ""));
  }, [equipamentos]);

  const placaOptions: Option[] = useMemo(
    () => equipamentosPesadosAtivos.map((eq: any) => ({ value: eq.placa, label: eq.placa })),
    [equipamentosPesadosAtivos]
  );

  // Ao escolher o colaborador, a matrícula vem do cadastro (Base de Frotas).
  const matriculaDoColaborador = (nome: string): string => {
    const alvo = String(nome || "").trim().toUpperCase();
    if (!alvo) return "";
    const c = (colaboradores || []).find((c: any) => String(c.nome || "").trim().toUpperCase() === alvo);
    return c?.matricula ? String(c.matricula) : "";
  };

  const selecionarColaborador = (nome: string) => {
    setMecanicoNome(nome);
    setMecanicoMatricula(matriculaDoColaborador(nome));
  };

  // Nome preenchido sem passar pelo seletor (perfil logado, lista carregada depois):
  // completa a matrícula só se ela ainda estiver vazia.
  useEffect(() => {
    if (mecanicoMatricula) return;
    const m = matriculaDoColaborador(mecanicoNome);
    if (m) setMecanicoMatricula(m);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mecanicoNome, colaboradores]);

  const colaboradorOptions: Option[] = useMemo(() => {
    const mecanicos = (colaboradores || []).filter((c: any) => ehMecanicoAtivo(c));
    const base = mecanicos.length > 0 ? mecanicos : (colaboradores || []);
    return base
      .map((c: any) => ({ value: c.nome, label: c.nome }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [colaboradores]);

  const catalogoPorCategoria = (categoriaBusca: string): Option[] =>
    (catalogos || [])
      .filter((c: any) => c.categoria === categoriaBusca)
      .sort((a: any, b: any) => (a.ordem ?? 0) - (b.ordem ?? 0))
      .map((c: any) => ({ value: c.valor, label: c.valor }));

  const supervisorOptions = useMemo(() => catalogoPorCategoria("supervisor"), [catalogos]);
  const equipeOptions = useMemo(() => catalogoPorCategoria("equipe_turno"), [catalogos]);
  const moduloOptions = useMemo(() => catalogoPorCategoria("modulo"), [catalogos]);
  const frenteTrabalhoOptions = useMemo(() => catalogoPorCategoria("frente_trabalho"), [catalogos]);
  const tipoManutencaoOptions = useMemo(() => catalogoPorCategoria("tipo_manutencao"), [catalogos]);

  // Catálogo de apontamentos (o que o colaborador está fazendo) — ordenado pelo código,
  // o que já agrupa naturalmente Improdutivo (1xx) antes de Produtivo (2xx).
  const apontamentoOptions: Option[] = useMemo(() => {
    return (apontamentosCatalogo || [])
      .slice()
      .sort((a: any, b: any) => String(a.codigo).localeCompare(String(b.codigo)))
      .map((c: any) => ({
        value: c.codigo,
        label: `${c.produtivo ? "🟢 Produtivo" : "🟠 Improdutivo"} · ${c.codigo} · ${c.descricao}`
      }));
  }, [apontamentosCatalogo]);

  // Seleção automática do nome do colaborador a partir do perfil logado
  useEffect(() => {
    const profNome = (profile as any)?.nome || (profile as any)?.full_name;
    if (profNome && !mecanicoNome) {
      setMecanicoNome(profNome);
    }
  }, [profile]);

  // Atividades já registradas (persistidas) da jornada aberta no formulário, em ordem cronológica
  const apontamentosDaJornada = useMemo(() => {
    if (!editingId) return [];
    return apontamentos
      .filter(a => a.jornada_id === editingId)
      .sort((a, b) => (a.hora_inicio || "").localeCompare(b.hora_inicio || ""));
  }, [apontamentos, editingId]);

  // Atividade já registrada que ocupa o mesmo horário do rascunho em edição — bloqueia o
  // registro enquanto existir, já que o colaborador não pode estar em duas atividades ao
  // mesmo tempo.
  const conflitoDraft = useMemo(() => {
    if (!draftAtividade?.hora_inicio) return null;
    return apontamentosDaJornada.find(a =>
      a.id !== draftAtividade.id && atividadesSeSobrepoem(draftAtividade, a, horaInicioJornada, horaFimJornada)
    ) || null;
  }, [draftAtividade, apontamentosDaJornada, horaInicioJornada, horaFimJornada]);
  // Validação dos horários do rascunho (erro bloqueia; aviso só alerta, ex.: hora extra).
  const validacaoDraft = useMemo(
    () => draftAtividade
      ? validarHorarioAtividade({ inicio: draftAtividade.hora_inicio, fim: draftAtividade.hora_fim, jornadaInicio: horaInicioJornada, jornadaFim: horaFimJornada })
      : {},
    [draftAtividade?.hora_inicio, draftAtividade?.hora_fim, horaInicioJornada, horaFimJornada]
  ) as { erro?: string; aviso?: string };
  const duracaoDraftMin = draftAtividade ? duracaoAtividadeMin(draftAtividade.hora_inicio, draftAtividade.hora_fim) : null;

  const tempoTotalHorasCalculado = useMemo(() => somarMinutos(apontamentosDaJornada), [apontamentosDaJornada]);
  const tempoProdutivoCalculado = useMemo(
    () => somarMinutos(apontamentosDaJornada.filter(a => a.produtivo ?? isAtividadeProdutiva(a.tipo_atividade))),
    [apontamentosDaJornada]
  );
  const tempoOciosoCalculado = useMemo(
    () => Number((tempoTotalHorasCalculado - tempoProdutivoCalculado).toFixed(2)),
    [tempoTotalHorasCalculado, tempoProdutivoCalculado]
  );

  // Relógio da tela (1 min): o alerta de período sem apontamento acompanha a hora atual.
  const [agoraTick, setAgoraTick] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setAgoraTick(Date.now()), 60000);
    return () => clearInterval(t);
  }, []);
  // Períodos da jornada sem atividade, só até agora (quem está no meio do turno não recebe
  // alerta de horário que ainda não chegou). Usado no resumo do topo.
  const lacunasAteAgora: Lacuna[] = useMemo(
    () => calcularLacunas({ jornadaInicio: horaInicioJornada, jornadaFim: horaFimJornada, dataJornada, atividades: apontamentosDaJornada, agora: new Date(agoraTick) }),
    [horaInicioJornada, horaFimJornada, dataJornada, apontamentosDaJornada, agoraTick]
  );
  // Na finalização vale a jornada inteira (quem fecha antes do fim precisa justificar o resto).
  const lacunasJornadaInteira: Lacuna[] = useMemo(
    () => calcularLacunas({ jornadaInicio: horaInicioJornada, jornadaFim: horaFimJornada, dataJornada: null, atividades: apontamentosDaJornada }),
    [horaInicioJornada, horaFimJornada, apontamentosDaJornada]
  );
  const minutosSemApontamento = lacunasAteAgora.reduce((acc, l) => acc + l.minutos, 0);
  const atividadesEmAndamento = useMemo(() => apontamentosDaJornada.filter(a => !a.hora_fim), [apontamentosDaJornada]);
  const janelaPrevista = janelaJornada(horaInicioJornada, horaFimJornada);
  const jornadaPrevistaMin = janelaPrevista ? janelaPrevista.fim - janelaPrevista.ini : 0;

  // Uma jornada finalizada só pode ser editada por admin (reabrir explicitamente)
  const canEdit = !editingId || statusFicha !== "Finalizado" || isAdmin;

  // Só aloca o id/data de criação — não grava nada. Usado tanto por quem já tem jornada
  // aberta (reaproveita) quanto para saber com qual id a próxima gravação vai trabalhar.
  const allocateJornadaId = (): { id: string; created_at: string } => {
    if (editingId) {
      const existente = fichas.find(f => f.id === editingId);
      return { id: editingId, created_at: existente?.created_at || getCurrentLocalDatetime() };
    }
    return { id: gerarId(), created_at: getCurrentLocalDatetime() };
  };

  // Garante que a jornada já existe gravada (local + fila de sync + melhor esforço online)
  // antes de um apontamento poder referenciá-la — essencial pra ordem de sincronização
  // funcionar quando o colaborador começa direto apontando uma atividade, sem antes
  // clicar em "Salvar Rascunho".
  // Uma ficha por colaborador por dia: antes de criar uma ficha nova, procura a que já existe
  // (mesmo nome ou matrícula, mesma data) — inclusive a gerada pela Ordem de Serviço. A aberta
  // tem prioridade sobre a finalizada.
  const fichaDoDiaExistente = (): FichaMaoObraItem | undefined => {
    const nome = mecanicoNome.trim().toUpperCase();
    const matr = String(mecanicoMatricula || "").trim();
    if (!nome || !dataJornada) return undefined;
    return fichas
      .filter(f =>
        f.id !== editingId &&
        (f.data_jornada || f.created_at?.split("T")[0]) === dataJornada &&
        ((matr && String(f.mecanico_matricula || "").trim() === matr) || String(f.mecanico_nome || "").trim().toUpperCase() === nome))
      .sort((a, b) => (a.status === "Finalizado" ? 1 : 0) - (b.status === "Finalizado" ? 1 : 0))[0];
  };
  const fichaExistenteAviso = !editingId ? fichaDoDiaExistente() : undefined;
  const dataBR = (d: string) => d ? d.split("-").reverse().join("/") : "";
  // Abre a ficha do dia que já existe no lugar de criar outra. Devolve false se ela está
  // finalizada e o usuário não pode lançar nela (só a gestão reabre).
  const usarFichaExistente = (ex: FichaMaoObraItem): boolean => {
    handleEditFicha(ex, { navigate: false });
    if (ex.status === "Finalizado" && !veTodos) {
      toast.show(`${ex.mecanico_nome} já tem a ficha ${ex.numero_ficha} de ${dataBR(dataJornada)} finalizada. Para lançar mais, peça à gestão para reabrir.`, "error");
      return false;
    }
    toast.show(`Já existe a ficha ${ex.numero_ficha} de ${dataBR(dataJornada)}. Os lançamentos continuam nela.`, "info");
    return true;
  };

  const ensureJornadaPersisted = async (): Promise<{ id: string; created_at: string }> => {
    if (editingId) {
      const existente = fichas.find(f => f.id === editingId);
      return { id: editingId, created_at: existente?.created_at || getCurrentLocalDatetime() };
    }
    const exDia = fichaDoDiaExistente();
    if (exDia) {
      if (!usarFichaExistente(exDia)) throw new Error(`ficha ${exDia.numero_ficha} finalizada`);
      return { id: exDia.id, created_at: exDia.created_at || getCurrentLocalDatetime() };
    }

    const novoId = gerarId();
    const createdAt = getCurrentLocalDatetime();
    const novaFicha: FichaMaoObraItem = {
      id: novoId,
      numero_ficha: numeroFicha,
      mecanico_nome: mecanicoNome,
      mecanico_matricula: mecanicoMatricula,
      equipe,
      supervisor,
      modulo,
      frente_trabalho: frenteTrabalho,
      data_jornada: dataJornada,
      hora_inicio_jornada: horaInicioJornada,
      hora_fim_jornada: horaFimJornada,
      tempo_total_horas: 0,
      tempo_produtivo_horas: 0,
      tempo_ocioso_horas: 0,
      observacoes,
      status: "Em andamento",
      created_at: createdAt,
      updated_at: createdAt,
      // Dono da jornada já no aparelho: offline ela aparece em "Meus apontamentos" antes de sincronizar.
      created_by: user?.id
    } as FichaMaoObraItem;

    const localRecord = { ...novaFicha, _isPendingSync: true };
    await localDb.put("fichas_mao_obra", localRecord);
    setFichas(prev => [localRecord, ...prev]);
    await localDb.addToQueue("ficha_mao_obra", "create", novaFicha);
    window.dispatchEvent(new CustomEvent("offline-db-updated-sync_queue"));

    if (isOnline) {
      try {
        const res = await salvarFichaMaoObra(novaFicha);
        if (res?.data) {
          await localDb.put("fichas_mao_obra", res.data);
          setFichas(prev => [res.data, ...prev.filter((f: any) => f.id !== res.data.id)]);
        }
      } catch (err) {
        console.warn("[Mão de Obra] Falha ao criar jornada online (mantido em fila offline):", err);
      }
    }

    setEditingId(novoId);
    return { id: novoId, created_at: createdAt };
  };

  const resetForm = () => {
    apagarRascunho(chaveRascunho);
    setEditingId(null);
    setNumeroFicha(gerarNumeroFicha());
    setStatusFicha("Em andamento");
    setDataJornada(hojeStr());
    setHoraInicioJornada("08:00");
    setHoraFimJornada("18:18");
    setDraftAtividade(null);
    setObservacoes("");
    // Módulo/frente agora são de cada atividade: jornada nova não herda o da anterior.
    setModulo("");
    setFrenteTrabalho("");
  };

  // Salvar cabeçalho da Jornada (Offline-First)
  const salvandoFichaRef = useRef(false);
  const handleSaveFicha = async (finalizar = false, extras: Partial<FichaMaoObraItem> = {}): Promise<boolean> => {
    if (salvandoFichaRef.current) return false;
    if (!mecanicoNome.trim()) {
      toast.show("Preencha o Nome do Colaborador.", "error");
      return false;
    }
    if (dadosFaltando.length > 0) {
      toast.show(`Preencha os dados da jornada: ${dadosFaltando.join(", ")}.`, "error");
      setDadosAbertos(true);
      return false;
    }
    if (finalizar && apontamentosDaJornada.length === 0) {
      toast.show("Adicione ao menos uma atividade antes de finalizar a jornada.", "error");
      return false;
    }

    if (!editingId) {
      const exDia = fichaDoDiaExistente();
      if (exDia) {
        usarFichaExistente(exDia);
        return false;
      }
    }

    const { id: jornadaId, created_at } = allocateJornadaId();
    const nextStatus = finalizar ? "Finalizado" : "Em andamento";

    const updatedFicha: FichaMaoObraItem = {
      id: jornadaId,
      numero_ficha: numeroFicha,
      mecanico_nome: mecanicoNome,
      mecanico_matricula: mecanicoMatricula,
      equipe,
      supervisor,
      modulo,
      frente_trabalho: frenteTrabalho,
      data_jornada: dataJornada,
      hora_inicio_jornada: horaInicioJornada,
      hora_fim_jornada: horaFimJornada,
      tempo_total_horas: tempoTotalHorasCalculado,
      tempo_produtivo_horas: tempoProdutivoCalculado,
      tempo_ocioso_horas: tempoOciosoCalculado,
      observacoes,
      status: nextStatus,
      created_at,
      updated_at: getCurrentLocalDatetime(),
      // Mantém quem lançou (editar/fechar não troca o dono da jornada).
      created_by: (fichas.find(f => f.id === jornadaId) as any)?.created_by || user?.id,
      ...extras
    } as FichaMaoObraItem;

    salvandoFichaRef.current = true;
    try {
      if (!editingId) setEditingId(jornadaId);

      const localRecord = { ...updatedFicha, _isPendingSync: true };
      await localDb.put("fichas_mao_obra", localRecord);
      setFichas(prev => [localRecord, ...prev.filter(f => f.id !== localRecord.id)]);

      await localDb.addToQueue("ficha_mao_obra", "update", updatedFicha);
      window.dispatchEvent(new CustomEvent("offline-db-updated-sync_queue"));

      if (isOnline) {
        try {
          const res = await salvarFichaMaoObra(updatedFicha);
          if (res && res.error) {
            console.warn("[Mão de Obra] Aviso de sincronização no Supabase (salvo localmente):", res.error);
          } else if (res && res.data) {
            const serverItem = res.data;
            await localDb.put("fichas_mao_obra", serverItem);
            setFichas(prev => [serverItem, ...prev.filter(f => f.id !== serverItem.id)]);
          }
        } catch (onlineErr) {
          console.warn("[Mão de Obra] Falha ao enviar para o Supabase (mantido em fila offline):", onlineErr);
        }
      }

      setStatusFicha(nextStatus);
      toast.show(finalizar ? "Apontamento fechado com sucesso!" : "Rascunho salvo!", "success");

      if (finalizar) {
        setSelectedFichaForPDF(updatedFicha);
        resetForm();
      }
      return true;
    } catch (err: any) {
      console.error("Erro no armazenamento local da ficha:", err);
      toast.show(`Erro ao gravar dados no dispositivo: ${err?.message || String(err)}`, "error");
      return false;
    } finally {
      salvandoFichaRef.current = false;
    }
  };

  // Carregar Jornada para Edição / Visualização / Continuidade. `navigate: false` só
  // preenche os dados sem tirar o usuário da tela de menu (usado na retomada automática).
  const handleEditFicha = (f: FichaMaoObraItem, options?: { navigate?: boolean }) => {
    setEditingId(f.id);
    setNumeroFicha(f.numero_ficha);
    setStatusFicha((f.status as any) || "Em andamento");
    setMecanicoNome(f.mecanico_nome);
    setMecanicoMatricula(f.mecanico_matricula || "");
    setEquipe(f.equipe || "");
    setSupervisor(f.supervisor || "");
    setModulo(f.modulo || "");
    setFrenteTrabalho(f.frente_trabalho || "");
    setDataJornada(f.data_jornada || f.created_at?.split("T")[0] || hojeStr());
    setHoraInicioJornada(f.hora_inicio_jornada || "08:00");
    setHoraFimJornada(f.hora_fim_jornada || "18:18");
    setDraftAtividade(null);
    setObservacoes(f.observacoes || "");
    if (options?.navigate !== false) setActiveTab("form");
  };

  // Segurança de exibição: mecânicos e motoristas só veem as próprias fichas no histórico
  // — só o admin acompanha o que todo mundo lançou. Prioriza created_by (id do usuário
  // autenticado) por ser confiável; cai pro nome só em fichas antigas sem esse campo
  // preenchido. Calculado à parte dos filtros de busca (placa/categoria/data) pra também
  // poder alimentar o contador do card de menu sem herdar um filtro de busca esquecido.
  const meuNomeNormalizado = (profile?.full_name || "").trim().toLowerCase();
  const fichasVisiveis = useMemo(() => {
    if (veTodos) return fichas;
    return fichas.filter(f => {
      const donoId = (f as any).created_by;
      return donoId
        ? donoId === user?.id
        : (f.mecanico_nome || "").trim().toLowerCase() === meuNomeNormalizado;
    });
  }, [fichas, veTodos, user?.id, meuNomeNormalizado]);

  const qtdAbertos = useMemo(() => fichasVisiveis.filter(f => f.status !== "Finalizado").length, [fichasVisiveis]);
  const qtdFechados = fichasVisiveis.length - qtdAbertos;

  // Retoma automaticamente a jornada de hoje já aberta pelo colaborador (mesmo nome + mesma
  // data), caso exista — permite dar continuidade aos apontamentos do dia em outra sessão/
  // aparelho sem duplicar a jornada. Só carrega os dados em segundo plano: quem decide
  // entrar no formulário é o usuário, clicando no card — a tela inicial continua sendo
  // sempre o menu de cards.
  useEffect(() => {
    if (autoLoadedRef.current) return;
    if (!mecanicoNome || fichas.length === 0) return;
    const todayStr = hojeStr();
    const aberta = fichasVisiveis.find(f =>
      f.status === "Em andamento" &&
      f.mecanico_nome === mecanicoNome &&
      (f.data_jornada || f.created_at?.split("T")[0]) === todayStr
    );
    if (aberta) {
      handleEditFicha(aberta, { navigate: false });
    }
    autoLoadedRef.current = true;
  }, [fichasVisiveis, mecanicoNome]);

  // ─── Etapa 1 (dados da jornada): recolhe sozinha quando tudo foi preenchido ───
  // Todos os dados da jornada são obrigatórios (só "Observações gerais" é livre).
  const dadosFaltando = ([
    ["Nome do Colaborador", mecanicoNome], ["Matrícula", mecanicoMatricula], ["Equipe / Turno", equipe],
    ["Supervisor", supervisor], ["Data", dataJornada],
    ["Início da Jornada", horaInicioJornada], ["Fim da Jornada", horaFimJornada],
  ] as [string, unknown][]).filter(([, v]) => String(v || "").trim() === "").map(([rot]) => rot);
  const dadosCompletos = dadosFaltando.length === 0;
  const [dadosAbertos, setDadosAbertos] = useState(true);
  const dadosCompletosAntes = useRef(false);
  useEffect(() => {
    if (dadosCompletos && !dadosCompletosAntes.current) {
      setDadosAbertos(false);
      // Dados completos: recolhe e já leva o colaborador para a etapa 2 (apontar atividade).
      rolarParaEtapa2.current = true;
    }
    if (!dadosCompletos) setDadosAbertos(true);
    dadosCompletosAntes.current = dadosCompletos;
  }, [dadosCompletos]);
  // A etapa 2 pode ainda não estar na tela no instante em que os dados recolhem
  // (o formulário de atividade é criado logo depois); rola assim que ela existir.
  const rolarParaEtapa2 = useRef(false);
  useEffect(() => {
    if (!rolarParaEtapa2.current || dadosAbertos) return;
    const t = setTimeout(() => {
      const alvo = document.getElementById("apontar-atividade");
      if (!alvo) return;
      rolarParaEtapa2.current = false;
      alvo.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 120);
    return () => clearTimeout(t);
  }, [dadosAbertos, draftAtividade?.id]);
  const dataJornadaBR = dataJornada ? dataJornada.split("-").reverse().join("/") : "";

  // ─── Apontar atividade dentro do próprio formulário (rolagem única) ───
  // Sem atividade em edição, já fica uma em branco aberta, pronta pra preencher.
  // O horário inicial já vem sugerido: término da última atividade (ou início da jornada).
  const atividadeEmBranco = (): AtividadeJornada => {
    const sugerido = sugerirProximoInicio(apontamentosDaJornada, horaInicioJornada, horaFimJornada);
    // Módulo/frente vêm da última atividade lançada (normalmente o colaborador segue no
    // mesmo local); "fora do módulo" não é repetido, cada saída é descrita na hora.
    const ultima = [...apontamentosDaJornada]
      .sort((a, b) => (a.hora_inicio || "").localeCompare(b.hora_inicio || ""))
      .pop();
    const herdaLocal = !!ultima && !ultima.fora_modulo && !!ultima.modulo;
    return {
      modulo: herdaLocal ? ultima!.modulo : "",
      frente_trabalho: herdaLocal ? (ultima!.frente_trabalho || "") : "",
      fora_modulo: false,
      obs_fora_modulo: "",
      id: gerarId(),
      tipo_atividade: "",
      tipo_manutencao: "",
      apontamento_codigo: "",
      produtivo: false,
      placa: "",
      descricao: "",
      hora_inicio: sugerido,
      hora_fim: "",
      tempo_gasto: "",
      _inicioSugerido: sugerido
    } as AtividadeJornada;
  };
  useEffect(() => {
    if (activeTab === "form" && rascunhoPronto && mecanicoNome.trim() && canEdit && !draftAtividade) {
      setDraftAtividade(atividadeEmBranco());
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, rascunhoPronto, mecanicoNome, canEdit, draftAtividade]);

  const editandoAtividadeExistente = !!draftAtividade && apontamentos.some(a => a.id === draftAtividade.id);

  // Seção "Registrar atividade" abre/fecha ao toque. Automático (null): aberta quando a
  // jornada ainda não tem atividade, quando há algo preenchido ou numa edição; fechada
  // depois de registrar, pra não ficar no caminho de quem só quer finalizar.
  const [registrarAbertoManual, setRegistrarAbertoManual] = useState<boolean | null>(null);
  const draftComConteudo = !!draftAtividade && atividadeTemConteudo(draftAtividade);
  const registrarAberto = registrarAbertoManual ?? (editandoAtividadeExistente || draftComConteudo || apontamentosDaJornada.length === 0);
  useEffect(() => { setRegistrarAbertoManual(null); }, [editingId]);
  // Descarta só o rascunho da atividade ainda não registrada (nada gravado é apagado).
  const handleLimparDraft = () => setDraftAtividade(atividadeEmBranco());

  // Produtivo / Improdutivo: o colaborador escolhe o grupo e aí aparecem as descrições dele.
  const [grupoApontamento, setGrupoApontamento] = useState<"PRODUTIVO" | "IMPRODUTIVO" | null>(null);
  // Depois de escolher a descrição, a lista recolhe e fica só o card do que foi escolhido.
  const [listaApontamentoAberta, setListaApontamentoAberta] = useState(true);
  useEffect(() => {
    setGrupoApontamento(null);
    setListaApontamentoAberta(!draftAtividade?.apontamento_codigo);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftAtividade?.id]);
  const grupoAtivo: "PRODUTIVO" | "IMPRODUTIVO" | null = grupoApontamento
    ?? (draftAtividade?.apontamento_codigo ? (draftAtividade.produtivo ? "PRODUTIVO" : "IMPRODUTIVO") : null);
  const apontamentosDoGrupo = useMemo(() => {
    if (!grupoAtivo) return [];
    return (apontamentosCatalogo || [])
      .filter((c: any) => !!c.produtivo === (grupoAtivo === "PRODUTIVO"))
      .slice()
      .sort((a: any, b: any) => String(a.codigo).localeCompare(String(b.codigo)));
  }, [apontamentosCatalogo, grupoAtivo]);
  const escolherGrupoApontamento = (g: "PRODUTIVO" | "IMPRODUTIVO") => {
    setGrupoApontamento(g);
    setListaApontamentoAberta(true);
    setDraftAtividade(prev => {
      if (!prev || !prev.apontamento_codigo || !!prev.produtivo === (g === "PRODUTIVO")) return prev;
      return { ...prev, apontamento_codigo: "", tipo_atividade: "", produtivo: g === "PRODUTIVO" };
    });
  };

  // ─── Atividades: apontar, editar, remover (cada uma é sua própria linha no banco) ───

  const handleNovaAtividade = () => {
    if (!mecanicoNome.trim()) {
      toast.show("Preencha o Nome do Colaborador antes de apontar atividades.", "error");
      return;
    }
    setDraftAtividade({
      id: gerarId(),
      tipo_atividade: "",
      tipo_manutencao: "",
      apontamento_codigo: "",
      produtivo: false,
      placa: "",
      descricao: "",
      hora_inicio: "",
      hora_fim: "",
      tempo_gasto: ""
    });
  };

  const handleEditarAtividade = (atv: AtividadeJornada) => {
    // O banco não guarda "tempo_gasto" (texto HH:MM): recalcula pelos horários, senão a
    // edição sem mexer nos horários gravava 0 minutos.
    setDraftAtividade({ ...atv, tempo_gasto: calcTempoGasto(atv.hora_inicio || "", atv.hora_fim || "") });
    setRegistrarAbertoManual(true);
    setTimeout(() => document.getElementById("apontar-atividade")?.scrollIntoView({ behavior: "smooth", block: "start" }), 60);
  };

  const handleCancelarDraft = () => setDraftAtividade(null);

  // Módulo / Frente da atividade. "Atividade fora do módulo" (nos dois campos) dispensa a
  // frente e abre a descrição manual; escolher um módulo de novo volta ao normal.
  const escolherLocalAtividade = (campo: "modulo" | "frente_trabalho", v: string) => {
    setDraftAtividade(prev => {
      if (!prev) return prev;
      if (v === FORA_MODULO) return { ...prev, fora_modulo: true, modulo: "", frente_trabalho: "" };
      return { ...prev, fora_modulo: false, [campo]: v };
    });
  };

  const updateDraftCampo = (
    field: "tipo_manutencao" | "placa" | "descricao" | "hora_inicio" | "hora_fim",
    value: string
  ) => {
    setDraftAtividade(prev => {
      if (!prev) return prev;
      const updated = { ...prev, [field]: value };
      if (field === "hora_inicio" || field === "hora_fim") {
        updated.tempo_gasto = calcTempoGasto(
          field === "hora_inicio" ? value : (prev.hora_inicio || ""),
          field === "hora_fim" ? value : (prev.hora_fim || "")
        );
        updated.tempo_gasto_minutos = tempoGastoParaMinutos(updated.tempo_gasto);
      }
      return updated;
    });
  };

  // Selecionar o apontamento (o que está sendo feito) já define de uma vez a descrição
  // e se é produtivo ou improdutivo, direto do catálogo — não depende mais de tentar
  // adivinhar por texto.
  const handleSelecionarApontamento = (codigo: string) => {
    const item = (apontamentosCatalogo || []).find((c: any) => c.codigo === codigo);
    setDraftAtividade(prev => {
      if (!prev) return prev;
      return {
        ...prev,
        apontamento_codigo: codigo,
        tipo_atividade: item?.descricao || "",
        produtivo: item?.produtivo ?? false
      };
    });
    setListaApontamentoAberta(false);
  };

  // Confirma e grava UMA atividade imediatamente (não espera o "Salvar" geral da jornada) —
  // é isso que torna seguro vários colaboradores apontando ao mesmo tempo em celulares
  // diferentes: cada apontamento é sua própria gravação, nunca sobrescreve a lista inteira.
  // Trava síncrona contra duplo toque (o estado "salvando" só vale no próximo render).
  const registrandoRef = useRef(false);
  const handleRegistrarAtividade = async () => {
    if (!draftAtividade || registrandoRef.current) return;
    if (!draftAtividade.apontamento_codigo) {
      toast.show("Escolha o tipo (Produtivo ou Improdutivo) e a descrição da atividade.", "error");
      return;
    }
    if (!(draftAtividade.descricao || "").trim()) {
      toast.show("Preencha a observação da atividade.", "error");
      return;
    }
    if (draftAtividade.fora_modulo) {
      if (!(draftAtividade.obs_fora_modulo || "").trim()) {
        toast.show("Descreva a atividade fora do módulo.", "error");
        return;
      }
    } else if (!(draftAtividade.modulo || "").trim() || !(draftAtividade.frente_trabalho || "").trim()) {
      toast.show("Informe o Módulo e a Frente de Trabalho da atividade (ou marque Atividade fora do módulo).", "error");
      return;
    }
    if (dadosFaltando.length > 0) {
      toast.show(`Preencha os dados da jornada antes de registrar: ${dadosFaltando.join(", ")}.`, "error");
      setDadosAbertos(true);
      return;
    }
    const validacao = validarHorarioAtividade({
      inicio: draftAtividade.hora_inicio, fim: draftAtividade.hora_fim,
      jornadaInicio: horaInicioJornada, jornadaFim: horaFimJornada
    });
    if (validacao.erro) {
      toast.show(validacao.erro, "error");
      return;
    }
    if (conflitoDraft) {
      toast.show(`Esse horário sobrepõe "${conflitoDraft.tipo_atividade}" (${conflitoDraft.hora_inicio} → ${conflitoDraft.hora_fim || "em andamento"}).`, "error");
      return;
    }
    const duplicada = apontamentosDaJornada.find(a =>
      a.id !== draftAtividade.id &&
      a.apontamento_codigo === draftAtividade.apontamento_codigo &&
      (a.hora_inicio || "") === (draftAtividade.hora_inicio || "") &&
      (a.hora_fim || "") === (draftAtividade.hora_fim || "")
    );
    if (duplicada) {
      toast.show("Essa atividade já está registrada com os mesmos horários.", "error");
      return;
    }

    registrandoRef.current = true;
    setSavingAtividade(true);
    try {
      const { id: jornadaId } = await ensureJornadaPersisted();
      const isUpdate = apontamentos.some(a => a.id === draftAtividade.id);

      const payload: AtividadeJornada = {
        id: draftAtividade.id,
        jornada_id: jornadaId,
        tipo_atividade: draftAtividade.tipo_atividade,
        tipo_manutencao: draftAtividade.tipo_manutencao || undefined,
        apontamento_codigo: draftAtividade.apontamento_codigo || undefined,
        placa: draftAtividade.placa || undefined,
        descricao: draftAtividade.descricao || "",
        hora_inicio: draftAtividade.hora_inicio || "",
        hora_fim: draftAtividade.hora_fim || "",
        tempo_gasto: calcTempoGasto(draftAtividade.hora_inicio || "", draftAtividade.hora_fim || ""),
        produtivo: draftAtividade.produtivo ?? isAtividadeProdutiva(draftAtividade.tipo_atividade),
        tempo_gasto_minutos: tempoGastoParaMinutos(calcTempoGasto(draftAtividade.hora_inicio || "", draftAtividade.hora_fim || "")),
        fora_modulo: !!draftAtividade.fora_modulo,
        modulo: draftAtividade.fora_modulo ? null : (draftAtividade.modulo || "").trim(),
        frente_trabalho: draftAtividade.fora_modulo ? null : (draftAtividade.frente_trabalho || "").trim(),
        obs_fora_modulo: draftAtividade.fora_modulo ? (draftAtividade.obs_fora_modulo || "").trim() : null,
        // Apontamento feito pela OS continua ligado a ela depois de editado aqui.
        ...(draftAtividade.os_id ? { os_id: draftAtividade.os_id, numero_os: draftAtividade.numero_os } : {})
      };

      const localRecord = { ...payload, _isPendingSync: true };
      await localDb.put("apontamentos_mao_obra", localRecord);
      setApontamentos(prev => [localRecord, ...prev.filter(a => a.id !== localRecord.id)]);

      await localDb.addToQueue("apontamento_mao_obra", isUpdate ? "update" : "create", payload);
      window.dispatchEvent(new CustomEvent("offline-db-updated-sync_queue"));

      let recusadaPeloServidor: string | null = null;
      if (isOnline) {
        try {
          const res = await salvarApontamento(payload);
          if (res && res.error) {
            console.warn("[Mão de Obra] Aviso ao sincronizar apontamento:", res.error);
            // Continua na fila (fica visível em Sincronização), mas o mecânico é avisado em vez
            // de ver "registrada" num lançamento que o servidor recusou.
            if (!ehErroTemporario(res.error)) recusadaPeloServidor = res.error;
          } else if (res && res.data) {
            await localDb.put("apontamentos_mao_obra", res.data);
            setApontamentos(prev => [res.data, ...prev.filter((a: any) => a.id !== res.data.id)]);
          }
        } catch (err) {
          console.warn("[Mão de Obra] Falha ao enviar apontamento (mantido em fila offline):", err);
        }
      }

      // Formulário volta limpo; o próximo início já vem com o término desta atividade.
      setDraftAtividade(null);
      setRegistrarAbertoManual(null);
      if (recusadaPeloServidor) {
        toast.show("Atividade guardada no aparelho, mas o servidor recusou: " + recusadaPeloServidor + ". Confira em Sincronização.", "error");
      } else {
        toast.show(isUpdate ? "Atividade atualizada!" : "Atividade registrada!", "success");
      }
      setTimeout(() => document.getElementById("apontar-atividade")?.scrollIntoView({ behavior: "smooth", block: "start" }), 150);
    } catch (err: any) {
      toast.show(`Erro ao gravar a atividade no aparelho: ${err?.message || String(err)}`, "error");
    } finally {
      registrandoRef.current = false;
      setSavingAtividade(false);
    }
  };

  // ─── Finalização: conferência + identificação + assinatura ───
  const [finalizacaoEtapa, setFinalizacaoEtapa] = useState<0 | 1 | 2>(0);
  const [justificativaLacunas, setJustificativaLacunas] = useState("");
  const [matriculaAssinatura, setMatriculaAssinatura] = useState("");
  const [confirmaVeracidade, setConfirmaVeracidade] = useState(false);
  const [assinaturaImg, setAssinaturaImg] = useState("");
  const [finalizando, setFinalizando] = useState(false);
  const finalizarAoCarregar = useRef<string | null>(null);

  const abrirFinalizacao = () => {
    if (!dadosCompletos) {
      toast.show("Preencha todos os dados da jornada antes de finalizar.", "error");
      setDadosAbertos(true);
      return;
    }
    if (apontamentosDaJornada.length === 0) {
      toast.show("Registre ao menos uma atividade antes de finalizar o apontamento.", "error");
      return;
    }
    if (atividadesEmAndamento.length > 0) {
      toast.show("Informe o horário final de todas as atividades antes de finalizar.", "error");
      return;
    }
    if (draftAtividade && atividadeTemConteudo(draftAtividade)) {
      toast.show("Há uma atividade preenchida e ainda não registrada. Toque em Registrar ou em Limpar antes de finalizar.", "error");
      setRegistrarAbertoManual(true);
      document.getElementById("apontar-atividade")?.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    setJustificativaLacunas("");
    setMatriculaAssinatura(mecanicoMatricula);
    setConfirmaVeracidade(false);
    setAssinaturaImg("");
    setFinalizacaoEtapa(1);
  };

  // "Fechar apontamento" pela lista: abre a jornada e, assim que ela carrega, a conferência.
  useEffect(() => {
    if (!finalizarAoCarregar.current || finalizarAoCarregar.current !== editingId) return;
    finalizarAoCarregar.current = null;
    const t = setTimeout(() => abrirFinalizacao(), 200);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editingId, apontamentosDaJornada.length]);

  const confirmarFinalizacao = async () => {
    if (finalizando) return;
    if (lacunasJornadaInteira.length > 0 && justificativaLacunas.trim().length < 10) {
      toast.show("Justifique os períodos sem apontamento (mínimo 10 caracteres).", "error");
      setFinalizacaoEtapa(1);
      return;
    }
    if (!matriculaAssinatura.trim()) {
      toast.show("Informe a matrícula.", "error");
      return;
    }
    if (!confirmaVeracidade) {
      toast.show("Confirme que as informações estão corretas.", "error");
      return;
    }
    if (!assinaturaImg) {
      toast.show("Assine no quadro para finalizar.", "error");
      return;
    }
    setFinalizando(true);
    try {
      const assinatura = gravarAssinaturaJornada({
        nome: mecanicoNome,
        matricula: matriculaAssinatura.trim(),
        assinatura: assinaturaImg,
        assinado_em: new Date().toISOString(),
        ...(lacunasJornadaInteira.length > 0
          ? { justificativa_lacunas: justificativaLacunas.trim(), lacunas: lacunasJornadaInteira }
          : {})
      });
      setMecanicoMatricula(matriculaAssinatura.trim());
      const ok = await handleSaveFicha(true, { assinatura_mecanico: assinatura, mecanico_matricula: matriculaAssinatura.trim() } as Partial<FichaMaoObraItem>);
      if (ok) setFinalizacaoEtapa(0);
    } finally {
      setFinalizando(false);
    }
  };

  const handleExcluirAtividade = async (id: string) => {
    try {
      await localDb.delete("apontamentos_mao_obra", id);
      setApontamentos(prev => prev.filter(a => a.id !== id));
      await localDb.addToQueue("apontamento_mao_obra", "delete", { id });
      window.dispatchEvent(new CustomEvent("offline-db-updated-sync_queue"));
      if (isOnline) {
        const res = await excluirApontamento(id);
        if (res && "error" in res && res.error) {
          console.warn("[Mão de Obra] Aviso ao excluir apontamento:", res.error);
        }
      }
    } catch (err) {
      console.error("Erro ao excluir apontamento:", err);
    }
  };

  // Excluir Jornada
  const handleDeleteFicha = async (id: string) => {
    try {
      // Exclusão sempre registrada: online tenta na hora; se não der (ou sem internet), vai pra
      // fila. Antes, offline só apagava do aparelho e a jornada voltava na próxima atualização.
      let excluidaNoServidor = false;
      if (isOnline) {
        const res: any = await excluirFichaMaoObra(id).catch((e: any) => ({ error: e?.message || String(e) }));
        if (res && "error" in res && res.error) {
          if (!ehErroTemporario(res.error)) {
            toast.show("Não foi possível excluir a jornada: " + res.error, "error");
            return;
          }
        } else {
          excluidaNoServidor = true;
        }
      }
      await localDb.delete("fichas_mao_obra", id);
      setFichas(prev => prev.filter(f => f.id !== id));
      setApontamentos(prev => prev.filter(a => a.jornada_id !== id));
      if (!excluidaNoServidor) {
        await localDb.addToQueue("ficha_mao_obra", "delete", { id });
        window.dispatchEvent(new CustomEvent("offline-db-updated-sync_queue"));
      }
      toast.show(excluidaNoServidor ? "Jornada excluída." : "Jornada excluída (será enviada quando houver conexão).", "success");
    } catch (err) {
      console.error("Erro ao excluir ficha:", err);
    }
  };

  // Duplicar Jornada (como modelo para um novo dia — sem copiar as atividades já apontadas)
  const handleDuplicateFicha = async (id: string) => {
    try {
      if (isOnline) {
        const res = await duplicarFichaMaoObra(id);
        if (res.success && res.data) {
          await localDb.put("fichas_mao_obra", res.data);
          setFichas(prev => [res.data, ...prev]);
          toast.show("Jornada duplicada com sucesso!", "success");
        } else {
          toast.show("Não foi possível duplicar: " + ((res as any)?.error || "erro desconhecido"), "error");
        }
      } else {
        const target = fichas.find(f => f.id === id);
        if (target) {
          const dup: FichaMaoObraItem = {
            ...target,
            id: gerarId(),
            numero_ficha: gerarNumeroFicha(),
            data_jornada: hojeStr(),
            status: "Em andamento",
            created_at: getCurrentLocalDatetime(),
            tempo_total_horas: 0,
            tempo_produtivo_horas: 0,
            tempo_ocioso_horas: 0,
            assinatura_mecanico: null
          } as FichaMaoObraItem;
          (dup as any).created_by = user?.id;
          // Mesmo caminho da jornada nova: cópia local marcada como pendente + criação na fila.
          // Antes a cópia ficava só no aparelho e as atividades lançadas nela nunca subiam.
          await localDb.put("fichas_mao_obra", { ...dup, _isPendingSync: true });
          await localDb.addToQueue("ficha_mao_obra", "create", dup);
          window.dispatchEvent(new CustomEvent("offline-db-updated-sync_queue"));
          setFichas(prev => [{ ...dup, _isPendingSync: true } as any, ...prev]);
          toast.show("Jornada duplicada offline com sucesso!", "success");
        }
      }
    } catch (err) {
      console.error("Erro ao duplicar ficha:", err);
    }
  };

  // Reabrir Jornada finalizada (admin / gestão)
  const handleReabrirJornada = async (id: string) => {
    if (!isOnline) {
      toast.show("Reabrir uma jornada requer conexão com a internet.", "error");
      return;
    }
    const res = await reabrirJornada(id);
    if ("error" in res && res.error) {
      toast.show(res.error, "error");
      return;
    }
    const alvo = fichas.find(f => f.id === id);
    if (alvo) {
      const atualizado: FichaMaoObraItem = { ...alvo, status: "Em andamento" };
      await localDb.put("fichas_mao_obra", atualizado);
      setFichas(prev => prev.map(f => (f.id === id ? atualizado : f)));
      if (editingId === id) setStatusFicha("Em andamento");
    }
  };


  // Lista Filtrada do Histórico
  const fichasFiltradas = useMemo(() => {
    return fichasVisiveis.filter(f => {
      if ((listaStatus === "aberto") !== (f.status !== "Finalizado")) return false;
      if (filtroMecanico && !f.mecanico_nome?.toLowerCase().includes(filtroMecanico.toLowerCase())) return false;
      if (filtroPlaca) {
        const atividadesDaFicha = apontamentos.filter(a => a.jornada_id === f.id);
        const temPlaca =
          atividadesDaFicha.some(a => a.placa?.toLowerCase().includes(filtroPlaca.toLowerCase())) ||
          f.placa?.toLowerCase().includes(filtroPlaca.toLowerCase());
        if (!temPlaca) return false;
      }
      if (filtroCategoria) {
        const atividadesDaFicha = apontamentos.filter(a => a.jornada_id === f.id);
        const temCategoria = atividadesDaFicha.some(a => a.tipo_atividade === filtroCategoria);
        if (!temCategoria) return false;
      }
      if (filtroSupervisor && !f.supervisor?.toLowerCase().includes(filtroSupervisor.toLowerCase())) return false;
      const dataRef = f.data_jornada || f.created_at?.split("T")[0] || "";
      if (filtroDataInicio && dataRef < filtroDataInicio) return false;
      if (filtroDataFim && dataRef > filtroDataFim) return false;
      return true;
    });
  }, [fichasVisiveis, apontamentos, listaStatus, filtroMecanico, filtroPlaca, filtroCategoria, filtroSupervisor, filtroDataInicio, filtroDataFim]);

  const fichaDoActionSheet = useMemo(
    () => fichasFiltradas.find(f => f.id === actionSheetFichaId) || null,
    [fichasFiltradas, actionSheetFichaId]
  );

  const actionSheetItems: ActionSheetItem[] = useMemo(() => {
    if (!fichaDoActionSheet) return [];
    const f = fichaDoActionSheet;
    const itemVer: ActionSheetItem = { key: "ver", label: "Ver / Imprimir", icon: Printer, onSelect: () => setSelectedFichaForPDF(f) };
    // Ficha aberta: "Continuar apontamento" vem primeiro (é o que o mecânico mais usa).
    const items: ActionSheetItem[] = [
      ...(f.status === "Finalizado"
        ? [itemVer, { key: "editar", label: isAdmin ? "Editar" : "Abrir", icon: Pencil, onSelect: () => handleEditFicha(f) } as ActionSheetItem]
        : [{ key: "editar", label: "Continuar apontamento", icon: Pencil, onSelect: () => handleEditFicha(f) } as ActionSheetItem, itemVer]),
      ...(f.status !== "Finalizado"
        ? [{ key: "fechar", label: "Fechar apontamento", icon: Lock, onSelect: () => { finalizarAoCarregar.current = f.id; handleEditFicha(f); } } as ActionSheetItem]
        : []),
      { key: "duplicar", label: "Duplicar", icon: Copy, onSelect: () => handleDuplicateFicha(f.id) }
    ];
    if (isAdmin && f.status === "Finalizado") {
      items.push({ key: "reabrir", label: "Reabrir Jornada", icon: RefreshCcw, onSelect: () => setPendingConfirm({ kind: "reabrir-ficha", id: f.id }) });
    }
    if (isAdmin) {
      items.push({ key: "excluir", label: "Excluir", icon: Trash2, destructive: true, onSelect: () => setPendingConfirm({ kind: "excluir-ficha", id: f.id, numero: f.numero_ficha }) });
    }
    return items;
  }, [fichaDoActionSheet, isAdmin]);

  const inputCls = "w-full px-3.5 py-3 rounded-xl border border-zinc-800 bg-zinc-900 text-zinc-100 text-sm font-semibold focus:ring-2 focus:ring-amber-500 outline-none disabled:opacity-60 disabled:cursor-not-allowed placeholder:text-zinc-600";
  const labelCls = "block text-xs font-bold text-zinc-400 mb-1.5";

  const subTelaTitulo =
    activeTab === "form" ? "Apontamento do Dia" :
    activeTab === "historico" ? "Meus apontamentos" :
    activeTab === "dashboard" ? "Dashboard" :
    activeTab === "catalogos" ? "Catálogos" : "";

  return (
    <div className="min-h-full">
      {/* ─── MENU DE CARDS (TELA INICIAL DO MÓDULO) ─── */}
      {activeTab === "menu" && (
        <div className="p-4 space-y-2.5">
          <ListRow
            icon={<PenTool size={18} />}
            title="Apontamento do Dia"
            subtitle="Registrar atividades da jornada"
            onClick={() => setActiveTab("form")}
          />
          <ListRow
            icon={<FileText size={18} />}
            title={`Meus apontamentos (${fichasVisiveis.length})`}
            subtitle={`${qtdAbertos} em aberto · ${qtdFechados} fechados${veTodos ? " · todos os colaboradores" : ""}`}
            onClick={() => setActiveTab("historico")}
          />
          {veTodos && (
            <ListRow
              icon={<BarChart2 size={18} />}
              title="Dashboard"
              subtitle="Gráficos e indicadores"
              onClick={() => setActiveTab("dashboard")}
            />
          )}
          {isAdmin && (
            <ListRow
              icon={<Layers size={18} />}
              title="Catálogos"
              subtitle="Gerenciar listas do formulário"
              onClick={() => setActiveTab("catalogos")}
            />
          )}
        </div>
      )}

      {/* ─── SUB-TELAS (com cabeçalho local de volta ao menu do módulo) ─── */}
      {activeTab !== "menu" && (
        <>
          <div
            className="sticky top-0 z-10 flex items-center gap-1 px-2 py-2 bg-zinc-950/95 backdrop-blur border-b border-zinc-800"
          >
            <button
              onClick={() => setActiveTab("menu")}
              aria-label="Voltar ao menu de Mão de Obra"
              className="flex items-center justify-center rounded-xl text-zinc-300 active:bg-zinc-800"
              style={{ minWidth: "var(--tap-min)", minHeight: "var(--tap-min)" }}
            >
              <ChevronLeft size={22} />
            </button>
            <h2 className="flex-1 text-sm font-black text-zinc-50">{subTelaTitulo}</h2>
            {activeTab === "historico" && (
              <button
                onClick={() => setFiltrosOpen(true)}
                aria-label="Filtros"
                className="relative flex items-center justify-center rounded-xl text-zinc-300 active:bg-zinc-800"
                style={{ minWidth: "var(--tap-min)", minHeight: "var(--tap-min)" }}
              >
                <Filter size={18} />
                {filtrosAtivos > 0 && (
                  <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-amber-500" />
                )}
              </button>
            )}
          </div>

          <div className="p-4 space-y-4 pb-24">
            {/* ─── APONTAMENTO DO DIA ─── */}
            {activeTab === "form" && (
              <>
                {rascunhoRecuperadoEm && (
                  <div className="p-3 rounded-xl border border-sky-500/30 bg-sky-500/10 text-xs font-bold text-sky-700 dark:text-sky-300 flex items-center justify-between gap-3 flex-wrap">
                    <span>
                      Formulário restaurado de onde você parou (salvo automaticamente em{" "}
                      {new Date(rascunhoRecuperadoEm).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}).
                      Confira e salve.
                    </span>
                    <span className="flex items-center gap-3">
                      <button type="button" onClick={() => setRascunhoRecuperadoEm(null)} className="underline underline-offset-2">OK</button>
                      <button
                        type="button"
                        onClick={() => {
                          if (!window.confirm("Descartar o que foi restaurado? O que já estava salvo na jornada continua no histórico.")) return;
                          resetForm();
                          setMecanicoMatricula("");
                          setEquipe(lerPadraoJornada().equipe || "");
                          setSupervisor(lerPadraoJornada().supervisor || "");
                          setModulo("");
                          setFrenteTrabalho("");
                          setRascunhoRecuperadoEm(null);
                        }}
                        className="underline underline-offset-2 text-red-600 dark:text-red-400"
                      >
                        Descartar
                      </button>
                    </span>
                  </div>
                )}
                <Card className="p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-base font-black text-amber-500">{numeroFicha}</span>
                    <span className={cn(
                      "text-[10px] px-2.5 py-1 rounded-full font-black uppercase",
                      statusFicha === "Finalizado" ? "bg-emerald-500/15 text-emerald-400" : "bg-amber-500/15 text-amber-400"
                    )}>
                      {statusFicha}
                    </span>
                  </div>

                  {!canEdit && (
                    <div className="p-3 bg-zinc-800/60 border border-zinc-700 rounded-xl text-xs font-bold text-zinc-300 flex items-center justify-between gap-3 flex-wrap">
                      <span className="flex items-center gap-2"><Lock size={14} /> Jornada finalizada — somente leitura.</span>
                      {isAdmin && editingId && (
                        <button
                          type="button"
                          onClick={() => setPendingConfirm({ kind: "reabrir-ficha", id: editingId })}
                          className="px-3 py-2 bg-zinc-700 active:bg-zinc-600 text-zinc-50 rounded-lg text-xs font-bold flex items-center gap-1.5"
                          style={{ minHeight: "var(--tap-min)" }}
                        >
                          <RefreshCcw size={13} /> Reabrir Jornada
                        </button>
                      )}
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-extrabold uppercase text-zinc-300">1. Dados da jornada</h3>
                    {dadosCompletos && (
                      <button
                        type="button"
                        onClick={() => setDadosAbertos(v => !v)}
                        className="text-[11px] font-bold text-amber-500 flex items-center gap-1"
                        style={{ minHeight: "var(--tap-min)" }}
                      >
                        {dadosAbertos ? <><ChevronUp size={14} /> Recolher</> : <><Pencil size={13} /> {canEdit ? "Editar" : "Ver"}</>}
                      </button>
                    )}
                  </div>

                  {!dadosAbertos && (
                    <button type="button" onClick={() => setDadosAbertos(true)} className="w-full text-left flex items-center gap-3">
                      <span className="flex-1 min-w-0 space-y-0.5">
                        <span className="block text-sm font-black text-zinc-100 truncate">{mecanicoNome} · {mecanicoMatricula}</span>
                        <span className="block text-[11px] font-semibold text-zinc-400 truncate">{dataJornadaBR} · {horaInicioJornada} às {horaFimJornada} · {equipe}</span>
                        <span className="block text-[11px] font-semibold text-zinc-400 truncate">Sup. {supervisor}</span>
                      </span>
                      <ChevronDown size={16} className="text-zinc-500 shrink-0" />
                    </button>
                  )}

                  {dadosAbertos && (
                  <div className="space-y-3">
                    <div>
                      <label className={labelCls}>Nome do Colaborador *</label>
                      <SearchableSelect options={colaboradorOptions} value={mecanicoNome} onChange={selecionarColaborador} disabled={!canEdit} placeholder="Selecione o colaborador..." />
                    </div>
                    <div>
                      <label className={labelCls}>Matrícula *</label>
                      <input type="text" disabled={!canEdit} value={mecanicoMatricula} onChange={e => setMecanicoMatricula(e.target.value)} placeholder="Ex: MEC-1234" className={inputCls} />
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className={labelCls}>Equipe / Turno *</label>
                        <SearchableSelect options={equipeOptions} value={equipe} onChange={escolherEquipe} disabled={!canEdit} placeholder="Turno..." />
                      </div>
                      <div>
                        <label className={labelCls}>Supervisor *</label>
                        <SearchableSelect options={supervisorOptions} value={supervisor} onChange={escolherSupervisor} disabled={!canEdit} placeholder="Supervisor..." />
                      </div>
                    </div>
                    <div>
                      <label className={labelCls}>Data *</label>
                      <input type="date" disabled={!canEdit} value={dataJornada} onChange={e => setDataJornada(e.target.value)} className={inputCls} />
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className={labelCls}>Início da Jornada *</label>
                        <input type="time" disabled={!canEdit} value={horaInicioJornada} onChange={e => setHoraInicioJornada(e.target.value)} className={inputCls} />
                      </div>
                      <div>
                        <label className={labelCls}>Fim da Jornada *</label>
                        <input type="time" disabled={!canEdit} value={horaFimJornada} onChange={e => setHoraFimJornada(e.target.value)} className={inputCls} />
                      </div>
                    </div>
                  </div>
                  )}
                  {fichaExistenteAviso && (
                    <div className="rounded-xl border border-sky-500/30 bg-sky-500/10 px-3 py-2 space-y-1">
                      <p className="text-[11px] text-sky-300">
                        {fichaExistenteAviso.mecanico_nome} já tem a ficha <b>{fichaExistenteAviso.numero_ficha}</b> em {dataBR(dataJornada)}
                        {fichaExistenteAviso.status === "Finalizado" ? " (finalizada)" : ""}. É uma ficha por dia: os lançamentos vão para ela.
                      </p>
                      <button type="button" onClick={() => usarFichaExistente(fichaExistenteAviso)} className="text-[11px] font-black uppercase tracking-wide text-sky-300 underline">
                        Abrir ficha {fichaExistenteAviso.numero_ficha}
                      </button>
                    </div>
                  )}
                  {editingId && (
                    <p className="text-[10px] text-zinc-500 font-semibold flex items-center gap-1.5">
                      <RefreshCcw size={11} /> Jornada em aberto — pode ser retomada de qualquer celular com o mesmo nome, na mesma data.
                    </p>
                  )}
                </Card>

                {mecanicoNome.trim() && (
                  <>
                    {/* ─── SEÇÃO 1: RESUMO DA JORNADA ─── */}
                    <section className="space-y-2" aria-label="Resumo da jornada">
                      <div className="grid grid-cols-3 gap-2">
                        {([
                          ["Total", tempoTotalHorasCalculado, "text-zinc-50"],
                          ["Produtivo", tempoProdutivoCalculado, "text-emerald-400"],
                          ["Improdutivo", tempoOciosoCalculado, "text-amber-400"],
                        ] as [string, number, string][]).map(([rot, horas, cor]) => (
                          <div key={rot} className="rounded-xl bg-zinc-900 border border-zinc-800 px-3 py-2.5 min-w-0">
                            <p className={cn("text-lg font-bold tabular-nums leading-tight", cor)}>{formatHorasHM(horas)}</p>
                            <p className="mt-0.5 text-[10px] font-medium uppercase tracking-wide text-zinc-500">{rot}</p>
                          </div>
                        ))}
                      </div>
                      {jornadaPrevistaMin > 0 && (
                        <div>
                          <div className="h-1.5 rounded-full bg-zinc-800 overflow-hidden flex" aria-hidden>
                            <div className="h-full bg-emerald-500" style={{ width: `${Math.min(100, (tempoProdutivoCalculado * 60 / jornadaPrevistaMin) * 100)}%` }} />
                            <div className="h-full bg-amber-500" style={{ width: `${Math.min(100, (tempoOciosoCalculado * 60 / jornadaPrevistaMin) * 100)}%` }} />
                          </div>
                          <p className="mt-1 text-[10px] text-zinc-500">
                            Jornada prevista {formatDuracaoMin(jornadaPrevistaMin)} ({horaInicioJornada} às {horaFimJornada}) · apontado {formatHorasHM(tempoTotalHorasCalculado)}
                          </p>
                        </div>
                      )}
                      {minutosSemApontamento > 0 && (
                        <div className="p-3 rounded-xl border border-red-900/50 bg-red-950/25 text-xs text-red-300 flex items-start gap-2">
                          <AlertCircle size={15} className="shrink-0 mt-0.5" />
                          <div className="min-w-0">
                            <p className="font-semibold">Existem períodos da jornada sem atividade apontada ({formatDuracaoMin(minutosSemApontamento)}).</p>
                            <p className="mt-0.5 text-red-300/80 tabular-nums">
                              {lacunasAteAgora.slice(0, 3).map(l => `${l.inicio}–${l.fim}`).join(" · ")}
                              {lacunasAteAgora.length > 3 ? ` · e mais ${lacunasAteAgora.length - 3}` : ""}
                            </p>
                          </div>
                        </div>
                      )}
                      {atividadesEmAndamento.length > 0 && (
                        <div className="p-3 rounded-xl border border-amber-900/50 bg-amber-950/20 text-xs text-amber-300 flex items-center gap-2">
                          <Timer size={15} className="shrink-0" />
                          <span>{atividadesEmAndamento.length === 1 ? "1 atividade em andamento" : `${atividadesEmAndamento.length} atividades em andamento`} (sem horário final).</span>
                        </div>
                      )}
                    </section>

                    {/* ─── SEÇÃO 2: REGISTRAR ATIVIDADE ─── */}
                    {canEdit && draftAtividade && (
                      <Card className="p-4 space-y-4 scroll-mt-20">
                        <div id="apontar-atividade" className="flex items-center justify-between gap-2 scroll-mt-24">
                          <button
                            type="button"
                            onClick={() => setRegistrarAbertoManual(!registrarAberto)}
                            aria-expanded={registrarAberto}
                            className="flex-1 flex items-center gap-2 text-left"
                            style={{ minHeight: "var(--tap-min)" }}
                          >
                            {registrarAberto ? <ChevronUp size={16} className="text-zinc-400 shrink-0" /> : <ChevronDown size={16} className="text-zinc-400 shrink-0" />}
                            <span className="text-sm font-bold text-zinc-100">
                              {editandoAtividadeExistente ? "Editando atividade" : "Registrar atividade"}
                            </span>
                            {!registrarAberto && draftComConteudo && (
                              <span className="text-[10px] font-semibold uppercase text-amber-400">não registrada</span>
                            )}
                          </button>
                          {editandoAtividadeExistente ? (
                            <button type="button" onClick={handleCancelarDraft} className="text-xs font-medium text-zinc-400 underline underline-offset-2" style={{ minHeight: "var(--tap-min)" }}>
                              Cancelar edição
                            </button>
                          ) : draftComConteudo && (
                            <button type="button" onClick={handleLimparDraft} className="text-xs font-medium text-red-400 underline underline-offset-2" style={{ minHeight: "var(--tap-min)" }}>
                              Limpar
                            </button>
                          )}
                        </div>

                        {registrarAberto && (<>

                        {/* 1. Tipo + 2. Descrição */}
                        <div>
                          <label className={labelCls}>Tipo de apontamento *</label>
                          {draftAtividade.apontamento_codigo && !listaApontamentoAberta ? (
                            <button
                              type="button"
                              onClick={() => setListaApontamentoAberta(true)}
                              className={cn(
                                "w-full text-left px-3 py-3 rounded-xl border flex items-center gap-3",
                                draftAtividade.produtivo ? "border-emerald-600/70 bg-emerald-500/10" : "border-amber-600/70 bg-amber-500/10"
                              )}
                            >
                              {draftAtividade.produtivo
                                ? <CheckCircle2 size={18} className="shrink-0 text-emerald-400" />
                                : <AlertCircle size={18} className="shrink-0 text-amber-400" />}
                              <span className="flex-1 min-w-0">
                                <span className={cn("block text-[10px] font-semibold uppercase tracking-wide", draftAtividade.produtivo ? "text-emerald-400" : "text-amber-400")}>
                                  {draftAtividade.produtivo ? "Produtivo" : "Improdutivo"}
                                </span>
                                <span className="block text-sm font-semibold text-zinc-100">
                                  <span className="font-mono text-[11px] text-zinc-400 mr-1.5">{draftAtividade.apontamento_codigo}</span>
                                  {draftAtividade.tipo_atividade}
                                </span>
                              </span>
                              <span className="text-xs font-medium text-amber-500 flex items-center gap-1 shrink-0"><Pencil size={12} /> Trocar</span>
                            </button>
                          ) : (<>
                          <div className="grid grid-cols-2 gap-2">
                            {(["PRODUTIVO", "IMPRODUTIVO"] as const).map(g => {
                              const ativo = grupoAtivo === g;
                              const prod = g === "PRODUTIVO";
                              return (
                                <button
                                  key={g}
                                  type="button"
                                  onClick={() => escolherGrupoApontamento(g)}
                                  className={cn(
                                    "rounded-xl border px-3 py-3 flex flex-col items-center gap-1 transition-colors",
                                    ativo
                                      ? (prod ? "bg-emerald-600 border-emerald-600 text-white" : "bg-amber-600 border-amber-600 text-white")
                                      : (prod ? "bg-zinc-900 border-emerald-900/60 text-emerald-300 active:bg-zinc-800" : "bg-zinc-900 border-amber-900/60 text-amber-300 active:bg-zinc-800")
                                  )}
                                  style={{ minHeight: 64 }}
                                >
                                  {prod ? <CheckCircle2 size={20} /> : <AlertCircle size={20} />}
                                  <span className="text-xs font-bold uppercase tracking-wide">{prod ? "Produtivo" : "Improdutivo"}</span>
                                </button>
                              );
                            })}
                          </div>
                          {!grupoAtivo && (
                            <p className="mt-1.5 text-[11px] text-zinc-500">Escolha o tipo para ver as descrições cadastradas.</p>
                          )}
                          {grupoAtivo && (
                            <div className="mt-3">
                              <label className={labelCls}>Descrição da atividade *</label>
                              <div className="max-h-72 overflow-y-auto space-y-1.5 pr-0.5">
                                {apontamentosDoGrupo.map((c: any) => {
                                  const sel = draftAtividade.apontamento_codigo === c.codigo;
                                  return (
                                    <button
                                      key={c.codigo}
                                      type="button"
                                      onClick={() => handleSelecionarApontamento(c.codigo)}
                                      className={cn(
                                        "w-full text-left px-3 py-3 rounded-xl border text-sm flex items-center gap-2",
                                        sel
                                          ? (grupoAtivo === "PRODUTIVO" ? "border-emerald-500 bg-emerald-500/15 text-emerald-200" : "border-amber-500 bg-amber-500/15 text-amber-200")
                                          : "border-zinc-800 bg-zinc-900 text-zinc-200 active:bg-zinc-800"
                                      )}
                                    >
                                      <span className="font-mono text-[10px] text-zinc-500 shrink-0">{c.codigo}</span>
                                      <span className="flex-1">{c.descricao}</span>
                                      {sel && <CheckCircle2 size={14} className="shrink-0" />}
                                    </button>
                                  );
                                })}
                                {apontamentosDoGrupo.length === 0 && (
                                  <p className="text-[11px] text-zinc-500">Nenhuma descrição cadastrada neste tipo.</p>
                                )}
                              </div>
                            </div>
                          )}
                          </>)}
                        </div>

                        {/* 3. Observação */}
                        <div>
                          <label className={labelCls}>Observação *</label>
                          <textarea
                            rows={2}
                            value={draftAtividade.descricao || ""}
                            onChange={e => updateDraftCampo("descricao", e.target.value)}
                            placeholder="Ex.: troca do filtro, aguardando peça do almoxarifado..."
                            className={cn(inputCls, "resize-none font-normal")}
                          />
                        </div>

                        {/* 4 e 5. Horários */}
                        <div className="grid grid-cols-2 gap-3">
                          {([["hora_inicio", "Horário inicial *"], ["hora_fim", "Horário final"]] as const).map(([campo, rot]) => (
                            <div key={campo}>
                              <label className={labelCls}>{rot}</label>
                              <input
                                type="time"
                                value={(draftAtividade as any)[campo] || ""}
                                onChange={e => updateDraftCampo(campo, e.target.value)}
                                className={cn(inputCls, "text-base tabular-nums")}
                              />
                              <button
                                type="button"
                                onClick={() => {
                                  const d = new Date();
                                  updateDraftCampo(campo, `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`);
                                }}
                                className="mt-1.5 w-full rounded-lg border border-zinc-800 bg-zinc-900 text-[11px] font-medium text-zinc-300 active:bg-zinc-800"
                                style={{ minHeight: 36 }}
                              >
                                Agora
                              </button>
                            </div>
                          ))}
                        </div>
                        {(draftAtividade as any)._inicioSugerido && draftAtividade.hora_inicio === (draftAtividade as any)._inicioSugerido && (
                          <p className="-mt-2 text-[11px] text-zinc-500">
                            Início sugerido pelo {apontamentosDaJornada.length ? "término da última atividade" : "início da jornada"}.
                          </p>
                        )}

                        {/* 6. Duração automática */}
                        <div className={cn(
                          "rounded-xl px-3 py-2.5 flex items-center justify-between",
                          validacaoDraft.erro ? "bg-red-950/30 border border-red-900/50" : "bg-zinc-900 border border-zinc-800"
                        )}>
                          <span className="text-[11px] font-medium uppercase tracking-wide text-zinc-400 flex items-center gap-1.5"><Clock size={13} /> Duração da atividade</span>
                          <span className={cn("text-lg font-bold tabular-nums", validacaoDraft.erro ? "text-red-300" : duracaoDraftMin == null ? "text-zinc-500" : "text-zinc-50")}>
                            {validacaoDraft.erro ? "inválida" : duracaoDraftMin == null ? (draftAtividade.hora_inicio ? "em andamento" : "--:--") : formatDuracaoMin(duracaoDraftMin)}
                          </span>
                        </div>

                        {(validacaoDraft.erro || conflitoDraft) && (
                          <div className="p-3 bg-red-950/30 border border-red-900/50 rounded-xl text-xs text-red-300 flex items-start gap-2">
                            <AlertCircle size={14} className="shrink-0 mt-0.5" />
                            <span>
                              {validacaoDraft.erro
                                ? validacaoDraft.erro
                                : `Esse horário sobrepõe "${conflitoDraft!.tipo_atividade}" (${conflitoDraft!.hora_inicio} → ${conflitoDraft!.hora_fim || "em andamento"}).`}
                            </span>
                          </div>
                        )}
                        {!validacaoDraft.erro && !conflitoDraft && validacaoDraft.aviso && (
                          <div className="p-3 bg-amber-950/20 border border-amber-900/50 rounded-xl text-xs text-amber-300 flex items-start gap-2">
                            <AlertCircle size={14} className="shrink-0 mt-0.5" />
                            <span>{validacaoDraft.aviso}</span>
                          </div>
                        )}

                        {/* Local da atividade: módulo + frente, ou fora do módulo (com descrição) */}
                        <div className="grid grid-cols-2 gap-3">
                          <div className={draftAtividade.fora_modulo ? "col-span-2" : ""}>
                            <label className={labelCls}>Módulo *</label>
                            <SearchableSelect
                              options={[...moduloOptions, { value: FORA_MODULO, label: "ATIVIDADE FORA DO MÓDULO" }]}
                              value={draftAtividade.fora_modulo ? FORA_MODULO : (draftAtividade.modulo || "")}
                              onChange={v => escolherLocalAtividade("modulo", v)}
                              placeholder="Módulo..."
                            />
                          </div>
                          {!draftAtividade.fora_modulo && (
                            <div>
                              <label className={labelCls}>Frente de Trabalho *</label>
                              <SearchableSelect
                                options={[...frenteTrabalhoOptions, { value: FORA_MODULO, label: "ATIVIDADE FORA DO MÓDULO" }]}
                                value={draftAtividade.frente_trabalho || ""}
                                onChange={v => escolherLocalAtividade("frente_trabalho", v)}
                                placeholder="Frente..."
                              />
                            </div>
                          )}
                        </div>
                        {draftAtividade.fora_modulo && (
                          <div className="p-3 rounded-xl border border-amber-700/60 bg-amber-500/10 space-y-2">
                            <label className="block text-xs font-bold text-amber-300">Atividade fora do módulo *</label>
                            <textarea
                              rows={2}
                              value={draftAtividade.obs_fora_modulo || ""}
                              onChange={e => setDraftAtividade(prev => prev ? { ...prev, obs_fora_modulo: e.target.value } : prev)}
                              placeholder="Onde e o que foi feito. Ex.: apoio na oficina central, socorro de equipamento na estrada..."
                              className={cn(inputCls, "resize-none font-normal")}
                            />
                          </div>
                        )}

                        {/* 7. Registrar */}
                        <button
                          type="button"
                          disabled={savingAtividade || !!conflitoDraft || !!validacaoDraft.erro}
                          onClick={handleRegistrarAtividade}
                          className="w-full rounded-xl text-sm font-bold uppercase tracking-wide text-white bg-emerald-600 active:bg-emerald-700 disabled:opacity-50 flex items-center justify-center gap-2"
                          style={{ minHeight: 52 }}
                        >
                          <CheckCircle2 size={18} />
                          {savingAtividade ? "Salvando..." : editandoAtividadeExistente ? "Salvar alterações" : "Registrar atividade"}
                        </button>
                        </>)}
                      </Card>
                    )}

                    {/* ─── OBSERVAÇÕES GERAIS ─── */}
                    <div>
                      <label className={labelCls}>Observações gerais</label>
                      <textarea
                        rows={3}
                        disabled={!canEdit}
                        value={observacoes}
                        onChange={e => setObservacoes(e.target.value)}
                        placeholder="Ex: Peça indisponível no estoque, aguardando autorização do supervisor..."
                        className={cn(inputCls, "font-normal")}
                      />
                    </div>

                    {/* ─── SEÇÃO 3: ATIVIDADES REGISTRADAS NA JORNADA ─── */}
                    <section className="space-y-2" aria-label="Atividades registradas na jornada">
                      <h3 className="text-xs font-bold uppercase tracking-wide text-zinc-400">
                        Atividades registradas na jornada ({apontamentosDaJornada.length})
                      </h3>
                      {apontamentosDaJornada.length === 0 && (
                        <p className="text-xs text-zinc-500 py-2">Nenhuma atividade registrada ainda.</p>
                      )}
                      {apontamentosDaJornada.map(atv => {
                        const prod = atv.produtivo ?? isAtividadeProdutiva(atv.tipo_atividade);
                        const pendente = !!(atv as any)._isPendingSync;
                        const emEdicao = draftAtividade?.id === atv.id;
                        return (
                          <div
                            key={atv.id}
                            className={cn(
                              "rounded-xl border bg-zinc-900 overflow-hidden flex",
                              emEdicao ? "border-sky-600" : "border-zinc-800"
                            )}
                          >
                            <div className={cn("w-1 shrink-0", prod ? "bg-emerald-500" : "bg-amber-500")} />
                            <div className="flex-1 min-w-0 p-3">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-sm font-semibold tabular-nums text-zinc-100">
                                  {atv.hora_inicio || "--:--"} – {atv.hora_fim || "em andamento"}
                                </span>
                                <span className="text-sm font-bold tabular-nums text-zinc-50">{formatMinutos(atv.tempo_gasto_minutos)}h</span>
                              </div>
                              <p className="mt-1 text-sm text-zinc-200">
                                {atv.apontamento_codigo && <span className="font-mono text-[10px] text-zinc-500 mr-1.5">{atv.apontamento_codigo}</span>}
                                {atv.tipo_atividade}
                              </p>
                              {atv.descricao && <p className="mt-0.5 text-xs text-zinc-400">{atv.descricao}</p>}
                              {localDaAtividade(atv) && <p className={cn("mt-0.5 text-[11px] font-semibold", atv.fora_modulo ? "text-amber-400" : "text-zinc-500")}>Local: {localDaAtividade(atv)}</p>}
                              <div className="mt-2 flex items-center gap-1.5 flex-wrap">
                                <span className={cn("text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded", prod ? "bg-emerald-500/15 text-emerald-400" : "bg-amber-500/15 text-amber-400")}>
                                  {prod ? "Produtivo" : "Improdutivo"}
                                </span>
                                {atv.numero_os && <span className="text-[10px] font-mono text-indigo-300 bg-indigo-500/10 px-1.5 py-0.5 rounded">{atv.numero_os}</span>}
                                <span className={cn("text-[10px] flex items-center gap-1", pendente ? "text-amber-400" : "text-zinc-500")}>
                                  {pendente ? <CloudOff size={11} /> : <Cloud size={11} />}
                                  {pendente ? "Pendente de sincronização" : "Sincronizado"}
                                </span>
                              </div>
                              {atv.registrado_por_nome && (
                                <p className="mt-1 text-[10px] text-zinc-500">
                                  Lançado por {atv.registrado_por_nome}
                                  {atv.atualizado_em ? ` em ${new Date(atv.atualizado_em).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}` : ""}
                                </p>
                              )}
                            </div>
                            {canEdit && (
                              <div className="flex flex-col justify-center gap-1 pr-1.5 shrink-0">
                                <button type="button" aria-label="Editar atividade" onClick={() => handleEditarAtividade(atv)} className="p-2 text-zinc-400 active:bg-zinc-800 rounded-lg flex items-center justify-center" style={{ minWidth: "var(--tap-min)", minHeight: "var(--tap-min)" }}>
                                  <Pencil size={15} />
                                </button>
                                <button type="button" aria-label="Excluir atividade" onClick={() => setPendingConfirm({ kind: "excluir-atividade", id: atv.id })} className="p-2 text-zinc-400 active:bg-red-950/40 active:text-red-400 rounded-lg flex items-center justify-center" style={{ minWidth: "var(--tap-min)", minHeight: "var(--tap-min)" }}>
                                  <Trash2 size={15} />
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </section>

                    {/* ─── SEÇÃO 4: FINALIZAÇÃO ─── */}
                    {statusFicha === "Finalizado" && editingId ? (
                      (() => {
                        const assin = lerAssinaturaJornada((fichas.find(f => f.id === editingId) as any)?.assinatura_mecanico);
                        return (
                          <Card className="p-4 space-y-2">
                            <p className="text-sm font-semibold text-emerald-400 flex items-center gap-2"><ShieldCheck size={16} /> Apontamento finalizado</p>
                            {assin ? (
                              <>
                                <p className="text-xs text-zinc-400">
                                  Assinado por {assin.nome || mecanicoNome}{assin.matricula ? ` (matr. ${assin.matricula})` : ""}
                                  {assin.assinado_em ? ` em ${new Date(assin.assinado_em).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" })}` : ""}.
                                </p>
                                {assin.assinatura && <img src={assin.assinatura} alt="Assinatura" className="h-16 rounded-lg bg-white" />}
                                {assin.justificativa_lacunas && <p className="text-xs text-zinc-400">Justificativa: {assin.justificativa_lacunas}</p>}
                              </>
                            ) : (
                              <p className="text-xs text-zinc-500">Finalizado antes da assinatura digital.</p>
                            )}
                          </Card>
                        );
                      })()
                    ) : canEdit && (
                      <Card className="p-4 space-y-3">
                        <div>
                          <h3 className="text-sm font-bold text-zinc-100">Finalizar apontamento</h3>
                          <p className="mt-0.5 text-xs text-zinc-500">
                            {apontamentosDaJornada.length} {apontamentosDaJornada.length === 1 ? "atividade" : "atividades"} · total {formatHorasHM(tempoTotalHorasCalculado)}. Ao finalizar, você confere as horas e assina.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={abrirFinalizacao}
                          className="w-full rounded-xl text-sm font-bold uppercase tracking-wide text-white bg-emerald-700 active:bg-emerald-800 flex items-center justify-center gap-2"
                          style={{ minHeight: 52 }}
                        >
                          <ShieldCheck size={18} /> Finalizar apontamento
                        </button>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => handleSaveFicha(false)}
                            className="flex-1 rounded-xl text-xs font-semibold text-zinc-200 bg-zinc-800 active:bg-zinc-700"
                            style={{ minHeight: "var(--tap-min)" }}
                          >
                            Salvar dados da jornada
                          </button>
                          <button
                            type="button"
                            onClick={resetForm}
                            className="flex-1 rounded-xl text-xs font-medium text-zinc-400 bg-zinc-900 border border-zinc-800 active:bg-zinc-800"
                            style={{ minHeight: "var(--tap-min)" }}
                          >
                            Nova jornada
                          </button>
                        </div>
                      </Card>
                    )}
                  </>
                )}
              </>
            )}

            {/* ─── HISTÓRICO ─── */}
            {activeTab === "historico" && (
              <div className="space-y-2">
                <div className="grid grid-cols-2 gap-2">
                  {([["aberto", `Em aberto (${qtdAbertos})`], ["fechado", `Fechados (${qtdFechados})`]] as const).map(([k, rot]) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setListaStatus(k)}
                      className={cn(
                        "rounded-xl text-xs font-black uppercase border",
                        listaStatus === k
                          ? (k === "aberto" ? "bg-amber-600 border-amber-600 text-white" : "bg-emerald-600 border-emerald-600 text-white")
                          : "bg-zinc-900 border-zinc-700 text-zinc-300 active:bg-zinc-800"
                      )}
                      style={{ minHeight: "var(--tap-min)" }}
                    >
                      {rot}
                    </button>
                  ))}
                </div>
                {listaStatus === "aberto" && fichasFiltradas.length > 0 && (
                  <p className="text-[11px] text-zinc-500">Toque no apontamento para continuar lançando ou para fechar.</p>
                )}
                {fichasFiltradas.length === 0 && (
                  <EmptyState icon={FileText} title={listaStatus === "aberto" ? "Nenhum apontamento em aberto" : "Nenhum apontamento fechado"} />
                )}
                {fichasFiltradas.map(f => {
                  const qtdAtividades = apontamentos.filter(a => a.jornada_id === f.id).length;
                  return (
                    <ListRow
                      key={f.id}
                      title={`${f.numero_ficha} · ${f.mecanico_nome}`}
                      subtitle={`${(f.data_jornada || f.created_at?.split("T")[0] || "").split("-").reverse().join("/")} · ${qtdAtividades} ativ. · Total ${formatHorasHM(f.tempo_total_horas)}`}
                      badge={
                        <span className={cn(
                          "px-2 py-0.5 rounded-full text-[9px] font-black uppercase shrink-0",
                          f.status === "Finalizado" ? "bg-emerald-500/15 text-emerald-400" : "bg-amber-500/15 text-amber-400"
                        )}>
                          {f.status === "Finalizado" ? "Fechado" : "Em aberto"}
                        </span>
                      }
                      onClick={() => setActionSheetFichaId(f.id)}
                      rightSlot={<MoreVertical size={18} className="text-zinc-500" />}
                    />
                  );
                })}
              </div>
            )}

            {/* ─── DASHBOARD ─── */}
            {activeTab === "dashboard" && (
              <MaoDeObraDashboard fichas={fichas} apontamentos={apontamentos} colaboradores={colaboradores} calendario={calendario} />
            )}

            {/* ─── CATÁLOGOS (ADMIN) ─── */}
            {activeTab === "catalogos" && isAdmin && (
              <MaoDeObraCatalogos
                catalogos={catalogos}
                apontamentosCatalogo={apontamentosCatalogo}
                onCatalogoAdicionado={item => setCatalogos(prev => [...prev.filter(c => c.id !== item.id), item])}
                onCatalogoRemovido={id => setCatalogos(prev => prev.filter(c => c.id !== id))}
                onApontamentoAdicionado={item => setApontamentosCatalogo(prev => [...prev.filter(c => c.id !== item.id), item])}
                onApontamentoRemovido={id => setApontamentosCatalogo(prev => prev.filter(c => c.id !== id))}
              />
            )}
          </div>
        </>
      )}


      {/* BOTTOM SHEET — filtros do histórico */}
      <BottomSheet open={filtrosOpen} onClose={() => setFiltrosOpen(false)} title="Filtros">
        <div className="space-y-3 pb-2">
          <div>
            <label className={labelCls}>Colaborador</label>
            <input type="text" placeholder="Colaborador..." value={filtroMecanico} onChange={e => setFiltroMecanico(e.target.value)} className={inputCls} />
          </div>
          <div>
            <label className={labelCls}>Placa</label>
            <input type="text" placeholder="Placa..." value={filtroPlaca} onChange={e => setFiltroPlaca(e.target.value)} className={inputCls} />
          </div>
          <div>
            <label className={labelCls}>Apontamento</label>
            <select value={filtroCategoria} onChange={e => setFiltroCategoria(e.target.value)} className={inputCls}>
              <option value="">-- Todos os Apontamentos --</option>
              {(apontamentosCatalogo || [])
                .slice()
                .sort((a: any, b: any) => String(a.codigo).localeCompare(String(b.codigo)))
                .map((t: any) => (
                  <option key={t.codigo} value={t.descricao}>{t.codigo} · {t.descricao}</option>
                ))}
            </select>
          </div>
          <div>
            <label className={labelCls}>Supervisor</label>
            <input type="text" placeholder="Supervisor..." value={filtroSupervisor} onChange={e => setFiltroSupervisor(e.target.value)} className={inputCls} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className={labelCls}>De</label>
              <input type="date" value={filtroDataInicio} onChange={e => setFiltroDataInicio(e.target.value)} className={inputCls} />
            </div>
            <div>
              <label className={labelCls}>Até</label>
              <input type="date" value={filtroDataFim} onChange={e => setFiltroDataFim(e.target.value)} className={inputCls} />
            </div>
          </div>
          <div className="flex gap-2 pt-1">
            <button
              type="button"
              onClick={() => { setFiltroMecanico(""); setFiltroPlaca(""); setFiltroCategoria(""); setFiltroSupervisor(""); setFiltroDataInicio(""); setFiltroDataFim(""); }}
              className="flex-1 rounded-xl text-xs font-bold text-zinc-300 bg-zinc-800 active:bg-zinc-700"
              style={{ minHeight: "var(--tap-min)" }}
            >
              Limpar
            </button>
            <button
              type="button"
              onClick={() => setFiltrosOpen(false)}
              className="flex-1 rounded-xl text-xs font-black text-white bg-amber-600 active:bg-amber-700"
              style={{ minHeight: "var(--tap-min)" }}
            >
              Aplicar
            </button>
          </div>
        </div>
      </BottomSheet>

      {/* ACTION SHEET — ações por ficha no histórico (substitui o antigo menu flutuante ancorado) */}
      <ActionSheet
        open={!!actionSheetFichaId}
        onClose={() => setActionSheetFichaId(null)}
        title={fichaDoActionSheet ? `${fichaDoActionSheet.numero_ficha} · ${fichaDoActionSheet.mecanico_nome}` : undefined}
        items={actionSheetItems}
      />

      {/* CONFIRMAÇÕES (exclusão / reabertura) */}
      <ConfirmDialog
        open={pendingConfirm?.kind === "excluir-atividade"}
        onClose={() => setPendingConfirm(null)}
        onConfirm={() => { if (pendingConfirm?.kind === "excluir-atividade") handleExcluirAtividade(pendingConfirm.id); }}
        title="Remover apontamento?"
        description="Essa atividade será removida da jornada."
        confirmLabel="Remover"
        destructive
      />
      <ConfirmDialog
        open={pendingConfirm?.kind === "excluir-ficha"}
        onClose={() => setPendingConfirm(null)}
        onConfirm={() => { if (pendingConfirm?.kind === "excluir-ficha") handleDeleteFicha(pendingConfirm.id); }}
        title="Excluir jornada?"
        description={pendingConfirm?.kind === "excluir-ficha" ? (() => {
          // Atividades que vieram de OS somem junto e só voltam se a OS for salva de novo.
          const osDaFicha = Array.from(new Set(apontamentos
            .filter((a: any) => a.jornada_id === pendingConfirm.id && (a.origem === "OS" || a.os_id))
            .map((a: any) => a.numero_os || "OS sem número")));
          return `A jornada ${pendingConfirm.numero} e todas as atividades registradas nela serão removidas.`
            + (osDaFicha.length ? ` ATENÇÃO: ela tem atividades lançadas pela(s) ${osDaFicha.join(", ")}; elas também somem e só voltam se a OS for aberta e salva de novo.` : "");
        })() : undefined}
        confirmLabel="Excluir"
        destructive
      />
      <ConfirmDialog
        open={pendingConfirm?.kind === "reabrir-ficha"}
        onClose={() => setPendingConfirm(null)}
        onConfirm={() => { if (pendingConfirm?.kind === "reabrir-ficha") handleReabrirJornada(pendingConfirm.id); }}
        title="Reabrir esta jornada?"
        description="A jornada volta a ficar editável."
        confirmLabel="Reabrir"
      />

      {/* FINALIZAÇÃO — conferência, identificação e assinatura */}
      <BottomSheet
        open={finalizacaoEtapa > 0}
        onClose={() => { if (!finalizando) setFinalizacaoEtapa(0); }}
        title={finalizacaoEtapa === 1 ? "Conferência do apontamento" : "Identificação e assinatura"}
        fullHeight
      >
        {finalizacaoEtapa === 1 && (
          <div className="space-y-4 pb-4">
            <p className="text-xs text-zinc-400">{numeroFicha} · {mecanicoNome} · {dataJornadaBR} · jornada {horaInicioJornada} às {horaFimJornada}</p>
            <div className="grid grid-cols-2 gap-2">
              {([
                ["Total registrado", formatHorasHM(tempoTotalHorasCalculado), "text-zinc-50"],
                ["Atividades", String(apontamentosDaJornada.length), "text-zinc-50"],
                ["Produtivo", formatHorasHM(tempoProdutivoCalculado), "text-emerald-400"],
                ["Improdutivo", formatHorasHM(tempoOciosoCalculado), "text-amber-400"],
              ] as [string, string, string][]).map(([rot, val, cor]) => (
                <div key={rot} className="rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2.5">
                  <p className={cn("text-lg font-bold tabular-nums", cor)}>{val}</p>
                  <p className="text-[10px] uppercase tracking-wide text-zinc-500">{rot}</p>
                </div>
              ))}
            </div>
            {lacunasJornadaInteira.length > 0 ? (
              <div className="space-y-2">
                <div className="p-3 rounded-xl border border-red-900/50 bg-red-950/25 text-xs text-red-300">
                  <p className="font-semibold flex items-center gap-1.5"><AlertCircle size={14} /> Períodos da jornada sem apontamento ({formatDuracaoMin(lacunasJornadaInteira.reduce((a, l) => a + l.minutos, 0))})</p>
                  <ul className="mt-1.5 space-y-0.5 tabular-nums">
                    {lacunasJornadaInteira.map(l => <li key={l.inicio}>{l.inicio} às {l.fim} · {formatDuracaoMin(l.minutos)}</li>)}
                  </ul>
                </div>
                <div>
                  <label className={labelCls}>Justificativa dos períodos sem apontamento *</label>
                  <textarea
                    rows={3}
                    value={justificativaLacunas}
                    onChange={e => setJustificativaLacunas(e.target.value)}
                    placeholder="Explique o que aconteceu nesses horários (ou volte e registre as atividades que faltaram)."
                    className={cn(inputCls, "font-normal")}
                  />
                </div>
              </div>
            ) : (
              <p className="p-3 rounded-xl border border-emerald-900/50 bg-emerald-950/20 text-xs text-emerald-300 flex items-center gap-2">
                <CheckCircle2 size={14} /> Toda a jornada está apontada.
              </p>
            )}
            <p className="text-xs text-zinc-400">
              Você deseja realmente fechar este apontamento? Ao fechar, você está finalizando o seu apontamento do dia e ele não poderá mais ser alterado.
            </p>
            <div className="flex gap-2">
              <button type="button" onClick={() => setFinalizacaoEtapa(0)} className="flex-1 rounded-xl text-sm font-medium text-zinc-300 bg-zinc-800 active:bg-zinc-700" style={{ minHeight: 48 }}>
                Voltar e corrigir
              </button>
              <button
                type="button"
                onClick={() => {
                  if (lacunasJornadaInteira.length > 0 && justificativaLacunas.trim().length < 10) {
                    toast.show("Justifique os períodos sem apontamento (mínimo 10 caracteres).", "error");
                    return;
                  }
                  setFinalizacaoEtapa(2);
                }}
                className="flex-1 rounded-xl text-sm font-bold text-white bg-emerald-700 active:bg-emerald-800"
                style={{ minHeight: 48 }}
              >
                Continuar
              </button>
            </div>
          </div>
        )}
        {finalizacaoEtapa === 2 && (
          <div className="space-y-4 pb-4">
            <div>
              <label className={labelCls}>Mecânico</label>
              <p className="px-3.5 py-3 rounded-xl border border-zinc-800 bg-zinc-950 text-sm text-zinc-100">{mecanicoNome}</p>
            </div>
            <div>
              <label className={labelCls}>Matrícula *</label>
              <input type="text" inputMode="numeric" value={matriculaAssinatura} onChange={e => setMatriculaAssinatura(e.target.value)} className={inputCls} placeholder="Sua matrícula" />
            </div>
            <SignaturePad label="Assinatura do mecânico" required value={assinaturaImg} onChange={setAssinaturaImg} />
            <label className="flex items-start gap-3 text-xs text-zinc-300">
              <input type="checkbox" checked={confirmaVeracidade} onChange={e => setConfirmaVeracidade(e.target.checked)} className="mt-0.5 h-5 w-5 accent-emerald-600 shrink-0" />
              <span>Confirmo que as atividades e os horários deste apontamento estão corretos.</span>
            </label>
            <p className="text-[11px] text-zinc-500">A data e o horário da assinatura são registrados automaticamente.</p>
            <div className="flex gap-2">
              <button type="button" disabled={finalizando} onClick={() => setFinalizacaoEtapa(1)} className="flex-1 rounded-xl text-sm font-medium text-zinc-300 bg-zinc-800 active:bg-zinc-700 disabled:opacity-50" style={{ minHeight: 48 }}>
                Voltar
              </button>
              <button
                type="button"
                disabled={finalizando}
                onClick={confirmarFinalizacao}
                className="flex-[1.4] rounded-xl text-sm font-bold text-white bg-emerald-700 active:bg-emerald-800 disabled:opacity-50 flex items-center justify-center gap-2"
                style={{ minHeight: 48 }}
              >
                <ShieldCheck size={16} /> {finalizando ? "Finalizando..." : "Assinar e finalizar"}
              </button>
            </div>
          </div>
        )}
      </BottomSheet>

      {/* MODAL DE EXIBIÇÃO / GERAÇÃO DE RELATÓRIO */}
      {selectedFichaForPDF && (
        <FichaPDFModal
          ficha={selectedFichaForPDF}
          apontamentos={apontamentos.filter(a => a.jornada_id === selectedFichaForPDF.id)}
          onClose={() => setSelectedFichaForPDF(null)}
        />
      )}
    </div>
  );
}
