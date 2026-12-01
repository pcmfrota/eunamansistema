import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { localDb } from "@/lib/offline-db";
import { AlertTriangle, CheckCircle2, ChevronRight, CloudOff, RefreshCw, UploadCloud } from "lucide-react";
import { useOffline } from "@/components/offline-provider";
import { useAuth } from "@/components/auth-context";
import { useResumoRascunhos } from "@/lib/rascunhos";

function tempoRelativo(ms: number | null): string {
  if (!ms) return "ainda não sincronizado";
  const min = Math.floor((Date.now() - ms) / 60000);
  if (min < 1) return "sincronizado agora mesmo";
  if (min < 60) return `sincronizado há ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `sincronizado há ${h} h`;
  return `sincronizado há ${Math.floor(h / 24)} d`;
}

/** Card de status da sincronização (Início e OS) — toque abre a central (#/sincronizacao). */
/** OS marcadas como pendentes no aparelho sem nenhum envio na fila (ver SincronizacaoScreen). */
function useOSPresas(dep: unknown) {
  const [n, setN] = useState(0);
  useEffect(() => {
    let ativo = true;
    const contar = async () => {
      try {
        const [ordens, fila] = await Promise.all([localDb.getAll<any>("ordens_servico"), localDb.getAll<any>("sync_queue")]);
        const temps = new Set(fila.filter((q) => q.entity === "os").map((q) => q?.payload?.temp_numero_os).filter(Boolean));
        const ids = new Set(fila.map((q) => String(q?.payload?.id ?? "")));
        const presas = ordens.filter((o) => {
          const temp = String(o.id).startsWith("temp_") || String(o.numero_os || "").startsWith("OS-OFF-");
          return (o._isPendingSync || temp) && !temps.has(o.numero_os) && !ids.has(String(o.id));
        }).length;
        if (ativo) setN(presas);
      } catch {}
    };
    contar();
    const ev = () => contar();
    window.addEventListener("offline-sync-completed", ev);
    window.addEventListener("offline-db-updated-ordens_servico", ev);
    window.addEventListener("offline-db-updated-sync_queue", ev);
    return () => {
      ativo = false;
      window.removeEventListener("offline-sync-completed", ev);
      window.removeEventListener("offline-db-updated-ordens_servico", ev);
      window.removeEventListener("offline-db-updated-sync_queue", ev);
    };
  }, [dep]);
  return n;
}

export function SyncStatusCard() {
  const navigate = useNavigate();
  const { isOnline, pendingCount, syncing, failedItems, lastSyncAt } = useOffline();
  const presas = useOSPresas(pendingCount + failedItems.length);
  // Rascunhos em preenchimento (texto + fotos) também contam: protegidos no aparelho, subindo sozinhos.
  const { user, profile } = useAuth() as any;
  const rasc = useResumoRascunhos(user?.id || profile?.id || null, isOnline);
  const problemas = failedItems.length + presas + rasc.conflitos;
  const extras = [
    rasc.rascunhosPendentes + rasc.rascunhosComErro ? `${rasc.rascunhosPendentes + rasc.rascunhosComErro} ${rasc.rascunhosPendentes + rasc.rascunhosComErro === 1 ? "rascunho" : "rascunhos"}` : "",
    rasc.fotosPendentes + rasc.fotosComFalha ? `${rasc.fotosPendentes + rasc.fotosComFalha} ${rasc.fotosPendentes + rasc.fotosComFalha === 1 ? "foto" : "fotos"}` : "",
  ].filter(Boolean).join(" e ");
  const aguardando = pendingCount + rasc.rascunhosPendentes + rasc.rascunhosComErro + rasc.fotosPendentes + rasc.fotosComFalha;

  const v = !isOnline
    ? { cor: "border-amber-500/30 bg-amber-500/10", ic: "text-amber-400 bg-amber-500/15", Icone: CloudOff, titulo: "Trabalhando sem internet", sub: aguardando ? `${[pendingCount ? `${pendingCount} ${pendingCount === 1 ? "registro" : "registros"}` : "", extras].filter(Boolean).join(" e ")} aguardando · sobe sozinho quando voltar` : "Tudo fica salvo no aparelho" }
    : syncing || (rasc.sincronizando && aguardando > 0)
    ? { cor: "border-sky-500/30 bg-sky-500/10", ic: "text-sky-400 bg-sky-500/15", Icone: RefreshCw, titulo: "Sincronizando…", sub: pendingCount ? `Enviando ${pendingCount} ${pendingCount === 1 ? "registro" : "registros"}` : extras ? `Enviando ${extras}` : "Baixando atualizações" }
    : problemas
    ? { cor: "border-red-500/40 bg-red-500/10", ic: "text-red-400 bg-red-500/15", Icone: AlertTriangle, titulo: `${problemas} ${problemas === 1 ? "item precisa" : "itens precisam"} de atenção`, sub: "Toque para ver o motivo e resolver" }
    : aguardando
    ? { cor: "border-amber-500/30 bg-amber-500/10", ic: "text-amber-400 bg-amber-500/15", Icone: UploadCloud, titulo: `${aguardando} aguardando envio`, sub: [pendingCount ? `${pendingCount} ${pendingCount === 1 ? "registro" : "registros"}` : "", extras].filter(Boolean).join(" e ") + " · protegidos no aparelho" }
    : { cor: "border-emerald-500/25 bg-emerald-500/5", ic: "text-emerald-400 bg-emerald-500/15", Icone: CheckCircle2, titulo: "Tudo sincronizado", sub: tempoRelativo(lastSyncAt) };

  const Icone = v.Icone;
  return (
    <button
      type="button"
      onClick={() => navigate("/sincronizacao")}
      className={`w-full flex items-center gap-3 p-3.5 rounded-2xl border text-left active:scale-[0.99] transition-transform ${v.cor}`}
    >
      <div className={`p-2.5 rounded-xl shrink-0 ${v.ic}`}>
        <Icone size={20} className={(syncing || (rasc.sincronizando && aguardando > 0)) && isOnline ? "animate-spin" : ""} />
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-black text-zinc-50 truncate">{v.titulo}</p>
        <p className="text-[11px] font-semibold text-zinc-400 truncate">{v.sub}</p>
      </div>
      <span className="text-[11px] font-black text-zinc-300 shrink-0">Sincronização</span>
      <ChevronRight size={16} className="text-zinc-500 shrink-0" />
    </button>
  );
}
