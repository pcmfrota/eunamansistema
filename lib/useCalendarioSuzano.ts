'use client'

import { useEffect, useState } from 'react'
import { localDb } from '@/lib/offline-db'
import { useOffline } from '@/components/offline-provider'
import type { PeriodoSuzano } from '@/lib/calendario-suzano'

/**
 * Períodos do calendário Suzano (RF'XX): lê do banco local na hora e, com internet,
 * atualiza do servidor. Ordenados por data de início.
 */
export function useCalendarioSuzano(): PeriodoSuzano[] {
  const { isOnline } = useOffline()
  const [calendario, setCalendario] = useState<PeriodoSuzano[]>([])

  useEffect(() => {
    let ativo = true
    const carregar = async () => {
      const linhas = await localDb.getAll<any>('calendario_suzano')
      if (!ativo) return
      setCalendario(
        (linhas || [])
          .filter((p: any) => p?.data_inicio && p?.data_fim)
          .map((p: any) => ({
            ano: Number(p.ano),
            mes: Number(p.mes),
            data_inicio: String(p.data_inicio).slice(0, 10),
            data_fim: String(p.data_fim).slice(0, 10),
          }))
          .sort((a: PeriodoSuzano, b: PeriodoSuzano) => a.data_inicio.localeCompare(b.data_inicio))
      )
    }
    void (async () => {
      try {
        await carregar()
        if (isOnline) {
          const { syncTables } = await import('@/lib/offline-sync')
          if (await syncTables(['calendario_suzano'])) await carregar()
        }
      } catch (e) {
        console.warn('[calendário Suzano]', e)
      }
    })()
    return () => { ativo = false }
  }, [isOnline])

  return calendario
}
