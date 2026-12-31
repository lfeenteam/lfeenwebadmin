// TAS-4104 (part of TAS-4103): demo requests from ads, their campaigns and results.
// Shapes follow DEMO_LEADS_FRONTEND_AR.md (EQAMATIK_Backend, branch mayada), relayed as is by
// lfeenAdminAPI under api/admin/demo-leads and api/admin/demo-campaigns.
// Optional fields are typed loosely on purpose: the relay may drop a null, and the screens
// must still render.

export type DemoLeadStatus = 'New' | 'Approved' | 'Rejected';
export const DEMO_LEAD_STATUSES: DemoLeadStatus[] = ['New', 'Approved', 'Rejected'];

/** Where the request is now (column «المرحلة»). Labels: d3.demoLeads.stage.<key>. */
export type DemoLeadStage =
  | 'new'
  | 'sent'
  | 'send_failed'
  | 'signed_in'
  | 'activation_requested'
  | 'expired_unused'
  | 'stopped'
  | 'rejected';

export const DEMO_LEAD_STAGES: DemoLeadStage[] = [
  'new', 'sent', 'send_failed', 'signed_in', 'activation_requested', 'expired_unused', 'stopped', 'rejected',
];

export type DemoLeadRejectReason = 'fake' | 'duplicate' | 'not_relevant' | 'other';
export const DEMO_LEAD_REJECT_REASONS: DemoLeadRejectReason[] = ['fake', 'duplicate', 'not_relevant', 'other'];

/** Hints that help spot a fake request — shown only, the admin decides. Labels: d3.demoLeads.warnings.<key>. */
export const DEMO_LEAD_WARNING_KEYS = [
  'email_seen_before',
  'email_has_demo_account',
  'phone_seen_before',
  'free_email',
  'disposable_email',
  'same_ip_24h',
  'submitted_several_times',
] as const;

export type DemoCampaignPlatform =
  | 'Facebook' | 'Instagram' | 'Snapchat' | 'TikTok' | 'Google' | 'LinkedIn' | 'X' | 'Other';

export const DEMO_CAMPAIGN_PLATFORMS: DemoCampaignPlatform[] = [
  'Facebook', 'Instagram', 'Snapchat', 'TikTok', 'Google', 'LinkedIn', 'X', 'Other',
];

/** The app the trial account is made for: host (Merchant) or guest (Client). */
export type DemoCampaignKind = 'Merchant' | 'Client';
export const DEMO_CAMPAIGN_KINDS: DemoCampaignKind[] = ['Merchant', 'Client'];

/** Proposed in the guide (§2). Lower-case, as LoginService.permissions() is compared. */
export const DEMO_LEADS_PERMISSIONS = {
  view: 'demoleads.view',
  manage: 'demoleads.manage',
} as const;

export const DEMO_LEAD_LIMITS = {
  search: 100,
  note: 500,
  notes: 2000,
  campaignName: 200,
  campaignNote: 500,
  codeMin: 3,
  codeMax: 40,
  invitationSubject: 200,
  invitationMessage: 2000,
  exportMaxRows: 5000,
} as const;

// ── Leads ───────────────────────────────────────────────────────────────

export interface DemoCampaignRef {
  id: string;
  name: string;
  code?: string | null;
  platform?: DemoCampaignPlatform | string | null;
}

export interface DemoLeadVisit {
  campaignCode?: string | null;
  campaign?: DemoCampaignRef | null;
  utmSource?: string | null;
  utmMedium?: string | null;
  utmCampaign?: string | null;
  utmContent?: string | null;
  utmTerm?: string | null;
  referrer?: string | null;
  visitAt?: string | null;
}

export interface DemoLeadWarning {
  key: string;
  count?: number | null;
}

/** Only on an approved request. */
export interface DemoLeadAccount {
  demoAccountId: string;
  status?: string | null;
  expiresAt?: string | null;
  signedIn?: boolean | null;
  activationRequested?: boolean | null;
}

export interface DemoLeadListItem {
  id: string;
  createdAt: string;
  fullName: string | null;
  companyName: string | null;
  email: string | null;
  campaign: DemoCampaignRef | null;
  status: DemoLeadStatus;
  stageKey: DemoLeadStage | string;
  warningsCount?: number | null;
  assignedToAdminId?: string | null;
  assignedToAdminName?: string | null;
  /** Rejected / abandoned requests lose their personal data after the retention period. */
  personalDataErased?: boolean | null;
}

