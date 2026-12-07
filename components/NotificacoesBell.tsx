'use client'

// Sino do cabeçalho (sidebar e barra mobile). A lógica toda fica na central compartilhada
// com o app de campo: components/notificacoes/CentralNotificacoes.tsx.
import { SinoNotificacoes } from './notificacoes/CentralNotificacoes'

export default function NotificacoesBell() {
  return <SinoNotificacoes />
}
