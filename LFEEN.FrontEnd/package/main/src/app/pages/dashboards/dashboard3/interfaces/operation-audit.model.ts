/**
 * Failed = server error (5xx / unexpected); UserError = the request itself was
 * rejected (4xx other than 401/403, e.g. not found or invalid data); Denied = 401/403.
 */
export type AdminAuditStatus = 'Succeeded' | 'Failed' | 'UserError' | 'Denied';

export const ADMIN_AUDIT_STATUSES: AdminAuditStatus[] = ['Succeeded', 'UserError', 'Failed', 'Denied'];

export interface AdminAuditActionGroup {
  /** i18n key under d3.teamManagement.opsLog.actionGroups */
  key: string;
  codes: readonly string[];
  /** Localized group name from GET operation-audits/catalog; absent in the built-in fallback. */
  name?: string;
  /** Localized action names from the catalog, by code; absent in the built-in fallback. */
  codeNames?: Readonly<Record<string, string>>;
}

// Fallback for the action-type filter, used only when GET operation-audits/catalog
// is unavailable (older API or a failed request). The catalog covers every code the
// API audits (BUG-3701), so new codes no longer need to be added here.
export const ADMIN_AUDIT_ACTION_GROUPS: readonly AdminAuditActionGroup[] = [
  {
    key: 'employees',
    codes: ['UserRoleAssigned', 'UserRoleRemoved', 'EmployeeEnrolled', 'EmployeeActivated', 'EmployeeDeactivated', 'EmployeeDeleted']
  },
  { key: 'bookings', codes: ['BookingCancelled', 'BookingUnitChanged'] },
  { key: 'settlements', codes: ['SettlementExecuted', 'SettlementHeld', 'SettlementFailed', 'SettlementRetried'] },
  { key: 'subscriptions', codes: ['SubscriptionOrderApproved', 'SubscriptionOrderRejected'] },
  { key: 'wallets', codes: ['WalletBalanceAdjusted', 'WalletLedgerEntryUpdated'] },
  { key: 'units', codes: ['UnitBanned', 'UnitUnbanned', 'UnitApproved', 'UnitRejected', 'UnitBanReasonUpdated'] },
  {
    key: 'properties',
    codes: ['PropertyBanned', 'PropertyUnbanned', 'PropertyApproved', 'PropertyRejected', 'PropertyBanReasonUpdated']
  },
  { key: 'complaints', codes: ['ComplaintCreated', 'ComplaintAssigned', 'ComplaintStatusUpdated', 'ComplaintNoteAdded'] },
  {
    key: 'clientTickets',
    codes: [
      'ClientTicketAssigned',
      'ClientTicketClaimed',
      'ClientTicketMessageSent',
      'ClientTicketPriorityUpdated',
      'ClientTicketStatusUpdated'
    ]
  },
  { key: 'merchantTickets', codes: ['TicketReplyAdded', 'TicketAssigned', 'TicketPriorityUpdated', 'TicketStatusUpdated'] },
  {
    key: 'platformOffers',
    codes: [
      'PlatformOfferCreated',
      'PlatformOfferUpdated',
      'PlatformOfferActivated',
      'PlatformOfferDeactivated',
      'PlatformOfferDeleted',
      'PlatformOfferExclusionPeriodAdded',
      'PlatformOfferExclusionPeriodDeleted',
      'PlatformOfferTermAdded',
      'PlatformOfferTermDeleted',
      'PlatformOfferUnitAdded',
      'PlatformOfferUnitDeleted',
      'PlatformOfferMessageUpserted',
      'PlatformOfferMessageDeleted'
    ]
  },
  { key: 'callScripts', codes: ['IvrCallScriptCreated', 'IvrCallScriptUpdated'] },
  {
    key: 'clientFaq',
    codes: ['ClientFaqCreated', 'ClientFaqUpdated', 'ClientFaqActivated', 'ClientFaqDeactivated', 'ClientFaqDeleted']
  },
  {
    key: 'platformSettings',
    codes: ['ReviewRewardSettingsUpdated', 'PlatformGeneralSettingsUpdated', 'PlatformNotificationSettingsUpdated']
  },
  {
    key: 'demoAccounts',
    codes: [
      'DemoAccountCreated',
      'DemoAccountDisabled',
      'DemoAccountExtended',
      'DemoAccountPinReset',
      'DemoAccountUnlocked',
      'DemoAttachmentsUploaded',
      'DemoInvitationResent'
    ]
  },
  {
    key: 'controlCenter',
    codes: ['AppMaintenanceChanged', 'AppReleaseConfigUpdated', 'AppThemeApproved', 'AppThemeDeleted']
  },
  { key: 'accounts', codes: ['AccountProfileChangeApproved', 'AccountProfileChangeRejected'] },
  { key: 'reviews', codes: ['BookingReviewReportApproved', 'BookingReviewReportRejected'] },
  { key: 'agreements', codes: ['AgreementDraftCreated'] }
];

export type AuditDatePreset = 'today' | 'week' | 'month';

/** What the filter bar shows as selected; '' means "all". */
export interface AuditFilterSelection {
  search: string;
  actionCode: string;
  departmentId: string;
  status: string;
  datePreset: AuditDatePreset | '';
}

export interface AdminAuditSnapshot {
  id: string;
  name: string;
}

export interface AdminOperationAuditItem {
  id: string;
  occurredAt: string;
  actorUserId: string | null;
  actorName: string;
  actorEmail: string | null;
  actorRoles: AdminAuditSnapshot[];
  actorDepartments: AdminAuditSnapshot[];
  actionCode: string;
  actionText: string;
  entityType: string;
  /** Localized entity type name (BUG-3701); absent on older APIs. */
  entityTypeText?: string | null;
  entityId: string | null;
  entityDisplayName: string | null;
  affectedDepartmentId: string | null;
  affectedDepartmentName: string | null;
  status: AdminAuditStatus;
  durationMilliseconds: number;
  /** Real error code of a failed request (e.g. NOT_FOUND, VALIDATION_ERROR). */
  errorCode?: string | null;
  /** HTTP status the request ended with; absent on entries logged before it was recorded. */
  httpStatusCode?: number | null;
}

export interface AdminOperationAuditDetail extends AdminOperationAuditItem {
  metadata: Record<string, unknown> | null;
  /** Localized names of the metadata keys (BUG-3701); absent on older APIs. */
  metadataLabels?: Record<string, string> | null;
  ipAddress: string | null;
  userAgent: string | null;
  correlationId: string | null;
  httpMethod: string | null;
  requestPath: string | null;
}

export interface AdminOperationAuditList {
  items: AdminOperationAuditItem[];
  totalCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
  /** Counts for the summary cards; ignores paging. */
  summary?: AdminOperationAuditSummary;
}

/** Raw `summary` object as returned by GET /api/operation-audits. */
export interface AdminOperationAuditSummary {
  totalOperations: number | null;
  successfulOperations: number | null;
  failedOperations: number | null;
  userErrorOperations?: number | null;
  deniedOperations: number | null;
}

export interface AdminOperationAuditFilters {
  page: number;
  pageSize: number;
  from?: string;
  to?: string;
  actorUserId?: string;
  departmentId?: string;
  actionCode?: string;
  entityType?: string;
  status?: AdminAuditStatus;
  search?: string;
}

export interface AdminOperationAuditStats {
  total: number;
  succeeded: number;
  failed: number;
  userError: number;
  denied: number;
}
