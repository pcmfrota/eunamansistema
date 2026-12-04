import { describe, expect, it } from "vitest";
import { classeDoTipo, ehTipoManutencao, normalizarMotivos, rotuloTipoManutencao, rotuloTipoOuVazio } from "../lib/tipoManutencao";

describe("tipo de manutenção da OS", () => {
  it("deriva a classe sem mudar o que MTBF/dashboards filtram", () => {
    expect(classeDoTipo("PREVENTIVA")).toBe("PREVENTIVA");
    expect(classeDoTipo("CORRETIVA PROGRAMADA")).toBe("CORRETIVA");
    expect(classeDoTipo("CORRETIVA EMERGENCIAL")).toBe("CORRETIVA");
    expect(classeDoTipo("")).toBeNull();
    expect(classeDoTipo(null)).toBeNull();
  });

  it("valida só os três tipos", () => {
    expect(ehTipoManutencao("PREVENTIVA")).toBe(true);
    expect(ehTipoManutencao("PREDITIVA")).toBe(false);
  });

  it("ficha usa o tipo e cai na classe antiga quando não há tipo", () => {
    expect(rotuloTipoManutencao("CORRETIVA EMERGENCIAL", "CORRETIVA")).toBe("Man. Corretiva Emergencial");
    expect(rotuloTipoManutencao(null, "preventiva")).toBe("PREVENTIVA");
    expect(rotuloTipoManutencao(null, null)).toBe("CORRETIVA");
    expect(rotuloTipoOuVazio(null)).toBe("");
  });

  it("motivos sem duplicata por espaço ou caixa", () => {
    expect(normalizarMotivos([" BASE TEMPO", "BASE TEMPO", "", "FALHA MECÂNICA", "base tempo"])).toEqual(["BASE TEMPO", "FALHA MECÂNICA"]);
  });
});
