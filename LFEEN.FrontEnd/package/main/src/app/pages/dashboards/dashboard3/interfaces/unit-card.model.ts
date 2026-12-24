import { AdminAdditionalCondition } from './additional-condition.model';

export type UnitStatus = 'active' | 'stopped' | 'pending' | 'underReview' | 'pendingChanges' | 'pendingAfterRejection' | 'draft' | 'banned';
export type UnitTab    = 'draft' | 'published' | 'new' | 'underReview' | 'rejected' | 'pendingChanges' | 'banned';
export type CancelPolicyType = 'NonRefundable' | 'Flexible' | 'PartialRefundOnly';
export type UnitServicesPricingType = 'paid' | 'free';

export interface UnitCardItem {
  id: string;
  unitNumber: string;
  title: string;
  floor: string;
  capacity: string;
  status: UnitStatus;
  type: string;
  typeIconKey?: string | null;
  typeIconUrl?: string | null;
  description: string;
  district: string | null;
  rooms: number;
  hasPool: boolean;
  area?: string;
  cancelPolicyType?: CancelPolicyType;
  servicesPricingType?: UnitServicesPricingType;
  /** Status allows a ban (Approved / HasPendingChanges / UnderReview). Permission is checked separately. */
  canBan?: boolean;
  propertyId?: string;
  banReason?: string | null;
  /** Raw UTC timestamp from the API (no trailing Z). */
  bannedAt?: string | null;
  /** Banned as a side effect of its property's ban — reason is edited from the property. */
  bannedByProperty?: boolean;
  /** The parent property itself is banned — the unit can't be unbanned on its own. */
  propertyBanned?: boolean;
}

export interface UnitAmenityItem {
  // Tabler fallback — drawn only while the backend doesn't send iconUrl.
  icon: string;
  iconKey?: string | null;
  iconUrl?: string | null;
  label: string;
  // Facilities only — true when the merchant named it in the generated description.
  highlighted?: boolean;
}

export interface UnitSubArea {
  label: string;
  iconKey?: string | null;
  iconUrl?: string | null;
  amenities: UnitAmenityItem[];
  services: UnitAmenityItem[];
}

export interface UnitRoomBed {
  label: string;
  iconKey?: string | null;
  iconUrl?: string | null;
}

export interface UnitRoomSection {
  icon: string;
  iconKey?: string | null;
  iconUrl?: string | null;
  title: string;
  desc: string;
  // One badge per bed type, each with its catalog icon.
  beds: UnitRoomBed[];
  amenities: UnitAmenityItem[];
  services: UnitAmenityItem[];
  subAreas?: UnitSubArea[];
  isOpen: boolean;
}

export interface UnitFacilityStat {
  label: string;
  value: string;
}

export interface BuildingWithUnits {
  id: string;
  name: string;
  location: string;
  /**
   * Units of this building in the current tab and filters. On the units page this becomes
   * the building's real total once it loads (BUG-3915); until then, and in
   * `buildingsWithUnitsSignal`, it is how many of its units are on the loaded page.
   */
  unitsCount: number;
  /**
   * BUG-4297: set on the units page while the building's real total is still loading, or when
   * it couldn't be read — then `unitsCount` is only the page count and must not be shown as
   * the total. Absent means `unitsCount` is final.
   */
  unitsCountState?: 'loading' | 'unavailable';
  image: string;
  units: UnitCardItem[];
  needsPropertyReview?: boolean;
  accountId?: string;
  accountName?: string | null;
  accountLogoUrl?: string | null;
  accountStatus?: AccountReviewStatus | null;
  /** The owner account isn't approved yet — it blocks the property and its units from going live. */
  needsAccountReview?: boolean;
}

// Onboarding review status of the account that owns the property (same values as AccountItem.onboardingStatus).
export type AccountReviewStatus = 'PendingReview' | 'Approved' | 'Rejected';

