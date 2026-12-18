"use client";

// Lançamento do Checklist Mecânico pelo site — mesmo checklist e mesmas regras do app
// (lib/checklistMecanico.ts): C / NC / NA (pneus N / M / F / NA), item NC ou pneu F com defeito,
// criticidade e foto, pendências adicionais (com foto), "Finalizar" → ficha de conferência →
// "conferi e concordo" + assinatura do mecânico → grava. O banco gera um backlog PENDENTE por
// NC / pneu F / pendência, igual ao app.
//
// No site não há fila offline: fotos e assinatura sobem para o Storage ANTES de gravar, e só grava
// quando tudo já está no servidor. Ids nascem aqui; reenvio não duplica (23505 = já gravado).
// Rascunho automático neste navegador (localStorage, por usuário).
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { CheckCircle2, ChevronDown, ChevronRight, ClipboardCheck, Download, ImagePlus, Loader2, Plus, Trash2, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useAuth } from "@/components/auth-context";
import { SignaturePad } from "@/components/SignaturePad";
import { createClient } from "@/utils/supabase/client";
import { BUCKET_FOTOS_CAMPO } from "@/lib/fotosEnvio";
import { dataUrlParaBytes, extensaoDe, sha256, validarAnexo } from "@/lib/rascunhos-nucleo";
import { rotuloColaborador } from "@/lib/colaboradores";
import { salvarOuCompartilharBlob } from "@/lib/pdf-share";
import {
  TIPOS_CHECKLIST_MECANICO,
  VERSAO_CHECKLIST_MECANICO,
  etapaChecklistPronta,
  respostaGeraBacklog,
  rotuloItemChecklist,
  secoesChecklistMecanico,
  tipoChecklistDoEquipamento,
  type PendenciaExtra,
  type RespostaChecklist,
  type TipoChecklistMecanico,
} from "@/lib/checklistMecanico";
import {
  gerarBlobFichaChecklistMecanico,
  htmlFichaChecklistMecanico,
  numeroChecklistMecanico,
  type ChecklistMecanicoParaFicha,
} from "@/lib/fichaChecklistMecanico";

export type VeiculoChecklistSite = { id: string; placa: string; tipo: string | null; modelo: string | null; modulo: string | null; categoria: string | null };
export type MecanicoChecklistSite = { id: string; nome: string; matricula: string | null };

const MAX_FOTOS = 3;
const TURNOS = ["1º TURNO", "2º TURNO", "3º TURNO", "ADMINISTRATIVO"];
const LOGO = "/logo-eunaman-full.png";
const RASCUNHO_VALIDADE_MS = 3 * 86_400_000;

type Resp = { r: RespostaChecklist; obs?: string; crit?: "A" | "B"; fotos?: string[]; backlog_id?: string };
type Form = {
  id: string; placa: string; equipamento_id: string | null; tipo: TipoChecklistMecanico | "";
  data_checklist: string; movimento: string; hora_inicio: string; km: string; horimetro: string;
  foto_km: string; foto_horimetro: string; turno: string; mecanico_id: string; auxiliares_ids: string[];
  respostas: Record<string, Resp>; pendencias: PendenciaExtra[];
};

const pad = (n: number) => String(n).padStart(2, "0");
const hojeISO = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const agoraHora = () => { const d = new Date(); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const novoId = () => (globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c: any) => (c ^ (Math.random() * 16) >> (c / 4)).toString(16)));
const normalizar = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toUpperCase();

function numeroBR(v: string): number | null {
  const s = String(v || "").trim();
  if (!s) return null;
  const t = s.includes(",") ? s.replace(/\./g, "").replace(",", ".") : s;
  const n = Number(t);
  return Number.isFinite(n) ? n : NaN;
}
/** KM / horímetro do painel: vazio ou 0 = não informado (null, sem exigir foto). NaN = inválido. */
const leituraPainel = (v: string): number | null => { const n = numeroBR(v); return n === 0 ? null : n; };

/** Reduz a foto (lado maior 1600 px, JPEG 0,82) — mesmo tamanho que o app manda. */
function comprimirFoto(arquivo: File): Promise<string> {
  return new Promise((ok, erro) => {
    const leitor = new FileReader();
    leitor.onerror = () => erro(new Error("Não foi possível ler a imagem."));
    leitor.onload = () => {
      const img = new Image();
      img.onerror = () => erro(new Error("Arquivo de imagem inválido."));
      img.onload = () => {
        const k = Math.min(1, 1600 / Math.max(img.width, img.height));
        const cv = document.createElement("canvas");
        cv.width = Math.round(img.width * k);
        cv.height = Math.round(img.height * k);
        cv.getContext("2d")!.drawImage(img, 0, 0, cv.width, cv.height);
        ok(cv.toDataURL("image/jpeg", 0.82));
      };
      img.src = String(leitor.result);
    };
    leitor.readAsDataURL(arquivo);
  });
}

/** Sobe a imagem (base64) para fotos-campo/checklist-mecanicos/<hash>.<ext> e devolve o endereço público. */
async function enviarImagem(dataUrl: string): Promise<string> {
  if (!dataUrl.startsWith("data:image")) return dataUrl;
  const { mime, bytes } = dataUrlParaBytes(dataUrl);
  const invalido = validarAnexo(mime, bytes.length);
  if (invalido) throw new Error(invalido);
  const caminho = `checklist-mecanicos/${await sha256(bytes)}.${extensaoDe(mime)}`;
  const sb = createClient();
  const { error } = await sb.storage.from(BUCKET_FOTOS_CAMPO).upload(caminho, new Blob([bytes as BlobPart], { type: mime }), { contentType: mime, upsert: false });
  if (error && !/exist|duplicate|409/i.test(`${error.message} ${(error as any).statusCode ?? ""}`)) throw new Error(`Falha ao enviar foto: ${error.message}`);
  return sb.storage.from(BUCKET_FOTOS_CAMPO).getPublicUrl(caminho).data.publicUrl;
}

