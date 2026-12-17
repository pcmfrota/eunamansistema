"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, ClipboardCheck, Clock, Download, History, Loader2, PenLine, Search, Trash2, Truck, X, XCircle } from "lucide-react";
import { cn } from "@/lib/utils";
import { useAuth } from "@/components/auth-context";
import {
  AVISO_VENCIMENTO_DIAS,
  CICLO_INSPECAO_DIAS,
  ORDEM_SITUACAO,
  ROTULO_SITUACAO,
  TIPOS_INSPECAO_MEC,
  secoesInspecaoMec,
  situacaoInspecao,
  tipoInspecaoDoEquipamento,
  type SituacaoInspecao,
  type TipoInspecaoMec,
} from "@/lib/inspecaoFrotaMec";
import { excluirInspecaoFrotaMec, getInspecaoFrotaMec } from "./actions";
import HistoricoInspecoesMec from "./HistoricoInspecoesMec";
import NovaInspecaoMecSite, { type MecanicoSite } from "./NovaInspecaoMecSite";
import { gerarBlobFichaInspecaoMec, numeroInspecaoMec } from "@/lib/fichaInspecaoMec";
import { salvarOuCompartilharBlob } from "@/lib/pdf-share";

type Resumo = {
  id: string; placa: string; tipo_checklist: string; data_inspecao: string; hora_inicio: string | null; hora_fim: string | null;
  mecanico: string | null; qtd_conforme: number; qtd_nc: number; qtd_na: number; total_itens: number;
  resultado: string | null; veiculo_liberado: boolean | null; prioridade_nc: string | null; concordou_em?: string | null; created_at: string;
};

const fmtBR = (iso?: string | null) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || "")); return m ? `${m[3]}/${m[2]}/${m[1]}` : "-"; };
const ROTULO_RESULTADO: Record<string, string> = { aprovado: "Aprovado", com_pendencia: "C/ pendência", reprovado: "Reprovado" };
const ROTULO_PRIORIDADE: Record<string, string> = { baixa: "Baixa", media: "Média", alta: "Alta", critica: "Crítica" };

const ESTILO: Record<SituacaoInspecao, { cls: string; Icone: typeof CheckCircle2 }> = {
  vencida: { cls: "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400", Icone: XCircle },
  nunca: { cls: "bg-red-50 text-red-600 dark:bg-red-900/20 dark:text-red-300", Icone: AlertTriangle },
  vence_hoje: { cls: "bg-amber-200 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300", Icone: Clock },
  perto: { cls: "bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400", Icone: Clock },
  em_dia: { cls: "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400", Icone: CheckCircle2 },
};

function Tile({ label, value, cls }: { label: string; value: number; cls?: string }) {
  return (
    <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl p-3">
      <p className={cn("text-xl font-bold leading-tight dark:text-white", cls)}>{value}</p>
      <p className="text-[10px] text-zinc-500 uppercase tracking-wide">{label}</p>
    </div>
  );
}

