"use client";

import React, { useState, useEffect, useMemo, useRef } from "react";
import { createPortal } from "react-dom";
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
  ChevronDown,
  ChevronUp,
  RefreshCcw,
  Lock,
  X,
  Save,
  Layers,
  ArrowLeft,
  MoreVertical,
  ShieldCheck
} from "lucide-react";
import { SignaturePad } from "@/components/SignaturePad";
import {
  calcularLacunas,
  validarHorarioAtividade,
  sugerirProximoInicio,
  intervaloNaJornada,
  duracaoAtividadeMin,
  formatDuracaoMin,
  lerAssinaturaJornada,
  gravarAssinaturaJornada,
  type Lacuna
} from "@/lib/maoObraJornada";
import { cn } from "@/lib/utils";
import { useAuth } from "@/components/auth-context";
import { useOffline } from "@/components/offline-provider";
import { localDb } from "@/lib/offline-db";
import { ehMecanicoAtivo } from "@/lib/colaboradores";
import { SearchableSelect, Option } from "@/components/SearchableSelect";
import { CheckboxMultiSelect } from "@/components/checkbox-multi-select";
import FichaPDFModal, { FichaMaoObraItem, AtividadeJornada, localDaAtividade } from "./FichaPDFModal";
import { useRascunhoAutomatico, lerRascunho, apagarRascunho } from "@/hooks/use-rascunho-automatico";
import { salvarFichaMaoObra, excluirFichaMaoObra, duplicarFichaMaoObra, reabrirJornada, salvarApontamento, excluirApontamento } from "./actions";
import { isAtividadeProdutiva, formatMinutos, formatHorasHM } from "./tiposAtividade";
import MaoDeObraDashboard from "./MaoDeObraDashboard";
import MaoDeObraCatalogos from "./MaoDeObraCatalogos";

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
const hojeStr = () => new Date().toISOString().split("T")[0];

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

