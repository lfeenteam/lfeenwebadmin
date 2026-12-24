import type { DemoAccountSignupLink } from './demo-signup-link.model';
import { toLatinDigits } from '../utils/digits.util';

// Demo (trial) host accounts — /api/admin/demo-accounts. Plain JSON responses
// (no success/data envelope). View needs DemoAccounts.View, every action DemoAccounts.Manage.

export type DemoAccountStatus = 'Ready' | 'Sent' | 'SendFailed' | 'Expired' | 'Disabled';
/** A channel an invitation can be sent on — the only values the forms ever send. */
export type DemoChannel = 'Email' | 'WhatsApp' | 'Sms';
/** An account's saved channel: "None" = made by name only, nothing sent yet (never sent by us). */
export type DemoAccountChannel = DemoChannel | 'None';
/** Merchant = host app (web + mobile), Client = guest app. Each account opens one app only. */
export type DemoAccountKind = 'Merchant' | 'Client';
/** How an account was made: by an admin directly, or by the prospect on a demo link. */
export type DemoAccountCreatedVia = 'Admin' | 'DemoLink';

export const DEMO_STATUSES: DemoAccountStatus[] = ['Ready', 'Sent', 'SendFailed', 'Expired', 'Disabled'];
export const DEMO_CHANNELS: DemoChannel[] = ['Email', 'WhatsApp', 'Sms'];
export const DEMO_KINDS: DemoAccountKind[] = ['Merchant', 'Client'];
export const DEFAULT_DEMO_KIND: DemoAccountKind = 'Merchant';

// Translation keys live under d3.demoAccounts.kinds.*.
export const DEMO_KIND_ICONS: Record<DemoAccountKind, string> = {
  Merchant: 'building-store',
  Client: 'user',
};

/** Accounts made before kinds existed (or an older server) carry no kind: they are host accounts. */
export function demoKindOf(account: { kind?: DemoAccountKind | null } | null | undefined): DemoAccountKind {
  return account?.kind === 'Client' ? 'Client' : DEFAULT_DEMO_KIND;
}

export const DEMO_PERMISSIONS = {
  view: 'demoaccounts.view',
  manage: 'demoaccounts.manage',
} as const;

// Translation keys live under d3.demoAccounts.status.* / d3.demoAccounts.channels.*.
export const DEMO_CHANNEL_ICONS: Record<DemoAccountChannel, string> = {
  Email: 'mail',
  WhatsApp: 'brand-whatsapp',
  Sms: 'message',
  None: 'send-off',
};

/** The server sends "-" when no verification code is configured — treat it as none. */
export function demoVerificationCode(value: string | null | undefined): string | null {
  const v = (value ?? '').trim();
  return v && v !== '-' ? v : null;
}

export interface DemoDelivery {
  channel: DemoChannel;
  /** Already masked by the server — shown as is. */
  recipient: string | null;
  succeeded: boolean;
  error: string | null;
  attemptedAt: string;
  adminName: string | null;
  /** The subject this attempt carried (email); null on WhatsApp/SMS and for older attempts. */
  renderedSubject?: string | null;
}

/** An email invitation file (§5). */
export interface DemoAttachment {
  id: string;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  createdAt?: string;
}

export function attachmentSize(a: DemoAttachment): number {
  return a.sizeBytes ?? 0;
}

export interface DemoAccount {
  id: string;
  /** Missing on older accounts/servers — read it through demoKindOf(). */
  kind?: DemoAccountKind | null;
  fullName: string;
  email: string | null;
  contactPhone: string | null;
  channel: DemoAccountChannel;
  loginPhone: string;
  loginSid: string;
  /**
   * Guest accounts only: sign-in data the guest app asks for at the identity step.
   * dd-MM-yyyy exactly as the app takes it — shown and copied as is, never parsed as a Date.
   */
  birthDate?: string | null;
  status: DemoAccountStatus;
  expiresAt: string;
  daysLeft: number;
  note: string | null;
  userId: string;
  /** Host account = its demo facility. Guest account = a hidden facility holding its sample bookings (not for display). */
  accountId: string;
  createdAt: string;
  /** The admin's name only (older data may still end in " · demo link" — read it through demoCreator). */
  createdByAdminName: string | null;
  /** How the account was made; may be missing until the admin API passes it on (BUG-4396). */
  createdVia?: DemoAccountCreatedVia | null;
  /** createdVia in the request language — not shown; the UI uses its own translation. */
  createdViaLabel?: string | null;
  lastSentAt: string | null;
  /** Email invitation subject (may hold variables); null = the default subject. Empty in list items. */
  invitationSubject: string | null;
  /** Invitation text for every channel (may hold variables); null = the standard invitation. */
  invitationMessage: string | null;
  /** Language of the invitation text; null = Ar. */
  invitationLanguage: InvitationLanguage | null;
  /** The subject exactly as the host received it; null for WhatsApp/SMS. */
  renderedSubject: string | null;
  /** Status of the latest activation request, or null when the host never asked. */
  activationRequestStatus: ActivationRequestStatus | null;
  /** The latest activation request in full — details (GET /{id}) only. */
  activationRequest?: ActivationRequest | null;
  /** The demo link it was made from (area / notes are admin-only); null when the admin made it directly. Details only. */
  signupLink?: DemoAccountSignupLink | null;
  /** Email invitation files. Empty in list items; filled in details and action responses. */
  attachments: DemoAttachment[];
  /** Newest first, max 20. Empty in list items and in credentials responses. */
  deliveries: DemoDelivery[];
}

