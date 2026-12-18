import { useEffect, useRef, useState } from "react";
import { useAuth } from "@/components/auth-context";
import { useOffline } from "@/components/offline-provider";
import { createClient } from "@/utils/supabase/client";
import { useNativeCamera } from "../lib/nativeCamera";
import { useToast } from "../ui/primitives/Toast";
import { Camera, ImageIcon, Loader2, Save, KeyRound, Eye, EyeOff, Mail, Shield, Building2, WifiOff } from "lucide-react";
import { FotoPerfil } from "../ui/primitives/FotoPerfil";

// Perfil do usuário no app de campo — mesma fonte de dados da página /perfil do site
// (profiles.full_name / profiles.avatar_url, bucket "avatars", auth.updateUser para senha).
// Tudo aqui exige internet: são alterações da conta, não registros de campo, então não
// entram na fila offline (evita, por ex., trocar a senha "pela metade" sem conexão).
// Cargo e filial são só leitura: quem define é o administrador (o banco também impede
// via trigger prevent_self_role_escalation).

const CHAVE_FOTO = "eunaman_perfil_foto_campo";
const TAMANHO_AVATAR = 512;

function iniciaisDe(nome: string) {
  return (
    nome
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p.charAt(0).toUpperCase())
      .join("") || "E"
  );
}

// Recorte quadrado central em 512px — foto de perfil não precisa de mais que isso e o
// envio fica leve mesmo com sinal fraco em campo.
function recortarAvatar(dataUrl: string): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const lado = Math.min(img.width, img.height);
      const sx = (img.width - lado) / 2;
      const sy = (img.height - lado) / 2;
      const canvas = document.createElement("canvas");
      canvas.width = TAMANHO_AVATAR;
      canvas.height = TAMANHO_AVATAR;
      const ctx = canvas.getContext("2d");
      if (!ctx) return reject(new Error("Não foi possível processar a imagem."));
      ctx.drawImage(img, sx, sy, lado, lado, 0, 0, TAMANHO_AVATAR, TAMANHO_AVATAR);
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Não foi possível processar a imagem."))), "image/jpeg", 0.85);
    };
    img.onerror = () => reject(new Error("Imagem inválida."));
    img.src = dataUrl;
  });
}

function lerArquivo(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error("Não foi possível ler a imagem."));
    r.readAsDataURL(file);
  });
}

function traduzirErroSenha(msg: string) {
  const m = msg.toLowerCase();
  if (m.includes("different from the old")) return "A nova senha precisa ser diferente da atual.";
  if (m.includes("at least") || m.includes("characters")) return "A senha não atende ao tamanho mínimo exigido.";
  if (m.includes("weak")) return "Senha muito fraca. Use letras e números.";
  if (m.includes("network") || m.includes("fetch")) return "Falha de conexão. Tente novamente.";
  return msg;
}

const CAMPO =
  "w-full rounded-xl border border-zinc-800 bg-zinc-900 px-3.5 text-sm font-medium text-zinc-50 outline-none focus:border-[color:var(--brand)]";

function CampoSenha({ valor, onChange, placeholder, autoComplete }: { valor: string; onChange: (v: string) => void; placeholder: string; autoComplete: string }) {
  const [ver, setVer] = useState(false);
  return (
    <div className="relative">
      <input
        type={ver ? "text" : "password"}
        value={valor}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        autoComplete={autoComplete}
        className={`${CAMPO} pr-11`}
        style={{ minHeight: "var(--tap-min)" }}
      />
      <button
        type="button"
        onClick={() => setVer((v) => !v)}
        aria-label={ver ? "Ocultar senha" : "Mostrar senha"}
        className="absolute right-1 top-1/2 -translate-y-1/2 h-9 w-9 flex items-center justify-center text-zinc-500"
      >
        {ver ? <EyeOff size={17} /> : <Eye size={17} />}
      </button>
    </div>
  );
}

