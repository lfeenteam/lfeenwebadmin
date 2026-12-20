import { AdminAdditionalCondition } from './additional-condition.model';

export type BuildingTab = 'draft' | 'published' | 'new' | 'underReview' | 'rejected' | 'pendingChanges' | 'banned';
export type BuildingViewMode = 'grid' | 'list';
export type BuildingStatus = 'active' | 'stopped';
export type PropertyAdminReviewStatus = 'Draft' | 'Pending' | 'UnderReview' | 'Approved' | 'Rejected' | 'HasPendingChanges' | 'PendingAfterRejection' | 'Banned';
export type AdminReviewStatus = 'Pending' | 'Approved' | 'Rejected';
// A section can also come back as one of these when the host edits it after it
// was already decided (mirrors the property-level HasPendingChanges/PendingAfterRejection status).
export type SectionDecisionStatus = AdminReviewStatus | 'PendingUpdate' | 'HasPendingChanges' | 'PendingAfterRejection';
export type PendingChangesReason = 'hasPendingChanges' | 'pendingAfterRejection';

export enum PropertyAdminReviewStatusValue {
  Draft = 0,
  Pending = 1,
  UnderReview = 2,
  Approved = 3,
  Rejected = 4,
  HasPendingChanges = 5,
  PendingAfterRejection = 6
}

export interface BuildingCardItem {
  id: string;
  title: string;
  host: string;
  location: string;
  status: BuildingStatus;
  typeLabel: string;
  typeIconKey?: string | null;
  typeIconUrl?: string | null;
  units: number;
  /**
   * Occupancy 0..100: the API's 30-day `occupancyPercent` (BUG-3913) — the value the
   * "highest occupancy" sort uses — or, on an API without it, the share of occupied units (BUG-4488).
   */
  occupancy: number;
  bookings: number;
  lastUpdate: string;
  tab: BuildingTab;
  mainPhotoUrl: string | null;
  pendingChangesReason?: PendingChangesReason;
  /** Status allows a ban (Approved / HasPendingChanges / UnderReview). Permission is checked separately. */
  canBan: boolean;
  banReason: string | null;
  /** Raw UTC timestamp from the API (no trailing Z). */
  bannedAt: string | null;
}

export interface PropertyApiItem {
  propertyId: number;
  externalId: string;
  name: string;
  accountId: string;
  accountName: string | null;
  businessType: string;
  propertyTypeName: string;
  propertyTypeIconKey?: string | null;
  propertyTypeIconUrl?: string | null;
  unitCount: number;
  reviewStatus: PropertyAdminReviewStatus | PropertyAdminReviewStatusValue;
  photosSectionDecision: AdminReviewStatus;
  termsSectionDecision: AdminReviewStatus;
  // null when the property's type/business setup doesn't require a license section at all
  // (e.g. private hospitality facilities), as opposed to Pending which means it's required but undecided.
  licenseSectionDecision: AdminReviewStatus | null;
  completedSections: number;
  createdAt: string;
  updatedAt: string;
  mainPhotoUrl: string | null;
  city: string | null;
  district: string | null;
  /** Number of occupied units (a count, not a percentage). */
  occupancyCount: number;
  /**
   * BUG-3913: booked ÷ sellable nights of all the building's units over the last 30 days
   * (Confirmed/Completed), 0..100 — what `sortBy=occupancy` orders by; absent on older APIs.
   */
  occupancyPercent?: number | null;
  activeBookingsCount: number;
  isActive: boolean;
  banReason?: string | null;
  bannedAt?: string | null;
}

export interface PropertyApiStats {
  total: number;
  activeOrPublished: number;
  pendingOrRejected: number;
  underReview: number;
  banned?: number;
}

export interface PaginatedPropertyResponse {
  data: PropertyApiItem[];
  totalCount: number;
  page: number;
  nextpage: number | null;
  totalPages: number;
  stats: PropertyApiStats;
}

