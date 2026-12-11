"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Camera, CheckCircle2, Pencil, Plus, Timer, Trash2, X } from "lucide-react";
import {
  agoraLocal, avisosAtividade, fmtDuracao, resumoTempos, statusAtividade, tempoAtividade, ROTULO_STATUS,
  type StatusAtividade,
} from "@/lib/tempoAtividades";
import { codigosProdutivosMaoObra, novoIdEtapa } from "@/lib/maoObraOS";
import { localDb } from "@/lib/offline-db";
import { createClient } from "@/utils/supabase/client";

// Descrições da atividade por ETAPAS no formulário de OS do site — mesmo formato do app de
// campo (descricoes_atividade). Campos que só o app preenche (mecânico/assinatura por etapa,
// vínculo com backlog) são preservados intactos ao editar aqui.

export type EtapaAtividade = {
  descricao: string;
  hora_inicio?: string | null;
  hora_fim?: string | null;
  foto?: string | null;
  mecanico_nome?: string | null;
  mecanico_matricula?: string | null;
  mecanico_assinatura?: string | null;
  mecanico_id?: string | null;
  backlog_id?: string | null;
  /** data de execução (AAAA-MM-DD); vazia = dia da abertura da OS */
  data?: string | null;
  /** Código da atividade de mão de obra (só produtivos) — gera a ficha de mão de obra do mecânico. */
  apontamento_codigo?: string | null;
  /** Identificador fixo da etapa (não muda ao reordenar) — liga a etapa à atividade da ficha. */
  etapa_id?: string | null;
  pausas?: any[] | null;
};

export const etapaVazia = (): EtapaAtividade => ({ descricao: "", hora_inicio: "", hora_fim: "", foto: "", apontamento_codigo: "", etapa_id: novoIdEtapa() });

/** Etapa lançada por um mecânico (app) que ainda não tem o código da atividade de mão de obra. */
export const etapaSemCodigoMaoObraSite = (e: EtapaAtividade) =>
  !!String(e.mecanico_nome || "").trim() && !String(e.apontamento_codigo || "").trim();

// Catálogo de apontamentos de mão de obra: do aparelho (offline) e, se vazio, do servidor.
function useCodigosMaoObra() {
  const [catalogo, setCatalogo] = useState<any[]>([]);
  useEffect(() => {
    let ativo = true;
    (async () => {
      try {
        const local = await localDb.getAll<any>("mao_obra_apontamentos_catalogo");
        if (ativo && local?.length) { setCatalogo(local); return; }
      } catch { /* sem base local: tenta o servidor */ }
      try {
        const { data } = await createClient().from("mao_obra_apontamentos_catalogo").select("*").eq("ativo", true).order("codigo");
        if (ativo && data?.length) setCatalogo(data);
      } catch { /* fica a lista padrão */ }
    })();
    return () => { ativo = false; };
  }, []);
  return useMemo(() => codigosProdutivosMaoObra(catalogo), [catalogo]);
}

/** Etapas a partir da OS: descricoes_atividade (novo) ou o texto legado `descricao`. */
export function etapasIniciais(os: any): EtapaAtividade[] {
  if (Array.isArray(os?.descricoes_atividade) && os.descricoes_atividade.length) {
    return os.descricoes_atividade.map((d: any) => ({ ...etapaVazia(), ...d, descricao: d?.descricao || "" }));
  }
  if (os?.descricao) return [{ ...etapaVazia(), descricao: os.descricao }];
  return [etapaVazia()];
}

/** Texto da coluna legada `descricao` (listagens/relatórios antigos continuam lendo ela). */
export const resumoEtapas = (etapas: EtapaAtividade[]) =>
  etapas.map((e) => e.descricao.trim()).filter(Boolean).map((t, i) => `${i + 1}) ${t}`).join("\n\n");

