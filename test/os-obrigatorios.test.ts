import { describe, it, expect } from "vitest";
import { pendenciasFechamentoOS, fechandoOS } from "@/lib/osObrigatorios";

const completa = {
  status: "Fechada",
  data_fechamento: "2026-12-03T10:00",
  horimetro: "5248.5",
  km: "120",
  local: "Oficina",
  motivo: "FALHA MECÂNICA",
  etapas: [{ descricao: "Troca", hora_inicio: "08:00", hora_fim: "09:00", mecanico_nome: "JOÃO", mecanico_assinatura: "data:sig" }],
};

describe("obrigatórios para fechar a OS", () => {
  it("OS aberta salva sem nada disso", () => {
    expect(pendenciasFechamentoOS({ status: "Aberta", etapas: [{ descricao: "Troca" }] })).toEqual([]);
    expect(pendenciasFechamentoOS({ status: "Programado", etapas: [] })).toEqual([]);
  });

  it("fechar = status Fechada ou data de fechamento preenchida", () => {
    expect(fechandoOS({ status: "Fechada" })).toBe(true);
    expect(fechandoOS({ status: "Aberta", data_fechamento: "2026-12-03T10:00" })).toBe(true);
    expect(fechandoOS({ status: "Aberta", data_fechamento: "" })).toBe(false);
  });

  it("OS fechada completa: pode salvar", () => {
    expect(pendenciasFechamentoOS(completa)).toEqual([]);
  });

  it("OS fechada vazia: cobra todos os itens (app: mecânico e assinatura por atividade)", () => {
    const f = pendenciasFechamentoOS({ status: "Fechada", etapas: [{ descricao: "Troca" }] });
    expect(f).toEqual(["Horímetro", "KM", "Local da atividade (onde foi feito o serviço)", "tempo da atividade (início e término)", "mecânico", "Motivo"]);
  });

  it("mecânico escolhido sem assinatura", () => {
    const f = pendenciasFechamentoOS({ ...completa, etapas: [{ ...completa.etapas[0], mecanico_assinatura: "" }] });
    expect(f).toEqual(["assinatura do mecânico"]);
  });

  it("várias etapas: indica qual etapa está incompleta; etapa sem descrição é ignorada", () => {
    const f = pendenciasFechamentoOS({
      ...completa,
      etapas: [completa.etapas[0], { descricao: "Revisão", hora_inicio: "09:00", mecanico_nome: "ANA", mecanico_assinatura: "x" }, { descricao: "" }],
    });
    expect(f).toEqual(["Etapa 02: tempo da atividade (início e término)"]);
  });

  it("site: mecânicos numa lista própria com assinatura", () => {
    const base = { ...completa, etapas: [{ descricao: "Troca", hora_inicio: "08:00", hora_fim: "09:00" }] };
    expect(pendenciasFechamentoOS({ ...base, mecanicos: [] })).toEqual(["Mecânico executor"]);
    expect(pendenciasFechamentoOS({ ...base, mecanicos: [{ nome: "JOÃO", assinatura: "" }] })).toEqual(["Assinatura do mecânico JOÃO"]);
    expect(pendenciasFechamentoOS({ ...base, mecanicos: [{ nome: "JOÃO", assinatura: "data:x" }] })).toEqual([]);
  });

  it("zero é um valor válido de horímetro/KM", () => {
    expect(pendenciasFechamentoOS({ ...completa, horimetro: 0, km: 0 })).toEqual([]);
  });
});
