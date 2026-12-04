import { useState, type ReactNode } from "react";
import { Camera } from "lucide-react";

// Espaço de foto dos formulários: sem foto, toque abre a câmera; com foto, toque PERGUNTA
// antes de remover (antes um toque acidental apagava a foto na hora). A foto removida ainda
// fica nas versões anteriores do rascunho (painel "Proteção do rascunho" > Versões).
export function FotoSlotProtegido({
  label, url, onCapture, onClear, className, exibir, selo,
}: {
  label: string; url?: string; onCapture: () => void; onClear: () => void; className: string;
  /** o que mostrar na miniatura quando difere de url (ex.: cópia do aparelho de uma foto ainda não enviada) */
  exibir?: string;
  /** selo sobre a miniatura (ex.: situação do envio da foto) */
  selo?: ReactNode;
}) {
  const [confirmar, setConfirmar] = useState(false);
  return (
    <div className={`${className} relative`}>
      <button type="button" onClick={url ? () => setConfirmar(true) : onCapture} className="w-full h-full flex flex-col items-center justify-center gap-1" aria-label={url ? `${label} — remover` : label}>
        {url ? (
          <img src={exibir || url} className="w-full h-full object-cover" alt={label} />
        ) : (
          <>
            <Camera size={18} className="text-zinc-500" />
            <span className="text-[9px] font-bold text-zinc-500 text-center px-1">{label}</span>
          </>
        )}
      </button>
      {url && !confirmar && selo}
      {url && confirmar && (
        <div className="absolute inset-0 bg-black/75 flex flex-col items-center justify-center gap-1.5 p-1.5">
          <span className="text-[10px] font-black text-white text-center leading-tight">Remover esta foto?</span>
          <div className="flex gap-1.5">
            <button type="button" onClick={() => setConfirmar(false)} className="px-2.5 py-1.5 rounded-lg bg-white/20 text-[10px] font-bold text-white">Manter</button>
            <button type="button" onClick={() => { setConfirmar(false); onClear(); }} className="px-2.5 py-1.5 rounded-lg bg-red-600 text-[10px] font-black text-white">Remover</button>
          </div>
        </div>
      )}
    </div>
  );
}