export interface PropertyStatistics {
  totalProperties: number;
  activeProperties: number;
  inactiveProperties: number;
  underReviewProperties: number;
}

export interface PhotoItem {
  mediaId: number;
  url: string;
  fileName: string;
  isMainPhoto: boolean;
  isPendingDeletion: boolean;
  pendingIsMain: boolean | null;
  classification: string;
  classificationLabel: string;
  decision: AdminReviewStatus;
  rejectionReason: string | null;
}

export interface PhotoGroup {
  groupKey: string;
  groupLabel: string;
  totalCount: number;
  photos: PhotoItem[];
}

export interface PropertyPhotosResponse {
  propertyId: number;
  decision: SectionDecisionStatus;
  rejectionReason: string | null;
  reviewedAt: string | null;
  approvedCount: number;
  minRequired: number;
  groups: PhotoGroup[];
}

export interface PhotoReviewPayload {
  photos: {
    mediaId: number;
    decision: Exclude<AdminReviewStatus, 'Pending'>;
    rejectionReason: string | null;
  }[];
  decision: Exclude<AdminReviewStatus, 'Pending'>;
  rejectionReason: string | null;
}

export interface PhotoReviewResponse {
  propertyId: number;
  section: 'Photos';
  decision: Exclude<AdminReviewStatus, 'Pending'>;
  overallStatus: PropertyAdminReviewStatus;
}

export interface PropertyTermCondition {
  id: number;
  name: string;
  conditionKey: string;
  isSelected: boolean;
  defaultValue: boolean | string | number | null;
  type: string;
}

export interface PropertyCustomRule {
  description: string;
}

export interface PropertyTermsResponse {
  decision: SectionDecisionStatus;
  rejectionReason: string | null;
  reviewedAt: string | null;
  checkInTime: string | null;
  checkOutTime: string | null;
  isEarlyCheckInAllowed: boolean;
  earlyCheckInFrom: string | null;
  conditions: PropertyTermCondition[];
  customRules: PropertyCustomRule[];
  // This property's own additional conditions only (not its units'), each
  // reviewed on its own — see additional-condition.model.ts.
  additionalConditions?: AdminAdditionalCondition[];
}

export interface TermsReviewPayload {
  decision: Exclude<AdminReviewStatus, 'Pending'>;
  rejectionReason: string | null;
}

export interface TermsReviewResponse {
  propertyId: number;
  section: 'Terms';
  decision: Exclude<AdminReviewStatus, 'Pending'>;
  overallStatus: PropertyAdminReviewStatus;
}

export interface PropertyLicenseResponse {
  propertyId: number;
  decision: SectionDecisionStatus;
  rejectionReason: string | null;
  reviewedAt: string | null;
  licenseId: number | null;
  licenseNumber: string | null;
  licenseType: string | null;
  licenseAttachmentUrl: string | null;
  facilityName: string | null;
  /** Trade name printed on the licence — compared by the admin against the building's name. */
  commercialName?: string | null;
  /** Facility location printed on the licence — compared against the building's address. */
  facilityLocation?: string | null;
  classification: string | null;
  issueDate: string | null;
  expiryDate: string | null;
  licenseStatusName: string | null;
  documentStatus: string | null;
}

export interface LicenseReviewPayload {
  decision: Exclude<AdminReviewStatus, 'Pending'>;
  rejectionReason: string | null;
}

export interface LicenseReviewResponse {
  propertyId: number;
  section: 'License';
  decision: Exclude<AdminReviewStatus, 'Pending'>;
  overallStatus: PropertyAdminReviewStatus;
}

export interface LocalSectionDecisionResult {
  decision: 'Approved' | 'Rejected';
}

export interface PropertyBasicDataFloor {
  id: number;
  name: string;
  unitCount: number;
  floorIndex: number;
}

