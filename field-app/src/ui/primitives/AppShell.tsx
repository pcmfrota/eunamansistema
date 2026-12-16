import type { ReactNode } from "react";
import { useLocation } from "react-router-dom";
import { AppBar } from "./AppBar";
import { BottomNav } from "./BottomNav";
import { OfflineStatusBadge } from "./OfflineSyncSheet";
import { ThemeToggleButton } from "./ThemeControls";
import { SinoNotificacoes } from "@/components/notificacoes/CentralNotificacoes";

const ROUTE_TITLES: Record<string, string> = {
  "/menu": "EUNAMAN Campo",
  "/pneus": "Boletim de Pneus",
  "/backlog": "Backlog",
  "/captacao": "Captação de Água",
  "/mao-de-obra": "Mão de Obra",
  "/lavagens": "Lavagens",
  "/preventivas": "Preventivas",
  "/lubrificacao": "Lubrificação",
  "/insumos": "Insumos",
  "/checklist-mecanicos": "Checklist Mecânico",
  "/inspecao-frota-mec": "Inspeção de Frota MEC",
  "/os": "Ordens de Serviço",
  "/equipamentos": "Equipamentos (teste)",
  "/sincronizacao": "Sincronização",
  "/perfil": "Meu perfil",
};

export function AppShell({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  // Início mostra a marca (ícone + EUNAMAN); as demais telas, o nome do módulo.
  const title = pathname === "/menu" ? (
    <span className="flex items-center gap-2">
      <img src="./logo-eunaman-icone.png" alt="" aria-hidden className="h-7 w-7 rounded-lg ring-1 ring-black/5" />
      <span className="text-sm font-black tracking-wide text-zinc-50">EUNAMAN</span>
      <span className="text-[10px] font-black uppercase tracking-widest text-[color:var(--brand)]">Campo</span>
    </span>
  ) : (ROUTE_TITLES[pathname] ?? "");
  const showBack = pathname !== "/menu";

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-50 flex flex-col">
      <AppBar title={title} showBack={showBack} right={<><span className="tema-web contents"><SinoNotificacoes className="mr-1" /></span><ThemeToggleButton /><OfflineStatusBadge /></>} />
      <main
        className="flex-1 overflow-y-auto"
        style={{ paddingBottom: "calc(var(--nav-bar-height) + var(--safe-bottom))" }}
      >
        {children}
      </main>
      <BottomNav />
    </div>
  );
}