// 0=Draft, 1=Pending, 2=UnderReview, 3=Approved, 4=Rejected, 5=HasPendingChanges, 6=PendingAfterRejection, null/empty=not reviewed
export type UnitReviewStatusCode =
  | 0
  | 1
  | 2
  | 3
  | 4
  | 5
  | 6
  | 'Draft'
  | 'Pending'
  | 'UnderReview'
  | 'Approved'
  | 'Rejected'
  | 'HasPendingChanges'
  | 'PendingAfterRejection'
  | 'Banned'
  | ''
  | null;

export interface UnitApiItem {
  unitId: number;
  externalId: string;
  name: string | null;
  description: string | null;
  propertyId: number;
  propertyName: string;
  propertyAdminReviewStatus: string | null;
  accountId: string;
  accountName: string | null;
  accountLogoUrl: string | null;
  accountAdminReviewStatus?: string | null;
  unitTypeName: string;
  unitTypeIconKey?: string | null;
  unitTypeIconUrl?: string | null;
  floorNumber: number;
  apartmentNumberInFloor: number;
  mainPhotoUrl: string | null;
  /** The building's own main photo (separate from the unit's `mainPhotoUrl`). */
  propertyMainPhotoUrl?: string | null;
  maxGuests: number | null;
  /**
   * BUG-3913: booked ÷ sellable nights over the last 30 days (Confirmed/Completed), 0..100 —
   * the dashboard's definition. What `sortBy=occupancy` orders by; absent on older APIs.
   */
  occupancyPercent?: number | null;
  district: string | null;
  hasLock: boolean;
  reviewStatus: UnitReviewStatusCode;
  basicDataDecision: string;
  photosDecision: string;
  termsDecision: string;
  pricingDecision: string;
  accessDecision: string;
  cancellationPolicyDecision: string;
  depositDecision: string;
  // Still returned by the API but meaningless now that services are no longer
  // part of the approval flow — do not display it.
  servicesDecision: string;
  licenseDecision: string;
  completedSections: number;
  createdAt: string;
  updatedAt: string;
  banReason?: string | null;
  bannedAt?: string | null;
  bannedByProperty?: boolean;
}

export interface UnitApiStats {
  total: number;
  activeOrPublished: number;
  pendingOrRejected: number;
  underReview: number;
  banned?: number;
}

export interface PaginatedUnitResponse {
  data: UnitApiItem[];
  totalCount: number;
  page: number;
  nextpage: number | null;
  totalPages: number;
  stats: UnitApiStats;
}

export interface UnitApiSection {
  decision: string;
  description: string | null;
  rejectionReason: string | null;
  reviewedAt: string | null;
}

