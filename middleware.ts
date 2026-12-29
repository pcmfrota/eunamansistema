import { NextResponse, type NextRequest } from 'next/server'
import { createServerClient, type CookieOptions } from '@supabase/ssr'

// ── Rotas públicas que não precisam de auth ────────────────────────────────────
// /api/ping é o único endpoint público (teste de conexão do modo offline). As demais rotas
// /api passam pela autenticação como qualquer página.
const PUBLIC_PATHS = ['/login', '/api/ping', '/manifest.json', '/sw.js', '/offline.html', '/privacidade']

// Rotas sempre permitidas para qualquer autenticado ativo, além do que está em
// user_module_permissions (mesma lista usada no lib/modulos.ts do lado cliente).
const ROTAS_SEMPRE_PERMITIDAS = ['/', '/perfil']

// ── Segurança ──────────────────────────────────────────────────────────────────
// Cargo, filial e permissões vêm SEMPRE do banco (profiles / user_module_permissions — a mesma
// fonte das funções de RLS is_admin_user()/user_has_module()), nunca de cookie que o navegador
// pode escrever (x-user-role, x-user-permissions) nem de user_metadata (editável pelo próprio
// usuário). Para não consultar o banco a cada navegação, o resultado fica num cookie httpOnly
// ASSINADO pelo servidor (HMAC), preso ao id do usuário e com validade curta.
const CACHE_COOKIE = 'x-auth-cache'
const CACHE_TTL_S = 300          // validade normal do cache (bloqueio de usuário vale em até 5 min)
const CACHE_GRACE_S = 3600       // só usado se o Supabase estiver fora do ar (timeout)
const COOKIE_MAX_AGE = 300

type AuthCache = { uid: string; role: string; filial: string; perms: string[]; exp: number }

const SEGREDO = process.env.AUTH_CACHE_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || ''

function b64url(bytes: Uint8Array): string {
  let s = ''
  bytes.forEach((b) => { s += String.fromCharCode(b) })
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function b64urlDecode(s: string): string {
  const pad = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)
  const bin = atob(pad)
  return decodeURIComponent(Array.from(bin, (c) => '%' + c.charCodeAt(0).toString(16).padStart(2, '0')).join(''))
}

async function assinar(texto: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(SEGREDO), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(texto))
  return b64url(new Uint8Array(sig))
}

async function gerarCache(dados: AuthCache): Promise<string | null> {
  if (!SEGREDO) return null
  const corpo = b64url(new TextEncoder().encode(JSON.stringify(dados)))
  return `${corpo}.${await assinar(corpo)}`
}

/** Lê o cache assinado; null se ausente, adulterado ou mal formado. Não checa validade. */
async function lerCache(valor: string | undefined): Promise<AuthCache | null> {
  if (!valor || !SEGREDO) return null
  const [corpo, sig] = valor.split('.')
  if (!corpo || !sig) return null
  try {
    if ((await assinar(corpo)) !== sig) return null
    const dados = JSON.parse(b64urlDecode(corpo)) as AuthCache
    if (!dados?.uid || !dados.role || typeof dados.exp !== 'number' || !Array.isArray(dados.perms)) return null
    return dados
  } catch {
    return null
  }
}

// O middleware roda em TODA navegação do app (quase todas as rotas, ver `matcher` abaixo)
// — sem isso, uma chamada ao Supabase que trava (banco lento/instável) trava a navegação
// inteira em silêncio: o usuário clica num card e nada acontece, sem nenhum erro visível
// (foi exatamente o que aconteceu durante a instabilidade do Supabase). Mesmo raciocínio
// de timeout já usado em app/login/page.tsx e components/auth-context.tsx.
function comTimeout<T>(promise: PromiseLike<T>, ms: number): Promise<T> {
  const timeout = new Promise<never>((_, reject) =>
    setTimeout(() => reject(new Error(`Timeout de ${ms}ms`)), ms)
  )
  return Promise.race([Promise.resolve(promise), timeout])
}

function irParaLogin(request: NextRequest): NextResponse {
  const url = request.nextUrl.clone()
  url.pathname = '/login'
  const r = NextResponse.redirect(url)
  r.cookies.delete('x-user-role')
  r.cookies.delete('x-user-permissions')
  r.cookies.delete(CACHE_COOKIE)
  return r
}

