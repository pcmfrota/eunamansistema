"use client";

// Histórico completo da Inspeção de Frota MEC (sem corte de data): filtros por período, placa,
// mecânico, tipo de checklist e "só com não conformes"; linha do tempo de cada placa com os
// backlogs que cada inspeção gerou (e a situação atual deles); exportação para Excel e PDF das
// fichas selecionadas. Só leitura: nada aqui grava ou apaga.
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { FileDown, FileSpreadsheet, History, Loader2, Search, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { TIPOS_INSPECAO_MEC, rotuloItemInspecaoMec, secoesInspecaoMec, type TipoInspecaoMec } from "@/lib/inspecaoFrotaMec";
import { htmlFichaInspecaoMec, numeroInspecaoMec } from "@/lib/fichaInspecaoMec";
import { gerarBlobPaginasFicha } from "@/lib/fichaOS";
import { salvarOuCompartilharBlob } from "@/lib/pdf-share";
import { buscarHistoricoInspecoesMec, getInspecoesFrotaMecCompletas, getLinhaDoTempoPlacaMec, type FiltroHistoricoMec } from "./actions";

const MAX_PDF = 30;
const LOGO = "/logo-eunaman-full.png";

const fmtBR = (iso?: string | null) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || "")); return m ? `${m[3]}/${m[2]}/${m[1]}` : "-"; };
const fmtDataHora = (iso?: string | null) => { if (!iso) return ""; const d = new Date(iso); return Number.isNaN(d.getTime()) ? "" : d.toLocaleString("pt-BR"); };
const ROTULO_RESULTADO: Record<string, string> = { aprovado: "Aprovado", com_pendencia: "C/ pendência", reprovado: "Reprovado" };
const hojeISO = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const backlogFechado = (s?: string | null) => /CONCLU|FINALIZ|EXECUTAD|CANCEL|ENCERRAD|FECHAD/i.test(String(s || ""));

type Linha = {
  id: string; placa: string; tipo_checklist: string; data_inspecao: string; hora_inicio: string | null; hora_fim: string | null;
  km_inicial: number | null; km_final: number | null; horimetro: number | null; numero_os: string | null; frota_prefixo: string | null;
  turno: string | null; motorista: string | null; mecanico: string | null; mecanico_matricula: string | null;
  qtd_conforme: number; qtd_nc: number; qtd_na: number; total_itens: number; resultado: string | null; concordou_em: string | null;
  criado_por_nome: string | null; created_at: string;
};

/** Itens NC de uma inspeção completa, na ordem do checklist. */
function itensNC(i: any) {
  const tipo = i?.tipo_checklist as TipoInspecaoMec;
  const resp = i?.respostas || {};
  if (!TIPOS_INSPECAO_MEC[tipo]) return Object.entries(resp).filter(([, r]: any) => r?.r === "NC").map(([id, r]: any) => ({ id, rotulo: id, r }));
  return secoesInspecaoMec(tipo).flatMap((s) => s.itens.filter((it) => resp[it.id]?.r === "NC").map((it) => ({ id: it.id, rotulo: rotuloItemInspecaoMec(tipo, it.id), r: resp[it.id] })));
}

