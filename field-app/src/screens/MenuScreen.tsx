import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { ConfirmDialog } from "../ui/primitives/ConfirmDialog";
import { contarPendenciasDoAparelho, descreverPendencias, type PendenciasAparelho } from "../lib/pendencias";
import { useAuth } from "@/components/auth-context";
import { SyncStatusCard } from "../ui/primitives/SyncStatusCard";
import { AparenciaSelector } from "../ui/primitives/ThemeControls";
import { Fuel, Truck, Circle, ListChecks, Droplets, Clock, Globe, Gauge, Wrench, ClipboardCheck, Hammer, ChevronRight, LogOut } from "lucide-react";

// 5 módulos de maior uso em campo — mesma prioridade da barra fixa (BottomNav.tsx).
const MODULOS_PRIORITARIOS: { chave: string; nome: string; icone: typeof Circle; cor: string }[] = [
  { chave: "backlog", nome: "Backlog", icone: ListChecks, cor: "text-indigo-500 bg-indigo-500/10" },
  { chave: "pneus", nome: "Boletim de Pneus", icone: Circle, cor: "text-red-500 bg-red-500/10" },
  { chave: "os", nome: "Ordens de Serviço", icone: Hammer, cor: "text-sky-500 bg-sky-500/10" },
  { chave: "checklist-mecanicos", nome: "Checklist Mecânico", icone: ClipboardCheck, cor: "text-rose-500 bg-rose-500/10" },
  { chave: "captacao", nome: "Captação de Água", icone: Droplets, cor: "text-blue-500 bg-blue-500/10" },
];

// Demais módulos — mesma função, só não ficam na barra fixa nem no topo do Início por
// serem de uso menos frequente em campo.
const OUTROS_MODULOS: { chave: string; nome: string; icone: typeof Circle; cor: string }[] = [
  { chave: "inspecao-frota-mec", nome: "Inspeção de Frota MEC", icone: ClipboardCheck, cor: "text-emerald-500 bg-emerald-500/10" },
  { chave: "mao-de-obra", nome: "Mão de Obra", icone: Clock, cor: "text-violet-500 bg-violet-500/10" },
  { chave: "lavagens", nome: "Lavagens", icone: Droplets, cor: "text-cyan-500 bg-cyan-500/10" },
  { chave: "preventivas", nome: "Preventivas", icone: Gauge, cor: "text-orange-500 bg-orange-500/10" },
  { chave: "lubrificacao", nome: "Lubrificação", icone: Wrench, cor: "text-lime-500 bg-lime-500/10" },
  { chave: "insumos", nome: "Insumos", icone: Fuel, cor: "text-amber-500 bg-amber-500/10" },
  { chave: "equipamentos", nome: "Equipamentos (teste)", icone: Truck, cor: "text-zinc-400 bg-zinc-500/10" },
];

// Ponte JS nativa (android-apk/.../EunamanActivity.java, EunamanJsBridge.openLiveSite())
// — mesma convenção de chamada já usada em components/main-layout.tsx.
function abrirModulosDeEscritorio() {
  if (typeof window !== "undefined" && (window as any).EunamanApp?.openLiveSite) {
    (window as any).EunamanApp.openLiveSite();
  } else {
    alert("Módulos de escritório disponíveis apenas no aplicativo instalado.");
  }
}

