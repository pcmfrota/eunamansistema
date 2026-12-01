import { describe, it, expect } from "vitest";
import { OSSchema } from "@/src/services/OSService";

// Bug encontrado no teste real: o zod descartava campos que não estavam na lista — as etapas
// (descricoes_atividade) gravadas pelo site, o mecanico_id/backlog_id de cada etapa e o
// mecanicos_ids da OS nunca chegavam ao banco.
const base = { equipamento_id: "e", placa: "PTF4236", data_abertura: "2026-12-01T10:00", numero_os: "OS-1" };
const ID = "3f2504e0-4f89-41d3-9a0c-0305e82c3301";

describe("validação da OS (OSSchema)", () => {
  it("mantém as etapas com mecânico (id) e backlog", () => {
    const r = OSSchema.parse({
      ...base,
      descricoes_atividade: [{ descricao: "Troca", mecanico_nome: "DEIVISON", mecanico_matricula: "1520", mecanico_id: ID, backlog_id: "b1" }],
      mecanicos: ["DEIVISON"],
      mecanicos_ids: [ID],
    });
    expect(r.descricoes_atividade?.[0]).toMatchObject({ mecanico_id: ID, backlog_id: "b1", mecanico_matricula: "1520" });
    expect(r.mecanicos_ids).toEqual([ID]);
  });

  it("edição sem etapas não apaga as etapas gravadas", () => {
    const r = OSSchema.partial().parse({ status: "Aberta" });
    expect("descricoes_atividade" in r && r.descricoes_atividade !== undefined).toBe(false);
    expect(r.mecanicos_ids).toBeUndefined();
  });

  it("recusa id de mecânico inválido", () => {
    expect(() => OSSchema.parse({ ...base, mecanicos_ids: ["nao-e-uuid"] })).toThrow();
  });
});

describe("edição não troca o número da OS", () => {
  it("validação parcial sem numero_os não gera número novo", () => {
    const r = OSSchema.partial().parse({ status: "Aberta", observacoes: "x" });
    expect(r.numero_os).toBeUndefined();
  });
});
