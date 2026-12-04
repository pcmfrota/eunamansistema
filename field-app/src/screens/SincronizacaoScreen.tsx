import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  AlertTriangle,
  CheckCircle2,
  CloudOff,
  UploadCloud,
  RefreshCw,
  RotateCcw,
  Trash2,
  Clock,
  ChevronRight,
  Inbox,
  ShieldAlert,
} from "lucide-react";
import { useOffline } from "@/components/offline-provider";
import { localDb, type SyncItem } from "@/lib/offline-db";
import { cn } from "@/lib/utils";
import { createClient } from "@/utils/supabase/client";
import { ConfirmDialog } from "../ui/primitives/ConfirmDialog";
import { useToast } from "../ui/primitives/Toast";
import { RascunhosSyncSecao } from "./RascunhosSyncSecao";
import { FotosEnvioSecao } from "./FotosEnvioSecao";
import {
  CHAVE_ABRIR_OS_PENDENTE,
  getActionLabel,
  getEntityColor,
  getEntityIcon,
  getEntityLabel,
  getItemDescription,
} from "../ui/primitives/OfflineSyncSheet";

// Central de sincronização (rota #/sincronizacao): tudo que está no aparelho esperando subir,
// o que o servidor recusou (com o motivo), o que acabou de subir e registros locais que ficaram
// marcados como pendentes sem nada na fila. Antes, os itens recusados sumiam da tela sem aviso.

