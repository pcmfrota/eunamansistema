'use client'

import { useEffect, useRef } from 'react'

// Rascunho automático de formulários longos (ex.: jornada da Mão de Obra): grava no
// aparelho, a cada alteração, o que o colaborador está preenchendo e ainda não salvou.
// Se o app for fechado, a tela bloqueada ou o Android matar o processo, ao reabrir a
// tela o conteúdo volta como estava. Usa localStorage (síncrono), o que permite gravar
// também no instante em que o app vai pro segundo plano, sem depender de await.

const PREFIXO = '@eunaman:rascunho:'
const VALIDADE_MS = 7 * 24 * 60 * 60 * 1000

export type RascunhoSalvo<T> = { dados: T; salvoEm: number }

export function lerRascunho<T>(chave: string | null): RascunhoSalvo<T> | null {
  if (!chave || typeof window === 'undefined') return null
  try {
    const bruto = localStorage.getItem(PREFIXO + chave)
    if (!bruto) return null
    const r = JSON.parse(bruto) as RascunhoSalvo<T>
    if (!r || typeof r.salvoEm !== 'number' || Date.now() - r.salvoEm > VALIDADE_MS) {
      localStorage.removeItem(PREFIXO + chave)
      return null
    }
    return r
  } catch {
    return null
  }
}

export function apagarRascunho(chave: string | null) {
  if (!chave || typeof window === 'undefined') return
  try { localStorage.removeItem(PREFIXO + chave) } catch { /* armazenamento indisponível */ }
}

function gravar<T>(chave: string, dados: T) {
  try {
    localStorage.setItem(PREFIXO + chave, JSON.stringify({ dados, salvoEm: Date.now() }))
  } catch { /* cota cheia ou modo privado: segue sem rascunho */ }
}

/**
 * Grava `dados` como rascunho sempre que mudarem (com 400 ms de folga entre gravações)
 * e imediatamente quando a página/app sai de cena. `ativo = false` pausa a gravação
 * (ex.: antes de terminar de restaurar o rascunho anterior, pra não sobrescrevê-lo).
 */
export function useRascunhoAutomatico<T>(chave: string | null, dados: T, ativo: boolean) {
  const ultimoRef = useRef({ chave, dados, ativo })
  ultimoRef.current = { chave, dados, ativo }

  useEffect(() => {
    if (!ativo || !chave) return
    const t = setTimeout(() => gravar(chave, dados), 400)
    return () => clearTimeout(t)
  }, [chave, dados, ativo])

  useEffect(() => {
    const descarregar = () => {
      const { chave: c, dados: d, ativo: a } = ultimoRef.current
      if (a && c) gravar(c, d)
    }
    const aoMudarVisibilidade = () => { if (document.visibilityState === 'hidden') descarregar() }
    window.addEventListener('pagehide', descarregar)
    document.addEventListener('visibilitychange', aoMudarVisibilidade)
    return () => {
      window.removeEventListener('pagehide', descarregar)
      document.removeEventListener('visibilitychange', aoMudarVisibilidade)
    }
  }, [])
}
