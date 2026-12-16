// Número digitado no teclado brasileiro: "50,5", "1.234,5", "1234.5" ou "1234".
// Number("50,5") dá NaN (o campo era gravado vazio/zero) e parseFloat("1234,5") dá 1234
// (cortava a parte decimal sem avisar). Retorna null se vazio e NaN se não for número.
export function numeroBR(valor: unknown): number | null {
  if (valor === null || valor === undefined) return null;
  if (typeof valor === "number") return valor;
  let s = String(valor).trim().replace(/\s/g, "");
  if (s === "") return null;
  if (s.includes(",")) {
    // Vírgula = decimal; pontos antes dela são separador de milhar.
    s = s.replace(/\./g, "").replace(",", ".");
  } else if ((s.match(/\./g) || []).length > 1) {
    // "1.234.567" sem vírgula: pontos de milhar.
    s = s.replace(/\./g, "");
  }
  if (!/^-?\d+(\.\d+)?$/.test(s)) return NaN;
  return Number(s);
}

/** Igual a numeroBR, mas vazio vira `padrao` (ex.: 0 para quantidades). */
export function numeroBROu(valor: unknown, padrao: number): number {
  const n = numeroBR(valor);
  return n === null ? padrao : n;
}

/** Algum dos valores foi digitado mas não é número válido? */
export const temNumeroInvalido = (...valores: unknown[]) =>
  valores.some((v) => {
    const n = numeroBR(v);
    return n !== null && Number.isNaN(n);
  });
