import type { Config } from "tailwindcss";
import baseConfig from "../tailwind.config";
import temaCores from "./src/ui/tokens/theme-colors.json";

// Reaproveita o tema do app principal (cores/tokens) pra manter a mesma identidade
// visual quando os componentes reais forem portados nas próximas fases — só troca
// os caminhos de "content" pros deste projeto Vite + os diretórios reaproveitados.
//
// Modo claro/escuro: zinc e os tons 300/400/500 das cores de destaque viram variáveis CSS
// (gerados por scripts/gerar-tema.cjs em src/ui/tokens/theme.css), então todas as telas
// trocam de tema sem precisar reescrever as classes.
const config: Config = {
  ...baseConfig,
  content: [
    "./index.html",
    "./src/**/*.{ts,tsx}",
    "../components/**/*.{ts,tsx}",
  ],
  theme: {
    ...baseConfig.theme,
    extend: {
      ...baseConfig.theme?.extend,
      colors: {
        ...(baseConfig.theme?.extend?.colors as Record<string, unknown>),
        ...(temaCores as Record<string, unknown>),
      },
    },
  },
};
export default config;
