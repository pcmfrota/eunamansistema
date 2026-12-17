import { redirect } from "next/navigation";
import { createClient } from "@/utils/supabase/server";
import InspecaoFrotaMecClient from "./InspecaoFrotaMecClient";
import { ehMecanicoAtivo } from "@/lib/colaboradores";

export const metadata = {
  title: "Inspeção de Frota MEC | EUNAMAN SISTEMA",
  description: "Checklist quinzenal de inspeção de campo da frota pesada (app e site)",
};

// Consulta e lançamento pelo site (o app do celular lança no campo).
export default async function InspecaoFrotaMecPage() {
  const supabase = createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const desde = new Date(Date.now() - 180 * 86_400_000).toISOString().slice(0, 10);
  const [{ data: equipamentos }, { data: inspecoes }, { data: ultimas }, { data: colaboradores }] = await Promise.all([
    supabase.from("equipamentos").select("id, placa, tipo, modelo, modulo, area, categoria, status"),
    supabase
      .from("inspecao_frota_mec")
      .select("id, placa, tipo_checklist, data_inspecao, hora_inicio, hora_fim, mecanico, qtd_conforme, qtd_nc, qtd_na, total_itens, resultado, veiculo_liberado, prioridade_nc, concordou_em, created_at")
      .gte("data_inspecao", desde)
      .order("data_inspecao", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(1000),
    supabase.rpc("inspecao_frota_mec_ultimas"),
    supabase.from("colaboradores").select("*"),
  ]);
  const mecanicos = (colaboradores || [])
    .filter((c: any) => ehMecanicoAtivo(c))
    .map((c: any) => ({ id: String(c.id), nome: String(c.nome), matricula: c.matricula ? String(c.matricula) : null }));

  return (
    <div className="min-h-screen w-full flex flex-col pt-[70px] lg:pt-0 lg:pl-64 transition-all duration-300 relative overflow-hidden">
      <InspecaoFrotaMecClient equipamentos={equipamentos || []} inspecoes={inspecoes || []} ultimas={(ultimas as any[]) || []} mecanicos={mecanicos} />
    </div>
  );
}