export interface UnitApiDetailItem {
  unitId: number;
  externalId: string;
  name: string | null;
  propertyId: number;
  propertyExternalId: string;
  district: string | null;
  propertyName: string;
  accountId: string;
  accountName: string | null;
  accountLogoUrl: string | null;
  unitTypeName: string;
  unitTypeIconKey?: string | null;
  unitTypeIconUrl?: string | null;
  floorNumber: number;
  apartmentNumberInFloor: number;
  // Adult capacity (legacy name) — same value as adultCapacity, NOT the total.
  maxGuests: number;
  adultCapacity?: number | null;
  childrenCapacity?: number;
  maxChildAge?: number | null;
  sizeM: number;
  mainPhotoUrl: string | null;
  hasLock: boolean;
  isSmartLockActive: boolean;
  overallStatus: string;
  // Whether the unit is actually live/published for booking. Distinct from
  // overallStatus === 'Approved', which only reflects that every review section
  // has been approved — the unit doesn't go live until the final approval action
  // is submitted, so isDisplayed is the reliable "final approval already done" signal.
  isDisplayed: boolean;
  // Set while overallStatus === 'Banned'; bannedAt is UTC without a Z.
  banReason?: string | null;
  bannedAt?: string | null;
  bannedByProperty?: boolean;
  finalNotes: string | null;
  createdAt: string;
  updatedAt: string;
  basicDataSection: UnitApiSection;
  photosSection: UnitApiSection;
  termsSection: UnitApiSection;
  pricingSection: UnitApiSection;
  accessSection: UnitApiSection;
  // Older API responses expose access-photo review separately, while newer
  // responses fold it into accessSection.
  accessPhotosSection?: UnitApiSection | null;
  cancellationPolicySection: UnitApiSection;
  // null when the unit's type/business setup doesn't require a deposit section at all
  // (as opposed to hasSecurityDeposit=false, which means a deposit isn't required for
  // this unit but the section is still shown as an informational badge).
  depositSection: UnitApiSection | null;
  hasSecurityDeposit: boolean;
  // Services are no longer part of the approval flow — this is always null now
  // (use hasAdditionalServices to know whether there are services to show).
  servicesSection: UnitApiSection | null;
  // Always false — services never require approval anymore, kept only so a
  // future business type could reintroduce them without a breaking change.
  servicesApplicable: boolean;
  // true when the unit has any active additional service (its own or inherited from
  // the property). Drives the view-only "Additional services" card, since
  // servicesSection stays null now that services aren't reviewed.
  hasAdditionalServices?: boolean;
  // null when the unit's type/business setup doesn't require a license section at all
  // (as opposed to Pending, which means it's required but undecided).
  licenseSection: UnitApiSection | null;
  licenseApplicable: boolean;
  completedSections: number;
  totalSections: number;
  progressPercentage: number;
  canFinalApprove: boolean;
}

// ── Access endpoint (/units/{id}/access) ─────────────────────────────────────

export interface UnitAccessPhotoItem {
  category: string;
  categoryName: string | null;
  imageUrl: string;
  note: string | null;
  decision: string;
  rejectionReason: string | null;
  reviewedAt: string | null;
}

export interface UnitAccessResponse {
  unitId: number;
  unitNumber: number | null;
  floorNumber: number | null;
  // BUG-4098: returned by GET units/{id}/access; optional in case an older API omits it.
  district?: string | null;
  mainPhotoUrl: string | null;
  decision: string;
  rejectionReason: string | null;
  reviewedAt: string | null;
  accessDescription: string | null;
  allowSelfCheckIn: boolean | null;
  pendingData: unknown;
  photosDecision: string;
  photosRejectionReason: string | null;
  photosReviewedAt: string | null;
  photos: UnitAccessPhotoItem[];
}

// ── Terms endpoint (/units/{id}/terms) ───────────────────────────────────────

export interface UnitTermsCondition {
  id: number;
  name: string;
  conditionKey: string;
  isSelected: boolean;
}

export interface UnitTermsCustomRule {
  description: string;
}

export interface UnitTermsResponse {
  unitId: number;
  decision: string;
  rejectionReason: string | null;
  reviewedAt: string | null;
  checkInTime: string;
  checkOutTime: string;
  isEarlyCheckInAllowed: boolean;
  earlyCheckInFrom: string;
  conditions: UnitTermsCondition[];
  customRules: UnitTermsCustomRule[];
  pendingData: unknown;
  // This unit's own additional conditions, each reviewed on its own.
  additionalConditions?: AdminAdditionalCondition[];
}

// ── Photos endpoint (/units/{id}/photos) ─────────────────────────────────────

export interface UnitPhotoItem {
  mediaId: number;
  url: string;
  isMainPhoto: boolean;
  isPendingDeletion: boolean;
  pendingIsMain: boolean | null;
  classification: string;
  classificationLabel: string;
  classificationCategory: string;
  classificationConfidence: number;
  displayOrder: number;
  decision: string;
  rejectionReason: string | null;
  reviewedAt: string | null;
}

export interface UnitPhotoGroupItem {
  groupKey: string;
  groupLabel: string;
  totalCount: number;
  photos: UnitPhotoItem[];
}

