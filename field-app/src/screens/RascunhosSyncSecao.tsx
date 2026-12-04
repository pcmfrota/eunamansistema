import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { AlertTriangle, CheckCircle2, ChevronRight, FileClock, Image as ImageIcon, Loader2, RotateCcw, Trash2, UploadCloud } from "lucide-react";
import { useAuth } from "@/components/auth-context";
import { useOffline } from "@/components/offline-provider";
import {
  useListaRascunhosSync,
  listarLixeira,
  recuperarDaLixeira,
  sincronizarRascunhosAgora,
  type ItemLixeira,
  type ItemRascunhoSync,
} from "@/lib/rascunhos";
import { cn } from "@/lib/utils";
import { useToast } from "../ui/primitives/Toast";

// Seção da central de sincronização: rascunhos em preenchimento (texto + fotos), situação de
// cada um (no aparelho / enviando / sincronizado / conflito) e a lixeira de rascunhos.

const MODULOS: Record<string, { nome: string; rota: string; ponteiro?: string }> = {
  os: { nome: "Ordem de serviço", rota: "/os", ponteiro: "eunaman_os_rascunho_aberto" },
  lavagem: { nome: "Lavagem", rota: "/lavagens", ponteiro: "eunaman_rasc_aberto_lavagem" },
  lubrificacao: { nome: "Lubrificação", rota: "/lubrificacao", ponteiro: "eunaman_rasc_aberto_lubrificacao" },
  captacao_lancamento: { nome: "Captação de água", rota: "/captacao", ponteiro: "eunaman_rasc_aberto_captacao_lancamento" },
  insumos_linha: { nome: "Insumos (linha)", rota: "/insumos" },
  backlog_campo: { nome: "Backlog (campo)", rota: "/backlog", ponteiro: "eunaman_rasc_aberto_backlog_campo" },
};

function quando(ms?: number | null) {
  if (!ms) return "";
  const d = new Date(ms);
  return `${d.toLocaleDateString("pt-BR")} ${d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`;
}

function situacao(r: ItemRascunhoSync, online: boolean) {
  if (r.statusSync === "conflito") return { cor: "text-amber-400", Icone: AlertTriangle, texto: "Alterado em outro aparelho — abra para escolher" };
  if (r.sincronizando) return { cor: "text-sky-400", Icone: Loader2, texto: "Enviando…" };
  if (r.statusSync === "sincronizado") return { cor: "text-emerald-400", Icone: CheckCircle2, texto: `Sincronizado ${quando(r.sincronizadoEm)}` };
  if (!online) return { cor: "text-amber-400", Icone: UploadCloud, texto: "Salvo no aparelho · aguardando conexão" };
  if (r.statusSync === "erro") return { cor: "text-amber-400", Icone: UploadCloud, texto: "Salvo no aparelho · nova tentativa automática" };
  return { cor: "text-amber-400", Icone: UploadCloud, texto: "Salvo no aparelho · na fila de envio" };
}

