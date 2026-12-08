import SincronizacaoClient from "./SincronizacaoClient";

export const metadata = {
  title: "Central de Sincronização | Eunaman",
};

// Acesso controlado pelo middleware (módulo '/sincronizacao' em lib/modulos.ts) e pelo RLS
// de public.sync_dispositivos (user_has_module('/sincronizacao')).
export default function SincronizacaoPage() {
  return <SincronizacaoClient />;
}
