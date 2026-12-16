import { useEffect, useState } from "react";
import { localDb } from "@/lib/offline-db";
import { useOffline } from "@/components/offline-provider";
import { PremiumLoader } from "@/components/premium-loader";
import { ehMecanicoAtivo } from "@/lib/colaboradores";
import InspecaoFrotaMecClient, { type VeiculoInspecao, type MecanicoInspecao } from "./InspecaoFrotaMecClient";

// Frota pesada ativa — mesma regra da Programação Mecânica (categoria PESADA, status != Inativo).
function montarFrota(raw: any[]): VeiculoInspecao[] {
  return (raw || [])
    .filter((e) => !e.deleted_at)
    .filter((e) => String(e.categoria || "").toUpperCase().includes("PESADA"))
    .filter((e) => !["INATIVO", "BAIXADO", "DESATIVADO"].includes(String(e.status || "ATIVO").toUpperCase().trim()))
    .map((e) => ({
      id: e.id,
      placa: String(e.placa || "").toUpperCase().trim(),
      tipo: e.tipo || null,
      modelo: e.modelo || null,
      modulo: e.modulo || null,
      area: e.area || null,
    }))
    .filter((e) => e.placa)
    .sort((a, b) => a.placa.localeCompare(b.placa));
}

function montarMecanicos(raw: any[]): MecanicoInspecao[] {
  return (raw || []).filter((c) => ehMecanicoAtivo(c)).map((c) => ({ id: c.id, nome: c.nome, matricula: c.matricula || null }));
}

export default function InspecaoFrotaMecPage() {
  const { isOnline } = useOffline();
  const [loading, setLoading] = useState(true);
  const [frota, setFrota] = useState<VeiculoInspecao[]>([]);
  const [mecanicos, setMecanicos] = useState<MecanicoInspecao[]>([]);

  useEffect(() => {
    let ativo = true;
    const carregar = async () => {
      try {
        const st = await localDb.getManyStores<{ equipamentos: any[]; colaboradores: any[] }>(["equipamentos", "colaboradores"]);
        if (ativo) {
          setFrota(montarFrota(st.equipamentos));
          setMecanicos(montarMecanicos(st.colaboradores));
          setLoading(false);
        }
        if (isOnline) {
          const { syncTables } = await import("@/lib/offline-sync");
          if (await syncTables(["equipamentos", "colaboradores"])) {
            const f = await localDb.getManyStores<{ equipamentos: any[]; colaboradores: any[] }>(["equipamentos", "colaboradores"]);
            if (ativo) {
              setFrota(montarFrota(f.equipamentos));
              setMecanicos(montarMecanicos(f.colaboradores));
            }
          }
        }
      } catch (e) {
        console.error("Erro ao carregar Inspeção de Frota MEC:", e);
        if (ativo) setLoading(false);
      }
    };
    carregar();
    window.addEventListener("offline-sync-completed", carregar);
    return () => {
      ativo = false;
      window.removeEventListener("offline-sync-completed", carregar);
    };
  }, [isOnline]);

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[70vh] w-full">
        <PremiumLoader type="squares-sequential" text="Carregando Inspeção de Frota" subtext="Buscando registros locais..." />
      </div>
    );
  }

  return <InspecaoFrotaMecClient frota={frota} mecanicos={mecanicos} />;
}
