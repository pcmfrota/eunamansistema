import { useEffect } from "react";
import { HashRouter, Routes, Route, Navigate, useLocation, useNavigate } from "react-router-dom";
import { NotificacoesProvider } from "@/components/notificacoes/CentralNotificacoes";
import { CHAVE_ABRIR_OS_PENDENTE, CHAVE_ABRIR_BACKLOG } from "./ui/primitives/OfflineSyncSheet";

// Links das notificações vêm no formato do site (/os?abrir=ID, /backlog?abrir=ID,
// /preventivas?tab=...). No app, a OS reaproveita o pedido "abrir OS pendente" que o sheet
// de sincronização já usa; o backlog abre a ficha do item; preventivas abre a tela.
function useNavegarNotificacao() {
  const navigate = useNavigate();
  return (link: string) => {
    const [rota, query = ""] = link.split("?");
    const id = new URLSearchParams(query).get("abrir");
    try {
      if (rota === "/os" && id) sessionStorage.setItem(CHAVE_ABRIR_OS_PENDENTE, JSON.stringify({ numero_os: null, id }));
      if (rota === "/backlog" && id) sessionStorage.setItem(CHAVE_ABRIR_BACKLOG, id);
    } catch {}
    navigate(ROTAS_RESTAURAVEIS.includes(rota) ? rota : "/menu");
    setTimeout(() => window.dispatchEvent(new CustomEvent("eunaman:abrir-registro", { detail: link })), 300);
  };
}
import { AuthProvider, useAuth } from "@/components/auth-context";
import { OfflineProvider, useOffline } from "@/components/offline-provider";
import { iniciarEnvioFotos } from "@/lib/fotosEnvio";
import { ToastProvider } from "./ui/primitives/Toast";
import { AppShell } from "./ui/primitives/AppShell";
import { LoginScreen } from "./screens/LoginScreen";
import { MenuScreen } from "./screens/MenuScreen";
import { EquipamentosScreen } from "./screens/EquipamentosScreen";
import { SincronizacaoScreen } from "./screens/SincronizacaoScreen";
import { PerfilScreen } from "./screens/PerfilScreen";
import PneusPage from "./modules/pneus/PneusPage";
import BacklogPage from "./modules/backlog/BacklogPage";
import CaptacaoPage from "./modules/captacao/CaptacaoPage";
import MaoDeObraPage from "./modules/mao-de-obra/MaoDeObraPage";
import LavagensPage from "./modules/lavagens/LavagensPage";
import PreventivasPage from "./modules/preventivas/PreventivasPage";
import LubrificacaoPage from "./modules/lubrificacao/LubrificacaoPage";
import InsumosPage from "./modules/insumos/InsumosPage";
import ChecklistMecanicosPage from "./modules/checklist-mecanicos/ChecklistMecanicosPage";
import OSPage from "./modules/os/OSPage";
import InspecaoFrotaMecPage from "./modules/inspecao-frota-mec/InspecaoFrotaMecPage";

// Rotas que valem a pena restaurar quando o app reabre sem hash nenhum na URL (ex: depois
// que o Android mata o processo em segundo plano e o WebView força um reload do zero —
// nesse caminho o restoreState() nativo nem sempre preserva o hash de fato, então sem isso
// o usuário sempre cai de volta no Menu em vez de continuar de onde parou).
const LAST_ROUTE_KEY = "field-app:last-route";
const ROTAS_RESTAURAVEIS = ["/pneus", "/backlog", "/captacao", "/mao-de-obra", "/lavagens", "/preventivas", "/lubrificacao", "/insumos", "/checklist-mecanicos", "/inspecao-frota-mec", "/os", "/equipamentos"];

function lerUltimaRota(): string {
  try {
    const salva = localStorage.getItem(LAST_ROUTE_KEY);
    return salva && ROTAS_RESTAURAVEIS.includes(salva) ? salva : "/menu";
  } catch {
    return "/menu";
  }
}

