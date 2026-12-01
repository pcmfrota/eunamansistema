"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, Check, CloudOff, UploadCloud, Loader2, Smartphone } from "lucide-react";
import type { EstadoSalvamento } from "@/lib/rascunhos";

function haQuanto(ms: number | null): string {
  if (!ms) return "";
  const s = Math.floor((Date.now() - ms) / 1000);
  if (s < 10) return "agora";
  if (s < 60) return `há ${s}s`;
  const m = Math.floor(s / 60);
  return m < 60 ? `há ${m} min` : `às ${new Date(ms).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`;
}

/** Selo discreto do salvamento automático do rascunho (app de campo e site). */
export function IndicadorRascunho({
  estado,
  ultimoSalvo,
  online,
  onTentarDeNovo,
}: {
  estado: EstadoSalvamento;
  ultimoSalvo: number | null;
  online: boolean;
  onTentarDeNovo?: () => void;
}) {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((x) => x + 1), 15000);
    return () => clearInterval(t);
  }, []);

  const quando = haQuanto(ultimoSalvo);
  const v =
    estado === "salvando"
      ? { Icone: Loader2, texto: "Salvando…", cor: "text-zinc-500", girar: true }
      : estado === "erro"
      ? { Icone: AlertTriangle, texto: "Falha ao salvar", cor: "text-red-500", girar: false }
      : estado === "sincronizado"
      ? { Icone: Check, texto: `Rascunho salvo e sincronizado${quando ? ` · ${quando}` : ""}`, cor: "text-emerald-600", girar: false }
      : estado === "aguardando_sync"
      ? online
        ? { Icone: UploadCloud, texto: `Salvo neste aparelho · aguardando sincronização`, cor: "text-amber-600", girar: false }
        : { Icone: CloudOff, texto: `Salvo neste aparelho (sem internet)${quando ? ` · ${quando}` : ""}`, cor: "text-amber-600", girar: false }
      : estado === "salvo_local"
      ? { Icone: Smartphone, texto: `Salvo neste aparelho${quando ? ` · ${quando}` : ""}`, cor: "text-zinc-500", girar: false }
      : { Icone: Check, texto: "Salvamento automático ativo", cor: "text-zinc-500", girar: false };

  const Icone = v.Icone;
  return (
    <div className={`flex items-center gap-1.5 text-[11px] font-semibold ${v.cor}`} role="status" aria-live="polite">
      <Icone size={13} className={v.girar ? "animate-spin" : ""} />
      <span className="truncate">{v.texto}</span>
      {estado === "erro" && onTentarDeNovo && (
        <button type="button" onClick={onTentarDeNovo} className="ml-1 underline font-bold">
          Tentar de novo
        </button>
      )}
    </div>
  );
}
