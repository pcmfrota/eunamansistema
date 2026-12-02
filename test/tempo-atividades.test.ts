import { describe, it, expect } from "vitest";
import { tempoAtividade, resumoTempos, fmtDuracao, statusAtividade, acoes, avisosAtividade } from "@/lib/tempoAtividades";

const D = "2026-12-01";

describe("tempo por atividade", () => {
  it("exemplos do pedido: 08:00–08:45 = 00h45min; 08:50–10:20 = 01h30min", () => {
    expect(fmtDuracao(tempoAtividade({ hora_inicio: "08:00", hora_fim: "08:45" }, D)!.trabalhado)).toBe("00h45min");
    expect(fmtDuracao(tempoAtividade({ hora_inicio: "08:50", hora_fim: "10:20" }, D)!.trabalhado)).toBe("01h30min");
  });

  it("pausa 09:00–09:30 em 08:00–11:00 = 02h30min trabalhadas, 00h30 de interrupção", () => {
    const t = tempoAtividade({ hora_inicio: "08:00", hora_fim: "11:00", pausas: [{ inicio: "09:00", fim: "09:30" }] }, D)!;
    expect(fmtDuracao(t.trabalhado)).toBe("02h30min");
    expect(t.pausa).toBe(30);
    expect(t.bruto).toBe(180);
  });

  it("várias pausas na mesma atividade", () => {
    const t = tempoAtividade({ hora_inicio: "07:00", hora_fim: "12:00", pausas: [{ inicio: "08:00", fim: "08:15" }, { inicio: "10:00", fim: "10:45" }] }, D)!;
    expect(t.pausa).toBe(60);
    expect(t.trabalhado).toBe(240);
  });

  it("pausa fora do período só conta a parte dentro; pausas sobrepostas não contam duas vezes", () => {
    const t = tempoAtividade({ hora_inicio: "08:00", hora_fim: "09:00", pausas: [{ inicio: "08:50", fim: "09:20" }, { inicio: "08:40", fim: "08:55" }] }, D)!;
    expect(t.pausa).toBe(20); // 08:40–09:00
    expect(t.trabalhado).toBe(40);
  });

  it("virada do dia: 22:00 → 01:30 = 03h30min", () => {
    const t = tempoAtividade({ hora_inicio: "22:00", hora_fim: "01:30" }, D)!;
    expect(t.trabalhado).toBe(210);
    expect(t.viraDia).toBe(true);
  });

  it("sem horário: não executada, não entra em nenhum total (nada é inventado)", () => {
    expect(tempoAtividade({ descricao: "Trocar lona" }, D)).toBeNull();
    expect(statusAtividade({ descricao: "Trocar lona" })).toBe("nao_iniciada");
    const r = resumoTempos([{ descricao: "Trocar lona" }, { descricao: "A", hora_inicio: "08:00", hora_fim: "09:00" }], D);
    expect(r.maoDeObra).toBe(60);
    expect(r.semHorario).toBe(1);
  });

  it("status: em andamento, pausada, concluída", () => {
    expect(statusAtividade({ hora_inicio: "08:00" })).toBe("em_andamento");
    expect(statusAtividade({ hora_inicio: "08:00", pausas: [{ inicio: "09:00" }] })).toBe("pausada");
    expect(statusAtividade({ hora_inicio: "08:00", pausas: [{ inicio: "09:00", fim: "09:10" }] })).toBe("em_andamento");
    expect(statusAtividade({ hora_inicio: "08:00", hora_fim: "10:00" })).toBe("concluida");
  });
});

