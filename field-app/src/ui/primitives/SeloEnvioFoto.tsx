import { AlertTriangle, CheckCircle2, CloudOff, Loader2, Smartphone, UploadCloud } from "lucide-react";
import { tentarEnviarFotosAgora, type SituacaoFoto } from "@/lib/fotosEnvio";

// Selo sobre a miniatura da foto com a situação do envio (lib/fotosEnvio.ts):
// Salva no celular / Aguardando internet / Na fila / Enviando / Enviada / Falhou.
export function SeloEnvioFoto({ situacao, online }: { situacao: SituacaoFoto; online: boolean }) {
  const s = situacao.status;
  if (!s) return null;
  const base = "absolute left-1 bottom-1 right-1 flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[9px] font-black leading-tight pointer-events-none";
  if (s === "local") {
    return (
      <span className={`${base} bg-zinc-900/85 text-zinc-200`}>
        <Smartphone size={10} className="shrink-0" /> Salva no celular
      </span>
    );
  }
  if (s === "enviada") {
    return (
      <span className={`${base} bg-emerald-700/90 text-white`}>
        <CheckCircle2 size={10} className="shrink-0" /> Enviada
      </span>
    );
  }
  if (s === "enviando") {
    return (
      <span className={`${base} bg-sky-700/90 text-white`}>
        <Loader2 size={10} className="shrink-0 animate-spin" /> Enviando…
      </span>
    );
  }
  if (s === "falha") {
    if (situacao.invalido) {
      return (
        <span className={`${base} bg-red-700/90 text-white`} title={situacao.erro || ""}>
          <AlertTriangle size={10} className="shrink-0" /> Falhou: {situacao.erro || "arquivo inválido"}
        </span>
      );
    }
    return (
      <button
        type="button"
        onClick={(e) => { e.stopPropagation(); tentarEnviarFotosAgora(); }}
        className={`${base} bg-red-700/90 text-white text-left pointer-events-auto`}
        title={situacao.erro || ""}
      >
        <AlertTriangle size={10} className="shrink-0" /> Falhou · tocar p/ tentar de novo
      </button>
    );
  }
  // aguardando
  return online ? (
    <span className={`${base} bg-amber-600/90 text-white`}>
      <UploadCloud size={10} className="shrink-0" /> Na fila de envio
    </span>
  ) : (
    <span className={`${base} bg-amber-600/90 text-white`}>
      <CloudOff size={10} className="shrink-0" /> Aguardando internet
    </span>
  );
}
