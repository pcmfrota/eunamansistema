"use client";

import { useEffect, useMemo, useState } from "react";
import ProgPrevClient from "./ProgPrevClient";
import { localDb } from "@/lib/offline-db";
import { useOffline } from "@/components/offline-provider";
import { PremiumLoader } from "@/components/premium-loader";
import { Settings2 } from "lucide-react";
import { anosParaFiltro } from "@/lib/calendario-suzano";

/** Ano do período do calendário Suzano que contém hoje; sem período cadastrado, o ano civil. */
function anoOperacionalHoje(calendario: any[]): number {
  const d = new Date();
  const hoje = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const periodo = calendario.find(
    (c) => String(c.data_inicio).slice(0, 10) <= hoje && hoje <= String(c.data_fim).slice(0, 10)
  );
  return periodo ? Number(periodo.ano) : d.getFullYear();
}

const mapearEquipamentos = (lista: any[]) =>
  lista.map((e: any) => ({
    id: e.id,
    placa: e.placa,
    categoria: e.categoria,
    tipo: e.tipo,
    modulo: e.modulo,
  }));

export default function ProgramacaoPreventiva() {
  const { isOnline } = useOffline();
  const [loading, setLoading] = useState(true);
  // Guarda TODOS os lançamentos e períodos; o recorte do ano é feito abaixo, pelo ano escolhido.
  const [todosProg, setTodosProg] = useState<any[]>([]);
  const [todosCal, setTodosCal] = useState<any[]>([]);
  const [equipamentos, setEquipamentos] = useState<any[]>([]);
  // null = automático (ano operacional de hoje: o RF'01/2027 começa em 29/12/2026).
  const [anoEscolhido, setAnoEscolhido] = useState<number | null>(null);

  useEffect(() => {
    let active = true;

    const loadData = async () => {
      try {
        // 1. Carrega local (Offline-First em lote)
        const progStores = ["prev_prog_semanal", "calendario_suzano", "equipamentos"];
        const stores = await localDb.getManyStores<{
          prev_prog_semanal: any[];
          calendario_suzano: any[];
          equipamentos: any[];
        }>(progStores);

        if (active) {
          setTodosProg(stores.prev_prog_semanal || []);
          setTodosCal(stores.calendario_suzano || []);
          setEquipamentos(mapearEquipamentos(stores.equipamentos || []));
          setLoading(false);
        }

        // 2. Se online, roda sync seletivo e atualiza do IndexedDB
        if (isOnline) {
          const { syncTables } = await import("@/lib/offline-sync");
          const syncSuccess = await syncTables(progStores);
          if (syncSuccess) {
            const freshStores = await localDb.getManyStores<{
              prev_prog_semanal: any[];
              calendario_suzano: any[];
              equipamentos: any[];
            }>(progStores);

            if (active) {
              setTodosProg(freshStores.prev_prog_semanal || []);
              setTodosCal(freshStores.calendario_suzano || []);
              setEquipamentos(mapearEquipamentos(freshStores.equipamentos || []));
            }
          }
        }
      } catch (err) {
        console.error("Erro ao carregar programação preventiva:", err);
        if (active) setLoading(false);
      }
    };

    loadData();

    window.addEventListener("offline-sync-completed", loadData);
    window.addEventListener("offline-db-updated-prev_prog_semanal", loadData);
    return () => {
      active = false;
      window.removeEventListener("offline-sync-completed", loadData);
      window.removeEventListener("offline-db-updated-prev_prog_semanal", loadData);
    };
  }, [isOnline]);

  const anoAtivo = anoEscolhido ?? anoOperacionalHoje(todosCal);
  // Anos do filtro: os que têm calendário Suzano cadastrado (lançamentos só como reserva).
  const anosDisponiveis = useMemo(
    () => anosParaFiltro(todosCal, [...todosProg.map((p) => p.ano), anoAtivo]).map(Number),
    [todosCal, todosProg, anoAtivo]
  );
  const progSemanais = useMemo(() => todosProg.filter((p) => Number(p.ano) === anoAtivo), [todosProg, anoAtivo]);
  const calendario = useMemo(() => todosCal.filter((c) => Number(c.ano) === anoAtivo), [todosCal, anoAtivo]);

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[70vh] w-full">
        <PremiumLoader type="squares-sequential" text="Carregando Programação Preventiva" subtext="Buscando registros locais..." />
      </div>
    );
  }

  return (
    <div className="flex flex-col max-w-[96rem] mx-auto w-full min-h-screen bg-gray-50">
      <div className="flex items-center gap-4 px-6 py-5 border-b border-gray-200 bg-white">
        <div className="p-3 bg-green-100 text-green-700 rounded-xl shadow-sm">
          <Settings2 size={24} />
        </div>
        <div>
          <h1 className="text-2xl font-black tracking-tight text-black">Programação Preventiva</h1>
          <p className="text-sm text-black mt-0.5 font-medium">
            Lançamentos pela aba Programação Semanal · Dashboards calculados automaticamente
          </p>
        </div>
      </div>

      <ProgPrevClient
        key={anoAtivo /* remonta (mês/semana ativos) ao trocar de ano */}
        progSemanais={progSemanais}
        calendario={calendario}
        equipamentos={equipamentos}
        anoAtivo={anoAtivo}
        anosDisponiveis={anosDisponiveis}
        onAnoChange={setAnoEscolhido}
      />
    </div>
  );
}