export default function InspecaoFrotaMecClient({ equipamentos, inspecoes, ultimas, mecanicos }: { equipamentos: any[]; inspecoes: Resumo[]; ultimas: { placa: string; ultima: string }[]; mecanicos: MecanicoSite[] }) {
  const [aba, setAba] = useState<"vencimento" | "lancadas" | "historico">("vencimento");
  const [busca, setBusca] = useState("");
  const [detalheId, setDetalheId] = useState<string | null>(null);
  const { isAdmin, permissions, profile } = useAuth();
  const ehPcm = String((profile as any)?.role || "").toLowerCase() === "pcm";
  // Lançar pelo site: quem tem o módulo (admin sempre). O banco confere de novo na gravação.
  const podeLancar = isAdmin || (permissions || []).includes("/inspecao-frota-mec");
  const [nova, setNova] = useState<{ placa: string | null } | null>(null);
  const router = useRouter();
  // Muda a cada exclusão: remonta o Histórico (busca de novo) e o router.refresh() recarrega as outras abas.
  const [versao, setVersao] = useState(0);

  const frota = useMemo(
    () =>
      (equipamentos || [])
        .filter((e) => String(e.categoria || "").toUpperCase().trim() === "PESADA")
        .filter((e) => String(e.status || "").toUpperCase().trim() !== "INATIVO")
        .map((e) => ({ id: e.id, placa: String(e.placa || "").toUpperCase().trim(), tipo: e.tipo || null, modulo: e.modulo || null }))
        .filter((e) => e.placa),
    [equipamentos]
  );

  const ultimaPorPlaca = useMemo(() => {
    const m: Record<string, string> = {};
    for (const u of ultimas || []) if (u?.placa && u?.ultima) m[String(u.placa).toUpperCase()] = String(u.ultima).slice(0, 10);
    return m;
  }, [ultimas]);

  const linhas = useMemo(() => {
    const b = busca.trim().toUpperCase();
    return frota
      .filter((v) => !b || v.placa.includes(b) || String(v.tipo || "").toUpperCase().includes(b) || String(v.modulo || "").toUpperCase().includes(b))
      .map((v) => ({ v, ultima: ultimaPorPlaca[v.placa] || null, sit: situacaoInspecao(ultimaPorPlaca[v.placa] || null) }))
      .sort((a, c) => ORDEM_SITUACAO[a.sit.situacao] - ORDEM_SITUACAO[c.sit.situacao] || (a.sit.dias ?? 0) - (c.sit.dias ?? 0) || a.v.placa.localeCompare(c.v.placa));
  }, [frota, busca, ultimaPorPlaca]);

  const contagem = useMemo(() => {
    const c = { vencida: 0, nunca: 0, vence_hoje: 0, perto: 0, em_dia: 0 } as Record<SituacaoInspecao, number>;
    for (const v of frota) c[situacaoInspecao(ultimaPorPlaca[v.placa] || null).situacao]++;
    return c;
  }, [frota, ultimaPorPlaca]);

  const lancadas = useMemo(() => {
    const b = busca.trim().toUpperCase();
    return (inspecoes || []).filter((i) => !b || i.placa.includes(b) || String(i.mecanico || "").toUpperCase().includes(b));
  }, [inspecoes, busca]);

  return (
    <div className="p-4 lg:p-6 w-full max-w-7xl mx-auto space-y-5">
      <div>
        <h1 className="text-2xl font-bold dark:text-white">Inspeção de Frota MEC</h1>
        <p className="text-zinc-500 text-sm">
          Checklist de inspeção de campo a cada {CICLO_INSPECAO_DIAS} dias por placa, lançado pelo app do celular ou aqui pelo site. Cada inspeção marca o calendário da
          Programação Mecânica e cada item não conforme vira um backlog (origem MVE).
        </p>
        <p className="text-xs text-zinc-500 mt-1">
          {isAdmin
            ? "Administrador: você vê as inspeções de todos os usuários."
            : ehPcm
            ? "PCM: você vê as inspeções de todos os usuários."
            : "Nas abas de inspeções e no histórico você vê só as inspeções que você lançou. O vencimento por placa considera todas."}
        </p>
      </div>

      {podeLancar && (
        <button onClick={() => setNova({ placa: null })} className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-green-700 hover:bg-green-800 text-white text-sm font-bold">
          <ClipboardCheck size={16} /> Nova inspeção
        </button>
      )}

      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        <Tile label="Frota pesada ativa" value={frota.length} />
        <Tile label="Vencidas / sem inspeção" value={contagem.vencida + contagem.nunca} cls="text-red-600 dark:text-red-400" />
        <Tile label="Vencem hoje" value={contagem.vence_hoje} cls="text-amber-600 dark:text-amber-400" />
        <Tile label={`Vencem em até ${AVISO_VENCIMENTO_DIAS} dias`} value={contagem.perto} cls="text-amber-600 dark:text-amber-400" />
        <Tile label="Em dia" value={contagem.em_dia} cls="text-green-600 dark:text-green-400" />
      </div>

      <div className="flex flex-wrap items-center gap-2 border-b border-zinc-200 dark:border-zinc-800 pb-px">
        {[{ k: "vencimento", t: "Vencimento por placa", I: Truck }, { k: "lancadas", t: `Inspeções lançadas (${(inspecoes || []).length})`, I: ClipboardCheck }, { k: "historico", t: "Histórico completo", I: History }].map((x) => (
          <button key={x.k} onClick={() => setAba(x.k as any)}
            className={cn("flex items-center gap-2 px-4 py-2.5 text-sm font-bold border-b-2 transition-colors",
              aba === x.k ? "border-green-600 text-green-600" : "border-transparent text-zinc-500 hover:text-zinc-700 dark:hover:text-zinc-300")}>
            <x.I size={16} /> {x.t}
          </button>
        ))}
        {aba !== "historico" && <div className="relative ml-auto">
          <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-400" />
          <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar placa, tipo, mecânico..."
            className="pl-7 pr-3 py-2 text-xs bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-lg outline-none focus:ring-2 focus:ring-green-500 dark:text-white min-w-[220px]" />
        </div>}
      </div>

      <div className="bg-white dark:bg-zinc-950 rounded-xl border border-zinc-200 dark:border-zinc-800 shadow-sm overflow-x-auto">
        {aba === "historico" ? (
          <HistoricoInspecoesMec key={versao} frota={frota} onAbrir={setDetalheId} />
        ) : aba === "vencimento" ? (
          <table className="w-full text-left text-sm text-zinc-600 dark:text-zinc-400">
            <thead className="bg-zinc-50 dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100 font-semibold border-b dark:border-zinc-800 uppercase text-[10px] tracking-wider">
              <tr><th className="px-3 py-2">Placa</th><th className="px-3 py-2">Tipo</th><th className="px-3 py-2">Módulo</th><th className="px-3 py-2">Última inspeção</th><th className="px-3 py-2">Próxima</th><th className="px-3 py-2">Situação</th><th className="px-3 py-2"></th></tr>
            </thead>
            <tbody>
              {linhas.map(({ v, ultima, sit }) => {
                const e = ESTILO[sit.situacao];
                const temChecklist = !!tipoInspecaoDoEquipamento(v.tipo);
                return (
                  <tr key={v.id} className="border-b dark:border-zinc-800">
                    <td className="px-3 py-2 font-mono font-bold text-zinc-900 dark:text-zinc-100">{v.placa}</td>
                    <td className="px-3 py-2">{v.tipo || "-"}{!temChecklist && <span className="ml-1 text-[10px] text-zinc-400">(checklist não cadastrado)</span>}</td>
                    <td className="px-3 py-2">{v.modulo || "-"}</td>
                    <td className="px-3 py-2">{fmtBR(ultima)}</td>
                    <td className="px-3 py-2">{fmtBR(sit.proximaISO)}</td>
                    <td className="px-3 py-2">
                      <span className={cn("inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-bold", e.cls)}>
                        <e.Icone size={12} /> {ROTULO_SITUACAO[sit.situacao]}
                        {sit.dias !== null && sit.dias !== 0 && <span className="font-semibold">({sit.dias < 0 ? `${Math.abs(sit.dias)}d atrasada` : `faltam ${sit.dias}d`})</span>}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-right">
                      {podeLancar && temChecklist && (
                        <button onClick={() => setNova({ placa: v.placa })} className="px-3 py-1 rounded-md bg-green-700 hover:bg-green-800 text-white text-xs font-bold">Lançar</button>
                      )}
                    </td>
                  </tr>
                );
              })}
              {linhas.length === 0 && <tr><td colSpan={7} className="text-center py-8 text-zinc-500">Nenhum caminhão encontrado.</td></tr>}
            </tbody>
          </table>
        ) : (
          <table className="w-full text-left text-sm text-zinc-600 dark:text-zinc-400">
            <thead className="bg-zinc-50 dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100 font-semibold border-b dark:border-zinc-800 uppercase text-[10px] tracking-wider">
              <tr><th className="px-3 py-2">Data</th><th className="px-3 py-2">Placa</th><th className="px-3 py-2">Checklist</th><th className="px-3 py-2">Mecânico</th><th className="px-3 py-2 text-center">C</th><th className="px-3 py-2 text-center">NC</th><th className="px-3 py-2 text-center">NA</th><th className="px-3 py-2">Resultado</th><th className="px-3 py-2">Assinada</th></tr>
            </thead>
            <tbody>
              {lancadas.map((i) => (
                <tr key={i.id} onClick={() => setDetalheId(i.id)} className="border-b dark:border-zinc-800 hover:bg-zinc-50 dark:hover:bg-zinc-800/50 cursor-pointer">
                  <td className="px-3 py-2 whitespace-nowrap">{fmtBR(i.data_inspecao)}</td>
                  <td className="px-3 py-2 font-mono font-bold text-zinc-900 dark:text-zinc-100">{i.placa}</td>
                  <td className="px-3 py-2">{TIPOS_INSPECAO_MEC[i.tipo_checklist as TipoInspecaoMec] || i.tipo_checklist}</td>
                  <td className="px-3 py-2">{i.mecanico || "-"}</td>
                  <td className="px-3 py-2 text-center text-green-600">{i.qtd_conforme}</td>
                  <td className={cn("px-3 py-2 text-center font-bold", i.qtd_nc > 0 ? "text-red-600" : "")}>{i.qtd_nc}</td>
                  <td className="px-3 py-2 text-center">{i.qtd_na}</td>
                  <td className="px-3 py-2">{ROTULO_RESULTADO[i.resultado || ""] || "-"}</td>
                  <td className="px-3 py-2">{i.concordou_em ? <span className="text-green-600 font-bold">Sim</span> : "-"}</td>
                </tr>
              ))}
              {lancadas.length === 0 && <tr><td colSpan={9} className="text-center py-8 text-zinc-500">Nenhuma inspeção lançada nos últimos 180 dias.</td></tr>}
            </tbody>
          </table>
        )}
      </div>

      {nova && (
        <NovaInspecaoMecSite
          frota={frota}
          mecanicos={mecanicos || []}
          placaInicial={nova.placa}
          onClose={() => setNova(null)}
          onSalva={() => { setVersao((v) => v + 1); router.refresh(); }}
        />
      )}
      {detalheId && (
        <DetalheInspecao
          id={detalheId}
          podeExcluir={isAdmin}
          onClose={() => setDetalheId(null)}
          onExcluida={() => { setDetalheId(null); setVersao((v) => v + 1); router.refresh(); }}
        />
      )}
    </div>
  );
}

