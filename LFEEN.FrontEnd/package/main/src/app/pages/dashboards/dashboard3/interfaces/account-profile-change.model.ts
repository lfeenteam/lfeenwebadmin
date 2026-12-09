// Admin review of account settings changes (Admin Account Profile Changes guide, section 10).

export type ProfileSection = 'Branding' | 'CommercialRegister' | 'Bank';
export type ProfileSectionRoute = 'branding' | 'commercial-register' | 'bank';
export type SectionStatus = 'None' | 'PendingReview' | 'Approved' | 'Rejected';
export type ProfileDecision = 'Approved' | 'Rejected';
export type CertificateVersion = 'current' | 'requested';

export const PROFILE_REJECTION_REASON_MAX = 1000;

const SECTION_ROUTES: Record<ProfileSection, ProfileSectionRoute> = {
  Branding: 'branding',
  CommercialRegister: 'commercial-register',
  Bank: 'bank'
};

export const toProfileSectionRoute = (section: ProfileSection): ProfileSectionRoute => SECTION_ROUTES[section];

/** Reason the owner reads with "request a bank account update" (BUG-1486). */
export const BANK_UPDATE_REASON_MAX = 1000;

export interface AccountProfileChangeListItem {
  changeId: string;
  accountId: string;
  referenceCode: string | null;
  accountName: string | null;
  businessType: string;
  section: ProfileSection;
  submittedAt: string;
}

export interface AccountProfileChangesPage {
  items: AccountProfileChangeListItem[];
  totalCount: number;
  pageNumber: number;
  pageSize: number;
  totalPages: number;
  hasNextPage: boolean;
}

export interface AccountProfileChangesQuery {
  section?: ProfileSectionRoute;
  pageNumber?: number;
  pageSize?: number;
}

export interface ProfileSectionView<T> {
  status: SectionStatus;
  current: T;
  requested: T | null;
  changeId: string | null;
  rejectionReason: string | null;
  submittedAt: string | null;
  reviewedAt: string | null;
}

export interface BrandingValues {
  tradeNameAr: string | null;
  tradeNameEn: string | null;
  logoUrl: string | null;
}

export interface CommercialRegisterValues {
  hasCertificate: boolean;
  expiryDate: string | null;
}

/** BUG-1486: the payout bank account. The IBAN reaches the admin in full (not masked). */
export interface BankValues {
  iban: string | null;
  ibanLast4: string | null;
  beneficiaryName: string | null;
  bankName: string | null;
  hasIbanLetter: boolean;
}

export interface AccountProfile {
  accountId: string;
  businessType: string;
  canEdit: boolean;
  locked: { legalName: string | null; companyNumber: string | null; vatNumber: string | null };
  branding: ProfileSectionView<BrandingValues>;
  // null for sole proprietorships
  commercialRegister: ProfileSectionView<CommercialRegisterValues> | null;
  /** null when the merchant has never added a bank account; absent on an older API. */
  bank?: ProfileSectionView<BankValues> | null;
  contact: { email: string | null; countryCode: string | null; phoneNumber: string | null };
  address: Record<string, string | null>;
}

export interface ReviewAccountProfileChangeRequest {
  changeId: string;
  decision: ProfileDecision;
  rejectionReason?: string;
}

export interface AccountProfileReviewResult {
  accountId: string;
  section: ProfileSection;
  decision: ProfileDecision;
}
