"use client";

// Lançamento da Inspeção de Frota MEC pelo site (o app do celular continua sendo o lançamento
// de campo). Mesmo checklist, mesmas regras e a mesma gravação do app:
//   dados da inspeção → checklist C/NC/NA (NC pede defeito, criticidade e foto) → Finalizar →
//   ficha de conferência → "conferi e concordo" + assinatura do mecânico → grava.
// O banco (trigger) gera os backlogs dos itens NC e marca o calendário, igual ao app.
//
// As fotos e a assinatura sobem para o Storage ANTES de gravar a inspeção: no site não há fila
// offline, então só grava quando tudo já está no servidor. O id da inspeção e de cada backlog
// nasce aqui; reenviar não duplica (23505 = já gravada).
// Rascunho automático neste navegador (localStorage, por usuário e placa).
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { CheckCircle2, ChevronDown, ChevronRight, ClipboardCheck, Download, ImagePlus, Loader2, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useAuth } from "@/components/auth-context";
import { SignaturePad } from "@/components/SignaturePad";
import { createClient } from "@/utils/supabase/client";
import { BUCKET_FOTOS_CAMPO } from "@/lib/fotosEnvio";
import { dataUrlParaBytes, extensaoDe, sha256, validarAnexo } from "@/lib/rascunhos-nucleo";
import { rotuloColaborador } from "@/lib/colaboradores";
import { salvarOuCompartilharBlob } from "@/lib/pdf-share";
import {
  TIPOS_INSPECAO_MEC,
  VERSAO_CHECKLIST_MEC,
  rotuloItemInspecaoMec,
  secoesInspecaoMec,
  tipoInspecaoDoEquipamento,
  type RespostaItem,
  type TipoInspecaoMec,
} from "@/lib/inspecaoFrotaMec";
import { gerarBlobFichaInspecaoMec, htmlFichaInspecaoMec, numeroInspecaoMec, type InspecaoMecParaFicha } from "@/lib/fichaInspecaoMec";

export type VeiculoSite = { id: string; placa: string; tipo: string | null; modulo: string | null };
export type MecanicoSite = { id: string; nome: string; matricula: string | null };

const MAX_FOTOS = 3;
const TURNOS = ["1º TURNO", "2º TURNO", "3º TURNO", "ADMINISTRATIVO"];
const LOGO = "/logo-eunaman-full.png";
const RASCUNHO_VALIDADE_MS = 3 * 86_400_000;

type Resp = { r: RespostaItem; obs?: string; crit?: "A" | "B"; fotos?: string[]; backlog_id?: string };
type Form = {
  id: string; placa: string; equipamento_id: string | null; tipo: TipoInspecaoMec | "";
  data_inspecao: string; hora_inicio: string; km_inicial: string; km_final: string; horimetro: string;
  numero_os: string; frota_prefixo: string; turno: string; mecanico_id: string; motorista: string;
  respostas: Record<string, Resp>;
};

const pad = (n: number) => String(n).padStart(2, "0");
const hojeISO = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const agoraHora = () => { const d = new Date(); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const novoId = () => (globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c: any) => (c ^ (Math.random() * 16) >> (c / 4)).toString(16)));
const normalizar = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toUpperCase();

/** "12.345,6" / "12345.6" → número; vazio → null; inválido → NaN. */
function numeroBR(v: string): number | null {
  const s = String(v || "").trim();
  if (!s) return null;
  const t = s.includes(",") ? s.replace(/\./g, "").replace(",", ".") : s;
  const n = Number(t);
  return Number.isFinite(n) ? n : NaN;
}