export function MenuScreen() {
  const navigate = useNavigate();
  const { user, profile, signOut, permissions, isAdmin } = useAuth();
  // Sair com trabalho ainda não enviado: bloqueia (envio pendente) ou pede confirmação (só falhas).
  const [pendSaida, setPendSaida] = useState<PendenciasAparelho | null>(null);
  const [verificandoSaida, setVerificandoSaida] = useState(false);
  const pedirSaida = async () => {
    if (verificandoSaida) return;
    setVerificandoSaida(true);
    try {
      const p = await contarPendenciasDoAparelho(user?.id || profile?.id);
      if (p.total === 0) { await signOut(); return; }
      setPendSaida(p);
    } finally {
      setVerificandoSaida(false);
    }
  };
  const bloqueiaSaida = !!pendSaida && pendSaida.fila + pendSaida.fotos + pendSaida.rascunhos > 0;

  // Camada 1: só mostra o que o usuário realmente tem permissão de abrir — "equipamentos"
  // é uma tela de teste/dev sem entrada em user_module_permissions, por isso fica de fora
  // dessa checagem (sempre visível, como já era antes desta mudança).
  const autorizado = (chave: string) => isAdmin || chave === "equipamentos" || permissions.includes(`/${chave}`);
  const prioritarios = MODULOS_PRIORITARIOS.filter((m) => autorizado(m.chave));
  const outros = OUTROS_MODULOS.filter((m) => autorizado(m.chave));

  // Saudação: primeiro nome + data de hoje.
  const nomeCompleto = (profile?.full_name || profile?.email || "").trim();
  const primeiroNome = nomeCompleto.split(/[\s@]/)[0] || "";
  const nomeExibido = primeiroNome ? primeiroNome.charAt(0).toUpperCase() + primeiroNome.slice(1).toLowerCase() : "";
  const iniciais = nomeCompleto
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p: string) => p.charAt(0).toUpperCase())
    .join("") || "E";
  const agora = new Date();
  const h = agora.getHours();
  const saudacao = h < 12 ? "Bom dia" : h < 18 ? "Boa tarde" : "Boa noite";
  const dataHoje = agora.toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" });

  return (
    <div className="p-5 space-y-6">
      {/* Saudação */}
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={() => navigate("/perfil")}
          aria-label="Meu perfil"
          className="h-11 w-11 shrink-0 rounded-full overflow-hidden bg-[color:var(--brand-solid)] text-white text-sm font-black flex items-center justify-center shadow-sm active:scale-95 transition-transform"
        >
          {profile?.avatar_url ? (
            <img src={profile.avatar_url} alt="" className="h-full w-full object-cover" />
          ) : (
            iniciais
          )}
        </button>
        <button type="button" onClick={() => navigate("/perfil")} className="min-w-0 flex-1 text-left">
          <p className="text-[11px] font-semibold text-zinc-500 first-letter:uppercase truncate">{dataHoje}</p>
          <p className="text-base font-black text-zinc-50 truncate">
            {saudacao}{nomeExibido ? `, ${nomeExibido}` : ""}
          </p>
        </button>
        <button
          onClick={() => void pedirSaida()}
          disabled={verificandoSaida}
          aria-label="Sair"
          className="flex items-center gap-1.5 px-3 rounded-xl border border-zinc-800 bg-zinc-900 text-xs font-bold text-zinc-400 active:bg-zinc-800 shrink-0"
          style={{ minHeight: "var(--tap-min)" }}
        >
          <LogOut size={15} />
          Sair
        </button>
      </div>

      <SyncStatusCard />

      {/* Acesso rápido: os módulos de campo mais usados */}
      {prioritarios.length > 0 && (
        <section>
          <h2 className="text-[11px] font-black uppercase tracking-widest text-zinc-500 mb-2.5 ml-1">Acesso rápido</h2>
          <div className="grid grid-cols-2 gap-2.5">
            {prioritarios.map((m, idx) => {
              const Icone = m.icone;
              // Número ímpar de módulos: o último ocupa a linha inteira.
              const largo = idx === prioritarios.length - 1 && prioritarios.length % 2 === 1;
              return (
                <button
                  key={m.chave}
                  onClick={() => navigate(`/${m.chave}`)}
                  className={`flex ${largo ? "col-span-2 flex-row items-center" : "flex-col items-start"} gap-3 p-4 bg-zinc-900 border border-zinc-800 rounded-2xl text-left active:scale-[0.98] transition-transform`}
                  style={{ minHeight: largo ? "var(--tap-min)" : 104 }}
                >
                  <div className="h-10 w-10 shrink-0 rounded-xl bg-[color:var(--brand-soft)] text-[color:var(--brand)] flex items-center justify-center">
                    <Icone size={20} />
                  </div>
                  <span className="font-bold text-sm leading-tight text-zinc-50">{m.nome}</span>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Demais módulos em lista */}
      <section>
        <h2 className="text-[11px] font-black uppercase tracking-widest text-zinc-500 mb-2.5 ml-1">Outros módulos</h2>
        <div className="rounded-2xl border border-zinc-800 bg-zinc-900 overflow-hidden divide-y divide-zinc-800">
          {outros.map((m) => {
            const Icone = m.icone;
            return (
              <button
                key={m.chave}
                onClick={() => navigate(`/${m.chave}`)}
                className="w-full flex items-center gap-3 px-4 py-3 text-left active:bg-zinc-800"
                style={{ minHeight: "var(--tap-min)" }}
              >
                <div className="h-8 w-8 shrink-0 rounded-lg bg-[color:var(--brand-soft)] text-[color:var(--brand)] flex items-center justify-center">
                  <Icone size={16} />
                </div>
                <span className="flex-1 font-semibold text-sm text-zinc-100">{m.nome}</span>
                <ChevronRight size={16} className="text-zinc-600 shrink-0" />
              </button>
            );
          })}
          <button
            onClick={abrirModulosDeEscritorio}
            className="w-full flex items-center gap-3 px-4 py-3 text-left active:bg-zinc-800"
            style={{ minHeight: "var(--tap-min)" }}
          >
            <div className="h-8 w-8 shrink-0 rounded-lg bg-[color:var(--brand-soft)] text-[color:var(--brand)] flex items-center justify-center">
              <Globe size={16} />
            </div>
            <span className="flex-1 font-semibold text-sm text-zinc-100">Módulos de Escritório</span>
            <ChevronRight size={16} className="text-zinc-600 shrink-0" />
          </button>
        </div>
      </section>

      <AparenciaSelector />

      <ConfirmDialog
        open={!!pendSaida}
        onClose={() => setPendSaida(null)}
        onConfirm={() => { if (bloqueiaSaida) navigate("/sincronizacao"); else void signOut(); }}
        title={bloqueiaSaida ? "Ainda há dados não enviados" : "Sair com envios com falha?"}
        description={
          pendSaida
            ? bloqueiaSaida
              ? `Neste aparelho: ${descreverPendencias(pendSaida)}. Conecte-se à internet e aguarde a sincronização terminar antes de sair da conta, para não deixar trabalho pendente.`
              : `Neste aparelho: ${descreverPendencias(pendSaida)}. Eles continuam guardados no aparelho e podem ser corrigidos na Central de sincronização. Deseja sair mesmo assim?`
            : ""
        }
        confirmLabel={bloqueiaSaida ? "Abrir sincronização" : "Sair mesmo assim"}
        cancelLabel="Cancelar"
        destructive={!bloqueiaSaida}
      />

      <p className="pb-2 text-center text-[10px] font-bold uppercase tracking-[0.25em] text-zinc-600">
        EUNAMAN · Forest Support Expert
      </p>
    </div>
  );
}