export async function middleware(request: NextRequest) {
  let response = NextResponse.next({
    request: { headers: request.headers },
  })

  const pathname = request.nextUrl.pathname

  if (PUBLIC_PATHS.some(p => pathname.startsWith(p))) {
    return response
  }

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        get(name: string) { return request.cookies.get(name)?.value },
        set(name: string, value: string, options: CookieOptions) {
          request.cookies.set({ name, value, ...options })
          response = NextResponse.next({ request: { headers: request.headers } })
          response.cookies.set({ name, value, ...options })
        },
        remove(name: string, options: CookieOptions) {
          request.cookies.set({ name, value: '', ...options })
          response = NextResponse.next({ request: { headers: request.headers } })
          response.cookies.set({ name, value: '', ...options })
        },
      },
    }
  )

  const agora = Math.floor(Date.now() / 1000)
  const cache = await lerCache(request.cookies.get(CACHE_COOKIE)?.value)

  // 1. Sessão (leitura local do cookie do Supabase; pode renovar o token pela rede)
  let sessUserId: string | null = null
  let sessaoTimeout = false
  try {
    const result = await comTimeout(supabase.auth.getSession(), 4000)
    sessUserId = result.data.session?.user?.id ?? null
  } catch {
    sessaoTimeout = true
  }

  let auth: AuthCache | null = null

  if (sessUserId && cache && cache.uid === sessUserId && cache.exp > agora) {
    // Caminho rápido: cache assinado válido para esta mesma sessão.
    auth = cache
  } else if (!sessUserId && sessaoTimeout && cache && cache.exp + CACHE_GRACE_S > agora) {
    // Supabase lento/instável: não derruba quem já estava autenticado há pouco.
    auth = cache
  } else if (!sessUserId) {
    if (pathname === '/login') return response
    return irParaLogin(request)
  } else {
    // Sem cache válido: valida o token no servidor de Auth (getUser) e lê cargo/permissões do banco.
    let userId: string | null = null
    let falhouPorTimeout = false
    try {
      const { data, error } = await comTimeout(supabase.auth.getUser(), 4000)
      if (!error && data.user) userId = data.user.id
    } catch {
      falhouPorTimeout = true
    }

    if (!userId) {
      if (falhouPorTimeout && cache && cache.uid === sessUserId && cache.exp + CACHE_GRACE_S > agora) {
        auth = cache
      } else {
        return irParaLogin(request)
      }
    } else {
      try {
        const [{ data: profile }, { data: perms }] = await comTimeout(
          Promise.all([
            supabase.from('profiles').select('role, filial_id, status').eq('id', userId).single(),
            supabase.from('user_module_permissions').select('modulo').eq('user_id', userId),
          ]),
          4000
        )

        // Cadastro autoservido (pendente/rejeitado) ou bloqueado não navega em rota protegida.
        if (!profile || (profile.status && profile.status !== 'aprovado')) {
          return irParaLogin(request)
        }

        let role = String(profile.role || 'visitante').toLowerCase()
        if (role === 'administrador') role = 'admin'
        auth = {
          uid: userId,
          role,
          filial: profile.filial_id || 'MATRIZ',
          perms: (perms || []).map((p: any) => p.modulo),
          exp: agora + CACHE_TTL_S,
        }
        const assinado = await gerarCache(auth)
        if (assinado) {
          response.cookies.set(CACHE_COOKIE, assinado, {
            maxAge: CACHE_TTL_S + CACHE_GRACE_S, httpOnly: true, sameSite: 'lax', path: '/', secure: process.env.NODE_ENV === 'production',
          })
        }
      } catch {
        // Banco travou: usa o último cache assinado deste usuário, se houver; senão, falha
        // fechado (visitante sem permissões — só as rotas sempre permitidas).
        auth = cache && cache.uid === userId && cache.exp + CACHE_GRACE_S > agora
          ? cache
          : { uid: userId, role: 'visitante', filial: 'MATRIZ', perms: [], exp: 0 }
      }
    }
  }

  // 2. Autenticado tentando acessar login → redireciona para home
  if (pathname.startsWith('/login')) {
    const url = request.nextUrl.clone()
    url.pathname = '/'
    return NextResponse.redirect(url)
  }

  const userRole = auth.role
  const userFilial = auth.filial
  const userPerms = auth.perms

  // 3. Autorização da rota pelas permissões individuais (admin tem acesso total)
  if (userRole !== 'admin') {
    const isPublicOrProfile = ROTAS_SEMPRE_PERMITIDAS.some(route => pathname === route || pathname.startsWith('/perfil'))

    if (!isPublicOrProfile) {
      const hasAccess = userPerms.some(allowedRoute => {
        if (allowedRoute === '/') return pathname === '/'
        return pathname.startsWith(allowedRoute)
      })

      if (!hasAccess) {
        const url = request.nextUrl.clone()
        url.pathname = '/'
        return NextResponse.redirect(url)
      }
    }
  }

  // 4. Cookies informativos usados pelas telas e server actions (NÃO valem para autorização
  // aqui no middleware — ver comentário de segurança no topo).
  if (request.cookies.get('x-user-role')?.value !== userRole) {
    response.cookies.set('x-user-role', userRole, {
      maxAge: COOKIE_MAX_AGE, httpOnly: true, sameSite: 'lax', path: '/',
    })
  }
  if (request.cookies.get('x-user-filial')?.value !== userFilial) {
    response.cookies.set('x-user-filial', userFilial, {
      maxAge: COOKIE_MAX_AGE, httpOnly: true, sameSite: 'lax', path: '/',
    })
  }
  const permsTxt = userPerms.join(',')
  if (userRole !== 'admin' && request.cookies.get('x-user-permissions')?.value !== permsTxt) {
    response.cookies.set('x-user-permissions', permsTxt, {
      maxAge: COOKIE_MAX_AGE, httpOnly: false, sameSite: 'lax', path: '/',
    })
  }

  return response
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|manifest.json|sw.js|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
}
