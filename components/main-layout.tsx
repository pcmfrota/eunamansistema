"use client";

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useTheme } from "./theme-provider";
import { useAuth } from "./auth-context";
import { useOffline } from "./offline-provider";
import { 
  LayoutDashboard, 
  ClipboardList,
  ClipboardCheck,
  Calendar, 
  Gauge,
  Truck, 
  Database,
  Menu,
  CircleDot,
  Moon,
  Sun,
  FileText,
  User,
  LogOut,
  Settings,
  Settings2,
  ShieldCheck,
  Shield,
  Users,
  Loader2,
  X,
  Droplets,
  Wrench,
  BadgeDollarSign,
  Fuel,
  Filter,
  BatteryCharging,
  History,
  ShieldAlert,
  Timer,
  Search,
  RefreshCw,
} from 'lucide-react';
import { cn } from "@/lib/utils";
import { MODULOS_SISTEMA } from "@/lib/modulos";
import { PremiumLoader } from './premium-loader';
import AlterarSenhaModal from './AlterarSenhaModal';
import NotificacoesBell from './NotificacoesBell';
import { NotificacoesProvider } from './notificacoes/CentralNotificacoes';

const ModernWaterIcon = (props: any) => (
  <svg 
    width={props.size || 18} 
    height={props.size || 18} 
    className={props.className} 
    viewBox="0 0 24 24" 
    fill="none" 
    xmlns="http://www.w3.org/2000/svg"
  >
    <path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z" fill="currentColor" />
    <ellipse cx="9.5" cy="9.5" rx="1.5" ry="2.5" transform="rotate(-30 9.5 9.5)" fill="#ffffff" opacity="0.65" />
  </svg>
);

// Ícone por módulo — a lista de módulos em si vem de lib/modulos.ts (fonte única,
// também usada pelo middleware e pela Gestão de Usuários). Um módulo sem ícone aqui
// ainda aparece, só com um ícone genérico (ver DEFAULT_ICON), nunca desaparece.
const DEFAULT_ICON = Settings2;
const ICON_POR_MODULO: Record<string, React.ElementType> = {
  '/dashboard': LayoutDashboard,
  '/mao-de-obra': Wrench,
  '/os': ClipboardList,
  '/checklist-mecanicos': ClipboardList,
  '/programacao-mecanica': Gauge,
  '/inspecao-frota-mec': ClipboardCheck,
  '/preventivas': Calendar,
  '/horimetro': Timer,
  '/pneus': CircleDot,
  '/backlog': FileText,
  '/programacao-preventiva': Settings2,
  '/base-frotas': Truck,
  '/base-dados': Database,
  '/calendario': Calendar,
  '/lavagens': ModernWaterIcon,
  '/lubrificacao': Droplets,
  '/captacao': ModernWaterIcon,
  '/documentos': ClipboardList,
  '/controladoria-frota': ShieldCheck,
  '/checklist-frota': ClipboardCheck,
  '/controle-filtros': Filter,
  '/controle-baterias': BatteryCharging,
  '/custos': BadgeDollarSign,
  '/insumos': Fuel,
  '/historico-exclusoes': History,
  '/tentativas-acesso': ShieldAlert,
  '/sincronizacao': RefreshCw,
  '/admin/usuarios': Users,
};

// Módulos sem fallback de leitura offline nem fila de sincronização de escrita —
// somem do menu quando sem internet (hoje: Checklist Mecânicos e Programação Mecânica).
const SEM_SUPORTE_OFFLINE = ['/checklist-mecanicos', '/programacao-mecanica', '/inspecao-frota-mec'];

const navigation = MODULOS_SISTEMA
  .filter(m => m.path !== '/admin/usuarios')
  .map(m => ({ name: m.label, path: m.path, icon: ICON_POR_MODULO[m.path] || DEFAULT_ICON }));

const adminNavigation = [
  { name: 'Gestão de Usuários', path: '/admin/usuarios', icon: Users },
];

