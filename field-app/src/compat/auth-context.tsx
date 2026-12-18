// Port de components/auth-context.tsx (app principal) pro app de campo. Mesma lógica
// de perfil/permissões/cache — só sem as partes que dependiam do Next.js/middleware:
// - process.env.NEXT_PUBLIC_* -> import.meta.env.VITE_* (convenção do Vite)
// - useRouter()/usePathname() removidos: aqui não há rotas de verdade, "mostrar login
//   ou mostrar o app" é só renderização condicional (ver App.tsx), não navegação.
// - Chamada à Server Action de logout (app/login/actions) removida: sem servidor pra
//   limpar cookie nenhum, supabase.auth.signOut() (client) já basta.
// - Sincronização de cookies pro middleware removida: não existe middleware aqui.
// - Checagem de profiles.status !== 'aprovado' ADICIONADA: no app principal isso só
//   era feito no middleware; aqui, sem servidor, precisa entrar no próprio fetchProfile.
import { createContext, useContext, useEffect, useRef, useState, useCallback, type ReactNode } from "react";
import { createClient } from "@/utils/supabase/client";
import { modulosPaths } from "@/lib/modulos";
import type { User } from "@supabase/supabase-js";

// Mesma fonte única de módulos do app principal (components/auth-context.tsx) — admin
// sempre vê tudo, e a lista nunca fica desatualizada quando um módulo é criado/removido.
const MODULOS_ADMIN = modulosPaths();

type Profile = {
  id: string;
  email: string;
  full_name: string | null;
  avatar_url: string | null;
  role: "admin" | "pcm" | "gestao" | "financeiro" | "visitante" | "mecanico" | "motorista" | "afiador" | "supervisor_manutencao";
  filial_id: string;
  filial_nome: string;
};

type AuthContextType = {
  user: User | null;
  profile: Profile | null;
  loading: boolean;
  isVisitante: boolean;
  signOut: () => Promise<void>;
  updatePassword: (newPassword: string) => Promise<void>;
  refreshProfile: () => Promise<void>;
  permissions: string[];
  filialId: string;
  filialNome: string;
  isAdmin: boolean;
};

const AuthContext = createContext<AuthContextType | undefined>(undefined);

/** Usuário da sessão do Supabase guardada no aparelho (null se não houver). */
function usuarioDaSessaoGuardada(): User | null {
  if (typeof window === "undefined") return null;
  try {
    const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL as string) || "";
    const projectRef = supabaseUrl.split(".")[0].split("//")[1];
    if (!projectRef) return null;
    const raw = localStorage.getItem(`sb-${projectRef}-auth-token`);
    if (!raw) return null;
    const s = JSON.parse(raw);
    return (s?.user as User) || (s?.currentSession?.user as User) || null;
  } catch {
    return null;
  }
}

/**
 * Encerra a sessão SÓ deste app no aparelho: sessão do Supabase e cache de perfil/permissões.
 * Não toca na fila offline, fotos não enviadas, rascunhos nem no id do aparelho (antes era
 * localStorage.clear() e, no APK, WebStorage.deleteAllData() — perdia trabalho offline).
 */
function limparSessaoLocal() {
  if (typeof window === "undefined") return;
  try {
    const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL as string) || "";
    const projectRef = supabaseUrl.split(".")[0].split("//")[1];
    const remover: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i) || "";
      if (
        (projectRef && k.startsWith(`sb-${projectRef}-`)) ||
        k.startsWith("eunaman_profile_") ||
        k.startsWith("eunaman_perms_") ||
        k === "eunaman_last_user_id" ||
        k === "field-app:last-route"
      ) remover.push(k);
    }
    remover.forEach((k) => localStorage.removeItem(k));
    sessionStorage.clear();
  } catch (e) {
    console.warn("[Auth] Erro ao limpar sessão local:", e);
  }
}

