import { AdminAdditionalCondition } from './additional-condition.model';
import { SanctionKey } from './sanction.model';

export type OnboardingStatus ='Draft' | 'PendingReview' | 'Approved' | 'Rejected';

/**
 * Every account is created with onboardingStatus=PendingReview (the backend has no Draft value),
 * so PendingReview alone doesn't mean the host submitted it. Only submittedForReviewAtUtc does (BUG-2530).
 */
export function isSubmittedForReview(a: { onboardingStatus: OnboardingStatus; submittedForReviewAtUtc?: string | null } | null | undefined): boolean {
  return a?.onboardingStatus === 'PendingReview' && !!a.submittedForReviewAtUtc;
}

export interface AccountItem {
  accountId: string;
  referenceCode: string;
  tradeName: string;
  tradeNameAr: string;
  tradeNameEn: string;
  companyNumber: string | null;
  onboardingStatus: OnboardingStatus;
  rejectionReason: string | null;
  createdAt: string;
  /** Set only by Submit/Resubmit — null means the account is still a draft (BUG-2530). */
  submittedForReviewAtUtc?: string | null;
  propertyCount: number;
  businessType: string;
  logoFileId: string | null;
  logoUrl: string | null;
  /** TAS-2552: a running platform suspension / ban (a warning never shows here). Not `isDisabled`. */
  sanctionKey?: SanctionKey;
  sanctionEndsAtUtc?: string | null;
  /** Can stay true after the lift, until an admin releases the payouts. */
  payoutsOnHold?: boolean;
  /** BUG-3920: disabled by the admins (e.g. an expired demo). Separate from onboardingStatus. */
  isDisabled?: boolean;
  /** TAS-4139: the account has a DemoInvitations row (demo host, or the hidden guest-demo account). Missing until the relay sends it. */
  isDemo?: boolean;
}

/** `sanction=` filter of GET /api/accounts (TAS-2552); '' = all. */
export type AccountSanctionFilter = '' | 'active' | 'suspension' | 'ban' | 'none';

/**
 * TAS-4139: `environment=` of GET /api/accounts. The API's own default is `all` (unchanged for
 * every other caller); this screen asks for `production` unless the admin picks another one.
 * It filters the list, the stat cards and the tab counts together.
 */
export const ACCOUNT_ENVIRONMENTS = ['production', 'demo', 'all'] as const;
export type AccountEnvironmentFilter = typeof ACCOUNT_ENVIRONMENTS[number];
export const DEFAULT_ACCOUNT_ENVIRONMENT: AccountEnvironmentFilter = 'production';

/** A value from the URL (?env=) — anything unknown falls back to production, never a 400. */
export function parseAccountEnvironment(value: string | null | undefined): AccountEnvironmentFilter {
  const v = (value ?? '').trim().toLowerCase();
  return (ACCOUNT_ENVIRONMENTS as readonly string[]).includes(v) ? v as AccountEnvironmentFilter : DEFAULT_ACCOUNT_ENVIRONMENT;
}

export interface AccountStats {
  total: number;
  activeOrPublished: number;
  rejected: number;
  underReview: number;
}

export interface PaginatedAccountResponse {
  data: AccountItem[];
  totalCount: number;
  page: number;
  nextpage: number | null;
  totalPages: number;
  stats: AccountStats;
}

export interface AccountDetail {
  accountId: string;
  referenceCode: string;
  onboardingStatus: OnboardingStatus;
  rejectionReason: string | null;
  isDisabled: boolean;
  /** TAS-2552 — see AccountItem. */
  sanctionKey?: SanctionKey;
  sanctionEndsAtUtc?: string | null;
  payoutsOnHold?: boolean;
  /** BUG-4103: a demo account is stopped from the demo accounts page, never sanctioned. Not sent by the API yet. */
  isDemo?: boolean;
  businessType: string;
  createdAt: string;
  updatedAt: string | null;
  /** Set only by Submit/Resubmit — null means the account is still a draft (BUG-2530). */
  submittedForReviewAtUtc?: string | null;
  idNumber: string | null;
  birthDateGregorian: string | null;
  businessInfoStatus: string;
  bankInfoStatus: string;
  taxInfoStatus: string;
  documentsStatus: string;
  memberCount: number;
  propertyCount: number;
  business: {
    tradeName: string | null;
    tradeNameAr: string | null;
    tradeNameEn: string | null;
    legalEntityName: string | null;
    basicName: string | null;
    basicNameAr: string | null;
    basicNameEn: string | null;
    companyNumber: string | null;
    unifiedNationalNumber: string | null;
    unifiedNumberVerified: boolean;
    taxNumber: string | null;
    taxRate: number | null;
    commercialExpiryDate: string | null;
    nationalCategory: string | null;
    businessCategory: string | null;
    businessSubcategory: string | null;
    logoFileId: string | null;
    logoUrl: string | null;
    trademarkDocumentFileId: string | null;
    trademarkDocumentUrl: string | null;
    crCertificateFileId: string | null;
    crCertificateUrl: string | null;
    // Commercial registry status read from Wathq (BUG-2645); all null when the registry was never checked
    wathqStatusName?: string | null;
    wathqConfirmationDate?: string | null;
    wathqCheckedAtUtc?: string | null;
    wathqStatusActive?: boolean | null;
  } | null;
  contact: {
    phoneNumber: string | null;
    countryCode: string | null;
    phoneVerified: boolean;
    email: string | null;
    city: string | null;
    district: string | null;
    region: string | null;
    postalCode: string | null;
    shortNationalAddress: string | null;
    buildingNumber: string | null;
    streetName: string | null;
  } | null;
  bank: {
    iban: string | null;
    beneficiaryName: string | null;
    bankName: string | null;
    swiftCode: string | null;
  } | null;
  tax: {
    hasVatCertificate: boolean | null;
    vatNumber: string | null;
  } | null;
  documents: any[];
  // Account-level additional conditions (apply to every property/unit of the account).
  additionalConditions?: AdminAdditionalCondition[];
}

export interface AcceptAccountRequest {
  basicNameAr: string;
  basicNameEn: string;
}

export interface RejectAccountRequest {
  rejectionReason: string;
  isUnifiedNumberInvalid: boolean;
}

export interface Account {
  id: string;
  name: string;
  // SoleProprietorship is the host's individual account (owner's national ID, no CR) → 'individual' (BUG-4260)
  type: 'individual' | 'company';
  // 'incomplete' = created but never submitted for review (a draft), BUG-2530
  status: 'active' | 'suspended' | 'under_review' | 'rejected' | 'incomplete';
  onboardingStatus: OnboardingStatus;
  idNumber: string;
  joinDate: string;
  propertyCount: number;
  avatarInitials?: string;
  paymentBadge?: string;
  tradeName?: string;
  logoUrl?: string | null;
  sanctionKey?: SanctionKey;
  sanctionEndsAtUtc?: string | null;
  payoutsOnHold?: boolean;
  /** BUG-3920: an approved account the admins disabled; shown as "Disabled", not "Active". */
  isDisabled?: boolean;
  /** TAS-4139: a demo account — a "Demo" tag on the card and the table row. */
  isDemo?: boolean;
}