export function RascunhosSyncSecao() {
  const { user, profile } = useAuth() as any;
  const userId: string | null = user?.id || profile?.id || null;
  const { isOnline } = useOffline();
  const navigate = useNavigate();
  const toast = useToast();
  const lista = useListaRascunhosSync(userId, isOnline);
  const [lixeira, setLixeira] = useState<ItemLixeira[]>([]);
  const [verLixeira, setVerLixeira] = useState(false);
  const [recuperando, setRecuperando] = useState<string | null>(null);

  useEffect(() => {
    if (!userId || !verLixeira) return;
    let ativo = true;
    listarLixeira(userId, isOnline).then((l) => ativo && setLixeira(l));
    return () => { ativo = false; };
  }, [userId, isOnline, verLixeira]);

  const abrir = (r: { tipo: string; chave: string }) => {
    const m = MODULOS[r.tipo];
    if (!m) return;
    try { if (m.ponteiro) localStorage.setItem(m.ponteiro, JSON.stringify({ chave: r.chave, em: Date.now() })); } catch {}
    navigate(m.rota);
  };

  const fotosPend = lista.reduce((s, r) => s + r.fotos.pendentes + r.fotos.enviando, 0);
  const fotosFalha = lista.reduce((s, r) => s + r.fotos.falhas, 0);
  const pendentes = lista.filter((r) => r.statusSync !== "sincronizado" && r.statusSync !== "conflito").length;
  const conflitos = lista.filter((r) => r.statusSync === "conflito").length;

  return (
    <section className="space-y-2">
      <div className="flex items-center justify-between">
        <h3 className="text-[11px] font-black uppercase tracking-wider text-zinc-500 flex items-center gap-1.5">
          <FileClock size={13} /> Rascunhos em preenchimento ({lista.length})
        </h3>
        {isOnline && (pendentes > 0 || fotosPend > 0 || fotosFalha > 0) && (
          <button type="button" onClick={() => sincronizarRascunhosAgora(userId)} className="text-[11px] font-black text-amber-400">
            Enviar agora
          </button>
        )}
      </div>

      <p className="text-[11px] font-semibold text-zinc-400">
        {lista.length === 0
          ? "Nenhum formulário em preenchimento."
          : [
              pendentes ? `${pendentes} ${pendentes === 1 ? "alteração aguardando" : "alterações aguardando"} envio` : null,
              fotosPend ? `${fotosPend} ${fotosPend === 1 ? "foto aguardando" : "fotos aguardando"} sincronização` : null,
              fotosFalha ? `${fotosFalha} ${fotosFalha === 1 ? "foto" : "fotos"} com falha no envio (guardadas no aparelho)` : null,
              conflitos ? `${conflitos} com alteração em outro aparelho` : null,
            ].filter(Boolean).join(" · ") || "Tudo sincronizado — texto e fotos protegidos no aparelho e na nuvem."}
      </p>

      {lista.map((r) => {
        const s = situacao(r, isOnline);
        const m = MODULOS[r.tipo];
        const Icone = s.Icone;
        return (
          <button
            key={r.tipo + r.chave}
            type="button"
            onClick={() => abrir(r)}
            className={cn(
              "w-full flex items-center gap-3 p-3 rounded-2xl border bg-zinc-900 text-left",
              r.statusSync === "conflito" ? "border-amber-500/50" : "border-zinc-800"
            )}
          >
            <Icone size={18} className={cn("shrink-0", s.cor, r.sincronizando && "animate-spin")} />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-bold text-zinc-100 truncate">
                {m?.nome || r.tipo}
                {r.rotulo ? ` · ${r.rotulo}` : ""}
                {r.chave.startsWith("edit:") ? " (edição)" : ""}
              </p>
              <p className={cn("text-[11px] font-semibold truncate", s.cor)}>{s.texto}</p>
              {r.fotos.total > 0 && (
                <p className={cn("text-[11px] font-semibold flex items-center gap-1", r.fotos.falhas ? "text-red-400" : "text-zinc-500")}>
                  <ImageIcon size={11} />
                  {r.fotos.total - r.fotos.pendentes - r.fotos.enviando - r.fotos.falhas}/{r.fotos.total} fotos enviadas
                  {r.fotos.falhas ? ` · ${r.fotos.falhas} com falha` : ""}
                </p>
              )}
            </div>
            {m && <ChevronRight size={16} className="text-zinc-500 shrink-0" />}
          </button>
        );
      })}

      <button type="button" onClick={() => setVerLixeira((v) => !v)} className="w-full flex items-center gap-2 pt-1 text-[11px] font-black text-zinc-400">
        <Trash2 size={13} /> {verLixeira ? "Ocultar lixeira de rascunhos" : "Lixeira de rascunhos (recuperar descartados)"}
      </button>
      {verLixeira && (
        <div className="space-y-2">
          {lixeira.length === 0 && <p className="text-[11px] text-zinc-500">Nenhum rascunho descartado recentemente.</p>}
          {lixeira.map((it) => (
            <div key={it.origem + it.id} className="flex items-center gap-3 p-3 rounded-2xl border border-zinc-800 bg-zinc-900">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-bold text-zinc-100 truncate">
                  {MODULOS[it.tipo]?.nome || it.tipo}
                  {it.rotulo ? ` · ${it.rotulo}` : ""}
                </p>
                <p className="text-[11px] text-zinc-500">
                  Descartado {quando(it.em)} · {it.origem === "aparelho" ? "neste aparelho" : "na nuvem"}
                </p>
              </div>
              <button
                type="button"
                disabled={recuperando === it.id}
                onClick={async () => {
                  if (!userId) return;
                  setRecuperando(it.id);
                  try {
                    const chave = await recuperarDaLixeira(userId, it, isOnline);
                    setLixeira((l) => l.filter((x) => x.id !== it.id));
                    toast.show("Rascunho recuperado.", "success");
                    if (chave) abrir({ tipo: it.tipo, chave });
                  } catch (e: any) {
                    toast.show(`Não foi possível recuperar: ${e?.message || e}`, "error");
                  } finally {
                    setRecuperando(null);
                  }
                }}
                className="shrink-0 flex items-center gap-1.5 px-3 rounded-xl bg-zinc-800 text-xs font-black text-zinc-100 disabled:opacity-60"
                style={{ minHeight: 40 }}
              >
                <RotateCcw size={13} /> Recuperar
              </button>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