export interface UnitPhotosResponse {
  unitId: number;
  decision: string;
  rejectionReason: string | null;
  reviewedAt: string | null;
  approvedCount: number;
  minRequired: number;
  groups: UnitPhotoGroupItem[];
}

// ── Basic-data endpoint (/units/{id}/basic-data) ──────────────────────────────

// Catalog icon picked by the backend for an item (optional until Production is
// deployed). Draw iconUrl through <app-catalog-icon>; never build it from iconKey.
export interface CatalogIconFields {
  iconKey?: string | null;
  iconUrl?: string | null;
}

export interface UnitBasicDataBed extends CatalogIconFields {
  bedTypeName: string;
  quantity: number;
}

export interface UnitBasicDataFacility extends CatalogIconFields {
  facilityId: number;
  facilityTypeName: string;
  // Merchant-controlled, read-only for admin: the facility is named explicitly
  // in the auto-generated description. Optional — older backends omit it.
  isHighlightedInDescription?: boolean;
  // Only populated on the Wi-Fi facility item; null on every other facility.
  wifiSsid: string | null;
  wifiPassword: string | null;
}

// Shared by the basic-data endpoint's services[] (top-level and per-room) and
// the services endpoint's groups[].services[] — both return the same shape.
export interface UnitBasicDataService extends CatalogIconFields {
  serviceExternalId: string;
  serviceTypeId: number;
  displayName: string;
  isFree: boolean;
  cost: number | null;
  // uiType/costType/hasWifiCredentials/hasPersonOption are now fixed constants
  // ("pricing"/null/false/false) rather than per-service signals — kept only
  // for type compatibility, not used to branch UI logic anymore.
  uiType: string;
  costType: string | null;
  hasWifiCredentials: boolean;
  hasPersonOption: boolean;
}

export interface UnitBasicDataSubRoom extends CatalogIconFields {
  subRoomId: number;
  subRoomTypeName: string;
  sizeM: number;
  services: UnitBasicDataService[];
  facilities: UnitBasicDataFacility[];
}

export interface UnitBasicDataRoom extends CatalogIconFields {
  roomId: number;
  roomTypeName: string;
  beds: UnitBasicDataBed[];
  services: UnitBasicDataService[];
  facilities: UnitBasicDataFacility[];
  subRooms: UnitBasicDataSubRoom[];
}

export interface UnitBasicDataResponse {
  unitId: number;
  decision: string;
  rejectionReason: string | null;
  reviewedAt: string | null;
  isActive: boolean;
  unitUniqueCode: string | null;
  title: string | null;
  description: string | null;
  unitTypeName: string;
  unitTypeIconKey?: string | null;
  unitTypeIconUrl?: string | null;
  propertyName: string;
  district: string | null;
  floorNumber: number;
  apartmentNumberInFloor: number;
  // Adult capacity (legacy name) — same value as adultCapacity, NOT the total.
  maxGuests: number;
  adultCapacity?: number | null;
  // 0 = children not accepted.
  childrenCapacity?: number;
  // Oldest age counted as a child; null when no children.
  maxChildAge?: number | null;
  sizeM: number;
  hasLock: boolean;
  rooms: UnitBasicDataRoom[];
  services: UnitBasicDataService[];
  facilities: UnitBasicDataFacility[];
  // BUG-4172: views the host picked for the unit itself (from the property's views).
  // While an edit is unapproved these are the pending views. [] → the unit has no
  // views of its own and the client search falls back to the property's views.
  // Absent on an Admin API without the field.
  viewTypes?: UnitBasicDataViewType[] | null;
  pendingData: unknown;
}

// Same shape as the main API's UnitViewTypeDto — no `key` (that is property-level only).
export interface UnitBasicDataViewType {
  id: number;
  name: string;
  iconKey?: string | null;
  iconUrl?: string | null;
}

