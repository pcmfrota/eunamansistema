import { AlertTriangle, CheckCircle2, CloudOff, Image as ImageIcon, Loader2, UploadCloud } from "lucide-react";
import { useOffline } from "@/components/offline-provider";
import { tentarEnviarFotosAgora, useResumoEnvioFotos, type MetaFotoEnvio } from "@/lib/fotosEnvio";
import { cn } from "@/lib/utils";

// Seção da central de sincronização: fotos dos registros já salvos (OS) na fila de envio pro
// servidor (lib/fotosEnvio.ts) — quantas aguardam, estão subindo, falharam, e cada uma.

const MODULO: Record<string, string> = { os: "OS" };

function quando(ms?: number | null) {
  if (!ms) return "";
  const d = new Date(ms);
  return `${d.toLocaleDateString("pt-BR")} ${d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`;
}

function linha(m: MetaFotoEnvio, online: boolean) {
  if (m.status === "enviando") return { cor: "text-sky-400", Icone: Loader2, texto: "Enviando…", gira: true };
  if (m.status === "falha" && m.invalido) return { cor: "text-red-400", Icone: AlertTriangle, texto: `Falhou: ${m.erro || "arquivo inválido"}` };
  if (m.status === "falha") return { cor: "text-red-400", Icone: AlertTriangle, texto: `Falhou (${m.tentativas}x): ${m.erro || "erro"} · nova tentativa automática` };
  if (!online) return { cor: "text-amber-400", Icone: CloudOff, texto: "Salva no celular · aguardando internet" };
  return { cor: "text-amber-400", Icone: UploadCloud, texto: "Salva no celular · na fila de envio" };
}

export function FotosEnvioSecao() {
  const { isOnline } = useOffline();
  const r = useResumoEnvioFotos();
  const pendentes = r.aguardando + r.enviando + r.falhas;

  return (
    <section className="space-y-2">
      <div className="flex items-center justify-between">
        <h3 className="text-[11px] font-black uppercase tracking-wider text-zinc-500 flex items-center gap-1.5">
          <ImageIcon size={13} /> Fotos para enviar ({r.pendentes.length})
        </h3>
        {isOnline && r.falhas > 0 && (
          <button type="button" onClick={() => tentarEnviarFotosAgora()} className="text-[11px] font-black text-amber-400">
            Tentar de novo
          </button>
        )}
      </div>

      <p className="text-[11px] font-semibold text-zinc-400 flex items-center gap-1.5">
        {pendentes === 0 && r.invalidas === 0 ? (
          <>
            <CheckCircle2 size={12} className="text-emerald-400" />
            Todas as fotos foram enviadas{r.enviadasHoje ? ` (${r.enviadasHoje} hoje)` : ""}.
          </>
        ) : (
          [
            r.aguardando ? `${r.aguardando} ${isOnline ? "na fila" : "aguardando internet"}` : null,
            r.enviando ? `${r.enviando} enviando` : null,
            r.falhas ? `${r.falhas} com falha (guardadas no celular)` : null,
            r.invalidas ? `${r.invalidas} com arquivo inválido` : null,
            r.enviadasHoje ? `${r.enviadasHoje} enviadas hoje` : null,
          ].filter(Boolean).join(" · ")
        )}
      </p>

      {r.pendentes.slice(0, 30).map((m) => {
        const s = linha(m, isOnline);
        const Icone = s.Icone;
        const c = m.contexto || ({} as MetaFotoEnvio["contexto"]);
        return (
          <div key={m.id} className="w-full flex items-center gap-3 p-3 rounded-2xl border border-zinc-800 bg-zinc-900">
            <Icone size={18} className={cn("shrink-0", s.cor, s.gira && "animate-spin")} />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-bold text-zinc-100 truncate">
                {MODULO[c.modulo] || c.modulo}
                {c.registro ? ` ${c.registro}` : ""}
                {c.placa ? ` · ${c.placa}` : ""}
                {c.campo ? ` · ${c.campo}` : ""}
              </p>
              <p className={cn("text-[11px] font-semibold truncate", s.cor)}>{s.texto}</p>
              <p className="text-[11px] font-semibold text-zinc-500">
                {quando(m.criadoEm)} · {(m.tamanho / 1024).toFixed(0)} KB
              </p>
            </div>
          </div>
        );
      })}
      {r.pendentes.length > 30 && <p className="text-[11px] text-zinc-500">+ {r.pendentes.length - 30} fotos</p>}
    </section>
  );
}
