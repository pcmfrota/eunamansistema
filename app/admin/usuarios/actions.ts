"use server";

import { createClient as createServerClient } from "@/utils/supabase/server";
import { createClient } from "@supabase/supabase-js";
import { revalidatePath } from "next/cache";
import { registrarExclusao } from "@/lib/audit-log";

// Helper para operações administrativas (requer SERVICE_ROLE_KEY)
const getAdminClient = () => {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!supabaseServiceKey) {
    throw new Error("SUPABASE_SERVICE_ROLE_KEY não configurada no servidor.");
  }

  return createClient(supabaseUrl, supabaseServiceKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false
    }
  });
};

export async function getUsers() {
  const supabase = createServerClient();
  const { data: profiles, error } = await supabase
    .from("profiles")
    .select("*")
    .order("full_name");

  if (error) return { error: error.message };
  return { profiles };
}

export async function updateUserRole(userId: string, newRole: string) {
  const supabase = createServerClient();
  
  // Verifica se quem está tentando atualizar é admin
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Não autenticado" };

  const { data: adminProfile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single();

  if (adminProfile?.role !== 'admin') {
    return { error: "Apenas administradores podem alterar cargos." };
  }

  // Usa o client de service role para a gravação: a política de RLS de "admin edita
  // qualquer perfil" depende de estado que pode ficar dessincronizado, e nesse caso o
  // update() roda sem erro mas afeta 0 linhas silenciosamente. A autorização acima
  // (checar se quem está chamando é admin) já garante que só um admin chega até aqui.
  const adminClient = getAdminClient();

  // 1. Atualiza na tabela de perfis (para visualização no app)
  const { error: profileError } = await adminClient
    .from("profiles")
    .update({ role: newRole })
    .eq("id", userId);

  if (profileError) return { error: profileError.message };

  // 2. Atualiza no Auth App Metadata (para permissões de fato no JWT)
  try {
    const { error: authError } = await adminClient.auth.admin.updateUserById(userId, {
      app_metadata: { role: newRole }
    });
    if (authError) throw authError;
  } catch (err: any) {
    console.error("Erro ao sincronizar Auth Metadata:", err.message);
    // Não paramos aqui pois o perfil já foi atualizado, mas avisamos o admin
  }

  revalidatePath("/admin/usuarios");
  return { success: true };
}

// Concede ao usuário o preset de módulos do cargo escolhido (role_permissions.allowed_tabs)
// como ponto de partida — a partir daí o acesso dele é individual (tabela
// user_module_permissions), o cargo não volta a afetar automaticamente.
async function seedUserModulePermissionsFromRole(adminClient: ReturnType<typeof getAdminClient>, userId: string, role: string) {
  const { data: rolePerm } = await adminClient
    .from("role_permissions")
    .select("allowed_tabs")
    .eq("role", role)
    .maybeSingle();

  const tabs: string[] = (rolePerm?.allowed_tabs || []).map((t: string) => (t === "/" ? "/dashboard" : t));
  if (tabs.length === 0) return;

  await adminClient
    .from("user_module_permissions")
    .upsert(tabs.map(modulo => ({ user_id: userId, modulo })), { onConflict: "user_id,modulo" });
}

export async function createNewUser(formData: FormData) {
  const email = formData.get("email") as string;
  const password = formData.get("password") as string;
  const fullName = formData.get("full_name") as string;
  const role = formData.get("role") as string;
  const filialId = (formData.get("filial_id") as string) || "MATRIZ";

  // Segurança: só admin cria usuário (esta action usa service role e é chamável por POST).
  const check = await verificarAdmin(createServerClient());
  if ("error" in check) return { error: check.error };
  if (!/^[a-z_]{2,40}$/.test(String(role || ""))) return { error: "Cargo inválido." };

  try {
    const adminClient = getAdminClient();

    // 1. Cria o usuário no Auth (com auto-confirmação se possível)
    const { data: authData, error: authError } = await adminClient.auth.admin.createUser({
      email,
      password,
      email_confirm: true, // Auto-confirmação
      user_metadata: { full_name: fullName },
      app_metadata: { role } // Define o cargo de imediato no token
    });

    if (authError) throw authError;

    // 2. Atualiza o perfil (o trigger handle_new_user já deve ter criado, mas garantimos o role)
    const { error: profileError } = await adminClient
      .from("profiles")
      .update({
        role,
        full_name: fullName,
        filial_id: filialId,
        email,
        status: "aprovado",
      })
      .eq("id", authData.user.id);

    if (profileError) throw profileError;

    await seedUserModulePermissionsFromRole(adminClient, authData.user.id, role);

    revalidatePath("/admin/usuarios");
    return { success: true };
  } catch (error: any) {
    return { error: error.message || "Erro ao criar usuário administrador." };
  }
}

export async function deleteUser(userId: string) {
  try {
    const supabase = createServerClient();

    // Segurança: só admin exclui usuário (esta action usa service role e é chamável por POST).
    const check = await verificarAdmin(supabase);
    if ("error" in check) return { error: check.error };

    // Captura o snapshot do perfil ANTES de excluir, pois o registro em `profiles`
    // cascateia (e desaparece) assim que o usuário é apagado do Auth.
    let profileSnapshot: any = null;
    try {
      const { data: profileData } = await supabase
        .from("profiles")
        .select("id, full_name, email, role, filial_id")
        .eq("id", userId)
        .maybeSingle();
      profileSnapshot = profileData;
    } catch (snapshotErr) {
      console.warn("Falha ao capturar snapshot do perfil antes da exclusão do usuário:", snapshotErr);
    }

    const adminClient = getAdminClient();

    // Deleta do Auth (isso cascateia para o profile devido ao ON DELETE CASCADE no SQL)
    const { error } = await adminClient.auth.admin.deleteUser(userId);

    if (error) throw error;

    await registrarExclusao({
      supabase,
      modulo: "Usuário do Sistema",
      tabelaOrigem: "profiles",
      registroId: userId,
      descricao: `${profileSnapshot?.full_name || profileSnapshot?.email || userId} (${profileSnapshot?.role || ''})`,
      dados: profileSnapshot,
    });

    revalidatePath("/admin/usuarios");
    return { success: true };
  } catch (error: any) {
    return { error: error.message };
  }
}

// Define diretamente a senha de qualquer usuário (apenas admins)
export async function adminSetUserPassword(userId: string, newPassword: string) {
  const supabase = createServerClient();

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Não autenticado" };

  const { data: adminProfile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single();

  if (adminProfile?.role !== 'admin') {
    return { error: "Apenas administradores podem alterar a senha de outros usuários." };
  }

  if (!newPassword || newPassword.length < 6) {
    return { error: "A senha deve ter pelo menos 6 caracteres." };
  }

  const adminClient = getAdminClient();

  const { error: authError } = await adminClient.auth.admin.updateUserById(userId, {
    password: newPassword,
    email_confirm: true,
  });
  if (authError) return { error: authError.message };

  revalidatePath("/admin/usuarios");
  return { success: true };
}

// Atualiza a filial de um usuário (apenas admins)
export async function updateUserFilial(userId: string, newFilialId: string) {
  const supabase = createServerClient();
  
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Não autenticado" };

  const { data: adminProfile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single();

  if (adminProfile?.role !== 'admin') {
    return { error: "Apenas administradores podem alterar filiais." };
  }

  // Mesma observação de updateUserRole: usa service role para garantir a gravação.
  const adminClient = getAdminClient();
  const { error } = await adminClient
    .from("profiles")
    .update({ filial_id: newFilialId })
    .eq("id", userId);

  if (error) return { error: error.message };

  revalidatePath("/admin/usuarios");
  return { success: true };
}

export async function getRolePermissions() {
  const supabase = createServerClient();
  const { data, error } = await supabase
    .from("role_permissions")
    .select("*");

  if (error) return { error: error.message };
  return { permissions: data };
}

// Lista todas as filiais ativas do banco
export async function getFiliais() {
  const supabase = createServerClient();
  const { data, error } = await supabase
    .from('filiais')
    .select('id, nome, ativo')
    .order('id');

  if (error) return { filiais: [] as { id: string; nome: string; ativo: boolean }[] };
  return { filiais: data as { id: string; nome: string; ativo: boolean }[] };
}

// Cria uma nova filial (apenas admin)
export async function createFilial(formData: FormData) {
  const supabase = createServerClient();

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Não autenticado" };

  const { data: adminProfile } = await supabase
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .single();

  if (adminProfile?.role !== 'admin') {
    return { error: "Apenas administradores podem criar filiais." };
  }

  const nome = (formData.get('nome') as string || '').trim();
  if (!nome) return { error: "Nome da filial é obrigatório." };

  // Gera ID a partir do nome: remove acentos, espaços e caracteres especiais
  const id = nome
    .toUpperCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '') // remove acentos
    .replace(/[^A-Z0-9]/g, '_')                         // substitui especiais por _
    .replace(/_+/g, '_')                                 // colapsa underscores duplicados
    .replace(/^_|_$/g, '');                              // remove _ inicial/final

  const { error } = await supabase
    .from('filiais')
    .insert({ id, nome, ativo: true });

  if (error) {
    if (error.code === '23505') return { error: `Já existe uma filial com o ID "${id}". Use um nome diferente.` };
    return { error: error.message };
  }

  revalidatePath('/admin/usuarios');
  return { success: true, id, nome };
}


export async function updateRolePermissions(role: string, allowedTabs: string[]) {
  const supabase = createServerClient();
  
  // Verifica se quem está tentando atualizar é admin
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Não autenticado" };

  const { data: adminProfile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single();

  if (adminProfile?.role !== 'admin') {
    return { error: "Apenas administradores podem alterar permissões." };
  }

  const { error } = await supabase
    .from("role_permissions")
    .upsert({ 
      role, 
      allowed_tabs: allowedTabs,
      updated_at: new Date().toISOString()
    });

  if (error) return { error: error.message };

  revalidatePath("/"); // Revalida para atualizar a sidebar
  return { success: true };
}

// ─── Aprovação de autocadastro ───
// Só aqui (via service role) o cargo pedido no autocadastro vira o role de verdade —
// o próprio usuário nunca consegue fazer essa troca sozinho (ver gatilho
// prevent_self_role_escalation no banco).

async function verificarAdmin(supabase: any) {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Não autenticado" } as const;

  const { data: adminProfile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .single();

  if (adminProfile?.role !== "admin") {
    return { error: "Apenas administradores podem aprovar ou rejeitar cadastros." } as const;
  }
  return { ok: true } as const;
}

export async function aprovarUsuario(userId: string, roleAprovado: string) {
  const supabase = createServerClient();
  const check = await verificarAdmin(supabase);
  if ("error" in check) return { error: check.error };

  const adminClient = getAdminClient();

  const { error: profileError } = await adminClient
    .from("profiles")
    .update({ role: roleAprovado, status: "aprovado" })
    .eq("id", userId);

  if (profileError) return { error: profileError.message };

  try {
    const { error: authError } = await adminClient.auth.admin.updateUserById(userId, {
      app_metadata: { role: roleAprovado },
    });
    if (authError) throw authError;
  } catch (err: any) {
    console.error("Erro ao sincronizar Auth Metadata na aprovação:", err.message);
  }

  await seedUserModulePermissionsFromRole(adminClient, userId, roleAprovado);

  revalidatePath("/admin/usuarios");
  return { success: true };
}

export async function rejeitarUsuario(userId: string) {
  const supabase = createServerClient();
  const check = await verificarAdmin(supabase);
  if ("error" in check) return { error: check.error };

  const adminClient = getAdminClient();

  const { error } = await adminClient
    .from("profiles")
    .update({ status: "rejeitado" })
    .eq("id", userId);

  if (error) return { error: error.message };

  revalidatePath("/admin/usuarios");
  return { success: true };
}

// ─── Bloquear / desbloquear usuário (Cenário F — controle de acesso) ───
// Bloqueado = status sai de 'aprovado', o que já é suficiente pra: (1) o
// middleware recusar login/navegação (qualquer status != 'aprovado' já cai
// nessa regra em app/login/page.tsx e middleware.ts), e (2) user_is_active()
// no banco passar a negar todo RLS de módulo pra sessões já abertas, sem
// precisar esperar o usuário deslogar.
export async function bloquearUsuario(userId: string) {
  const supabase = createServerClient();
  const check = await verificarAdmin(supabase);
  if ("error" in check) return { error: check.error };

  const adminClient = getAdminClient();
  const { error } = await adminClient
    .from("profiles")
    .update({ status: "bloqueado" })
    .eq("id", userId);

  if (error) return { error: error.message };

  revalidatePath("/admin/usuarios");
  return { success: true };
}

export async function desbloquearUsuario(userId: string) {
  const supabase = createServerClient();
  const check = await verificarAdmin(supabase);
  if ("error" in check) return { error: check.error };

  const adminClient = getAdminClient();
  const { error } = await adminClient
    .from("profiles")
    .update({ status: "aprovado" })
    .eq("id", userId);

  if (error) return { error: error.message };

  revalidatePath("/admin/usuarios");
  return { success: true };
}

// ─── Permissões individuais por usuário (substitui role_permissions como
// fonte de autorização real; ver supabase/migrations/20261110000000_user_module_permissions.sql) ───
export async function getUserModulePermissions() {
  const supabase = createServerClient();
  const { data, error } = await supabase
    .from("user_module_permissions")
    .select("*");

  if (error) return { error: error.message };
  return { permissions: data as { id: string; user_id: string; modulo: string }[] };
}

export async function updateUserModulePermissions(userId: string, modulos: string[]) {
  const supabase = createServerClient();
  const check = await verificarAdmin(supabase);
  if ("error" in check) return { error: check.error };

  const { data: { user } } = await supabase.auth.getUser();
  const adminClient = getAdminClient();

  // Substitui a lista inteira do usuário (mais simples e seguro que diffs
  // incrementais — essa tela sempre manda a lista completa marcada na UI).
  const { error: delError } = await adminClient
    .from("user_module_permissions")
    .delete()
    .eq("user_id", userId);
  if (delError) return { error: delError.message };

  if (modulos.length > 0) {
    const { error: insError } = await adminClient
      .from("user_module_permissions")
      .insert(modulos.map(modulo => ({ user_id: userId, modulo, granted_by: user?.id })));
    if (insError) return { error: insError.message };
  }

  revalidatePath("/admin/usuarios");
  revalidatePath("/");
  return { success: true };
}
