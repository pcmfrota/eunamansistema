"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, Check, ChevronRight, CloudOff, Image as ImageIcon, UploadCloud, Loader2, Smartphone } from "lucide-react";
import type { EstadoSalvamento, Protecao } from "@/lib/rascunhos";
import { PainelRascunho } from "./PainelRascunho";

function haQuanto(ms: number | null): string {
  if (!ms) return "";
  const s = Math.floor((Date.now() - ms) / 1000);
  if (s < 10) return "agora";
  if (s < 60) return `há ${s}s`;
  const m = Math.floor(s / 60);
  return m < 60 ? `há ${m} min` : `às ${new Date(ms).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`;
}

/**
 * Selo discreto do salvamento automático do rascunho (app de campo e site). Com `protecao`,
 * mostra também fotos/conflito e abre o painel (situação, versões, comparação) ao tocar.
 */
export function IndicadorRascunho({
  estado,
  ultimoSalvo,
  online,
  onTentarDeNovo,
  protecao,
}: {
  estado: EstadoSalvamento;
  ultimoSalvo: number | null;
  online: boolean;
  onTentarDeNovo?: () => void;
  protecao?: Protecao;
}) {
  const [, tick] = useState(0);
  const [painel, setPainel] = useState(false);
  useEffect(() => {
    const t = setInterval(() => tick((x) => x + 1), 15000);
    return () => clearInterval(t);
  }, []);

  const quando = haQuanto(ultimoSalvo);
  const v =
    estado === "salvando"
      ? { Icone: Loader2, texto: "Salvando no aparelho…", cor: "text-zinc-500", girar: true }
      : estado === "erro"
      ? { Icone: AlertTriangle, texto: "Falha ao gravar no aparelho — a versão anterior continua salva", cor: "text-red-500", girar: false }
      : estado === "conflito"
      ? { Icone: AlertTriangle, texto: "Alterado em outro aparelho — toque para escolher o que manter", cor: "text-amber-600", girar: false }
      : estado === "sincronizando"
      ? { Icone: Loader2, texto: "Salvo neste aparelho · enviando…", cor: "text-zinc-500", girar: true }
      : estado === "sincronizado"
      ? { Icone: Check, texto: `Rascunho salvo e sincronizado${quando ? ` · ${quando}` : ""}`, cor: "text-emerald-600", girar: false }
      : estado === "aguardando_sync"
      ? online
        ? { Icone: UploadCloud, texto: `Salvo neste aparelho · aguardando sincronização`, cor: "text-amber-600", girar: false }
        : { Icone: CloudOff, texto: `Salvo neste aparelho (sem internet)${quando ? ` · ${quando}` : ""}`, cor: "text-amber-600", girar: false }
      : estado === "salvo_local"
      ? { Icone: Smartphone, texto: `Salvo neste aparelho${quando ? ` · ${quando}` : ""}`, cor: "text-zinc-500", girar: false }
      : { Icone: Check, texto: "Salvamento automático ativo", cor: "text-zinc-500", girar: false };

  const f = protecao?.fotos;
  const fotosPend = f ? f.pendentes + f.enviando : 0;
  const Icone = v.Icone;
  const conteudo = (
    <>
      <Icone size={13} className={`shrink-0 ${v.girar ? "animate-spin" : ""}`} />
      <span className="truncate">{v.texto}</span>
      {f && estado !== "ocioso" && (fotosPend > 0 || f.falhas > 0) && (
        <span className={`shrink-0 flex items-center gap-0.5 ${f.falhas ? "text-red-500" : "text-amber-600"}`}>
          · <ImageIcon size={12} /> {f.falhas ? `${f.falhas} com falha` : `${fotosPend} aguardando`}
        </span>
      )}
      {protecao && <ChevronRight size={13} className="ml-auto shrink-0 opacity-60" />}
    </>
  );

  return (
    <div className="w-full min-w-0">
      <div className={`flex items-center gap-1.5 text-[11px] font-semibold w-full min-w-0 ${v.cor}`} role="status" aria-live="polite">
        {protecao ? (
          <button type="button" onClick={() => setPainel(true)} className="flex items-center gap-1.5 w-full min-w-0 text-left" aria-label="Ver proteção do rascunho">
            {conteudo}
          </button>
        ) : (
          conteudo
        )}
        {estado === "erro" && onTentarDeNovo && (
          <button type="button" onClick={onTentarDeNovo} className="ml-1 underline font-bold shrink-0">
            Tentar de novo
          </button>
        )}
      </div>
      {protecao?.aviso && <p className="text-[11px] font-semibold text-emerald-600 mt-1">{protecao.aviso}</p>}
      {protecao && <PainelRascunho protecao={protecao} aberto={painel} onFechar={() => setPainel(false)} />}
    </div>
  );
}
