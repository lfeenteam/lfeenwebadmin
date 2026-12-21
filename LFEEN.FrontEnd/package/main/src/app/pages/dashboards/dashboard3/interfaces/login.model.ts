/** Where the session runs. The server keeps one web session per admin; mobile sessions are per device. */
export type LoginChannel = 'web' | 'mobile';

export interface LoginRequest {
  email: string;
  password: string;
  /** Optional on the server (defaults to web when there's no deviceId); LoginService always sends 'web'. */
  channel?: LoginChannel;
  /** Mobile only: a stable id per device. The web never sends it. */
  deviceId?: string;
}

/**
 * The sidebar section a top-level entry belongs to (TAS-2711). Set by the backend, so a new
 * section or a page moved between sections needs no frontend change. `title` arrives
 * translated like the item's own; `order` sorts the sections, the item's `order` sorts it
 * within its section.
 */
export interface SidebarGroup {
  key: string;
  title: string;
  order: number;
  /** TAS-3677: the section's platform. */
  platform?: 'lfeen' | 'ride';
}

export interface SidebarItem {
  id: string;
  key: string;
  title?: string;
  icon: string | null;
  route: string | null;
  requiredPermission: string | null;
  entityId: string | null;
  order: number;
  children: SidebarItem[];
  /** Top-level entries only; null = above every section, with no heading (the dashboard). Children take their parent's. */
  group?: SidebarGroup | null;
  /** TAS-3677: which platform shows the entry; `shared` = every platform (team and oversight pages). */
  platform?: 'lfeen' | 'ride' | 'shared';
}

export interface LoginResponse {
  accessToken: string;
  refreshToken: string;
  accessTokenExpiresAt: string;
  refreshTokenExpiresAt: string;
  userId: string;
  fullName: string;
  email: string;
  phoneNumber?: string | null;
  roles: string[];
  permissions: string[];
  sidebar: SidebarItem[];
}

/** How the admin proves the second step. The server reads them case-insensitively (TAS-2362). */
export type TwoFactorMethod = 'Authenticator' | 'Email' | 'RecoveryCode';

/**
 * What /login returns (200) when the password was right but the account has 2FA on.
 * `twoFactorToken` is not a session token: it only works on 2fa/send-code and 2fa/verify,
 * lives a few minutes, and is kept in memory only — a page reload starts the login over.
 */
export interface TwoFactorChallenge {
  success: false;
  requiresTwoFactor: true;
  message?: string;
  twoFactorToken: string;
  twoFactorMethods: TwoFactorMethod[];
}

export type LoginResult = LoginResponse | TwoFactorChallenge;

export function isTwoFactorChallenge(result: LoginResult | null | undefined): result is TwoFactorChallenge {
  return !!result && (result as TwoFactorChallenge).requiresTwoFactor === true;
}

export interface TwoFactorVerifyRequest {
  twoFactorToken: string;
  method: TwoFactorMethod;
  code: string;
}