/** Busca do menu: ignora acento e maiúscula ("lubrificacao" acha "Lubrificação"). */
const normalizarBusca = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
const casaBusca = (nome: string, busca: string) => !busca || normalizarBusca(nome).includes(normalizarBusca(busca));

function getFilteredNavigation(permissions: string[], role?: string, isOnline: boolean = true) {
  // Acesso é só o que está efetivamente concedido por indivíduo (user_module_permissions,
  // já resolvido em `permissions` pelo auth-context) — nenhuma lista fixa de cargo aqui.
  // Admin sempre vê tudo (bypass já embutido na resolução de `permissions`, mas reforçado
  // aqui também, consistente com o middleware e o RLS).
  let result = role === 'admin'
    ? navigation
    : navigation.filter(item => permissions.includes(item.path));

  // Sem internet: some com as abas que não funcionam offline.
  if (!isOnline) {
    result = result.filter(item => !SEM_SUPORTE_OFFLINE.includes(item.path));
  }

  return result;
}

export function MainLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { theme, setTheme } = useTheme();
  const { profile, signOut, loading: authLoading, user, permissions } = useAuth();
  const { isOnline } = useOffline();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [buscaMenu, setBuscaMenu] = useState('');
  const router = useRouter();
  // Clique numa notificação: vai até a rota do registro. Se a tela já estiver aberta,
  // o evento avisa a página para abrir o registro sem recarregar.
  const abrirLinkNotificacao = (link: string) => {
    router.push(link);
    setTimeout(() => window.dispatchEvent(new CustomEvent('eunaman:abrir-registro', { detail: link })), 400);
  };
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const [isPasswordModalOpen, setIsPasswordModalOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [travouCarregando, setTravouCarregando] = useState(false);
  const [forcedReady, setForcedReady] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  // Trava de segurança: se por qualquer motivo a tela de carregamento nunca resolver sozinha,
  // depois de 10s oferece um jeito de sair ou tenta forçar a montagem.
  useEffect(() => {
    const timer = setTimeout(() => {
      setTravouCarregando(true);
      // Pulo do gato: se passar de 15s e tivermos ao menos o usuário, força a entrada
      // Isso resolve casos onde o Profile demorou mas o sistema pode rodar com cache local
    }, 10000);

    const forceTimer = setTimeout(() => {
      if (user) {
        setForcedReady(true);
        console.warn('[MainLayout] Forçando exibição por timeout de 15s');
      }
    }, 15000);

    return () => {
      clearTimeout(timer);
      clearTimeout(forceTimer);
    };
  }, [user]);

  const handleLogout = async () => {
    try {
      setIsLoggingOut(true);
      console.log('[MainLayout] Solicitando saída...');
      
      // Garantia: redireciona mesmo se a API travar — mas só como ÚLTIMO recurso. Com
      // 2s esse timer vencia a corrida contra o próprio signOut() (que espera o servidor
      // invalidar o cookie de sessão antes de redirecionar) sempre que a rede/Vercel
      // demorava um pouco mais — aí o redirecionamento acontecia com o cookie de sessão
      // AINDA válido, e a tela de login encontrava essa sessão e logava de volta sozinho
      // (bug: "logout não pega"). 8s dá folga de sobra pro round-trip real terminar.
      const logoutTimeout = setTimeout(() => {
        console.warn('[MainLayout] Timeout no logout. Forçando redirecionamento.');
        window.location.replace('/login');
      }, 8000);

      await signOut();
      clearTimeout(logoutTimeout);
    } catch (error) {
      console.error('Erro ao sair:', error);
      window.location.replace('/login');
    }
  };

  const isLoginPage = pathname?.startsWith("/login") || pathname === "/auth/callback";
  const isPortalPage = pathname === "/";
  const isDark = theme === 'dark';

  // Unifica a exibição de loading para evitar discrepâncias entre o HTML do servidor (SSR)
  // e o primeiro ciclo de render do cliente (Hydration).
  const showLoader = !forcedReady && (!mounted || (!isLoginPage && !isPortalPage && (authLoading || (user && !profile))));

  if (showLoader) {
    return (
      <div
        style={{
          minHeight: '100vh',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: '20px',
          padding: '24px',
          backgroundColor: isDark ? "#040e04" : "#f9fafb",
          color: isDark ? "#f1f5f9" : "#111827",
          fontFamily: 'sans-serif',
          textAlign: 'center'
        }}
      >
        <PremiumLoader type="squares-sequential" text="Carregando Sistema" subtext="PCM • EUNAMAN SISTEMA" />
        {travouCarregando && (
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: '12px',
              marginTop: '40px',
              maxWidth: '280px'
            }}
          >
            <p style={{ fontSize: '13px', opacity: 0.7, fontWeight: 'bold' }}>
              Isso está demorando mais que o esperado.
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', width: '100%' }}>
              <button
                onClick={() => window.location.reload()}
                style={{
                  padding: '12px 24px',
                  borderRadius: '12px',
                  backgroundColor: '#059669',
                  color: 'white',
                  border: 'none',
                  fontSize: '14px',
                  fontWeight: '900',
                  cursor: 'pointer',
                  width: '100%'
                }}
              >
                TENTAR NOVAMENTE
              </button>
              <button
                onClick={() => {
                  if (typeof window !== 'undefined' && (window as any).EunamanApp?.clearCache) {
                    (window as any).EunamanApp.clearCache();
                  } else {
                    alert("Função disponível apenas no aplicativo nativo.");
                  }
                }}
                style={{
                  padding: '10px 24px',
                  borderRadius: '12px',
                  backgroundColor: 'transparent',
                  color: isDark ? '#ef4444' : '#b91c1c',
                  border: `1.5px solid ${isDark ? '#ef4444' : '#b91c1c'}`,
                  fontSize: '12px',
                  fontWeight: 'bold',
                  cursor: 'pointer',
                  width: '100%'
                }}
              >
                LIMPAR LIXO DO SISTEMA
              </button>
            </div>
          </div>
        )}
      </div>
    );
  }

  // Se for página de login ou a página inicial do portal, renderiza apenas o conteúdo sem sidebar
  if (isLoginPage || isPortalPage) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center overflow-hidden bg-zinc-950 w-full h-full">
        {children}
      </main>
    );
  }

  return (
    <NotificacoesProvider navegar={abrirLinkNotificacao}>
    <div className="min-h-screen transition-colors" style={{ backgroundColor: isDark ? "#040e04" : "#f9fafb" }}>
      <div
        className="fixed inset-0 pointer-events-none z-0"
        style={{
          backgroundImage: "url('https://images.unsplash.com/photo-1542273917363-3b1817f69a2d?q=80&w=2074&auto=format&fit=crop')",
          backgroundSize: 'cover',
          backgroundPosition: 'center',
          backgroundAttachment: 'fixed',
          opacity: isDark ? 0.35 : 0.65
        }}
      />
      <div
        className="fixed inset-0 pointer-events-none z-0"
        style={{
          background: isDark
            ? 'linear-gradient(135deg, rgba(4,14,4,0.92) 0%, rgba(8,24,8,0.88) 50%, rgba(12,30,12,0.92) 100%)'
            : 'linear-gradient(135deg, rgba(255,255,255,0.90) 0%, rgba(245,250,245,0.85) 50%, rgba(240,245,240,0.90) 100%)'
        }}
      />

      <style>{`
        @keyframes slideIn {
          from { opacity: 0; transform: translateX(-10px); }
          to   { opacity: 1; transform: translateX(0); }
        }
        @keyframes fadeUp {
          from { opacity: 0; transform: translateY(8px); }
          to   { opacity: 1; transform: translateY(0); }
        }
      `}</style>

      {sidebarOpen && (
        <div
          className="fixed inset-0 bg-black/60 z-40 lg:hidden backdrop-blur-sm"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      <aside className={cn(
        "fixed top-0 left-0 z-50 h-[100dvh] w-64 overflow-y-auto flex flex-col transition-transform duration-300 ease-in-out lg:translate-x-0",
        sidebarOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0"
      )}
        style={{
          background: isDark
            ? 'rgba(15, 23, 42, 0.96)'
            : 'rgba(255, 255, 255, 0.96)',
          backdropFilter: 'blur(12px) saturate(160%)',
          WebkitBackdropFilter: 'blur(12px) saturate(160%)',
          borderRight: `1px solid ${isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.10)'}`,
          boxShadow: '4px 0 24px rgba(0, 0, 0, 0.18)',
        }}
      >
        <div
          className="relative shrink-0 px-3 py-2"
          style={{
            borderBottom: `1px solid ${isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.08)'}`,
          }}
        >
          <Link 
            href="/" 
            className="w-full py-4 px-2 flex items-center justify-center rounded-2xl mb-2 bg-white/90 dark:bg-white shadow-sm border border-white/20 transition-all hover:scale-[1.02] active:scale-[0.98] cursor-pointer"
          >
            <img
              src="/logo-eunaman-full.png"
              alt="EUNAMAN"
              className="w-full h-auto object-contain brightness-110 contrast-110"
              style={{ maxHeight: '60px' }}
            />
          </Link>

          {/* Close mobile — posição absoluta para não competir com o logo */}
          <button
            className="lg:hidden absolute top-2 right-2 p-1 rounded-lg transition-colors"
            style={{ background: isDark ? 'rgba(0,0,0,0.3)' : 'rgba(0,0,0,0.07)' }}
            onClick={() => setSidebarOpen(false)}
          >
            <X className={isDark ? "w-3.5 h-3.5 text-white/70" : "w-3.5 h-3.5 text-gray-500"} />
          </button>
        </div>

        {/* ── Perfil do Usuário ── */}
        <div
          className="px-4 py-4 shrink-0"
          style={{ borderBottom: `1px solid ${isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.08)'}` }}
        >
          <div className="flex items-center gap-3 mb-3">
            <div className="relative shrink-0">
              {profile?.avatar_url ? (
                <img
                  src={profile.avatar_url}
                  alt={profile.full_name || 'Usuário'}
                  className="w-10 h-10 rounded-full object-cover"
                  style={{ border: '2px solid rgba(45,122,45,0.5)' }}
                />
              ) : (
                <div
                  className="w-10 h-10 rounded-full flex items-center justify-center"
                  style={{
                    background: isDark
                      ? 'linear-gradient(135deg, rgba(45,122,45,0.4), rgba(45,122,45,0.2))'
                      : 'linear-gradient(135deg, rgba(21,128,61,0.12), rgba(21,128,61,0.06))',
                    border: `1px solid ${isDark ? 'rgba(45,122,45,0.4)' : 'rgba(21,128,61,0.25)'}`,
                  }}
                >
                  <User size={18} className={isDark ? "text-green-300" : "text-green-700"} />
                </div>
              )}
              {profile?.role === 'admin' && (
                <div
                  className="absolute -bottom-0.5 -right-0.5 rounded-full p-0.5"
                  style={{ background: 'linear-gradient(135deg, #2d8a2d, #1a5c1a)', border: '1.5px solid rgba(10,31,10,0.8)' }}
                  title="Administrador"
                >
                  <ShieldCheck size={9} className="text-white" />
                </div>
              )}
            </div>
            <div className="flex-1 min-w-0">
              <p
                className="text-sm font-bold truncate"
                style={{ color: isDark ? '#f1f5f9' : '#111827' }}
              >
                {profile?.full_name || 'Usuário'}
              </p>
              <p
                className="text-[10px] font-black uppercase tracking-[0.12em]"
                style={{ color: isDark ? 'rgba(115, 207, 115, 0.9)' : '#15803d' }}
              >
                {authLoading ? 'Carregando...' : (
                  profile?.role === 'admin' ? 'Administrador' :
                  profile?.role === 'pcm' ? 'PCM' :
                  profile?.role === 'gestao' ? 'Gestão' :
                  profile?.role === 'supervisor_manutencao' ? 'Supervisor Manutenção' :
                  profile?.role === 'mecanico' ? 'Mecânico' :
                  profile?.role === 'motorista' ? 'Motorista' :
                  profile?.role === 'afiador' ? 'Afiador' : 'Visitante'
                )}
              </p>
            </div>
            <NotificacoesBell />
          </div>

          <div className="grid grid-cols-2 gap-2">
            <Link
              href="/perfil"
              className="flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-[11px] font-bold transition-all"
              style={{
                background: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)',
                color: isDark ? 'rgba(200,240,200,0.85)' : '#374151',
                border: `1px solid ${isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.10)'}`,
              }}
              onMouseEnter={e => (e.currentTarget.style.background = isDark ? 'rgba(255,255,255,0.14)' : 'rgba(0,0,0,0.08)')}
              onMouseLeave={e => (e.currentTarget.style.background = isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)')}
            >
              <User size={12} />
              Perfil
            </Link>
            <button
              onClick={handleLogout}
              disabled={isLoggingOut}
              className="flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-[11px] font-bold transition-all disabled:opacity-50"
              style={{
                background: 'rgba(239,68,68,0.12)',
                color: isDark ? 'rgba(252,165,165,0.9)' : '#b91c1c',
                border: '1px solid rgba(239,68,68,0.2)',
              }}
            >
              {isLoggingOut ? <Loader2 size={12} className="animate-spin" /> : <LogOut size={12} />}
              Sair
            </button>
          </div>

          <button
            onClick={() => setIsPasswordModalOpen(true)}
            className="mt-2 flex items-center justify-center gap-2 w-full py-1.5 rounded-lg text-[10px] font-black uppercase tracking-widest transition-all"
            style={{
              background: isDark ? 'rgba(45,122,45,0.1)' : 'rgba(21,128,61,0.08)',
              color: isDark ? 'rgba(115,207,115,0.85)' : '#15803d',
              border: `1px solid ${isDark ? 'rgba(45,122,45,0.2)' : 'rgba(21,128,61,0.20)'}`,
            }}
          >
            <Shield size={11} />
            Segurança / Alterar Senha
          </button>
        </div>

        {/* ── Navegação ── */}
        <nav className="flex-1 p-3.5 overflow-y-auto">
          <div className="flex items-center justify-between mb-4">
            <p
              className="text-[9px] font-black uppercase tracking-[0.2em]"
              style={{ color: isDark ? 'rgba(255,255,255,0.5)' : '#9ca3af' }}
            >
              Navegação
            </p>
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => setTheme(isDark ? 'light' : 'dark')}
                className="p-1.5 rounded-lg transition-colors"
                style={{
                  background: isDark ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.05)',
                  border: `1px solid ${isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.10)'}`,
                }}
                title={isDark ? "Modo Claro" : "Modo Escuro"}
              >
                {isDark
                  ? <Sun className="w-3.5 h-3.5 text-yellow-300" />
                  : <Moon className="w-3.5 h-3.5 text-green-600" />
                }
              </button>
            </div>
          </div>

          {(() => {
            const itensMenu = [
              ...getFilteredNavigation(permissions, profile?.role, isOnline),
              ...(profile?.role === 'admin' ? adminNavigation : []),
            ].filter(item => casaBusca(item.name, buscaMenu));
            return (
              <div className="relative mb-3">
                <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 pointer-events-none" style={{ color: isDark ? 'rgba(255,255,255,0.45)' : '#9ca3af' }} />
                <input
                  type="text"
                  value={buscaMenu}
                  onChange={e => setBuscaMenu(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Escape') setBuscaMenu('');
                    if (e.key === 'Enter' && buscaMenu && itensMenu[0]) {
                      router.push(itensMenu[0].path);
                      setBuscaMenu('');
                      setSidebarOpen(false);
                    }
                  }}
                  placeholder="Buscar módulo..."
                  aria-label="Buscar módulo no menu"
                  className="w-full pl-8 pr-7 py-2 rounded-xl text-[13px] outline-none transition-colors focus:ring-2 focus:ring-green-600/40"
                  style={{
                    background: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.035)',
                    border: `1px solid ${isDark ? 'rgba(255,255,255,0.10)' : 'rgba(0,0,0,0.08)'}`,
                    color: isDark ? '#ffffff' : '#111827',
                  }}
                />
                {buscaMenu && (
                  <button onClick={() => setBuscaMenu('')} className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 rounded" aria-label="Limpar busca" title="Limpar (Esc)">
                    <X className="w-3.5 h-3.5" style={{ color: isDark ? 'rgba(255,255,255,0.55)' : '#6b7280' }} />
                  </button>
                )}
                {buscaMenu && itensMenu.length === 0 && (
                  <p className="mt-3 px-2 text-[12px]" style={{ color: isDark ? 'rgba(255,255,255,0.5)' : '#9ca3af' }}>Nenhum módulo encontrado.</p>
                )}
              </div>
            );
          })()}

          <div className="space-y-0.5">
            {getFilteredNavigation(permissions, profile?.role, isOnline).filter(item => casaBusca(item.name, buscaMenu)).map((item, index) => {
              const isActive = pathname === item.path;
              return (
                <Link
                  key={item.path}
                  href={item.path}
                  onClick={() => { setSidebarOpen(false); setBuscaMenu(''); }}
                  className="flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-sm font-medium transition-all duration-200 group"
                  style={{
                    background: isActive
                      ? (isDark
                          ? 'linear-gradient(135deg, rgba(45,122,45,0.55), rgba(45,122,45,0.30))'
                          : 'linear-gradient(135deg, rgba(21,128,61,0.12), rgba(21,128,61,0.06))')
                      : 'transparent',
                    color: isActive
                      ? (isDark ? '#ffffff' : '#15803d')
                      : (isDark ? 'rgba(255,255,255,0.80)' : '#374151'),
                    border: isActive
                      ? `1px solid ${isDark ? 'rgba(45,122,45,0.45)' : 'rgba(21,128,61,0.25)'}`
                      : '1px solid transparent',
                    boxShadow: isActive ? '0 2px 12px rgba(21,128,61,0.10)' : 'none',
                    animationDelay: `${index * 40}ms`,
                    animation: 'slideIn 0.3s ease-out',
                  }}
                  onMouseEnter={e => {
                    if (!isActive) {
                      e.currentTarget.style.background = isDark ? 'rgba(255,255,255,0.10)' : 'rgba(0,0,0,0.04)';
                      e.currentTarget.style.color = isDark ? '#ffffff' : '#111827';
                    }
                  }}
                  onMouseLeave={e => {
                    if (!isActive) {
                      e.currentTarget.style.background = 'transparent';
                      e.currentTarget.style.color = isDark ? 'rgba(255,255,255,0.80)' : '#374151';
                    }
                  }}
                >
                  <item.icon
                    className="w-4 h-4 shrink-0 transition-colors"
                    style={{ color: isActive ? (isDark ? '#72cf72' : '#15803d') : (isDark ? 'rgba(115,207,115,0.55)' : '#6b7280') }}
                  />
                  <span className="truncate text-[13px]">{item.name}</span>
                  {isActive && (
                    <div
                      className="ml-auto w-1.5 h-1.5 rounded-full"
                      style={{ background: '#22c55e', boxShadow: '0 0 6px #22c55e' }}
                    />
                  )}
                </Link>
              );
            })}
          </div>

          {profile?.role === 'admin' && adminNavigation.some(item => casaBusca(item.name, buscaMenu)) && (
            <>
              <div className="mt-5 mb-2 px-2">
                <p
                  className="text-[9px] font-black uppercase tracking-[0.2em]"
                  style={{ color: isDark ? 'rgba(115,207,115,0.35)' : '#9ca3af' }}
                >
                  Administração
                </p>
              </div>
              <div className="space-y-0.5">
                {adminNavigation
                  .filter(item => profile?.role === 'admin' || permissions.includes(item.path))
                  .filter(item => casaBusca(item.name, buscaMenu))
                  .map((item, index) => {
                  const isActive = pathname === item.path;
                  return (
                    <Link
                      key={item.path}
                      href={item.path}
                      onClick={() => setSidebarOpen(false)}
                      className="flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-[13px] font-medium transition-all duration-200"
                      style={{
                        background: isActive
                          ? 'linear-gradient(135deg, rgba(99,102,241,0.3), rgba(99,102,241,0.15))'
                          : 'transparent',
                        color: isActive ? '#a5b4fc' : (isDark ? 'rgba(200,230,200,0.65)' : '#374151'),
                        border: isActive ? '1px solid rgba(99,102,241,0.25)' : '1px solid transparent',
                        animationDelay: `${(navigation.length + index) * 40}ms`,
                        animation: 'slideIn 0.3s ease-out',
                      }}
                    >
                      <item.icon
                        className="w-4 h-4 shrink-0"
                        style={{ color: isActive ? '#a5b4fc' : (isDark ? 'rgba(115,207,115,0.55)' : '#6b7280') }}
                      />
                      <span className="truncate">{item.name}</span>
                    </Link>
                  );
                })}
              </div>
            </>
          )}
        </nav>

        {/* ── Footer da sidebar ── */}
        <div
          className="px-4 py-3 shrink-0"
          style={{ borderTop: `1px solid ${isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.08)'}` }}
        >
          <p
            className="text-[9px] text-center font-medium"
            style={{ color: isDark ? 'rgba(115,207,115,0.3)' : '#9ca3af' }}
          >
            EUNAMAN © {new Date().getFullYear()} · v1.0
          </p>
        </div>
      </aside>

      {/* ── Main content wrapper ── */}
      <div className="lg:pl-64 flex flex-col min-h-screen relative z-10">
        {/* Mobile header */}
        <header
          className="lg:hidden sticky top-0 z-30 px-4 py-3"
          style={{
            background: isDark ? 'rgba(15,23,42,0.96)' : 'rgba(255,255,255,0.96)',
            backdropFilter: 'blur(20px)',
            WebkitBackdropFilter: 'blur(20px)',
            borderBottom: `1px solid ${isDark ? 'rgba(45,122,45,0.2)' : 'rgba(0,0,0,0.10)'}`,
          }}
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <button
                onClick={() => setSidebarOpen(true)}
                className="p-2 rounded-lg transition-colors"
                style={{ background: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)' }}
              >
                <Menu className={isDark ? "w-5 h-5 text-green-300" : "w-5 h-5 text-green-700"} />
              </button>
              <Link href="/" className="flex items-center gap-2 transition-all hover:opacity-85 active:scale-95 cursor-pointer">
                <img
                  src="https://qtrypzzcjebvfcihiynt.supabase.co/storage/v1/object/public/base44-prod/public/693aa6d5db2859afdc9fa993/3c0451f21_04-EPNG.png"
                  alt="Eunaman Logo"
                  className="w-7 h-7 object-contain"
                />
                <span
                  className="font-black tracking-wider text-sm"
                  style={{ color: isDark ? '#ffffff' : '#111827' }}
                >EUNAMAN</span>
              </Link>
            </div>

            <div className="flex items-center gap-2 lg:hidden">
              <NotificacoesBell />
              <Link href="/perfil">
              {profile?.avatar_url ? (
                <img src={profile.avatar_url} className="w-8 h-8 rounded-full" style={{ border: '1.5px solid rgba(45,122,45,0.5)' }} />
              ) : (
                <div
                  className="w-8 h-8 rounded-full flex items-center justify-center text-green-300 font-bold text-[11px]"
                  style={{ background: 'rgba(45,122,45,0.3)', border: '1px solid rgba(45,122,45,0.4)' }}
                >
                  {profile?.full_name?.charAt(0) || <User size={14} />}
                </div>
              )}
              </Link>
            </div>
          </div>
        </header>

        <main className="flex-1 w-full">
          {children}
        </main>
      </div>

      <AlterarSenhaModal
        isOpen={isPasswordModalOpen}
        onClose={() => setIsPasswordModalOpen(false)}
      />
    </div>
    </NotificacoesProvider>
  );
}
