import "server-only";
import { requirePermission, type Permission } from "./requirePermission";

type Session = Awaited<ReturnType<typeof requirePermission>>;

/**
 * Like `requirePermission`, but a role that is too low comes back as `denied`
 * so the page can say «No tienes permiso» instead of the generic load error.
 * Any other failure (no session, read error) still throws.
 */
export async function permissionOrDenied(
  permission: Permission,
): Promise<{ denied: false; session: Session } | { denied: true }> {
  try {
    return { denied: false, session: await requirePermission(permission) };
  } catch (error) {
    if (error instanceof Error && error.message === "permission_denied")
      return { denied: true };
    throw error;
  }
}