/** Returned by create and new PIN (and resend, see DemoResendResult) — the only time the PIN reaches the browser. */
export interface DemoAccountCredentials {
  account: DemoAccount;
  pin: string;
  /** The sign-in code the invitation mentions; "-" when none is configured (read it through demoVerificationCode()). */
  verificationCode?: string | null;
  /** The invitation exactly as sent (every variable filled, PIN included) — present even when nothing was sent. */
  renderedMessage?: string | null;
  invitationSent: boolean;
  reopened: boolean;
}

/** Resend answers with the account itself plus the new PIN it issued (every resend changes the PIN). */
export type DemoResendResult = DemoAccount & {
  pin?: string | null;
  verificationCode?: string | null;
  renderedMessage?: string | null;
};

export interface DemoAccountsPage {
  items: DemoAccount[];
  pageNumber: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPreviousPage: boolean;
}

export interface DemoAccountsQuery {
  status?: DemoAccountStatus | null;
  /** Left out = both kinds. */
  kind?: DemoAccountKind | null;
  search?: string | null;
  pageNumber: number;
  pageSize: number;
}

export interface CreateDemoAccountRequest {
  /** Left out = Merchant. Same person + same kind reopens the old account; another kind makes a new one. */
  kind: DemoAccountKind;
  fullName: string;
  email: string | null;
  phoneNumber: string | null;
  /** Left out when sendInvitation is false and no channel was picked (the account gets "None"). */
  channel?: DemoChannel;
  /** false = create only, send nothing: only the name is required (email/phone are checked and saved if given). */
  sendInvitation?: boolean;
  durationDays: number;
  pin: string | null;
  note: string | null;
  /** Email only; left out = the server's default subject. */
  invitationSubject?: string;
  /** Every channel; left out = the standard invitation. Sent exactly as typed. */
  invitationMessage?: string;
  invitationLanguage?: InvitationLanguage;
  /** Email only; ids from the attachments upload. */
  attachmentIds?: string[];
}

/**
 * Resend sends only what changed: a field left out keeps the saved value.
 * invitationSubject / invitationMessage "" = back to the default;
 * attachmentIds is the full list ([] removes all).
 */
export interface ResendDemoRequest {
  channel?: DemoChannel;
  /** For an account without one: saved on the account, then used for this send. */
  email?: string;
  /** For an account without one (05XXXXXXXX or +9665XXXXXXXX): saved on the account. */
  phoneNumber?: string;
  invitationSubject?: string;
  invitationMessage?: string;
  invitationLanguage?: InvitationLanguage;
  attachmentIds?: string[];
}

// ── Activation requests: demo hosts asking for a real account ──────────────

export type ActivationRequestStatus = 'New' | 'Contacted' | 'Converted' | 'Closed';
export type ActivationInterest = 'Hot' | 'Warm' | 'Cold';

export const ACTIVATION_STATUSES: ActivationRequestStatus[] = ['New', 'Contacted', 'Converted', 'Closed'];

export interface ActivationRequest {
  id: string;
  demoAccountId: string;
  accountId: string;
  status: ActivationRequestStatus;
  contactName: string;
  contactEmail: string | null;
  contactPhone: string | null;
  preferredContactTime: string | null;
  /** The host's own note. */
  note: string | null;
  /** > 1 = the host pressed again on the same open request (high interest). */
  timesRequested: number;
  interest: ActivationInterest;
  trial: {
    daysUsed: number;
    propertiesCount: number;
    unitsCount: number;
    bookingsCount: number;
    paymentsCount: number;
    customersCount: number;
    servicesCount: number;
  };
  adminNote: string | null;
  handledByAdminName: string | null;
  createdAt: string;
  updatedAt: string | null;
  handledAt: string | null;
  demoAccountStatus: DemoAccountStatus;
  demoExpiresAt: string;
}

export interface ActivationRequestsQuery {
  status?: ActivationRequestStatus | null;
  pageNumber: number;
  /** 1–100. */
  pageSize: number;
}

export interface ActivationRequestsPage {
  items: ActivationRequest[];
  pageNumber: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPreviousPage: boolean;
}

/** An empty note keeps the saved one. The admin is taken from the session. */
export interface UpdateActivationRequestStatus {
  status: ActivationRequestStatus;
  adminNote?: string;
}

export const ACTIVATION_NOTE_MAX = 1000;

// ── Invitation editor (GET /invitation-templates, POST /invitation-preview) ──

export type InvitationLanguage = 'Ar' | 'En';
export type InvitationField = 'Subject' | 'Message';