function DetalheInspecao({ id, onClose, podeExcluir, onExcluida }: { id: string; onClose: () => void; podeExcluir: boolean; onExcluida: () => void }) {
  const [dados, setDados] = useState<any>(null);
  const [erro, setErro] = useState("");
  const [todos, setTodos] = useState(false);
  const [gerando, setGerando] = useState(false);
  const [excluindo, setExcluindo] = useState(false);

  const excluir = async () => {
    if (!dados) return;
    const nNc = Number(dados.qtd_nc || 0);
    const motivo = window.prompt(
      `Excluir a inspeção da ${dados.placa} de ${fmtBR(dados.data_inspecao)}?\n\n` +
        `Também serão desfeitos: a marcação dessa placa no calendário de Inspeção da Frota` +
        (nNc ? ` e os ${nNc} backlog(s) gerados (só os que ainda estão PENDENTES e sem OS/programação; os que já andaram ficam).` : ".") +
        `\n\nTudo vai para o histórico de exclusões. Informe o motivo para confirmar:`
    );
    if (motivo === null) return;
    if (!motivo.trim()) { alert("Informe o motivo da exclusão."); return; }
    setExcluindo(true);
    try {
      const r = await excluirInspecaoFrotaMec(dados.id, motivo);
      if ("error" in r && r.error) { alert("Não foi possível excluir: " + r.error); return; }
      const d = (r as any).data;
      const mantidos = (d?.backlogs_mantidos || []) as { status: string | null; descricao: string }[];
      alert(
        "Inspeção excluída." +
          (d?.backlogs_apagados?.length ? `\n${d.backlogs_apagados.length} backlog(s) pendente(s) excluído(s).` : "") +
          (mantidos.length ? `\n${mantidos.length} backlog(s) mantido(s) porque já estavam em andamento:\n- ` + mantidos.map((m) => `${m.status || "-"}: ${m.descricao}`).join("\n- ") : "") +
          (d?.calendario === "apagado" ? "\nMarcação do calendário removida." : d?.calendario === "voltou_programado" ? "\nO calendário voltou para programado." : d?.calendario === "reapontado" ? "\nO calendário continua marcado por outra inspeção do mesmo dia." : "")
      );
      onExcluida();
    } catch (e: any) {
      alert("Não foi possível excluir: " + (e?.message || String(e)));
    } finally {
      setExcluindo(false);
    }
  };

  const baixarPdf = async () => {
    if (!dados) return;
    setGerando(true);
    try {
      const blob = await gerarBlobFichaInspecaoMec(dados, { logoUrl: "/logo-eunaman-full.png" });
      await salvarOuCompartilharBlob(blob, `Inspecao_${dados.placa}_${dados.data_inspecao}_${numeroInspecaoMec(dados)}.pdf`, `Inspeção ${dados.placa}`, "Ficha de Inspeção de Frota", "download");
    } catch (e: any) {
      alert("Erro ao gerar o PDF: " + (e?.message || String(e)));
    } finally {
      setGerando(false);
    }
  };

  useEffect(() => {
    let ativo = true;
    getInspecaoFrotaMec(id).then((r) => { if (ativo) (r.error ? setErro(r.error) : setDados(r.data)); });
    return () => { ativo = false; };
  }, [id]);

  const tipo = dados?.tipo_checklist as TipoInspecaoMec | undefined;
  const secoes = tipo && TIPOS_INSPECAO_MEC[tipo] ? secoesInspecaoMec(tipo) : [];
  const resp: Record<string, any> = dados?.respostas || {};

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-start justify-center p-4 overflow-y-auto" onClick={onClose}>
      <div className="bg-white dark:bg-zinc-950 rounded-xl border border-zinc-200 dark:border-zinc-800 w-full max-w-3xl my-6" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between p-4 border-b border-zinc-200 dark:border-zinc-800">
          <h3 className="font-bold dark:text-white">{dados ? `Inspeção ${dados.placa} · ${fmtBR(dados.data_inspecao)}` : "Inspeção"}</h3>
          {dados && (
            <button onClick={baixarPdf} disabled={gerando} className="ml-auto mr-2 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-green-700 text-white text-xs font-bold disabled:opacity-50">
              {gerando ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />} Ficha PDF
            </button>
          )}
          {dados && podeExcluir && (
            <button onClick={excluir} disabled={excluindo} title="Excluir inspeção (administrador)" className="mr-2 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-red-300 text-red-600 hover:bg-red-50 dark:border-red-900 dark:hover:bg-red-950 text-xs font-bold disabled:opacity-50">
              {excluindo ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />} Excluir
            </button>
          )}
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-900"><X size={18} /></button>
        </div>
        {!dados ? (
          <div className="p-8 text-center text-sm text-zinc-500">{erro ? `Erro: ${erro}` : <Loader2 className="animate-spin inline" size={20} />}</div>
        ) : (
          <div className="p-4 space-y-4 text-sm">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
              {[
                ["Checklist", TIPOS_INSPECAO_MEC[tipo as TipoInspecaoMec] || dados.tipo_checklist],
                ["Horário", `${dados.hora_inicio || "-"} às ${dados.hora_fim || "-"}`],
                ["Mecânico", dados.mecanico || "-"],
                ["Turno", dados.turno || "-"],
                ["KM inicial / final", `${dados.km_inicial ?? "-"} / ${dados.km_final ?? "-"}`],
                ["Horímetro", dados.horimetro ?? "-"],
                ["O.S.", dados.numero_os || "-"],
                ["Motorista", dados.motorista || "-"],
                ["Resultado", ROTULO_RESULTADO[dados.resultado] || "-"],
                // Liberação/prioridade saíram do formulário; só aparecem nas inspeções antigas que tiverem.
                ...(dados.veiculo_liberado === null || dados.veiculo_liberado === undefined ? [] : [["Veículo liberado", dados.veiculo_liberado ? "Sim" : "Não"]]),
                ...(dados.prioridade_nc ? [["Prioridade NC", ROTULO_PRIORIDADE[dados.prioridade_nc] || "-"]] : []),
                ["C / NC / NA", `${dados.qtd_conforme} / ${dados.qtd_nc} / ${dados.qtd_na}`],
              ].map(([k, v]) => (
                <div key={String(k)} className="rounded-lg bg-zinc-50 dark:bg-zinc-900 p-2">
                  <p className="text-[10px] uppercase text-zinc-500">{k}</p>
                  <p className="font-semibold dark:text-white break-words">{String(v)}</p>
                </div>
              ))}
            </div>

            {[["Serviço executado", dados.servico_executado], ["Peças / insumos", dados.pecas_utilizadas], ["Pendências p/ retorno", dados.pendencias_retorno ? `${dados.pendencias_retorno}${dados.data_prevista ? ` (prevista ${fmtBR(dados.data_prevista)})` : ""}` : null], ["Supervisor", dados.supervisor], ["Observações", dados.observacoes]]
              .filter(([, v]) => v)
              .map(([k, v]) => <p key={String(k)} className="text-xs dark:text-zinc-300"><span className="font-bold">{k}:</span> {String(v)}</p>)}

            <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 p-3">
              <p className="text-[10px] uppercase text-zinc-500 flex items-center gap-1"><PenLine size={12} /> Aceite e assinatura do mecânico</p>
              {dados.assinatura_mecanico ? (
                <div className="flex flex-wrap items-end gap-4 mt-1">
                  <img src={dados.assinatura_mecanico} alt="Assinatura do mecânico" className="h-16 max-w-[260px] object-contain bg-white rounded border border-zinc-200" />
                  <p className="text-xs dark:text-zinc-300"><span className="font-bold">{dados.mecanico || "-"}</span> conferiu a ficha e concordou com os dados{dados.concordou_em ? ` em ${new Date(dados.concordou_em).toLocaleString("pt-BR")}` : ""}.</p>
                </div>
              ) : (
                <p className="text-xs text-zinc-500 mt-1">Inspeção sem assinatura.</p>
              )}
            </div>

            <div className="flex items-center justify-between">
              <h4 className="font-bold dark:text-white">{todos ? "Todos os itens" : `Itens não conformes (${dados.qtd_nc})`}</h4>
              <div className="flex gap-3 text-xs">
                {dados.qtd_nc > 0 && <Link href="/backlog" className="text-green-600 font-bold hover:underline">Abrir Backlog</Link>}
                <button onClick={() => setTodos((t) => !t)} className="text-zinc-500 font-bold hover:underline">{todos ? "Só os não conformes" : "Ver todos os itens"}</button>
              </div>
            </div>

            <div className="space-y-2">
              {secoes.map((s) => {
                const itens = s.itens.filter((it) => todos || resp[it.id]?.r === "NC");
                if (!itens.length) return null;
                return (
                  <div key={s.id} className="rounded-lg border border-zinc-200 dark:border-zinc-800">
                    <p className="px-3 py-1.5 text-[11px] font-bold uppercase bg-zinc-50 dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300">{s.id === "seg" ? s.titulo : `${s.id}. ${s.titulo}`}</p>
                    {itens.map((it) => {
                      const r = resp[it.id] || {};
                      return (
                        <div key={it.id} className="px-3 py-2 border-t border-zinc-100 dark:border-zinc-900">
                          <div className="flex items-start gap-2">
                            <span className={cn("shrink-0 w-9 text-center rounded text-[10px] font-bold py-0.5",
                              r.r === "NC" ? "bg-red-600 text-white" : r.r === "C" ? "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400" : "bg-zinc-100 text-zinc-500 dark:bg-zinc-800")}>{r.r || "-"}</span>
                            <p className="text-xs dark:text-zinc-200">{s.id !== "seg" && <b className="mr-1">{it.id}</b>}{it.texto}</p>
                          </div>
                          {r.r === "NC" && (
                            <div className="ml-11 mt-1 space-y-1.5">
                              <p className="text-xs text-red-700 dark:text-red-400"><b>Defeito:</b> {r.obs || "-"} · Criticidade {r.crit === "A" ? "A (crítico)" : "B"}</p>
                              {Array.isArray(r.fotos) && r.fotos.length > 0 && (
                                <div className="flex flex-wrap gap-2">
                                  {r.fotos.map((f: string, k: number) => (
                                    <a key={k} href={f} target="_blank" rel="noreferrer"><img src={f} alt={`Foto ${k + 1}`} className="w-28 h-20 object-cover rounded border border-zinc-200 dark:border-zinc-800" /></a>
                                  ))}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                );
              })}
              {!todos && dados.qtd_nc === 0 && <p className="text-xs text-zinc-500">Nenhum item não conforme.</p>}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