async function comprimirImagem(file: File): Promise<string> {
  const url = await new Promise<string>((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result as string);
    r.onerror = () => rej(r.error);
    r.readAsDataURL(file);
  });
  const img = await new Promise<HTMLImageElement>((res, rej) => {
    const i = new Image();
    i.onload = () => res(i);
    i.onerror = rej;
    i.src = url;
  });
  const escala = Math.min(1, 1600 / Math.max(img.width, img.height));
  const c = document.createElement("canvas");
  c.width = Math.round(img.width * escala);
  c.height = Math.round(img.height * escala);
  c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.8);
}

const I = "w-full px-3 py-2 text-sm rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-blue-500";
const L = "block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1";

const COR_STATUS: Record<StatusAtividade, string> = {
  nao_iniciada: "bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400",
  em_andamento: "bg-sky-50 text-sky-700 dark:bg-sky-900/30 dark:text-sky-300",
  concluida: "bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300",
};
const Selo = ({ st }: { st: StatusAtividade }) => <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase tracking-wide ${COR_STATUS[st]}`}>{ROTULO_STATUS[st]}</span>;

function useAgora(ativo: boolean) {
  const [agora, setAgora] = useState(() => agoraLocal().absoluto);
  useEffect(() => {
    if (!ativo) return;
    const t = setInterval(() => setAgora(agoraLocal().absoluto), 30000);
    return () => clearInterval(t);
  }, [ativo]);
  // o tique só força a re-renderização; o valor é sempre lido na hora (senão, ao iniciar
  // num minuto depois de abrir a tela, o "agora" ficaria antes do início e o tempo sumiria)
  return Math.max(agora, agoraLocal().absoluto);
}

/** Tempo da etapa: data, início e término; duração = término − início. */
function TempoEtapa({ e, dataPadrao, onChange, obrigatorio = false }: { e: EtapaAtividade; dataPadrao?: string | null; onChange: (n: EtapaAtividade) => void; obrigatorio?: boolean }) {
  const st = statusAtividade(e);
  const agora = useAgora(st === "em_andamento");
  const t = tempoAtividade(e, dataPadrao, agora);
  const set = (c: Partial<EtapaAtividade>) => onChange({ ...e, ...c });
  return (
    <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 p-3 space-y-3 bg-zinc-50/60 dark:bg-zinc-950/40">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <span className="flex items-center gap-1.5 text-xs font-semibold text-zinc-700 dark:text-zinc-300"><Timer size={14} className="text-blue-600" /> Tempo da atividade</span>
        <div className="flex items-center gap-2">
          <Selo st={st} />
        </div>
      </div>
      <div className="grid grid-cols-3 gap-3">
        <div>
          <label className={L}>Data de execução</label>
          <input type="date" value={e.data || ""} onChange={(ev) => set({ data: ev.target.value })} className={I} />
        </div>
        <div>
          <label className={L}>Início{obrigatorio ? " *" : ""}</label>
          <input type="time" value={e.hora_inicio || ""} onChange={(ev) => set({ hora_inicio: ev.target.value })} className={I} />
        </div>
        <div>
          <label className={L}>Término{obrigatorio ? " *" : ""}</label>
          <input type="time" value={e.hora_fim || ""} onChange={(ev) => set({ hora_fim: ev.target.value })} className={I} />
        </div>
      </div>
      {!e.data && dataPadrao && <p className="text-[11px] text-zinc-500 -mt-2">Sem data: conta como o dia da abertura da OS.</p>}
      <div className="flex items-center justify-between rounded-md bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 px-3 py-2">
        <span className="text-xs text-zinc-500">{st === "em_andamento" ? "Até agora" : "Duração"}</span>
        <span className="text-right">
          <span className="block text-sm font-bold text-zinc-900 dark:text-zinc-100 tabular-nums">{t ? fmtDuracao(t.minutos) : "—"}</span>
          {t?.viraDia && <span className="block text-[10px] text-zinc-500">término no dia seguinte</span>}
        </span>
      </div>
      {avisosAtividade(e).map((a) => <p key={a} className="text-[11px] text-amber-600">{a}</p>)}
    </div>
  );
}

/** Controle de mão de obra: total (soma de todos os mecânicos) e por mecânico. */
export function ResumoTemposEtapas({ etapas, dataPadrao }: { etapas: EtapaAtividade[]; dataPadrao?: string | null }) {
  const aberta = etapas.some((e) => statusAtividade(e) === "em_andamento");
  const agora = useAgora(aberta);
  const r = resumoTempos(etapas, dataPadrao, agora);
  if (!r.medidas) return null;
  return (
    <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 p-3 space-y-2 bg-zinc-50/60 dark:bg-zinc-950/40">
      <div className="flex items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 text-xs font-semibold text-zinc-700 dark:text-zinc-300"><Timer size={14} className="text-blue-600" /> Mão de obra total</p>
        <p className="text-base font-bold text-zinc-900 dark:text-zinc-100 tabular-nums">{fmtDuracao(r.maoDeObra)}</p>
      </div>
      {r.porMecanico.length > 0 && (
        <p className="text-[11px] text-zinc-600 dark:text-zinc-400">
          <b>Por mecânico:</b> {r.porMecanico.map((m) => `${m.nome} ${fmtDuracao(m.minutos)}`).join(" · ")}
        </p>
      )}
      <p className="text-[10px] text-zinc-500">Tempo corrido da manutenção: <b>{fmtDuracao(r.corrido)}</b> (atividades ao mesmo tempo contam 1 vez)</p>
      {r.semHorario > 0 && <p className="text-[10px] text-zinc-500">{r.semHorario} atividade(s) sem horário não entram nos totais.</p>}
    </div>
  );
}
export default function EtapasAtividade({
  etapas,
  onChange,
  dataPadrao,
  obrigatorio = false,
}: {
  etapas: EtapaAtividade[];
  onChange: (etapas: EtapaAtividade[]) => void;
  /** data de abertura da OS (AAAA-MM-DD) — usada quando a etapa não tem data */
  dataPadrao?: string | null;
  /** OS sendo fechada: início e término obrigatórios (asterisco) */
  obrigatorio?: boolean;
}) {
  const [aberta, setAberta] = useState<number | null>(() => {
    const i = etapas.findIndex((e) => !e.descricao.trim());
    return i >= 0 ? i : null;
  });
  const [excluir, setExcluir] = useState<number | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [fotoAlvo, setFotoAlvo] = useState<number | null>(null);
  const codigosMaoObra = useCodigosMaoObra();

  const atualizar = (idx: number, campo: keyof EtapaAtividade, valor: string) => {
    const arr = [...etapas];
    arr[idx] = { ...arr[idx], [campo]: valor };
    onChange(arr);
  };
  const mover = (idx: number, dir: -1 | 1) => {
    const j = idx + dir;
    if (j < 0 || j >= etapas.length) return;
    const arr = [...etapas];
    [arr[idx], arr[j]] = [arr[j], arr[idx]];
    onChange(arr);
    if (aberta === idx) setAberta(j);
  };
  const adicionar = () => {
    onChange([...etapas, etapaVazia()]);
    setAberta(etapas.length);
  };
  const confirmarExclusao = () => {
    if (excluir === null) return;
    const arr = etapas.filter((_, i) => i !== excluir);
    onChange(arr.length ? arr : [etapaVazia()]);
    setAberta(null);
    setExcluir(null);
  };

  const preenchidas = etapas.filter((e) => e.descricao.trim()).length;

  return (
    <div className="space-y-2">
      <div className="flex items-end justify-between">
        <div>
          <span className="block text-xs font-medium text-zinc-600 dark:text-zinc-400">Descrições da Atividade *</span>
          <span className="text-[11px] text-zinc-500">
            {preenchidas} de {etapas.length} {etapas.length === 1 ? "etapa preenchida" : "etapas preenchidas"}
          </span>
        </div>
      </div>

      <ResumoTemposEtapas etapas={etapas} dataPadrao={dataPadrao} />

      {etapas.map((e, idx) => {
        const n = String(idx + 1).padStart(2, "0");
        const ok = !!e.descricao.trim();
        if (idx !== aberta) {
          return (
            <div key={idx} className={`flex items-start gap-3 p-3 rounded-lg border ${ok ? "border-zinc-200 dark:border-zinc-800" : "border-amber-300 dark:border-amber-800"} bg-white dark:bg-zinc-900`}>
              <span className={`shrink-0 flex items-center justify-center w-8 h-8 rounded-md text-xs font-bold ${ok ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400" : "bg-amber-50 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400"}`}>{n}</span>
              <button type="button" onClick={() => setAberta(idx)} className="flex-1 min-w-0 text-left">
                <span className="block text-[11px] font-semibold uppercase tracking-wide text-zinc-500">Etapa {n}{e.backlog_id ? " · Backlog" : ""}</span>
                <span className={`block text-sm truncate ${ok ? "text-zinc-900 dark:text-zinc-100" : "text-amber-700 dark:text-amber-400"}`}>{ok ? e.descricao.trim() : "Clique para preencher"}</span>
                {(e.hora_inicio || e.mecanico_nome || e.foto) && (
                  <span className="block text-[11px] text-zinc-500 truncate">
                    {[e.hora_inicio && `${e.hora_inicio}${e.hora_fim ? `–${e.hora_fim}` : ""}${(() => { const t = statusAtividade(e) === "concluida" ? tempoAtividade(e, dataPadrao) : null; return t ? ` · ${fmtDuracao(t.minutos)}` : ""; })()}`, e.hora_inicio && ROTULO_STATUS[statusAtividade(e)], e.mecanico_nome, e.foto && "com foto"].filter(Boolean).join(" · ")}
                  </span>
                )}
              </button>
              <div className="flex items-center gap-0.5 shrink-0">
                {ok ? <CheckCircle2 size={16} className="text-emerald-600 mr-1" /> : <Pencil size={14} className="text-amber-600 mr-1" />}
                <button type="button" title="Subir" disabled={idx === 0} onClick={() => mover(idx, -1)} className="p-1.5 rounded text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-30"><ArrowUp size={14} /></button>
                <button type="button" title="Descer" disabled={idx === etapas.length - 1} onClick={() => mover(idx, 1)} className="p-1.5 rounded text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-30"><ArrowDown size={14} /></button>
                {etapas.length > 1 && (
                  <button type="button" title="Excluir etapa" onClick={() => setExcluir(idx)} className="p-1.5 rounded text-red-500 hover:bg-red-50 dark:hover:bg-red-900/20"><Trash2 size={14} /></button>
                )}
              </div>
            </div>
          );
        }
        return (
          <div key={idx} className="p-3 rounded-lg border border-blue-400 dark:border-blue-700 bg-white dark:bg-zinc-900 space-y-3">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-2 text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                <span className="flex items-center justify-center w-8 h-8 rounded-md text-xs font-bold bg-blue-50 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400">{n}</span>
                Etapa {n}{e.backlog_id ? " · Backlog" : ""}
              </span>
              <button type="button" onClick={() => setAberta(null)} className="text-xs font-medium text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200">Recolher</button>
            </div>
            <div>
              <label className={L}>O que foi feito *</label>
              <textarea rows={3} value={e.descricao} onChange={(ev) => atualizar(idx, "descricao", ev.target.value)} placeholder="Descreva a falha ou a manutenção desta etapa..." className={`${I} resize-y`} />
            </div>
            {/* Atividade de mão de obra: todo serviço da OS é produtivo. Etapa com mecânico vira
                atividade na ficha de mão de obra dele ao salvar a OS (lib/maoObraOS.ts). */}
            <div>
              <label className={L}>Atividade de mão de obra{e.mecanico_nome ? " *" : ""}</label>
              <div className="grid grid-cols-4 sm:grid-cols-6 gap-1.5">
                {codigosMaoObra.map((c) => {
                  const ativo = e.apontamento_codigo === c.codigo;
                  return (
                    <button
                      key={c.codigo}
                      type="button"
                      onClick={() => atualizar(idx, "apontamento_codigo", ativo ? "" : c.codigo)}
                      className={`rounded-md border px-1.5 py-1.5 text-center ${ativo ? "border-emerald-500 bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300" : "border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800"}`}
                    >
                      <span className="block font-mono text-[9px] text-zinc-500">{c.codigo}</span>
                      <span className="block text-[10px] font-semibold leading-tight">{c.descricao}</span>
                    </button>
                  );
                })}
              </div>
              <p className="mt-1 text-[11px] text-zinc-500">Produtivo. Com mecânico na etapa, entra na ficha de mão de obra dele ao salvar a OS.</p>
            </div>
            <TempoEtapa
              e={e}
              obrigatorio={obrigatorio}
              dataPadrao={dataPadrao}
              onChange={(nova) => {
                const arr = [...etapas];
                arr[idx] = nova;
                onChange(arr);
              }}
            />
            <div>
              <label className={L}>Foto da etapa</label>
              {e.foto ? (
                <div className="relative w-40 aspect-video rounded-lg overflow-hidden border border-zinc-200 dark:border-zinc-700">
                  <img src={e.foto} alt={`Etapa ${n}`} className="w-full h-full object-cover" />
                  <button type="button" onClick={() => atualizar(idx, "foto", "")} className="absolute top-1 right-1 p-1 rounded-full bg-red-600 text-white"><X size={12} /></button>
                </div>
              ) : (
                <button type="button" onClick={() => { setFotoAlvo(idx); fileRef.current?.click(); }} className="flex items-center gap-2 px-3 py-2 text-sm rounded-lg border border-dashed border-zinc-300 dark:border-zinc-700 text-zinc-600 dark:text-zinc-400 hover:bg-zinc-50 dark:hover:bg-zinc-800">
                  <Camera size={14} /> Anexar foto
                </button>
              )}
            </div>
            {e.mecanico_nome && <p className="text-[11px] text-zinc-500">Mecânico desta etapa (lançado no app): <b>{e.mecanico_nome}</b></p>}
            <div className="flex justify-end">
              <button type="button" onClick={() => setAberta(null)} disabled={!e.descricao.trim() || etapaSemCodigoMaoObraSite(e)} className="px-4 py-2 text-sm font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50">
                Concluir etapa {n}
              </button>
            </div>
          </div>
        );
      })}

      <button type="button" onClick={adicionar} className="w-full flex items-center justify-center gap-2 py-2.5 text-sm font-medium rounded-lg border border-dashed border-zinc-300 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800">
        <Plus size={15} /> Adicionar etapa {String(etapas.length + 1).padStart(2, "0")}
      </button>

      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={async (ev) => {
          const f = ev.target.files?.[0];
          ev.target.value = "";
          if (!f || fotoAlvo === null) return;
          try {
            atualizar(fotoAlvo, "foto", await comprimirImagem(f));
          } catch {
            alert("Não foi possível ler essa imagem.");
          }
        }}
      />

      {excluir !== null && (
        <div className="fixed inset-0 z-[120] flex items-center justify-center p-4 bg-black/50">
          <div className="w-full max-w-sm rounded-xl bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 p-5 space-y-3 shadow-2xl">
            <p className="text-base font-semibold text-zinc-900 dark:text-zinc-100">Excluir a etapa {String(excluir + 1).padStart(2, "0")}?</p>
            <p className="text-sm text-zinc-500">
              {etapas[excluir]?.backlog_id ? "Ela fechava um item do backlog." : "O texto, horários e foto desta etapa serão apagados."}
            </p>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setExcluir(null)} className="px-4 py-2 text-sm rounded-lg text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800">Cancelar</button>
              <button type="button" onClick={confirmarExclusao} className="px-4 py-2 text-sm font-medium rounded-lg bg-red-600 text-white hover:bg-red-700">Excluir etapa</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
