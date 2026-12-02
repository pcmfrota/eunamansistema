import { describe, it, expect } from "vitest";
import { tempoAtividade, resumoTempos, fmtDuracao, statusAtividade, acoes, avisosAtividade, dataLocal } from "@/lib/tempoAtividades";
import { htmlAtividadesFicha, htmlPaginasFichaOS, fotosEvidencia } from "@/lib/fichaOS";

const D = "2026-12-01";

describe("tempo por atividade (sem pausas)", () => {
  it("duração = término − início: 08:00–08:45 = 00h45min; 08:50–10:20 = 01h30min", () => {
    expect(fmtDuracao(tempoAtividade({ hora_inicio: "08:00", hora_fim: "08:45" }, D)!.minutos)).toBe("00h45min");
    expect(fmtDuracao(tempoAtividade({ hora_inicio: "08:50", hora_fim: "10:20" }, D)!.minutos)).toBe("01h30min");
  });

  it("pausas antigas gravadas na OS são ignoradas", () => {
    const t = tempoAtividade({ hora_inicio: "08:00", hora_fim: "11:00", pausas: [{ inicio: "09:00", fim: "09:30" }] } as any, D)!;
    expect(t.minutos).toBe(180);
  });

  it("virada do dia: 22:00 → 01:30 = 03h30min", () => {
    const t = tempoAtividade({ hora_inicio: "22:00", hora_fim: "01:30" }, D)!;
    expect(t.minutos).toBe(210);
    expect(t.viraDia).toBe(true);
  });

  it("sem horário: não executada, não entra em nenhum total (nada é inventado)", () => {
    expect(tempoAtividade({ descricao: "Trocar lona" }, D)).toBeNull();
    expect(statusAtividade({ descricao: "Trocar lona" })).toBe("nao_iniciada");
    const r = resumoTempos([{ descricao: "Trocar lona" }, { descricao: "A", hora_inicio: "08:00", hora_fim: "09:00" }], D);
    expect(r.maoDeObra).toBe(60);
    expect(r.semHorario).toBe(1);
  });

  it("status: não iniciada, em andamento, concluída", () => {
    expect(statusAtividade({})).toBe("nao_iniciada");
    expect(statusAtividade({ hora_inicio: "08:00" })).toBe("em_andamento");
    expect(statusAtividade({ hora_inicio: "08:00", hora_fim: "10:00" })).toBe("concluida");
  });
});

describe("mão de obra total da OS", () => {
  it("exemplo do pedido: Gearlison + André + Marcos = 40 min de mão de obra", () => {
    const r = resumoTempos(
      [
        { descricao: "A", mecanico_nome: "GEARLISON", hora_inicio: "08:00", hora_fim: "08:20" },
        { descricao: "B", mecanico_nome: "ANDRE", hora_inicio: "08:00", hora_fim: "08:10" },
        { descricao: "C", mecanico_nome: "MARCOS", hora_inicio: "09:00", hora_fim: "09:10" },
      ],
      D
    );
    expect(fmtDuracao(r.maoDeObra)).toBe("00h40min");
    expect(r.porMecanico.map((m) => [m.nome, m.minutos])).toEqual([["GEARLISON", 20], ["ANDRE", 10], ["MARCOS", 10]]);
    expect(r.corrido).toBe(30); // 08:00–08:20 (simultâneas contam 1 vez) + 09:00–09:10
  });

  it("mesmo mecânico em várias atividades soma junto (pelo cadastro, mesmo com nome escrito diferente)", () => {
    const r = resumoTempos(
      [
        { descricao: "A", mecanico_id: "x1", mecanico_nome: "DEIVISON", hora_inicio: "08:00", hora_fim: "09:00" },
        { descricao: "B", mecanico_id: "x1", mecanico_nome: "Deivison W.", hora_inicio: "10:00", hora_fim: "10:30" },
      ],
      D
    );
    expect(r.porMecanico).toHaveLength(1);
    expect(r.porMecanico[0]).toMatchObject({ minutos: 90, atividades: 2 });
  });

  it("atividades em dias diferentes não se sobrepõem no tempo corrido", () => {
    const r = resumoTempos(
      [
        { descricao: "A", data: "2026-12-01", hora_inicio: "08:00", hora_fim: "09:00" },
        { descricao: "B", data: "2026-12-02", hora_inicio: "08:00", hora_fim: "09:00" },
      ],
      D
    );
    expect(r.corrido).toBe(120);
    expect(r.maoDeObra).toBe(120);
  });
});

