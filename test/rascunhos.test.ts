import { describe, it, expect } from "vitest";
import { semFotos, limparMarcadoresFoto, contemFotoDeOutroAparelho } from "@/lib/rascunhos";
import { etapasIniciais, resumoEtapas } from "@/app/os/EtapasAtividade";

const FOTO = "data:image/jpeg;base64,AAAA";

describe("rascunhos — cópia da nuvem sem fotos", () => {
  const dados = {
    form: {
      placa: "LMT7E29",
      foto_horimetro: FOTO,
      fotos: [FOTO, FOTO],
      descricoes_atividade: [{ descricao: "Troca de filtro", foto: FOTO, hora_inicio: "08:00" }],
    },
  };

  it("troca toda foto (data:) por marcador e mantém o texto", () => {
    const s = semFotos(dados);
    expect(JSON.stringify(s)).not.toContain("data:image");
    expect(s.form.placa).toBe("LMT7E29");
    expect(s.form.descricoes_atividade[0].descricao).toBe("Troca de filtro");
    expect(s.form.descricoes_atividade[0].hora_inicio).toBe("08:00");
    expect(contemFotoDeOutroAparelho(s)).toBe(true);
  });

  it("ao restaurar em outro aparelho, marcador vira vazio e listas de fotos ficam vazias", () => {
    const r = limparMarcadoresFoto(semFotos(dados));
    expect(r.form.foto_horimetro).toBe("");
    expect(r.form.fotos).toEqual([]);
    expect(r.form.descricoes_atividade[0].foto).toBe("");
    expect(r.form.descricoes_atividade[0].descricao).toBe("Troca de filtro");
    expect(contemFotoDeOutroAparelho(r)).toBe(false);
  });
});

describe("etapas da OS", () => {
  it("OS antiga (só texto) vira uma etapa", () => {
    expect(etapasIniciais({ descricao: "Reparo no farol" })).toMatchObject([{ descricao: "Reparo no farol" }]);
  });
  it("OS nova começa com uma etapa vazia", () => {
    expect(etapasIniciais(null)).toHaveLength(1);
  });
  it("etapas do app são preservadas (mecânico e backlog)", () => {
    const e = etapasIniciais({ descricoes_atividade: [{ descricao: "A", mecanico_nome: "Moisés", backlog_id: "x" }] });
    expect(e[0]).toMatchObject({ descricao: "A", mecanico_nome: "Moisés", backlog_id: "x" });
  });
  it("resumo numerado para a coluna legada, ignorando etapas vazias", () => {
    expect(resumoEtapas([{ descricao: "Um" }, { descricao: "  " }, { descricao: "Dois" }])).toBe("1) Um\n\n2) Dois");
  });
});

import { createHash } from "node:crypto";
import {
  sha256Js, sha256, dataUrlParaBytes, mesclar3, atrasoTentativa, validarAnexo, refAnexo, hashesReferenciados, rotuloCampo, resumoValor,
} from "@/lib/rascunhos-nucleo";

describe("proteção — integridade das fotos (SHA-256)", () => {
  it("implementação JS confere com o crypto do Node (vazio, curto, múltiplos blocos)", () => {
    for (const tam of [0, 3, 55, 56, 64, 1000, 70000]) {
      const b = new Uint8Array(tam).map((_, i) => (i * 31 + 7) & 255);
      expect(sha256Js(b)).toBe(createHash("sha256").update(b).digest("hex"));
    }
  });
  it("sha256 (subtle) e JS dão o mesmo hash", async () => {
    const b = new TextEncoder().encode("EUNAMAN");
    expect(await sha256(b)).toBe(sha256Js(b));
  });
  it("data URL vira os bytes originais", () => {
    const { mime, bytes } = dataUrlParaBytes("data:image/jpeg;base64," + Buffer.from([1, 2, 3, 250]).toString("base64"));
    expect(mime).toBe("image/jpeg");
    expect(Array.from(bytes)).toEqual([1, 2, 3, 250]);
  });
  it("valida formato e tamanho", () => {
    expect(validarAnexo("image/jpeg", 300_000)).toBeNull();
    expect(validarAnexo("application/pdf", 1000)).toMatch(/Formato/);
    expect(validarAnexo("image/png", 16 * 1024 * 1024)).toMatch(/15 MB/);
  });
  it("referências de anexo são encontradas e removidas ao restaurar sem a foto", () => {
    const d = { form: { foto_km: refAnexo("abc"), fotos: [refAnexo("def"), "data:image/jpeg;base64,AA"] } };
    expect(Array.from(hashesReferenciados(d)).sort()).toEqual(["abc", "def"]);
    const l = limparMarcadoresFoto(d);
    expect(l.form.foto_km).toBe("");
    expect(l.form.fotos).toEqual(["data:image/jpeg;base64,AA"]);
    expect(contemFotoDeOutroAparelho(d)).toBe(true);
  });
});

