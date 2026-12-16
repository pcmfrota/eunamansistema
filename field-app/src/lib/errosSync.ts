// Classificação de erros de envio (fila offline e gravações online com fallback offline).
/** Falha de rede/conexão (não é culpa do registro): vale esperar a internet e tentar de novo. */
export function ehErroDeRede(error: any): boolean {
  const msg = String(error?.message || error || "").toLowerCase();
  return [
    "failed to fetch", "networkerror", "network request failed", "network error", "load failed",
    "fetch failed", "timeout", "timed out", "aborted", "abort", "econn", "enotfound", "socket",
    "sem conexão", "sem internet", "offline", "503", "502", "504", "gateway", "service unavailable",
  ].some((k) => msg.includes(k));
}

/**
 * Erro que pode se resolver sozinho (rede, servidor fora do ar, sessão expirando)? Se for, o
 * registro deve ficar guardado no aparelho e na fila; se não for (dado recusado pelo
 * servidor), avisar o usuário na hora em vez de "salvar offline" um envio que nunca vai entrar.
 */
export function ehErroTemporario(error: any): boolean {
  return isRetryableError(error);
}

function isRetryableError(error: any): boolean {
  if (!error) return false;
  const msg = String(error.message || error || "").toLowerCase();
  if (ehErroDeRede(error)) return true;

  const nonRetryableKeywords = [
    "zod", "validation", "obrigatório", "obrigatoria", "required", "violates", "duplicate key",
    "not-null", "foreign key", "permission", "not authorized", "row-level security",
    "rls", "negada", "inválido", "invalid", "forbidden", "bad request", "null value",
    "apenas administradores", "apenas o administrador", "pode cadastrar", "profiles_pkey", "unique_violation",
    "já existe", "ja existe", "não encontrad", "nao encontrad", "not found", "pgrst116",
    "json object requested", "check constraint", "deve estar", "fora do período", "fora do periodo",
  ];

  for (const keyword of nonRetryableKeywords) {
    if (msg.includes(keyword)) return false;
  }

  return true;
}