function useRastrearRota() {
  const location = useLocation();
  useEffect(() => {
    if (location.pathname === "/") return;
    try {
      localStorage.setItem(LAST_ROUTE_KEY, location.pathname);
    } catch {
      // localStorage indisponível (modo privado/quota) — só perde a restauração, não quebra nada.
    }
  }, [location.pathname]);
}

// Camada 2 (client): mesma fonte de permissões do auth-context, agora também aplicada na
// rota em si — antes, só o menu/BottomNav escondiam o atalho, mas digitar o hash de uma
// rota não autorizada direto na URL (#/os, por ex.) ainda renderizava a tela normalmente.
// RLS no Supabase já bloqueia a leitura/escrita de dados (camada 3), mas a tela não devia
// nem abrir pra começo de conversa.
function RotaProtegida({ path, children }: { path: string; children: React.ReactNode }) {
  const { permissions, isAdmin } = useAuth();
  if (!isAdmin && !permissions.includes(path)) {
    return <Navigate to="/menu" replace />;
  }
  return <>{children}</>;
}

// Fila de envio das fotos (lib/fotosEnvio.ts): roda em qualquer tela enquanto o app está
// aberto e retoma sozinha ao reabrir / quando a internet volta.
function MotorEnvioFotos() {
  const { isOnline } = useOffline();
  useEffect(() => { iniciarEnvioFotos(isOnline); }, [isOnline]);
  return null;
}

function Conteudo() {
  const { user, loading } = useAuth();
  useRastrearRota();
  const navegarNotificacao = useNavegarNotificacao();

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-zinc-950 text-zinc-400 text-sm">
        Carregando...
      </div>
    );
  }

  if (!user) return <LoginScreen />;

  return (
    <NotificacoesProvider classeRaiz="tema-web" navegar={navegarNotificacao}>
    <AppShell>
      <MotorEnvioFotos />
      <Routes>
        <Route path="/" element={<Navigate to={lerUltimaRota()} replace />} />
        <Route path="/menu" element={<MenuScreen />} />
        <Route path="/pneus" element={<RotaProtegida path="/pneus"><PneusPage /></RotaProtegida>} />
        <Route path="/backlog" element={<RotaProtegida path="/backlog"><BacklogPage /></RotaProtegida>} />
        <Route path="/captacao" element={<RotaProtegida path="/captacao"><CaptacaoPage /></RotaProtegida>} />
        <Route path="/mao-de-obra" element={<RotaProtegida path="/mao-de-obra"><MaoDeObraPage /></RotaProtegida>} />
        <Route path="/lavagens" element={<RotaProtegida path="/lavagens"><LavagensPage /></RotaProtegida>} />
        <Route path="/preventivas" element={<RotaProtegida path="/preventivas"><PreventivasPage /></RotaProtegida>} />
        <Route path="/lubrificacao" element={<RotaProtegida path="/lubrificacao"><LubrificacaoPage /></RotaProtegida>} />
        <Route path="/insumos" element={<RotaProtegida path="/insumos"><InsumosPage /></RotaProtegida>} />
        <Route path="/checklist-mecanicos" element={<RotaProtegida path="/checklist-mecanicos"><ChecklistMecanicosPage /></RotaProtegida>} />
        <Route path="/inspecao-frota-mec" element={<RotaProtegida path="/inspecao-frota-mec"><InspecaoFrotaMecPage /></RotaProtegida>} />
        <Route path="/os" element={<RotaProtegida path="/os"><OSPage /></RotaProtegida>} />
        <Route path="/equipamentos" element={<EquipamentosScreen />} />
        <Route path="/sincronizacao" element={<SincronizacaoScreen />} />
        <Route path="/perfil" element={<PerfilScreen />} />
        <Route path="*" element={<Navigate to="/menu" replace />} />
      </Routes>
    </AppShell>
    </NotificacoesProvider>
  );
}

export function App() {
  return (
    <AuthProvider>
      <OfflineProvider>
        <ToastProvider>
          <HashRouter>
            <Conteudo />
          </HashRouter>
        </ToastProvider>
      </OfflineProvider>
    </AuthProvider>
  );
}