export interface DemoLead extends DemoLeadListItem {
  phone?: string | null;
  unitsRange?: string | null;
  businessType?: string | null;
  city?: string | null;
  language?: string | null;
  firstVisit?: DemoLeadVisit | null;
  lastVisit?: DemoLeadVisit | null;
  fbclid?: string | null;
  gclid?: string | null;
  ttclid?: string | null;
  device?: string | null;
  consentAt?: string | null;
  consentVersion?: string | null;
  ipAddress?: string | null;
  marketingOptIn?: boolean | null;
  notes?: string | null;
  rejectReason?: DemoLeadRejectReason | string | null;
  rejectNote?: string | null;
  decidedAt?: string | null;
  decidedByAdminName?: string | null;
  demoAccount?: DemoLeadAccount | null;
  warnings?: DemoLeadWarning[] | null;
  updatedAt?: string | null;
}

export interface DemoLeadsPage {
  items: DemoLeadListItem[];
  pageNumber: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPreviousPage: boolean;
}

export interface DemoLeadsQuery {
  status?: DemoLeadStatus | null;
  campaignId?: string | null;
  withoutCampaign?: boolean | null;
  platform?: string | null;
  search?: string | null;
  /** Riyadh days, yyyy-mm-dd. */
  from?: string | null;
  to?: string | null;
  assignedToAdminId?: string | null;
  pageNumber?: number;
  pageSize?: number;
}

/** Every field is optional: what is left out comes from the campaign or the defaults. */
export interface ApproveDemoLeadRequest {
  durationDays?: number;
  invitationSubject?: string;
  invitationMessage?: string;
  invitationLanguage?: 'ar' | 'en';
  note?: string;
}

export interface RejectDemoLeadRequest {
  reason: DemoLeadRejectReason;
  note?: string;
}

export interface UpdateDemoLeadRequest {
  assignedToAdminId?: string | null;
  assignedToAdminName?: string | null;
  notes?: string;
}

// ── Campaigns ───────────────────────────────────────────────────────────

export interface DemoCampaignStats {
  visits?: number | null;
  leads?: number | null;
  new?: number | null;
  approved?: number | null;
  rejected?: number | null;
  signedIn?: number | null;
  activationRequested?: number | null;
  /** Leads ÷ visits, as a percentage. */
  conversionRate?: number | null;
  /** Only when the campaign has a budget. */
  costPerLead?: number | null;
  costPerApproved?: number | null;
}

export interface DemoCampaign {
  id: string;
  name: string;
  code: string;
  platform: DemoCampaignPlatform | string;
  kind?: DemoCampaignKind | string | null;
  durationDays?: number | null;
  invitationSubject?: string | null;
  invitationMessage?: string | null;
  invitationLanguage?: string | null;
  budget?: number | null;
  startsAt?: string | null;
  endsAt?: string | null;
  note?: string | null;
  /** Either name may come from the relay. */
  active?: boolean | null;
  isActive?: boolean | null;
  /** The link given to the ads team. */
  link?: string | null;
  stats?: DemoCampaignStats | null;
  createdAt?: string | null;
}

export interface DemoCampaignsQuery {
  active?: boolean | null;
  search?: string | null;
}

export interface SaveDemoCampaignRequest {
  name?: string;
  /** Create only — it never changes afterwards. Left out: the server makes one. */
  code?: string;
  platform?: DemoCampaignPlatform;
  kind?: DemoCampaignKind;
  durationDays?: number;
  invitationSubject?: string;
  invitationMessage?: string;
  invitationLanguage?: string;
  budget?: number;
  startsAt?: string;
  endsAt?: string;
  note?: string;
  /** Edit only. */
  clearBudget?: boolean;
  clearDates?: boolean;
}

/**
 * The API sends a row's numbers inside `stats` (total comes flat); DemoCampaignsService.results()
 * lifts them up to the row, so the page reads the flat fields below.
 */
export interface DemoCampaignResultRow {
  /** null: the requests that came without a campaign. */
  campaign: DemoCampaignRef | null;
  /** null: the campaign as a whole. */
  utmContent: string | null;
  visits?: number | null;
  leads?: number | null;
  new?: number | null;
  approved?: number | null;
  rejected?: number | null;
  signedIn?: number | null;
  activationRequested?: number | null;
  conversionRate?: number | null;
  costPerLead?: number | null;
  costPerApproved?: number | null;
}

export interface DemoCampaignResults {
  rows: DemoCampaignResultRow[];
  total?: DemoCampaignResultRow | null;
}

export interface DemoCampaignResultsQuery {
  from?: string | null;
  to?: string | null;
  campaignId?: string | null;
}
