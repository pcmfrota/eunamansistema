"use client";

import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { X, Printer, Clock, Maximize2 } from "lucide-react";
import { createClient } from "@/utils/supabase/client";
import { salvarOuCompartilharBlob } from "@/lib/pdf-share";
import { htmlFichaOS, gerarBlobFichaOS } from "@/lib/fichaOS";

// ─── Types ───────────────────────────────────────────────────────────────────
export type OSFichaData = {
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
  km?: number | null;
  foto_horimetro?: string | null;
  foto_km?: string | null;
  operacao_tipo: string | null;
  local: string | null;
  classe: string | null;
  foi_enviado_reserva: boolean | null;
  qual_reserva?: string | null;
  horas_reserva_chegou?: string | null;
  horario_parada?: string | null;
  motivo: string | null;
  sistema: string | null;
  sub_sistema: string | null;
  componente: string | null;
  observacoes: string | null;
  equipamento_id: string;
  horas_impacto_do?: number;
  mecanicos?: string[] | null;
  created_at?: string | null;
  created_by_nome?: string | null;
  // Várias atividades na mesma OS (cada uma pode ser de um mecânico diferente) — quando
  // presente, substitui `descricao` (texto único concatenado) na seção "Descrição das
  // Atividades" da ficha. OS antigas/sem esse campo continuam exibindo só `descricao`.
  descricoes_atividade?: {
    descricao: string;
    hora_inicio?: string | null;
    hora_fim?: string | null;
    foto?: string | null;
    mecanico_nome?: string | null;
    mecanico_matricula?: string | null;
    mecanico_assinatura?: string | null;
    mecanico_id?: string | null;
    data?: string | null;
    pausas?: { inicio?: string | null; fim?: string | null }[] | null;
  }[] | null;
  aprovado?: boolean | null;
  aprovado_por_nome?: string | null;
  aprovado_em?: string | null;
  aprovado_pcm?: boolean | null;
  aprovado_pcm_por_nome?: string | null;
  aprovado_pcm_em?: string | null;
  aprovado_supervisor?: boolean | null;
  aprovado_supervisor_por_nome?: string | null;
  aprovado_supervisor_em?: string | null;
  // Pode ser JSON { mecanicos: string[], matriculas: string[], cargos: Record<string,
  // {nome,matricula,assinatura}> } (novo) ou { mecanicos: string[], cargos: Record<string,
  // string> } (formato anterior) ou string simples (bem antigo)
  assinatura_mecanico?: string | null;
  fotos?: string[] | null;
  // fallback fields from OrdemServicoResumo
  veiculo_placa?: string | null;
  equipamento?: { placa?: string | null } | null;
};

// ─── Helpers ─────────────────────────────────────────────────────────────────
function fmtDT(s: string | null | undefined) {
  if (!s) return "—";
  const clean = s.slice(0, 16);
  if (!clean.includes("T")) return s;
  const [datePart, timePart] = clean.split("T");
  const [y, m, d] = datePart.split("-");
  return `${d}/${m}/${y} ${timePart}`;
}

function diffEmMinutos(abertura: string, fechamento: string | null): number {
  const agora = new Date();
  const ontem = new Date(agora);
  ontem.setDate(ontem.getDate() - 1);
  ontem.setHours(23, 59, 59, 999);

  const dFim = fechamento ? new Date(fechamento) : ontem;
  const diff = Math.floor(
    (dFim.getTime() - new Date(abertura).getTime()) / 60000
  );
  return diff > 0 ? diff : 0;
}

