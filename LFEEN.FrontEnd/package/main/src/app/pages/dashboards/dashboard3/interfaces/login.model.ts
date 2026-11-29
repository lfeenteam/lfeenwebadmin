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
