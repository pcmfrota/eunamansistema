import type { ComponentProps } from "react";
import Original from "../../../components/FichaPreviewModal";
import { useVoltarFecha } from "../lib/backStack";

// Ver compat/SearchableSelect.tsx — mesmo motivo (componente do site com variantes dark:).
export default function FichaPreviewModal(props: ComponentProps<typeof Original>) {
  // Só é montado quando aberto — voltar do Android fecha a ficha.
  useVoltarFecha(true, props.onClose, 1);
  return (
    <div className="tema-web contents">
      <Original {...props} />
    </div>
  );
}
