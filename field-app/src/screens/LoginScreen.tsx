import { useState } from "react";
import { Mail, KeyRound, Eye, EyeOff, Loader2, ArrowRight, ShieldCheck, CloudOff, AlertCircle } from "lucide-react";
import { createClient } from "@/utils/supabase/client";

// Login direto contra o Supabase (sem Server Action) — o AuthProvider real
// (@/components/auth-context, portado de components/auth-context.tsx) já escuta
// onAuthStateChange e assume sozinho assim que o login aqui der certo.
export function LoginScreen() {
  const [email, setEmail] = useState("");
  const [senha, setSenha] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [verSenha, setVerSenha] = useState(false);

  const h = new Date().getHours();
  const saudacao = h < 12 ? "Bom dia" : h < 18 ? "Boa tarde" : "Boa noite";

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErro(null);
    setEnviando(true);
    try {
      const supabase = createClient();
      const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password: senha });
      if (error) setErro(error.message);
    } finally {
      setEnviando(false);
    }
  }

  return (
    <div className="relative min-h-screen w-full bg-[#03120a]">
      {/* Topo da marca: floresta + engrenagem + SISTEMA EUNAMAN */}
      <section className="relative overflow-hidden px-6 pb-24 pt-[calc(var(--safe-top,0px)+2.5rem)]">
        <div className="absolute inset-0">
          <img src="./bg-eunaman.png" alt="" aria-hidden className="h-full w-full object-cover" onError={(e) => { (e.target as HTMLImageElement).style.display = "none"; }} />
          <div className="absolute inset-0 bg-gradient-to-br from-[#03120a]/95 via-[#063a1c]/85 to-[#0b5a2a]/70" />
        </div>
        <GearMark className="pointer-events-none absolute -right-24 -top-16 h-80 w-80 text-[#4ade60]/[0.08] motion-safe:animate-[spin_90s_linear_infinite]" />

        <div className="relative z-10 flex items-center gap-3.5">
          <img src="./logo-eunaman-icone.png" alt="EUNAMAN" className="h-14 w-14 rounded-2xl shadow-[0_0_32px_rgba(34,197,94,0.35)] ring-1 ring-white/20" />
          <div className="leading-tight">
            <p className="text-[10px] font-bold uppercase tracking-[0.28em] text-[#86e397]">Forest Support Expert</p>
            <p className="text-xs font-semibold text-white/70">EUNAMAN Campo</p>
          </div>
        </div>

        <div className="relative z-10 mt-8">
          <p className="mb-3 inline-flex items-center gap-2 rounded-full border border-[#4ade60]/30 bg-[#4ade60]/10 px-3 py-1 text-[10px] font-bold uppercase tracking-widest text-[#bff0c6]">
            <span className="h-1.5 w-1.5 rounded-full bg-[#4ade60] motion-safe:animate-pulse" />
            {saudacao}, bem-vindo
          </p>
          <h1 className="text-4xl font-black tracking-tight text-white">
            SISTEMA
            <span className="block bg-gradient-to-r from-[#86e397] via-[#4ade60] to-[#bef264] bg-clip-text text-transparent">EUNAMAN</span>
          </h1>
          <p className="mt-3 max-w-sm text-sm leading-relaxed text-white/75">
            Manutenção da frota na palma da mão, do pátio à frente de trabalho.
          </p>
        </div>
      </section>

      {/* Cartão de acesso */}
      <section className="relative -mt-16 px-4 pb-10">
        {/* Cartão sempre claro: fixa as cores dos campos (o CSS global segue o tema escuro do aparelho). */}
        <form
          onSubmit={handleSubmit}
          className="mx-auto w-full max-w-sm rounded-3xl bg-white p-6 shadow-2xl shadow-black/30"
          style={{ ["--bg-input" as any]: "#fafafa", ["--text-primary" as any]: "#18181b", ["--border-input" as any]: "#d4d4d8", ["--text-placeholder" as any]: "#a1a1aa" }}
        >
          <div className="mb-5 flex justify-center">
            <img src="./logo-eunaman-oficial.jpg" alt="EUNAMAN Forest Support Expert" className="h-auto w-full max-w-[260px]" />
          </div>

          <div className="mb-5 text-center">
            <h2 className="text-xl font-black text-[#18181b]">Bem-vindo</h2>
            <p className="mt-1 text-xs text-[#71717a]">Entre com seu e-mail e senha para acessar o sistema.</p>
          </div>

          {erro && (
            <div className="mb-4 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-600">
              <AlertCircle size={15} className="mt-0.5 shrink-0" />
              <span className="text-red-600">{erro}</span>
            </div>
          )}

          <div className="space-y-4">
            <div>
              <label className="mb-1.5 block text-[10px] font-black uppercase tracking-wider text-[#52525b]">E-mail</label>
              <div className="relative">
                <Mail size={18} className="absolute left-3.5 top-3.5 text-[#a1a1aa]" />
                <input
                  type="email" value={email} onChange={(e) => setEmail(e.target.value)} required
                  autoComplete="email" inputMode="email" placeholder="voce@eunaman.com.br"
                  className="w-full rounded-xl border border-[#d4d4d8] bg-[#fafafa] py-3 pl-11 pr-3 text-sm text-[#18181b] placeholder-[#a1a1aa] outline-none transition focus:border-[#0f8a32] focus:bg-white focus:ring-4 focus:ring-[#0f8a32]/15"
                />
              </div>
            </div>
            <div>
              <label className="mb-1.5 block text-[10px] font-black uppercase tracking-wider text-[#52525b]">Senha</label>
              <div className="relative">
                <KeyRound size={18} className="absolute left-3.5 top-3.5 text-[#a1a1aa]" />
                <input
                  type={verSenha ? "text" : "password"} value={senha} onChange={(e) => setSenha(e.target.value)} required
                  autoComplete="current-password" placeholder="••••••••"
                  className="w-full rounded-xl border border-[#d4d4d8] bg-[#fafafa] py-3 pl-11 pr-11 text-sm text-[#18181b] placeholder-[#a1a1aa] outline-none transition focus:border-[#0f8a32] focus:bg-white focus:ring-4 focus:ring-[#0f8a32]/15"
                />
                <button
                  type="button" tabIndex={-1} onClick={() => setVerSenha((v) => !v)}
                  aria-label={verSenha ? "Ocultar senha" : "Mostrar senha"}
                  className="absolute right-3 top-3 text-[#a1a1aa]"
                >
                  {verSenha ? <EyeOff size={20} /> : <Eye size={20} />}
                </button>
              </div>
            </div>
          </div>

          <button
            type="submit" disabled={enviando}
            className="mt-6 flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#0b7a2b] via-[#12962f] to-[#0f8a32] py-3.5 text-sm font-bold text-white shadow-lg shadow-[#04401a]/30 active:brightness-95 disabled:opacity-70"
          >
            {enviando ? (
              <><Loader2 size={16} className="animate-spin" /><span className="text-white">Entrando...</span></>
            ) : (
              <><span className="text-white">Entrar no Sistema</span><ArrowRight size={16} /></>
            )}
          </button>

          <p className="mt-5 flex items-start gap-2 rounded-xl bg-[#0f8a32]/[0.07] p-3 text-[11px] leading-snug text-[#52525b]">
            <CloudOff size={14} className="mt-0.5 shrink-0 text-[#0f8a32]" />
            <span className="text-[#52525b]">Faça login online pelo menos uma vez. Depois disso o app funciona offline o dia inteiro.</span>
          </p>
        </form>

        <p className="mt-5 flex items-center justify-center gap-1.5 text-center text-[11px] text-white/40">
          <ShieldCheck size={13} className="text-[#4ade60]" />
          <span className="text-white/40">Área restrita. O acesso não autorizado é proibido.</span>
        </p>
      </section>
    </div>
  );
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
