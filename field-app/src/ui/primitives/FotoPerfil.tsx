import { useEffect, useState, type ReactNode } from "react";
import { useOffline } from "@/components/offline-provider";

// Foto de perfil que funciona online e offline.
// - Guarda no aparelho uma cópia pequena (160 px, ~10 KB) da última foto que carregou, por URL.
//   Offline (o APK abre em modo "só cache") a foto remota nunca carregaria; a cópia sim.
// - Se a foto não carregar e não houver cópia, mostra o fallback (iniciais) — nunca o ícone
//   de imagem quebrada. Ao voltar a internet, tenta de novo.
// A chave começa com "eunaman_profile_" para ser apagada junto no "Sair" (limparSessaoLocal).
const CHAVE = "eunaman_profile_foto_cache";
const LADO = 160;

type CacheFoto = { url: string; data: string };

function lerCache(url: string): string | null {
  try {
    const c = JSON.parse(localStorage.getItem(CHAVE) || "null") as CacheFoto | null;
    return c && c.url === url && typeof c.data === "string" ? c.data : null;
  } catch {
    return null;
  }
}

function guardarCopia(url: string, img: HTMLImageElement) {
  try {
    const w = img.naturalWidth, h = img.naturalHeight;
    if (!w || !h) return;
    const lado = Math.min(w, h);
    const canvas = document.createElement("canvas");
    canvas.width = LADO;
    canvas.height = LADO;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(img, (w - lado) / 2, (h - lado) / 2, lado, lado, 0, 0, LADO, LADO);
    const data = canvas.toDataURL("image/jpeg", 0.85);
    localStorage.setItem(CHAVE, JSON.stringify({ url, data } satisfies CacheFoto));
  } catch {
    // canvas "tainted" (servidor sem CORS) ou armazenamento cheio: segue sem cópia.
  }
}

export function FotoPerfil({ url, alt = "", className, fallback }: { url: string | null | undefined; alt?: string; className?: string; fallback: ReactNode }) {
  const { isOnline } = useOffline();
  const [falhou, setFalhou] = useState(false);

  // Nova URL ou internet de volta: tenta carregar de novo.
  useEffect(() => { setFalhou(false); }, [url, isOnline]);

  if (!url) return <>{fallback}</>;

  // Foto recém-tirada (data URL) já está no aparelho.
  if (url.startsWith("data:")) return <img src={url} alt={alt} className={className} />;

  const copia = lerCache(url);
  if (copia) return <img src={copia} alt={alt} className={className} />;
  if (falhou) return <>{fallback}</>;

  return (
    <img
      key={`${url}|${isOnline}`}
      src={url}
      alt={alt}
      crossOrigin="anonymous"
      className={className}
      onLoad={(e) => guardarCopia(url, e.currentTarget)}
      onError={() => setFalhou(true)}
    />
  );
}
