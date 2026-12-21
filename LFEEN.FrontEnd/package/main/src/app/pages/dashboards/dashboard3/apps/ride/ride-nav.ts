/**
 * Lfeen Ride's pages from the design (A-002 and its sidebar). The sidebar itself comes from
 * /api/auth/sidebar (entries with platform = "ride"; see RIDE_ROUTES in sidebar.service.ts).
 * A design page that isn't built yet still has a route here, which opens "coming soon".
 */
export const RIDE_PAGE_SLUGS: string[] = [
  'dashboard',
  // Operations
  'operations-map',
  'trips',
  'dispatch',
  // Captains
  'approvals',
  'captains',
  'vehicles',
  'document-expiry',
  // Pricing
  'zones',
  'pricing',
  'fixed-price',
  // Finance
  'finance',
  'payments',
  'commissions',
  'settlements',
  'reconciliation',
  'financial-reports',
  // Support & safety
  'support',
  'disputes',
  'lost-items',
  'sos',
  // Team & system
  'team',
  'permissions',
  'audit-log',
  'operations-reports',
  'system-health',
  'settings',
];