function tempoRelativo(ms?: number | null, agora = Date.now()): string {
  if (!ms) return "nunca";
  const min = Math.floor((agora - ms) / 60000);
  if (min < 1) return "agora mesmo";
  if (min < 60) return `há ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `há ${h} h`;
  const d = Math.floor(h / 24);
  return `há ${d} ${d === 1 ? "dia" : "dias"}`;
}

function dataHora(ms?: number | null): string {
  if (!ms) return "";
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getDate())}/${p(d.getMonth() + 1)} às ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** Erro técnico -> frase que o usuário entende (o original continua visível embaixo). */
function explicarErro(msg?: string): string {
  const m = String(msg || "").toLowerCase();
  if (!m) return "O sistema recusou este registro.";
  if (m.includes("duplicate") || m.includes("unique")) return "Já existe um registro igual no sistema (provavelmente já foi enviado antes).";
  if (m.includes("row-level") || m.includes("rls") || m.includes("permission") || m.includes("not authorized") || m.includes("negada"))
    return "Seu usuário não tem permissão para gravar este registro.";
  if (m.includes("uuid") || m.includes("invalid input syntax")) return "O registro aponta para algo que ainda não existe no sistema (ex.: editado antes de ser enviado).";
  if (m.includes("null value") || m.includes("not-null") || m.includes("obrigatório") || m.includes("required"))
    return "Falta um campo obrigatório.";
  if (m.includes("foreign key")) return "O registro aponta para uma placa/cadastro que não existe mais no sistema.";
  if (m.includes("failed to fetch") || m.includes("network") || m.includes("timeout")) return "Falha de conexão com o servidor.";
  return "O sistema recusou este registro.";
}

type Orfao = { store: string; id: string; titulo: string; detalhe: string; registro: any; temp: boolean; noServidor?: string | null };

// OS provisória: procura no sistema a mesma placa com o mesmo início de manutenção.
// Retorna o número real, null (não achou) ou undefined (não deu pra checar).
async function procurarNoServidor(o: any): Promise<string | null | undefined> {
  if (!o?.equipamento_id || !o?.data_abertura) return undefined;
  try {
    const ini = String(o.data_abertura).slice(0, 16);
    const { data, error } = await createClient()
      .from("ordens_servico")
      .select("numero_os, data_abertura")
      .eq("equipamento_id", o.equipamento_id)
      .gte("data_abertura", `${ini.slice(0, 10)}T00:00:00`)
      .lte("data_abertura", `${ini.slice(0, 10)}T23:59:59`);
    if (error) return undefined;
    const achou = (data || []).find((r: any) => String(r.data_abertura || "").slice(0, 16) === ini);
    return achou ? achou.numero_os : null;
  } catch {
    return undefined;
  }
}

// Registros que ficaram marcados como "pendentes" no aparelho sem nenhum envio na fila.
async function buscarOrfaos(online: boolean): Promise<Orfao[]> {
  const fila = await localDb.getAll<any>("sync_queue");
  const tempNums = new Set(fila.filter((q) => q.entity === "os").map((q) => q?.payload?.temp_numero_os).filter(Boolean));
  const idsNaFila = new Set(fila.map((q) => String(q?.payload?.id ?? (typeof q?.payload === "string" ? q.payload : ""))).filter(Boolean));
  const orfaos: Orfao[] = [];
  try {
    const ordens = await localDb.getAll<any>("ordens_servico");
    for (const o of ordens) {
      const temp = String(o.id).startsWith("temp_") || String(o.numero_os || "").startsWith("OS-OFF-");
      if (!o._isPendingSync && !temp) continue;
      if (tempNums.has(o.numero_os) || idsNaFila.has(String(o.id))) continue;
      orfaos.push({
        store: "ordens_servico",
        id: String(o.id),
        registro: o,
        temp,
        noServidor: temp && online ? await procurarNoServidor(o) : undefined,
        titulo: `OS ${o.numero_os || "—"} · ${o.placa || "sem placa"}`,
        detalhe: temp
          ? "OS criada sem internet que ficou marcada como pendente, mas não está mais na fila de envio."
          : "Marcada como pendente, mas não há alteração dela esperando envio.",
      });
    }
  } catch {}
  return orfaos;
}

export function SincronizacaoScreen() {
  const { isOnline, pendingCount, syncing, triggerSync, queueItems, recentlySynced, failedItems, lastSyncAt, lastError, retryFailed, discardItem } =
    useOffline();
  const navigate = useNavigate();
  const toast = useToast();
  const [agora, setAgora] = useState(Date.now());
  const [orfaos, setOrfaos] = useState<Orfao[]>([]);
  const [descartar, setDescartar] = useState<SyncItem | null>(null);
  const [limparOrfao, setLimparOrfao] = useState<Orfao | null>(null);

  const recarregarOrfaos = useCallback(() => {
    buscarOrfaos(isOnline).then(setOrfaos).catch(() => setOrfaos([]));
  }, [isOnline]);

  useEffect(() => {
    const t = setInterval(() => setAgora(Date.now()), 30000);
    recarregarOrfaos();
    const ev = () => recarregarOrfaos();
    window.addEventListener("offline-sync-completed", ev);
    window.addEventListener("offline-db-updated-ordens_servico", ev);
    window.addEventListener("offline-db-updated-sync_queue", ev);
    return () => {
      clearInterval(t);
      window.removeEventListener("offline-sync-completed", ev);
      window.removeEventListener("offline-db-updated-ordens_servico", ev);
      window.removeEventListener("offline-db-updated-sync_queue", ev);
    };
  }, [recarregarOrfaos]);

  useEffect(recarregarOrfaos, [pendingCount, failedItems.length, recarregarOrfaos]);

  const problemas = failedItems.length + orfaos.length;
  const estado: { titulo: string; sub: string; cor: string; icone: JSX.Element } = !isOnline
    ? {
        titulo: "Sem conexão",
        sub: pendingCount ? `${pendingCount} ${pendingCount === 1 ? "registro salvo" : "registros salvos"} no aparelho. Sobe sozinho quando a internet voltar.` : "Pode continuar trabalhando: tudo fica salvo no aparelho.",
        cor: "from-amber-600/25 to-amber-600/5 border-amber-500/30 text-amber-300",
        icone: <CloudOff size={28} />,
      }
    : syncing
    ? { titulo: "Sincronizando…", sub: "Enviando seus registros e baixando as atualizações do sistema.", cor: "from-sky-600/25 to-sky-600/5 border-sky-500/30 text-sky-300", icone: <RefreshCw size={28} className="animate-spin" /> }
    : problemas > 0
    ? { titulo: "Precisa da sua atenção", sub: `${problemas} ${problemas === 1 ? "item não pôde" : "itens não puderam"} ser sincronizado${problemas === 1 ? "" : "s"}. Veja abaixo.`, cor: "from-red-600/25 to-red-600/5 border-red-500/30 text-red-300", icone: <AlertTriangle size={28} /> }
    : pendingCount > 0
    ? { titulo: "Aguardando envio", sub: `${pendingCount} ${pendingCount === 1 ? "registro" : "registros"} na fila.`, cor: "from-amber-600/25 to-amber-600/5 border-amber-500/30 text-amber-300", icone: <UploadCloud size={28} /> }
    : { titulo: "Tudo sincronizado", sub: "Seus dados estão iguais aos do sistema.", cor: "from-emerald-600/25 to-emerald-600/5 border-emerald-500/30 text-emerald-300", icone: <CheckCircle2 size={28} /> };

  const abrirOS = (item: SyncItem) => {
    const p: any = item.payload || {};
    try {
      sessionStorage.setItem(CHAVE_ABRIR_OS_PENDENTE, JSON.stringify({ numero_os: p.temp_numero_os || null, id: p.id || null }));
    } catch {}
    navigate("/os");
  };

  const sincronizarAgora = async () => {
    if (!isOnline) {
      toast.show("Sem internet agora — tentamos de novo assim que a conexão voltar.", "info");
      return;
    }
    await triggerSync();
    recarregarOrfaos();
  };

  // Recoloca na fila a criação de uma OS provisória que nunca chegou ao sistema.
  const reenviarOrfao = async (o: Orfao) => {
    const r = { ...o.registro };
    const tempNum = r.numero_os;
    for (const k of ["id", "numero_os", "_isPendingSync", "classe", "foi_enviado_reserva", "aprovado", "mecanicos", "equipamento"]) delete r[k];
    (o.registro.mecanicos || []).forEach((nome: string, i: number) => { r[`mecanico_${i + 1}`] = nome; });
    if (Array.isArray(r.descricoes_atividade)) r.descricoes_atividade = JSON.stringify(r.descricoes_atividade);
    await localDb.addToQueue("os", "create", { ...r, temp_numero_os: tempNum });
    window.dispatchEvent(new CustomEvent("offline-db-updated-sync_queue"));
    toast.show("OS colocada de volta na fila de envio.", "success");
    recarregarOrfaos();
    if (isOnline) triggerSync();
  };

  const confirmarLimparOrfao = async (o: Orfao) => {
    await localDb.delete(o.store, o.id);
    window.dispatchEvent(new CustomEvent(`offline-db-updated-${o.store}`));
    toast.show("Cópia local removida. A versão do sistema continua valendo.", "success");
    recarregarOrfaos();
    if (isOnline) triggerSync();
  };

  const LinhaItem = ({ item, falhou }: { item: SyncItem & { errorMessage?: string; failedAt?: number }; falhou?: boolean }) => {
    const abreOS = item.entity === "os" && (item.action === "create" || item.action === "update");
    return (
      <div className={cn("rounded-2xl border bg-zinc-900 overflow-hidden", falhou ? "border-red-500/30" : "border-zinc-800")}>
        <button type="button" onClick={abreOS ? () => abrirOS(item) : undefined} className="w-full flex items-center gap-3 p-3.5 text-left">
          <div className={cn("w-10 h-10 rounded-xl border flex items-center justify-center shrink-0", getEntityColor(item.entity))}>{getEntityIcon(item.entity)}</div>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-bold text-zinc-100 truncate">
              {getEntityLabel(item.entity)} <span className="text-zinc-500 font-semibold">· {getActionLabel(item.action)}</span>
            </p>
            <p className="text-xs text-zinc-400 truncate">{getItemDescription(item) || "—"}</p>
            <p className="text-[11px] text-zinc-500 flex items-center gap-1 mt-0.5">
              <Clock size={11} /> Salvo {tempoRelativo(item.timestamp, agora)} · {dataHora(item.timestamp)}
            </p>
          </div>
          {abreOS && <ChevronRight size={16} className="text-zinc-600 shrink-0" />}
        </button>
        {falhou && (
          <div className="px-3.5 pb-3.5 space-y-2.5">
            <div className="rounded-xl bg-red-500/10 border border-red-500/20 p-3">
              <p className="text-xs font-bold text-red-300">{explicarErro(item.errorMessage)}</p>
              {item.errorMessage && <p className="mt-1 text-[11px] text-red-400/70 break-words">Detalhe: {item.errorMessage}</p>}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={async () => {
                  await retryFailed(item.id);
                  toast.show("Enviando de novo…", "info");
                }}
                className="flex items-center justify-center gap-1.5 rounded-xl bg-zinc-800 active:bg-zinc-700 text-xs font-bold text-zinc-100"
                style={{ minHeight: 44 }}
              >
                <RotateCcw size={14} /> Tentar de novo
              </button>
              <button
                type="button"
                onClick={() => setDescartar(item)}
                className="flex items-center justify-center gap-1.5 rounded-xl bg-red-500/10 active:bg-red-500/20 border border-red-500/30 text-xs font-bold text-red-300"
                style={{ minHeight: 44 }}
              >
                <Trash2 size={14} /> Descartar
              </button>
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="p-4 space-y-5 pb-28">
      {/* Estado geral */}
      <div className={cn("rounded-3xl border bg-gradient-to-br p-5", estado.cor)}>
        <div className="flex items-start gap-3">
          <div className="p-3 rounded-2xl bg-black/25 shrink-0">{estado.icone}</div>
          <div className="min-w-0">
            <p className="text-lg font-black text-zinc-50 leading-tight">{estado.titulo}</p>
            <p className="text-xs font-semibold mt-1 text-zinc-200">{estado.sub}</p>
          </div>
        </div>
        <div className="mt-4 flex items-center justify-between gap-3">
          <div className="text-[11px] font-semibold text-zinc-300 min-w-0">
            <p>Última sincronização</p>
            <p className="font-black text-zinc-100 truncate">
              {lastSyncAt ? `${tempoRelativo(lastSyncAt, agora)} · ${dataHora(lastSyncAt)}` : "ainda não registrada"}
            </p>
          </div>
          <button
            type="button"
            onClick={sincronizarAgora}
            disabled={syncing && isOnline}
            className="shrink-0 flex items-center gap-2 px-4 rounded-2xl bg-amber-600 active:bg-amber-700 text-white text-sm font-black disabled:opacity-60"
            style={{ minHeight: 48 }}
          >
            {isOnline ? <RefreshCw size={16} className={syncing ? "animate-spin" : ""} /> : <CloudOff size={16} />}
            {!isOnline ? "Sem internet" : syncing ? "Sincronizando" : "Sincronizar"}
          </button>
        </div>
        {lastError && isOnline && !syncing && (
          <p className="mt-3 text-[11px] font-semibold text-amber-200/90">Última tentativa interrompida: {lastError}. Tentamos de novo automaticamente.</p>
        )}
      </div>

      {/* Números */}
      <div className="grid grid-cols-3 gap-2">
        {[
          { n: pendingCount, l: "Na fila", c: "text-amber-400" },
          { n: problemas, l: "Com problema", c: problemas ? "text-red-400" : "text-zinc-400" },
          { n: recentlySynced.length, l: "Enviados agora", c: "text-emerald-400" },
        ].map((x) => (
          <div key={x.l} className="rounded-2xl bg-zinc-900 border border-zinc-800 p-3 text-center">
            <p className={cn("text-2xl font-black tabular-nums", x.c)}>{x.n}</p>
            <p className="text-[10px] font-bold uppercase tracking-wide text-zinc-500">{x.l}</p>
          </div>
        ))}
      </div>

      {/* Recusados */}
      {failedItems.length > 0 && (
        <section className="space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-[11px] font-black uppercase tracking-wider text-red-400 flex items-center gap-1.5">
              <ShieldAlert size={13} /> Recusados pelo sistema ({failedItems.length})
            </h3>
            {failedItems.length > 1 && (
              <button type="button" onClick={() => retryFailed()} className="text-[11px] font-black text-amber-400">
                Tentar todos
              </button>
            )}
          </div>
          {failedItems.map((item) => (
            <LinhaItem key={item.id} item={item} falhou />
          ))}
        </section>
      )}

      {/* Órfãos */}
      {orfaos.length > 0 && (
        <section className="space-y-2">
          <h3 className="text-[11px] font-black uppercase tracking-wider text-red-400 flex items-center gap-1.5">
            <AlertTriangle size={13} /> Marcados como pendentes sem envio ({orfaos.length})
          </h3>
          {orfaos.map((o) => (
            <div key={o.store + o.id} className="rounded-2xl border border-red-500/30 bg-zinc-900 p-3.5 space-y-2.5">
              <p className="text-sm font-bold text-zinc-100">{o.titulo}</p>
              <p className="text-xs text-zinc-400">{o.detalhe}</p>
              {o.temp && o.noServidor && (
                <p className="text-xs font-bold text-emerald-400 flex items-center gap-1.5">
                  <CheckCircle2 size={14} /> Já está no sistema como {o.noServidor}. Pode remover a cópia com segurança.
                </p>
              )}
              {o.temp && o.noServidor === null && (
                <p className="text-xs font-bold text-amber-400">Não encontrada no sistema — envie de novo para não perder.</p>
              )}
              {o.temp && o.noServidor === undefined && (
                <p className="text-xs font-bold text-zinc-500">Conecte à internet para conferir se ela já está no sistema.</p>
              )}
              <div className={cn("grid gap-2", o.temp && o.noServidor !== undefined && !o.noServidor ? "grid-cols-2" : "grid-cols-1")}>
                {o.temp && o.noServidor === null && (
                  <button
                    type="button"
                    onClick={() => reenviarOrfao(o)}
                    className="flex items-center justify-center gap-1.5 rounded-xl bg-amber-600 active:bg-amber-700 text-xs font-black text-white"
                    style={{ minHeight: 44 }}
                  >
                    <UploadCloud size={14} /> Enviar de novo
                  </button>
                )}
                {(!o.temp || o.noServidor !== undefined) && (
                  <button
                    type="button"
                    onClick={() => setLimparOrfao(o)}
                    className="flex items-center justify-center gap-1.5 rounded-xl bg-zinc-800 active:bg-zinc-700 text-xs font-bold text-zinc-100"
                    style={{ minHeight: 44 }}
                  >
                    <Trash2 size={14} /> Remover cópia local
                  </button>
                )}
              </div>
            </div>
          ))}
        </section>
      )}

      {/* Rascunhos (texto + fotos) e lixeira */}
      <RascunhosSyncSecao />

      {/* Fotos dos registros já salvos (OS) subindo pro servidor */}
      <FotosEnvioSecao />

      {/* Fila */}
      <section className="space-y-2">
        <h3 className="text-[11px] font-black uppercase tracking-wider text-zinc-500">Aguardando envio ({queueItems.length})</h3>
        {queueItems.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-8 border border-dashed border-zinc-800 rounded-2xl text-zinc-500">
            <Inbox size={22} />
            <p className="text-xs font-semibold">Nada esperando envio</p>
          </div>
        ) : (
          queueItems.map((item, i) => <LinhaItem key={item.id ?? i} item={item} />)
        )}
      </section>

      {/* Enviados */}
      {recentlySynced.length > 0 && (
        <section className="space-y-2">
          <h3 className="text-[11px] font-black uppercase tracking-wider text-zinc-500">Enviados nesta sessão ({recentlySynced.length})</h3>
          {recentlySynced.map((item: any, i: number) => (
            <div key={i} className="flex items-center gap-3 p-3 rounded-2xl bg-emerald-500/5 border border-emerald-500/15">
              <CheckCircle2 size={18} className="text-emerald-500 shrink-0" />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-bold text-emerald-300 truncate">
                  {getEntityLabel(item.entity)} · {getActionLabel(item.action)}
                </p>
                <p className="text-[11px] text-zinc-500 truncate">
                  {getItemDescription(item) || "—"} · enviado {tempoRelativo(item.syncedAt, agora)}
                </p>
              </div>
            </div>
          ))}
        </section>
      )}

      <ConfirmDialog
        open={!!descartar}
        onClose={() => setDescartar(null)}
        onConfirm={async () => {
          if (descartar?.id !== undefined) {
            await discardItem(descartar.id);
            toast.show("Registro descartado.", "success");
          }
          setDescartar(null);
        }}
        title="Descartar este registro?"
        description="Ele não será enviado ao sistema e será apagado deste aparelho. Isso não pode ser desfeito."
        confirmLabel="Descartar"
        destructive
      />
      <ConfirmDialog
        open={!!limparOrfao}
        onClose={() => setLimparOrfao(null)}
        onConfirm={async () => {
          if (limparOrfao) await confirmarLimparOrfao(limparOrfao);
          setLimparOrfao(null);
        }}
        title="Remover a cópia local?"
        description="Apaga só a cópia deste aparelho. O que já está no sistema não muda."
        confirmLabel="Remover"
        destructive
      />
    </div>
  );
}