// Catalog icon picked by the backend for an item (optional until Production is
// deployed). Draw iconUrl through <app-catalog-icon>; never build it from iconKey.
export interface PropertyCatalogIconFields {
  iconKey?: string | null;
  iconUrl?: string | null;
}

export interface PropertyBasicDataViewType extends PropertyCatalogIconFields {
  id: number;
  key: string;
  name: string;
}

export interface PropertyBasicDataService extends PropertyCatalogIconFields {
  serviceExternalId: string;
  serviceTypeId: number;
  serviceTypeNameKey: string;
  displayName: string;
  isFree: boolean;
  cost: number | null;
  // Always null now.
  costType: string | null;
}

export interface PropertyBasicDataFacility extends PropertyCatalogIconFields {
  facilityId: number;
  facilityTypeName: string;
  // Merchant-controlled, read-only for admin: the facility is named explicitly
  // in the auto-generated description. Optional — older backends omit it.
  isHighlightedInDescription?: boolean;
}

export interface PropertyBasicDataSpokenLanguage {
  code: string;
  nameAr: string;
  nameEn: string;
  // Localized by the backend from Accept-Language.
  displayName: string;
}

export interface PropertyBasicDataResponse {
  propertyId: number;
  decision: SectionDecisionStatus;
  rejectionReason: string | null;
  reviewedAt: string | null;
  propertyTypeId: number;
  propertyTypeName: string;
  propertyTypeIconKey?: string | null;
  propertyTypeIconUrl?: string | null;
  name: string;
  usage: string;
  hasLock: boolean;
  hasUnitServices: boolean;
  availableViewTypes: PropertyBasicDataViewType[];
  numberOfFloors: number;
  numberOfUnits: number;
  floors: PropertyBasicDataFloor[];
  services: PropertyBasicDataService[];
  facilities: PropertyBasicDataFacility[];
  // Languages the host team speaks — company (RegisteredEntity) properties only.
  // null for individual-account properties (section hidden); shows the draft's
  // languages while a basic-data change is under review. Optional — older backends omit it.
  spokenLanguages?: PropertyBasicDataSpokenLanguage[] | null;
  // BUG-4500 (backend BUG-4285): while the section is PendingUpdate the fields above are
  // the host's edit, not what guests see. `current` holds the published values (same
  // shape), and `changedFields` names the fields that really changed (reordered rows or
  // new IDs don't count). No edit → false / null / []. Optional — older backends omit them.
  hasPendingChanges?: boolean;
  current?: PropertyBasicDataSnapshot | null;
  changedFields?: string[] | null;
}

/** The published values of the basic-data section (BUG-4500). */
export type PropertyBasicDataSnapshot = Omit<PropertyBasicDataResponse, 'hasPendingChanges' | 'current' | 'changedFields'>;

export interface BasicDataReviewPayload {
  decision: '1' | '2';
  rejectionReason: string | null;
}

export interface BasicDataReviewResponse {
  propertyId: number;
  section: 'BasicData';
  decision: Exclude<AdminReviewStatus, 'Pending'>;
  overallStatus: PropertyAdminReviewStatus;
}

export interface PropertyNearbyPlace {
  placeName: string;
  distanceInMeters: number;
  rating: string | null;
  categoryId: number;
  isLandmark: boolean;
}

/**
 * Both languages of each address part (BUG-4181). The plain region / city / … fields can come back
 * as raw Arabic even in English, so these win when present. Any of them can be null (data gaps),
 * and all are missing on an older API.
 */
export interface LocalizedAddressFields {
  regionAr?: string | null;
  regionEn?: string | null;
  cityAr?: string | null;
  cityEn?: string | null;
  districtAr?: string | null;
  districtEn?: string | null;
  streetNameAr?: string | null;
  streetNameEn?: string | null;
  formattedAddressAr?: string | null;
  formattedAddressEn?: string | null;
}

type AddressPart = 'region' | 'city' | 'district' | 'streetName' | 'formattedAddress';

