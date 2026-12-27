export type OfferTriggerType = 'Automatic' | 'Coupon';
export type OfferDiscountType = 'Percentage' | 'FixedAmount' | 'FinalPrice';
export type OfferAppliedTo = 'AllUnits' | 'SpecificUnits';
export type OfferDisplayChannel = 'All' | 'Merchant' | 'Client';

const DISPLAY_CHANNELS: readonly OfferDisplayChannel[] = ['All', 'Merchant', 'Client'];
/** Backend enum order (All=1, Merchant=2, Client=3) — API builds before the DTO fix
 * serialize displayChannel as that number ("1") instead of the enum name. */
const DISPLAY_CHANNEL_BY_NUMBER: Record<string, OfferDisplayChannel> = { '1': 'All', '2': 'Merchant', '3': 'Client' };

/** The channel name for either API shape, or null when the value is unknown/empty. */
export function normalizeDisplayChannel(value: unknown): OfferDisplayChannel | null {
  if (value === null || value === undefined) return null;
  const v = String(value).trim();
  const byName = DISPLAY_CHANNELS.find(c => c.toLowerCase() === v.toLowerCase());
  return byName ?? DISPLAY_CHANNEL_BY_NUMBER[v] ?? null;
}
/** BUG-3358: same banner rules the server enforces (PlatformOfferBannerRules):
 * .jpg/.jpeg/.png/.webp only, at most 10 MB. */
export const PLATFORM_OFFER_BANNER_MAX_BYTES = 10 * 1024 * 1024;
const PLATFORM_OFFER_BANNER_TYPES: Record<string, string[]> = {
  jpg: ['image/jpeg'],
  jpeg: ['image/jpeg'],
  png: ['image/png'],
  webp: ['image/webp'],
};
export const PLATFORM_OFFER_BANNER_ACCEPT = Object.keys(PLATFORM_OFFER_BANNER_TYPES)
  .map((ext) => `.${ext}`)
  .join(',');

export type PlatformOfferBannerRejection = 'type' | 'size' | 'empty';

/** Why a banner image can't be used, or null when it's fine. The extension must be allowed
 * and the MIME type (when the system sends one) must belong to it, so a renamed GIF is refused. */
export function platformOfferBannerRejection(file: File): PlatformOfferBannerRejection | null {
  const name = file.name || '';
  const extension = name.includes('.') ? (name.split('.').pop() || '').toLowerCase() : '';
  const allowedTypes = PLATFORM_OFFER_BANNER_TYPES[extension];
  const type = (file.type || '').toLowerCase();
  if (!allowedTypes || (type && !allowedTypes.includes(type))) return 'type';
  if (file.size <= 0) return 'empty';
  if (file.size > PLATFORM_OFFER_BANNER_MAX_BYTES) return 'size';
  return null;
}

export type OfferExpirationPolicy =
  'ByDate' | 'ByUsageLimit' | 'WhicheverFirst';

export interface PlatformOfferListItem {
  id: number;
  externalId: string;
  internalNameAr: string;
  internalNameEn: string;
  externalNameAr?: string | null;
  externalNameEn?: string | null;
  banner?: string | null;
  descriptionAr?: string | null;
  descriptionEn?: string | null;
  code?: string | null;
  triggerType: OfferTriggerType;
  discountType: OfferDiscountType;
  discountValue: number;
  maxDiscountAmount?: number | null;
  offerStartDate?: string | null;
  offerEndDate?: string | null;
  isActive: boolean;
  isExpired: boolean;
  statusAr: string;
  statusEn: string;
  totalRedemptions: number;
}
export interface OfferUnit {
  unitId: number;
  unitExternalId?: string;
  unitTitleAr?: string;
  unitTitleEn?: string;
}
export interface ExclusionPeriod {
  id?: number;
  startDate: string;
  endDate: string;
  reason?: string | null;
}
export interface CustomMessage {
  id?: number;
  type: string;
  messageAr: string;
  messageEn: string;
}
export interface OfferTerm {
  id?: number;
  termAr: string;
  termEn: string;
  order: number;
}
export interface PlatformOfferDetail extends PlatformOfferListItem {
  appliedTo: OfferAppliedTo;
  offerDaysOfWeek?: string | null;
  happyHourStart?: string | null;
  happyHourEnd?: string | null;
  stayStartDate?: string | null;
  stayEndDate?: string | null;
  stayDaysOfWeek?: string | null;
  maxTotalUsage?: number | null;
  maxDailyUsage?: number | null;
  maxDailyUsagePerUser?: number | null;
  maxTotalUsagePerUser?: number | null;
  minDaysBeforeArrival?: number | null;
  minStayDays?: number | null;
  maxStayDays?: number | null;
  allowedPaymentMethods?: string | null;
  minBookingAmount?: number | null;
  displayChannel: OfferDisplayChannel;
  canBeCombined: boolean;
  expirationPolicy: OfferExpirationPolicy | null;
  loyaltyPointsMultiplier: number;
  offerUnits: OfferUnit[];
  exclusionPeriods: ExclusionPeriod[];
  customMessages: CustomMessage[];
  offerTerms: OfferTerm[];
  /**
   * TAS-3308: the offer's row version (base64). Sent back unchanged with the edit; the
   * server refuses with 409 STALE_STATE when the offer was saved since. Missing on older builds.
   */
  version?: string | null;
}
export interface PlatformOfferListResponse {
  data: PlatformOfferListItem[];
  totalCount: number;
  page: number;
  nextpage: number | null;
  totalPages: number;
}
export interface PlatformOfferStatistics {
  totalRedemptions: number;
  dailyRedemptions: number;
  remainingUsage: number | null;
  totalSalesAmount: number;
  uniqueCustomersCount: number;
  totalUnitsCount: number;
  totalDiscountAmount: number;
  currentMonthRedemptions: number;
  previousMonthRedemptions: number;
  growthPercentage: number | null;
  dominantPaymentMethod: string | null;
  topUnits: unknown[];
  redemptionsByDay: unknown[];
}
export interface OfferListParams {
  search?: string;
  triggerType?: OfferTriggerType;
  offerStatus?: string;
  minDiscount?: number;
  maxDiscount?: number;
  startDateFrom?: string;
  startDateTo?: string;
  pageNumber: number;
  pageSize: number;
}
export interface OfferFormValue {
  [key: string]: unknown;
  exclusionPeriods: ExclusionPeriod[];
  customMessages: CustomMessage[];
  offerTerms: OfferTerm[];
  unitIds: number[];
}