// Logout nativo (EunamanActivity.performNativeLogout) reabre o app com ?sair=1: encerra a
// sessão local aqui, antes do AuthProvider ler a sessão guardada.
if (typeof window !== "undefined" && new URLSearchParams(window.location.search).get("sair") === "1") {
  limparSessaoLocal();
  try { window.history.replaceState(null, "", window.location.pathname + window.location.hash); } catch {}
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const getInitialAuth = () => {
    if (typeof window === "undefined") return { user: null, profile: null, permissions: [] as string[], loading: true };

    try {
      const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL as string) || "";
      const projectRef = supabaseUrl.split(".")[0].split("//")[1];
      const supabaseKey = projectRef ? `sb-${projectRef}-auth-token` : null;

      let user: User | null = null;
      if (supabaseKey) {
        const sessionStr = localStorage.getItem(supabaseKey);
        if (sessionStr) {
          const session = JSON.parse(sessionStr);
          user = session.user || null;
        }
      }

      const lastId = user?.id || localStorage.getItem("eunaman_last_user_id");
      if (!lastId) return { user, profile: null, permissions: [] as string[], loading: !!user };

      const cachedProfile = localStorage.getItem(`eunaman_profile_${lastId}`);
      const cachedPerms = localStorage.getItem(`eunaman_perms_${lastId}`);

      if (cachedProfile) {
        const profile = JSON.parse(cachedProfile);
        const permissions = cachedPerms ? JSON.parse(cachedPerms) : [];
        return { user, profile, permissions, loading: false };
      }
    } catch (e) {
      console.warn("[Auth] Erro ao carregar cache inicial:", e);
    }
    return { user: null, profile: null, permissions: [] as string[], loading: true };
  };

  const initial = getInitialAuth();
  const [user, setUser] = useState<User | null>(initial.user);
  // Usuário já logado (pra distinguir login novo do aviso SIGNED_IN ao voltar pro app).
  const usuarioAtualRef = useRef<User | null>(initial.user);
  usuarioAtualRef.current = user;
  const [profile, setProfile] = useState<Profile | null>(initial.profile);
  const perfilAtualRef = useRef<Profile | null>(initial.profile);
  perfilAtualRef.current = profile;
  const [permissions, setPermissions] = useState<string[]>(initial.permissions);
  const [loading, setLoading] = useState(initial.loading);
  const supabase = createClient();

  const fetchProfile = useCallback(async (u: any, force = false, ignoreCache = false, silentBackground = false) => {
    if (!u?.id) return;
    if (typeof window !== "undefined") localStorage.setItem("eunaman_last_user_id", u.id);

    const userEmailBase = u.email?.toLowerCase().trim() || "";
    const isMasterAdmin =
      userEmailBase.includes("marcos.rocha") ||
      userEmailBase.includes("marcos.aurelio") ||
      userEmailBase.includes("marcos.aurelio.rocha") ||
      userEmailBase.includes("douglas.torres") ||
      userEmailBase.includes("jessica") ||
      userEmailBase.includes("pcmfrota") ||
      userEmailBase.includes("marcos.eunaman") ||
      userEmailBase.includes("eunaman.sistema") ||
      userEmailBase.endsWith("@eunaman.com.br");

    const tokenRole = u.app_metadata?.role || u.user_metadata?.role;
    let currentProfile: Profile = {
      id: u.id,
      email: u.email || "",
      full_name: u.user_metadata?.full_name || userEmailBase.split("@")[0] || "Usuário",
      role: (tokenRole as any) || (isMasterAdmin ? "admin" : "visitante"),
      avatar_url: u.user_metadata?.avatar_url || null,
      filial_id: "MATRIZ",
      filial_nome: "MATRIZ",
    };

    let skipLoading = false;

    if (!ignoreCache && !force) {
      const cachedProfile = typeof window !== "undefined" ? localStorage.getItem(`eunaman_profile_${u.id}`) : null;
      const cachedPerms = typeof window !== "undefined" ? localStorage.getItem(`eunaman_perms_${u.id}`) : null;

      if (cachedProfile) {
        try {
          const parsedProfile = JSON.parse(cachedProfile);
          const parsedPerms = cachedPerms ? JSON.parse(cachedPerms) : [];

          setProfile(parsedProfile);
          setPermissions(parsedPerms);
          setLoading(false);
          skipLoading = true;
          currentProfile = parsedProfile;

          if (!force) {
            syncWithDatabase(u, isMasterAdmin, currentProfile);
            return;
          }
        } catch (e) {
          console.warn("[Auth] Erro ao ler cache");
        }
      }
    }

    if (!skipLoading && !silentBackground) setLoading(true);
    await syncWithDatabase(u, isMasterAdmin, currentProfile);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supabase]);

  const syncWithDatabase = async (u: any, isMasterAdmin: boolean, currentProfile: Profile) => {
    let profileData: any = null;
    let userPerms: any[] = [];
    let consultaOk = false;

    try {
      const dbPromise = Promise.all([
        supabase.from("profiles").select("id, full_name, role, avatar_url, filial_id, status, filiais(nome)").eq("id", u.id).maybeSingle(),
        supabase.from("user_module_permissions").select("modulo").eq("user_id", u.id),
      ]);
      const timeoutPromise = new Promise<never>((_, reject) => setTimeout(() => reject(new Error("Timeout de 5 segundos ao conectar ao banco")), 5000));
      const [profileRes, permRes]: any = await Promise.race([dbPromise, timeoutPromise]);

      if (profileRes && !profileRes.error) profileData = profileRes.data;
      if (permRes && !permRes.error) userPerms = permRes.data || [];
      // O perfil do próprio usuário SEMPRE volta para quem está logado (RLS: auth.uid() = id).
      // Se não voltou, a consulta foi feita sem login válido: com sinal fraco a renovação do
      // token falha e o supabase-js manda a requisição como anônimo — o banco responde "0 linhas"
      // SEM erro. Tratar isso como resposta válida gravava permissões vazias no cache e o app
      // escondia todos os módulos (inclusive a OS em andamento) até a próxima sincronização boa.
      consultaOk = !!profileRes && !profileRes.error && !!profileRes.data && !!permRes && !permRes.error;
    } catch (err) {
      console.warn("[Auth] Erro ou Timeout na sincronização com o Supabase. Usando fallbacks locais:", err);
    }

    // Sem resposta válida do servidor (offline, sinal fraco, timeout): NÃO troca o perfil nem
    // as permissões. Antes, a falha virava "sem permissões" e isso era gravado no cache — offline,
    // o mecânico perdia todos os módulos até a internet voltar.
    if (!consultaOk) {
      let temCache = false;
      try { temCache = !!localStorage.getItem(`eunaman_profile_${u.id}`); } catch {}
      if (perfilAtualRef.current?.id === u.id || temCache) {
        if (!perfilAtualRef.current && temCache) {
          try {
            setProfile(JSON.parse(localStorage.getItem(`eunaman_profile_${u.id}`) || "null"));
            setPermissions(JSON.parse(localStorage.getItem(`eunaman_perms_${u.id}`) || "[]"));
          } catch {}
        }
        setLoading(false);
        return;
      }
      // Primeiro acesso sem cache e sem servidor: perfil provisório, só em memória (não grava).
      setProfile(currentProfile);
      setPermissions(currentProfile.role === "admin" ? MODULOS_ADMIN : []);
      setLoading(false);
      return;
    }

    // Cadastro autoservido ainda pendente/rejeitado, ou usuário bloqueado pelo admin, não
    // entra no app de campo — mesma regra que components/auth-context.tsx (app principal)
    // aplica no site.
    if (profileData?.status && profileData.status !== "aprovado") {
      console.warn("[Auth] Cadastro não aprovado/bloqueado — encerrando sessão.");
      await signOutInternal();
      return;
    }

    try {
      let finalRole: Profile["role"] =
        (profileData?.role as any) || (u.app_metadata?.role as any) || (u.user_metadata?.role as any) || (isMasterAdmin ? "admin" : "visitante");

      const filialId = (profileData as any)?.filial_id || "MATRIZ";
      const filialNome = (profileData as any)?.filiais?.nome || filialId;

      const finalProfile: Profile = {
        id: u.id,
        email: u.email || "",
        full_name: profileData?.full_name || currentProfile.full_name,
        role: finalRole,
        avatar_url: profileData?.avatar_url || null,
        filial_id: filialId,
        filial_nome: filialNome,
      };

      // Permissões por indivíduo (user_module_permissions) — mesma fonte única do app
      // principal, não mais por cargo genérico. Admin sempre vê tudo.
      const finalPerms: string[] = finalRole === "admin" ? MODULOS_ADMIN : userPerms.map((p: any) => p.modulo);

      setProfile(finalProfile);
      setPermissions(finalPerms);

      if (typeof window !== "undefined") {
        localStorage.setItem(`eunaman_profile_${u.id}`, JSON.stringify(finalProfile));
        localStorage.setItem(`eunaman_perms_${u.id}`, JSON.stringify(finalPerms));
      }
    } catch (err) {
      console.error("[Auth] Erro na sincronização:", err);
    } finally {
      setLoading(false);
    }
  };

  const refreshProfile = useCallback(async () => {
    if (user) {
      if (typeof window !== "undefined") localStorage.removeItem(`eunaman_profile_${user.id}`);
      await fetchProfile(user, true, true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, fetchProfile]);

  // ── Sincronização em tempo real de permissões/bloqueio — mesmo padrão de
  // components/auth-context.tsx (app principal): revogar um módulo ou bloquear o usuário
  // precisa valer mesmo com o app já aberto em outro aparelho, sem esperar reabrir ou o
  // token expirar (~1h). Realtime cobre o caso comum; o setInterval cobre quedas de
  // Realtime (reconexão, app em segundo plano há muito tempo) — nenhum dos dois sozinho é
  // garantia suficiente.
  useEffect(() => {
    if (!user?.id) return;

    const channel = supabase
      .channel(`auth-sync-${user.id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "user_module_permissions", filter: `user_id=eq.${user.id}` }, () => {
        fetchProfile(user, true, true, true);
      })
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "profiles", filter: `id=eq.${user.id}` }, () => {
        fetchProfile(user, true, true, true);
      })
      .subscribe();

    const interval = setInterval(() => {
      fetchProfile(user, true, true, true);
    }, 3 * 60 * 1000);

    return () => {
      supabase.removeChannel(channel);
      clearInterval(interval);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  useEffect(() => {
    if (typeof window !== "undefined") {
      ["eunaman_profile", "supabase.auth.token", "sb-token"].forEach((k) => localStorage.removeItem(k));
    }
  }, []);

  useEffect(() => {
    let mounted = true;

    const initAuth = async () => {
      try {
        const sessionPromise = supabase.auth.getSession();
        const timeoutPromise = new Promise<never>((_, reject) => setTimeout(() => reject(new Error("Timeout de 5 segundos ao obter sessão")), 5000));
        const { data: { session } }: any = await Promise.race([sessionPromise, timeoutPromise]);

        if (!mounted) return;

        if (session?.user) {
          setUser(session.user);
          fetchProfile(session.user, false);
        } else {
          setLoading(false);
        }
      } catch (err) {
        console.error("[Auth] Erro na inicialização:", err);
        setLoading(false);
      }
    };

    initAuth();

    const { data: { subscription } } = supabase.auth.onAuthStateChange(async (event: any, session: any) => {
      if (!mounted) return;

      // Sem internet com o token vencido (app parado > ~1 h), o Supabase não consegue renovar
      // e avisa INITIAL_SESSION sem sessão — mas a sessão continua guardada no aparelho (ele só
      // apaga num SIGNED_OUT de verdade, ex.: refresh token inválido). Nesse caso continua
      // logado com o usuário guardado; ao voltar a internet o token é renovado sozinho.
      if (event === "INITIAL_SESSION" && !session) {
        const guardado = usuarioDaSessaoGuardada();
        if (guardado) {
          setUser(guardado);
          // perfil e permissões do cache local (sem rede, a consulta ao banco cai no fallback)
          fetchProfile(guardado, false);
          return;
        }
      }
      if (event === "SIGNED_OUT" || (event === "INITIAL_SESSION" && !session)) {
        setUser(null);
        setProfile(null);
        setPermissions([]);
        setLoading(false);
        return;
      }

      if (session?.user) {
        const currentUser = session.user;
        if (event === "SIGNED_IN") {
          // BUG no original (components/auth-context.tsx): este branch nunca chama
          // setUser(currentUser) — lá isso é mascarado porque o login de verdade navega
          // pra outra página (remonta o AuthProvider via INITIAL_SESSION, que já seta o
          // user certo). Aqui não há navegação nenhuma, então sem este setUser a tela de
          // login some e volta em branco mesmo com o login tendo funcionado (perfil e
          // permissões chegam a ser salvos no cache, só o estado "user" nunca é setado).
          // Reportar o bug original separadamente, fora do escopo desta fase.
          // O Supabase também avisa SIGNED_IN toda vez que o app volta para a frente (ao sair da
          // câmera, da galeria ou de outro app), só por ter conferido a sessão — com a MESMA
          // pessoa já logada. Tratar isso como login novo mostrava "Carregando..." e
          // desmontava o app inteiro: o formulário recarregava do rascunho e voltava ao topo.
          // Mesmo usuário: só atualiza perfil/permissões em segundo plano, sem tela de carga.
          if (usuarioAtualRef.current?.id === currentUser.id) {
            fetchProfile(currentUser, false, false, true);
            return;
          }
          setUser(currentUser);
          setLoading(true);
          fetchProfile(currentUser, false, true);
        } else if (event === "TOKEN_REFRESHED") {
          setUser(currentUser);
          fetchProfile(currentUser, false, false, true);
        } else if (event === "INITIAL_SESSION") {
          setUser(currentUser);
          fetchProfile(currentUser, false);
        }
      }
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supabase]);

  // Fecha a sessão sem o reload pra tela de login (usado internamente quando o cadastro
  // não está aprovado) — a diferença pro signOut público é só essa, pra não forçar uma
  // navegação de URL que não existe neste app.
  const signOutInternal = async () => {
    limparSessaoLocal();
    setUser(null);
    setProfile(null);
    setPermissions([]);
    try { await supabase.auth.signOut(); } catch (e) { console.warn("[Auth] Erro ao deslogar no cliente:", e); }
  };

  const signOut = async () => {
    try {
      if (typeof window !== "undefined" && (window as any).EunamanApp?.logout) {
        (window as any).EunamanApp.logout();
        return;
      }
      await signOutInternal();
    } catch (err) {
      console.error("[Auth] Erro no signOut:", err);
    }
  };

  const updatePassword = async (password: string) => {
    const { error } = await supabase.auth.updateUser({ password });
    if (error) throw error;
  };

  const isVisitante = profile?.role === "visitante";
  const isAdmin = profile?.role?.toLowerCase().trim() === "admin";
  const filialId = profile?.filial_id ?? "MATRIZ";
  const filialNome = profile?.filial_nome ?? "MATRIZ";

  return (
    <AuthContext.Provider value={{ user, profile, loading, isVisitante, signOut, updatePassword, refreshProfile, permissions, filialId, filialNome, isAdmin }}>
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (context === undefined) throw new Error("useAuth must be used within an AuthProvider");
  return context;
};