/** Reduz a foto (lado maior 1600 px, JPEG 0,82) — mesmo tamanho que o app manda. */
function comprimirFoto(arquivo: File): Promise<string> {
  return new Promise((ok, erro) => {
    const leitor = new FileReader();
    leitor.onerror = () => erro(new Error("Não foi possível ler a imagem."));
    leitor.onload = () => {
      const img = new Image();
      img.onerror = () => erro(new Error("Arquivo de imagem inválido."));
      img.onload = () => {
        const max = 1600;
        const k = Math.min(1, max / Math.max(img.width, img.height));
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

/** Sobe a imagem (base64) para fotos-campo/inspecao-frota-mec/<hash>.<ext> e devolve o endereço público. */
async function enviarImagem(dataUrl: string): Promise<string> {
  if (!dataUrl.startsWith("data:image")) return dataUrl;
  const { mime, bytes } = dataUrlParaBytes(dataUrl);
  const invalido = validarAnexo(mime, bytes.length);
  if (invalido) throw new Error(invalido);
  const caminho = `inspecao-frota-mec/${await sha256(bytes)}.${extensaoDe(mime)}`;
  const sb = createClient();
  const { error } = await sb.storage.from(BUCKET_FOTOS_CAMPO).upload(caminho, new Blob([bytes as BlobPart], { type: mime }), { contentType: mime, upsert: false });
  // Mesmo hash = mesma imagem já enviada: não é erro.
  if (error && !/exist|duplicate|409/i.test(`${error.message} ${(error as any).statusCode ?? ""}`)) throw new Error(`Falha ao enviar foto: ${error.message}`);
  return sb.storage.from(BUCKET_FOTOS_CAMPO).getPublicUrl(caminho).data.publicUrl;
}

export default function NovaInspecaoMecSite({
  frota, mecanicos, placaInicial, onClose, onSalva,
}: { frota: VeiculoSite[]; mecanicos: MecanicoSite[]; placaInicial?: string | null; onClose: () => void; onSalva: () => void }) {
  const { user, profile, filialId } = useAuth();
  const uid = user?.id || "anon";
  const chaveRascunho = (placa: string) => `eunaman_inspecao_mec_site:${uid}:${placa}`;

  const veiculosComChecklist = useMemo(() => frota.filter((v) => tipoInspecaoDoEquipamento(v.tipo)), [frota]);

  const mecanicoDoUsuario = () => {
    const nome = normalizar(String(profile?.full_name || ""));
    if (!nome) return "";
    const exato = mecanicos.find((c) => normalizar(c.nome) === nome);
    return exato?.id || "";
  };

  const formNovo = (placa: string): Form | null => {
    const v = frota.find((x) => x.placa === placa);
    const tipo = v ? tipoInspecaoDoEquipamento(v.tipo) : null;
    if (!v || !tipo) return null;
    return {
      id: novoId(), placa: v.placa, equipamento_id: v.id, tipo, data_inspecao: hojeISO(), hora_inicio: agoraHora(),
      km_inicial: "", km_final: "", horimetro: "", numero_os: "", frota_prefixo: "", turno: "", mecanico_id: mecanicoDoUsuario(), motorista: "",
      respostas: {},
    };
  };

  const [form, setForm] = useState<Form | null>(null);
  const [recuperado, setRecuperado] = useState(false);
  const [aberta, setAberta] = useState<string | null>("cab");
  const [etapa, setEtapa] = useState<"form" | "conferir" | "salva">("form");
  const [revisao, setRevisao] = useState<InspecaoMecParaFicha | null>(null);
  const [concordo, setConcordo] = useState(false);
  const [assinatura, setAssinatura] = useState("");
  const [salvando, setSalvando] = useState(false);
  const [progresso, setProgresso] = useState("");
  const [gerandoPdf, setGerandoPdf] = useState(false);
  const [aviso, setAviso] = useState("");
  const topo = useRef<HTMLDivElement>(null);

  const escolherPlaca = (placa: string) => {
    if (!placa) { setForm(null); return; }
    try {
      const salvo = JSON.parse(localStorage.getItem(chaveRascunho(placa)) || "null");
      if (salvo?.form?.placa === placa && Date.now() - Number(salvo.em || 0) < RASCUNHO_VALIDADE_MS) {
        setForm(salvo.form);
        setRecuperado(true);
        setAberta("cab");
        return;
      }
    } catch {}
    setRecuperado(false);
    setForm(formNovo(placa));
    setAberta("cab");
  };

  useEffect(() => { if (placaInicial) escolherPlaca(placaInicial); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Rascunho automático (sem as fotos se não couber no armazenamento do navegador).
  useEffect(() => {
    if (!form || etapa === "salva") return;
    const t = setTimeout(() => {
      try { localStorage.setItem(chaveRascunho(form.placa), JSON.stringify({ em: Date.now(), form })); }
      catch {
        try {
          const semFotos = { ...form, respostas: Object.fromEntries(Object.entries(form.respostas).map(([k, r]) => [k, { ...r, fotos: [] }])) };
          localStorage.setItem(chaveRascunho(form.placa), JSON.stringify({ em: Date.now(), form: semFotos }));
        } catch {}
      }
    }, 600);
    return () => clearTimeout(t);
  }, [form, etapa]); // eslint-disable-line react-hooks/exhaustive-deps

  const descartarRascunho = () => {
    if (!form) return;
    if (!confirm("Descartar o que foi preenchido nesta inspeção?")) return;
    try { localStorage.removeItem(chaveRascunho(form.placa)); } catch {}
    setRecuperado(false);
    setForm(formNovo(form.placa));
    setAberta("cab");
  };

  const fechar = () => {
    if (salvando) return;
    if (etapa !== "salva" && form && Object.keys(form.respostas).length > 0
        && !confirm("Fechar a inspeção? O que foi preenchido fica salvo como rascunho neste navegador.")) return;
    onClose();
  };

  const secoes = useMemo(() => (form?.tipo ? secoesInspecaoMec(form.tipo as TipoInspecaoMec) : []), [form?.tipo]);
  const total = useMemo(() => secoes.reduce((n, s) => n + s.itens.length, 0), [secoes]);
  const cont = useMemo(() => {
    let c = 0, nc = 0, na = 0;
    for (const r of Object.values(form?.respostas || {})) { if (r?.r === "C") c++; else if (r?.r === "NC") nc++; else if (r?.r === "NA") na++; }
    return { c, nc, na, feitos: c + nc + na };
  }, [form?.respostas]);

  const setCampo = (k: keyof Form, v: string) => setForm((f) => (f ? { ...f, [k]: v } : f));
  const setResp = (id: string, patch: Partial<Resp>) => setForm((f) => {
    if (!f) return f;
    const atual = f.respostas[id] || ({} as Resp);
    const novo = { ...atual, ...patch } as Resp;
    if (patch.r && patch.r !== "NC") { delete novo.obs; delete novo.fotos; delete novo.crit; }
    if (patch.r === "NC" && !novo.crit) novo.crit = "B";
    return { ...f, respostas: { ...f.respostas, [id]: novo } };
  });
  const marcarRestantes = (secaoId: string) => {
    const s = secoes.find((x) => x.id === secaoId);
    if (!s) return;
    setForm((f) => {
      if (!f) return f;
      const r = { ...f.respostas };
      for (const it of s.itens) if (!r[it.id]?.r) r[it.id] = { r: "C" };
      return { ...f, respostas: r };
    });
    const i = secoes.findIndex((x) => x.id === secaoId);
    setAberta(secoes[i + 1]?.id || null);
  };

  const adicionarFotos = async (itemId: string, arquivos: FileList | null) => {
    if (!arquivos?.length) return;
    const atuais = form?.respostas[itemId]?.fotos || [];
    const livres = MAX_FOTOS - atuais.length;
    if (livres <= 0) { alert(`Máximo de ${MAX_FOTOS} fotos por item.`); return; }
    try {
      const novas: string[] = [];
      for (const a of Array.from(arquivos).slice(0, livres)) novas.push(await comprimirFoto(a));
      setResp(itemId, { fotos: [...atuais, ...novas] });
    } catch (e: any) {
      alert(e?.message || String(e));
    }
  };

  const validar = () => {
    if (!form) return null;
    const tipo = form.tipo as TipoInspecaoMec;
    const erro = (msg: string, secao: string | null) => { setAviso(msg); setAberta(secao); topo.current?.scrollIntoView({ behavior: "smooth" }); return null; };
    if (!form.data_inspecao) return erro("Informe a data da inspeção.", "cab");
    if (form.data_inspecao > hojeISO()) return erro("A data da inspeção não pode ser futura.", "cab");
    const mec = mecanicos.find((m) => m.id === form.mecanico_id);
    if (!mec) return erro("Selecione o mecânico responsável.", "cab");
    const kmI = numeroBR(form.km_inicial), kmF = numeroBR(form.km_final), hor = numeroBR(form.horimetro);
    if ([kmI, kmF, hor].some((n) => n !== null && Number.isNaN(n))) return erro("KM ou horímetro inválido. Use só números (ex.: 12345,6).", "cab");
    if (kmI !== null && kmF !== null && kmF < kmI) return erro("O KM final não pode ser menor que o KM inicial.", "cab");
    for (const s of secoes) for (const it of s.itens) {
      const r = form.respostas[it.id];
      const nome = s.id === "seg" ? "de segurança" : it.id;
      if (!r?.r) return erro(`Falta responder: ${s.id === "seg" ? s.titulo : `${it.id} ${it.texto}`}`, s.id);
      if (r.r === "NC" && !String(r.obs || "").trim()) return erro(`Descreva o defeito do item ${nome}.`, s.id);
      if (r.r === "NC" && !(r.fotos || []).length) return erro(`Coloque a foto do item ${nome} (não conforme).`, s.id);
    }
    setAviso("");
    return { tipo, mec, kmI, kmF, hor };
  };

  const finalizar = () => {
    const v = validar();
    if (!v || !form) return;
    const respostas: InspecaoMecParaFicha["respostas"] = {};
    for (const s of secoes) for (const it of s.itens) {
      const r = form.respostas[it.id];
      respostas[it.id] = r.r === "NC" ? { r: "NC", obs: String(r.obs || "").trim(), crit: r.crit === "A" ? "A" : "B", fotos: r.fotos || [] } : { r: r.r };
    }
    setRevisao({
      id: form.id, placa: form.placa, tipo_checklist: v.tipo, data_inspecao: form.data_inspecao,
      hora_inicio: form.hora_inicio || null, hora_fim: agoraHora(),
      frota_prefixo: form.frota_prefixo.trim() || null, numero_os: form.numero_os.trim() || null,
      km_inicial: v.kmI, km_final: v.kmF, horimetro: v.hor, motorista: form.motorista.trim() || null,
      mecanico: v.mec.nome, mecanico_matricula: v.mec.matricula || null, turno: form.turno || null,
      modulo: frota.find((x) => x.placa === form.placa)?.modulo || null, respostas,
      qtd_conforme: cont.c, qtd_nc: cont.nc, qtd_na: cont.na, total_itens: total,
    });
    setConcordo(false);
    setAssinatura("");
    setEtapa("conferir");
    topo.current?.scrollIntoView();
  };

  const salvar = async () => {
    if (!form || !revisao) return;
    if (!concordo) { alert("Marque que conferiu a ficha e concorda com os dados."); return; }
    if (!assinatura) { alert("Falta a assinatura do mecânico."); return; }
    const v = validar();
    if (!v) { setEtapa("form"); return; }
    setSalvando(true);
    try {
      const respostas: Record<string, any> = {};
      const nFotos = Object.values(form.respostas).reduce((n, r) => n + (r.r === "NC" ? (r.fotos || []).length : 0), 0);
      let enviadas = 0;
      for (const s of secoes) for (const it of s.itens) {
        const r = form.respostas[it.id];
        if (r.r !== "NC") { respostas[it.id] = { r: r.r }; continue; }
        const fotos: string[] = [];
        for (const f of r.fotos || []) {
          setProgresso(`Enviando fotos ${++enviadas}/${nFotos}...`);
          fotos.push(await enviarImagem(f));
        }
        const obs = String(r.obs || "").trim();
        respostas[it.id] = { r: "NC", obs, crit: r.crit === "A" ? "A" : "B", fotos, backlog_id: r.backlog_id || novoId(), desc: `INSPEÇÃO FROTA MEC - ${rotuloItemInspecaoMec(v.tipo, it.id)} | ${obs}` };
      }
      setProgresso("Enviando assinatura...");
      const assinaturaUrl = await enviarImagem(assinatura);
      const concordouEm = new Date().toISOString();
      setProgresso("Gravando a inspeção...");
      const payload = {
        id: form.id, placa: form.placa, equipamento_id: form.equipamento_id, tipo_checklist: v.tipo, versao_checklist: VERSAO_CHECKLIST_MEC,
        data_inspecao: form.data_inspecao, hora_inicio: revisao.hora_inicio, hora_fim: revisao.hora_fim,
        frota_prefixo: revisao.frota_prefixo, numero_os: revisao.numero_os, km_inicial: v.kmI, km_final: v.kmF, horimetro: v.hor,
        motorista: revisao.motorista, mecanico: v.mec.nome, mecanico_matricula: v.mec.matricula || null, turno: form.turno || null,
        respostas, total_itens: total, qtd_conforme: cont.c, qtd_nc: cont.nc, qtd_na: cont.na,
        resultado: cont.nc > 0 ? "com_pendencia" : "aprovado",
        veiculo_liberado: null, prioridade_nc: null, servico_executado: null, pecas_utilizadas: null, pendencias_retorno: null,
        data_prevista: null, observacoes: null, supervisor: null,
        assinatura_mecanico: assinaturaUrl, concordou_em: concordouEm,
        criado_por_nome: String(profile?.full_name || "").trim() || null, filial_id: filialId || "MATRIZ",
      };
      const { error } = await createClient().from("inspecao_frota_mec").insert(payload);
      if (error && error.code !== "23505") throw new Error(error.message);
      try { localStorage.removeItem(chaveRascunho(form.placa)); } catch {}
      setRevisao({ ...revisao, respostas, assinatura_mecanico: assinaturaUrl, concordou_em: concordouEm });
      setEtapa("salva");
      onSalva();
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
      const blob = await gerarBlobFichaInspecaoMec(revisao, { logoUrl: LOGO });
      await salvarOuCompartilharBlob(blob, `Inspecao_${revisao.placa}_${revisao.data_inspecao}_${numeroInspecaoMec(revisao)}.pdf`, `Inspeção ${revisao.placa}`, "Ficha de Inspeção de Frota", "download");
    } catch (e: any) {
      alert("Erro ao gerar o PDF: " + (e?.message || String(e)));
    } finally {
      setGerandoPdf(false);
    }
  };

  const inputCls = "w-full px-3 py-2 text-sm bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-lg outline-none focus:ring-2 focus:ring-green-500 dark:text-white";
  const labelCls = "block text-[10px] font-bold uppercase text-zinc-500 mb-1";
  const opcoesMec = useMemo(() => mecanicos.slice().sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR")), [mecanicos]);

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-start justify-center p-4 overflow-y-auto">
      <div ref={topo} className="bg-white dark:bg-zinc-950 rounded-xl border border-zinc-200 dark:border-zinc-800 w-full max-w-4xl my-4">
        <div className="sticky top-0 z-10 bg-white dark:bg-zinc-950 rounded-t-xl flex items-center gap-3 p-4 border-b border-zinc-200 dark:border-zinc-800">
          <ClipboardCheck size={20} className="text-green-700" />
          <div className="flex-1">
            <h3 className="font-bold dark:text-white">{form ? `Inspeção ${form.placa} · ${TIPOS_INSPECAO_MEC[form.tipo as TipoInspecaoMec] || ""}` : "Nova inspeção de frota"}</h3>
            {form && etapa === "form" && (
              <div className="flex items-center gap-3 text-xs mt-0.5">
                <span className="text-zinc-500">{cont.feitos}/{total} itens</span>
                <span className="text-green-600 font-bold">C {cont.c}</span>
                <span className="text-red-600 font-bold">NC {cont.nc}</span>
                <span className="text-zinc-500 font-bold">NA {cont.na}</span>
                <div className="flex-1 max-w-[200px] h-1.5 rounded bg-zinc-200 dark:bg-zinc-800 overflow-hidden"><div className="h-full bg-green-600" style={{ width: `${total ? (cont.feitos / total) * 100 : 0}%` }} /></div>
              </div>
            )}
          </div>
          <button onClick={fechar} className="p-1.5 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-900"><X size={18} /></button>
        </div>

        {etapa === "form" && (
          <div className="p-4 space-y-3">
            {!placaInicial && (
              <div>
                <label className={labelCls}>Placa *</label>
                <select value={form?.placa || ""} onChange={(e) => escolherPlaca(e.target.value)} className={inputCls}>
                  <option value="">Selecione a placa...</option>
                  {veiculosComChecklist.map((v) => <option key={v.id} value={v.placa}>{v.placa} · {v.tipo || "-"} · {v.modulo || "-"}</option>)}
                </select>
              </div>
            )}
            {recuperado && (
              <div className="flex items-center gap-2 text-xs rounded-lg bg-amber-50 dark:bg-amber-900/20 text-amber-800 dark:text-amber-300 p-2">
                Rascunho recuperado deste navegador.
                <button onClick={descartarRascunho} className="ml-auto font-bold underline">Descartar e começar de novo</button>
              </div>
            )}
            {aviso && <div className="text-sm font-bold rounded-lg bg-red-50 dark:bg-red-900/20 text-red-700 dark:text-red-400 p-2">{aviso}</div>}

            {form && (
              <>
                <Secao id="cab" titulo="Dados da inspeção" aberta={aberta} setAberta={setAberta} info={<span className="text-xs text-zinc-500">{form.data_inspecao.split("-").reverse().join("/")}</span>}>
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                    <div><label className={labelCls}>Data *</label><input type="date" max={hojeISO()} value={form.data_inspecao} onChange={(e) => setCampo("data_inspecao", e.target.value)} className={inputCls} /></div>
                    <div><label className={labelCls}>Hora início</label><input type="time" value={form.hora_inicio} onChange={(e) => setCampo("hora_inicio", e.target.value)} className={inputCls} /></div>
                    <div><label className={labelCls}>KM inicial</label><input inputMode="decimal" value={form.km_inicial} onChange={(e) => setCampo("km_inicial", e.target.value)} className={inputCls} /></div>
                    <div><label className={labelCls}>KM final</label><input inputMode="decimal" value={form.km_final} onChange={(e) => setCampo("km_final", e.target.value)} className={inputCls} /></div>
                    <div><label className={labelCls}>Horímetro</label><input inputMode="decimal" value={form.horimetro} onChange={(e) => setCampo("horimetro", e.target.value)} className={inputCls} /></div>
                    <div><label className={labelCls}>O.S.</label><input value={form.numero_os} onChange={(e) => setCampo("numero_os", e.target.value)} className={inputCls} /></div>
                    <div><label className={labelCls}>Frota / prefixo</label><input value={form.frota_prefixo} onChange={(e) => setCampo("frota_prefixo", e.target.value)} className={inputCls} /></div>
                    <div><label className={labelCls}>Turno</label>
                      <select value={form.turno} onChange={(e) => setCampo("turno", e.target.value)} className={inputCls}><option value="">-</option>{TURNOS.map((t) => <option key={t} value={t}>{t}</option>)}</select>
                    </div>
                    <div className="col-span-2"><label className={labelCls}>Mecânico responsável *</label>
                      <select value={form.mecanico_id} onChange={(e) => setCampo("mecanico_id", e.target.value)} className={inputCls}>
                        <option value="">Selecione o mecânico...</option>
                        {opcoesMec.map((m) => <option key={m.id} value={m.id}>{rotuloColaborador({ nome: m.nome, matricula: m.matricula })}</option>)}
                      </select>
                    </div>
                    <div className="col-span-2"><label className={labelCls}>Motorista / operador</label><input value={form.motorista} onChange={(e) => setCampo("motorista", e.target.value)} className={inputCls} /></div>
                  </div>
                </Secao>

                {secoes.map((s) => {
                  const feitos = s.itens.filter((it) => form.respostas[it.id]?.r).length;
                  const ncs = s.itens.filter((it) => form.respostas[it.id]?.r === "NC").length;
                  return (
                    <Secao key={s.id} id={s.id} titulo={s.id === "seg" ? s.titulo : `${s.id}. ${s.titulo}`} aberta={aberta} setAberta={setAberta}
                      info={<span className="flex items-center gap-2 text-xs">{ncs > 0 && <span className="px-1.5 rounded bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400 font-bold">{ncs} NC</span>}
                        {feitos === s.itens.length ? <CheckCircle2 size={16} className="text-green-600" /> : <span className="text-zinc-500">{feitos}/{s.itens.length}</span>}</span>}>
                      <button onClick={() => marcarRestantes(s.id)} className="w-full mb-2 py-2 rounded-lg border border-green-600/40 text-green-700 dark:text-green-400 text-xs font-bold hover:bg-green-50 dark:hover:bg-green-900/20">Marcar os que faltam como Conforme</button>
                      <div className="divide-y divide-zinc-100 dark:divide-zinc-800">
                        {s.itens.map((it) => {
                          const r = form.respostas[it.id];
                          return (
                            <div key={it.id} className={cn("py-2", r?.r === "NC" && "bg-red-50/60 dark:bg-red-950/20 -mx-2 px-2 rounded")}>
                              <div className="flex items-start gap-3">
                                <p className="flex-1 text-sm dark:text-zinc-200">{s.id !== "seg" && <b className="text-zinc-500 mr-1">{it.id}</b>}{it.texto}</p>
                                <div className="flex gap-1 shrink-0">
                                  {(["C", "NC", "NA"] as RespostaItem[]).map((op) => (
                                    <button key={op} onClick={() => setResp(it.id, { r: op })}
                                      className={cn("w-12 py-1.5 rounded-md border text-xs font-black",
                                        r?.r === op ? (op === "C" ? "bg-green-600 border-green-600 text-white" : op === "NC" ? "bg-red-600 border-red-600 text-white" : "bg-zinc-500 border-zinc-500 text-white")
                                          : "border-zinc-200 dark:border-zinc-700 text-zinc-500 hover:bg-zinc-50 dark:hover:bg-zinc-900")}>
                                      {op}
                                    </button>
                                  ))}
                                </div>
                              </div>
                              {r?.r === "NC" && (
                                <div className="mt-2 space-y-2">
                                  <p className="text-xs text-red-600 font-semibold">Este item vai para o Backlog. Descreva o defeito e coloque a foto.</p>
                                  <textarea rows={2} value={r.obs || ""} onChange={(e) => setResp(it.id, { obs: e.target.value })} placeholder="Qual o defeito e a ação necessária?" className={cn(inputCls, "resize-none")} />
                                  <div className="flex flex-wrap items-center gap-2">
                                    {(["A", "B"] as const).map((c) => (
                                      <button key={c} onClick={() => setResp(it.id, { crit: c })}
                                        className={cn("px-3 py-1.5 rounded-md border text-xs font-black", (r.crit || "B") === c ? (c === "A" ? "bg-red-600 border-red-600 text-white" : "bg-blue-600 border-blue-600 text-white") : "border-zinc-200 dark:border-zinc-700 text-zinc-500")}>
                                        {c === "A" ? "A - CRÍTICO" : "B - NORMAL"}
                                      </button>
                                    ))}
                                    {(r.fotos || []).map((f, k) => (
                                      <div key={k} className="relative w-20 h-16 rounded border border-zinc-200 dark:border-zinc-700 overflow-hidden bg-zinc-100">
                                        <img src={f} alt="" className="w-full h-full object-cover" />
                                        <button onClick={() => setResp(it.id, { fotos: (r.fotos || []).filter((_, j) => j !== k) })} className="absolute top-0.5 right-0.5 bg-red-600 text-white rounded-full p-0.5"><X size={10} /></button>
                                      </div>
                                    ))}
                                    {(r.fotos || []).length < MAX_FOTOS && (
                                      <label className="w-20 h-16 rounded border-2 border-dashed border-zinc-300 dark:border-zinc-700 flex flex-col items-center justify-center text-[10px] font-bold text-zinc-500 cursor-pointer hover:bg-zinc-50 dark:hover:bg-zinc-900">
                                        <ImagePlus size={16} /> Foto
                                        <input type="file" accept="image/jpeg,image/png,image/webp" multiple className="hidden" onChange={(e) => { void adicionarFotos(it.id, e.target.files); e.target.value = ""; }} />
                                      </label>
                                    )}
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </Secao>
                  );
                })}

                <button onClick={finalizar} className="w-full py-3 rounded-xl bg-green-700 hover:bg-green-800 text-white text-sm font-black">Finalizar inspeção</button>
                <p className="text-xs text-zinc-500 text-center">Abre a ficha com tudo o que foi lançado para o mecânico conferir, concordar e assinar.</p>
              </>
            )}
          </div>
        )}

        {etapa === "conferir" && revisao && (
          <div className="p-4 space-y-4">
            <div className="overflow-x-auto border border-zinc-200 dark:border-zinc-800 rounded-lg bg-white">
              <div style={{ width: 800, margin: "0 auto" }} dangerouslySetInnerHTML={{ __html: htmlFichaInspecaoMec({ ...revisao, assinatura_mecanico: assinatura || null }, { logoUrl: LOGO, aguardandoAssinatura: true }) }} />
            </div>
            <label className="flex items-start gap-3 p-3 rounded-lg border border-zinc-200 dark:border-zinc-800">
              <input type="checkbox" checked={concordo} onChange={(e) => setConcordo(e.target.checked)} className="mt-0.5 w-5 h-5 accent-green-700" />
              <span className="text-sm font-semibold dark:text-zinc-200">Eu, {revisao.mecanico}, conferi a ficha e concordo com todos os dados lançados nesta inspeção.</span>
            </label>
            <div className="max-w-xl"><SignaturePad value={assinatura} onChange={setAssinatura} label="Assinatura do mecânico" required /></div>
            <div className="flex flex-wrap gap-2">
              <button disabled={salvando} onClick={() => setEtapa("form")} className="px-4 py-2.5 rounded-lg border border-zinc-300 dark:border-zinc-700 text-sm font-bold dark:text-zinc-200 disabled:opacity-50">Voltar e corrigir</button>
              <button disabled={salvando || !concordo || !assinatura} onClick={salvar} className="px-4 py-2.5 rounded-lg bg-green-700 text-white text-sm font-black disabled:opacity-40 inline-flex items-center gap-2">
                {salvando && <Loader2 size={16} className="animate-spin" />}
                {salvando ? progresso || "Salvando..." : cont.nc > 0 ? `Assinar e salvar (${cont.nc} backlog${cont.nc > 1 ? "s" : ""})` : "Assinar e salvar"}
              </button>
            </div>
            <p className="text-xs text-zinc-500">Ao salvar, a placa é marcada no calendário de Inspeção da Frota{cont.nc > 0 ? " e cada item não conforme vira um backlog" : ""}.</p>
          </div>
        )}

        {etapa === "salva" && revisao && (
          <div className="p-4 space-y-4">
            <div className="rounded-lg bg-green-50 dark:bg-green-900/20 text-green-800 dark:text-green-300 p-3 text-sm font-bold flex items-center gap-2">
              <CheckCircle2 size={18} /> Inspeção registrada{cont.nc > 0 ? ` · ${cont.nc} backlog${cont.nc > 1 ? "s" : ""} gerado${cont.nc > 1 ? "s" : ""}` : ""}. A placa foi marcada no calendário.
            </div>
            <div className="flex gap-2">
              <button onClick={baixarPdf} disabled={gerandoPdf} className="px-4 py-2.5 rounded-lg bg-green-700 text-white text-sm font-bold inline-flex items-center gap-2 disabled:opacity-50">
                {gerandoPdf ? <Loader2 size={16} className="animate-spin" /> : <Download size={16} />} Baixar ficha PDF
              </button>
              <button onClick={onClose} className="px-4 py-2.5 rounded-lg border border-zinc-300 dark:border-zinc-700 text-sm font-bold dark:text-zinc-200">Fechar</button>
            </div>
            <div className="overflow-x-auto border border-zinc-200 dark:border-zinc-800 rounded-lg bg-white">
              <div style={{ width: 800, margin: "0 auto" }} dangerouslySetInnerHTML={{ __html: htmlFichaInspecaoMec(revisao, { logoUrl: LOGO }) }} />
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
    <div className="rounded-lg border border-zinc-200 dark:border-zinc-800">
      <button onClick={() => setAberta((s) => (s === id ? null : id))} className="w-full flex items-center gap-2 p-3 text-left">
        {on ? <ChevronDown size={16} className="text-zinc-400" /> : <ChevronRight size={16} className="text-zinc-400" />}
        <span className="flex-1 font-bold text-sm dark:text-white">{titulo}</span>
        {info}
      </button>
      {on && <div className="px-3 pb-3">{children}</div>}
    </div>
  );
}
