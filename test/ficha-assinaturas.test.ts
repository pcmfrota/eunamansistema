import { describe, it, expect } from "vitest";
import { htmlAssinaturasFicha, gradeAssinaturas, canvasParaPdfA4 } from "@/lib/fichaAssinaturas";

const titulos = (h: string) => Array.from(h.matchAll(/letter-spacing:0\.4px;font-weight:700;margin:0;">([^<]+)</g)).map((m) => m[1]);

describe("assinaturas da ficha", () => {
  it("só Executante, PCM, Sup. Manutenção EUN e Ass. Suzano", () => {
    const h = htmlAssinaturasFicha({ mecanicos: ["JOÃO"], assinaturas: ["data:a"], cargos: {} });
    expect(titulos(h)).toEqual(["Executante", "PCM", "Sup. Manutenção EUN", "Ass. Suzano"]);
  });

  it("nome do colaborador vem antes (acima) da assinatura", () => {
    const h = htmlAssinaturasFicha({ mecanicos: ["JOÃO DA SILVA"], matriculas: ["123"], assinaturas: ["data:sig-joao"] });
    expect(h.indexOf("JOÃO DA SILVA")).toBeLessThan(h.indexOf("data:sig-joao"));
    expect(h).toContain("Mat. 123");
  });

  it("encarregado/operador antigos só aparecem se já assinados (nada assinado some)", () => {
    const vazio = htmlAssinaturasFicha({ mecanicos: ["A"], cargos: { encarregado: { nome: "X", assinatura: "" } } });
    expect(titulos(vazio)).not.toContain("Encarregado / Supervisor");
    const assinado = htmlAssinaturasFicha({ mecanicos: ["A"], cargos: { encarregado: { nome: "X", assinatura: "data:enc" } } });
    expect(titulos(assinado)).toContain("Encarregado / Supervisor");
  });

  it("muitos executantes: quadros menores em mais linhas", () => {
    expect(gradeAssinaturas(4)).toMatchObject({ linhas: 1, colunas: 4, altAssinatura: 42 });
    const g14 = gradeAssinaturas(14); // 11 executantes + 3 cargos
    expect(g14).toMatchObject({ linhas: 3, colunas: 5, altAssinatura: 26 });
    const h = htmlAssinaturasFicha({ mecanicos: Array.from({ length: 11 }, (_, i) => `M${i}`) });
    expect(h).toContain("repeat(5, minmax(0, 1fr))");
  });

  it("escapa nomes", () => {
    expect(htmlAssinaturasFicha({ mecanicos: ["<b>x</b>"] })).toContain("&lt;b&gt;x&lt;/b&gt;");
  });
});

describe("PDF em uma página", () => {
  const fake = () => {
    const chamadas: any[][] = [];
    let paginas = 1;
    const pdf = {
      internal: { pageSize: { getWidth: () => 210, getHeight: () => 297 } },
      addImage: (...a: any[]) => chamadas.push(a),
      addPage: () => paginas++,
    };
    return { pdf, chamadas, paginas: () => paginas };
  };
  const canvas = (w: number, h: number) => ({ width: w, height: h, toDataURL: () => "data:x" }) as any;

  it("até 1,5 página: encolhe e fica numa página só", () => {
    const f = fake();
    // largura útil 200 mm; altura útil 287 mm. 800x1320 px -> 330 mm (1,15 página)
    canvasParaPdfA4(canvas(800, 1320), f.pdf, 5);
    expect(f.paginas()).toBe(1);
    const [, , x, y, w, h] = f.chamadas[0];
    expect(h).toBeCloseTo(287, 5);
    expect(y).toBe(5);
    expect(x + w / 2).toBeCloseTo(105, 5); // centralizada
  });

  it("cabe sem encolher: tamanho normal", () => {
    const f = fake();
    canvasParaPdfA4(canvas(800, 900), f.pdf, 5);
    expect(f.chamadas[0][4]).toBeCloseTo(200, 5);
    expect(f.paginas()).toBe(1);
  });

  it("bem maior que uma página: pagina em vez de ficar ilegível", () => {
    const f = fake();
    canvasParaPdfA4(canvas(800, 2400), f.pdf, 5);
    expect(f.paginas()).toBe(3);
  });
});
