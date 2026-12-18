'use client'

import { createContext, useContext, useEffect, useState, useCallback } from 'react'
import { createClient } from '@/utils/supabase/client'
import { useRouter, usePathname } from 'next/navigation'
import { User } from '@supabase/supabase-js'
import { logout as serverLogout } from '@/app/login/actions'

type Profile = {
  id: string
  email: string
  full_name: string | null
  avatar_url: string | null
  role: 'admin' | 'pcm' | 'gestao' | 'financeiro' | 'visitante' | 'mecanico' | 'motorista' | 'afiador' | 'supervisor_manutencao'
  filial_id: string          // ID da filial do usuário (ex: 'MATRIZ', 'ACAILANDIA')
  filial_nome: string        // Nome exibido (ex: 'FILIAL AÇAILÂNDIA')
}

type AuthContextType = {
  user: User | null
  profile: Profile | null
  loading: boolean
  isVisitante: boolean
  signOut: () => Promise<void>
  updatePassword: (newPassword: string) => Promise<void>
  refreshProfile: () => Promise<void>
  permissions: string[]
  filialId: string           // Atalho direto para profile.filial_id
  filialNome: string         // Atalho direto para profile.filial_nome
  isAdmin: boolean           // Atalho direto para profile.role === 'admin'
}

const AuthContext = createContext<AuthContextType | undefined>(undefined)