export interface InvitationVariable {
  /** Fixed forever; {{1}} and {{name}} mean the same variable. */
  number: number;
  key: string;
  /** What a chip inserts, e.g. "{{1}}". */
  token: string;
  labelAr: string;
  labelEn: string;
  exampleAr: string;
  exampleEn: string;
  /** false for the PIN — it never goes in a subject. */
  allowedInSubject: boolean;
  /** Sign-in data; added at the end of the message when missing. */
  isCredential: boolean;
}

export interface InvitationPreset {
  id: string;
  tone: string;
  nameAr: string;
  nameEn: string;
  descriptionAr: string;
  descriptionEn: string;
  ar: { subject: string; message: string };
  en: { subject: string; message: string };
}

export interface InvitationTemplates {
  /** The kind these variables/presets belong to (Client adds {{9}} birth date and guest-* presets). */
  kind?: DemoAccountKind;
  variables: InvitationVariable[];
  presets: InvitationPreset[];
  languages: InvitationLanguage[];
  limits: {
    subjectMaxLength: number;
    renderedSubjectMaxLength: number;
    messageMaxLength: number;
    maxAttachments: number;
    maxAttachmentsTotalMb: number;
    allowedAttachmentExtensions: string[];
  };
  defaultSubjectAr: string;
  defaultSubjectEn: string;
}

export interface InvitationPreviewRequest {
  invitationSubject?: string;
  invitationMessage?: string;
  invitationLanguage?: InvitationLanguage;
  /** Fill with this account's real values (details/resend); without it, example values. */
  demoAccountId?: string;
  /** Picks the variables/examples when there is no demoAccountId; ignored when there is one. */
  kind?: DemoAccountKind;
}

export interface InvitationIssue {
  code: string;
  field: InvitationField;
  /** Range in that field's text. */
  start: number;
  end: number;
  text: string;
  message: string;
  /** One-click fix, when there is one. */
  suggestion?: string | null;
}

export interface InvitationWarning {
  code: string;
  message: string;
  keys?: string[];
}

export interface InvitationPreview {
  isValid: boolean;
  language: InvitationLanguage;
  usesAccountValues: boolean;
  issues: InvitationIssue[];
  warnings: InvitationWarning[];
  usedVariables: number[];
  addedCredentials: string[];
  email: { subject: string; subjectLength: number; body: string; html: string } | null;
  whatsApp: { body: string; characters: number } | null;
  sms: { body: string; characters: number; segments: number; encoding: string } | null;
}

export interface InvitationTestSendRequest extends InvitationPreviewRequest {
  attachmentIds?: string[];
}

export interface InvitationTestSendResult {
  sent: boolean;
  /** Masked admin email. */
  recipient: string;
  subject: string;
  attachments: number;
}

export interface ResetDemoPinRequest {
  pin: string | null;
  sendInvitation: boolean;
}

// ── Client-side rules (§7) — the server checks them again ───────────────

export const DEMO_LIMITS = {
  fullName: 200,
  email: 256,
  note: 500,
  invitationSubject: 200,
  search: 100,
  minDays: 1,
  maxDays: 60,
  defaultDays: 14,
} as const;

/** Email invitation attachments (§5.2) — the server also checks the real file type. */
export const DEMO_ATTACHMENT_LIMITS = {
  extensions: ['.pdf', '.doc', '.docx', '.png', '.jpg', '.jpeg'],
  accept: '.pdf,.doc,.docx,.png,.jpg,.jpeg',
  maxCount: 5,
  maxTotalBytes: 10 * 1024 * 1024,
} as const;

export const SAUDI_MOBILE_PATTERN = /^(05[013-9]\d{7}|\+9665[013-9]\d{7})$/;
export const DEMO_EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Invisible direction marks a paste may carry (WhatsApp wraps numbers in U+2068…U+2069). */
const PHONE_DIRECTION_MARKS = /[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g;

/**
 * What the contact-phone fields validate and send (BUG-4408): Arabic-Indic/Persian digits
 * become 0-9, and the spaces, dashes, brackets, dots and direction marks a user may type or
 * paste are stripped. "+" and the digits are kept as they are.
 */
export function normalizePhoneInput(value: string | null | undefined): string {
  return toLatinDigits(value)
    .replace(PHONE_DIRECTION_MARKS, '')
    .replace(/[\s\-().]/g, '');
}

/** Exactly 6 digits, not all the same (111111) and not a straight run (123456 / 654321). */
export function isStrongDemoPin(pin: string): boolean {
  if (!/^\d{6}$/.test(pin)) return false;
  const digits = pin.split('').map(Number);
  if (digits.every(d => d === digits[0])) return false;
  const ascending = digits.every((d, i) => i === 0 || d === digits[i - 1] + 1);
  const descending = digits.every((d, i) => i === 0 || d === digits[i - 1] - 1);
  return !ascending && !descending;
}

/** The API always returns +9665XXXXXXXX; the UI shows (and copies) 05XXXXXXXX. */
export function toLocalPhone(phone: string | null | undefined): string | null {
  if (!phone) return null;
  return phone.startsWith('+966') ? `0${phone.slice(4)}` : phone;
}