export function PerfilScreen() {
  const { user, profile, refreshProfile, updatePassword } = useAuth();
  const { isOnline } = useOffline();
  const toast = useToast();
  const supabase = createClient();
  const arquivoRef = useRef<HTMLInputElement>(null);

  const [nome, setNome] = useState("");
  const [salvandoNome, setSalvandoNome] = useState(false);
  const [enviandoFoto, setEnviandoFoto] = useState(false);
  const [avatarLocal, setAvatarLocal] = useState<string | null>(null);

  const [senhaAtual, setSenhaAtual] = useState("");
  const [novaSenha, setNovaSenha] = useState("");
  const [confirmaSenha, setConfirmaSenha] = useState("");
  const [salvandoSenha, setSalvandoSenha] = useState(false);

  useEffect(() => {
    setNome(profile?.full_name || "");
  }, [profile?.full_name]);

  const nomeOriginal = (profile?.full_name || "").trim();
  const nomeLimpo = nome.replace(/\s+/g, " ").trim();
  const nomeMudou = nomeLimpo !== nomeOriginal;
  const avatar = avatarLocal || profile?.avatar_url || null;

  const enviarFoto = async (dataUrl: string) => {
    if (!user) return;
    if (!isOnline) {
      toast.show("Sem internet. Conecte-se para trocar a foto.", "error");
      return;
    }
    setEnviandoFoto(true);
    try {
      const blob = await recortarAvatar(dataUrl);
      const caminho = `${user.id}/${Date.now()}.jpg`;
      const { error: erroUpload } = await supabase.storage.from("avatars").upload(caminho, blob, { contentType: "image/jpeg", upsert: false });
      if (erroUpload) throw erroUpload;
      const { data } = supabase.storage.from("avatars").getPublicUrl(caminho);
      const url = data.publicUrl;
      const { error } = await supabase.from("profiles").update({ avatar_url: url, updated_at: new Date().toISOString() }).eq("id", user.id);
      if (error) throw error;
      setAvatarLocal(url);
      await refreshProfile();
      toast.show("Foto atualizada.", "success");
    } catch (e: any) {
      toast.show(e?.message || "Não foi possível enviar a foto.", "error");
    } finally {
      setEnviandoFoto(false);
    }
  };

  const enviarFotoRef = useRef(enviarFoto);
  enviarFotoRef.current = enviarFoto;
  const { openCamera, openGallery } = useNativeCamera(CHAVE_FOTO, (_campo, dataUrl) => {
    enviarFotoRef.current(dataUrl);
  });

  const escolherFoto = (galeria: boolean) => {
    if (!isOnline) {
      toast.show("Sem internet. Conecte-se para trocar a foto.", "error");
      return;
    }
    const semNativo = () => arquivoRef.current?.click();
    if (galeria) openGallery("avatar", semNativo);
    else openCamera("avatar", semNativo);
  };

  const salvarNome = async () => {
    if (!user) return;
    if (nomeLimpo.length < 3) {
      toast.show("Informe o nome completo.", "error");
      return;
    }
    if (nomeLimpo.length > 80) {
      toast.show("Nome muito longo (máximo 80 caracteres).", "error");
      return;
    }
    if (!isOnline) {
      toast.show("Sem internet. Conecte-se para alterar o nome.", "error");
      return;
    }
    setSalvandoNome(true);
    try {
      const { error } = await supabase.from("profiles").update({ full_name: nomeLimpo, updated_at: new Date().toISOString() }).eq("id", user.id);
      if (error) throw error;
      // Mantém o metadata do Auth igual ao perfil (mesmo cuidado da página /perfil do site).
      await supabase.auth.updateUser({ data: { full_name: nomeLimpo } });
      await refreshProfile();
      toast.show("Nome atualizado.", "success");
    } catch (e: any) {
      toast.show(e?.message || "Não foi possível salvar o nome.", "error");
    } finally {
      setSalvandoNome(false);
    }
  };

  const salvarSenha = async () => {
    if (!user?.email) return;
    if (!senhaAtual) {
      toast.show("Informe a senha atual.", "error");
      return;
    }
    if (novaSenha.length < 6) {
      toast.show("A nova senha deve ter pelo menos 6 caracteres.", "error");
      return;
    }
    if (novaSenha !== confirmaSenha) {
      toast.show("A confirmação não confere com a nova senha.", "error");
      return;
    }
    if (!isOnline) {
      toast.show("Sem internet. Conecte-se para alterar a senha.", "error");
      return;
    }
    setSalvandoSenha(true);
    try {
      // Confere a senha atual antes de trocar: impede que alguém com o celular
      // desbloqueado e o app aberto troque a senha da conta.
      const { error: erroAtual } = await supabase.auth.signInWithPassword({ email: user.email, password: senhaAtual });
      if (erroAtual) {
        toast.show("Senha atual incorreta.", "error");
        return;
      }
      await updatePassword(novaSenha);
      setSenhaAtual("");
      setNovaSenha("");
      setConfirmaSenha("");
      toast.show("Senha alterada. Use a nova senha no próximo login.", "success", 5000);
    } catch (e: any) {
      toast.show(traduzirErroSenha(e?.message || "Não foi possível alterar a senha."), "error");
    } finally {
      setSalvandoSenha(false);
    }
  };

  const papel = (profile?.role || "visitante").toString();
  const papelExibido = papel.charAt(0).toUpperCase() + papel.slice(1);

  return (
    <div className="p-5 space-y-5">
      {!isOnline && (
        <div className="flex items-center gap-2.5 rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs font-semibold text-amber-500">
          <WifiOff size={16} className="shrink-0" />
          Sem internet. Alterações do perfil só podem ser feitas conectado.
        </div>
      )}

      {/* Foto e identificação */}
      <section className="rounded-2xl border border-zinc-800 bg-zinc-900 p-5 flex flex-col items-center text-center">
        <div className="relative">
          <div className="h-28 w-28 rounded-full overflow-hidden bg-[color:var(--brand-solid)] flex items-center justify-center ring-4 ring-[color:var(--brand-soft)]">
            <FotoPerfil
              url={avatar}
              alt="Foto de perfil"
              className="h-full w-full object-cover"
              fallback={<span className="text-3xl font-black text-white">{iniciaisDe(nomeOriginal || profile?.email || "")}</span>}
            />
            {enviandoFoto && (
              <div className="absolute inset-0 rounded-full bg-black/50 flex items-center justify-center">
                <Loader2 size={28} className="animate-spin text-white" />
              </div>
            )}
          </div>
        </div>
        <p className="mt-3 text-base font-black text-zinc-50 break-words">{nomeOriginal || "Sem nome"}</p>
        <p className="text-xs font-semibold text-zinc-500">{papelExibido}</p>

        <div className="mt-4 grid grid-cols-2 gap-2 w-full">
          <button
            type="button"
            onClick={() => escolherFoto(false)}
            disabled={enviandoFoto}
            className="flex items-center justify-center gap-2 rounded-xl bg-[color:var(--brand-solid)] text-white text-sm font-bold disabled:opacity-50 active:scale-[0.98]"
            style={{ minHeight: "var(--tap-min)" }}
          >
            <Camera size={16} /> Tirar foto
          </button>
          <button
            type="button"
            onClick={() => escolherFoto(true)}
            disabled={enviandoFoto}
            className="flex items-center justify-center gap-2 rounded-xl border border-zinc-800 bg-zinc-950 text-zinc-100 text-sm font-bold disabled:opacity-50 active:bg-zinc-800"
            style={{ minHeight: "var(--tap-min)" }}
          >
            <ImageIcon size={16} /> Galeria
          </button>
        </div>
        <input
          ref={arquivoRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (!file) return;
            try {
              enviarFoto(await lerArquivo(file));
            } catch (err: any) {
              toast.show(err?.message || "Não foi possível ler a imagem.", "error");
            }
          }}
        />
      </section>

      {/* Dados pessoais */}
      <section>
        <h2 className="text-[11px] font-black uppercase tracking-widest text-zinc-500 mb-2.5 ml-1">Dados pessoais</h2>
        <div className="rounded-2xl border border-zinc-800 bg-zinc-900 p-4 space-y-4">
          <div className="space-y-1.5">
            <label className="text-xs font-bold text-zinc-400 ml-0.5">Nome completo</label>
            <input
              type="text"
              value={nome}
              onChange={(e) => setNome(e.target.value)}
              placeholder="Seu nome completo"
              autoComplete="name"
              maxLength={80}
              className={CAMPO}
              style={{ minHeight: "var(--tap-min)" }}
            />
            <p className="text-[11px] leading-snug text-zinc-500 ml-0.5">
              Use o mesmo nome do cadastro de colaboradores. Ele identifica suas fichas e apontamentos.
            </p>
          </div>
          <button
            type="button"
            onClick={salvarNome}
            disabled={!nomeMudou || salvandoNome}
            className="w-full flex items-center justify-center gap-2 rounded-xl bg-[color:var(--brand-solid)] text-white text-sm font-bold disabled:opacity-40 active:scale-[0.98]"
            style={{ minHeight: "var(--tap-min)" }}
          >
            {salvandoNome ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}
            Salvar nome
          </button>

          <div className="divide-y divide-zinc-800 rounded-xl border border-zinc-800 overflow-hidden">
            <div className="flex items-center gap-3 px-3.5 py-3">
              <Mail size={16} className="text-zinc-500 shrink-0" />
              <div className="min-w-0">
                <p className="text-[11px] font-semibold text-zinc-500">E-mail de acesso</p>
                <p className="text-sm font-semibold text-zinc-100 truncate">{user?.email || "-"}</p>
              </div>
            </div>
            <div className="flex items-center gap-3 px-3.5 py-3">
              <Shield size={16} className="text-zinc-500 shrink-0" />
              <div className="min-w-0">
                <p className="text-[11px] font-semibold text-zinc-500">Cargo / nível de acesso</p>
                <p className="text-sm font-semibold text-zinc-100">{papelExibido}</p>
              </div>
            </div>
            <div className="flex items-center gap-3 px-3.5 py-3">
              <Building2 size={16} className="text-zinc-500 shrink-0" />
              <div className="min-w-0">
                <p className="text-[11px] font-semibold text-zinc-500">Filial</p>
                <p className="text-sm font-semibold text-zinc-100">{profile?.filial_nome || "MATRIZ"}</p>
              </div>
            </div>
          </div>
          <p className="text-[11px] leading-snug text-zinc-500 ml-0.5">E-mail, cargo e filial são definidos pelo administrador do sistema.</p>
        </div>
      </section>

      {/* Senha */}
      <section>
        <h2 className="text-[11px] font-black uppercase tracking-widest text-zinc-500 mb-2.5 ml-1">Alterar senha</h2>
        <div className="rounded-2xl border border-zinc-800 bg-zinc-900 p-4 space-y-3">
          <div className="space-y-1.5">
            <label className="text-xs font-bold text-zinc-400 ml-0.5">Senha atual</label>
            <CampoSenha valor={senhaAtual} onChange={setSenhaAtual} placeholder="Digite a senha atual" autoComplete="current-password" />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-bold text-zinc-400 ml-0.5">Nova senha</label>
            <CampoSenha valor={novaSenha} onChange={setNovaSenha} placeholder="Mínimo 6 caracteres" autoComplete="new-password" />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-bold text-zinc-400 ml-0.5">Confirmar nova senha</label>
            <CampoSenha valor={confirmaSenha} onChange={setConfirmaSenha} placeholder="Repita a nova senha" autoComplete="new-password" />
          </div>
          <button
            type="button"
            onClick={salvarSenha}
            disabled={salvandoSenha || !senhaAtual || !novaSenha || !confirmaSenha}
            className="w-full flex items-center justify-center gap-2 rounded-xl bg-[color:var(--brand-solid)] text-white text-sm font-bold disabled:opacity-40 active:scale-[0.98]"
            style={{ minHeight: "var(--tap-min)" }}
          >
            {salvandoSenha ? <Loader2 size={16} className="animate-spin" /> : <KeyRound size={16} />}
            Alterar senha
          </button>
        </div>
      </section>
    </div>
  );
}
