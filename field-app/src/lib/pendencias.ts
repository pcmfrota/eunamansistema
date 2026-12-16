import { localDb } from "@/lib/offline-db";

// O que ainda está SÓ neste aparelho (não chegou ao servidor). Usado antes de sair da conta:
// sair com pendências deixava o trabalho offline órfão (e, até o APK 1.9.86, o logout nativo
// apagava tudo isso de vez).
export type PendenciasAparelho = {
  /** registros na fila de envio (OS, fichas, lançamentos...) ainda não enviados */
  fila: number;
  /** registros da fila que falharam e aguardam correção/nova tentativa */
  filaComFalha: number;
  /** fotos de registros já salvos, ainda não enviadas */
  fotos: number;
  /** rascunhos com alteração ainda não enviada */
  rascunhos: number;
  total: number;
};

export async function contarPendenciasDoAparelho(userId: string | null | undefined): Promise<PendenciasAparelho> {
  const r: PendenciasAparelho = { fila: 0, filaComFalha: 0, fotos: 0, rascunhos: 0, total: 0 };
  try {
    const fila = await localDb.getAll<any>("sync_queue");
    r.fila = fila.filter((i) => !i.failed).length;
    r.filaComFalha = fila.filter((i) => i.failed).length;
  } catch {}
  try {
    const fotos = await localDb.getAll<any>("fotos_envio_meta");
    r.fotos = fotos.filter((m) => m.status !== "enviada" && !m.invalido).length;
  } catch {}
  if (userId) {
    try {
      const aux = await localDb.getAll<any>("aux_config");
      r.rascunhos = aux.filter(
        (x) => String(x?.id || "").startsWith(`rasc:${userId}:`) && x?.draftData && x.draftData.statusSync !== "sincronizado"
      ).length;
    } catch {}
  }
  r.total = r.fila + r.filaComFalha + r.fotos + r.rascunhos;
  return r;
}

export function descreverPendencias(p: PendenciasAparelho): string {
  const partes: string[] = [];
  if (p.fila) partes.push(`${p.fila} ${p.fila === 1 ? "registro aguardando envio" : "registros aguardando envio"}`);
  if (p.filaComFalha) partes.push(`${p.filaComFalha} ${p.filaComFalha === 1 ? "registro com falha no envio" : "registros com falha no envio"}`);
  if (p.fotos) partes.push(`${p.fotos} ${p.fotos === 1 ? "foto não enviada" : "fotos não enviadas"}`);
  if (p.rascunhos) partes.push(`${p.rascunhos} ${p.rascunhos === 1 ? "rascunho não sincronizado" : "rascunhos não sincronizados"}`);
  return partes.join(", ");
}
