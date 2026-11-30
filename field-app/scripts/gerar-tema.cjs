// Gera src/ui/tokens/theme.css + src/ui/tokens/theme-colors.json (paleta por variáveis).
// Rodar: node scripts/gerar-tema.cjs  (já roda sozinho antes do build — ver package.json)
//
// Ideia: as telas do app foram desenhadas no escuro com classes fixas (bg-zinc-900,
// text-zinc-50, text-amber-400...). Em vez de reescrever milhares de classes, cada tom de
// zinc (e os tons 300/400/500 das cores de destaque) vira uma variável CSS:
//   - modo escuro (html.dark): valor original;
//   - modo claro: a escala de zinc é espelhada (fundo claro, texto escuro) e os destaques
//     300/400/500 escurecem (700/800/600) pra continuarem legíveis em fundo branco.
// Componentes vindos do site (que já têm variantes dark:) usam a classe "tema-web", que
// devolve a paleta original pra eles se comportarem exatamente como no site.
const fs = require("fs");
const path = require("path");
const colors = require("tailwindcss/colors");
// Verde/esmeralda customizados do app principal (tailwind.config.ts da raiz).
const VERDE = { 50: "#f4f8f6", 100: "#e6f0eb", 200: "#cce0d6", 300: "#a6c7b7", 400: "#7aa893", 500: "#558b73", 600: "#416e5a", 700: "#345747", 800: "#2b463b", 900: "#243b32", 950: "#13211b" };
const custom = { green: VERDE, emerald: VERDE };
const paleta = (nome) => custom[nome] || colors[nome];
const rgb = (hex) => {
  const h = hex.replace("#", "");
  const n = parseInt(h.length === 3 ? h.split("").map((c) => c + c).join("") : h, 16);
  return `${(n >> 16) & 255} ${(n >> 8) & 255} ${n & 255}`;
};

const ZINC = ["50", "100", "200", "300", "400", "500", "600", "700", "800", "900", "950"];
// Modo claro: para cada tom usado no desenho escuro, qual cor real usar.
const ZINC_CLARO = {
  50: "#09090b", // texto principal
  100: "#18181b",
  200: "#27272a",
  300: "#3f3f46",
  400: "#52525b",
  500: "#71717a",
  600: "#71717a", // texto "apagado" do escuro -> ainda legível no claro
  700: "#d4d4d8",
  800: "#e4e4e7", // bordas / chips
  900: "#ffffff", // cards
  950: "#f4f4f5", // fundo da tela
};

const DESTAQUES = ["amber", "orange", "red", "rose", "pink", "fuchsia", "emerald", "green", "teal", "cyan", "sky", "blue", "indigo", "violet", "purple", "lime", "yellow"];
const TONS_DESTAQUE = ["300", "400", "500"];
const DESTAQUE_CLARO = { 300: "800", 400: "700", 500: "600" };

const twColors = { zinc: {} };
let real = "", claro = "";
for (const t of ZINC) {
  twColors.zinc[t] = `rgb(var(--tz-zinc-${t}) / <alpha-value>)`;
  real += `  --tz-zinc-${t}: ${rgb(colors.zinc[t])};\n`;
  claro += `  --tz-zinc-${t}: ${rgb(ZINC_CLARO[t])};\n`;
}
for (const nome of DESTAQUES) {
  const p = paleta(nome);
  twColors[nome] = { ...p };
  for (const t of TONS_DESTAQUE) {
    twColors[nome][t] = `rgb(var(--tz-${nome}-${t}) / <alpha-value>)`;
    real += `  --tz-${nome}-${t}: ${rgb(p[t])};\n`;
    claro += `  --tz-${nome}-${t}: ${rgb(p[DESTAQUE_CLARO[t]])};\n`;
  }
}

const css = `/* GERADO por scripts/gerar-tema.cjs — não editar à mão. */
:root, html.dark, .tema-web {
${real}}
/* No escuro, o zinc-600 (texto "apagado") fica fraco demais sobre os cards — clareia um tom. */
html.dark {
  --tz-zinc-600: 113 113 122;
}
html:not(.dark) {
${claro}}
/* .tema-web reaplica a paleta original no próprio elemento (vence a herdada do html). */
html:not(.dark) .tema-web {
${real}}
`;
const dir = path.join(__dirname, "../src/ui/tokens");
fs.writeFileSync(path.join(dir, "theme.css"), css);
fs.writeFileSync(path.join(dir, "theme-colors.json"), JSON.stringify(twColors, null, 1));
console.log("tema gerado:", Object.keys(twColors).length, "paletas");
