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
