"use client";

import { useEffect, useState } from "react";
import ChecklistMecanicosClient, { type MecanicoChecklist, type VeiculoChecklist } from "./ChecklistMecanicosClient";
import { localDb } from "@/lib/offline-db";
import { useOffline } from "@/components/offline-provider";
import { PremiumLoader } from "@/components/premium-loader";
import { ehMecanicoAtivo } from "@/lib/colaboradores";
import { tipoChecklistDoEquipamento } from "@/lib/checklistMecanico";

function isEquipamentoAtivo(e: any) {
  const st = String(e.status || "Ativo").toUpperCase().trim();
  return !e.deleted_at && st !== "INATIVO" && st !== "BAIXADO" && st !== "DESATIVADO";
}

// Caminhões com checklist (Comboio, Pipa, Multifuncional, Munck) primeiro; os demais ativos
// continuam na lista (o tipo do checklist é escolhido à mão), como era antes.
function montarFrota(raw: any[]): VeiculoChecklist[] {
  return (raw || [])
    .filter(isEquipamentoAtivo)
    .filter((e) => e.placa)
    .map((e) => ({
      id: e.id,
      placa: String(e.placa).toUpperCase().trim(),
      tipo: e.tipo || null,
      modelo: e.modelo || null,
      modulo: e.modulo || e.local || null,
      area: e.area || null,
      categoria: e.categoria || e.co || null,
    }))
    .sort((a, b) => Number(!tipoChecklistDoEquipamento(a.tipo)) - Number(!tipoChecklistDoEquipamento(b.tipo)) || a.placa.localeCompare(b.placa));
}

function montarMecanicos(raw: any[]): MecanicoChecklist[] {
  return (raw || []).filter((c) => ehMecanicoAtivo(c)).map((c) => ({ id: c.id, nome: c.nome, matricula: c.matricula || null }));
}

type Stores = { equipamentos: any[]; checklists_mecanicos: any[]; colaboradores: any[] };
const STORES = ["equipamentos", "checklists_mecanicos", "colaboradores"] as const;

export default function ChecklistMecanicosPage() {
  const { isOnline } = useOffline();
  const [loading, setLoading] = useState(true);
  const [frota, setFrota] = useState<VeiculoChecklist[]>([]);
  const [mecanicos, setMecanicos] = useState<MecanicoChecklist[]>([]);
  const [checklists, setChecklists] = useState<any[]>([]);

  useEffect(() => {
    let active = true;

    const aplicar = (st: Stores) => {
      setFrota(montarFrota(st.equipamentos || []));
      setMecanicos(montarMecanicos(st.colaboradores || []));
      setChecklists(st.checklists_mecanicos || []);
    };

    const loadData = async () => {
      try {
        const stores = await localDb.getManyStores<Stores>([...STORES]);
        if (active) {
          aplicar(stores);
          setLoading(false);
        }
        if (isOnline) {
          const { syncTables } = await import("@/lib/offline-sync");
          const syncSuccess = await syncTables([...STORES]);
          if (syncSuccess) {
            const fresh = await localDb.getManyStores<Stores>([...STORES]);
            if (active) aplicar(fresh);
          }
        }
      } catch (err) {
        console.error("Erro ao carregar Checklist Mecânico:", err);
        if (active) setLoading(false);
      }
    };

    loadData();

    window.addEventListener("offline-sync-completed", loadData);
    window.addEventListener("offline-db-updated-checklists_mecanicos", loadData);
    return () => {
      active = false;
      window.removeEventListener("offline-sync-completed", loadData);
      window.removeEventListener("offline-db-updated-checklists_mecanicos", loadData);
    };
  }, [isOnline]);

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[70vh] w-full">
        <PremiumLoader type="squares-sequential" text="Carregando Checklist Mecânico" subtext="Buscando registros locais..." />
      </div>
    );
  }

  return <ChecklistMecanicosClient frota={frota} mecanicos={mecanicos} checklistsIniciais={checklists} />;
}