function formatMinutesToHms(totalMin: number): string {
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

// Mesma duração de `formatMinutesToHms`, só que escrita por extenso (dias/horas/min) —
// um "497:42" não deixa óbvio que são quase 21 dias parado, isso deixa.
function formatDiasHorasMin(totalMin: number): string {
  const dias = Math.floor(totalMin / 1440);
  const horas = Math.floor((totalMin % 1440) / 60);
  const min = totalMin % 60;
  const partes: string[] = [];
  if (dias > 0) partes.push(`${dias}d`);
  partes.push(`${horas}h`);
  partes.push(`${min}min`);
  return partes.join(" ");
}

function parseLocal(dateStr: string | null): number {
  if (!dateStr) return 0;
  // Tenta formato PT-BR legado: DD/MM/YYYY HH:mm — o parser nativo do Date não entende isso.
  const matchBR = dateStr.match(/(\d{2})\/(\d{2})\/(\d{4}) (\d{2}):(\d{2})/);
  if (matchBR) {
    return new Date(
      parseInt(matchBR[3]),
      parseInt(matchBR[2]) - 1,
      parseInt(matchBR[1]),
      parseInt(matchBR[4]),
      parseInt(matchBR[5])
    ).getTime();
  }
  // ISO (com ou sem timezone, ex: "...+00:00" vindo do Postgres timestamptz) — o parser
  // nativo já respeita o offset gravado. A reconstrução manual que existia aqui antes
  // descartava esse offset e tratava os números como se já fossem hora local, criando
  // um erro sistemático de 3h (o fuso de Brasília) em cada OS.
  return new Date(dateStr).getTime();
}

function getPlaca(os: OSFichaData): string {
  const p = (
    os.placa ||
    os.veiculo_placa ||
    os.equipamento?.placa ||
    ""
  ).trim().toUpperCase();
  return p || "—";
}

// ─── OSFichaModal  ────────────────────────────────────────────────────────────
interface OSFichaModalProps {
  os: OSFichaData;
  onClose: () => void;
  pdfAction?: 'download' | 'share' | 'print' | null;
}

export default function OSFichaModal({ os: osProp, onClose, pdfAction = null }: OSFichaModalProps) {
  const [minutosDO, setMinutosDO] = useState<number | null>(null);
  const [imagensOS, setImagensOS] = useState<Partial<OSFichaData> | null>(null);
  // O PDF só pode ser gerado depois que fotos/assinaturas chegarem (senão sai sem a página
  // de evidências e sem assinaturas).
  const [imagensProntas, setImagensProntas] = useState(false);

  // Fotos/assinatura saíram da listagem em massa de OS (ver lib/offline-sync.ts) pra não
  // estourar a cota de saída do Supabase — busca elas à parte só quando a ficha é aberta.
  useEffect(() => {
    setImagensOS(null);
    setImagensProntas(false);
    if (!osProp?.id) {
      setImagensProntas(true);
      return;
    }
    const supabase = createClient();
    Promise.resolve(
      supabase
        .from("ordens_servico")
        .select("foto_horimetro, foto_km, fotos, assinatura_mecanico, descricoes_atividade, created_at")
        .eq("id", osProp.id)
        .maybeSingle()
    )
      .then(({ data }: { data: any }) => { if (data) setImagensOS(data as Partial<OSFichaData>); })
      .catch(() => {})
      .finally(() => setImagensProntas(true));
  }, [osProp?.id]);

  const os = { ...osProp, ...(imagensOS || {}) };

  // Desserializa assinaturas: suporta JSON estruturado (novo, com matrículas/cargos{nome,
  // matricula,assinatura}), o formato anterior (cargo = string simples só com a assinatura),
  // JSON array ou string simples bem antiga.
  type CargoDadoFicha = { nome: string; matricula: string; assinatura: string };
  const { assinaturas, matriculas, sigCargos } = (() => {
    const raw = os.assinatura_mecanico || "";
    if (!raw) return { assinaturas: [] as string[], matriculas: [] as string[], sigCargos: {} as Record<string, CargoDadoFicha> };
    try {
      const p = JSON.parse(raw);
      if (p && typeof p === 'object' && !Array.isArray(p) && 'mecanicos' in p) {
        const cargosRaw: Record<string, any> = p.cargos || {};
        const cargos: Record<string, CargoDadoFicha> = {};
        Object.entries(cargosRaw).forEach(([key, val]) => {
          cargos[key] = typeof val === 'string' ? { nome: '', matricula: '', assinatura: val } : (val as CargoDadoFicha);
        });
        return { assinaturas: p.mecanicos || [], matriculas: p.matriculas || [], sigCargos: cargos };
      }
      if (Array.isArray(p)) return { assinaturas: p, matriculas: [], sigCargos: {} };
    } catch {}
    return { assinaturas: [raw], matriculas: [], sigCargos: {} }; // string simples antiga
  })();

  // Blocos de "Descrição das Atividades" — cada um pode ser de um mecânico diferente (ver
  // field-app, onde cada bloco tem sua própria assinatura). OS sem esse campo (lançadas
  // antes dele existir, ou pelo site que ainda só tem um textarea único) caem no fallback
  // de um bloco único com o texto legado de `descricao`.
  const blocosDescricao = Array.isArray(os.descricoes_atividade) && os.descricoes_atividade.length > 0
    ? os.descricoes_atividade
    : null;

  const CARGOS_LABELS: Record<string, string> = {
    encarregado: "Encarregado / Supervisor",
    pcm: "PCM / Planejamento",
    operador: "Operador / Motorista",
    supervisor_suzano: "Supervisor / Autorizador / Suzano",
  };


  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [onClose]);

  // Cálculo dinâmico de DO caso não venha pronto
  useEffect(() => {
    // Se já temos o valor calculado (vindo da action/dashboard), usamos ele
    if (os.horas_impacto_do !== undefined && os.horas_impacto_do !== null) {
      setMinutosDO(Math.round(os.horas_impacto_do * 60));
      return;
    }

    async function fetchAndCalc() {
      try {
        const placaRaw = getPlaca(os);
        if (placaRaw === "—") {
          setMinutosDO(0);
          return;
        }

        const supabase = createClient();
        // Busca na tabela de escala_frota para pegar a escala correta
        const { data: escala } = await supabase
          .from("escala_frota")
          .select(`
            periodo_inicio,
            periodo_fim,
            carga_horaria
          `)
          .eq("placa", placaRaw.toUpperCase())
          .single();

        const start = parseLocal(os.horario_parada || os.data_abertura);
        
        const agora = new Date();
        const ontem = new Date(agora);
        ontem.setDate(ontem.getDate() - 1);
        ontem.setHours(23, 59, 59, 999);
        const endRaw = os.data_fechamento ? parseLocal(os.data_fechamento) : ontem.getTime();
        
        let endDO = endRaw;
        if (os.foi_enviado_reserva) {
          if (os.horas_reserva_chegou) {
            const resChegou = parseLocal(os.horas_reserva_chegou);
            if (resChegou > start && resChegou < endRaw) {
              endDO = resChegou;
            }
          } else {
            // Se foi enviado reserva mas não tem hora, assume impacto zero na operação
            // conforme regra: "não houve prejuizo na operação"
            endDO = start;
          }
        }

        if (!escala || (!escala.periodo_inicio && !escala.periodo_fim)) {
          setMinutosDO(Math.floor((endDO - start) / 60000));
          return;
        }

        // Se tem escala com horários, calcula interseção
        let totalMin = 0;
        const dInicio = new Date(start);
        const dFim = new Date(endDO);
        
        const [hS, minS] = (escala.periodo_inicio || "00:00").split(":").map(Number);
        const [hE, minE] = (escala.periodo_fim || "23:59").split(":").map(Number);

        for (let day = new Date(dInicio.getFullYear(), dInicio.getMonth(), dInicio.getDate()); day <= dFim; day.setDate(day.getDate() + 1)) {
          const y = day.getFullYear();
          const m = day.getMonth();
          const d = day.getDate();

          let sS = new Date(y, m, d, hS, minS || 0).getTime();
          let sE = new Date(y, m, d, hE, minE || 0).getTime();
          if (sE <= sS) sE += 86400000;

          const interS = Math.max(start, sS);
          const interE = Math.min(endDO, sE);

          if (interS < interE) {
            totalMin += Math.floor((interE - interS) / 60000);
          }
        }
        setMinutosDO(totalMin);
      } catch (err) {
        console.error("Erro ao calcular DO na ficha:", err);
        setMinutosDO(0);
      }
    }

    fetchAndCalc();
  }, [os]);

  const inicioParaCalc = os.horario_parada || os.data_abertura;
  const totalMinutosTempo =
    os.horas_manutencao != null
      ? Math.round(os.horas_manutencao * 60)
      : diffEmMinutos(inicioParaCalc, os.data_fechamento);
  const horasCalc = formatMinutesToHms(totalMinutosTempo);
  const tempoTotalCompleto = `${horasCalc} (${formatDiasHorasMin(totalMinutosTempo)})`;

  const placa = getPlaca(os);

  // Análise PCM (DM/DO) — só o site calcula (depende da escala da frota); entra na ficha única.
  const analisePCM = {
    dm: horasCalc,
    doTexto: minutosDO != null ? formatMinutesToHms(minutosDO) : "—",
    doPositivo: !!minutosDO && minutosDO > 0,
  };

  const handlePrint = () => {
    // Logo oficial (URL absoluta: a janela de impressão é um documento novo, about:blank).
    const logoUrl = `${window.location.origin}/logo-eunaman-full.png`;
    const win = window.open("", "_blank", "width=900,height=750");
    if (!win) return;
    win.document.write(`<!DOCTYPE html><html lang="pt-BR"><head>
      <meta charset="UTF-8"/>
      <title>O.S ${os.numero_os}</title>
      <style>
        @page { size: A4 portrait; margin: 8mm; }
        * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
        body { font-family: Arial, sans-serif; background: #fff; color: #000; margin: 0; padding: 0; }
        @media print { .ficha-pagina-2 { margin-top: 0 !important; } }
      </style>
    </head><body>
      ${htmlFichaOS(os as any, { logoUrl, analisePCM })}
    </body></html>`);
    win.document.close();
    setTimeout(() => {
      // Página 1 em UMA folha A4 (área útil ~1062 px com margem de 8 mm): se passar um pouco,
      // encolhe; as evidências já começam numa folha nova.
      try {
        const p1 = win.document.querySelector(".ficha-pagina-1") as HTMLElement | null;
        const h = p1?.scrollHeight || 0;
        const limite = 1062;
        if (h > limite && h <= limite * 1.5) (p1!.style as any).zoom = String((limite / h) * 0.98);
      } catch {}
      win.print();
      win.close();
    }, 700);
  };

  const [mounted, setMounted] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const pdfEmAndamentoRef = useRef(false);
  const [fotoExpandida, setFotoExpandida] = useState<string | null>(null);

  useEffect(() => { setMounted(true); }, []);

  useEffect(() => {
    // Trava: os dados da ficha atualizam enquanto o PDF é gerado (fotos chegando) e o efeito
    // rodava de novo, gerando um 2º PDF (que falhava ou baixava em dobro).
    if (pdfAction && minutosDO !== null && imagensProntas && !pdfEmAndamentoRef.current) {
      if (pdfAction !== "print") pdfEmAndamentoRef.current = true;
      if (pdfAction === "print") {
        handlePrint();
        onClose();
        return;
      }

      // Mostra o spinner ANTES de iniciar o processamento pesado
      setIsExporting(true);

      // Usa rAF + setTimeout para garantir que o React renderize o overlay
      // antes de bloquear a thread com html2canvas
      const runPdf = async () => {
        const filename = `OS_${os.numero_os}.pdf`;
        try {
          // Mesmo PDF do app de campo (lib/fichaOS.ts): página 1 + página 2 (evidências).
          const blob = await gerarBlobFichaOS(os as any, { analisePCM });
          await salvarOuCompartilharBlob(
            blob,
            filename,
            `OS ${os.numero_os}`,
            `Ficha da Ordem de Serviço ${os.numero_os}`,
            pdfAction as "download" | "share"
          );
        } catch (err: any) {
          console.error("Erro ao gerar/compartilhar PDF da OS:", err);
          alert("Erro ao gerar o PDF da OS: " + (err?.message || String(err)));
        } finally {
          pdfEmAndamentoRef.current = false;
          setIsExporting(false);
          onClose();
        }
      };

      // Aguarda 2 frames para o spinner ser pintado na tela antes de processar
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          setTimeout(runPdf, 50);
        });
      });
    }
  }, [pdfAction, minutosDO, imagensProntas, os]);

  if (!mounted) return null;

  return createPortal(
    <>
      {isExporting && (
        <div className="fixed inset-0 z-[1300] flex flex-col items-center justify-center bg-zinc-950/90 backdrop-blur-md text-white">
          <div className="flex flex-col items-center gap-4">
            <div className="w-12 h-12 border-4 border-emerald-500 border-t-transparent rounded-full animate-spin" />
            <h3 className="font-bold text-lg tracking-wide">Gerando PDF da OS...</h3>
            <p className="text-sm text-zinc-400">Preparando o arquivo para baixar e compartilhar</p>
          </div>
        </div>
      )}

      {fotoExpandida && (
        <div
          className="fixed inset-0 z-[1400] flex items-center justify-center p-4 bg-zinc-950/95 backdrop-blur-sm"
          onClick={() => setFotoExpandida(null)}
        >
          <button
            type="button"
            onClick={() => setFotoExpandida(null)}
            className="absolute top-4 right-4 p-2 rounded-full bg-white/10 hover:bg-white/20 text-white transition-colors"
          >
            <X size={22} />
          </button>
          <img
            src={fotoExpandida}
            alt="Foto ampliada"
            className="max-w-full max-h-full object-contain rounded-lg"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}

      <div id="ficha-print-root" className="fixed inset-0 z-[1200] flex items-center justify-center p-4 bg-zinc-950/80 backdrop-blur-md">
        {/* Backdrop close */}
        <div className="absolute inset-0 no-print" onClick={onClose} />

        {/* Container */}
        <div className="relative z-10 w-full max-w-3xl bg-white rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[95vh]">

          {/* Toolbar — oculto no print */}
          <div className="no-print flex items-center justify-between px-5 py-3 bg-[#1a5c1a] shrink-0">
            <div className="flex items-center gap-3">
              <div className="bg-white rounded-lg p-1 flex items-center justify-center w-16 h-10 overflow-hidden">
                <img src="/logo-eunaman-full.png" alt="EUNAMAN" className="w-full h-full object-contain" />
              </div>
              <div>
                <h1 className="text-white font-black text-base tracking-widest uppercase">
                  Ficha de O.S
                </h1>
                <p className="text-green-200 text-[11px]">Eunaman — Controle de Manutenção</p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={handlePrint}
                className="flex items-center gap-2 px-4 py-2 bg-white text-[#1a5c1a] font-bold rounded-xl text-sm hover:bg-green-50 transition-all shadow-sm"
              >
                <Printer size={16} />
                Imprimir O.S
              </button>
              <button
                onClick={onClose}
                className="p-2 rounded-xl hover:bg-green-800 text-white transition-colors"
              >
                <X size={18} />
              </button>
            </div>
          </div>

          {/* Scrollable ficha */}
          <div className="overflow-y-auto flex-1 bg-gray-50 p-4">
            {/* Ficha oficial — gerador único lib/fichaOS.ts (o mesmo do app de campo, da
                impressão e do PDF). Página 1: dados, atividades, mão de obra e assinaturas;
                página 2: evidências com descrição e executor. Toque numa foto para ampliar. */}
            <div
              id="ficha-os-print"
              onClick={(e) => {
                const t = e.target as HTMLElement;
                if (t.tagName === "IMG" && t.dataset.ampliar) setFotoExpandida((t as HTMLImageElement).src);
              }}
              dangerouslySetInnerHTML={{ __html: htmlFichaOS(os as any, { analisePCM }) }}
            />
          </div>
        </div>
      </div>
    </>,
    document.body
  );
}

// ─── Sub-componente: campo da ficha ─────────────────────────────────────────
function FP({
  label,
  value,
  bold = false,
  highlight = false,
}: {
  label: string;
  value: string;
  bold?: boolean;
  highlight?: boolean;
}) {
  return (
    <div className="flex flex-col gap-0.5 min-w-0">
      <label className="text-[9px] text-gray-500 uppercase tracking-wider font-semibold truncate">
        {label}
      </label>
      <span
        className={`text-[12px] border-b border-dotted border-gray-400 pb-0.5 break-words ${
          bold ? "font-black" : "font-semibold"
        } ${highlight ? "text-[#1a5c1a]" : "text-gray-800"}`}
      >
        {value}
      </span>
    </div>
  );
}