// ── Pricing endpoint (/units/{id}/pricing) ───────────────────────────────────

export interface UnitPricingDayPartition {
  partitionKey: string;
  discountPercent: number;
  isActive: boolean;
}

export interface UnitPricingLongStayRule {
  minimumNights: number;
  discountPercent: number;
  isActive: boolean;
}

export interface UnitPricingDayRule {
  dayOfWeek: string;
  isEnabled: boolean;
  changeMode: string;
  changePercent: number;
  basePrice: number;
  finalPrice: number;
}

export interface UnitPricingChannel {
  channelCode: string;
  isActive: boolean;
  changeMode: string;
  changePercent: number;
  finalPrice: number;
}

export interface UnitPricingCustomPeriod {
  name: string;
  startDate: string;
  repeatMode: string;
  endDate: string | null;
  repeatCount: number | null;
  repeatInterval: string;
  dayRules: UnitPricingDayRule[];
}

export interface AdminUnitCapacity {
  maxGuests: number | null;      // adult capacity (legacy)
  adultCapacity?: number | null;
  childrenCapacity?: number;
  maxChildAge?: number | null;
}

export const totalGuests = (c: AdminUnitCapacity): number =>
  (c.adultCapacity ?? c.maxGuests ?? 0) + (c.childrenCapacity ?? 0);

export interface AdminOccupancyPrice {
  adultCount: number;
  childrenCount: number;
  maxChildAge?: number | null;
  basePricePerNight: number;
  minimumPricePerNight: number;
  isDefault: boolean;
  isActive: boolean;
}

export interface UnitPricingResponse {
  unitId: number;
  decision: string;
  rejectionReason: string | null;
  reviewedAt: string | null;
  basePricePerNight: number;
  minimumPricePerNight: number;
  /**
   * Highest nightly price the pricing engine may reach; null = no ceiling set.
   * Missing on an older API (BUG-4181).
   */
  maximumPricePerNight?: number | null;
  /**
   * False while the host hasn't set the unit's pricing yet: basePricePerNight then comes from the
   * unit and minimumPricePerNight is 0, not real values, and the server refuses an approval.
   * Missing on an older API → treat as configured.
   */
  isConfigured?: boolean | null;
  adultCapacity?: number;
  childrenCapacity?: number;
  // Default row (full capacity) first, then the optional adult/children combinations.
  occupancyPrices?: AdminOccupancyPrice[];
  currencyCode: string;
  enableDayPartitioning: boolean;
  dayPartitions: UnitPricingDayPartition[];
  /**
   * BUG-4196: true when both quarter and half day are active and the quarter-day discount is
   * below the half-day one (fewer hours cost more than half a day). Missing on an older API → no warning.
   */
  dayPartitionOrderWarning?: boolean | null;
  enableLongStayDiscount: boolean;
  longStayRules: UnitPricingLongStayRule[];
  enableChannelPricing: boolean;
  channels: UnitPricingChannel[];
  customPeriods: UnitPricingCustomPeriod[];
  pendingData: unknown;
}

// ── Pricing Calendar endpoint (/units/{id}/pricing/calendar) ─────────────────

export interface UnitPricingCalendarDay {
  date: string;
  dayNumber: number;
  price: number;
  periodName: string | null;
  isEnabled: boolean;
}

export interface UnitPricingCalendarResponse {
  viewYear: number;
  viewMonth: number;
  monthLabel: string;
  currencyCode: string;
  days: UnitPricingCalendarDay[];
}

// ── Auto-approval settings (/units/auto-approval-settings) ────────────────────

/** Platform-wide: how far (in % of the last-approved value) a post-approval edit can move and still skip review. */
export interface UnitAutoApprovalSettings {
  pricingTolerancePercent: number;
  depositTolerancePercent: number;
  updatedAtUtc: string;
}