describe("ações rápidas e avisos", () => {
  const ag = (h: string) => ({ data: D, hora: h, absoluto: 0 });
  it("iniciar → finalizar", () => {
    let a: any = { descricao: "Troca" };
    a = acoes.iniciar(a, ag("08:00"));
    expect(statusAtividade(a)).toBe("em_andamento");
    a = acoes.finalizar(a, ag("11:00"));
    expect(a).toMatchObject({ data: D, hora_inicio: "08:00", hora_fim: "11:00" });
    expect(fmtDuracao(tempoAtividade(a, D)!.minutos)).toBe("03h00min");
  });
  it("avisa início e término iguais", () => {
    expect(avisosAtividade({ hora_inicio: "08:00", hora_fim: "08:00" })).toContain("Início e término iguais (duração zero).");
  });
});

describe("ficha (gerador único app + site)", () => {
  it("data do formulário (sem fuso) fica igual", () => {
    expect(dataLocal("2026-12-01T22:30")).toBe("2026-12-01");
  });

  it("tabela de atividades: Qtd, descrição, mecânico, data, início, término, duração + mão de obra total", () => {
    const h = htmlAtividadesFicha(
      [
        { descricao: "Troca de filtro", mecanico_nome: "João", hora_inicio: "08:00", hora_fim: "08:45" },
        { descricao: "Inspeção <hidráulica>", mecanico_nome: "Carlos", hora_inicio: "08:50", hora_fim: "10:20" },
        { descricao: "Pendente" },
      ],
      "2026-12-01"
    );
    for (const col of ["Qtd", "Descrição da atividade", "Mecânico", "Data", "Início", "Término", "Duração"]) expect(h).toContain(col);
    expect(h).toContain("00h45min");
    expect(h).toContain("01h30min");
    expect(h).toContain("não executada");
    expect(h).toContain("&lt;hidráulica&gt;");
    expect(h).toContain("Mão de obra total");
    expect(h).toContain("02h15min");
    expect(h).not.toMatch(/pausa/i);
    // atividade não executada não ganha a data da OS (nada inventado)
    const ultimaLinha = h.split("display:grid;").pop()!.split("Mão de obra total")[0];
    expect(ultimaLinha).toContain("Pendente");
    expect(ultimaLinha).not.toContain("01/12");
  });

  it("sem atividades: mostra o texto legado da OS", () => {
    expect(htmlAtividadesFicha([], "2026-12-01", "Troca de pneu")).toContain("Troca de pneu");
  });

  const os: any = {
    id: "1", numero_os: "OS-1", placa: "abc1d23", data_abertura: "2026-12-01T08:00", horimetro: 123,
    descricoes_atividade: [
      { descricao: "Troca de filtro", mecanico_nome: "GEARLISON", hora_inicio: "08:00", hora_fim: "08:20", foto: "data:f1" },
      { descricao: "Sem foto", mecanico_nome: "ANDRE", hora_inicio: "08:00", hora_fim: "08:10" },
    ],
    foto_horimetro: "data:h", fotos: ["data:s1"],
  };

  it("evidências vão para a página 2, cada foto com descrição e executor", () => {
    const { principal, evidencias } = htmlPaginasFichaOS(os);
    expect(principal).not.toContain("data:f1");
    expect(principal).not.toContain("data:h");
    expect(evidencias).toContain("data:f1");
    expect(evidencias).toContain("Troca de filtro");
    expect(evidencias).toContain("Executado por: GEARLISON");
    expect(evidencias).toContain("Horímetro: 123");
    const f = fotosEvidencia(os);
    expect(f.map((x) => x.src)).toEqual(["data:f1", "data:h", "data:s1"]);
  });

  it("sem fotos: sem página 2", () => {
    expect(htmlPaginasFichaOS({ ...os, descricoes_atividade: [], foto_horimetro: null, fotos: [] }).evidencias).toBeNull();
  });
});