export function AuthProvider({ children }: { children: React.ReactNode }) {
  // Função auxiliar para carregar dados do cache de forma síncrona na inicialização
  const getInitialAuth = () => {
    if (typeof window === 'undefined') return { user: null, profile: null, permissions: [], loading: true };
    
    try {
      // 1. Tenta recuperar o Project Ref da URL para encontrar a chave do Supabase
      const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
      const projectRef = supabaseUrl.split('.')[0].split('//')[1];
      const supabaseKey = projectRef ? `sb-${projectRef}-auth-token` : null;
      
      let user: User | null = null;
      if (supabaseKey) {
        const sessionStr = localStorage.getItem(supabaseKey);
        if (sessionStr) {
          const session = JSON.parse(sessionStr);
          user = session.user || null;
        }
      }

      // 2. Se temos usuário, tentamos recuperar o perfil específico dele
      const lastId = user?.id || localStorage.getItem('eunaman_last_user_id');
      if (!lastId) {
        // Se não há ID nenhum, mas existe um token, podemos estar carregando
        return { user, profile: null, permissions: [], loading: !!user }; 
      }
      
      const cachedProfile = localStorage.getItem(`eunaman_profile_${lastId}`);
      const cachedPerms = localStorage.getItem(`eunaman_perms_${lastId}`);
      
      if (cachedProfile) {
        const profile = JSON.parse(cachedProfile);
        const permissions = cachedPerms ? JSON.parse(cachedPerms) : [];
        return {
          user,
          profile,
          permissions,
          loading: false // SUCESSO: Carregamento instantâneo
        };
      }
    } catch (e) {
      console.warn('[Auth] Erro ao carregar cache inicial:', e);
    }
    return { user: null, profile: null, permissions: [], loading: true };
  };

  const initial = getInitialAuth();
  const [user, setUser] = useState<User | null>(initial.user)
  const [profile, setProfile] = useState<Profile | null>(initial.profile)
  const [permissions, setPermissions] = useState<string[]>(initial.permissions)
  const [loading, setLoading] = useState(initial.loading)
  const supabase = createClient()
  const router = useRouter()
  const pathname = usePathname()

  const fetchProfile = useCallback(async (u: any, force = false, ignoreCache = false, silentBackground = false) => {
    if (!u?.id) return;
    
    // Atualiza o ID do último usuário para o próximo carregamento instantâneo
    if (typeof window !== 'undefined') {
      localStorage.setItem('eunaman_last_user_id', u.id);
    }

    const userEmailBase = u.email?.toLowerCase().trim() || '';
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

    // Perfil inicial básico (obtém o cargo diretamente do token/metadata se disponível)
    const tokenRole = u.app_metadata?.role || u.user_metadata?.role;
    let currentProfile: Profile = {
      id: u.id,
      email: u.email || '',
      full_name: u.user_metadata?.full_name || userEmailBase.split('@')[0] || 'Usuário',
      role: (tokenRole as any) || (isMasterAdmin ? 'admin' : 'visitante'),
      avatar_url: u.user_metadata?.avatar_url || null,
      filial_id: 'MATRIZ',
      filial_nome: 'MATRIZ',
    };

    let skipLoading = false;

    // 1. TENTA CARREGAR DO CACHE IMEDIATAMENTE (FLUXO ULTRA RÁPIDO)
    if (!ignoreCache && !force) {
      const cachedProfile = typeof window !== 'undefined' ? localStorage.getItem(`eunaman_profile_${u.id}`) : null;
      const cachedPerms = typeof window !== 'undefined' ? localStorage.getItem(`eunaman_perms_${u.id}`) : null;

      if (cachedProfile) {
        try {
          const parsedProfile = JSON.parse(cachedProfile);
          const parsedPerms = cachedPerms ? JSON.parse(cachedPerms) : [];

          setProfile(parsedProfile);
          setPermissions(parsedPerms);
          
          // Se temos cache, já liberamos o loader
          setLoading(false);
          skipLoading = true; 
          currentProfile = parsedProfile;
          
          console.log('[Auth] Perfil restaurado do cache (Instantâneo)');
          
          // Redirecionamento rápido se estiver na tela de login
          if (typeof window !== 'undefined' && (window.location.pathname === '/login' || window.location.pathname === '/auth/callback')) {
            router.replace('/');
          }

          // Se não for um carregamento forçado, podemos fazer a sincronização em background sem bloquear
          if (!force) {
            // Disparamos a sincronização mas não aguardamos aqui se já temos cache
            syncWithDatabase(u, isMasterAdmin, currentProfile);
            return;
          }
        } catch (e) {
          console.warn('[Auth] Erro ao ler cache');
        }
      }
    }

    // silentBackground = true: nunca mostrar o loader (ex: TOKEN_REFRESHED do câmera)
    if (!skipLoading && !silentBackground) setLoading(true);
    await syncWithDatabase(u, isMasterAdmin, currentProfile);
  }, [supabase, router]);

  // Função isolada para sincronização com o banco (Background ou Foreground)
  const syncWithDatabase = async (u: any, isMasterAdmin: boolean, currentProfile: Profile) => {
    let profileData = null;
    let allPerms = [];

    try {
      // Busca profile e permissões em PARALELO com Timeout de 5s para evitar travar na tela de "Carregando Acessos"
      // caso o banco esteja em pausa (cold start) ou a rede do usuário esteja instável.
      const dbPromise = Promise.all([
        supabase.from('profiles').select('id, full_name, role, avatar_url, filial_id, status, filiais(nome)').eq('id', u.id).maybeSingle(),
        supabase.from('user_module_permissions').select('modulo').eq('user_id', u.id)
      ]);

      const timeoutPromise = new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('Timeout de 5 segundos ao conectar ao banco')), 5000)
      );

      const [profileRes, permRes] = await Promise.race([dbPromise, timeoutPromise]);

      if (profileRes && !profileRes.error) profileData = profileRes.data;
      if (permRes && !permRes.error) allPerms = permRes.data || [];
    } catch (err) {
      console.warn('[Auth] Erro ou Timeout na sincronização com o Supabase. Usando fallbacks locais:', err);
    }

    // Sem o próprio perfil = resposta inválida (timeout, sem rede, ou token não renovado — o
    // supabase-js cai para a chave anônima e o banco devolve 0 linhas SEM erro). Nesse caso NÃO
    // substitui o que está guardado: antes isso virava "sem permissões" gravado no cache e o
    // usuário perdia todos os módulos até a próxima sincronização boa.
    if (!profileData && typeof window !== 'undefined') {
      try {
        const cacheProfile = localStorage.getItem(`eunaman_profile_${u.id}`);
        if (cacheProfile) {
          const p: Profile = JSON.parse(cacheProfile);
          const perms: string[] = JSON.parse(localStorage.getItem(`eunaman_perms_${u.id}`) || '[]');
          setProfile(p);
          setPermissions(perms);
          document.cookie = `x-user-role=${p.role}; path=/; max-age=300; SameSite=Lax;`;
          document.cookie = `x-user-filial=${p.filial_id || 'MATRIZ'}; path=/; max-age=300; SameSite=Lax;`;
          document.cookie = `x-user-permissions=${perms.join(',')}; path=/; max-age=300; SameSite=Lax;`;
          setLoading(false);
          return;
        }
      } catch (e) {
        console.warn('[Auth] Erro ao ler cache após falha na sincronização:', e);
      }
    }

    try {

      // 3. Determinação da Role (tabela de perfis do banco -> app_metadata do token -> user_metadata -> fallback)
      let finalRole: 'admin' | 'pcm' | 'gestao' | 'financeiro' | 'visitante' | 'mecanico' | 'motorista' | 'afiador' | 'supervisor_manutencao' =
        (profileData?.role as any) || 
        (u.app_metadata?.role as any) || 
        (u.user_metadata?.role as any) || 
        (isMasterAdmin ? 'admin' : 'visitante');

      const filialId = (profileData as any)?.filial_id || 'MATRIZ'
      const filialNome = (profileData as any)?.filiais?.nome || filialId

      const finalProfile: Profile = {
        id: u.id,
        email: u.email || '',
        full_name: profileData?.full_name || currentProfile.full_name,
        role: finalRole,
        avatar_url: profileData?.avatar_url || null,
        filial_id: filialId,
        filial_nome: filialNome,
      };

      // 4. Bloqueado/rejeitado com sessão já aberta (Cenário F): desloga na hora, mesmo
      // que o front ainda tivesse cache válido. Isso cobre quem já estava logado quando
      // um admin bloqueou — o RLS (user_is_active()) já barra qualquer dado real antes
      // disso, mas aqui tiramos a pessoa da tela de vez.
      const statusAtual = (profileData as any)?.status;
      if (statusAtual && statusAtual !== 'aprovado') {
        console.warn('[Auth] Status não aprovado detectado em sessão ativa — encerrando sessão.');
        await signOut();
        return;
      }

      // 5. Determinação das Permissões — por INDIVÍDUO (user_module_permissions), não
      // mais por cargo. Admin sempre tem acesso total, independente do que está gravado.
      const MODULOS_ADMIN = ['/dashboard','/mao-de-obra','/os','/checklist-mecanicos','/programacao-mecanica','/inspecao-frota-mec','/preventivas','/horimetro','/pneus','/backlog','/programacao-preventiva','/base-frotas','/calendario','/lavagens','/lubrificacao','/captacao','/documentos','/controladoria-frota','/checklist-frota','/controle-filtros','/controle-baterias','/custos','/insumos','/historico-exclusoes','/tentativas-acesso','/admin/usuarios'];
      const finalPerms: string[] = finalRole === 'admin'
        ? MODULOS_ADMIN
        : (allPerms as any[]).map(p => p.modulo).filter(Boolean);

      // 6. Atualiza State e Cache
      setProfile(finalProfile);
      setPermissions(finalPerms);

      if (typeof window !== 'undefined') {
        // Só grava no cache o que veio do servidor de verdade (perfil provisório fica só em memória).
        if (profileData) {
          localStorage.setItem(`eunaman_profile_${u.id}`, JSON.stringify(finalProfile));
          localStorage.setItem(`eunaman_perms_${u.id}`, JSON.stringify(finalPerms));
        }

        // Sincroniza cookies para o middleware — validade curta (era 1h) para que um
        // bloqueio/retirada de permissão feito por um admin noutra máquina valha rápido
        // aqui também, sem depender só do Realtime (ver sincronizarPermissoesRealtime).
        document.cookie = `x-user-role=${finalRole}; path=/; max-age=300; SameSite=Lax;`;
        document.cookie = `x-user-filial=${filialId}; path=/; max-age=300; SameSite=Lax;`;
        document.cookie = `x-user-permissions=${finalPerms.join(',')}; path=/; max-age=300; SameSite=Lax;`;
      }

      // 7. Redirecionamento final (se necessário)
      if (typeof window !== 'undefined' && (window.location.pathname === '/login' || window.location.pathname === '/auth/callback')) {
        router.replace('/');
      }

    } catch (err) {
      console.error('[Auth] Erro na sincronização:', err);
    } finally {
      setLoading(false);
    }
  };

  const refreshProfile = useCallback(async () => {
    if (user) {
      // Ao atualizar perfil, limpamos o cache local antes
      if (typeof window !== 'undefined') {
        localStorage.removeItem(`eunaman_profile_${user.id}`);
      }
      await fetchProfile(user, true, true);
    }
  }, [user, fetchProfile]);

  useEffect(() => {
    // Limpeza de caches obsoletos
    if (typeof window !== 'undefined') {
      const keysToRemove = ['eunaman_profile', 'supabase.auth.token', 'sb-token'];
      keysToRemove.forEach(k => localStorage.removeItem(k));
    }
  }, []);

  useEffect(() => {
    let mounted = true;

    const initAuth = async () => {
      try {
        // Timeout de segurança: sem isso, se getSession() travar (sessão corrompida,
        // storage bloqueado etc.) a tela de carregamento nunca sai do lugar — mesmo
        // raciocínio do timeout de 5s já usado em syncWithDatabase, aqui aplicado ao
        // primeiro passo da inicialização, que não tinha nenhuma proteção.
        const sessionPromise = supabase.auth.getSession();
        const timeoutPromise = new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('Timeout de 5 segundos ao obter sessão')), 5000)
        );
        const { data: { session } } = await Promise.race([sessionPromise, timeoutPromise]);

        if (!mounted) return;

        if (session?.user) {
          setUser(session.user);
          // Não aguardamos o fetchProfile aqui para permitir que a inicialização termine rápido
          // O fetchProfile já lida com o estado interno (loading/profile)
          fetchProfile(session.user, false);
        } else {
          setLoading(false);
          if (pathname !== '/login' && pathname !== '/auth/callback') {
            router.push('/login');
          }
        }
      } catch (err) {
        console.error('[Auth] Erro na inicialização:', err);
        setLoading(false);
      }
    };

    initAuth();

    const { data: { subscription } } = supabase.auth.onAuthStateChange(async (event: any, session: any) => {
      console.log(`[Auth] Evento Supabase: ${event}`, session?.user?.email);

      if (!mounted) return;

      if (event === 'SIGNED_OUT' || (event === 'INITIAL_SESSION' && !session)) {
        setUser(null);
        setProfile(null);
        setPermissions([]);
        setLoading(false);
        if (typeof window !== 'undefined') {
          localStorage.clear();
        }
        return;
      }

      if (session?.user) {
        // Se houver uma troca de usuário ou uma nova entrada, garantimos que o estado seja limpo
        const currentUser = session.user;
        
        if (event === 'SIGNED_IN') {
          console.log('[Auth] Novo login detectado, buscando perfil fresco...');
          // Só exibe loader em SIGNED_IN (login real), não em renovações de token
          setLoading(true); // Trava a UI para evitar dados antigos
          fetchProfile(currentUser, false, true); // ignoreCache = true
        } else if (event === 'TOKEN_REFRESHED') {
          // Renovação automática do token (ex: câmera no celular, volta ao foco)
          // NÃO ativar o loading aqui — causaria o PremiumLoader destruir o modal de OS aberto
          setUser(currentUser);
          // fetchProfile em background sem afetar o estado de loading (silentBackground=true)
          fetchProfile(currentUser, false, false, true);
        } else if (event === 'INITIAL_SESSION') {
          setUser(currentUser);
          fetchProfile(currentUser, false);
        }
      }
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, [supabase, router]); // Removido user daqui para evitar loops e garantir registro único do listener

  // Sincronização de permissões entre máquinas (item 5 do pedido de segurança): um admin
  // pode bloquear o usuário ou retirar um módulo em outro computador enquanto esta sessão
  // já está aberta — Realtime entrega isso na hora; a revalidação periódica abaixo é o
  // reforço pedido explicitamente para não depender só do Realtime (rede instável, aba em
  // segundo plano que perde o websocket, etc.).
  useEffect(() => {
    if (!user?.id) return;

    const channel = supabase
      .channel(`auth-sync-${user.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'user_module_permissions', filter: `user_id=eq.${user.id}` }, () => {
        console.log('[Auth] Permissões alteradas por um admin — revalidando...');
        fetchProfile(user, true, true, true);
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'profiles', filter: `id=eq.${user.id}` }, () => {
        console.log('[Auth] Perfil alterado por um admin — revalidando...');
        fetchProfile(user, true, true, true);
      })
      .subscribe();

    // Reforço: revalida mesmo sem Realtime (ex: rede instável, aba sem foco perdendo o
    // websocket) — não é tão imediato quanto o evento acima, mas garante que em até alguns
    // minutos um bloqueio/retirada de permissão feito em outra máquina sempre pega aqui.
    const interval = setInterval(() => {
      fetchProfile(user, true, true, true);
    }, 3 * 60 * 1000);

    return () => {
      supabase.removeChannel(channel);
      clearInterval(interval);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  const signOut = async () => {
    console.log('[Auth] Iniciando Logout...');
    try {
      // Limpeza forçada de tudo ANTES de qualquer outra coisa — inclusive antes da ponte
      // nativa do app Android. getInitialAuth() (acima) reconstrói o login lendo direto
      // do localStorage pra abrir rápido sem esperar o servidor; a limpeza nativa
      // (WebStorage.deleteAllData(), no Android) é assíncrona, e se a página recarregar
      // antes dela terminar de verdade, esse localStorage antigo ainda está lá e o app
      // "loga de volta" sozinho (bug relatado: logout não "pega" dentro do app). Fazendo
      // a limpeza aqui, de forma síncrona, ela já está garantida antes de qualquer reload,
      // nativo ou não.
      if (typeof window !== 'undefined') {
        localStorage.clear();
        sessionStorage.clear();

        // Limpeza explícita de TODOS os cookies de sessão/papel. Confirmado com teste
        // real contra o site em produção (Playwright, inspecionando os cookies antes/depois
        // do logout): supabase.auth.signOut() NÃO estava limpando de fato o cookie
        // sb-<project>-auth-token no navegador — ele sobrevivia intacto, e a próxima
        // página (/login), ao montar do zero, achava essa sessão "válida" via getSession(),
        // relogava o usuário sozinho e reescrevia x-user-role/x-user-filial/x-user-permissions,
        // dando a impressão de que "nada" tinha sido limpo. Por isso limpamos aqui, de forma
        // explícita e síncrona, o cookie de sessão do Supabase (pelo nome real, calculado a
        // partir do project ref) além dos cookies auxiliares de papel/filial/permissões.
        const expirePast = 'expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/;';
        const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
        const projectRef = supabaseUrl.split('.')[0].split('//')[1];
        if (projectRef) {
          const cookieBase = `sb-${projectRef}-auth-token`;
          [cookieBase, `${cookieBase}.0`, `${cookieBase}.1`, `${cookieBase}-code-verifier`].forEach(name => {
            document.cookie = `${name}=; ${expirePast}`;
          });
        }
        document.cookie = `x-user-role=; ${expirePast}`;
        document.cookie = `x-user-filial=; ${expirePast}`;
        document.cookie = `x-user-permissions=; ${expirePast}`;
      }

      setUser(null);
      setProfile(null);
      setPermissions([]);

      // Se estiver no aplicativo nativo (WebView com EunamanApp), chama o logout nativo
      // (limpa cookies/WebView por baixo) além da limpeza acima.
      if (typeof window !== 'undefined' && (window as any).EunamanApp?.logout) {
        console.log('[Auth] Ponte nativa EunamanApp encontrada. Acionando expurgo de cache nativo...');
        (window as any).EunamanApp.logout();
        return; // Retorna pois o Android cuidará do reload da URL
      }

      // Tenta deslogar no Supabase client-side
      try {
        await supabase.auth.signOut();
      } catch (e) {
        console.warn('[Auth] Erro ao deslogar no cliente:', e);
      }

      // Chama a Server Action de logout para limpar os cookies no servidor e redirecionar
      try {
        await serverLogout();
      } catch (e) {
        // Erro esperado devido ao throw de redirect da Server Action, ignoramos
      }
    } catch (err) {
      console.error('[Auth] Erro no signOut:', err);
    } finally {
      if (typeof window !== 'undefined') {
        window.location.replace('/login');
      }
    }
  };

  const updatePassword = async (password: string) => {
    const { error } = await supabase.auth.updateUser({ password })
    if (error) throw error
  }

  const isVisitante = profile?.role === 'visitante'
  const isAdmin = profile?.role?.toLowerCase().trim() === 'admin' || profile?.role?.toLowerCase().trim() === 'administrador'
  const filialId = profile?.filial_id ?? 'MATRIZ'
  const filialNome = profile?.filial_nome ?? 'MATRIZ'

  return (
    <AuthContext.Provider value={{ user, profile, loading, isVisitante, signOut, updatePassword, refreshProfile, permissions, filialId, filialNome, isAdmin }}>
      {children}
    </AuthContext.Provider>
  )
}

export const useAuth = () => {
  const context = useContext(AuthContext)
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider')
  }
  return context
}
