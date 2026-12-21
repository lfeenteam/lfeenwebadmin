import { normalizeApiField } from './api-error.util';

/**
 * TAS-3649 / TAS-3743: every permission has a type (`domain`): Lfeen Host, Lfeen Ride or General.
 * A role or an employee can't hold Host and Ride permissions together; General goes with either.
 * Exempt: the SuperAdmin role and roles marked `allowsBothDomains` (marking one, or giving one to an
 * employee, needs Roles.GrantCrossDomain; clearing the mark doesn't). The server always has the last
 * word: these helpers only explain the rule before saving.
 */
export const GRANT_CROSS_DOMAIN_PERMISSION = 'Roles.GrantCrossDomain';

export type PermissionDomain = 'Host' | 'Ride' | 'General';
export const PERMISSION_DOMAINS: readonly PermissionDomain[] = ['Host', 'Ride', 'General'];

/**
 * 409 sent when two admins change linked roles / permissions / employees at the same moment.
 * Nothing was written. Per the API guide it is NOT retried automatically: show the message,
 * reload, and let the admin save again — the same handling as the other 409 conflicts.
 */
export const PERMISSION_DOMAIN_CONCURRENCY_CONFLICT = 'PERMISSION_DOMAIN_CONCURRENCY_CONFLICT';

export function isDomainConcurrencyConflict(err: unknown): boolean {
  const e = err as { error?: { errorCode?: unknown; code?: unknown } | null } | null;
  const code = e?.error?.errorCode ?? e?.error?.code;
  return typeof code === 'string' && code.toUpperCase() === PERMISSION_DOMAIN_CONCURRENCY_CONFLICT;
}

/** Any 409 (domain concurrency, ROLE_PERMISSIONS_CONFLICT…): nothing was written, reload. */
export function isConflictStatus(err: unknown): boolean {
  return (err as { status?: unknown } | null)?.status === 409;
}

/**
 * The server's (localized) message for `field` in a 400 VALIDATION_ERROR, or null.
 * `field` is compared without case and without a "Request." prefix ("permissionIds" ⇔ "PermissionIds").
 */
export function apiFieldMessage(err: unknown, ...fields: string[]): string | null {
  const errors = (err as { error?: { errors?: unknown } | null } | null)?.error?.errors;
  if (!Array.isArray(errors)) return null;
  const wanted = new Set(fields.map(normalizeApiField));
  const hit = errors.find(
    (e: { field?: unknown; message?: unknown } | null) =>
      wanted.has(normalizeApiField(e?.field)) && typeof e?.message === 'string' && e.message.trim() !== ''
  ) as { message: string } | undefined;
  return hit ? hit.message.trim() : null;
}

/** The fields the API names a "Host and Ride together" refusal of a role's permissions under. */
export const ROLE_PERMISSIONS_FIELDS = ['permissionId', 'permissionIds'];

/** `allowsBothDomains` from a role DTO: true / false, or null when the server didn't send it. */
export function readAllowsBothDomains(role: unknown): boolean | null {
  const value = (role as { allowsBothDomains?: unknown } | null | undefined)?.allowsBothDomains;
  return typeof value === 'boolean' ? value : null;
}

/**
 * A permission's type for display: null when the API sent none (older server — nothing is shown),
 * an unexpected value reads as Host (API guide 12.4).
 */
export function permissionDomain(perm: { domain?: unknown } | null | undefined): PermissionDomain | null {
  const raw = perm?.domain;
  if (raw === undefined || raw === null) return null;
  const value = String(raw).trim().toLowerCase();
  if (value === 'ride') return 'Ride';
  if (value === 'general') return 'General';
  return 'Host';
}

/**
 * The side (Host / Ride) a permission takes a role to, or null for General, a missing type or an
 * unexpected one — those never block anything (API guide 12.4).
 */
export function permissionSide(perm: { domain?: unknown } | null | undefined): 'Host' | 'Ride' | null {
  const value = String(perm?.domain ?? '').trim().toLowerCase();
  if (value === 'host') return 'Host';
  if (value === 'ride') return 'Ride';
  return null;
}

/**
 * The side the picked permissions are on: null when only General (or none), 'mixed' when both —
 * which only happens for an exempt role, the SuperAdmin role, or data from before the rule.
 */
export function selectedSide(selected: readonly { domain?: unknown }[]): 'Host' | 'Ride' | 'mixed' | null {
  let side: 'Host' | 'Ride' | null = null;
  for (const perm of selected) {
    const s = permissionSide(perm);
    if (!s) continue;
    if (side && side !== s) return 'mixed';
    side = s;
  }
  return side;
}

/**
 * The picked side that keeps `perm` from being added, or null when it can be added: the role is
 * exempt, the permission is already picked, it is General / untyped, or nothing typed is picked yet.
 * An already mixed selection (SuperAdmin, legacy data) blocks nothing.
 */
export function domainBlockingSide(
  perm: { domain?: unknown; selected?: boolean },
  selected: readonly { domain?: unknown }[],
  exempt: boolean
): 'Host' | 'Ride' | null {
  if (exempt || perm.selected) return null;
  const own = permissionSide(perm);
  if (!own) return null;
  const side = selectedSide(selected);
  if (side === null || side === 'mixed') return null;
  return side !== own ? side : null;
}