/** The PUT replaces the whole row — both fields must always be sent, or the missing one is zeroed. */
export type UnitAutoApprovalSettingsUpdate = Omit<UnitAutoApprovalSettings, 'updatedAtUtc'>;

// ── Deposit endpoint (/units/{id}/deposit) ────────────────────────────────────

export interface UnitDepositResponse {
  unitId: number;
  decision: string;
  rejectionReason: string | null;
  reviewedAt: string | null;
  hasDeposit: boolean;
  amount: number;
  pendingData: unknown;
}

// ── Services endpoint (/units/{id}/services) ─────────────────────────────────
// Read-only now — services are no longer part of the unit approval flow.

export type UnitServicesServiceItem = UnitBasicDataService;

export interface UnitServicesGroup {
  groupKey: string;
  groupName: string;
  services: UnitServicesServiceItem[];
}

export interface UnitServicesResponse {
  unitId: number;
  groups: UnitServicesGroup[];
}

// ── License endpoint (/units/{id}/license) ───────────────────────────────────

export interface UnitLicenseResponse {
  unitId: number;
  accountName: string | null;
  accountLogoUrl: string | null;
  companyNumber: string | null;
  decision: string;
  rejectionReason: string | null;
  reviewedAt: string | null;
  licenseId: number;
  licenseNumber: string | null;
  licenseType: string | null;
  licenseTypeName: string | null;
  licenseAttachmentUrl: string | null;
  licenseAttachmentFileName: string | null;
  facilityName: string | null;
  commercialName: string | null;
  classification: string | null;
  facilityLocation: string | null;
  issueDate: string | null;
  expiryDate: string | null;
  licenseStatusName: string | null;
  documentStatus: string | null;
  documentStatusName: string | null;
  uploadedAt: string | null;
}

// ── Cancellation Policy endpoint (/units/{id}/cancellation-policy) ────────────
// Rule-based shape. `current` is the active policy; `pending` mirrors the same
// DTO and is populated only while decision === 'PendingUpdate'.

export type CancelPolicyDecision = 'Pending' | 'Approved' | 'Rejected' | 'PendingUpdate';
export type CancelRuleType = 'FullRefund' | 'Flexible' | 'NonRefundable';
export type RefundCalculationType = 'Percentage' | 'FixedAmount';

export type CancelPolicyWarningCode =
  | 'UNMAPPED_REASON'
  | 'DUPLICATE_REASON'
  | 'OTHER_REASON_WITHOUT_NOTE'
  | 'INCOMPLETE_NAMES'
  | 'FLEXIBLE_PERIOD_WITHOUT_FALLBACK'
  | 'OVERLAPPING_FLEXIBLE_PERIODS';

export interface CancelPolicyRule {
  ruleType: CancelRuleType;
  nameAr: string;
  nameEn: string;
  priority: number;
  refundCalculationType: RefundCalculationType;
  refundPercentage: number | null;
  refundFixedAmount: number | null;
  requiresNote: boolean;
  /** Localized, ready to display as-is. */
  reasons: string[];
  /** Only populated when ruleType === 'Flexible'. Shape not finalized by backend. */
  periods: CancelPolicyRulePeriod[];
}

export interface CancelPolicyRulePeriod {
  minimumHoursBeforeCheckIn: number | null;
  maximumHoursBeforeCheckIn: number | null;
  refundPercentage: number | null;
  order: number;
  isFallback: boolean;
}

export interface CancelPolicySet {
  nameAr: string;
  nameEn: string;
  rules: CancelPolicyRule[];
}

export interface UnitCancellationPolicyResponse {
  unitId: number;
  decision: CancelPolicyDecision;
  rejectionReason: string | null;
  reviewedAt: string | null;
  /** The currently active policy — null if none configured. */
  current: CancelPolicySet | null;
  /** Non-null only while decision === 'PendingUpdate'. */
  pending: CancelPolicySet | null;
  /** Advisory only — never blocks approval. */
  warnings: CancelPolicyWarningCode[];
}
