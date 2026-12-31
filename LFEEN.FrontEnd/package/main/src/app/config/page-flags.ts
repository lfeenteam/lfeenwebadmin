import { environment } from '../../environments/environment';

// Single source of truth for pages that aren't wired to the backend yet.
// Flip a key to true once its page is ready — that alone re-enables the
// route (page-flag.guard.ts) and the sidebar link (sidebar.service.ts).
export const PAGE_FLAGS: Record<string, boolean> = {
  permissions: true,
  'permission-groups': false,
  'call-scripts': true,             // wired to /api/call-scripts (list, create, update)
  esim: true,                       // design sample data from EsimService — no backend endpoint yet
  'control-center': true,           // wired to /api/app-runtime (summary, themes, releases, maintenance)
  dashboard: true,                 // ceo-page: wired to /api/dashboard (summary, growth, insights, top-cities)
  notifications: true,              // hardcoded fake notifications list
  settings: true,                   // wired to /api/settings (general, notifications, review-reward)
  settlements: true,                // wired to /api/settlements (list, detail, execute, fail, receipt, recalculation)
  'settlement-debts': true,         // "Merchant debts" tab in Settlements, wired to /api/settlements/debts (BUG-1482)
  'payment-chargebacks': true,      // "Bank chargebacks" tab in Settlements, wired to /api/payment-chargebacks (BUG-1485 / TAS-3195)
  'subscriptions-management': true, // hardcoded accounts/stats + setTimeout fake loader
  wallet: true,                     // wired to /api/wallet/{merchantAccountId} (balance, ledger, adjust)
  'wallet-approvals': true,         // wired to /api/wallet/adjustments (pending, approve, reject) — maker-checker queue
  'additional-conditions': true,    // wired to /api/{accounts|properties|units}/additional-conditions (pending queue)
  'profile-changes': true,          // account-management tab; wired to /api/accounts/profile-changes (branding / commercial register review)
  'demo-accounts': true,            // wired to /api/admin/demo-accounts (list, details, create, resend, new PIN, extend, unlock, disable)
  // TAS-4104: «طلبات الديمو» / «الحملات» / «النتائج» tabs, on lfeenAdminAPI's relay of api/admin/demo-leads and
  // api/admin/demo-campaigns (TAS-4103). Like data integration: on everywhere, but the tabs and routes still need
  // DemoLeads.View / DemoLeads.Manage, so they appear only once the server sends them to an admin who holds them.
  'demo-leads': true,
  'connectivity-partners': true,    // wired to /api/admin/connectivity-partners, calendar-feeds/health and channel-connections (TAS-2609); needs PartnerApi / CalendarSync on the server
  'search-demand': true,            // wired to /api/admin/search-demand (TAS-2854); numbers appear once the backend + migration are deployed
  monitoring: true,                 // TAS-2944: wired to /api/admin/monitoring; the backend's Monitoring:Enabled flag decides if it shows
  'feature-switches': true,         // TAS-2929: wired to /api/admin/feature-switches (list, details, switch, history); needs its migration on the server
  'add-department': false,          // departments come seeded from the backend; the admin has no "add department" flow
  'service-faq': true,              // "Service app" tab on the FAQ page, wired to /api/service/faqs (BUG-2453) — needs its migration on the server
  // TAS-4121 / TAS-4096: «أسئلة المضيف» tab on the FAQ page (list, add/edit, show/hide, delete, export, bulk upload),
  // on lfeenAdminAPI's relay of Core's api/admin/merchant/faqs (TAS-4121 stage 1, live since REL-1049). On everywhere;
  // the tab still needs MerchantFaqs.View / MerchantFaqs.Manage, so it appears only to an admin who holds one.
  'host-faq': true,
  'merchant-sanctions': true,       // TAS-2552: "Merchant actions" log, wired to /api/sanctions
  clients: true,                    // TAS-2552 phase 2: clients list, details and client actions, wired to /api/clients
  'lfeen-payments': true,           // TAS-3055: wired to /api/admin/lfeen-payments (contract v1: merchants, systems, return domains, reconciliation)
  // TAS-3677: Lfeen Ride (apps/ride, /d3/ride) + the platform switcher and picker. On for the
  // test site only (UI with sample data, no backend endpoints or permissions yet); off in production.
  ride: !environment.production,
  // TAS-3900: data integration — «طلبات نقل البيانات» and «ربط الأعمدة المحفوظ», on lfeenAdminAPI's relay of
  // api/admin/data-migration-requests (TAS-3894) and api/admin/data-import-profiles (TAS-3891). On everywhere,
  // like the rest of the main admin (only Ride is test-only): the pages and menu entries still need
  // DataMigrations.* / DataImportProfiles.*, so they appear once the server sends them to an admin who holds them.
  // The keys match the sidebar payload's keys.
  'data-migration-requests': true,
  'data-import-profiles': true,
};

export type PageFlagKey = keyof typeof PAGE_FLAGS;
