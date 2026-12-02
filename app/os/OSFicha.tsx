"use client";

import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { X, Printer, Clock, Maximize2 } from "lucide-react";
import { createClient } from "@/utils/supabase/client";
import { salvarOuCompartilharBlob } from "@/lib/pdf-share";
import { htmlTabelaTempos, textoTempoAtividade } from "@/lib/fichaTempos";
import { dataLocal } from "@/lib/tempoAtividades";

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

  // Fotos/assinatura saíram da listagem em massa de OS (ver lib/offline-sync.ts) pra não
  // estourar a cota de saída do Supabase — busca elas à parte só quando a ficha é aberta.
  useEffect(() => {
    setImagensOS(null);
    if (!osProp?.id) return;
    const supabase = createClient();
    supabase
      .from("ordens_servico")
      .select("foto_horimetro, foto_km, fotos, assinatura_mecanico, descricoes_atividade, created_at")
      .eq("id", osProp.id)
      .maybeSingle()
      .then(({ data }: { data: any }) => { if (data) setImagensOS(data as Partial<OSFichaData>); })
      .catch(() => {});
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

  const handlePrint = () => {
    // Logo oficial de verdade (arquivo original, nunca recriada) — URL absoluta porque a
    // janela de impressão é um documento novo (about:blank), não herda o path relativo.
    const logoUrl = `${window.location.origin}/logo-eunaman-full.png`;

    const statusColor = (os.status === "Fechada" || os.status === "Concluída")
      ? { bg: "#d1fae5", text: "#065f46", border: "#6ee7b7" }
      : os.status === "Programado"
      ? { bg: "#ede9fe", text: "#5b21b6", border: "#c4b5fd" }
      : { bg: "#dbeafe", text: "#1e40af", border: "#93c5fd" };

    const rows = (label: string, value: string, bold = false, green = false) =>
      `<div style="padding:0 8px 8px 8px;display:flex;flex-direction:column;gap:2px;flex:1;">
        <label style="font-size:9px;color:#6b7280;text-transform:uppercase;letter-spacing:1px;font-weight:600;">${label}</label>
        <span style="font-size:12px;font-weight:${bold ? '900' : '600'};color:${green ? '#1a5c1a' : '#111827'};border-bottom:1px dotted #9ca3af;padding-bottom:2px;">${value}</span>
      </div>`;

    const secTitle = (t: string) =>
      `<div style="background:#1a5c1a;color:#fff;font-size:10px;font-weight:900;text-transform:uppercase;letter-spacing:1.5px;padding:4px 10px;">${t}</div>`;

    const fotosHTML = os.fotos && os.fotos.length > 0
      ? `<div style="border-bottom:1px solid #111;">
          ${secTitle("07. Evidências Fotográficas")}
          <div style="display:grid;grid-template-columns:repeat(5, 1fr);gap:8px;padding:8px 10px;">
            ${os.fotos.map(foto => `
              <div style="border:1px solid #e2e8f0;border-radius:4px;overflow:hidden;aspect-ratio:1;display:flex;align-items:center;justify-content:center;background:#000;height:100px;">
                <img src="${foto}" style="max-width:100%;max-height:100%;object-fit:cover;" />
              </div>
            `).join("")}
          </div>
         </div>`
      : "";

    const win = window.open("", "_blank", "width=900,height=750");
    if (!win) return;

    win.document.write(`<!DOCTYPE html><html lang="pt-BR"><head>
      <meta charset="UTF-8"/>
      <title>O.S ${os.numero_os}</title>
      <style>
        @page { size: A4 portrait; margin: 8mm; }
        * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
        body { font-family: Arial, sans-serif; font-size: 10px; background: #fff; color: #000; margin: 0; padding: 0; width: 100%; height: 100%; }
      </style>
    </head><body>
      <div id="print-container" style="border:1.5px solid #111; max-width: 100%; margin: 0 auto; height: auto; position: relative;">

        <!-- Cabeçalho -->
        <div style="display:flex;align-items:center;border-bottom:2px solid #111;padding:8px 12px;gap:12px;">
          <div style="width:140px;height:60px;flex-shrink:0;"><img src="${logoUrl}" style="width:100%;height:100%;object-fit:contain;" /></div>
          <div style="flex:1;text-align:center;">
            <h1 style="font-size:17px;font-weight:900;letter-spacing:3px;text-transform:uppercase;">FICHA DE ORDEM DE SERVIÇO</h1>
            <p style="font-size:10px;color:#6b7280;margin-top:3px;">CONTROLE DE MANUTENÇÃO DE FROTAS</p>
          </div>
          <div style="min-width:120px;text-align:right;">
            <p style="font-size:9px;color:#6b7280;text-transform:uppercase;font-weight:600;">Nº O.S</p>
            <p style="font-size:14px;font-weight:900;font-family:monospace;">${os.numero_os}</p>
            <p style="font-size:8px;color:#9ca3af;margin-top:2px;">Emitida em ${fmtDT(os.created_at || os.data_abertura)}</p>
            <span style="display:inline-block;padding:2px 10px;border-radius:12px;font-size:10px;font-weight:800;margin-top:4px;background:${statusColor.bg};color:${statusColor.text};border:1px solid ${statusColor.border};">${os.status || "Aberta"}</span>
          </div>
        </div>

        <!-- Identificação -->
        <div style="border-bottom:1px solid #111;">
          ${secTitle("01. Identificação do Equipamento")}
          <div style="display:flex;padding:8px 2px 4px 2px;">
            ${rows("Placa", placa, true)}
            ${rows("Módulo / Operação", os.modulo ? `${os.modulo}${os.operacao_tipo ? ` — ${os.operacao_tipo}` : ''}` : os.operacao_tipo || "—")}
            ${rows("Local", os.local || "—")}
            ${rows("Horímetro", os.horimetro != null ? String(os.horimetro) : "—")}
            ${rows("KM", os.km != null ? String(os.km) : "—")}
          </div>
          ${(os.foto_horimetro || os.foto_km) ? `
          <div style="display:flex;gap:8px;padding:0 10px 8px 10px;">
            ${os.foto_horimetro ? `
              <div style="flex:1;">
                <p style="font-size:8px;color:#6b7280;text-transform:uppercase;letter-spacing:1px;font-weight:600;margin:0 0 3px 0;">Foto do Horímetro</p>
                <div style="border:1px solid #e2e8f0;border-radius:4px;overflow:hidden;height:90px;background:#000;display:flex;align-items:center;justify-content:center;">
                  <img src="${os.foto_horimetro}" style="max-width:100%;max-height:100%;object-fit:cover;" />
                </div>
              </div>` : ''}
            ${os.foto_km ? `
              <div style="flex:1;">
                <p style="font-size:8px;color:#6b7280;text-transform:uppercase;letter-spacing:1px;font-weight:600;margin:0 0 3px 0;">Foto do KM</p>
                <div style="border:1px solid #e2e8f0;border-radius:4px;overflow:hidden;height:90px;background:#000;display:flex;align-items:center;justify-content:center;">
                  <img src="${os.foto_km}" style="max-width:100%;max-height:100%;object-fit:cover;" />
                </div>
              </div>` : ''}
          </div>` : ''}
        </div>

        <!-- Datas -->
        <div style="border-bottom:1px solid #111;">
          ${secTitle("02. Datas e Tempos")}
          <div style="display:flex;padding:8px 2px 4px 2px;">
            ${os.horario_parada ? rows("Horário Real da Parada", fmtDT(os.horario_parada)) : ""}
            ${rows("Início Manutenção", fmtDT(os.data_abertura))}
            ${rows("Fechamento da O.S", fmtDT(os.data_fechamento), false, true)}
            ${rows("Tempo Total", tempoTotalCompleto, true, true)}
          </div>
        </div>

        <!-- Lançamento e Validação Interna -->
        ${(os.created_by_nome || os.aprovado != null) ? `
        <div style="border-bottom:1px solid #111;">
          ${secTitle("03. Lançamento e Validação Interna")}
          <div style="display:flex;padding:8px 2px 4px 2px;">
            ${os.created_by_nome ? rows("Lançado por", os.created_by_nome) : ""}
            ${os.aprovado != null ? rows("Status de Validação", os.aprovado ? "✅ Validada" : "⏳ Pendente de Validação", true, !!os.aprovado) : ""}
          </div>
          ${(os.aprovado_pcm != null || os.aprovado_supervisor != null) ? `
          <div style="display:flex;padding:0 2px 8px 2px;">
            ${os.aprovado_pcm != null ? rows("Validação PCM", os.aprovado_pcm ? `✅ ${os.aprovado_pcm_por_nome || "Validado"}${os.aprovado_pcm_em ? ` em ${fmtDT(os.aprovado_pcm_em)}` : ""}` : "⏳ Pendente", false, !!os.aprovado_pcm) : ""}
            ${os.aprovado_supervisor != null ? rows("Validação Supervisor Manutenção", os.aprovado_supervisor ? `✅ ${os.aprovado_supervisor_por_nome || "Validado"}${os.aprovado_supervisor_em ? ` em ${fmtDT(os.aprovado_supervisor_em)}` : ""}` : "⏳ Pendente", false, !!os.aprovado_supervisor) : ""}
          </div>` : ''}
        </div>` : ''}

        <!-- Classificação -->
        <div style="border-bottom:1px solid #111;">
          ${secTitle("04. Classificação da Manutenção")}
          <div style="display:flex;padding:8px 2px 4px 2px;">
            ${rows("Tipo", os.classe || "CORRETIVA", true)}
            ${rows("Sistema", os.sistema || "—")}
            ${rows("Sub-Sistema", os.sub_sistema || "—")}
            ${rows("Componente", os.componente || "—")}
          </div>
          <div style="display:flex;padding:0 2px 8px 2px;">
            ${rows("Motivo da Parada", os.motivo || "—")}
            ${rows("Reserva Enviada?", os.foi_enviado_reserva ? "✅ SIM" : "NÃO", true, os.foi_enviado_reserva ? true : false)}
          </div>
        </div>

        <!-- Descrição -->
        <div style="border-bottom:1px solid #111;">
          ${secTitle("05. Descrição das Atividades")}
          ${blocosDescricao ? blocosDescricao.map((b, i) => `
            <div style="padding:7px 10px;${i < blocosDescricao.length - 1 ? 'border-bottom:1px dashed #d1d5db;' : ''}">
              <div style="display:flex;justify-content:space-between;align-items:baseline;margin-bottom:2px;">
                <span style="font-size:8px;color:#9ca3af;text-transform:uppercase;font-weight:700;letter-spacing:0.5px;">Atividade ${i + 1}</span>
                ${(b.hora_inicio || b.hora_fim) ? `<span style="font-size:9px;color:#6b7280;font-weight:700;">${textoTempoAtividade(b, dataLocal(os.data_abertura))}</span>` : ''}
              </div>
              <p style="font-size:11px;font-weight:600;color:#b45309;line-height:1.5;">${b.descricao || "—"}</p>
              ${b.mecanico_nome ? `<p style="font-size:9px;font-weight:700;color:#1a5c1a;margin-top:2px;">Executado por: ${b.mecanico_nome}${b.mecanico_matricula ? ` — Mat. ${b.mecanico_matricula}` : ''}</p>` : ''}
              ${b.foto ? `<div style="margin-top:4px;width:160px;height:90px;border:1px solid #e2e8f0;border-radius:4px;overflow:hidden;background:#000;"><img src="${b.foto}" style="width:100%;height:100%;object-fit:cover;" /></div>` : ''}
            </div>
          `).join("") : `
            <div style="padding:8px 10px;min-height:56px;">
              <p style="font-size:11px;font-weight:600;color:#b45309;line-height:1.6;">${os.descricao || "—"}</p>
            </div>
          `}
          ${htmlTabelaTempos(blocosDescricao, dataLocal(os.data_abertura))}
        </div>

        <!-- Observações -->
        <div style="border-bottom:1px solid #111;">
          ${secTitle("06. Observações / Pendências")}
          <div style="padding:6px 10px;min-height:30px;">
            <p style="font-size:10px;color:#374151;line-height:1.4;">${os.observacoes || "—"}</p>
          </div>
        </div>

        <!-- Cálculo de Disponibilidade PCM -->
        <div style="border-bottom:1px solid #111;background:#f8fafc;">
          ${secTitle("Cálculo de Disponibilidade PCM")}
          <div style="display:flex;padding:8px 10px;gap:15px;">
            <div style="flex:1;">
               <p style="font-size:9px;font-weight:900;color:#1e40af;margin-bottom:4px;text-transform:uppercase;">Impacto desta O.S:</p>
               <div style="display:flex;flex-direction:column;gap:4px;">
                  <div style="display:flex;align-items:center;gap:6px;">
                    <span style="font-size:9px;font-weight:900;">Indisp. Mecânica (DM):</span>
                    <span style="font-family:monospace;background:#111827;color:#fff;padding:1px 5px;border-radius:3px;font-size:10px;font-weight:700;">${horasCalc}</span>
                  </div>
                  <div style="display:flex;align-items:center;gap:6px;">
                    <span style="font-size:9px;font-weight:900;">Indisp. Operacional (DO):</span>
                    <span style="font-family:monospace;background:${minutosDO && minutosDO > 0 ? '#b91c1c' : '#047857'};color:#fff;padding:1px 5px;border-radius:3px;font-size:10px;font-weight:700;">${minutosDO != null ? formatMinutesToHms(minutosDO) : '—'}</span>
                  </div>
               </div>
            </div>
            <div style="flex:1.5;background:#fff;border:1px solid #e2e8f0;padding:6px;border-radius:3px;">
               <p style="font-size:8px;font-weight:900;color:#1e3a8a;margin-bottom:2px;text-transform:uppercase;">Regras PCM (Shift Context):</p>
               <p style="font-size:8px;color:#64748b;line-height:1.2;">A DO considera apenas o tempo entre abertura e fechamento coincidente com o turno operacional. Reservas enviadas sem prejuízo zeram o impacto.</p>
            </div>
          </div>
        </div>

        ${fotosHTML}

        <!-- Assinaturas -->
        <div>
          ${secTitle("08. Controle e Assinaturas")}
          <!-- Mecânicos com assinaturas individuais -->
          <div style="border-bottom:1px solid #333;">
            <p style="font-size:8px;color:#6b7280;text-transform:uppercase;letter-spacing:0.5px;font-weight:700;padding:4px 8px 2px;background:#f0fdf4;">Executantes / Mecânicos</p>
            <div style="display:flex;flex-wrap:wrap;">
              ${(os.mecanicos && os.mecanicos.length > 0 ? os.mecanicos : ["Mecânico"]).map((nome, i) => {
                const sig = assinaturas[i] || "";
                const mat = matriculas[i] || "";
                const isLast = i === (os.mecanicos?.length ?? 1) - 1;
                return `<div style="flex:1;min-width:140px;padding:6px;min-height:95px;display:flex;flex-direction:column;justify-content:space-between;${!isLast ? 'border-right:1px solid #ddd;' : ''}">
                  <p style="font-size:8px;color:#1a5c1a;font-weight:700;margin:0 0 4px 0;line-height:1.3;word-break:break-word;">${nome}${mat ? ` — Mat. ${mat}` : ''}</p>
                  <div style="flex:1;display:flex;align-items:center;justify-content:center;min-height:35px;">
                    ${sig ? `<img src="${sig}" style="height:32px;object-fit:contain;" />` : '<span style="font-size:8px;color:#d1d5db;">(sem assinatura)</span>'}
                  </div>
                  <div style="border-bottom:1px solid #111;margin-top:2px;"></div>
                  <p style="font-size:7px;text-align:center;color:#9ca3af;margin:3px 0 0 0;">Assinatura</p>
                </div>`;
              }).join("")}
            </div>
          </div>
          <!-- Cargos de aprovação com assinaturas -->
          <div style="display:flex;flex-wrap:wrap;border-bottom:1px solid #333;">
            ${([
              { key: 'encarregado', l: "Encarregado / Supervisor", s: "Visto e Matrícula" },
              { key: 'pcm', l: "PCM / Planejamento", s: "Data de Encerramento" },
              { key: 'operador', l: "Operador / Motorista", s: "Recebimento" },
              { key: 'supervisor_suzano', l: "Supervisor / Autorizador / Suzano", s: "Autorização" },
              { key: 'supervisor_manutencao', l: "Supervisor de Manutenção", s: "Validação" },
            ]).map((a, i, arr) => {
              const dado = sigCargos[a.key];
              const sig = dado?.assinatura || "";
              return `<div style="flex:1;min-width:120px;padding:6px;min-height:90px;display:flex;flex-direction:column;justify-content:space-between;${i < arr.length - 1 ? 'border-right:1px solid #333;' : ''}">
                <p style="font-size:8px;color:#6b7280;text-transform:uppercase;letter-spacing:0.5px;font-weight:600;margin:0 0 4px 0;">${a.l}</p>
                <div style="flex:1;display:flex;align-items:center;justify-content:center;min-height:35px;">
                  ${sig ? `<img src="${sig}" style="height:32px;object-fit:contain;" />` : ''}
                </div>
                <div style="border-bottom:1px solid #111;margin-top:2px;"></div>
                <p style="font-size:7px;text-align:center;color:#374151;margin:3px 0 0 0;">${dado?.nome ? `${dado.nome}${dado.matricula ? ` — Mat. ${dado.matricula}` : ''}` : a.s}</p>
              </div>`;
            }).join("")}
          </div>
          <div style="display:flex;justify-content:space-between;padding:5px 10px;background:#f9fafb;border-top:1px solid #d1d5db;">
            <p style="font-size:9px;color:#9ca3af;">Gerado em: ${new Date().toLocaleString("pt-BR")} | Regra D+1 (PCM Suzano)</p>
            <p style="font-size:9px;color:#6b7280;font-weight:700;">EUNAMAN — Sistema de Controle de Manutenção</p>
            <p style="font-size:9px;color:#9ca3af;font-family:monospace;">O.S: ${os.numero_os}</p>
          </div>
        </div>

      </div>
    </body></html>`);
    win.document.close();
    setTimeout(() => { win.print(); win.close(); }, 500);
  };


  const [mounted, setMounted] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [fotoExpandida, setFotoExpandida] = useState<string | null>(null);

  useEffect(() => { setMounted(true); }, []);

  useEffect(() => {
    if (pdfAction && minutosDO !== null) {
      if (pdfAction === "print") {
        handlePrint();
        onClose();
        return;
      }

      const html2pdf = (window as any).html2pdf;
      if (!html2pdf) {
        // Mesmo aviso usado nos outros módulos (Captação, Lavagens etc.) quando o
        // script do gerador de PDF ainda não terminou de carregar — antes, aqui na OS,
        // esse caso ficava mudo (não gerava PDF nem avisava nada), então o clique
        // parecia simplesmente não ter feito nada.
        alert("Biblioteca de PDF ainda carregando. Aguarde alguns segundos e tente novamente.");
        onClose();
        return;
      }

      // Mostra o spinner ANTES de iniciar o processamento pesado
      setIsExporting(true);

      // Usa rAF + setTimeout para garantir que o React renderize o overlay
      // antes de bloquear a thread com html2canvas
      const runPdf = async () => {
        const element = document.getElementById("ficha-os-print");
        const filename = `OS_${os.numero_os}.pdf`;
        const opt = {
          margin:       [5, 5, 5, 5],
          filename,
          image:        { type: 'jpeg', quality: 0.92 },
          html2canvas:  { scale: 1.5, useCORS: true, logging: false },
          jsPDF:        { unit: 'mm', format: 'a4', orientation: 'portrait' }
        };

        try {
          // Mesmo utilitário usado pra compartilhar a ficha em PDF (WhatsApp etc.) em
          // Mão de Obra, Pneus, Lavagens, Lubrificação e Captação — antes a OS tinha sua
          // própria lógica duplicada de baixar+compartilhar, que só chegava a enviar o
          // texto (número da OS) sem o arquivo em alguns dispositivos/apps.
          const blob: Blob = await html2pdf().set(opt).from(element).toPdf().output("blob");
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
  }, [pdfAction, minutosDO, os]);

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
            <div id="ficha-os-print">
              <div className="border-2 border-gray-900 bg-white text-black">

                {/* ── Cabeçalho ── */}
                <div className="flex items-center border-b-2 border-gray-900 p-3 gap-4">
                  <div className="shrink-0 flex items-center justify-center w-32 h-16">
                    <img src="/logo-eunaman-full.png" alt="EUNAMAN Forest Support Expert" className="w-full h-full object-contain" />
                  </div>
                  <div className="flex-1 text-center">
                    <h1 className="text-[17px] font-black tracking-widest uppercase text-gray-900">
                      FICHA DE ORDEM DE SERVIÇO
                    </h1>
                    <p className="text-[10px] text-gray-500 mt-0.5">
                      CONTROLE DE MANUTENÇÃO DE FROTAS
                    </p>
                  </div>
                  <div className="min-w-[110px] text-right">
                    <p className="text-[9px] text-gray-500 uppercase font-semibold">Nº O.S</p>
                    <p className="text-[13px] font-black text-gray-900 font-mono">{os.numero_os}</p>
                    <p className="text-[8px] text-gray-400 mt-0.5">Emitida em {fmtDT(os.created_at || os.data_abertura)}</p>
                    <span
                      className={`status-badge-print inline-block px-2 py-0.5 rounded-full text-[10px] font-bold mt-1 ${
                        os.status === "Fechada" || os.status === "Concluída"
                          ? "bg-emerald-100 text-emerald-800 border border-emerald-300"
                          : os.status === "Programado"
                          ? "bg-purple-100 text-purple-800 border border-purple-300"
                          : "bg-blue-100 text-blue-800 border border-blue-300"
                      }`}
                    >
                      {os.status || "Aberta"}
                    </span>
                  </div>
                </div>

                {/* ── Bloco 1 — Identificação do Equipamento ── */}
                <div className="border-b border-gray-900">
                  <div className="section-title-print bg-[#1a5c1a] text-white text-[10px] font-black uppercase tracking-widest px-3 py-1.5">
                    01. Identificação do Equipamento
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4 px-3 py-2">
                    <FP label="Placa" value={placa} bold />
                    <FP
                      label="Módulo / Operação"
                      value={
                        os.modulo
                          ? `${os.modulo}${os.operacao_tipo ? ` — ${os.operacao_tipo}` : ""}`
                          : os.operacao_tipo || "—"
                      }
                    />
                    <FP label="Local" value={os.local || "—"} />
                    <FP label="Horímetro" value={os.horimetro != null ? String(os.horimetro) : "—"} />
                    <FP label="KM" value={os.km != null ? String(os.km) : "—"} />
                  </div>
                  {(os.foto_horimetro || os.foto_km) && (
                    <div className="grid grid-cols-2 gap-3 px-3 pb-2">
                      {os.foto_horimetro && (
                        <div className="flex flex-col gap-1">
                          <label className="text-[8px] text-gray-500 uppercase tracking-wider font-semibold">
                            Foto do Horímetro
                          </label>
                          <div className="h-20 rounded-md overflow-hidden border border-gray-300 bg-black flex items-center justify-center">
                            <img src={os.foto_horimetro} alt="Foto do Horímetro" className="max-w-full max-h-full object-cover" />
                          </div>
                        </div>
                      )}
                      {os.foto_km && (
                        <div className="flex flex-col gap-1">
                          <label className="text-[8px] text-gray-500 uppercase tracking-wider font-semibold">
                            Foto do KM
                          </label>
                          <div className="h-20 rounded-md overflow-hidden border border-gray-300 bg-black flex items-center justify-center">
                            <img src={os.foto_km} alt="Foto do KM" className="max-w-full max-h-full object-cover" />
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* ── Bloco 2 — Datas e Tempos ── */}
                <div className="border-b border-gray-900">
                  <div className="section-title-print bg-[#1a5c1a] text-white text-[10px] font-black uppercase tracking-widest px-3 py-1.5">
                    02. Datas e Tempos
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 px-3 py-2">
                    {os.horario_parada && (
                      <FP label="Horário Real da Parada" value={fmtDT(os.horario_parada)} />
                    )}
                    <FP label="Início Manutenção" value={fmtDT(os.data_abertura)} />
                    <FP label="Fechamento da O.S" value={fmtDT(os.data_fechamento)} highlight={!!os.data_fechamento} />
                    <FP label="Tempo Total" value={tempoTotalCompleto} bold highlight />
                  </div>
                </div>

                {/* ── Bloco Novo — Lançamento e Validação Interna ── */}
                {(os.created_by_nome || os.aprovado != null) && (
                  <div className="border-b border-gray-900">
                    <div className="section-title-print bg-[#1a5c1a] text-white text-[10px] font-black uppercase tracking-widest px-3 py-1.5">
                      03. Lançamento e Validação Interna
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 px-3 py-2">
                      {os.created_by_nome && <FP label="Lançado por" value={os.created_by_nome} />}
                      {os.aprovado != null && (
                        <FP
                          label="Status de Validação"
                          value={os.aprovado ? "✅ Validada" : "⏳ Pendente de Validação"}
                          bold
                          highlight={!!os.aprovado}
                        />
                      )}
                      {os.aprovado_pcm != null && (
                        <FP
                          label="Validação PCM"
                          value={os.aprovado_pcm ? `✅ ${os.aprovado_pcm_por_nome || "Validado"}${os.aprovado_pcm_em ? ` em ${fmtDT(os.aprovado_pcm_em)}` : ""}` : "⏳ Pendente"}
                          highlight={!!os.aprovado_pcm}
                        />
                      )}
                      {os.aprovado_supervisor != null && (
                        <FP
                          label="Validação Supervisor Manutenção"
                          value={os.aprovado_supervisor ? `✅ ${os.aprovado_supervisor_por_nome || "Validado"}${os.aprovado_supervisor_em ? ` em ${fmtDT(os.aprovado_supervisor_em)}` : ""}` : "⏳ Pendente"}
                          highlight={!!os.aprovado_supervisor}
                        />
                      )}
                    </div>
                  </div>
                )}

                {/* ── Bloco 3 — Classificação ── */}
                <div className="border-b border-gray-900">
                  <div className="section-title-print bg-[#1a5c1a] text-white text-[10px] font-black uppercase tracking-widest px-3 py-1.5">
                    04. Classificação da Manutenção
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 px-3 py-2">
                    <FP label="Tipo" value={os.classe || "CORRETIVA"} bold />
                    <FP label="Sistema" value={os.sistema || "—"} />
                    <FP label="Sub-Sistema" value={os.sub_sistema || "—"} />
                    <FP label="Componente" value={os.componente || "—"} />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 px-3 pb-2 flex-wrap">
                    <FP label="Motivo da Parada" value={os.motivo || "—"} />
                    <div className="flex flex-col gap-1 min-w-0">
                      <label className="text-[9px] text-gray-500 uppercase tracking-wider font-semibold truncate">
                        Reserva Enviada?
                      </label>
                      <span className={`text-[12px] font-black border-b border-dotted border-gray-400 pb-0.5 ${os.foi_enviado_reserva ? "text-orange-700" : "text-gray-500"}`}>
                        {os.foi_enviado_reserva ? "✅ SIM" : "NÃO"}
                      </span>
                      {os.foi_enviado_reserva && os.qual_reserva && (
                        <span className="text-[10px] text-orange-600 font-semibold break-words">
                          Reserva: {os.qual_reserva}
                          {os.horas_reserva_chegou ? ` — Chegou: ${fmtDT(os.horas_reserva_chegou)}` : ""}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* ── Análise PCM — Disponibilidade (DM/DO) ── */}
                <div className="border-b border-gray-900 bg-slate-50">
                  <div className="section-title-print bg-[#1a5c1a] text-white text-[10px] font-black uppercase tracking-widest px-3 py-1.5">
                    Análise PCM — Disponibilidade
                  </div>
                  <div className="flex flex-col sm:flex-row gap-3 px-3 py-2">
                    <div className="flex-1 flex flex-col gap-1.5">
                      <p className="text-[9px] font-black text-blue-800 uppercase">Impacto desta O.S:</p>
                      <div className="flex items-center gap-1.5">
                        <span className="text-[9px] font-black">Indisp. Mecânica (DM):</span>
                        <span className="font-mono bg-gray-900 text-white px-1.5 py-0.5 rounded text-[10px] font-bold">{horasCalc}</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <span className="text-[9px] font-black">Indisp. Operacional (DO):</span>
                        <span className={`font-mono text-white px-1.5 py-0.5 rounded text-[10px] font-bold ${minutosDO && minutosDO > 0 ? "bg-red-700" : "bg-emerald-700"}`}>
                          {minutosDO != null ? formatMinutesToHms(minutosDO) : "—"}
                        </span>
                      </div>
                    </div>
                    <div className="flex-[1.5] bg-white border border-gray-200 rounded px-2 py-1.5">
                      <p className="text-[8px] font-black text-blue-900 uppercase mb-0.5">Regras PCM (Shift Context):</p>
                      <p className="text-[8px] text-gray-500 leading-tight">
                        A DO considera apenas o tempo entre abertura e fechamento coincidente com o turno operacional. Reservas enviadas sem prejuízo zeram o impacto.
                      </p>
                    </div>
                  </div>
                </div>

                {/* ── Bloco 4 — Descrição das Atividades (pode ter várias, cada uma com seu
                     próprio horário e mecânico — ver field-app) ── */}
                <div className="border-b border-gray-900">
                  <div className="section-title-print bg-[#1a5c1a] text-white text-[10px] font-black uppercase tracking-widest px-3 py-1.5">
                    05. Descrição das Atividades
                  </div>
                  {blocosDescricao ? (
                    <div className="divide-y divide-dashed divide-gray-300">
                      {blocosDescricao.map((b, i) => (
                        <div key={i} className="px-3 py-2">
                          <div className="flex items-baseline justify-between mb-0.5">
                            <span className="text-[8px] font-black text-gray-400 uppercase tracking-wide">Atividade {i + 1}</span>
                            {(b.hora_inicio || b.hora_fim) && (
                              <span className="text-[9px] font-bold text-gray-500">{textoTempoAtividade(b, dataLocal(os.data_abertura))}</span>
                            )}
                          </div>
                          <p className="desc-text-print text-[11px] text-amber-700 font-semibold leading-relaxed whitespace-pre-wrap">
                            {b.descricao || "—"}
                          </p>
                          {b.mecanico_nome && (
                            <p className="text-[9px] font-bold text-[#1a5c1a] mt-1">
                              Executado por: {b.mecanico_nome}{b.mecanico_matricula ? ` — Mat. ${b.mecanico_matricula}` : ""}
                            </p>
                          )}
                          {b.foto && (
                            <div className="mt-1.5 h-24 w-40 rounded-md overflow-hidden border border-gray-300 bg-black">
                              <img src={b.foto} alt={`Foto atividade ${i + 1}`} className="w-full h-full object-cover" />
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="px-3 py-2 min-h-[56px]">
                      <p className="desc-text-print text-[11px] text-amber-700 font-semibold leading-relaxed whitespace-pre-wrap">
                        {os.descricao || "—"}
                      </p>
                    </div>
                  )}
                  {/* Tempo das atividades — mesma tabela do PDF (lib/fichaTempos.ts) */}
                  <div dangerouslySetInnerHTML={{ __html: htmlTabelaTempos(blocosDescricao, dataLocal(os.data_abertura)) }} />
                </div>

                {/* ── Bloco 5 — Observações ── */}
                <div className="border-b border-gray-900">
                  <div className="section-title-print bg-[#1a5c1a] text-white text-[10px] font-black uppercase tracking-widest px-3 py-1.5">
                    06. Observações / Pendências
                  </div>
                  <div className="px-3 py-2 min-h-[40px]">
                    <p className="text-[11px] text-gray-700 leading-relaxed whitespace-pre-wrap">
                      {os.observacoes || "—"}
                    </p>
                  </div>
                </div>

                {/* ── Bloco Fotos do Serviço ── */}
                {os.fotos && os.fotos.length > 0 && (
                  <div className="border-b border-gray-900 bg-white">
                    <div className="section-title-print bg-[#1a5c1a] text-white text-[10px] font-black uppercase tracking-widest px-3 py-1.5">
                      07. Evidências Fotográficas
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 px-3 py-3">
                      {os.fotos.map((foto, idx) => (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => setFotoExpandida(foto)}
                          className="group relative aspect-square rounded-md overflow-hidden border border-gray-300 bg-black flex items-center justify-center h-[180px] cursor-zoom-in"
                        >
                          <img src={foto} alt={`Foto ${idx + 1}`} className="max-w-full max-h-full object-cover" />
                          <div className="absolute inset-0 bg-black/0 group-hover:bg-black/30 transition-colors flex items-center justify-center">
                            <Maximize2 size={22} className="text-white opacity-0 group-hover:opacity-100 transition-opacity" />
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* ── Bloco 6 — Assinaturas ── */}
                <div>
                  <div className="section-title-print bg-[#1a5c1a] text-white text-[10px] font-black uppercase tracking-widest px-3 py-1.5">
                    08. Controle e Assinaturas
                  </div>

                  {/* Mecânicos com assinaturas individuais */}
                  <div className="border-b border-gray-900">
                    <div className="bg-emerald-50 px-3 py-1 text-[8px] font-bold text-emerald-800 uppercase tracking-widest">
                      Executantes / Mecânicos
                    </div>
                    <div className="flex flex-wrap border-t border-gray-200">
                      {(os.mecanicos && os.mecanicos.length > 0 ? os.mecanicos : ["Mecânico"]).map((nome, i) => {
                        const sig = assinaturas[i] || "";
                        const mat = matriculas[i] || "";
                        const isLast = i === (os.mecanicos?.length ?? 1) - 1;
                        return (
                          <div
                            key={i}
                            className={`flex-1 min-w-[120px] px-3 py-2 flex flex-col justify-between min-h-[100px] ${
                              !isLast ? "border-r border-gray-300" : ""
                            }`}
                          >
                            <p className="text-[8px] font-bold text-[#1a5c1a] mb-1 leading-snug break-words">{nome}{mat ? ` — Mat. ${mat}` : ""}</p>
                            <div className="flex-1 flex items-center justify-center min-h-[36px]">
                              {sig
                                ? <img src={sig} alt={`Assinatura ${nome}`} className="h-9 object-contain max-w-full" />
                                : <div className="h-9" />
                              }
                            </div>
                            <div className="border-b border-gray-800 mt-1" />
                            <p className="text-[7px] text-center text-gray-400 mt-1">Assinatura</p>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Cargos de aprovação com assinaturas digitais */}
                  <div className="flex flex-wrap border-t border-gray-900 text-black">
                    {[
                      { key: "encarregado", label: "Encarregado / Supervisor", sub: "Visto e Matrícula" },
                      { key: "pcm", label: "PCM / Planejamento", sub: "Data de Encerramento" },
                      { key: "operador", label: "Operador / Motorista", sub: "Recebimento" },
                      { key: "supervisor_suzano", label: "Supervisor / Autorizador / Suzano", sub: "Autorização" },
                      { key: "supervisor_manutencao", label: "Supervisor de Manutenção", sub: "Validação" },
                    ].map((a, i, arr) => {
                      const dado = sigCargos[a.key];
                      const sig = dado?.assinatura || "";
                      return (
                        <div
                          key={a.key}
                          className={`flex-1 min-w-[120px] px-3 py-2 flex flex-col justify-between min-h-[90px] ${
                            i < arr.length - 1 ? "border-r border-gray-900" : ""
                          }`}
                        >
                          <p className="text-[8px] text-gray-500 uppercase tracking-wider font-semibold mb-1">{a.label}</p>
                          <div className="flex-1 flex items-center justify-center min-h-[35px]">
                            {sig
                              ? <img src={sig} alt={`Assinatura ${a.label}`} className="h-9 object-contain max-w-full" />
                              : <div className="h-9" />
                            }
                          </div>
                          <div className="border-b border-gray-800 mt-1" />
                          <p className="text-[8px] text-center text-gray-400 mt-1">{dado?.nome ? `${dado.nome}${dado.matricula ? ` — Mat. ${dado.matricula}` : ""}` : a.sub}</p>
                        </div>
                      );
                    })}
                  </div>


                  {/* Rodapé */}
                  <div className="flex items-center justify-between px-3 py-1.5 bg-gray-50 border-t border-gray-300">
                    <p className="text-[9px] text-gray-400">
                      Gerado em: {new Date().toLocaleString("pt-BR")} | Regra D+1 (PCM Suzano)
                    </p>
                    <p className="text-[9px] text-gray-500 font-semibold">
                      EUNAMAN — Sistema de Controle de Manutenção
                    </p>
                    <p className="text-[9px] text-gray-400 font-mono">
                      O.S: {os.numero_os}
                    </p>
                  </div>
                </div>

              </div>
            </div>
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