export default function NovoChecklistMecSite({
  frota, mecanicos, onClose, onSalvo,
}: { frota: VeiculoChecklistSite[]; mecanicos: MecanicoChecklistSite[]; onClose: () => void; onSalvo: (registro: any) => void }) {
  const { user, profile, filialId } = useAuth();
  const chaveRascunho = `eunaman_checklist_mec_site:${user?.id || "anon"}`;

  const mecanicoDoUsuario = () => {
    const nome = normalizar(String(profile?.full_name || ""));
    return nome ? mecanicos.find((c) => normalizar(c.nome) === nome)?.id || "" : "";
  };
  const formNovo = (): Form => ({
    id: novoId(), placa: "", equipamento_id: null, tipo: "", data_checklist: hojeISO(), movimento: "", hora_inicio: agoraHora(),
    km: "", horimetro: "", foto_km: "", foto_horimetro: "", turno: "", mecanico_id: mecanicoDoUsuario(), auxiliares_ids: [], respostas: {}, pendencias: [],
  });

  const [form, setForm] = useState<Form>(formNovo);
  const [recuperado, setRecuperado] = useState(false);
  const [aberta, setAberta] = useState<string | null>("cab");
  const [etapa, setEtapa] = useState<"form" | "conferir" | "salvo">("form");
  const [revisao, setRevisao] = useState<ChecklistMecanicoParaFicha | null>(null);
  const [concordo, setConcordo] = useState(false);
  const [assinatura, setAssinatura] = useState("");
  const [salvando, setSalvando] = useState(false);
  const [progresso, setProgresso] = useState("");
  const [gerandoPdf, setGerandoPdf] = useState(false);
  const [aviso, setAviso] = useState("");
  const topo = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try {
      const salvo = JSON.parse(localStorage.getItem(chaveRascunho) || "null");
      if (salvo?.form?.id && Date.now() - Number(salvo.em || 0) < RASCUNHO_VALIDADE_MS) {
        setForm({ ...formNovo(), ...salvo.form });
        setRecuperado(true);
      }
    } catch {}
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (etapa === "salvo" || !form.placa) return;
    const t = setTimeout(() => {
      try { localStorage.setItem(chaveRascunho, JSON.stringify({ em: Date.now(), form })); }
      catch {
        try {
          const semFotos = {
            ...form, foto_km: "", foto_horimetro: "",
            respostas: Object.fromEntries(Object.entries(form.respostas).map(([k, r]) => [k, { ...r, fotos: [] }])),
            pendencias: form.pendencias.map((p) => ({ ...p, fotos: [] })),
          };
          localStorage.setItem(chaveRascunho, JSON.stringify({ em: Date.now(), form: semFotos }));
        } catch {}
      }
    }, 600);
    return () => clearTimeout(t);
  }, [form, etapa]); // eslint-disable-line react-hooks/exhaustive-deps

  const descartarRascunho = () => {
    if (!confirm("Descartar o que foi preenchido neste checklist?")) return;
    try { localStorage.removeItem(chaveRascunho); } catch {}
    setRecuperado(false);
    setForm(formNovo());
    setAberta("cab");
  };

  const fechar = () => {
    if (salvando) return;
    if (etapa !== "salvo" && (Object.keys(form.respostas).length > 0 || form.pendencias.length > 0)
        && !confirm("Fechar o checklist? O que foi preenchido fica salvo como rascunho neste navegador.")) return;
    onClose();
  };

  const veiculo = frota.find((v) => v.placa === form.placa);
  const secoes = useMemo(() => secoesChecklistMecanico(form.tipo), [form.tipo]);
  const total = useMemo(() => secoes.reduce((n, s) => n + s.itens.length, 0), [secoes]);
  const cont = useMemo(() => {
    let c = 0, nc = 0, na = 0;
    for (const s of secoes) for (const it of s.itens) {
      const r = form.respostas[it.id]?.r;
      if (respostaGeraBacklog(r)) nc++; else if (r === "NA") na++; else if (r) c++;
    }
    return { c, nc, na, feitos: c + nc + na };
  }, [secoes, form.respostas]);
  const nPend = form.pendencias.length;

  const setCampo = (k: keyof Form, v: string) => setForm((f) => ({ ...f, [k]: v }));
  const escolherPlaca = (placa: string) => {
    const v = frota.find((x) => x.placa === placa);
    const tipo = v ? tipoChecklistDoEquipamento(v.tipo) : null;
    setForm((f) => ({ ...f, placa, equipamento_id: v?.id || null, tipo: tipo || f.tipo, respostas: tipo && tipo !== f.tipo ? {} : f.respostas }));
  };
  const escolherTipo = (tipo: TipoChecklistMecanico) => {
    if (tipo === form.tipo) return;
    if (Object.keys(form.respostas).length && !confirm("Trocar o tipo apaga as respostas já marcadas. Continuar?")) return;
    setForm((f) => ({ ...f, tipo, respostas: {} }));
  };
  const setResp = (id: string, patch: Partial<Resp>) => setForm((f) => {
    const novo = { ...(f.respostas[id] || {}), ...patch } as Resp;
    if (patch.r && !respostaGeraBacklog(patch.r)) { delete novo.obs; delete novo.fotos; delete novo.crit; }
    if (respostaGeraBacklog(novo.r)) { if (!novo.crit) novo.crit = "B"; if (!novo.backlog_id) novo.backlog_id = novoId(); }
    return { ...f, respostas: { ...f.respostas, [id]: novo } };
  });
  const marcarRestantes = (secaoId: string) => {
    const s = secoes.find((x) => x.id === secaoId);
    if (!s) return;
    setForm((f) => {
      const r = { ...f.respostas };
      for (const it of s.itens) if (!r[it.id]?.r) r[it.id] = { r: it.pneu ? "N" : "C" };
      return { ...f, respostas: r };
    });
    const i = secoes.findIndex((x) => x.id === secaoId);
    abrirEtapa(secoes[i + 1]?.id || "pend");
  };

  // Abre uma etapa e rola até o começo dela.
  const abrirEtapa = (id: string) => {
    setAberta(id);
    setTimeout(() => document.getElementById(`ck-sec-${id}`)?.scrollIntoView({ behavior: "smooth", block: "start" }), 150);
  };

  // Etapa terminada (tudo respondido; NC com defeito e foto) recolhe sozinha e abre a próxima.
  // Só na passagem de "incompleta" para "pronta"; se ainda estiver digitando nela, espera sair do campo.
  const formRef = useRef(form);
  formRef.current = form;
  const abertaRef = useRef(aberta);
  abertaRef.current = aberta;
  const prontasAntesRef = useRef<Record<string, boolean>>({});
  const avancoRef = useRef<number | null>(null);
  useEffect(() => {
    const antes = prontasAntesRef.current;
    const agora: Record<string, boolean> = {};
    for (const s of secoes) agora[s.id] = etapaChecklistPronta(s.itens, form.respostas);
    prontasAntesRef.current = agora;
    const id = aberta;
    if (etapa !== "form" || !id || !agora[id] || antes[id] !== false) return;
    if (avancoRef.current) window.clearTimeout(avancoRef.current);
    const tentar = () => {
      avancoRef.current = null;
      if (abertaRef.current !== id) return;
      const s = secoes.find((x) => x.id === id);
      if (!s || !etapaChecklistPronta(s.itens, formRef.current.respostas)) return;
      const ativo = document.activeElement as HTMLElement | null;
      if (ativo && (ativo.tagName === "INPUT" || ativo.tagName === "TEXTAREA") && document.getElementById(`ck-sec-${id}`)?.contains(ativo)) {
        ativo.addEventListener("blur", () => { avancoRef.current = window.setTimeout(tentar, 300); }, { once: true });
        return;
      }
      const i = secoes.findIndex((x) => x.id === id);
      const proxima = secoes.slice(i + 1).find((x) => !etapaChecklistPronta(x.itens, formRef.current.respostas));
      abrirEtapa(proxima?.id || "pend");
    };
    avancoRef.current = window.setTimeout(tentar, 700);
  }, [form.respostas, secoes]); // eslint-disable-line react-hooks/exhaustive-deps
  const setPend = (id: string, patch: Partial<PendenciaExtra>) =>
    setForm((f) => ({ ...f, pendencias: f.pendencias.map((p) => (p.id === id ? { ...p, ...patch } : p)) }));

  const adicionarFotos = async (alvo: string, arquivos: FileList | null) => {
    if (!arquivos?.length) return;
    const atuais = alvo.startsWith("pend:") ? form.pendencias.find((p) => p.id === alvo.slice(5))?.fotos || [] : form.respostas[alvo]?.fotos || [];
    const livres = MAX_FOTOS - atuais.length;
    if (livres <= 0) { alert(`Máximo de ${MAX_FOTOS} fotos.`); return; }
    try {
      const novas: string[] = [];
      for (const a of Array.from(arquivos).slice(0, livres)) novas.push(await comprimirFoto(a));
      if (alvo.startsWith("pend:")) setPend(alvo.slice(5), { fotos: [...atuais, ...novas] });
      else setResp(alvo, { fotos: [...atuais, ...novas] });
    } catch (e: any) {
      alert(e?.message || String(e));
    }
  };

  // Foto do painel (KM / horímetro): uma só por campo.
  const fotoPainel = async (campo: "foto_km" | "foto_horimetro", arquivos: FileList | null) => {
    const a = arquivos?.[0];
    if (!a) return;
    try { const f = await comprimirFoto(a); setForm((x) => ({ ...x, [campo]: f })); }
    catch (e: any) { alert(e?.message || String(e)); }
  };

  const validar = () => {
    const erro = (msg: string, secao: string | null) => { setAviso(msg); setAberta(secao); topo.current?.scrollIntoView({ behavior: "smooth" }); return null; };
    if (!form.placa) return erro("Selecione a placa.", "cab");
    const tipo = form.tipo as TipoChecklistMecanico;
    if (!tipo) return erro("Selecione o tipo de caminhão.", "cab");
    if (!form.data_checklist) return erro("Informe a data.", "cab");
    if (form.data_checklist > hojeISO()) return erro("A data não pode ser futura.", "cab");
    if (!form.movimento) return erro("Marque se é ENTRADA ou LIBERAÇÃO.", "cab");
    const mec = mecanicos.find((m) => m.id === form.mecanico_id);
    if (!mec) return erro("Selecione o mecânico executante.", "cab");
    const auxIds = Array.isArray(form.auxiliares_ids) ? form.auxiliares_ids : [];
    const auxiliares: { nome: string; matricula: string | null }[] = [];
    for (let k = 0; k < auxIds.length; k++) {
      const m = mecanicos.find((x) => x.id === auxIds[k]);
      if (!m) return erro(`Selecione o ${k + 2}º mecânico executante (ou remova).`, "cab");
      if (m.id === form.mecanico_id || auxIds.indexOf(m.id) !== k) return erro(`${m.nome} já está como executante.`, "cab");
      auxiliares.push({ nome: m.nome, matricula: m.matricula || null });
    }
    const km = leituraPainel(form.km);
    if (km !== null && Number.isNaN(km)) return erro("KM inválido. Use só números (ex.: 12345,6).", "cab");
    if (km !== null && !form.foto_km) return erro("Coloque a foto do KM (painel).", "cab");
    const hor = leituraPainel(form.horimetro);
    if (hor !== null && Number.isNaN(hor)) return erro("Horímetro inválido. Use só números (ex.: 1234,5).", "cab");
    if (hor !== null && !form.foto_horimetro) return erro("Coloque a foto do horímetro (painel).", "cab");
    for (const s of secoes) for (const it of s.itens) {
      const r = form.respostas[it.id];
      if (!r?.r) return erro(`Falta responder: ${rotuloItemChecklist(it)}`, s.id);
      if (respostaGeraBacklog(r.r) && !String(r.obs || "").trim()) return erro(`Descreva o defeito: ${rotuloItemChecklist(it)}`, s.id);
      if (respostaGeraBacklog(r.r) && !(r.fotos || []).length) return erro(`Coloque a foto: ${rotuloItemChecklist(it)}`, s.id);
    }
    for (let k = 0; k < form.pendencias.length; k++) {
      const p = form.pendencias[k];
      if (!String(p.desc || "").trim()) return erro(`Descreva a pendência ${k + 1} (ou remova).`, "pend");
      if (!(p.fotos || []).length) return erro(`Coloque a foto da pendência ${k + 1}.`, "pend");
    }
    setAviso("");
    return { tipo, mec, auxiliares, km, hor };
  };

  const finalizar = () => {
    const v = validar();
    if (!v) return;
    const respostas: ChecklistMecanicoParaFicha["respostas"] = {};
    for (const s of secoes) for (const it of s.itens) {
      const r = form.respostas[it.id];
      respostas[it.id] = respostaGeraBacklog(r.r) ? { r: r.r, obs: String(r.obs || "").trim(), crit: r.crit === "A" ? "A" : "B", fotos: r.fotos || [] } : { r: r.r };
    }
    setRevisao({
      id: form.id, placa: form.placa, tipo_caminhao: v.tipo, data_checklist: form.data_checklist, movimento: form.movimento,
      local: veiculo?.modulo || null, marca_modelo: veiculo?.modelo || null, km: v.km, turno: form.turno || null,
      horimetro: v.hor, foto_km: v.km !== null ? form.foto_km || null : null, foto_horimetro: v.hor !== null ? form.foto_horimetro || null : null,
      mecanico: v.mec.nome, mecanico_matricula: v.mec.matricula || null, mecanicos_auxiliares: v.auxiliares,
      hora_inicio: form.hora_inicio || null, hora_fim: agoraHora(), respostas,
      pendencias: form.pendencias.map((p) => ({ ...p, desc: p.desc.trim() })),
    });
    setConcordo(false);
    setAssinatura("");
    setEtapa("conferir");
    topo.current?.scrollIntoView();
  };

  const salvar = async () => {
    if (!revisao) return;
    if (!concordo) { alert("Marque que conferiu a ficha e concorda com os dados."); return; }
    if (!assinatura) { alert("Falta a assinatura do mecânico."); return; }
    const v = validar();
    if (!v) { setEtapa("form"); return; }
    setSalvando(true);
    try {
      const comKm = v.km !== null && !!form.foto_km, comHor = v.hor !== null && !!form.foto_horimetro;
      const nFotos = Object.values(form.respostas).reduce((n, r) => n + (respostaGeraBacklog(r.r) ? (r.fotos || []).length : 0), 0)
        + form.pendencias.reduce((n, p) => n + (p.fotos || []).length, 0) + Number(comKm) + Number(comHor);
      let enviadas = 0;
      const subir = async (f: string) => { setProgresso(`Enviando fotos ${++enviadas}/${nFotos}...`); return enviarImagem(f); };
      const respostas: Record<string, any> = {};
      const todasFotos: string[] = [];
      for (const s of secoes) for (const it of s.itens) {
        const r = form.respostas[it.id];
        if (!respostaGeraBacklog(r.r)) { respostas[it.id] = { r: r.r }; continue; }
        const fotos: string[] = [];
        for (const f of r.fotos || []) fotos.push(await subir(f));
        todasFotos.push(...fotos);
        const obs = String(r.obs || "").trim();
        respostas[it.id] = {
          r: r.r, obs, crit: r.crit === "A" ? "A" : "B", fotos, backlog_id: r.backlog_id || novoId(),
          desc: `CHECKLIST MECÂNICO ${v.tipo.toUpperCase()} - ${rotuloItemChecklist(it)}${r.r === "F" ? " (PNEU FIM DE VIDA)" : ""} | ${obs}`,
        };
      }
      const pendencias: PendenciaExtra[] = [];
      for (const p of form.pendencias) {
        const fotos: string[] = [];
        for (const f of p.fotos || []) fotos.push(await subir(f));
        todasFotos.push(...fotos);
        pendencias.push({ id: p.id, desc: p.desc.trim(), crit: p.crit === "A" ? "A" : "B", fotos });
      }
      const fotoKmUrl = comKm ? await subir(form.foto_km) : null;
      const fotoHorUrl = comHor ? await subir(form.foto_horimetro) : null;
      if (fotoKmUrl) todasFotos.push(fotoKmUrl);
      if (fotoHorUrl) todasFotos.push(fotoHorUrl);
      setProgresso("Enviando assinatura...");
      const assinaturaUrl = await enviarImagem(assinatura);
      const concordouEm = new Date().toISOString();
      setProgresso("Gravando o checklist...");
      const payload = {
        id: form.id, placa: form.placa, equipamento_id: form.equipamento_id, tipo_caminhao: v.tipo, versao_checklist: VERSAO_CHECKLIST_MECANICO,
        data_checklist: form.data_checklist, movimento: form.movimento || null, local: revisao.local, co: veiculo?.categoria || null,
        marca_modelo: revisao.marca_modelo, km: v.km, horimetro: v.hor, foto_km: fotoKmUrl, foto_horimetro: fotoHorUrl, turno: form.turno || null,
        mecanico: v.mec.nome, mecanico_matricula: v.mec.matricula || null, mecanicos_auxiliares: v.auxiliares,
        hora_inicio: revisao.hora_inicio, hora_fim: revisao.hora_fim, status: "Fechado",
        respostas, pendencias, pendencias_adicionais: pendencias.map((p) => p.desc).join("\n"), fotos: todasFotos,
        total_itens: total, qtd_conforme: cont.c, qtd_nc: cont.nc, qtd_na: cont.na, qtd_backlogs: cont.nc + pendencias.length,
        assinatura_mecanico: assinaturaUrl, concordou_em: concordouEm,
        criado_por: user?.id || null, criado_por_nome: String(profile?.full_name || "").trim() || null, filial_id: filialId || "MATRIZ",
      };
      const { error } = await createClient().from("checklists_mecanicos").insert(payload);
      if (error && error.code !== "23505") throw new Error(error.message);
      try { localStorage.removeItem(chaveRascunho); } catch {}
      setRevisao({ ...revisao, respostas, pendencias, foto_km: fotoKmUrl, foto_horimetro: fotoHorUrl, assinatura_mecanico: assinaturaUrl, concordou_em: concordouEm });
      setEtapa("salvo");
      onSalvo({ ...payload, criado_em: new Date().toISOString() });
      topo.current?.scrollIntoView();
    } catch (e: any) {
      alert("Não foi possível salvar: " + (e?.message || String(e)) + "\n\nNada foi gravado; o rascunho continua neste navegador.");
    } finally {
      setSalvando(false);
      setProgresso("");
    }
  };

  const baixarPdf = async () => {
    if (!revisao) return;
    setGerandoPdf(true);
    try {
      const blob = await gerarBlobFichaChecklistMecanico(revisao, { logoUrl: LOGO });
      await salvarOuCompartilharBlob(blob, `Checklist_${revisao.tipo_caminhao}_${revisao.placa}_${revisao.data_checklist}_${numeroChecklistMecanico(revisao)}.pdf`, `Checklist ${revisao.placa}`, "Checklist Mecânico", "download");
    } catch (e: any) {
      alert("Erro ao gerar o PDF: " + (e?.message || String(e)));
    } finally {
      setGerandoPdf(false);
    }
  };

  const inputCls = "w-full px-3 py-2 text-sm bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-lg outline-none focus:ring-2 focus:ring-green-500 dark:text-white";
  const labelCls = "block text-[10px] font-bold uppercase text-zinc-500 mb-1";
  const opcoesMec = useMemo(() => mecanicos.slice().sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR")), [mecanicos]);
  const placas = useMemo(
    () => frota.slice().sort((a, b) => Number(!tipoChecklistDoEquipamento(a.tipo)) - Number(!tipoChecklistDoEquipamento(b.tipo)) || a.placa.localeCompare(b.placa)),
    [frota]
  );

  const blocoDefeito = (alvo: string, obs: string, crit: "A" | "B", fotos: string[], onObs: (v: string) => void, onCrit: (v: "A" | "B") => void, onFotos: (f: string[]) => void, aviso: string, placeholder: string) => (
    <div className="mt-2 space-y-2">
      <p className="text-xs text-red-600 font-semibold">{aviso}</p>
      <textarea rows={2} value={obs} onChange={(e) => onObs(e.target.value)} placeholder={placeholder} className={cn(inputCls, "resize-none")} />
      <div className="flex flex-wrap items-center gap-2">
        {(["A", "B"] as const).map((c) => (
          <button key={c} type="button" onClick={() => onCrit(c)}
            className={cn("px-3 py-1.5 rounded-md border text-xs font-black", crit === c ? (c === "A" ? "bg-red-600 border-red-600 text-white" : "bg-blue-600 border-blue-600 text-white") : "border-zinc-200 dark:border-zinc-700 text-zinc-500")}>
            {c === "A" ? "A - CRÍTICO" : "B - NORMAL"}
          </button>
        ))}
        {fotos.map((f, k) => (
          <div key={k} className="relative w-20 h-16 rounded border border-zinc-200 dark:border-zinc-700 overflow-hidden bg-zinc-100">
            <img src={f} alt="" className="w-full h-full object-cover" />
            <button type="button" onClick={() => onFotos(fotos.filter((_, j) => j !== k))} className="absolute top-0.5 right-0.5 bg-red-600 text-white rounded-full p-0.5"><X size={10} /></button>
          </div>
        ))}
        {fotos.length < MAX_FOTOS && (
          <label className="w-20 h-16 rounded border-2 border-dashed border-zinc-300 dark:border-zinc-700 flex flex-col items-center justify-center text-[10px] font-bold text-zinc-500 cursor-pointer hover:bg-zinc-50 dark:hover:bg-zinc-900">
            <ImagePlus size={16} /> Foto
            <input type="file" accept="image/jpeg,image/png,image/webp" multiple className="hidden" onChange={(e) => { void adicionarFotos(alvo, e.target.files); e.target.value = ""; }} />
          </label>
        )}
      </div>
    </div>
  );

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-start justify-center p-4 overflow-y-auto">
      <div ref={topo} className="bg-white dark:bg-zinc-950 rounded-xl border border-zinc-200 dark:border-zinc-800 w-full max-w-4xl my-4">
        <div className="sticky top-0 z-10 bg-white dark:bg-zinc-950 rounded-t-xl flex items-center gap-3 p-4 border-b border-zinc-200 dark:border-zinc-800">
          <ClipboardCheck size={20} className="text-green-700" />
          <div className="flex-1">
            <h3 className="font-bold dark:text-white">{form.placa ? `Checklist ${form.placa}${form.tipo ? ` · ${form.tipo}` : ""}` : "Novo checklist mecânico"}</h3>
            {form.tipo && etapa === "form" && (
              <div className="flex items-center gap-3 text-xs mt-0.5">
                <span className="text-zinc-500">{cont.feitos}/{total} itens</span>
                <span className="text-green-600 font-bold">C {cont.c}</span>
                <span className="text-red-600 font-bold">NC {cont.nc}</span>
                <span className="text-zinc-500 font-bold">NA {cont.na}</span>
                <span className="text-amber-600 font-bold">Pendências {nPend}</span>
                <div className="flex-1 max-w-[200px] h-1.5 rounded bg-zinc-200 dark:bg-zinc-800 overflow-hidden"><div className="h-full bg-green-600" style={{ width: `${total ? (cont.feitos / total) * 100 : 0}%` }} /></div>
              </div>
            )}
          </div>
          <button onClick={fechar} className="p-1.5 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-900"><X size={18} /></button>
        </div>

        {etapa === "form" && (
          <div className="p-4 space-y-3">
            {recuperado && (
              <div className="flex items-center gap-2 text-xs rounded-lg bg-amber-50 dark:bg-amber-900/20 text-amber-800 dark:text-amber-300 p-2">
                Rascunho recuperado deste navegador.
                <button onClick={descartarRascunho} className="ml-auto font-bold underline">Descartar e começar de novo</button>
              </div>
            )}
            {aviso && <div className="text-sm font-bold rounded-lg bg-red-50 dark:bg-red-900/20 text-red-700 dark:text-red-400 p-2">{aviso}</div>}

            <Secao id="cab" titulo="Dados do checklist" aberta={aberta} setAberta={setAberta}>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <div className="col-span-2"><label className={labelCls}>Placa *</label>
                  <select value={form.placa} onChange={(e) => escolherPlaca(e.target.value)} className={inputCls}>
                    <option value="">Selecione a placa...</option>
                    {placas.map((v) => <option key={v.id} value={v.placa}>{v.placa} · {v.tipo || "-"} · {v.modulo || "-"}</option>)}
                  </select>
                </div>
                <div className="col-span-2"><label className={labelCls}>Tipo de caminhão *</label>
                  <div className="grid grid-cols-4 gap-1">
                    {TIPOS_CHECKLIST_MECANICO.map((t) => (
                      <button key={t} type="button" onClick={() => escolherTipo(t)}
                        className={cn("py-2 rounded-md border text-[11px] font-black uppercase", form.tipo === t ? "bg-green-700 border-green-700 text-white" : "border-zinc-200 dark:border-zinc-700 text-zinc-500")}>{t}</button>
                    ))}
                  </div>
                </div>
                <div className="col-span-2"><label className={labelCls}>Entrada ou liberação *</label>
                  <div className="grid grid-cols-2 gap-1">
                    {["ENTRADA", "LIBERAÇÃO"].map((m) => (
                      <button key={m} type="button" onClick={() => setCampo("movimento", m)}
                        className={cn("py-2 rounded-md border text-[11px] font-black", form.movimento === m ? "bg-green-700 border-green-700 text-white" : "border-zinc-200 dark:border-zinc-700 text-zinc-500")}>{m}</button>
                    ))}
                  </div>
                </div>
                <div><label className={labelCls}>Data *</label><input type="date" max={hojeISO()} value={form.data_checklist} onChange={(e) => setCampo("data_checklist", e.target.value)} className={inputCls} /></div>
                <div><label className={labelCls}>Hora início</label><input type="time" value={form.hora_inicio} onChange={(e) => setCampo("hora_inicio", e.target.value)} className={inputCls} /></div>
                <div className="col-span-2"><label className={labelCls}>Turno</label>
                  <select value={form.turno} onChange={(e) => setCampo("turno", e.target.value)} className={inputCls}><option value="">-</option>{TURNOS.map((t) => <option key={t} value={t}>{t}</option>)}</select>
                </div>
                {([["km", "foto_km", "KM", "Foto do KM"], ["horimetro", "foto_horimetro", "Horímetro", "Foto do horímetro"]] as const).map(([campo, foto, rot, rotFoto]) => (
                  <div key={campo} className="col-span-2 flex gap-2 items-end">
                    <div className="flex-1"><label className={labelCls}>{rot}</label><input inputMode="decimal" value={form[campo]} onChange={(e) => setCampo(campo, e.target.value)} className={inputCls} /></div>
                    {form[foto] ? (
                      <div className="relative w-20 h-16 rounded border border-zinc-200 dark:border-zinc-700 overflow-hidden bg-zinc-100 shrink-0" title={rotFoto}>
                        <img src={form[foto]} alt={rotFoto} className="w-full h-full object-cover" />
                        <button type="button" onClick={() => { if (confirm(`Remover a ${rotFoto.toLowerCase()}?`)) setCampo(foto, ""); }} className="absolute top-0.5 right-0.5 bg-red-600 text-white rounded-full p-0.5"><X size={10} /></button>
                      </div>
                    ) : (
                      <label className="w-20 h-16 rounded border-2 border-dashed border-zinc-300 dark:border-zinc-700 flex flex-col items-center justify-center text-[9px] font-bold text-zinc-500 cursor-pointer hover:bg-zinc-50 dark:hover:bg-zinc-900 shrink-0 text-center leading-tight">
                        <ImagePlus size={14} /> {rotFoto}
                        <input type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(e) => { void fotoPainel(foto, e.target.files); e.target.value = ""; }} />
                      </label>
                    )}
                  </div>
                ))}
                <div className="col-span-2"><label className={labelCls}>Executante (mecânico) *</label>
                  <select value={form.mecanico_id} onChange={(e) => setCampo("mecanico_id", e.target.value)} className={inputCls}>
                    <option value="">Selecione o mecânico...</option>
                    {opcoesMec.map((m) => <option key={m.id} value={m.id}>{rotuloColaborador({ nome: m.nome, matricula: m.matricula })}</option>)}
                  </select>
                </div>
                {(form.auxiliares_ids || []).map((idAux, k) => (
                  <div key={k} className="col-span-2"><label className={labelCls}>{k + 2}º executante (mecânico)</label>
                    <div className="flex gap-2 items-center">
                      <select value={idAux} onChange={(e) => { const v = e.target.value; setForm((p) => ({ ...p, auxiliares_ids: p.auxiliares_ids.map((x, j) => (j === k ? v : x)) })); }} className={inputCls}>
                        <option value="">Selecione o mecânico...</option>
                        {opcoesMec.filter((m) => m.id === idAux || (m.id !== form.mecanico_id && !form.auxiliares_ids.includes(m.id))).map((m) => <option key={m.id} value={m.id}>{rotuloColaborador({ nome: m.nome, matricula: m.matricula })}</option>)}
                      </select>
                      <button type="button" title="Remover mecânico" onClick={() => setForm((p) => ({ ...p, auxiliares_ids: p.auxiliares_ids.filter((_, j) => j !== k) }))}
                        className="p-2 rounded border border-zinc-300 dark:border-zinc-700 text-red-600 shrink-0"><Trash2 size={14} /></button>
                    </div>
                  </div>
                ))}
                <div className="col-span-2 flex items-end">
                  <button type="button" onClick={() => setForm((p) => ({ ...p, auxiliares_ids: [...(p.auxiliares_ids || []), ""] }))}
                    className="w-full py-2 rounded border border-dashed border-zinc-300 dark:border-zinc-700 text-xs font-bold text-zinc-600 dark:text-zinc-300 flex items-center justify-center gap-1.5 hover:bg-zinc-50 dark:hover:bg-zinc-900">
                    <Plus size={13} /> Adicionar mecânico executante
                  </button>
                </div>
                {veiculo && <p className="col-span-2 md:col-span-4 text-xs text-zinc-500">{veiculo.tipo || "-"}{veiculo.modelo ? ` · ${veiculo.modelo}` : ""}{veiculo.modulo ? ` · ${veiculo.modulo}` : ""}</p>}
              </div>
            </Secao>

            {secoes.map((s) => {
              const feitos = s.itens.filter((it) => form.respostas[it.id]?.r).length;
              const ncs = s.itens.filter((it) => respostaGeraBacklog(form.respostas[it.id]?.r)).length;
              return (
                <Secao key={s.id} id={s.id} titulo={s.titulo} aberta={aberta} setAberta={setAberta}
                  info={<span className="flex items-center gap-2 text-xs">{ncs > 0 && <span className="px-1.5 rounded bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400 font-bold">{ncs} NC</span>}
                    {feitos === s.itens.length ? <CheckCircle2 size={16} className="text-green-600" /> : <span className="text-zinc-500">{feitos}/{s.itens.length}</span>}</span>}>
                  <button type="button" onClick={() => marcarRestantes(s.id)} className="w-full mb-2 py-2 rounded-lg border border-green-600/40 text-green-700 dark:text-green-400 text-xs font-bold hover:bg-green-50 dark:hover:bg-green-900/20">
                    {s.itens[0]?.pneu ? "Marcar os que faltam como Normal (N)" : "Marcar os que faltam como Conforme"}
                  </button>
                  <div className="divide-y divide-zinc-100 dark:divide-zinc-800">
                    {s.itens.map((it) => {
                      const r = form.respostas[it.id];
                      const ops: RespostaChecklist[] = it.pneu ? ["N", "M", "F", "NA"] : ["C", "NC", "NA"];
                      return (
                        <div key={it.id} className={cn("py-2", respostaGeraBacklog(r?.r) && "bg-red-50/60 dark:bg-red-950/20 -mx-2 px-2 rounded")}>
                          <div className="flex items-start gap-3">
                            <p className="flex-1 text-sm dark:text-zinc-200"><b className="text-zinc-500 mr-1">{it.num}</b>{it.grupo}{it.campo && <> · <b className="dark:text-white">{it.campo}</b></>}</p>
                            <div className="flex gap-1 shrink-0">
                              {ops.map((op) => (
                                <button key={op} type="button" onClick={() => setResp(it.id, { r: op })}
                                  className={cn("w-11 py-1.5 rounded-md border text-xs font-black",
                                    r?.r === op
                                      ? (op === "C" || op === "N" ? "bg-green-600 border-green-600 text-white" : op === "M" ? "bg-amber-500 border-amber-500 text-white" : op === "NA" ? "bg-zinc-500 border-zinc-500 text-white" : "bg-red-600 border-red-600 text-white")
                                      : "border-zinc-200 dark:border-zinc-700 text-zinc-500 hover:bg-zinc-50 dark:hover:bg-zinc-900")}>
                                  {op}
                                </button>
                              ))}
                            </div>
                          </div>
                          {respostaGeraBacklog(r?.r) && blocoDefeito(
                            it.id, r.obs || "", r.crit === "A" ? "A" : "B", r.fotos || [],
                            (v) => setResp(it.id, { obs: v }), (v) => setResp(it.id, { crit: v }), (f) => setResp(it.id, { fotos: f }),
                            r.r === "F" ? "Pneu em fim de vida vai para o Backlog. Descreva e coloque a foto." : "Este item vai para o Backlog. Descreva o defeito e coloque a foto.",
                            "Qual o defeito e a ação necessária?",
                          )}
                        </div>
                      );
                    })}
                  </div>
                </Secao>
              );
            })}

            {form.tipo && (
              <Secao id="pend" titulo="Pendências adicionais" aberta={aberta} setAberta={setAberta} info={<span className="text-xs text-zinc-500">{nPend}</span>}>
                <p className="text-xs text-zinc-500 mb-2">Algo que não está no checklist? Adicione aqui. Cada pendência vira um backlog.</p>
                <div className="space-y-2">
                  {form.pendencias.map((p, k) => (
                    <div key={p.id} className="rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50/50 dark:bg-amber-950/10 p-2">
                      <div className="flex items-center">
                        <span className="text-xs font-black text-amber-700 dark:text-amber-400">Pendência {k + 1}</span>
                        <button type="button" onClick={() => setForm((f) => ({ ...f, pendencias: f.pendencias.filter((x) => x.id !== p.id) }))} className="ml-auto p-1 text-red-600" title="Remover pendência"><Trash2 size={14} /></button>
                      </div>
                      {blocoDefeito(
                        `pend:${p.id}`, p.desc, p.crit === "A" ? "A" : "B", p.fotos || [],
                        (v) => setPend(p.id, { desc: v }), (v) => setPend(p.id, { crit: v }), (f) => setPend(p.id, { fotos: f }),
                        "Vai para o Backlog. Descreva a pendência e coloque a foto.", "Ex.: para-choque amassado lado esquerdo",
                      )}
                    </div>
                  ))}
                </div>
                <button type="button" onClick={() => setForm((f) => ({ ...f, pendencias: [...f.pendencias, { id: novoId(), desc: "", crit: "B", fotos: [] }] }))}
                  className="mt-2 w-full py-2 rounded-lg border border-dashed border-amber-500 text-amber-700 dark:text-amber-400 text-xs font-bold inline-flex items-center justify-center gap-1">
                  <Plus size={14} /> Adicionar pendência
                </button>
              </Secao>
            )}

            {form.tipo && (
              <>
                <button onClick={finalizar} className="w-full py-3 rounded-xl bg-green-700 hover:bg-green-800 text-white text-sm font-black">Finalizar checklist</button>
                <p className="text-xs text-zinc-500 text-center">Abre a ficha com tudo o que foi lançado para o mecânico conferir, concordar e assinar.</p>
              </>
            )}
          </div>
        )}

        {etapa === "conferir" && revisao && (
          <div className="p-4 space-y-4">
            <div className="overflow-x-auto border border-zinc-200 dark:border-zinc-800 rounded-lg bg-white">
              <div style={{ width: 800, margin: "0 auto" }} dangerouslySetInnerHTML={{ __html: htmlFichaChecklistMecanico({ ...revisao, assinatura_mecanico: assinatura || null }, { logoUrl: LOGO, aguardandoAssinatura: true }) }} />
            </div>
            <label className="flex items-start gap-3 p-3 rounded-lg border border-zinc-200 dark:border-zinc-800">
              <input type="checkbox" checked={concordo} onChange={(e) => setConcordo(e.target.checked)} className="mt-0.5 w-5 h-5 accent-green-700" />
              <span className="text-sm font-semibold dark:text-zinc-200">Eu, {revisao.mecanico}, conferi a ficha e concordo com todos os dados lançados neste checklist.</span>
            </label>
            <div className="max-w-xl"><SignaturePad value={assinatura} onChange={setAssinatura} label="Assinatura do mecânico" required /></div>
            <div className="flex flex-wrap gap-2">
              <button disabled={salvando} onClick={() => setEtapa("form")} className="px-4 py-2.5 rounded-lg border border-zinc-300 dark:border-zinc-700 text-sm font-bold dark:text-zinc-200 disabled:opacity-50">Voltar e corrigir</button>
              <button disabled={salvando || !concordo || !assinatura} onClick={salvar} className="px-4 py-2.5 rounded-lg bg-green-700 text-white text-sm font-black disabled:opacity-40 inline-flex items-center gap-2">
                {salvando && <Loader2 size={16} className="animate-spin" />}
                {salvando ? progresso || "Salvando..." : cont.nc + nPend > 0 ? `Assinar e salvar (${cont.nc + nPend} backlog${cont.nc + nPend > 1 ? "s" : ""})` : "Assinar e salvar"}
              </button>
            </div>
          </div>
        )}

        {etapa === "salvo" && revisao && (
          <div className="p-4 space-y-4">
            <div className="rounded-lg bg-green-50 dark:bg-green-900/20 text-green-800 dark:text-green-300 p-3 text-sm font-bold flex items-center gap-2">
              <CheckCircle2 size={18} /> Checklist registrado{cont.nc + nPend > 0 ? ` · ${cont.nc + nPend} backlog${cont.nc + nPend > 1 ? "s" : ""} gerado${cont.nc + nPend > 1 ? "s" : ""}` : ""}.
            </div>
            <div className="flex gap-2">
              <button onClick={baixarPdf} disabled={gerandoPdf} className="px-4 py-2.5 rounded-lg bg-green-700 text-white text-sm font-bold inline-flex items-center gap-2 disabled:opacity-50">
                {gerandoPdf ? <Loader2 size={16} className="animate-spin" /> : <Download size={16} />} Baixar ficha PDF
              </button>
              <button onClick={onClose} className="px-4 py-2.5 rounded-lg border border-zinc-300 dark:border-zinc-700 text-sm font-bold dark:text-zinc-200">Fechar</button>
            </div>
            <div className="overflow-x-auto border border-zinc-200 dark:border-zinc-800 rounded-lg bg-white">
              <div style={{ width: 800, margin: "0 auto" }} dangerouslySetInnerHTML={{ __html: htmlFichaChecklistMecanico(revisao, { logoUrl: LOGO }) }} />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function Secao({ id, titulo, info, aberta, setAberta, children }: { id: string; titulo: string; info?: ReactNode; aberta: string | null; setAberta: (f: (s: string | null) => string | null) => void; children: ReactNode }) {
  const on = aberta === id;
  return (
    <div id={`ck-sec-${id}`} className="rounded-lg border border-zinc-200 dark:border-zinc-800 scroll-mt-2">
      <button type="button" onClick={() => setAberta((s) => (s === id ? null : id))} className="w-full flex items-center gap-2 p-3 text-left">
        {on ? <ChevronDown size={16} className="text-zinc-400" /> : <ChevronRight size={16} className="text-zinc-400" />}
        <span className="flex-1 font-bold text-sm dark:text-white">{titulo}</span>
        {info}
      </button>
      {on && <div className="px-3 pb-3">{children}</div>}
    </div>
  );
}
