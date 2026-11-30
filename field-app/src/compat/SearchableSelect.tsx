import type { ComponentProps } from "react";
import { SearchableSelect as Original } from "../../../components/SearchableSelect";
export type { Option } from "../../../components/SearchableSelect";

// Componente compartilhado com o site (tem variantes dark: próprias). "tema-web" devolve a
// paleta original pra ele, senão a paleta invertida do modo claro do app o deixaria ilegível.
export function SearchableSelect(props: ComponentProps<typeof Original>) {
  return (
    <div className="tema-web contents">
      <Original {...props} />
    </div>
  );
}
