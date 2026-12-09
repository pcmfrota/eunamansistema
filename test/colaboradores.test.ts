import { describe, it, expect } from "vitest";
import { ehMecanico, ehMecanicoAtivo, opcoesMecanicos, valorMecanico, resolverMecanico, rotuloColaborador, type Colaborador } from "@/lib/colaboradores";

const base: Colaborador[] = [
  { id: "a1", nome: "LUMA BARBOSA DE SOUSA", matricula: "00125", tipo: "MECÂNICO", status: "Ativo" },
  { id: "a2", nome: "YAN CASSIO ROCHA SOUZA", matricula: "00136", tipo: "MECANICO", status: "Ativo" },
  { id: "a3", nome: "GENIVAL DA COSTA SILVA", matricula: null, tipo: "MECÂNICO", status: "Ativo" },
  { id: "i1", nome: "MECÂNICO INATIVO", matricula: "00999", tipo: "MECÂNICO", status: "Inativo" },
  { id: "s1", nome: "MECÂNICO NO INSS", matricula: "00998", tipo: "MECÂNICO", status: "INSS" },
  { id: "m1", nome: "MOTORISTA FULANO", matricula: "00200", tipo: "MOTORISTA", status: "Ativo" },
];

// mesma busca dos componentes de seleção (sem acento, nome ou matrícula)
const semAcento = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const buscar = (ops: { label: string }[], termo: string) => ops.filter((o) => semAcento(o.label).includes(semAcento(termo)));

describe("Mecânicos executores — cadastro central", () => {
  it("mostra só mecânicos ATIVOS (sem inativos, INSS ou outros setores)", () => {
    const ids = opcoesMecanicos(base).map((o) => o.value);
    expect(ids).toEqual(["a3", "a1", "a2"]); // ordem alfabética
    expect(base.filter(ehMecanicoAtivo)).toHaveLength(3);
  });

  it("cada resultado traz nome completo e matrícula (ou avisa que não há)", () => {
    expect(rotuloColaborador(base[0])).toBe("LUMA BARBOSA DE SOUSA · Mat. 00125");
    expect(rotuloColaborador(base[2])).toBe("GENIVAL DA COSTA SILVA · sem matrícula");
  });

  it("busca por nome completo, parte do nome (sem acento) e matrícula", () => {
    const ops = opcoesMecanicos(base);
    expect(buscar(ops, "LUMA BARBOSA DE SOUSA").map((o: any) => o.value)).toEqual(["a1"]);
    expect(buscar(ops, "cassio").map((o: any) => o.value)).toEqual(["a2"]);
    expect(buscar(ops, "00136").map((o: any) => o.value)).toEqual(["a2"]);
    expect(buscar(ops, "00200")).toEqual([]); // motorista não aparece
    expect(buscar(ops, "00999")).toEqual([]); // inativo não aparece
  });

  it("vários mecânicos na mesma OS, sem duplicidade", () => {
    const linha2 = opcoesMecanicos(base, { excluirIds: ["a1"] }).map((o) => o.value);
    expect(linha2).not.toContain("a1");
    // a própria linha continua vendo o mecânico que já escolheu
    const linha1 = opcoesMecanicos(base, { excluirIds: ["a1"], atual: { id: "a1", nome: "LUMA BARBOSA DE SOUSA" } }).map((o) => o.value);
    expect(linha1).toContain("a1");
  });

  it("escolher grava id + nome + matrícula do cadastro", () => {
    expect(resolverMecanico("a1", base)).toEqual({ id: "a1", nome: "LUMA BARBOSA DE SOUSA", matricula: "00125" });
  });

  it("OS antiga só com nome: liga ao cadastro quando o nome bate; senão preserva como foi gravado", () => {
    expect(valorMecanico(null, "luma barbosa de sousa", base)).toBe("a1");
    expect(valorMecanico(null, "JOSÉ QUE SAIU DA EMPRESA", base)).toBe("nome:JOSÉ QUE SAIU DA EMPRESA");
    const ops = opcoesMecanicos(base, { atual: { nome: "JOSÉ QUE SAIU DA EMPRESA", matricula: "00050" } });
    expect(ops[0]).toMatchObject({ value: "nome:JOSÉ QUE SAIU DA EMPRESA" });
    expect(ops[0].label).toContain("(registro da OS)");
    expect(resolverMecanico("nome:JOSÉ QUE SAIU DA EMPRESA", base)).toEqual({ id: null, nome: "JOSÉ QUE SAIU DA EMPRESA", matricula: "" });
  });

  it("mecânico inativado depois continua aparecendo na OS onde já estava (histórico)", () => {
    const ops = opcoesMecanicos(base, { atual: { id: "i1", nome: "MECÂNICO INATIVO", matricula: "00999" } });
    expect(ops[0]).toMatchObject({ value: "i1" });
    expect(ops[0].label).toContain("00999");
  });
});

describe("ehMecanico por cargo (palavras-chave)", () => {
  const caso = (cargo: string | null, tipo: string | null = null) => ehMecanico({ cargo, tipo });
  it("reconhece todos os cargos de manutenção do quadro", () => {
    for (const cargo of [
      "MECANICO ESPECIALISTA JR", "MECÂNICO PLENO", "TEC. EM ELETROMECANICA", "AUXILIAR DE MANUTENÇÃO SR",
      "AUX DE MANUTENÇÃO SENIOR", "AUX. MANUTENÇÃO JR", "AUX. DE MANUTENÇÃO JR", "SUP. DE MANUTENÇÃO",
    ]) expect(caso(cargo), cargo).toBe(true);
  });
  it("não pega motoristas nem administrativos, mesmo com tipo MECÂNICO", () => {
    expect(caso("MOTORISTA PIPA/MUNCK JR", "MECÂNICO")).toBe(false);
    expect(caso("ASSISTENTE DE PLANEJAMENTO JR", "MECÂNICO")).toBe(false);
    expect(caso("AFIADOR DE CORRENTE JR")).toBe(false);
  });
  it("cadastro antigo sem cargo usa o tipo", () => {
    expect(caso(null, "MECÂNICO")).toBe(true);
    expect(caso("", "MOTORISTA")).toBe(false);
  });
});
