"use client";

import { useEffect, useState } from "react";
import { SearchableSelect, Option } from "@/components/SearchableSelect";

// Seletor do catálogo com a opção "OUTROS": ao escolher, abre um campo para digitar o local
// à mão. O texto digitado é salvo no mesmo campo da jornada (sem mudar o banco nem o catálogo).
// Um valor salvo que não está no catálogo já abre direto no modo "OUTROS".
const OUTROS = "__OUTROS__";

export function SelectComOutros({
  options, value, onChange, disabled, placeholder, placeholderOutro, inputClassName,
}: {
  options: Option[];
  value: string;
  onChange: (v: string) => void;
  disabled?: boolean;
  placeholder?: string;
  placeholderOutro?: string;
  inputClassName?: string;
}) {
  const noCatalogo = options.some(o => o.value === value);
  const [modoOutro, setModoOutro] = useState(false);
  // Valor que voltou a bater com o catálogo (outra jornada carregada, por exemplo): sai do modo.
  useEffect(() => { if (noCatalogo) setModoOutro(false); }, [noCatalogo]);
  const outro = modoOutro || (!!value && !noCatalogo);

  return (
    <div className="space-y-2">
      <SearchableSelect
        options={[...options, { value: OUTROS, label: "OUTROS (digitar)" }]}
        value={outro ? OUTROS : value}
        onChange={v => {
          if (v === OUTROS) {
            setModoOutro(true);
            if (noCatalogo) onChange("");
          } else {
            setModoOutro(false);
            onChange(v);
          }
        }}
        disabled={disabled}
        placeholder={placeholder}
      />
      {outro && (
        <input
          type="text"
          disabled={disabled}
          value={value}
          onChange={e => onChange(e.target.value.toUpperCase())}
          placeholder={placeholderOutro || "Digite o local..."}
          autoCapitalize="characters"
          maxLength={80}
          className={inputClassName}
        />
      )}
    </div>
  );
}