// Duas atividades não podem ocupar o mesmo intervalo de horário. Compara na linha do tempo
// da jornada (lib/maoObraJornada, a mesma regra do app), que trata a virada de dia da
// jornada noturna. Sem término = em andamento (ocupa do início em diante).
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
  const isAdmin = profile?.role === "admin" || userRole === "admin";
  // Gestão vê e acompanha os apontamentos de todos; os demais (mecânicos) só os próprios.
  // A mesma regra está no banco (RLS de fichas_mao_obra / apontamentos_mao_obra).
  const papel = String(profile?.role || userRole || "");
  const veTodos = isAdmin || papel === "pcm" || papel === "supervisor_manutencao";

  const [activeTab, setActiveTab] = useState<"menu" | "form" | "historico" | "dashboard" | "catalogos">("menu");
  const [openMenuFichaId, setOpenMenuFichaId] = useState<string | null>(null);
  const [menuAnchorRect, setMenuAnchorRect] = useState<DOMRect | null>(null);
  const [mounted, setMounted] = useState(false);
  const [showFiltros, setShowFiltros] = useState(false);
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

  useEffect(() => { setMounted(true); }, []);

  const fecharMenuFicha = () => {
    setOpenMenuFichaId(null);
    setMenuAnchorRect(null);
  };

  // Fecha o menu flutuante de ações do Histórico ao pressionar Esc, rolar a página
  // ou redimensionar a janela — nesses casos a posição ancorada à linha fica desatualizada.
  useEffect(() => {
    if (!openMenuFichaId) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") fecharMenuFicha();
    };
    document.addEventListener("keydown", handleKeyDown);
    window.addEventListener("scroll", fecharMenuFicha, true);
    window.addEventListener("resize", fecharMenuFicha);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("scroll", fecharMenuFicha, true);
      window.removeEventListener("resize", fecharMenuFicha);
    };
  }, [openMenuFichaId]);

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
  const [filtroCategoria, setFiltroCategoria] = useState<string[]>([]);
  const [filtroSupervisor, setFiltroSupervisor] = useState("");
  const [filtroDataInicio, setFiltroDataInicio] = useState("");
  const [filtroDataFim, setFiltroDataFim] = useState("");
  // Meus apontamentos: Em aberto (ainda lançando) x Fechados
  const [listaStatus, setListaStatus] = useState<"aberto" | "fechado">("aberto");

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

  // Opções (deduplicadas por descrição) do filtro de Categoria do Histórico — vários
  // códigos de apontamento podem compartilhar a mesma descrição.
  const categoriaFiltroOptions = useMemo(() => {
    const vistos = new Set<string>();
    return (apontamentosCatalogo || [])
      .slice()
      .sort((a: any, b: any) => String(a.codigo).localeCompare(String(b.codigo)))
      .filter((t: any) => {
        if (!t.descricao || vistos.has(t.descricao)) return false;
        vistos.add(t.descricao);
        return true;
      })
      .map((t: any) => ({ value: t.descricao, label: `${t.codigo} · ${t.descricao}` }));
  }, [apontamentosCatalogo]);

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

  // Períodos sem atividade: até agora no resumo (sem alerta de horário que ainda não chegou)
  // e a jornada inteira na finalização. Mesma regra do app (lib/maoObraJornada).
  const [agoraTick, setAgoraTick] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setAgoraTick(Date.now()), 60000);
    return () => clearInterval(t);
  }, []);
  const lacunasAteAgora: Lacuna[] = useMemo(
    () => calcularLacunas({ jornadaInicio: horaInicioJornada, jornadaFim: horaFimJornada, dataJornada, atividades: apontamentosDaJornada, agora: new Date(agoraTick) }),
    [horaInicioJornada, horaFimJornada, dataJornada, apontamentosDaJornada, agoraTick]
  );
  const lacunasJornadaInteira: Lacuna[] = useMemo(
    () => calcularLacunas({ jornadaInicio: horaInicioJornada, jornadaFim: horaFimJornada, dataJornada: null, atividades: apontamentosDaJornada }),
    [horaInicioJornada, horaFimJornada, apontamentosDaJornada]
  );
  const minutosSemApontamento = lacunasAteAgora.reduce((acc, l) => acc + l.minutos, 0);
  const atividadesEmAndamento = useMemo(() => apontamentosDaJornada.filter(a => !a.hora_fim), [apontamentosDaJornada]);

  // Uma jornada finalizada só pode ser editada por admin (reabrir explicitamente)
  const canEdit = !editingId || statusFicha !== "Finalizado" || isAdmin;

  // Só aloca o id/data de criação — não grava nada. Usado tanto por quem já tem jornada
  // aberta (reaproveita) quanto para saber com qual id a próxima gravação vai trabalhar.
  const allocateJornadaId = (): { id: string; created_at: string } => {
    if (editingId) {
      const existente = fichas.find(f => f.id === editingId);
      return { id: editingId, created_at: existente?.created_at || new Date().toISOString() };
    }
    return { id: gerarId(), created_at: new Date().toISOString() };
  };

  // Garante que a jornada já existe gravada (local + fila de sync + melhor esforço online)
  // antes de um apontamento poder referenciá-la — essencial pra ordem de sincronização
  // funcionar quando o colaborador começa direto apontando uma atividade, sem antes
  // clicar em "Salvar Rascunho".
  // Uma ficha por colaborador por dia (mesma regra do app de campo): antes de criar uma ficha
  // nova, procura a que já existe (mesmo nome ou matrícula, mesma data), inclusive a gerada pela
  // OS. A aberta tem prioridade sobre a finalizada. Sem isso, o site deixava abrir uma segunda
  // ficha no mesmo dia e as horas do colaborador contavam em dobro.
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
  const dataBRFicha = (d: string) => (d ? d.split("-").reverse().join("/") : "");
  // Abre a ficha do dia que já existe no lugar de criar outra. Devolve false se ela está
  // finalizada e o usuário não pode lançar nela (só a gestão reabre).
  const usarFichaExistente = (ex: FichaMaoObraItem): boolean => {
    handleEditFicha(ex, { navigate: false });
    if (ex.status === "Finalizado" && !veTodos) {
      alert(`${ex.mecanico_nome} já tem a ficha ${ex.numero_ficha} de ${dataBRFicha(dataJornada)} finalizada. Para lançar mais, peça à gestão para reabrir.`);
      return false;
    }
    alert(`Já existe a ficha ${ex.numero_ficha} de ${dataBRFicha(dataJornada)} para ${ex.mecanico_nome}. Os lançamentos continuam nela.`);
    return true;
  };

  const ensureJornadaPersisted = async (): Promise<{ id: string; created_at: string }> => {
    if (editingId) {
      const existente = fichas.find(f => f.id === editingId);
      return { id: editingId, created_at: existente?.created_at || new Date().toISOString() };
    }
    const exDia = fichaDoDiaExistente();
    if (exDia) {
      if (!usarFichaExistente(exDia)) throw new Error(`ficha ${exDia.numero_ficha} finalizada`);
      return { id: exDia.id, created_at: exDia.created_at || new Date().toISOString() };
    }

    const novoId = gerarId();
    const createdAt = new Date().toISOString();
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
      alert("Por favor, preencha o Nome do Colaborador.");
      return false;
    }
    if (dadosFaltando.length > 0) {
      alert(`Preencha os dados da jornada: ${dadosFaltando.join(", ")}.`);
      setDadosAbertos(true);
      return false;
    }
    if (finalizar && apontamentosDaJornada.length === 0) {
      alert("Adicione ao menos uma atividade antes de finalizar a jornada.");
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
      updated_at: new Date().toISOString(),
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
      alert(finalizar ? "✅ Apontamento fechado com sucesso!" : "💾 Rascunho salvo!");

      if (finalizar) {
        setSelectedFichaForPDF(updatedFicha);
        resetForm();
      }
      return true;
    } catch (err: any) {
      console.error("Erro no armazenamento local da ficha:", err);
      alert(`Erro ao gravar dados no dispositivo: ${err?.message || String(err)}`);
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

  // ─── Seção 1 (dados da jornada): recolhe sozinha quando tudo foi preenchido ───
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
    // Módulo/frente vêm da última atividade lançada; "fora do módulo" não é repetido.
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

  // Bloco "Registrar atividade" abre/fecha ao clique. Automático (null): aberto quando a
  // jornada ainda não tem atividade, quando há algo preenchido ou numa edição; fecha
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
      alert("Preencha o Nome do Colaborador antes de apontar atividades.");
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
  // Trava síncrona contra duplo clique (o estado "salvando" só vale no próximo render).
  const registrandoRef = useRef(false);
  const handleRegistrarAtividade = async () => {
    if (!draftAtividade || registrandoRef.current) return;
    if (!draftAtividade.apontamento_codigo) {
      alert("Escolha o tipo (Produtivo ou Improdutivo) e a descrição da atividade.");
      return;
    }
    if (!(draftAtividade.descricao || "").trim()) {
      alert("Preencha a observação da atividade.");
      return;
    }
    if (draftAtividade.fora_modulo) {
      if (!(draftAtividade.obs_fora_modulo || "").trim()) {
        alert("Descreva a atividade fora do módulo.");
        return;
      }
    } else if (!(draftAtividade.modulo || "").trim() || !(draftAtividade.frente_trabalho || "").trim()) {
      alert("Informe o Módulo e a Frente de Trabalho da atividade (ou marque Atividade fora do módulo).");
      return;
    }
    if (dadosFaltando.length > 0) {
      alert(`Preencha os dados da jornada antes de registrar: ${dadosFaltando.join(", ")}.`);
      setDadosAbertos(true);
      return;
    }
    const validacao = validarHorarioAtividade({
      inicio: draftAtividade.hora_inicio, fim: draftAtividade.hora_fim,
      jornadaInicio: horaInicioJornada, jornadaFim: horaFimJornada
    });
    if (validacao.erro) {
      alert(validacao.erro);
      return;
    }
    if (conflitoDraft) {
      alert(`Esse horário sobrepõe "${conflitoDraft.tipo_atividade}" (${conflitoDraft.hora_inicio} → ${conflitoDraft.hora_fim || "em andamento"}). Ajuste o horário antes de registrar.`);
      return;
    }
    const duplicada = apontamentosDaJornada.find(a =>
      a.id !== draftAtividade.id &&
      a.apontamento_codigo === draftAtividade.apontamento_codigo &&
      (a.hora_inicio || "") === (draftAtividade.hora_inicio || "") &&
      (a.hora_fim || "") === (draftAtividade.hora_fim || "")
    );
    if (duplicada) {
      alert("Essa atividade já está registrada com os mesmos horários.");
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
        obs_fora_modulo: draftAtividade.fora_modulo ? (draftAtividade.obs_fora_modulo || "").trim() : null
      };

      const localRecord = { ...payload, _isPendingSync: true };
      await localDb.put("apontamentos_mao_obra", localRecord);
      setApontamentos(prev => [localRecord, ...prev.filter(a => a.id !== localRecord.id)]);

      await localDb.addToQueue("apontamento_mao_obra", isUpdate ? "update" : "create", payload);
      window.dispatchEvent(new CustomEvent("offline-db-updated-sync_queue"));

      if (isOnline) {
        try {
          const res = await salvarApontamento(payload);
          if (res && res.error) {
            console.warn("[Mão de Obra] Aviso ao sincronizar apontamento:", res.error);
          } else if (res && res.data) {
            await localDb.put("apontamentos_mao_obra", res.data);
            setApontamentos(prev => [res.data, ...prev.filter((a: any) => a.id !== res.data.id)]);
          }
        } catch (err) {
          console.warn("[Mão de Obra] Falha ao enviar apontamento (mantido em fila offline):", err);
        }
      }

      setDraftAtividade(null);
      setRegistrarAbertoManual(null);
      // Formulário volta limpo; o próximo início já vem com o término desta atividade.
      setTimeout(() => document.getElementById("apontar-atividade")?.scrollIntoView({ behavior: "smooth", block: "start" }), 150);
    } catch (err: any) {
      // Ficha do dia finalizada: o aviso já foi mostrado em usarFichaExistente.
      if (!/^ficha .* finalizada$/.test(String(err?.message || ""))) alert(`Erro ao gravar a atividade: ${err?.message || String(err)}`);
    } finally {
      registrandoRef.current = false;
      setSavingAtividade(false);
    }
  };

  // ─── Finalização: conferência + identificação + assinatura (mesma regra do app) ───
  const [finalizacaoAberta, setFinalizacaoAberta] = useState(false);
  const [justificativaLacunas, setJustificativaLacunas] = useState("");
  const [matriculaAssinatura, setMatriculaAssinatura] = useState("");
  const [confirmaVeracidade, setConfirmaVeracidade] = useState(false);
  const [assinaturaImg, setAssinaturaImg] = useState("");
  const [finalizando, setFinalizando] = useState(false);
  const finalizarAoCarregar = useRef<string | null>(null);

  const abrirFinalizacao = () => {
    if (!dadosCompletos) {
      alert("Preencha todos os dados da jornada antes de finalizar.");
      setDadosAbertos(true);
      return;
    }
    if (apontamentosDaJornada.length === 0) {
      alert("Registre ao menos uma atividade antes de finalizar o apontamento.");
      return;
    }
    if (atividadesEmAndamento.length > 0) {
      alert("Informe o horário final de todas as atividades antes de finalizar.");
      return;
    }
    if (draftAtividade && atividadeTemConteudo(draftAtividade)) {
      setRegistrarAbertoManual(true);
      alert("Há uma atividade preenchida e ainda não registrada. Clique em Registrar ou em Limpar antes de finalizar.");
      document.getElementById("apontar-atividade")?.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    setJustificativaLacunas("");
    setMatriculaAssinatura(mecanicoMatricula);
    setConfirmaVeracidade(false);
    setAssinaturaImg("");
    setFinalizacaoAberta(true);
  };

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
      alert("Justifique os períodos sem apontamento (mínimo 10 caracteres).");
      return;
    }
    if (!matriculaAssinatura.trim()) { alert("Informe a matrícula."); return; }
    if (!assinaturaImg) { alert("Assine no quadro para finalizar."); return; }
    if (!confirmaVeracidade) { alert("Confirme que as informações estão corretas."); return; }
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
      if (ok) setFinalizacaoAberta(false);
    } finally {
      setFinalizando(false);
    }
  };

  const handleExcluirAtividade = async (id: string) => {
    if (!confirm("Remover este apontamento?")) return;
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
    // Atividades que vieram de OS somem junto e só voltam se a OS for editada e salva de novo.
    const osDaFicha = Array.from(new Set(apontamentos
      .filter(a => a.jornada_id === id && ((a as any).origem === "OS" || (a as any).os_id))
      .map(a => (a as any).numero_os || "OS sem número")));
    const avisoOS = osDaFicha.length
      ? `\n\nATENÇÃO: esta ficha tem atividades lançadas pela(s) ${osDaFicha.join(", ")}. Elas também serão removidas e só voltam se a OS for aberta e salva de novo.`
      : "";
    if (!confirm("Deseja realmente excluir este apontamento de mão de obra? Todas as atividades registradas nele também serão removidas." + avisoOS)) return;
    try {
      await localDb.delete("fichas_mao_obra", id);
      setFichas(prev => prev.filter(f => f.id !== id));
      setApontamentos(prev => prev.filter(a => a.jornada_id !== id));
      if (isOnline) {
        await excluirFichaMaoObra(id);
      }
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
          alert("Jornada duplicada com sucesso!");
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
            created_at: new Date().toISOString(),
            tempo_total_horas: 0,
            tempo_produtivo_horas: 0,
            tempo_ocioso_horas: 0,
            assinatura_mecanico: null
          } as FichaMaoObraItem;
          await localDb.put("fichas_mao_obra", dup);
          setFichas(prev => [dup, ...prev]);
          alert("Jornada duplicada offline com sucesso!");
        }
      }
    } catch (err) {
      console.error("Erro ao duplicar ficha:", err);
    }
  };

  // Fechar pela lista "Meus apontamentos": abre a jornada e a conferência com assinatura.
  const handleFecharFicha = (id: string) => {
    const alvo = fichas.find(f => f.id === id);
    if (!alvo) return;
    finalizarAoCarregar.current = id;
    handleEditFicha(alvo);
  };

  // Reabrir Jornada finalizada (admin)
  const handleReabrirJornada = async (id: string) => {
    if (!isOnline) {
      alert("Reabrir uma jornada requer conexão com a internet.");
      return;
    }
    if (!confirm("Reabrir esta jornada para edição?")) return;
    const res = await reabrirJornada(id);
    if ("error" in res && res.error) {
      alert(res.error);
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
      if (filtroCategoria.length > 0) {
        const atividadesDaFicha = apontamentos.filter(a => a.jornada_id === f.id);
        const temCategoria = atividadesDaFicha.some(a => filtroCategoria.includes(a.tipo_atividade));
        if (!temCategoria) return false;
      }
      if (filtroSupervisor && !f.supervisor?.toLowerCase().includes(filtroSupervisor.toLowerCase())) return false;
      const dataRef = f.data_jornada || f.created_at?.split("T")[0] || "";
      if (filtroDataInicio && dataRef < filtroDataInicio) return false;
      if (filtroDataFim && dataRef > filtroDataFim) return false;
      return true;
    });
  }, [fichasVisiveis, apontamentos, listaStatus, filtroMecanico, filtroPlaca, filtroCategoria, filtroSupervisor, filtroDataInicio, filtroDataFim]);

  const inputCls = "w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-semibold focus:ring-2 focus:ring-emerald-500 outline-none disabled:opacity-60 disabled:cursor-not-allowed";

  return (
    <div className="flex flex-col min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 p-3 sm:p-6 space-y-6 max-w-7xl mx-auto w-full">
      {/* ─── CABEÇALHO DO MÓDULO ─── */}
      <div className="flex items-center justify-between gap-4 flex-wrap bg-white dark:bg-slate-900 p-4 sm:p-6 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm">
        <div className="flex items-center gap-3">
          <div className="p-3 bg-emerald-600 text-white rounded-xl shadow-md flex items-center justify-center font-black">
            <Wrench size={24} />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-black uppercase text-emerald-600 dark:text-emerald-400 tracking-wider">
                EUNAMAN
              </span>
              <span className="text-[10px] bg-slate-100 dark:bg-slate-800 px-2 py-0.5 rounded font-bold text-slate-500">
                PWA Offline
              </span>
            </div>
            <h1 className="text-xl sm:text-2xl font-black uppercase tracking-tight">
              Apontamento Diário de Mão de Obra
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 font-medium">
              Cada atividade é registrada na hora — vários colaboradores podem apontar ao mesmo tempo, cada um pelo próprio celular.
            </p>
          </div>
        </div>

        {/* Voltar ao menu — só aparece quando já está dentro de uma seção */}
        {activeTab !== "menu" && (
          <button
            onClick={() => setActiveTab("menu")}
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-extrabold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-750 transition-colors"
          >
            <ArrowLeft size={15} />
            <span>Voltar</span>
          </button>
        )}
      </div>

      {/* ─── MENU DE CARDS (TELA INICIAL DO MÓDULO) ─── */}
      {activeTab === "menu" && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <button
            onClick={() => setActiveTab("form")}
            className="flex flex-col items-start gap-3 p-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm hover:shadow-md hover:border-emerald-300 dark:hover:border-emerald-800 transition-all text-left"
          >
            <div className="p-3 bg-emerald-600 text-white rounded-xl shadow-md">
              <PenTool size={22} />
            </div>
            <div>
              <h3 className="text-sm font-black uppercase tracking-tight">Apontamento do Dia</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">Registrar atividades da jornada</p>
            </div>
          </button>

          <button
            onClick={() => setActiveTab("historico")}
            className="flex flex-col items-start gap-3 p-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm hover:shadow-md hover:border-emerald-300 dark:hover:border-emerald-800 transition-all text-left"
          >
            <div className="p-3 bg-emerald-600 text-white rounded-xl shadow-md">
              <FileText size={22} />
            </div>
            <div>
              <h3 className="text-sm font-black uppercase tracking-tight">Meus apontamentos ({fichasVisiveis.length})</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">{qtdAbertos} em aberto · {qtdFechados} fechados{veTodos ? " · todos os colaboradores" : ""}</p>
            </div>
          </button>

          {veTodos && (
          <button
            onClick={() => setActiveTab("dashboard")}
            className="flex flex-col items-start gap-3 p-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm hover:shadow-md hover:border-emerald-300 dark:hover:border-emerald-800 transition-all text-left"
          >
            <div className="p-3 bg-emerald-600 text-white rounded-xl shadow-md">
              <BarChart2 size={22} />
            </div>
            <div>
              <h3 className="text-sm font-black uppercase tracking-tight">Dashboard</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">Gráficos e indicadores</p>
            </div>
          </button>
          )}

          {isAdmin && (
            <button
              onClick={() => setActiveTab("catalogos")}
              className="flex flex-col items-start gap-3 p-6 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm hover:shadow-md hover:border-emerald-300 dark:hover:border-emerald-800 transition-all text-left"
            >
              <div className="p-3 bg-emerald-600 text-white rounded-xl shadow-md">
                <Layers size={22} />
              </div>
              <div>
                <h3 className="text-sm font-black uppercase tracking-tight">Catálogos</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">Gerenciar listas do formulário</p>
              </div>
            </button>
          )}
        </div>
      )}

      {/* ─── ABA 1: APONTAMENTO DO DIA (NOVO OU CONTINUAÇÃO) ─── */}
      {activeTab === "form" && (
        <div className="bg-white dark:bg-slate-900 p-4 sm:p-8 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm space-y-8">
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
          {/* Topo do Formulário: Ficha Número & Live Status */}
          <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-4 gap-2 flex-wrap">
            <div className="flex items-center gap-3">
              <span className="text-lg font-black text-emerald-600 dark:text-emerald-400">
                {numeroFicha}
              </span>
              <span className={cn(
                "text-xs px-2.5 py-1 rounded-md font-extrabold",
                statusFicha === "Finalizado"
                  ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300"
                  : "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300"
              )}>
                {statusFicha}
              </span>
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 font-semibold flex items-center gap-2">
              <Clock size={14} />
              <span>{new Date().toLocaleDateString("pt-BR")} às {new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}</span>
            </div>
          </div>

          {!canEdit && (
            <div className="p-3 bg-slate-100 dark:bg-slate-800/60 border border-slate-300 dark:border-slate-700 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-300 flex items-center justify-between gap-3 flex-wrap">
              <span className="flex items-center gap-2"><Lock size={14} /> Jornada finalizada — somente leitura.</span>
              {isAdmin && editingId && (
                <button
                  type="button"
                  onClick={() => handleReabrirJornada(editingId)}
                  className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-white rounded-lg text-xs font-bold flex items-center gap-1.5"
                >
                  <RefreshCcw size={13} /> Reabrir Jornada
                </button>
              )}
            </div>
          )}

          {/* Seção 1: Dados do Colaborador */}
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <h3 className="text-sm font-extrabold uppercase text-slate-800 dark:text-slate-200 border-l-4 border-emerald-500 pl-3">
                👨‍🔧 1. Dados do Colaborador e da Jornada
              </h3>
              {dadosCompletos && (
                <button
                  type="button"
                  onClick={() => setDadosAbertos(v => !v)}
                  className="text-xs font-bold text-emerald-700 dark:text-emerald-400 flex items-center gap-1 hover:underline"
                >
                  {dadosAbertos ? <><ChevronUp size={14} /> Recolher</> : <><Pencil size={13} /> {canEdit ? "Editar dados" : "Ver dados"}</>}
                </button>
              )}
            </div>
            {!dadosAbertos && (
              <button
                type="button"
                onClick={() => setDadosAbertos(true)}
                className="w-full text-left p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 hover:border-emerald-400 grid grid-cols-2 sm:grid-cols-4 gap-x-4 gap-y-2"
              >
                {([
                  ["Colaborador", mecanicoNome],
                  ["Matrícula", mecanicoMatricula],
                  ["Turno", equipe],
                  ["Supervisor", supervisor],
                  ["Data", dataJornadaBR],
                  ["Jornada", `${horaInicioJornada} às ${horaFimJornada}`],
                ] as [string, string][]).map(([rot, val]) => (
                  <div key={rot} className="min-w-0">
                    <span className="block text-[9px] font-bold uppercase text-slate-500">{rot}</span>
                    <span className="block text-xs font-bold text-slate-800 dark:text-slate-100 truncate" title={val}>{val}</span>
                  </div>
                ))}
                <span className="col-span-2 sm:col-span-4 flex items-center gap-1 text-[10px] font-semibold text-slate-500"><ChevronDown size={12} /> Clique para ver ou alterar os dados</span>
              </button>
            )}
            {dadosAbertos && (
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Nome do Colaborador <span className="text-red-500">*</span>
                </label>
                <SearchableSelect
                  options={colaboradorOptions}
                  value={mecanicoNome}
                  onChange={selecionarColaborador}
                  disabled={!canEdit}
                  placeholder="Selecione o colaborador..."
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Matrícula <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  disabled={!canEdit}
                  value={mecanicoMatricula}
                  onChange={e => setMecanicoMatricula(e.target.value)}
                  placeholder="Ex: MEC-1234"
                  className={inputCls}
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Equipe / Turno <span className="text-red-500">*</span>
                </label>
                <SearchableSelect
                  options={equipeOptions}
                  value={equipe}
                  onChange={escolherEquipe}
                  disabled={!canEdit}
                  placeholder="Selecione o turno..."
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Supervisor Responsável <span className="text-red-500">*</span>
                </label>
                <SearchableSelect
                  options={supervisorOptions}
                  value={supervisor}
                  onChange={escolherSupervisor}
                  disabled={!canEdit}
                  placeholder="Selecione o supervisor..."
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Data <span className="text-red-500">*</span>
                </label>
                <input
                  type="date"
                  disabled={!canEdit}
                  value={dataJornada}
                  onChange={e => setDataJornada(e.target.value)}
                  className={inputCls}
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Início da Jornada <span className="text-red-500">*</span>
                </label>
                <input
                  type="time"
                  disabled={!canEdit}
                  value={horaInicioJornada}
                  onChange={e => setHoraInicioJornada(e.target.value)}
                  className={inputCls}
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Fim da Jornada <span className="text-red-500">*</span>
                </label>
                <input
                  type="time"
                  disabled={!canEdit}
                  value={horaFimJornada}
                  onChange={e => setHoraFimJornada(e.target.value)}
                  className={inputCls}
                />
              </div>
            </div>
            )}
            {fichaExistenteAviso && (
              <div className="rounded-xl border border-sky-300 dark:border-sky-500/30 bg-sky-50 dark:bg-sky-500/10 px-3 py-2 space-y-1">
                <p className="text-[11px] text-sky-800 dark:text-sky-300">
                  {fichaExistenteAviso.mecanico_nome} já tem a ficha <b>{fichaExistenteAviso.numero_ficha}</b> em {dataBRFicha(dataJornada)}
                  {fichaExistenteAviso.status === "Finalizado" ? " (finalizada)" : ""}. É uma ficha por dia: os lançamentos vão para ela.
                </p>
                <button type="button" onClick={() => usarFichaExistente(fichaExistenteAviso)} className="text-[11px] font-black uppercase tracking-wide text-sky-700 dark:text-sky-300 underline">
                  Abrir ficha {fichaExistenteAviso.numero_ficha}
                </button>
              </div>
            )}
            {editingId && (
              <p className="text-[10px] text-slate-400 font-semibold flex items-center gap-1.5">
                <RefreshCcw size={11} /> Jornada em aberto — pode ser retomada de qualquer celular com o mesmo nome, na mesma data.
              </p>
            )}
          </div>

          {/* Seção 2 (Atividades), Seção 3 (Observações) e Botões de Ação só aparecem depois
              que o colaborador for identificado — revelação progressiva do formulário. */}
          {mecanicoNome.trim() && (
          <>
          {/* Seção 2: Atividades do Dia */}
          <div className="space-y-4 pt-2">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <h3 className="text-sm font-extrabold uppercase text-slate-800 dark:text-slate-200 border-l-4 border-emerald-500 pl-3">
                ⏱️ 2. Atividades do Dia — Histórico de Apontamentos
              </h3>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="px-3 py-1 bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300 rounded-xl font-black text-xs">
                  Total: {formatHorasHM(tempoTotalHorasCalculado)}
                </span>
                <span className="px-3 py-1 bg-indigo-100 dark:bg-indigo-900/40 text-indigo-700 dark:text-indigo-300 rounded-xl font-black text-xs">
                  Produtivo: {formatHorasHM(tempoProdutivoCalculado)}
                </span>
                <span className="px-3 py-1 bg-orange-100 dark:bg-orange-900/40 text-orange-700 dark:text-orange-300 rounded-xl font-black text-xs">
                  Improdutivo: {formatHorasHM(tempoOciosoCalculado)}
                </span>
              </div>
            </div>

            {minutosSemApontamento > 0 && (
              <div className="p-2.5 bg-red-50 dark:bg-red-950/20 border border-red-200 dark:border-red-900/40 rounded-xl text-[11px] text-red-600 dark:text-red-400 flex items-start gap-2">
                <AlertCircle size={14} className="shrink-0 mt-0.5" />
                <span>
                  <b>Existem períodos da jornada sem atividade apontada ({formatDuracaoMin(minutosSemApontamento)}):</b>{" "}
                  {lacunasAteAgora.map(l => `${l.inicio}–${l.fim}`).join(" · ")}
                </span>
              </div>
            )}
            {atividadesEmAndamento.length > 0 && (
              <div className="p-2.5 bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900/40 rounded-xl text-[11px] text-amber-700 dark:text-amber-300 flex items-center gap-2">
                <Clock size={14} />
                {atividadesEmAndamento.length === 1 ? "1 atividade em andamento" : `${atividadesEmAndamento.length} atividades em andamento`} (sem horário final).
              </div>
            )}

            {/* Rascunho da atividade sendo apontada agora */}
            {draftAtividade && canEdit && (
              <div id="apontar-atividade" className="scroll-mt-24 p-3 rounded-xl border-2 border-emerald-400 dark:border-emerald-600 bg-emerald-50/50 dark:bg-emerald-950/20 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setRegistrarAbertoManual(!registrarAberto)}
                    aria-expanded={registrarAberto}
                    className="flex-1 flex items-center gap-1.5 text-left py-0.5"
                  >
                    {registrarAberto ? <ChevronUp size={14} className="text-slate-500 shrink-0" /> : <ChevronDown size={14} className="text-slate-500 shrink-0" />}
                    <span className="text-xs font-extrabold uppercase text-slate-700 dark:text-slate-200">
                      {editandoAtividadeExistente ? "Editando atividade" : "Registrar atividade"}
                    </span>
                    {!registrarAberto && draftComConteudo && (
                      <span className="text-[10px] font-bold uppercase text-amber-600 dark:text-amber-400">não registrada</span>
                    )}
                  </button>
                  {!editandoAtividadeExistente && draftComConteudo && (
                    <button type="button" onClick={handleLimparDraft} className="text-[11px] font-bold text-red-600 dark:text-red-400 underline underline-offset-2">
                      Limpar
                    </button>
                  )}
                </div>
                {registrarAberto && (<>
                {draftAtividade.apontamento_codigo && !listaApontamentoAberta ? (
                  <div>
                    <span className="block text-[9px] font-bold text-slate-500 uppercase mb-1">Apontamento <span className="text-red-500">*</span></span>
                    <button
                      type="button"
                      onClick={() => setListaApontamentoAberta(true)}
                      className={cn(
                        "w-full text-left px-3 py-2.5 rounded-lg border flex items-center gap-3",
                        draftAtividade.produtivo
                          ? "border-emerald-500 bg-emerald-100 dark:bg-emerald-900/40"
                          : "border-amber-500 bg-amber-100 dark:bg-amber-900/40"
                      )}
                    >
                      <CheckCircle2 size={16} className={cn("shrink-0", draftAtividade.produtivo ? "text-emerald-600" : "text-amber-600")} />
                      <span className={cn("text-[10px] font-black uppercase shrink-0", draftAtividade.produtivo ? "text-emerald-700 dark:text-emerald-300" : "text-amber-700 dark:text-amber-300")}>
                        {draftAtividade.produtivo ? "Produtivo" : "Improdutivo"}
                      </span>
                      <span className="flex-1 min-w-0 text-xs font-bold text-slate-800 dark:text-slate-100 truncate">
                        <span className="font-mono text-[10px] text-slate-500 mr-1.5">{draftAtividade.apontamento_codigo}</span>
                        {draftAtividade.tipo_atividade}
                      </span>
                      <span className="text-[11px] font-bold text-emerald-700 dark:text-emerald-400 flex items-center gap-1 shrink-0"><Pencil size={12} /> Trocar</span>
                    </button>
                  </div>
                ) : (<>
                <div>
                  <div>
                    <span className="block text-[9px] font-bold text-slate-500 uppercase mb-1">Apontamento <span className="text-red-500">*</span></span>
                    <div className="grid grid-cols-2 gap-2">
                      {(["PRODUTIVO", "IMPRODUTIVO"] as const).map(g => (
                        <button
                          key={g}
                          type="button"
                          onClick={() => escolherGrupoApontamento(g)}
                          className={cn(
                            "py-2 rounded-lg text-xs font-black uppercase border transition-colors",
                            grupoAtivo === g
                              ? (g === "PRODUTIVO" ? "bg-emerald-600 border-emerald-600 text-white" : "bg-amber-500 border-amber-500 text-white")
                              : "bg-white dark:bg-slate-800 border-slate-300 dark:border-slate-600 text-slate-600 dark:text-slate-300 hover:border-slate-400"
                          )}
                        >
                          {g === "PRODUTIVO" ? "Produtivo" : "Improdutivo"}
                        </button>
                      ))}
                    </div>
                    {!grupoAtivo && (
                      <p className="mt-1 text-[10px] text-slate-500">Clique em Produtivo ou Improdutivo para ver as descrições.</p>
                    )}
                  </div>
                </div>

                {grupoAtivo && (
                  <div className="max-h-64 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-1.5 pr-0.5">
                    {apontamentosDoGrupo.map((c: any) => {
                      const sel = draftAtividade.apontamento_codigo === c.codigo;
                      return (
                        <button
                          key={c.codigo}
                          type="button"
                          onClick={() => handleSelecionarApontamento(c.codigo)}
                          className={cn(
                            "text-left px-3 py-2 rounded-lg border text-xs font-bold flex items-center gap-2 transition-colors",
                            sel
                              ? (grupoAtivo === "PRODUTIVO"
                                  ? "border-emerald-500 bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200"
                                  : "border-amber-500 bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200")
                              : "border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:border-slate-400"
                          )}
                        >
                          <span className="font-mono text-[10px] text-slate-400 shrink-0">{c.codigo}</span>
                          <span className="flex-1">{c.descricao}</span>
                          {sel && <CheckCircle2 size={14} className="shrink-0" />}
                        </button>
                      );
                    })}
                    {apontamentosDoGrupo.length === 0 && (
                      <p className="text-[11px] text-slate-500">Nenhuma descrição cadastrada neste grupo.</p>
                    )}
                  </div>
                )}
                </>)}

                <div className="grid grid-cols-1 gap-2">
                  <div>
                    <span className="block text-[9px] font-bold text-slate-500 uppercase mb-1">Observação *</span>
                    <input
                      type="text"
                      value={draftAtividade.descricao}
                      onChange={e => updateDraftCampo("descricao", e.target.value)}
                      placeholder="Detalhe extra sobre a atividade..."
                      className={inputCls}
                    />
                  </div>
                </div>

                {/* Local da atividade: módulo + frente, ou fora do módulo (com descrição) */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div className={draftAtividade.fora_modulo ? "sm:col-span-2" : ""}>
                    <span className="block text-[9px] font-bold text-slate-500 uppercase mb-1">Módulo *</span>
                    <SearchableSelect
                      options={[...moduloOptions, { value: FORA_MODULO, label: "ATIVIDADE FORA DO MÓDULO" }]}
                      value={draftAtividade.fora_modulo ? FORA_MODULO : (draftAtividade.modulo || "")}
                      onChange={v => escolherLocalAtividade("modulo", v)}
                      placeholder="Selecione o módulo..."
                    />
                  </div>
                  {!draftAtividade.fora_modulo && (
                    <div>
                      <span className="block text-[9px] font-bold text-slate-500 uppercase mb-1">Frente de Trabalho *</span>
                      <SearchableSelect
                        options={[...frenteTrabalhoOptions, { value: FORA_MODULO, label: "ATIVIDADE FORA DO MÓDULO" }]}
                        value={draftAtividade.frente_trabalho || ""}
                        onChange={v => escolherLocalAtividade("frente_trabalho", v)}
                        placeholder="Selecione a frente..."
                      />
                    </div>
                  )}
                </div>
                {draftAtividade.fora_modulo && (
                  <div className="p-2.5 rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/30">
                    <span className="block text-[9px] font-bold text-amber-700 dark:text-amber-300 uppercase mb-1">Atividade fora do módulo *</span>
                    <input
                      type="text"
                      value={draftAtividade.obs_fora_modulo || ""}
                      onChange={e => setDraftAtividade(prev => prev ? { ...prev, obs_fora_modulo: e.target.value } : prev)}
                      placeholder="Onde e o que foi feito..."
                      className={inputCls}
                    />
                  </div>
                )}

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 items-end">
                  <div>
                    <span className="block text-[9px] font-bold text-slate-500 uppercase">Início</span>
                    <input
                      type="time"
                      value={draftAtividade.hora_inicio || ""}
                      onChange={e => updateDraftCampo("hora_inicio", e.target.value)}
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <span className="block text-[9px] font-bold text-slate-500 uppercase">Término</span>
                    <input
                      type="time"
                      value={draftAtividade.hora_fim || ""}
                      onChange={e => updateDraftCampo("hora_fim", e.target.value)}
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <span className="block text-[9px] font-bold text-slate-500 uppercase">Duração</span>
                    <div className={cn("p-1.5 rounded-lg font-black text-xs text-center tabular-nums", validacaoDraft.erro ? "bg-red-100 dark:bg-red-950/40 text-red-700 dark:text-red-300" : "bg-emerald-100/60 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300")}>
                      {validacaoDraft.erro ? "inválida" : duracaoDraftMin == null ? (draftAtividade.hora_inicio ? "em andamento" : "--:--") : formatDuracaoMin(duracaoDraftMin)}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={savingAtividade || !!conflitoDraft || !!validacaoDraft.erro}
                      onClick={handleRegistrarAtividade}
                      className="flex-1 px-3 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 shadow disabled:opacity-60"
                    >
                      <Save size={13} /> {savingAtividade ? "Salvando..." : "Registrar"}
                    </button>
                    <button
                      type="button"
                      onClick={handleCancelarDraft}
                      className="p-2 text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg"
                    >
                      <X size={16} />
                    </button>
                  </div>
                </div>

                {(validacaoDraft.erro || conflitoDraft) && (
                  <div className="p-2 bg-red-50 dark:bg-red-950/20 border border-red-200 dark:border-red-900/40 rounded-lg text-[11px] font-bold text-red-600 dark:text-red-400 flex items-center gap-1.5">
                    <AlertCircle size={13} className="shrink-0" />
                    {validacaoDraft.erro || `Esse horário sobrepõe "${conflitoDraft!.tipo_atividade}" (${conflitoDraft!.hora_inicio} → ${conflitoDraft!.hora_fim || "em andamento"}). Ajuste o horário.`}
                  </div>
                )}
                {!validacaoDraft.erro && !conflitoDraft && validacaoDraft.aviso && (
                  <div className="p-2 bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900/40 rounded-lg text-[11px] font-semibold text-amber-700 dark:text-amber-300 flex items-center gap-1.5">
                    <AlertCircle size={13} className="shrink-0" />
                    {validacaoDraft.aviso}
                  </div>
                )}
                </>)}
              </div>
            )}
          </div>

          {/* Seção 3: Observações */}
          <div className="space-y-2 pt-2">
            <h3 className="text-sm font-extrabold uppercase text-slate-800 dark:text-slate-200 border-l-4 border-emerald-500 pl-3">
              💬 3. Observações Gerais
            </h3>
            <textarea
              rows={3}
              disabled={!canEdit}
              value={observacoes}
              onChange={e => setObservacoes(e.target.value)}
              placeholder="Ex: Peça indisponível no estoque, aguardando autorização do supervisor..."
              className={inputCls}
            />
          </div>

          {/* Atividades já registradas (histórico do dia) */}
          <div className="space-y-2">
            {apontamentosDaJornada
              .filter(atv => atv.id !== draftAtividade?.id)
              .map(atv => (
                <div
                  key={atv.id}
                  className={cn(
                    "p-3 rounded-xl border flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4",
                    (atv.produtivo ?? isAtividadeProdutiva(atv.tipo_atividade))
                      ? "bg-indigo-50/40 dark:bg-indigo-950/10 border-indigo-200 dark:border-indigo-900/40"
                      : "bg-orange-50/40 dark:bg-orange-950/10 border-orange-200 dark:border-orange-900/40"
                  )}
                >
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      {atv.apontamento_codigo && <span className="text-[9px] font-mono font-black text-slate-400">#{atv.apontamento_codigo}</span>}
                      <span className="text-xs font-black text-slate-800 dark:text-slate-100">{atv.tipo_atividade}</span>
                      {atv.tipo_manutencao && <span className="text-[9px] font-bold text-slate-500 bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded uppercase">{atv.tipo_manutencao}</span>}
                      {atv.placa && <span className="text-[10px] font-mono font-bold text-slate-500 bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">{atv.placa}</span>}
                      <span className="text-[10px] font-bold text-slate-500">{atv.hora_inicio || "—"} → {atv.hora_fim || "—"} ({formatMinutos(atv.tempo_gasto_minutos)})</span>
                    </div>
                    {atv.descricao && <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5">{atv.descricao}</p>}
                    {localDaAtividade(atv) && <p className={cn("text-[10px] font-bold mt-0.5", atv.fora_modulo ? "text-amber-600" : "text-slate-500")}>Local: {localDaAtividade(atv)}</p>}
                    <p className="text-[9px] text-slate-400 mt-1">
                      {(atv as any)._isPendingSync
                        ? "Aguardando sincronização..."
                        : atv.criado_em
                          ? `Registrado em ${new Date(atv.criado_em).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}${atv.registrado_por_nome ? ` por ${atv.registrado_por_nome}` : ""}`
                          : null}
                    </p>
                  </div>
                  {canEdit && (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleEditarAtividade(atv)}
                        className="p-1.5 text-slate-400 hover:text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950/30 rounded-lg"
                      >
                        <Pencil size={14} />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleExcluirAtividade(atv.id)}
                        className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 rounded-lg"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  )}
                </div>
              ))}

            {apontamentosDaJornada.length === 0 && !draftAtividade && (
              <p className="text-xs text-slate-400 italic">Nenhuma atividade apontada ainda.</p>
            )}
          </div>

          {/* Botões de Ação Principais */}
          {canEdit && (
            <div className="flex items-center justify-between gap-3 pt-6 border-t border-slate-200 dark:border-slate-800 flex-wrap">
              <button
                type="button"
                onClick={resetForm}
                className="px-4 py-2.5 bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-extrabold text-xs rounded-xl hover:bg-slate-300 transition"
              >
                Nova Jornada
              </button>

              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={() => handleSaveFicha(false)}
                  className="px-4 py-2.5 bg-amber-600 hover:bg-amber-500 text-white font-extrabold text-xs rounded-xl shadow transition active:scale-95 flex items-center gap-1.5"
                >
                  💾 Salvar Cabeçalho
                </button>

                <button
                  type="button"
                  onClick={abrirFinalizacao}
                  className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white font-extrabold text-xs rounded-xl shadow-lg transition active:scale-95 flex items-center gap-1.5"
                >
                  <ShieldCheck size={16} /> Finalizar apontamento
                </button>
              </div>
            </div>
          )}
          </>
          )}
        </div>
      )}

      {/* ─── ABA 2: HISTÓRICO DE JORNADAS ─── */}
      {activeTab === "historico" && (
        <div className="space-y-4">
          <div className="flex items-center gap-2 flex-wrap">
            {([["aberto", `Em aberto (${qtdAbertos})`], ["fechado", `Fechados (${qtdFechados})`]] as const).map(([k, rot]) => (
              <button
                key={k}
                type="button"
                onClick={() => setListaStatus(k)}
                className={cn(
                  "px-4 py-2 rounded-xl text-xs font-black uppercase border transition-colors",
                  listaStatus === k
                    ? (k === "aberto" ? "bg-amber-500 border-amber-500 text-white" : "bg-emerald-600 border-emerald-600 text-white")
                    : "bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-slate-400"
                )}
              >
                {rot}
              </button>
            ))}
            <span className="text-[11px] text-slate-500">
              {veTodos ? "Apontamentos de todos os colaboradores." : "Somente os apontamentos lançados por você."}
            </span>
          </div>
          {/* Barra de Filtros Avançados — discreta, só expande ao clicar */}
          <div className="bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm space-y-3">
            <button
              type="button"
              onClick={() => setShowFiltros(v => !v)}
              className="flex items-center gap-2 text-xs font-extrabold uppercase text-slate-500 hover:text-slate-700 dark:hover:text-slate-300 transition-colors"
            >
              <Filter size={15} /> Filtros
            </button>
            {showFiltros && (
            <div className="grid grid-cols-1 sm:grid-cols-3 md:grid-cols-6 gap-2">
              <input
                type="text"
                placeholder="Colaborador..."
                value={filtroMecanico}
                onChange={e => setFiltroMecanico(e.target.value)}
                className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-semibold"
              />
              <input
                type="text"
                placeholder="Placa..."
                value={filtroPlaca}
                onChange={e => setFiltroPlaca(e.target.value)}
                className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-semibold"
              />
              <CheckboxMultiSelect
                values={filtroCategoria}
                onChange={setFiltroCategoria}
                options={categoriaFiltroOptions}
                placeholder="-- Todos os Apontamentos --"
                className="[&>button]:w-full [&>button]:max-w-none [&>button]:rounded-xl [&>button]:py-2"
              />
              <input
                type="text"
                placeholder="Supervisor..."
                value={filtroSupervisor}
                onChange={e => setFiltroSupervisor(e.target.value)}
                className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-semibold"
              />
              <input
                type="date"
                value={filtroDataInicio}
                onChange={e => setFiltroDataInicio(e.target.value)}
                className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-semibold"
              />
              <input
                type="date"
                value={filtroDataFim}
                onChange={e => setFiltroDataFim(e.target.value)}
                className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-semibold"
              />
            </div>
            )}
          </div>

          {/* Tabela de Histórico */}
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden">
            {fichasFiltradas.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-extrabold uppercase border-b border-slate-200 dark:border-slate-700">
                    <tr>
                      <th className="p-3">Data</th>
                      <th className="p-3">Número</th>
                      <th className="p-3">Colaborador</th>
                      <th className="p-3 text-center">Atividades</th>
                      <th className="p-3 text-center">Total</th>
                      <th className="p-3 text-center">Produtivo</th>
                      <th className="p-3 text-center">Ocioso</th>
                      <th className="p-3 text-center">Status</th>
                      <th className="p-3 text-right">Ações</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {fichasFiltradas.map((f) => {
                      const qtdAtividades = apontamentos.filter(a => a.jornada_id === f.id).length;
                      return (
                        <tr
                          key={f.id}
                          onClick={(e) => {
                            if (openMenuFichaId === f.id) {
                              fecharMenuFicha();
                            } else {
                              setMenuAnchorRect(e.currentTarget.getBoundingClientRect());
                              setOpenMenuFichaId(f.id);
                            }
                          }}
                          className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition cursor-pointer"
                        >
                          <td className="p-3 font-semibold">
                            {(f.data_jornada || f.created_at?.split("T")[0] || "").split("-").reverse().join("/")}
                          </td>
                          <td className="p-3 font-extrabold text-emerald-600 dark:text-emerald-400">
                            {f.numero_ficha}
                          </td>
                          <td className="p-3 font-bold">{f.mecanico_nome}</td>
                          <td className="p-3 text-center font-bold text-slate-600 dark:text-slate-300">{qtdAtividades}</td>
                          <td className="p-3 text-center font-black">{formatHorasHM(f.tempo_total_horas)}</td>
                          <td className="p-3 text-center font-bold text-indigo-600 dark:text-indigo-400">{formatHorasHM(f.tempo_produtivo_horas)}</td>
                          <td className="p-3 text-center font-bold text-orange-600 dark:text-orange-400">{formatHorasHM(f.tempo_ocioso_horas)}</td>
                          <td className="p-3 text-center">
                            <span className={cn(
                              "px-2.5 py-1 rounded-full text-[10px] font-black uppercase",
                              f.status === "Finalizado" ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300" : "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300"
                            )}>
                              {f.status === "Finalizado" ? "Fechado" : "Em aberto"}
                            </span>
                          </td>
                          <td className="p-3 text-right">
                            <MoreVertical size={16} className="ml-auto text-slate-400" />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="p-12 text-center text-slate-400 space-y-2">
                <FileText size={32} className="mx-auto text-slate-300" />
                <p className="font-semibold text-xs">{listaStatus === "aberto" ? "Nenhum apontamento em aberto." : "Nenhum apontamento fechado."}</p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ─── ABA 3: DASHBOARD DE PRODUTIVIDADE ─── */}
      {activeTab === "dashboard" && veTodos && (
        <MaoDeObraDashboard fichas={fichas} apontamentos={apontamentos} colaboradores={colaboradores} calendario={calendario} />
      )}

      {/* ─── ABA 4: CATÁLOGOS (ADMIN) ─── */}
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

      {/* MENU FLUTUANTE DE AÇÕES DO HISTÓRICO — via portal em document.body, ancorado à
          linha clicada e reposicionado com position: fixed. Assim ele nunca fica preso
          (cortado) pelo overflow-hidden/overflow-x-auto do card da tabela, mesmo quando a
          linha clicada é a última visível: nesse caso ele abre para cima em vez de para baixo. */}
      {openMenuFichaId && menuAnchorRect && mounted && typeof document !== "undefined" && (() => {
        const f = fichasFiltradas.find(x => x.id === openMenuFichaId);
        if (!f) return null;

        const MENU_WIDTH = 192;
        const MENU_HEIGHT_ESTIMATE = 220;
        const MARGIN = 8;
        const abrirParaCima = menuAnchorRect.bottom + MENU_HEIGHT_ESTIMATE > window.innerHeight;
        const top = abrirParaCima
          ? Math.max(MARGIN, menuAnchorRect.top - MENU_HEIGHT_ESTIMATE)
          : menuAnchorRect.bottom + 4;
        const left = Math.min(
          Math.max(MARGIN, menuAnchorRect.right - MENU_WIDTH),
          window.innerWidth - MENU_WIDTH - MARGIN
        );

        return createPortal(
          <>
            <div className="fixed inset-0 z-40" onClick={fecharMenuFicha} />
            <div
              style={{ position: "fixed", top, left, width: MENU_WIDTH }}
              className="z-50 py-1.5 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-700 shadow-xl text-left"
            >
              {/* Ficha aberta: "Continuar apontamento" vem primeiro. */}
              {f.status !== "Finalizado" && (
                <button
                  onClick={() => { handleEditFicha(f); fecharMenuFicha(); }}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
                >
                  <Pencil size={14} /> Continuar apontamento
                </button>
              )}
              <button
                onClick={() => { setSelectedFichaForPDF(f); fecharMenuFicha(); }}
                className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
              >
                <Printer size={14} /> Ver / Imprimir
              </button>
              {f.status === "Finalizado" && (
                <button
                  onClick={() => { handleEditFicha(f); fecharMenuFicha(); }}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
                >
                  <Pencil size={14} /> {isAdmin ? "Editar" : "Abrir"}
                </button>
              )}
              {f.status !== "Finalizado" && (
                <button
                  onClick={() => { fecharMenuFicha(); handleFecharFicha(f.id); }}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-bold text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 transition"
                >
                  <Lock size={14} /> Fechar apontamento
                </button>
              )}
              <button
                onClick={() => { handleDuplicateFicha(f.id); fecharMenuFicha(); }}
                className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
              >
                <Copy size={14} /> Duplicar
              </button>
              {isAdmin && f.status === "Finalizado" && (
                <button
                  onClick={() => { handleReabrirJornada(f.id); fecharMenuFicha(); }}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-bold text-amber-600 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/30 transition"
                >
                  <RefreshCcw size={14} /> Reabrir Jornada
                </button>
              )}
              {isAdmin && (
                <button
                  onClick={() => { handleDeleteFicha(f.id); fecharMenuFicha(); }}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-bold text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 transition"
                >
                  <Trash2 size={14} /> Excluir
                </button>
              )}
            </div>
          </>,
          document.body
        );
      })()}

      {/* FINALIZAÇÃO — conferência, identificação e assinatura */}
      {finalizacaoAberta && createPortal(
        <div className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-black/60" onClick={() => { if (!finalizando) setFinalizacaoAberta(false); }}>
          <div className="w-full max-w-lg max-h-[92vh] overflow-y-auto rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-5 space-y-4" onClick={e => e.stopPropagation()}>
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-slate-800 dark:text-slate-100">Finalizar apontamento</h3>
                <p className="text-xs text-slate-500">{numeroFicha} · {mecanicoNome} · {dataJornada.split("-").reverse().join("/")} · jornada {horaInicioJornada} às {horaFimJornada}</p>
              </div>
              <button type="button" disabled={finalizando} onClick={() => setFinalizacaoAberta(false)} className="p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"><X size={18} /></button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {([
                ["Total", formatHorasHM(tempoTotalHorasCalculado), "text-slate-800 dark:text-slate-100"],
                ["Produtivo", formatHorasHM(tempoProdutivoCalculado), "text-emerald-600 dark:text-emerald-400"],
                ["Improdutivo", formatHorasHM(tempoOciosoCalculado), "text-amber-600 dark:text-amber-400"],
                ["Atividades", String(apontamentosDaJornada.length), "text-slate-800 dark:text-slate-100"],
              ] as [string, string, string][]).map(([rot, val, cor]) => (
                <div key={rot} className="rounded-xl border border-slate-200 dark:border-slate-800 px-3 py-2">
                  <p className={cn("text-base font-bold tabular-nums", cor)}>{val}</p>
                  <p className="text-[10px] uppercase tracking-wide text-slate-500">{rot}</p>
                </div>
              ))}
            </div>
            {lacunasJornadaInteira.length > 0 ? (
              <div className="space-y-2">
                <div className="p-3 rounded-xl border border-red-200 dark:border-red-900/50 bg-red-50 dark:bg-red-950/25 text-xs text-red-700 dark:text-red-300">
                  <p className="font-semibold">Períodos da jornada sem apontamento ({formatDuracaoMin(lacunasJornadaInteira.reduce((a, l) => a + l.minutos, 0))}):</p>
                  <p className="mt-1 tabular-nums">{lacunasJornadaInteira.map(l => `${l.inicio} às ${l.fim} (${formatDuracaoMin(l.minutos)})`).join(" · ")}</p>
                </div>
                <label className="block text-[10px] font-bold text-slate-500 uppercase">Justificativa dos períodos sem apontamento *</label>
                <textarea rows={3} value={justificativaLacunas} onChange={e => setJustificativaLacunas(e.target.value)} className={inputCls} placeholder="Explique o que aconteceu nesses horários (ou registre as atividades que faltaram)." />
              </div>
            ) : (
              <p className="p-3 rounded-xl border border-emerald-200 dark:border-emerald-900/50 bg-emerald-50 dark:bg-emerald-950/20 text-xs text-emerald-700 dark:text-emerald-300">Toda a jornada está apontada.</p>
            )}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Mecânico</label>
                <p className="px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 text-xs font-semibold">{mecanicoNome}</p>
              </div>
              <div>
                <label className="block text-[10px] font-bold text-slate-500 uppercase mb-1">Matrícula *</label>
                <input type="text" value={matriculaAssinatura} onChange={e => setMatriculaAssinatura(e.target.value)} className={inputCls} />
              </div>
            </div>
            <SignaturePad label="Assinatura do mecânico" required value={assinaturaImg} onChange={setAssinaturaImg} />
            <label className="flex items-start gap-2.5 text-xs text-slate-600 dark:text-slate-300">
              <input type="checkbox" checked={confirmaVeracidade} onChange={e => setConfirmaVeracidade(e.target.checked)} className="mt-0.5 h-4 w-4 accent-emerald-600" />
              <span>Confirmo que as atividades e os horários deste apontamento estão corretos. Ao finalizar, o apontamento do dia não poderá mais ser alterado.</span>
            </label>
            <div className="flex justify-end gap-2">
              <button type="button" disabled={finalizando} onClick={() => setFinalizacaoAberta(false)} className="px-4 py-2.5 rounded-xl text-xs font-bold bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300">Voltar e corrigir</button>
              <button type="button" disabled={finalizando} onClick={confirmarFinalizacao} className="px-5 py-2.5 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-50 flex items-center gap-1.5">
                <ShieldCheck size={15} /> {finalizando ? "Finalizando..." : "Assinar e finalizar"}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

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
