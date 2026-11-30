import type { ComponentProps } from "react";
import Original from "../../../components/FichaPreviewModal";

// Ver compat/SearchableSelect.tsx — mesmo motivo (componente do site com variantes dark:).
export default function FichaPreviewModal(props: ComponentProps<typeof Original>) {
  return (
    <div className="tema-web contents">
      <Original {...props} />
    </div>
  );
}
