// "Hoje" no fuso de Brasília, no formato aaaa-mm-dd. No servidor (Vercel roda em UTC),
// new Date().toISOString() já vira o dia seguinte a partir das 21h de Brasília; na virada de
// um período Suzano isso fazia o painel abrir no período errado.
export function hojeSP(agora: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(agora);
}