/** The address part in the UI language, else the plain field; null when both are empty. */
export function localizedAddressPart(
  data: LocalizedAddressFields & Partial<Record<AddressPart, string | null>>,
  part: AddressPart,
  lang: string
): string | null {
  const localized = data[`${part}${lang === 'en' ? 'En' : 'Ar'}` as keyof LocalizedAddressFields];
  return localized?.trim() || data[part]?.trim() || null;
}

export interface PropertyLocationResponse extends LocalizedAddressFields {
  propertyId: number;
  decision: SectionDecisionStatus;
  rejectionReason: string | null;
  reviewedAt: string | null;
  region: string | null;
  city: string | null;
  district: string | null;
  streetName: string | null;
  buildingNumber: string | null;
  customBuildingNumber: string | null;
  additionalNumber: string | null;
  postalCode: string | null;
  unitNumber: string | null;
  splCode: string | null;
  latitude: number;
  longitude: number;
  googleMapsUrl: string | null;
  formattedAddress: string | null;
  accessDescription: string | null;
  nearbyPlaces: PropertyNearbyPlace[];
}

export interface LocationReviewPayload {
  decision: '1' | '2';
  rejectionReason: string | null;
}

export interface LocationReviewResponse {
  propertyId: number;
  section: 'Location';
  decision: Exclude<AdminReviewStatus, 'Pending'>;
  overallStatus: PropertyAdminReviewStatus;
}

export type SectionReviewResponse =
  | PhotoReviewResponse
  | TermsReviewResponse
  | LicenseReviewResponse
  | BasicDataReviewResponse
  | LocationReviewResponse
  | LocalSectionDecisionResult;

export interface BuildingReviewInfo {
  id: string;
  name: string;
  location: string;
  organization: string;
  organizationLogoUrl: string | null;
  totalUnits: string;
  imageUrl: string;
  propertyTypeName: string;
  businessType: string;
  region: string;
  city: string;
  district: string;
  streetName: string;
  buildingNumber: string;
  postalCode: string;
  latitude: number | null;
  longitude: number | null;
}

export interface PropertyFinalDecisionPayload {
  finalNotes: string | null;
}

export interface PropertyFinalDecisionResult {
  propertyId: number;
  status: number;
}

export interface SectionReview {
  decision: SectionDecisionStatus;
  rejectionReason: string | null;
  reviewedAt: string | null;
}

export interface PropertyDetailResponse extends LocalizedAddressFields {
  propertyId: number;
  externalId: string;
  name: string;
  accountId: string;
  accountName: string | null;
  accountLogoUrl: string | null;
  businessType: string;
  propertyTypeName: string;
  propertyTypeIconKey?: string | null;
  propertyTypeIconUrl?: string | null;
  mainPhotoUrl: string | null;
  totalUnits: number;
  region: string | null;
  city: string | null;
  district: string | null;
  streetName: string | null;
  buildingNumber: string | null;
  postalCode: string | null;
  formattedAddress: string | null;
  latitude: number | null;
  longitude: number | null;
  overallStatus: PropertyAdminReviewStatus;
  finalNotes: string | null;
  createdAt: string;
  updatedAt: string;
  photosSection: SectionReview;
  termsSection: SectionReview;
  // null when this property doesn't require a license section (see licenseSectionDecision above).
  licenseSection: SectionReview | null;
  basicDataSection: SectionReview;
  locationSection: SectionReview;
  photosApprovedCount: number;
  photosMinRequired: number;
  completedSections: number;
  progressPercentage: number;
  canFinalApprove: boolean;
  // Whether the property is actually live/published. Distinct from overallStatus
  // === 'Approved', which only reflects that every review section has been
  // approved — the property doesn't go live until the final approval action is
  // submitted, so isDisplayed is the reliable "final approval already done" signal.
  isDisplayed: boolean;
  // Set while overallStatus === 'Banned'; bannedAt is UTC without a Z.
  banReason?: string | null;
  bannedAt?: string | null;
}