describe("totais da OS", () => {
  const exemplo = [
    { descricao: "Substituição do filtro de óleo", mecanico_nome: "João da Silva", hora_inicio: "08:00", hora_fim: "08:45" },
    { descricao: "Inspeção do sistema hidráulico", mecanico_nome: "Carlos Souza", hora_inicio: "08:50", hora_fim: "10:20" },
    { descricao: "Substituição de mangueira hidráulica", mecanico_nome: "João da Silva", hora_inicio: "10:30", hora_fim: "12:00" },
  ];

  it("exemplo do pedido: corrido 03h45min, mão de obra 03h45min, por mecânico", () => {
    const r = resumoTempos(exemplo, D);
    expect(fmtDuracao(r.corrido)).toBe("03h45min");
    expect(fmtDuracao(r.maoDeObra)).toBe("03h45min");
    const joao = r.porMecanico.find((m) => m.nome === "João da Silva")!;
    expect(fmtDuracao(joao.minutos)).toBe("02h15min");
    expect(joao.atividades).toBe(2);
    expect(fmtDuracao(r.porMecanico.find((m) => m.nome === "Carlos Souza")!.minutos)).toBe("01h30min");
  });

  it("dois mecânicos ao mesmo tempo por 1 h: corrido 1 h, mão de obra 2 h", () => {
    const r = resumoTempos(
      [
        { descricao: "A", mecanico_nome: "João", hora_inicio: "08:00", hora_fim: "09:00" },
        { descricao: "B", mecanico_nome: "Carlos", hora_inicio: "08:00", hora_fim: "09:00" },
      ],
      D
    );
    expect(r.corrido).toBe(60);
    expect(r.maoDeObra).toBe(120);
  });

  it("sobreposição parcial: 08:00–09:00 e 08:30–10:00 → corrido 2 h, mão de obra 2h30", () => {
    const r = resumoTempos([{ descricao: "A", hora_inicio: "08:00", hora_fim: "09:00" }, { descricao: "B", hora_inicio: "08:30", hora_fim: "10:00" }], D);
    expect(r.corrido).toBe(120);
    expect(r.maoDeObra).toBe(150);
  });

  it("pausa de um mecânico enquanto outro trabalha não reduz o tempo corrido", () => {
    const r = resumoTempos(
      [
        { descricao: "A", hora_inicio: "08:00", hora_fim: "10:00", pausas: [{ inicio: "08:30", fim: "09:00" }] },
        { descricao: "B", hora_inicio: "08:00", hora_fim: "10:00" },
      ],
      D
    );
    expect(r.corrido).toBe(120);
    expect(r.maoDeObra).toBe(210);
    expect(r.interrupcao).toBe(30);
  });

  it("atividades em dias diferentes não se sobrepõem", () => {
    const r = resumoTempos(
      [
        { descricao: "A", data: "2026-12-01", hora_inicio: "08:00", hora_fim: "09:00" },
        { descricao: "B", data: "2026-12-02", hora_inicio: "08:00", hora_fim: "09:00" },
      ],
      D
    );
    expect(r.corrido).toBe(120);
  });

  it("mecânico identificado pelo id soma junto mesmo com nome escrito diferente", () => {
    const r = resumoTempos(
      [
        { descricao: "A", mecanico_id: "x1", mecanico_nome: "DEIVISON", hora_inicio: "08:00", hora_fim: "09:00" },
        { descricao: "B", mecanico_id: "x1", mecanico_nome: "Deivison W.", hora_inicio: "10:00", hora_fim: "10:30" },
      ],
      D
    );
    expect(r.porMecanico).toHaveLength(1);
    expect(r.porMecanico[0].minutos).toBe(90);
  });
});

describe("ações rápidas e avisos", () => {
  const ag = (h: string) => ({ data: D, hora: h, absoluto: 0 });
  it("iniciar → pausar → retomar → finalizar", () => {
    let a: any = { descricao: "Troca" };
    a = acoes.iniciar(a, ag("08:00"));
    a = acoes.pausar(a, ag("09:00"));
    expect(statusAtividade(a)).toBe("pausada");
    a = acoes.retomar(a, ag("09:30"));
    a = acoes.finalizar(a, ag("11:00"));
    expect(a).toMatchObject({ data: D, hora_inicio: "08:00", hora_fim: "11:00", pausas: [{ inicio: "09:00", fim: "09:30" }] });
    expect(fmtDuracao(tempoAtividade(a, D)!.trabalhado)).toBe("02h30min");
  });
  it("finalizar com pausa aberta fecha a pausa", () => {
    const a = acoes.finalizar(acoes.pausar(acoes.iniciar({}, ag("08:00")), ag("09:00")), ag("09:20"));
    expect(a.pausas![0].fim).toBe("09:20");
    expect(tempoAtividade(a, D)!.trabalhado).toBe(60);
  });
  it("avisa pausa sem retorno numa atividade finalizada", () => {
    expect(avisosAtividade({ hora_inicio: "08:00", hora_fim: "10:00", pausas: [{ inicio: "09:00" }] })).toContain("Pausa 1: informe o retorno.");
  });
});

import { dataLocal } from "@/lib/tempoAtividades";
import { htmlTabelaTempos } from "@/lib/fichaTempos";
describe("ficha / datas", () => {
  it("data do formulário (sem fuso) fica igual", () => {
    expect(dataLocal("2026-12-01T22:30")).toBe("2026-12-01");
  });
  it("tabela da ficha: atividades uma abaixo da outra com duração e totais", () => {
    const h = htmlTabelaTempos(
      [
        { descricao: "Troca de filtro", mecanico_nome: "João", hora_inicio: "08:00", hora_fim: "08:45" },
        { descricao: "Inspeção <hidráulica>", mecanico_nome: "Carlos", hora_inicio: "08:50", hora_fim: "10:20", pausas: [{ inicio: "09:00", fim: "09:10" }] },
        { descricao: "Pendente" },
      ],
      "2026-12-01"
    );
    expect(h).toContain("00h45min");
    expect(h).toContain("01h20min");
    expect(h).toContain("09:00–09:10");
    expect(h).toContain("não executada");
    expect(h).toContain("&lt;hidráulica&gt;");
    expect(h).toContain("Tempo corrido");
    // atividade não executada não ganha a data da OS (nada inventado)
    const ultimaLinha = h.split("display:grid;").pop()!.split("Tempo corrido")[0];
    expect(ultimaLinha).toContain("Pendente");
    expect(ultimaLinha).not.toContain("01/12");
  });
  it("sem nenhum horário a tabela não aparece", () => {
    expect(htmlTabelaTempos([{ descricao: "A" }], "2026-12-01")).toBe("");
  });
});
