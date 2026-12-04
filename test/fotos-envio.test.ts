import { describe, it, expect, vi } from "vitest";

vi.mock("@/utils/supabase/client", () => ({ createClient: () => ({}) }));
vi.mock("@/lib/offline-db", () => ({ localDb: {} }));
vi.mock("../lib/offline-db", () => ({ localDb: {} }));

import { caminhoDaUrl, ehUrlFotoCampo, ehFotoBase64, resolverFotoParaFicha } from "@/lib/fotosEnvio";

const URL_OS = "https://abc.supabase.co/storage/v1/object/public/fotos-campo/os/3f2a9c.jpg";

describe("fotosEnvio — endereços", () => {
  it("reconhece endereço do bucket fotos-campo", () => {
    expect(ehUrlFotoCampo(URL_OS)).toBe(true);
    expect(ehUrlFotoCampo("https://abc.supabase.co/storage/v1/object/public/documentos/x.jpg")).toBe(false);
    expect(ehUrlFotoCampo("data:image/jpeg;base64,AAAA")).toBe(false);
    expect(ehUrlFotoCampo(null)).toBe(false);
  });

  it("extrai o caminho, ignorando query string", () => {
    expect(caminhoDaUrl(URL_OS)).toBe("os/3f2a9c.jpg");
    expect(caminhoDaUrl(URL_OS + "?t=1")).toBe("os/3f2a9c.jpg");
    expect(caminhoDaUrl("https://outro/x.jpg")).toBeNull();
  });

  it("base64 é reconhecida e volta igual na ficha (fotos antigas)", async () => {
    const b64 = "data:image/png;base64,iVBORw0KGgo=";
    expect(ehFotoBase64(b64)).toBe(true);
    expect(ehFotoBase64("")).toBe(false);
    expect(await resolverFotoParaFicha(b64)).toBe(b64);
    expect(await resolverFotoParaFicha("")).toBe("");
    expect(await resolverFotoParaFicha(null)).toBeNull();
  });
});
