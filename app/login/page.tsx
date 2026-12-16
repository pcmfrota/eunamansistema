"use client";

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { createClient } from '@/utils/supabase/client'
import { useRouter } from 'next/navigation'
import { KeyRound, Mail, AlertCircle, Loader2, Eye, EyeOff, ShieldCheck, Wrench, CircleDot, CloudOff, ArrowRight, Gauge } from 'lucide-react'
import { registrarTentativaLogin } from '@/app/tentativas-acesso/actions'

// Renderizamos aqui a UI Premium para Login
export default function LoginPage({
  searchParams,
}: {
  searchParams: { error?: string }
}) {
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(searchParams?.error || null);
  const [showPassword, setShowPassword] = useState(false);
  // Saudação pelo horário do aparelho (depois de montar, pra não divergir do HTML do servidor).
  const [saudacao, setSaudacao] = useState("Olá");
  useEffect(() => {
    const h = new Date().getHours();
    setSaudacao(h < 12 ? "Bom dia" : h < 18 ? "Boa tarde" : "Boa noite");
  }, []);
  const supabase = createClient();
  const router = useRouter();

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setIsSubmitting(true);
    setError(null);

    const formData = new FormData(e.currentTarget);
    const email = (formData.get('email') as string || '').trim();
    const password = formData.get('password') as string;

    try {
      // Timeout de 15s na própria chamada de login — sem isso, se o servidor de
      // autenticação do Supabase estiver lento/instável, o botão fica em "Entrando..."
      // pra sempre, sem nenhuma mensagem de erro pro usuário tentar de novo.
      const signInPromise = supabase.auth.signInWithPassword({ email, password });
      const signInTimeout = new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('A conexão com o servidor está demorando muito. Tente novamente.')), 15000)
      );
      const { data, error: signInError } = await Promise.race([signInPromise, signInTimeout]);

      if (signInError) throw signInError;

      const user = data.user;
      if (user) {
        // 1. Busca o perfil e permissões imediatamente para preencher o cache local
        const userEmailBase = user.email?.toLowerCase().trim() || '';
        const isMasterAdmin = 
          userEmailBase.includes('marcos.rocha') || 
          userEmailBase.includes('marcos.aurelio') ||
          userEmailBase.includes('marcos.aurelio.rocha') ||
          userEmailBase.includes('douglas.torres') ||
          userEmailBase.includes('jessica') ||
          userEmailBase.includes('pcmfrota') ||
          userEmailBase.includes('marcos.eunaman') ||
          userEmailBase.includes('eunaman.sistema') ||
          userEmailBase.endsWith('@eunaman.com.br');

        // Busca do banco em paralelo, com timeout de 5s pra não travar o botão em
        // "Entrando..." pra sempre se o banco estiver lento/instável (mesmo raciocínio já
        // usado em components/auth-context.tsx:178-189) — sem isso, uma Suparbase lenta
        // deixava a tela de login presa indefinidamente, sem nenhum feedback de erro.
        let profileRes: any = null;
        let permRes: any = null;
        try {
          const dbPromise = Promise.all([
            supabase.from('profiles').select('id, full_name, role, avatar_url, status').eq('id', user.id).maybeSingle(),
            supabase.from('role_permissions').select('role, allowed_tabs')
          ]);
          const timeoutPromise = new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('Timeout de 5 segundos ao conectar ao banco')), 5000)
          );
          [profileRes, permRes] = await Promise.race([dbPromise, timeoutPromise]);
        } catch (err) {
          console.warn('[Login] Timeout ou erro ao buscar perfil/permissões. Seguindo com fallback:', err);
        }

        // Cadastro feito pelo próprio usuário fica travado até um admin aprovar — a senha
        // já é válida no Auth, mas ninguém entra de fato enquanto status !== 'aprovado'.
        if (profileRes?.data && profileRes.data.status && profileRes.data.status !== 'aprovado') {
          await supabase.auth.signOut();
          throw new Error(
            profileRes.data.status === 'rejeitado'
              ? 'Seu cadastro foi rejeitado. Fale com um administrador para mais informações.'
              : profileRes.data.status === 'bloqueado'
              ? 'Seu acesso foi bloqueado por um administrador. Fale com ele para mais informações.'
              : 'Seu cadastro ainda está aguardando aprovação de um administrador.'
          );
        }

        const profileData = profileRes?.data;
        const allPerms = permRes?.data || [];

        const tokenRole = user.app_metadata?.role || user.user_metadata?.role;
        const finalRole = 
          (profileData?.role as any) || 
          (tokenRole as any) || 
          (isMasterAdmin ? 'admin' : 'visitante');

        const finalProfile = {
          id: user.id,
          email: user.email || '',
          full_name: profileData?.full_name || userEmailBase.split('@')[0] || 'Usuário',
          role: finalRole,
          avatar_url: profileData?.avatar_url || null
        };

        const rolePerm = allPerms.find(p => p.role === finalRole);
        let finalPerms: string[] = [];
        const allTabs = ['/', '/os', '/preventivas', '/pneus', '/backlog', '/programacao-preventiva', '/base-frotas', '/calendario', '/lavagens', '/captacao', '/documentos', '/admin/usuarios'];
        
        if (rolePerm?.allowed_tabs && rolePerm.allowed_tabs.length > 0) {
          finalPerms = rolePerm.allowed_tabs;
        } else {
          if (finalRole === 'admin') finalPerms = allTabs;
          else if (finalRole === 'visitante') finalPerms = ['/', '/preventivas', '/backlog', '/calendario', '/documentos'];
          else if (finalRole === 'mecanico') finalPerms = ['/', '/os', '/preventivas', '/pneus', '/backlog', '/programacao-preventiva', '/calendario', '/captacao', '/documentos'];
          else if (finalRole === 'supervisor_manutencao') finalPerms = ['/', '/os', '/preventivas', '/pneus', '/backlog', '/programacao-preventiva', '/calendario', '/captacao', '/documentos'];
          else if (finalRole === 'motorista') finalPerms = ['/', '/pneus', '/calendario', '/lavagens', '/captacao', '/documentos'];
          else if (finalRole === 'financeiro') finalPerms = ['/', '/custos'];
          else finalPerms = allTabs.filter(t => t !== '/admin/usuarios');
        }

        // Salva tudo no localStorage para o AuthProvider restaurar instantaneamente
        localStorage.setItem(`eunaman_profile_${user.id}`, JSON.stringify(finalProfile));
        localStorage.setItem(`eunaman_perms_${user.id}`, JSON.stringify(finalPerms));
        localStorage.setItem('eunaman_last_user_id', user.id);
        
        // Define o cookie de role temporário imediatamente no cliente para a middleware
        document.cookie = `x-user-role=${finalRole}; path=/; max-age=3600; SameSite=Lax`;

        // Histórico de tentativas de acesso, visível ao admin em /tentativas-acesso — é só
        // auditoria, nunca deve travar o login esperando o banco responder (não await).
        registrarTentativaLogin(email, true, undefined, user.id).catch(() => {});
      }

      // 2. Aguarda até que o cookie do Supabase apareça no navegador (evitando redirecionamento prematuro sem sessão)
      const startCheck = Date.now();
      let cookieFound = false;
      while (Date.now() - startCheck < 1000) {
        if (document.cookie.split(';').some(c => c.trim().startsWith('sb-'))) {
          cookieFound = true;
          break;
        }
        await new Promise(r => setTimeout(r, 50));
      }
      
      // Fallback: se não achar, aguarda no mínimo 250ms totais para gravação assíncrona
      if (!cookieFound) {
        const elapsed = Date.now() - startCheck;
        if (elapsed < 250) {
          await new Promise(r => setTimeout(r, 250 - elapsed));
        }
      }

      // Recarrega o roteador e redireciona definitivamente
      router.refresh();
      window.location.replace('/');
    } catch (err: any) {
      console.error('[Login] Erro ao entrar:', err);
      const motivo = err.message || 'Credenciais inválidas ou erro ao conectar';
      setError(motivo);
      registrarTentativaLogin(email, false, motivo).catch(() => {});
      setIsSubmitting(false);
    }
  };

  return (
    <div className="relative min-h-screen w-full bg-[#03120a] lg:grid lg:grid-cols-[1.1fr_1fr]">
      {/* ── LADO DA MARCA: floresta + engrenagem + SISTEMA EUNAMAN ── */}
      <section className="relative overflow-hidden px-6 pt-10 pb-24 sm:px-10 lg:flex lg:flex-col lg:justify-between lg:px-14 lg:py-12">
        <div className="absolute inset-0">
          <img
            src="/bg-eunaman.png"
            alt=""
            aria-hidden
            className="h-full w-full object-cover scale-105"
            onError={(e) => { (e.target as HTMLImageElement).style.display = "none"; }}
          />
          <div className="absolute inset-0 bg-gradient-to-br from-[#03120a]/95 via-[#063a1c]/85 to-[#0b5a2a]/70" />
          <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top_left,rgba(74,222,128,0.18),transparent_55%)]" />
        </div>

        {/* Engrenagem da marca girando devagar ao fundo */}
        <GearMark className="pointer-events-none absolute -right-24 -bottom-24 h-[420px] w-[420px] text-[#4ade60]/[0.07] motion-safe:animate-[spin_90s_linear_infinite] lg:-right-32 lg:-bottom-32 lg:h-[620px] lg:w-[620px]" />

        <div className="relative z-10 flex items-center gap-4">
          <img
            src="/logo-eunaman-icone.png"
            alt="EUNAMAN"
            className="h-16 w-16 rounded-2xl shadow-[0_0_40px_rgba(34,197,94,0.35)] ring-1 ring-white/20 sm:h-20 sm:w-20"
          />
          <div className="leading-tight">
            <p className="text-[11px] font-bold uppercase tracking-[0.3em] text-[#86e397]/90">Forest Support Expert</p>
            <p className="text-sm font-semibold text-white/70">Manutenção de frotas florestais</p>
          </div>
        </div>

        <div className="relative z-10 mt-10 lg:mt-0 lg:max-w-xl">
          <p className="mb-3 inline-flex items-center gap-2 rounded-full border border-[#4ade60]/30 bg-[#4ade60]/10 px-3 py-1 text-[11px] font-bold uppercase tracking-widest text-[#bff0c6]">
            <span className="h-1.5 w-1.5 rounded-full bg-[#4ade60] motion-safe:animate-pulse" />
            {saudacao}, bem-vindo
          </p>
          <h1 className="text-4xl font-black tracking-tight text-white sm:text-5xl lg:text-6xl">
            SISTEMA
            <span className="block bg-gradient-to-r from-[#86e397] via-[#4ade60] to-lime-300 bg-clip-text text-transparent">
              EUNAMAN
            </span>
          </h1>
          <p className="mt-4 max-w-md text-sm leading-relaxed text-white/75 sm:text-base">
            Planejamento e controle da manutenção da frota, do pátio à frente de trabalho.
          </p>

          <ul className="mt-8 hidden gap-3 sm:grid sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
            {[
              { icon: Wrench, titulo: "Ordens de serviço", texto: "OS e mão de obra no mesmo fluxo" },
              { icon: CircleDot, titulo: "Pneus e preventivas", texto: "Boletins, sulcos e programação" },
              { icon: Gauge, titulo: "Indicadores", texto: "Horímetros, backlog e disponibilidade" },
              { icon: CloudOff, titulo: "Online e offline", texto: "Lança no campo, sincroniza depois" },
            ].map(({ icon: Icon, titulo, texto }) => (
              <li key={titulo} className="flex items-start gap-3 rounded-2xl border border-white/10 bg-white/[0.06] p-3.5 backdrop-blur-sm">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#22c55e]/15 text-[#86e397]">
                  <Icon size={18} />
                </span>
                <span>
                  <span className="block text-sm font-bold text-white">{titulo}</span>
                  <span className="block text-xs text-white/60">{texto}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>

        <p className="relative z-10 mt-10 hidden text-xs text-white/45 lg:block">
          © {new Date().getFullYear()} EUNAMAN · Forest Support Expert
        </p>
      </section>

      {/* ── LADO DO ACESSO: logo oficial + formulário ── */}
      <section className="relative -mt-16 flex items-start justify-center px-4 pb-10 lg:mt-0 lg:items-center lg:bg-zinc-50 lg:px-10 lg:py-12 dark:lg:bg-zinc-950">
        <div className="w-full max-w-md">
          <div className="rounded-3xl border border-zinc-200/80 bg-white p-7 shadow-2xl shadow-black/20 sm:p-9 dark:border-zinc-800 dark:bg-zinc-900">
            <div className="-mx-2 mb-7 flex justify-center">
              <img
                src="/logo-eunaman-oficial.jpg"
                alt="EUNAMAN Forest Support Expert"
                className="h-auto w-full max-w-[320px] rounded-xl mix-blend-multiply dark:mix-blend-normal dark:bg-white dark:p-2"
                onError={(e) => { (e.target as HTMLImageElement).src = "/logo-eunaman-full.png"; }}
              />
            </div>

            <div className="mb-6 text-center">
              <h2 className="text-2xl font-black tracking-tight text-zinc-900 dark:text-zinc-50">Bem-vindo</h2>
              <p className="mt-1 text-sm text-zinc-500 dark:text-zinc-400">Entre com seu e-mail e senha para acessar o sistema.</p>
            </div>

            <form onSubmit={handleSubmit} className="space-y-5" id="login-form">
              <div className="space-y-2">
                <label htmlFor="email" className="text-xs font-bold uppercase tracking-wider text-zinc-600 dark:text-zinc-400">
                  E-mail
                </label>
                <div className="relative">
                  <Mail className="absolute left-3.5 top-3 h-5 w-5 text-zinc-400" />
                  <input
                    id="email"
                    name="email"
                    type="email"
                    autoComplete="email"
                    placeholder="voce@eunaman.com.br"
                    required
                    className="w-full rounded-xl border border-zinc-300 bg-zinc-50 px-11 py-3 text-sm text-zinc-900 placeholder-zinc-400 transition focus:border-[#0f8a32] focus:bg-white focus:outline-none focus:ring-4 focus:ring-[#0f8a32]/15 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label htmlFor="password" className="text-xs font-bold uppercase tracking-wider text-zinc-600 dark:text-zinc-400">
                    Senha
                  </label>
                  <a href="/login/forgot-password" className="text-xs font-semibold text-[#0b7a2b] transition hover:text-[#0f8a32] dark:text-[#4ade60]">
                    Esqueci minha senha
                  </a>
                </div>
                <div className="relative">
                  <KeyRound className="absolute left-3.5 top-3 h-5 w-5 text-zinc-400" />
                  <input
                    id="password"
                    name="password"
                    type={showPassword ? "text" : "password"}
                    autoComplete="current-password"
                    placeholder="••••••••"
                    required
                    className="w-full rounded-xl border border-zinc-300 bg-zinc-50 px-11 py-3 text-sm text-zinc-900 placeholder-zinc-400 transition focus:border-[#0f8a32] focus:bg-white focus:outline-none focus:ring-4 focus:ring-[#0f8a32]/15 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    tabIndex={-1}
                    aria-label={showPassword ? "Ocultar senha" : "Mostrar senha"}
                    className="absolute right-3.5 top-3 text-zinc-400 transition hover:text-zinc-600 dark:hover:text-zinc-300"
                  >
                    {showPassword ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
                  </button>
                </div>
              </div>

              {error && (
                <div className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-600 animate-in fade-in duration-200 dark:border-red-900/50 dark:bg-red-950/50 dark:text-red-400">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              <LoginButton isSubmitting={isSubmitting} />
            </form>

            <p className="mt-6 text-center text-xs text-zinc-500 dark:text-zinc-400">
              Não tem uma conta?{" "}
              <Link href="/login/cadastro" className="font-semibold text-[#0b7a2b] transition hover:text-[#0f8a32] dark:text-[#4ade60]">
                Criar cadastro
              </Link>
            </p>
          </div>

          <p className="mt-6 flex items-center justify-center gap-1.5 text-center text-xs text-zinc-500">
            <ShieldCheck className="h-3.5 w-3.5 text-[#0f8a32]" />
            Área restrita. O acesso não autorizado é proibido.
          </p>
        </div>
      </section>
    </div>
  )
}

// Engrenagem da marca (mesmo desenho do "C" da logo), usada como marca d'água.
function GearMark({ className }: { className?: string }) {
  const dentes = Array.from({ length: 14 });
  return (
    <svg viewBox="0 0 200 200" className={className} aria-hidden fill="currentColor">
      {dentes.map((_, i) => (
        <rect key={i} x="91" y="2" width="18" height="30" rx="3" transform={`rotate(${(360 / dentes.length) * i} 100 100)`} />
      ))}
      <path fillRule="evenodd" d="M100 22a78 78 0 1 1 0 156a78 78 0 0 1 0-156Zm0 26a52 52 0 1 0 0 104a52 52 0 0 0 0-104Z" />
    </svg>
  );
}

function LoginButton({ isSubmitting }: { isSubmitting: boolean }) {
  return (
    <button
      type="submit"
      disabled={isSubmitting}
      className="group relative w-full overflow-hidden rounded-xl bg-gradient-to-r from-[#0b7a2b] via-[#12962f] to-[#0f8a32] px-4 py-3.5 text-sm font-bold text-white shadow-lg shadow-[#04401a]/30 transition-all hover:shadow-[#0b7a2b]/40 hover:brightness-110 focus:outline-none focus:ring-4 focus:ring-[#0f8a32]/30 disabled:opacity-70"
    >
      <div className="absolute inset-0 flex h-full w-full justify-center [transform:skew(-12deg)_translateX(-100%)] group-hover:duration-1000 group-hover:[transform:skew(-12deg)_translateX(100%)]">
        <div className="relative h-full w-8 bg-white/20" />
      </div>
      <span className="relative z-10 flex items-center justify-center gap-2 text-white">
        {isSubmitting ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" />
            Entrando...
          </>
        ) : (
          <>
            Entrar no Sistema
            <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
          </>
        )}
      </span>
    </button>
  );
}
