/**
 * BUG-4472: protected roles. The API marks the SuperAdmin role `isSystem` and returns
 * `canEdit` / `canDelete` = false for it and for any role the signed-in user holds; it refuses
 * those writes anyway, so the screens hide the actions instead of letting the admin run into a toast.
 * An older API sends none of these fields: then nothing is locked (same behaviour as before).
 */
export interface RoleLockFlags {
  isSystem?: unknown;
  canEdit?: unknown;
  canDelete?: unknown;
}

/** Why a role can't be edited: 'system' (SuperAdmin), 'own' (a role the user holds), or null. */
export type RoleLockReason = 'system' | 'own' | null;

/** The role's details and permissions may be changed (still needs Roles.Update). */
export function roleCanEdit(role: RoleLockFlags | null | undefined): boolean {
  return role?.isSystem !== true && role?.canEdit !== false;
}

/** The role may be deleted (still needs Roles.Delete). */
export function roleCanDelete(role: RoleLockFlags | null | undefined): boolean {
  return role?.isSystem !== true && role?.canDelete !== false;
}

/** The reason shown next to a role that can't be edited; null for an editable role. */
export function roleLockReason(role: RoleLockFlags | null | undefined): RoleLockReason {
  if (role?.isSystem === true) return 'system';
  return role?.canEdit === false ? 'own' : null;
}

/** Translation key of the lock reason. */
export function roleLockMessageKey(reason: RoleLockReason): string | null {
  if (reason === 'system') return 'd3.rolesPage.lock.system';
  if (reason === 'own') return 'd3.rolesPage.lock.own';
  return null;
}