export default function HistoricoInspecoesMec({ frota, onAbrir }: { frota: { placa: string; modulo: string | null }[]; onAbrir: (id: string) => void }) {
  const [filtro, setFiltro] = useState<FiltroHistoricoMec>({ de: "", ate: "", placa: "", mecanico: "", tipo: "", soNc: false });
  const [linhas, setLinhas] = useState<Linha[]>([]);
  const [total, setTotal] = useState(0);
  const [limite, setLimite] = useState(0);
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState("");
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [exportando, setExportando] = useState<"" | "excel" | "pdf">("");
  const [placaLinha, setPlacaLinha] = useState<string | null>(null);

  const moduloPorPlaca = useMemo(() => Object.fromEntries(frota.map((v) => [v.placa, v.modulo])), [frota]);

  const buscar = async (f: FiltroHistoricoMec = filtro) => {
    if (f.de && f.ate && f.de > f.ate) { setErro("A data inicial é depois da data final."); return; }
    setCarregando(true);
    setErro("");
    try {
      const r = await buscarHistoricoInspecoesMec(f);
      if ("error" in r && r.error) { setErro(r.error); return; }
      setLinhas(((r as any).data || []) as Linha[]);
      setTotal((r as any).total || 0);
      setLimite((r as any).limite || 0);
      setSel(new Set());
    } catch (e: any) {
      setErro(e?.message || String(e));
    } finally {
      setCarregando(false);
    }
  };

  useEffect(() => { void buscar(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const limpar = () => {
    const f = { de: "", ate: "", placa: "", mecanico: "", tipo: "", soNc: false };
    setFiltro(f);
    void buscar(f);
  };

  const resumo = useMemo(() => {
    const placas = new Set(linhas.map((l) => l.placa));
    const nc = linhas.reduce((n, l) => n + (l.qtd_nc || 0), 0);
    return { inspecoes: linhas.length, placas: placas.size, nc, comNc: linhas.filter((l) => l.qtd_nc > 0).length };
  }, [linhas]);

  const todosMarcados = linhas.length > 0 && linhas.every((l) => sel.has(l.id));
  const alternarTodos = () => setSel(todosMarcados ? new Set() : new Set(linhas.slice(0, MAX_PDF).map((l) => l.id)));
  const alternar = (id: string) => setSel((s) => {
    const n = new Set(s);
    if (n.has(id)) n.delete(id);
    else if (n.size < MAX_PDF) n.add(id);
    else alert(`Selecione no máximo ${MAX_PDF} fichas por PDF.`);
    return n;
  });

  async function buscarCompletas(ids: string[]) {
    const out: any[] = [];
    for (let k = 0; k < ids.length; k += 200) {
      const r = await getInspecoesFrotaMecCompletas(ids.slice(k, k + 200));
      if ("error" in r && r.error) throw new Error(r.error);
      out.push(...((r as any).data || []));
    }
    return out;
  }

  const exportarExcel = async () => {
    if (!linhas.length) return;
    setExportando("excel");
    try {
      const XLSX = await import("xlsx");
      const completas = await buscarCompletas(linhas.map((l) => l.id));
      const porId = new Map(completas.map((c) => [c.id, c]));
      const aba1 = linhas.map((l) => ({
        "Nº inspeção": numeroInspecaoMec(l),
        Data: fmtBR(l.data_inspecao),
        Placa: l.placa,
        Checklist: TIPOS_INSPECAO_MEC[l.tipo_checklist as TipoInspecaoMec] || l.tipo_checklist,
        Módulo: moduloPorPlaca[l.placa] || "",
        "Hora início": l.hora_inicio || "",
        "Hora término": l.hora_fim || "",
        "KM inicial": l.km_inicial ?? "",
        "KM final": l.km_final ?? "",
        Horímetro: l.horimetro ?? "",
        "O.S.": l.numero_os || "",
        "Frota / prefixo": l.frota_prefixo || "",
        Turno: l.turno || "",
        Mecânico: l.mecanico || "",
        Matrícula: l.mecanico_matricula || "",
        Motorista: l.motorista || "",
        "Itens verificados": (l.qtd_conforme || 0) + (l.qtd_nc || 0) + (l.qtd_na || 0),
        Conformes: l.qtd_conforme,
        "Não conformes": l.qtd_nc,
        "Não se aplica": l.qtd_na,
        Resultado: ROTULO_RESULTADO[l.resultado || ""] || "",
        "Assinada / aceite em": fmtDataHora(l.concordou_em),
        "Lançado por": l.criado_por_nome || "",
      }));
      const aba2: Record<string, unknown>[] = [];
      for (const l of linhas) {
        const c = porId.get(l.id);
        if (!c) continue;
        for (const it of itensNC(c)) {
          aba2.push({
            "Nº inspeção": numeroInspecaoMec(l),
            Data: fmtBR(l.data_inspecao),
            Placa: l.placa,
            Mecânico: l.mecanico || "",
            Item: it.rotulo,
            "Defeito / ação": it.r?.obs || "",
            Criticidade: String(it.r?.crit || "B").toUpperCase() === "A" ? "A - Crítico" : "B - Normal",
            Fotos: (it.r?.fotos || []).length,
            "Backlog (id)": it.r?.backlog_id || "",
          });
        }
      }
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(aba1), "Inspeções");
      XLSX.utils.book_append_sheet(wb, aba2.length ? XLSX.utils.json_to_sheet(aba2) : XLSX.utils.aoa_to_sheet([["Nenhum item não conforme no filtro."]]), "Itens não conformes");
      XLSX.writeFile(wb, `Historico_Inspecao_Frota_MEC_${hojeISO()}.xlsx`);
    } catch (e: any) {
      alert("Erro ao exportar: " + (e?.message || String(e)));
    } finally {
      setExportando("");
    }
  };

  const exportarPdf = async () => {
    const ids = linhas.filter((l) => sel.has(l.id)).map((l) => l.id);
    if (!ids.length) { alert("Marque as fichas que vão no PDF."); return; }
    setExportando("pdf");
    try {
      const completas = await buscarCompletas(ids);
      const paginas = completas.map((c) => htmlFichaInspecaoMec({ ...c, modulo: moduloPorPlaca[c.placa] || null }, { logoUrl: LOGO }));
      const blob = await gerarBlobPaginasFicha(paginas);
      await salvarOuCompartilharBlob(blob, `Fichas_Inspecao_Frota_MEC_${hojeISO()}_${ids.length}.pdf`, "Fichas de Inspeção de Frota", `${ids.length} ficha(s)`, "download");
    } catch (e: any) {
      alert("Erro ao gerar o PDF: " + (e?.message || String(e)));
    } finally {
      setExportando("");
    }
  };

  const inputCls = "px-2.5 py-2 text-xs bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-lg outline-none focus:ring-2 focus:ring-green-500 dark:text-white";
  const labelCls = "block text-[10px] font-bold uppercase text-zinc-500 mb-1";

  return (
    <div className="space-y-3">
      <form onSubmit={(e) => { e.preventDefault(); void buscar(); }} className="p-3 border-b border-zinc-200 dark:border-zinc-800 grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-2 items-end">
        <div><label className={labelCls}>De</label><input type="date" value={filtro.de || ""} onChange={(e) => setFiltro((f) => ({ ...f, de: e.target.value }))} className={cn(inputCls, "w-full")} /></div>
        <div><label className={labelCls}>Até</label><input type="date" value={filtro.ate || ""} onChange={(e) => setFiltro((f) => ({ ...f, ate: e.target.value }))} className={cn(inputCls, "w-full")} /></div>
        <div>
          <label className={labelCls}>Placa</label>
          <input list="hist-mec-placas" value={filtro.placa || ""} onChange={(e) => setFiltro((f) => ({ ...f, placa: e.target.value.toUpperCase() }))} placeholder="Todas" className={cn(inputCls, "w-full font-mono")} />
          <datalist id="hist-mec-placas">{frota.map((v) => <option key={v.placa} value={v.placa} />)}</datalist>
        </div>
        <div><label className={labelCls}>Mecânico</label><input value={filtro.mecanico || ""} onChange={(e) => setFiltro((f) => ({ ...f, mecanico: e.target.value }))} placeholder="Todos" className={cn(inputCls, "w-full")} /></div>
        <div>
          <label className={labelCls}>Checklist</label>
          <select value={filtro.tipo || ""} onChange={(e) => setFiltro((f) => ({ ...f, tipo: e.target.value }))} className={cn(inputCls, "w-full")}>
            <option value="">Todos</option>
            {Object.entries(TIPOS_INSPECAO_MEC).map(([k, t]) => <option key={k} value={k}>{t}</option>)}
          </select>
        </div>
        <label className="flex items-center gap-2 text-xs font-bold text-zinc-600 dark:text-zinc-300 pb-2">
          <input type="checkbox" checked={!!filtro.soNc} onChange={(e) => setFiltro((f) => ({ ...f, soNc: e.target.checked }))} className="accent-red-600 w-4 h-4" /> Só com não conformes
        </label>
        <div className="flex gap-2">
          <button type="submit" disabled={carregando} className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-green-700 text-white text-xs font-bold disabled:opacity-50">
            {carregando ? <Loader2 size={14} className="animate-spin" /> : <Search size={14} />} Buscar
          </button>
          <button type="button" onClick={limpar} className="px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 text-xs font-bold text-zinc-600 dark:text-zinc-300">Limpar</button>
        </div>
      </form>

      <div className="px-3 flex flex-wrap items-center gap-3 text-xs">
        <span className="text-zinc-500"><b className="text-zinc-900 dark:text-white">{resumo.inspecoes}</b> inspeções · <b className="text-zinc-900 dark:text-white">{resumo.placas}</b> placas · <b className="text-red-600">{resumo.comNc}</b> com não conforme · <b className="text-red-600">{resumo.nc}</b> itens NC</span>
        {total > linhas.length && <span className="text-amber-600 font-bold">Mostrando as {linhas.length} mais recentes de {total} (limite {limite}). Use os filtros para ver as demais.</span>}
        <div className="ml-auto flex gap-2">
          <button onClick={exportarExcel} disabled={!linhas.length || !!exportando} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-green-700 text-green-700 dark:text-green-400 text-xs font-bold disabled:opacity-40">
            {exportando === "excel" ? <Loader2 size={14} className="animate-spin" /> : <FileSpreadsheet size={14} />} Excel ({linhas.length})
          </button>
          <button onClick={exportarPdf} disabled={!sel.size || !!exportando} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-green-700 text-white text-xs font-bold disabled:opacity-40">
            {exportando === "pdf" ? <Loader2 size={14} className="animate-spin" /> : <FileDown size={14} />} PDF das fichas ({sel.size})
          </button>
        </div>
      </div>
      {erro && <p className="px-3 text-xs font-bold text-red-600">Erro: {erro}</p>}

      <table className="w-full text-left text-sm text-zinc-600 dark:text-zinc-400">
        <thead className="bg-zinc-50 dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100 font-semibold border-y dark:border-zinc-800 uppercase text-[10px] tracking-wider">
          <tr>
            <th className="px-3 py-2 w-8"><input type="checkbox" checked={todosMarcados} onChange={alternarTodos} title={`Marcar até ${MAX_PDF} para o PDF`} className="accent-green-700" /></th>
            <th className="px-3 py-2">Data</th><th className="px-3 py-2">Placa</th><th className="px-3 py-2">Checklist</th><th className="px-3 py-2">Mecânico</th>
            <th className="px-3 py-2 text-center">C</th><th className="px-3 py-2 text-center">NC</th><th className="px-3 py-2 text-center">NA</th>
            <th className="px-3 py-2">Resultado</th><th className="px-3 py-2">Assinada</th><th className="px-3 py-2"></th>
          </tr>
        </thead>
        <tbody>
          {linhas.map((l) => (
            <tr key={l.id} className={cn("border-b dark:border-zinc-800 hover:bg-zinc-50 dark:hover:bg-zinc-800/50", sel.has(l.id) && "bg-green-50/60 dark:bg-green-900/10")}>
              <td className="px-3 py-2"><input type="checkbox" checked={sel.has(l.id)} onChange={() => alternar(l.id)} className="accent-green-700" /></td>
              <td className="px-3 py-2 whitespace-nowrap">{fmtBR(l.data_inspecao)}</td>
              <td className="px-3 py-2">
                <button onClick={() => setPlacaLinha(l.placa)} title="Ver a linha do tempo desta placa" className="font-mono font-bold text-zinc-900 dark:text-zinc-100 hover:text-green-700 hover:underline inline-flex items-center gap-1">
                  {l.placa} <History size={12} className="text-zinc-400" />
                </button>
              </td>
              <td className="px-3 py-2">{TIPOS_INSPECAO_MEC[l.tipo_checklist as TipoInspecaoMec] || l.tipo_checklist}</td>
              <td className="px-3 py-2">{l.mecanico || "-"}</td>
              <td className="px-3 py-2 text-center text-green-600">{l.qtd_conforme}</td>
              <td className={cn("px-3 py-2 text-center font-bold", l.qtd_nc > 0 ? "text-red-600" : "")}>{l.qtd_nc}</td>
              <td className="px-3 py-2 text-center">{l.qtd_na}</td>
              <td className="px-3 py-2">{ROTULO_RESULTADO[l.resultado || ""] || "-"}</td>
              <td className="px-3 py-2">{l.concordou_em ? <span className="text-green-600 font-bold">Sim</span> : "-"}</td>
              <td className="px-3 py-2 text-right"><button onClick={() => onAbrir(l.id)} className="text-xs font-bold text-green-700 dark:text-green-400 hover:underline">Ver ficha</button></td>
            </tr>
          ))}
          {!carregando && linhas.length === 0 && <tr><td colSpan={11} className="text-center py-8 text-zinc-500">Nenhuma inspeção encontrada com esses filtros.</td></tr>}
          {carregando && linhas.length === 0 && <tr><td colSpan={11} className="text-center py-8 text-zinc-500"><Loader2 className="animate-spin inline" size={18} /></td></tr>}
        </tbody>
      </table>

      {placaLinha && <LinhaDoTempoPlaca placa={placaLinha} modulo={moduloPorPlaca[placaLinha] || null} onClose={() => setPlacaLinha(null)} onAbrir={onAbrir} />}
    </div>
  );
}

function LinhaDoTempoPlaca({ placa, modulo, onClose, onAbrir }: { placa: string; modulo: string | null; onClose: () => void; onAbrir: (id: string) => void }) {
  const [dados, setDados] = useState<any[] | null>(null);
  const [backlogs, setBacklogs] = useState<Record<string, { status: string | null; criticidade: string | null }>>({});
  const [erro, setErro] = useState("");

  useEffect(() => {
    let ativo = true;
    getLinhaDoTempoPlacaMec(placa).then((r) => {
      if (!ativo) return;
      if ("error" in r && r.error) { setErro(r.error); return; }
      setDados((r as any).data || []);
      setBacklogs((r as any).backlogs || {});
    });
    return () => { ativo = false; };
  }, [placa]);

  const resumo = useMemo(() => {
    const lista = dados || [];
    let nc = 0, abertos = 0, fechados = 0;
    for (const i of lista) for (const it of itensNC(i)) {
      nc++;
      const b = it.r?.backlog_id ? backlogs[it.r.backlog_id] : undefined;
      if (b) (backlogFechado(b.status) ? fechados++ : abertos++);
    }
    return { total: lista.length, nc, abertos, fechados, primeira: lista[lista.length - 1]?.data_inspecao, ultima: lista[0]?.data_inspecao };
  }, [dados, backlogs]);

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-start justify-center p-4 overflow-y-auto" onClick={onClose}>
      <div className="bg-white dark:bg-zinc-950 rounded-xl border border-zinc-200 dark:border-zinc-800 w-full max-w-3xl my-6" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between p-4 border-b border-zinc-200 dark:border-zinc-800">
          <div>
            <h3 className="font-bold dark:text-white flex items-center gap-2"><History size={18} /> Linha do tempo · <span className="font-mono">{placa}</span></h3>
            {modulo && <p className="text-xs text-zinc-500">{modulo}</p>}
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-900"><X size={18} /></button>
        </div>
        {!dados ? (
          <div className="p-8 text-center text-sm text-zinc-500">{erro ? `Erro: ${erro}` : <Loader2 className="animate-spin inline" size={20} />}</div>
        ) : (
          <div className="p-4 space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
              {[
                ["Inspeções", String(resumo.total)],
                ["Primeira", fmtBR(resumo.primeira)],
                ["Última", fmtBR(resumo.ultima)],
                ["Itens não conformes", String(resumo.nc)],
                ["Backlogs abertos / fechados", `${resumo.abertos} / ${resumo.fechados}`],
              ].map(([k, v]) => (
                <div key={k} className="rounded-lg bg-zinc-50 dark:bg-zinc-900 p-2">
                  <p className="text-[10px] uppercase text-zinc-500">{k}</p>
                  <p className="font-semibold dark:text-white">{v}</p>
                </div>
              ))}
            </div>
            {dados.length === 0 && <p className="text-sm text-zinc-500 text-center py-6">Nenhuma inspeção lançada para esta placa.</p>}
            <ol className="relative border-l-2 border-zinc-200 dark:border-zinc-800 ml-2 space-y-4">
              {dados.map((i) => {
                const ncs = itensNC(i);
                return (
                  <li key={i.id} className="ml-4 relative">
                    <span className={cn("absolute -left-[23px] top-4 w-3 h-3 rounded-full border-2 border-white dark:border-zinc-950", ncs.length ? "bg-red-600" : "bg-green-600")} />
                    <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 p-3">
                      <div className="flex flex-wrap items-center gap-2 text-sm">
                        <b className="dark:text-white">{fmtBR(i.data_inspecao)}</b>
                        <span className="text-xs text-zinc-500">{i.hora_inicio || "-"} às {i.hora_fim || "-"}</span>
                        <span className="text-xs text-zinc-500">· {i.mecanico || "-"}</span>
                        <span className={cn("text-[11px] font-bold px-1.5 py-0.5 rounded", ncs.length ? "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400" : "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400")}>
                          {ncs.length ? `${ncs.length} não conforme${ncs.length > 1 ? "s" : ""}` : "Tudo conforme"}
                        </span>
                        {i.concordou_em && <span className="text-[11px] text-green-600 font-bold">Assinada</span>}
                        <button onClick={() => onAbrir(i.id)} className="ml-auto text-xs font-bold text-green-700 dark:text-green-400 hover:underline">Ver ficha</button>
                      </div>
                      {ncs.length > 0 && (
                        <ul className="mt-2 space-y-1.5">
                          {ncs.map((it) => {
                            const b = it.r?.backlog_id ? backlogs[it.r.backlog_id] : undefined;
                            const critA = String(it.r?.crit || "B").toUpperCase() === "A";
                            return (
                              <li key={it.id} className="text-xs flex flex-wrap items-start gap-2 bg-zinc-50 dark:bg-zinc-900 rounded p-2">
                                <span className={cn("font-black px-1 rounded text-[10px]", critA ? "bg-red-600 text-white" : "bg-blue-600 text-white")}>{critA ? "A" : "B"}</span>
                                <span className="flex-1 min-w-[200px] dark:text-zinc-200"><b>{it.rotulo}</b>{it.r?.obs ? ` · ${it.r.obs}` : ""}</span>
                                <span className={cn("text-[10px] font-bold px-1.5 py-0.5 rounded whitespace-nowrap",
                                  !b ? "bg-zinc-200 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400" : backlogFechado(b.status) ? "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400" : "bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400")}>
                                  {b ? `Backlog: ${b.status || "PENDENTE"}` : "Backlog não encontrado"}
                                </span>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </div>
                  </li>
                );
              })}
            </ol>
            {resumo.nc > 0 && <Link href="/backlog" className="inline-block text-xs font-bold text-green-700 dark:text-green-400 hover:underline">Abrir o Backlog</Link>}
          </div>
        )}
      </div>
    </div>
  );
}