describe("proteção — conflitos entre aparelhos (mesclagem em 3 vias)", () => {
  const base = { form: { placa: "ABC1D23", horimetro: "100", km: "", observacoes: "" }, rotulo: "ABC1D23" };

  it("campos diferentes alterados em cada aparelho: combina sem conflito", () => {
    const celular = { ...base, form: { ...base.form, horimetro: "120" } };
    const pc = { ...base, form: { ...base.form, observacoes: "Trocar lona" } };
    const m = mesclar3(base, celular, pc);
    expect(m.conflitos).toEqual([]);
    expect(m.doServidor).toEqual(["form.observacoes"]);
    expect(m.resultado.form).toMatchObject({ horimetro: "120", observacoes: "Trocar lona", placa: "ABC1D23" });
  });

  it("mesmo campo com valores diferentes: conflito, nada é sobrescrito", () => {
    const celular = { ...base, form: { ...base.form, horimetro: "120" } };
    const pc = { ...base, form: { ...base.form, horimetro: "130" } };
    const m = mesclar3(base, celular, pc);
    expect(m.conflitos).toEqual(["form.horimetro"]);
    expect(m.resultado.form.horimetro).toBe("120");
  });

  it("escolha do usuário campo a campo resolve o conflito", () => {
    const celular = { ...base, form: { ...base.form, horimetro: "120", km: "5" } };
    const pc = { ...base, form: { ...base.form, horimetro: "130", observacoes: "x" } };
    const m = mesclar3(base, celular, pc, { "form.horimetro": "remoto" });
    expect(m.conflitos).toEqual([]);
    expect(m.resultado.form).toMatchObject({ horimetro: "130", km: "5", observacoes: "x" });
  });

  it("mesma alteração nos dois aparelhos não é conflito", () => {
    const a = { ...base, form: { ...base.form, km: "77" } };
    expect(mesclar3(base, a, JSON.parse(JSON.stringify(a))).conflitos).toEqual([]);
  });

  it("etapas (lista) são comparadas como um campo", () => {
    const l = { form: { descricoes_atividade: [{ descricao: "A" }] } };
    const r = { form: { descricoes_atividade: [{ descricao: "B" }] } };
    const m = mesclar3({ form: { descricoes_atividade: [] } }, l, r);
    expect(m.conflitos).toEqual(["form.descricoes_atividade"]);
    expect(rotuloCampo("form.descricoes_atividade")).toBe("Etapas da atividade");
    expect(resumoValor(r.form.descricoes_atividade)).toBe("1) B");
  });

  it("sem versão-base (rascunho antigo): só completa campos vazios, o resto é conflito", () => {
    const l = { form: { horimetro: "10", km: "" } };
    const r = { form: { horimetro: "11", km: "50" } };
    const m = mesclar3(null, l, r);
    expect(m.conflitos).toEqual(["form.horimetro"]);
    expect(m.resultado.form.km).toBe("50");
  });
});

describe("proteção — fila de sincronização", () => {
  it("intervalo progressivo entre tentativas, com teto de 10 min", () => {
    const t = [1, 2, 3, 4, 10, 30].map((n) => atrasoTentativa(n, 0.5));
    expect(t.slice(0, 4)).toEqual([5000, 10000, 20000, 40000]);
    expect(t[4]).toBe(600000);
    expect(t[5]).toBe(600000);
  });
});
