"use client";

// Apontamento de mão de obra pela Ordem de Serviço.
// O mecânico abre a OS (em aberto) e marca o início de cada atividade: Produtivo ou
// Improdutivo + o código do catálogo (mao_obra_apontamentos_catalogo, ex.: 106
// DESLOCAMENTO P/ SERVIÇO, 102 AGUARDANDO EQUIPAMENTO, 211 REPARAR). Iniciar uma nova
// atividade encerra a anterior no mesmo horário, então o dia vira uma linha do tempo
// contínua. Cada apontamento continua sendo da jornada do dia (fichas_mao_obra) do
// mecânico, como na tela de Mão de Obra, e passa a carregar a OS (os_id/numero_os).

import { useEffect, useMemo, useRef, useState } from "react";
import { Clock, Play, Square, Truck, Wrench } from "lucide-react";
import { BottomSheet } from "../../ui/primitives/BottomSheet";
import { useToast } from "../../ui/primitives/Toast";
import { SearchableSelect } from "@/components/SearchableSelect";
import { useOffline } from "@/components/offline-provider";
import { useAuth } from "@/components/auth-context";
import { localDb } from "@/lib/offline-db";
import { ehMecanicoAtivo, rotuloColaborador, type Colaborador } from "@/lib/colaboradores";
import { getCurrentLocalDate, getCurrentLocalDatetime } from "@/src/utils/dateUtils";
import { salvarApontamento, salvarFichaMaoObra } from "../mao-de-obra/actions";
import { formatMinutos } from "../mao-de-obra/tiposAtividade";

const STORES = ["fichas_mao_obra", "apontamentos_mao_obra", "mao_obra_apontamentos_catalogo"];
const CHAVE_MECANICO = "apontamento_os_mecanico";

const normalizar = (s: unknown) =>
  String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toUpperCase();

const gerarId = () =>
  typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `id_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;

const horaAgora = () => getCurrentLocalDatetime().slice(11, 16);

const paraMin = (h?: string | null) => {
  const [a, b] = String(h || "").split(":").map(Number);
  return isNaN(a) || isNaN(b) ? NaN : a * 60 + b;
};

/** Minutos entre dois "HH:MM" (vira o dia se o fim for menor). */
export function minutosEntre(inicio?: string | null, fim?: string | null): number {
  const i = paraMin(inicio);
  const f = paraMin(fim);
  if (isNaN(i) || isNaN(f)) return 0;
  const d = f - i;
  return d < 0 ? d + 24 * 60 : d;
}

/** Mecânico do cadastro que corresponde ao nome do perfil (exato ou abreviado, se único). */
function mecanicoDoPerfil(nomePerfil: string, mecanicos: Colaborador[]): string {
  const alvo = normalizar(nomePerfil);
  if (!alvo) return "";
  const exato = mecanicos.find((c) => normalizar(c.nome) === alvo);
  if (exato) return exato.nome;
  const toks = alvo.split(/\s+/).filter(Boolean);
  if (toks.length < 2) return "";
  const cand = mecanicos.filter((c) => {
    const n = normalizar(c.nome).split(/\s+/);
    return toks.every((t) => n.includes(t));
  });
  return cand.length === 1 ? cand[0].nome : "";
}

type Props = {
  os: any | null;
  colaboradores: any[];
  onClose: () => void;
};

export default function ApontamentoOS({ os, colaboradores, onClose }: Props) {
  const { isOnline } = useOffline();
  const { profile } = useAuth();
  const toast = useToast();

  const [fichas, setFichas] = useState<any[]>([]);
  const [apontamentos, setApontamentos] = useState<any[]>([]);
  const [catalogo, setCatalogo] = useState<any[]>([]);
  const [mecanico, setMecanico] = useState("");
  const [produtivo, setProdutivo] = useState<boolean | null>(null);
  const [codigo, setCodigo] = useState("");
  const [hora, setHora] = useState(horaAgora());
  // Enquanto o mecânico não digitar outro horário, o "Início" acompanha o relógio.
  const horaManual = useRef(false);
  const [obs, setObs] = useState("");
  const [salvando, setSalvando] = useState(false);
  const [, setTique] = useState(0);

  const aberto = !!os;
  const hoje = getCurrentLocalDate();

  const mecanicos = useMemo(
    () =>
      (colaboradores as Colaborador[])
        .filter(ehMecanicoAtivo)
        .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR")),
    [colaboradores]
  );
  const opcoesMecanicos = useMemo(
    () => mecanicos.map((c) => ({ value: c.nome, label: rotuloColaborador(c) })),
    [mecanicos]
  );

  // Carrega do aparelho na hora e, com internet, atualiza do servidor.
  useEffect(() => {
    if (!aberto) return;
    let ativo = true;
    const carregar = async () => {
      const s = await localDb.getManyStores<any>(STORES);
      if (!ativo) return;
      setFichas(s.fichas_mao_obra || []);
      setApontamentos(s.apontamentos_mao_obra || []);
      setCatalogo((s.mao_obra_apontamentos_catalogo || []).filter((c: any) => c.ativo !== false));
    };
    void (async () => {
      await carregar();
      if (isOnline) {
        try {
          const { syncTables } = await import("@/lib/offline-sync");
          if (await syncTables(STORES)) await carregar();
        } catch (e) {
          console.warn("[Apontamento OS] sync:", e);
        }
      }
    })();
    return () => { ativo = false; };
  }, [aberto, isOnline]);

  // Mecânico: o último usado neste aparelho, senão o do perfil logado.
  useEffect(() => {
    if (!aberto || mecanico || mecanicos.length === 0) return;
    let salvo = "";
    try { salvo = localStorage.getItem(CHAVE_MECANICO) || ""; } catch { /* sem storage */ }
    if (salvo && mecanicos.some((c) => c.nome === salvo)) { setMecanico(salvo); return; }
    setMecanico(mecanicoDoPerfil(String((profile as any)?.full_name || ""), mecanicos));
  }, [aberto, mecanicos, profile]);

  // Cronômetro da atividade em andamento.
  useEffect(() => {
    if (!aberto) return;
    const t = setInterval(() => {
      setTique((n) => n + 1);
      if (!horaManual.current) setHora(horaAgora());
    }, 15000);
    return () => clearInterval(t);
  }, [aberto]);

  // Ao abrir, começa sempre limpo e com a hora atual.
  useEffect(() => {
    if (!aberto) return;
    setProdutivo(null);
    setCodigo("");
    setObs("");
    horaManual.current = false;
    setHora(horaAgora());
  }, [aberto, os?.id]);

  const jornadaHoje = useMemo(() => {
    if (!mecanico) return null;
    const alvo = normalizar(mecanico);
    const doDia = fichas.filter(
      (f) => normalizar(f.mecanico_nome) === alvo && String(f.data_jornada || f.created_at || "").slice(0, 10) === hoje
    );
    return doDia.find((f) => f.status !== "Finalizado") || doDia[0] || null;
  }, [fichas, mecanico, hoje]);

  const doDia = useMemo(
    () =>
      jornadaHoje
        ? apontamentos
            .filter((a) => a.jornada_id === jornadaHoje.id)
            .sort((a, b) => String(a.hora_inicio || "").localeCompare(String(b.hora_inicio || "")))
        : [],
    [apontamentos, jornadaHoje]
  );
  const emAndamento = useMemo(() => [...doDia].reverse().find((a) => a.hora_inicio && !a.hora_fim) || null, [doDia]);

  const nomePorJornada = useMemo(() => {
    const m = new Map<string, string>();
    for (const f of fichas) m.set(f.id, f.mecanico_nome);
    return m;
  }, [fichas]);

  const daOS = useMemo(
    () =>
      os
        ? apontamentos
            .filter((a) => a.os_id === os.id)
            .sort((a, b) => String(a.criado_em || a.hora_inicio || "").localeCompare(String(b.criado_em || b.hora_inicio || "")))
        : [],
    [apontamentos, os]
  );

  const minutosDe = (a: any) => (a.hora_fim ? Number(a.tempo_gasto_minutos) || minutosEntre(a.hora_inicio, a.hora_fim) : minutosEntre(a.hora_inicio, horaAgora()));
  const totalProd = daOS.filter((a) => a.produtivo).reduce((s, a) => s + minutosDe(a), 0);
  const totalImprod = daOS.filter((a) => !a.produtivo).reduce((s, a) => s + minutosDe(a), 0);

  const codigosFiltrados = useMemo(
    () =>
      produtivo === null
        ? []
        : catalogo
            .filter((c) => Boolean(c.produtivo) === produtivo)
            .sort((a, b) => String(a.codigo).localeCompare(String(b.codigo))),
    [catalogo, produtivo]
  );

  // Grava no aparelho + fila de sincronização e, com internet, já envia (mesmo fluxo da
  // tela de Mão de Obra: cada apontamento é uma linha própria, nunca sobrescreve a jornada).
  const gravarApontamento = async (payload: any, acao: "create" | "update") => {
    const local = { ...payload, _isPendingSync: true };
    await localDb.put("apontamentos_mao_obra", local);
    setApontamentos((p) => [local, ...p.filter((a) => a.id !== local.id)]);
    await localDb.addToQueue("apontamento_mao_obra", acao, payload);
    window.dispatchEvent(new CustomEvent("offline-db-updated-sync_queue"));
    if (isOnline) {
      try {
        const res: any = await salvarApontamento(payload);
        if (res?.data) {
          await localDb.put("apontamentos_mao_obra", res.data);
          setApontamentos((p) => [res.data, ...p.filter((a) => a.id !== res.data.id)]);
        } else if (res?.error) {
          console.warn("[Apontamento OS] envio:", res.error);
        }
      } catch (e) {
        console.warn("[Apontamento OS] envio (fica na fila):", e);
      }
    }
  };

  const limparPendente = (a: any) => {
    const { _isPendingSync, ...resto } = a;
    return resto;
  };

  const garantirJornada = async (horaInicio: string) => {
    if (jornadaHoje) return jornadaHoje;
    const col = mecanicos.find((c) => c.nome === mecanico);
    const agora = getCurrentLocalDatetime();
    const nova = {
      id: gerarId(),
      numero_ficha: `MO-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`,
      mecanico_nome: mecanico,
      mecanico_matricula: col?.matricula || "",
      modulo: os?.modulo || "",
      data_jornada: hoje,
      hora_inicio_jornada: horaInicio,
      hora_fim_jornada: "17:00",
      tempo_total_horas: 0,
      tempo_produtivo_horas: 0,
      tempo_ocioso_horas: 0,
      status: "Em andamento",
      created_at: agora,
      updated_at: agora,
    };
    const local = { ...nova, _isPendingSync: true };
    await localDb.put("fichas_mao_obra", local);
    setFichas((p) => [local, ...p]);
    await localDb.addToQueue("ficha_mao_obra", "create", nova);
    window.dispatchEvent(new CustomEvent("offline-db-updated-sync_queue"));
    if (isOnline) {
      try {
        const res: any = await salvarFichaMaoObra(nova);
        if (res?.data) {
          await localDb.put("fichas_mao_obra", res.data);
          setFichas((p) => [res.data, ...p.filter((f) => f.id !== res.data.id)]);
        }
      } catch (e) {
        console.warn("[Apontamento OS] jornada (fica na fila):", e);
      }
    }
    return nova;
  };

  const encerrar = async (a: any, horaFim: string) => {
    await gravarApontamento(
      { ...limparPendente(a), hora_fim: horaFim, tempo_gasto_minutos: minutosEntre(a.hora_inicio, horaFim) },
      "update"
    );
  };

  const lembrarMecanico = (nome: string) => {
    setMecanico(nome);
    try { localStorage.setItem(CHAVE_MECANICO, nome); } catch { /* sem storage */ }
  };

  const iniciar = async () => {
    if (!os) return;
    if (!mecanico) { toast.show("Selecione o mecânico.", "error"); return; }
    if (jornadaHoje?.status === "Finalizado") {
      toast.show("A jornada de hoje deste mecânico já foi finalizada. Reabra em Mão de Obra.", "error");
      return;
    }
    const item = catalogo.find((c) => c.codigo === codigo);
    if (!item) { toast.show("Escolha o apontamento.", "error"); return; }
    if (!/^\d{2}:\d{2}$/.test(hora)) { toast.show("Informe a hora de início.", "error"); return; }

    // O novo início não pode cair dentro do que já foi apontado hoje.
    const limite = doDia.reduce((m, a) => Math.max(m, paraMin(a.hora_inicio) || 0, a.hora_fim ? paraMin(a.hora_fim) || 0 : 0), -1);
    if (limite >= 0 && paraMin(hora) < limite) {
      const h = `${String(Math.floor(limite / 60)).padStart(2, "0")}:${String(limite % 60).padStart(2, "0")}`;
      toast.show(`O início precisa ser a partir de ${h} (última atividade apontada hoje).`, "error");
      return;
    }

    setSalvando(true);
    try {
      const jornada = await garantirJornada(hora);
      if (emAndamento) await encerrar(emAndamento, hora);
      await gravarApontamento(
        {
          id: gerarId(),
          jornada_id: jornada.id,
          apontamento_codigo: item.codigo,
          tipo_atividade: item.descricao,
          produtivo: Boolean(item.produtivo),
          placa: os.placa || null,
          descricao: obs.trim(),
          hora_inicio: hora,
          hora_fim: "",
          tempo_gasto_minutos: 0,
          os_id: os.id,
          numero_os: os.numero_os || null,
        },
        "create"
      );
      toast.show(`${item.codigo} · ${item.descricao} iniciado às ${hora}.`, "success");
      setProdutivo(null);
      setCodigo("");
      setObs("");
      horaManual.current = false;
      setHora(horaAgora());
    } catch (e: any) {
      toast.show(`Não foi possível apontar: ${e?.message || e}`, "error");
    } finally {
      setSalvando(false);
    }
  };

  const encerrarAgora = async () => {
    if (!emAndamento) return;
    const fim = horaAgora();
    setSalvando(true);
    try {
      await encerrar(emAndamento, fim);
      toast.show(`Atividade encerrada às ${fim}.`, "success");
    } finally {
      setSalvando(false);
    }
  };

  const chip = (sel: boolean, cor: "verde" | "laranja") =>
    `px-3 py-2.5 rounded-xl border text-[12px] font-black text-left ${
      sel
        ? cor === "verde"
          ? "bg-emerald-500/20 border-emerald-400 text-emerald-200"
          : "bg-orange-500/20 border-orange-400 text-orange-200"
        : "bg-zinc-900 border-zinc-800 text-zinc-300"
    }`;

  return (
    <BottomSheet open={aberto} onClose={onClose} title="Mão de obra na OS" fullHeight>
      {os && (
        <div className="space-y-4 pb-6">
          <div className="rounded-2xl border border-zinc-800 bg-zinc-900 p-3.5">
            <p className="text-[11px] font-black text-indigo-300">{os.numero_os}</p>
            <p className="text-base font-black text-zinc-50">{os.placa} <span className="text-xs font-bold text-zinc-500">· {os.modulo || "—"}</span></p>
            {os.descricao && <p className="text-xs text-zinc-400 mt-1 line-clamp-2">{os.descricao}</p>}
          </div>

          <div>
            <label className="block text-xs font-bold text-zinc-400 mb-1.5">Mecânico *</label>
            <SearchableSelect options={opcoesMecanicos} value={mecanico} onChange={lembrarMecanico} placeholder="Selecione o mecânico..." />
          </div>

          {emAndamento && (
            <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-3.5 space-y-2">
              <p className="text-[10px] font-black uppercase tracking-widest text-amber-300 flex items-center gap-1.5">
                <Clock size={12} /> Em andamento desde {emAndamento.hora_inicio} · {formatMinutos(minutosEntre(emAndamento.hora_inicio, horaAgora()))}
              </p>
              <p className="text-sm font-black text-zinc-50">
                {emAndamento.apontamento_codigo} · {emAndamento.tipo_atividade}
                <span className={`ml-1.5 text-[10px] ${emAndamento.produtivo ? "text-emerald-400" : "text-orange-400"}`}>
                  {emAndamento.produtivo ? "PRODUTIVO" : "IMPRODUTIVO"}
                </span>
              </p>
              {emAndamento.os_id !== os.id && (
                <p className="text-[11px] font-bold text-zinc-400">
                  Em outra OS: {emAndamento.numero_os || "sem OS"} {emAndamento.placa ? `· ${emAndamento.placa}` : ""}. Ao iniciar aqui, ela é encerrada.
                </p>
              )}
              <button
                type="button"
                disabled={salvando}
                onClick={encerrarAgora}
                className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl bg-zinc-800 border border-zinc-700 text-xs font-black text-zinc-100 disabled:opacity-50"
              >
                <Square size={13} /> Encerrar agora ({horaAgora()})
              </button>
            </div>
          )}

          <div className="rounded-2xl border border-zinc-800 p-3.5 space-y-3">
            <p className="text-[10px] font-black uppercase tracking-widest text-zinc-400">
              {emAndamento ? "Trocar de atividade" : "Iniciar atividade"}
            </p>
            <div className="grid grid-cols-2 gap-2">
              <button type="button" onClick={() => { setProdutivo(true); setCodigo(""); }} className={chip(produtivo === true, "verde")}>
                <Wrench size={14} className="mb-1" /> Produtivo
              </button>
              <button type="button" onClick={() => { setProdutivo(false); setCodigo(""); }} className={chip(produtivo === false, "laranja")}>
                <Truck size={14} className="mb-1" /> Improdutivo
              </button>
            </div>

            {produtivo !== null && (
              codigosFiltrados.length === 0 ? (
                <p className="text-xs font-bold text-zinc-500">
                  {catalogo.length === 0 ? "Catálogo de apontamentos ainda não baixado. Conecte-se e abra de novo." : "Nenhum apontamento cadastrado nesse grupo."}
                </p>
              ) : (
                <div className="grid grid-cols-1 gap-1.5 max-h-72 overflow-y-auto">
                  {codigosFiltrados.map((c) => (
                    <button
                      key={c.codigo}
                      type="button"
                      onClick={() => setCodigo(c.codigo)}
                      className={chip(codigo === c.codigo, produtivo ? "verde" : "laranja")}
                    >
                      <span className="font-mono text-zinc-500 mr-1.5">{c.codigo}</span>{c.descricao}
                    </button>
                  ))}
                </div>
              )
            )}

            <div className="grid grid-cols-[1fr_auto] gap-2 items-end">
              <div>
                <label className="block text-xs font-bold text-zinc-400 mb-1.5">Início</label>
                <input
                  type="time"
                  value={hora}
                  onChange={(e) => { horaManual.current = true; setHora(e.target.value); }}
                  className="w-full px-3.5 py-3 rounded-xl border border-zinc-800 bg-zinc-900 text-zinc-100 text-sm font-semibold"
                />
              </div>
              <button type="button" onClick={() => { horaManual.current = false; setHora(horaAgora()); }} className="px-3.5 py-3 rounded-xl bg-zinc-800 text-xs font-black text-zinc-200">
                Agora
              </button>
            </div>
            <input
              value={obs}
              onChange={(e) => setObs(e.target.value)}
              placeholder="Observação (opcional)"
              className="w-full px-3.5 py-3 rounded-xl border border-zinc-800 bg-zinc-900 text-zinc-100 text-sm font-semibold placeholder:text-zinc-600"
            />
            <button
              type="button"
              disabled={salvando || !codigo || !mecanico}
              onClick={iniciar}
              className="w-full flex items-center justify-center gap-2 py-3.5 rounded-xl bg-indigo-600 text-sm font-black text-white disabled:opacity-40"
            >
              <Play size={15} /> {salvando ? "Gravando..." : emAndamento ? "Encerrar a atual e iniciar" : "Iniciar atividade"}
            </button>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <p className="text-[10px] font-black uppercase tracking-widest text-zinc-400">Apontado nesta OS</p>
              <p className="text-[11px] font-black">
                <span className="text-emerald-400">Prod. {formatMinutos(totalProd)}</span>
                <span className="text-zinc-600"> · </span>
                <span className="text-orange-400">Improd. {formatMinutos(totalImprod)}</span>
              </p>
            </div>
            {daOS.length === 0 ? (
              <p className="text-xs font-bold text-zinc-500">Nenhum apontamento nesta OS ainda.</p>
            ) : (
              daOS.map((a) => (
                <div
                  key={a.id}
                  className={`rounded-xl border p-2.5 ${a.produtivo ? "border-emerald-900/50 bg-emerald-950/20" : "border-orange-900/50 bg-orange-950/20"}`}
                >
                  <p className="text-xs font-black text-zinc-100">
                    <span className="font-mono text-zinc-500 mr-1">{a.apontamento_codigo}</span>{a.tipo_atividade}
                  </p>
                  <p className="text-[11px] font-bold text-zinc-400 mt-0.5">
                    {nomePorJornada.get(a.jornada_id) || a.registrado_por_nome || "—"} · {a.hora_inicio || "—"} → {a.hora_fim || "em andamento"} ({formatMinutos(minutosDe(a))})
                    {a._isPendingSync ? " · no celular, aguardando envio" : ""}
                  </p>
                  {a.descricao && <p className="text-[11px] text-zinc-500 mt-0.5">{a.descricao}</p>}
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </BottomSheet>
  );
}
