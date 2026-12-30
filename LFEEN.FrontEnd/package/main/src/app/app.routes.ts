import { Routes } from '@angular/router';
import { BlankComponent } from './layouts/blank/blank.component';
import { LanguageRedirectGuard } from './guards/language-redirect.guard';
import { languageSyncGuard, languageSyncChildGuard } from './guards/language-sync.guard';
import { authGuard, guestGuard } from './guards/auth.guard';
import { pageFlagGuard } from './guards/page-flag.guard';
import { appRuntimeViewGuard } from './guards/app-runtime-view.guard';
import { settingsViewGuard } from './guards/settings-view.guard';
import { cancellationRefundsViewGuard } from './guards/cancellation-refunds-view.guard';
import { settlementDebtsRedirectGuard } from './guards/settlement-debts-redirect.guard';
import { serviceFaqRedirectGuard } from './guards/service-faq-redirect.guard';
import { pageAccessGuard, pageActionGuard, permissionGuard } from './guards/page-access.guard';
import { ADD_ROLE_PERMISSIONS, canManageDemoLeads, canOpenDemoSignupLinks, canOpenWalletApprovals, canViewDemoLeads, hasPermission } from './guards/page-access';
import { unsavedChangesGuard } from './guards/unsaved-changes.guard';
import { ridePlatformGuard } from './pages/dashboards/dashboard3/services/platform.service';
import {
  agreementsViewGuard,
  unsavedAgreementGuard,
} from './pages/dashboards/dashboard3/pages-d3/agreements/guards/agreement-guards';

export const routes: Routes = [
  {
    path: '',
    pathMatch: 'full',
    canActivate: [LanguageRedirectGuard],
    component: BlankComponent
  },
  {
    path: ':lang',
    canActivate: [languageSyncGuard],
    canActivateChild: [languageSyncChildGuard],
    children: [
      {
        path: '',
        pathMatch: 'full',
        redirectTo: 'd3/login',
      },
      {
        path: '',
        component: BlankComponent,
        children: [
          {
            // Platform picker (Lfeen / Lfeen Ride): a full page, outside the d3 sidebar layout,
            // so it is matched before the 'd3' route below.
            path: 'd3/platforms',
            canActivate: [authGuard, pageFlagGuard('ride')],
            loadComponent: () =>
              import(
                './pages/dashboards/dashboard3/pages-d3/platform-picker/platform-picker.component'
              ).then((m) => m.PlatformPickerComponent),
          },
          {
            path: 'd3',
            loadComponent: () =>
              import('./pages/dashboards/dashboard3/dashboard3.component').then(
                (m) => m.AppDashboard3Component
              ),
            children: [
              {
                path: '',
                redirectTo: 'login',
                pathMatch: 'full',
              },
              {
                path: 'login',
                canActivate: [guestGuard],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/login/login.component'
                  ).then((m) => m.LoginComponent),
              },
              {
                path: 'forgot-password',
                canActivate: [guestGuard],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/forgot-password/forgot-password.component'
                  ).then((m) => m.ForgotPasswordComponent),
                data: { titleKey: 'd3.forgotPasswordPage.title' },
              },
              {
                // Linked from the reset email: #/{lang}/d3/reset-password?email=...&token=...
                // No guestGuard: the emailed link must work even in a browser that is still signed in.
                path: 'reset-password',
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/reset-password/reset-password.component'
                  ).then((m) => m.ResetPasswordComponent),
                data: { titleKey: 'd3.resetPasswordPage.title' },
              },
              {
                path: 'ceo',
                canActivate: [authGuard, pageFlagGuard('dashboard'), pageAccessGuard('dashboard')],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/ceo-page/ceo-page.component'
                  ).then((m) => m.CeoPageComponent),
                data: { header: 'ceo' },
              },
              {
                path: 'buildings',
                canActivate: [authGuard, pageAccessGuard('buildings')],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/all-builds/all-builds.component'
                  ).then((m) => m.AllBuildsComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.allBuilds.title',
                  breadcrumbKey: 'd3.header.platform',
                  showLive: true,
                  showDate: true
                },
              },
              {
                path: 'units',
                canActivate: [authGuard, pageAccessGuard('units')],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/all-units/all-units.component'
                  ).then((m) => m.AllUnitsComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.allUnits.title',
                  breadcrumbKey: 'd3.header.platform',
                  showLive: true,
                  showDate: true
                },
              },
              // A review page without a building id has nothing to show — send it to the list
              // instead of rendering an empty review (truncated link, stale bookmark).
              {
                path: 'build-review',
                redirectTo: 'buildings',
                pathMatch: 'full',
              },
              {
                path: 'build-review/:id',
                canActivate: [authGuard, pageAccessGuard('buildings')],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/build-review/build-review.component'
                  ).then((m) => m.BuildReviewComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.buildReview.title',
                  breadcrumbKey: 'd3.buildReview.reviewRequestsBC',
                  breadcrumbRoute: 'buildings',
                  showBack: true,
                  recreateOnParamChange: true,
                },
              },
              {
                path: 'unit-review/:buildingId/:unitId/basic-info',
                canActivate: [authGuard, pageAccessGuard('units')],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/all-units/unit-review/components/basic-info-review/basic-info-review.component'
                  ).then((m) => m.BasicInfoReviewComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.unitReview.basicInfoView.pageTitle',
                  recreateOnParamChange: true,
                  breadcrumbKey: 'd3.unitReview.reviewRequestsBC',
                  breadcrumbRoute: 'units',
                  showBack: true,
                },
              },
              {
                path: 'unit-review/:buildingId/:unitId/photos',
                canActivate: [authGuard, pageAccessGuard('units')],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/all-units/unit-review/components/unit-images-review/unit-images-review.component'
                  ).then((m) => m.UnitImagesReviewComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.unitReview.imagesView.pageTitle',
                  recreateOnParamChange: true,
                  breadcrumbKey: 'd3.unitReview.reviewRequestsBC',
                  breadcrumbRoute: 'units',
                  showBack: true,
                },
              },
              {
                path: 'unit-review/:buildingId/:unitId/terms',
                canActivate: [authGuard, pageAccessGuard('units')],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/all-units/unit-review/components/unit-terms-review/unit-terms-review.component'
                  ).then((m) => m.UnitTermsReviewComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.unitReview.termsView.pageTitle',
                  recreateOnParamChange: true,
                  breadcrumbKey: 'd3.unitReview.reviewRequestsBC',
                  breadcrumbRoute: 'units',
                  showBack: true,
                },
              },
              {
                path: 'unit-review/:buildingId/:unitId/pricing',
                canActivate: [authGuard, pageAccessGuard('units')],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/all-units/unit-review/components/unit-pricing-review/unit-pricing-review.component'
                  ).then((m) => m.UnitPricingReviewComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.unitReview.pricingView.pageTitle',
                  recreateOnParamChange: true,
                  breadcrumbKey: 'd3.unitReview.reviewRequestsBC',
                  breadcrumbRoute: 'units',
                  showBack: true,
                },
              },
              {
                path: 'unit-review/:buildingId/:unitId/access',
                canActivate: [authGuard, pageAccessGuard('units')],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/all-units/unit-review/components/unit-access-review/unit-access-review.component'
                  ).then((m) => m.UnitAccessReviewComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.unitReview.accessView.pageTitle',
                  recreateOnParamChange: true,
                  breadcrumbKey: 'd3.unitReview.reviewRequestsBC',
                  breadcrumbRoute: 'units',
                  showBack: true,
                },
              },
              {
                path: 'unit-review/:buildingId/:unitId/cancel-policy',
                canActivate: [authGuard, pageAccessGuard('units')],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/all-units/unit-review/components/cancel-policy-review/cancel-policy-review.component'
                  ).then((m) => m.CancelPolicyReviewComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.unitReview.cancelPolicyView.pageTitle',
                  recreateOnParamChange: true,
                  breadcrumbKey: 'd3.unitReview.reviewRequestsBC',
                  breadcrumbRoute: 'units',
                  showBack: true,
                },
              },
              {
                path: 'unit-review/:buildingId/:unitId/deposit',
                canActivate: [authGuard, pageAccessGuard('units')],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/all-units/unit-review/components/unit-deposit-review/unit-deposit-review.component'
                  ).then((m) => m.UnitDepositReviewComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.unitReview.depositView.pageTitle',
                  recreateOnParamChange: true,
                  breadcrumbKey: 'd3.unitReview.reviewRequestsBC',
                  breadcrumbRoute: 'units',
                  showBack: true,
                },
              },
              {
                path: 'unit-review/:buildingId/:unitId/services',
                canActivate: [authGuard, pageAccessGuard('units')],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/all-units/unit-review/components/unit-services-review/unit-services-review.component'
                  ).then((m) => m.UnitServicesReviewComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.unitReview.servicesView.pageTitle',
                  recreateOnParamChange: true,
                  breadcrumbKey: 'd3.unitReview.reviewRequestsBC',
                  breadcrumbRoute: 'units',
                  showBack: true,
                },
              },
              {
                path: 'unit-review/:buildingId/:unitId/license',
                canActivate: [authGuard, pageAccessGuard('units')],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/all-units/unit-review/components/unit-license-review/unit-license-review.component'
                  ).then((m) => m.UnitLicenseReviewComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.unitReview.licenseView.pageTitle',
                  recreateOnParamChange: true,
                  breadcrumbKey: 'd3.unitReview.reviewRequestsBC',
                  breadcrumbRoute: 'units',
                  showBack: true,
                },
              },
              {
                path: 'unit-review/:buildingId/:unitId',
                canActivate: [authGuard, pageAccessGuard('units')],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/all-units/unit-review/unit-review.component'
                  ).then((m) => m.UnitReviewComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.unitReview.title',
                  recreateOnParamChange: true,
                  breadcrumbKey: 'd3.unitReview.reviewRequestsBC',
                  breadcrumbRoute: 'units',
                  showBack: true,
                },
              },
              {
                path: 'team-management',
                canActivate: [authGuard, pageAccessGuard('teamManagement')],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/team-management/team-management.component'
                  ).then((m) => m.TeamManagementComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.teamManagement.title',
                  breadcrumbKey: 'd3.header.platform',
                  showLive: true,
                  showDate: true
                },
              },
              {
                path: 'team-management/add',
                canActivate: [authGuard, pageFlagGuard('add-department'), pageAccessGuard('teamManagement'), pageActionGuard('departments.create')],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/team-management/components/add-department/add-department.component'
                  ).then((m) => m.AddDepartmentComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.teamManagement.addDept',
                  breadcrumbKey: 'd3.teamManagement.title',
                  breadcrumbRoute: 'team-management',
                  showBack: true
                },
              },
              {
                path: 'team-management/:id',
                canActivate: [authGuard, pageAccessGuard('teamManagement')],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/team-management/team-management.component'
                  ).then((m) => m.TeamManagementComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.teamManagement.title',
                  breadcrumbKey: 'd3.teamManagement.title',
                  breadcrumbRoute: 'team-management',
                  showLive: true,
                  showDate: true,
                  showBack: true
                },
              },
              {
                path: 'settlements',
                canActivate: [authGuard, pageFlagGuard('settlements'), pageAccessGuard('settlements')],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/settlements/settlements.component'
                  ).then((m) => m.SettlementsComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.settlements.title',
                  breadcrumbKey: 'd3.header.platform',
                  showLive: true,
                  showDate: true
                },
              },
              {
                // Merchant debts now live in a tab of Settlements; the old address
                // (and its ?accountId= filter) still opens that tab.
                path: 'settlement-debts',
                pathMatch: 'full',
                canActivate: [settlementDebtsRedirectGuard],
                children: [],
              },
              {
                path: 'demo-accounts',
                canActivate: [authGuard, pageFlagGuard('demo-accounts'), pageAccessGuard('demoAccounts')],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/demo-accounts/demo-accounts.component'
                  ).then((m) => m.DemoAccountsComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.demoAccounts.title',
                  breadcrumbKey: 'd3.header.platform',
                  showDate: true
                },
              },
              // These must stay above 'demo-accounts/:id', or "new" / "activation-requests" would be read as an id.
              ...['demo-accounts/activation-requests', 'demo-accounts/activation-requests/:requestId'].map(path => ({
                path,
                canActivate: [authGuard, pageFlagGuard('demo-accounts'), pageAccessGuard('demoAccounts')],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/demo-accounts/activation-requests/activation-requests.component'
                  ).then((m) => m.ActivationRequestsComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.demoAccounts.activation.title',
                  breadcrumbKey: 'd3.demoAccounts.title',
                  breadcrumbRoute: 'demo-accounts',
                  showDate: true
                },
              })),
              // TAS-4104: demo requests from ads, campaigns and results — also above 'demo-accounts/:id'.
              // DemoLeads.View opens them; DemoLeads.Manage creates / edits campaigns (and decides on the details page).
              ...['demo-accounts/leads', 'demo-accounts/leads/:leadId'].map(path => ({
                path,
                canActivate: [authGuard, pageFlagGuard('demo-leads'), permissionGuard(canViewDemoLeads)],
                loadComponent: path.endsWith(':leadId')
                  ? () => import(
                      './pages/dashboards/dashboard3/pages-d3/demo-accounts/demo-leads/demo-lead-details/demo-lead-details.component'
                    ).then((m) => m.DemoLeadDetailsComponent)
                  : () => import(
                      './pages/dashboards/dashboard3/pages-d3/demo-accounts/demo-leads/demo-leads-list/demo-leads-list.component'
                    ).then((m) => m.DemoLeadsListComponent),
                data: path.endsWith(':leadId')
                  ? {
                      header: 'page',
                      titleKey: 'd3.demoLeads.details.title',
                      breadcrumbKey: 'd3.demoLeads.list.title',
                      breadcrumbRoute: 'demo-accounts/leads',
                      breadcrumbKeepListQuery: true,
                      showBack: true,
                      recreateOnParamChange: true
                    }
                  : {
                      header: 'page',
                      titleKey: 'd3.demoLeads.list.title',
                      breadcrumbKey: 'd3.demoAccounts.title',
                      breadcrumbRoute: 'demo-accounts',
                      showDate: true
                    },
              })),
              {
                path: 'demo-accounts/campaigns',
                canActivate: [authGuard, pageFlagGuard('demo-leads'), permissionGuard(canViewDemoLeads)],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/demo-accounts/demo-leads/demo-campaigns-list/demo-campaigns-list.component'
                  ).then((m) => m.DemoCampaignsListComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.demoLeads.campaigns.title',
                  breadcrumbKey: 'd3.demoAccounts.title',
                  breadcrumbRoute: 'demo-accounts',
                  showDate: true
                },
              },
              ...['demo-accounts/campaigns/new', 'demo-accounts/campaigns/:campaignId/edit'].map(path => ({
                path,
                canActivate: [authGuard, pageFlagGuard('demo-leads'), permissionGuard(canManageDemoLeads)],
                canDeactivate: [unsavedChangesGuard],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/demo-accounts/demo-leads/demo-campaign-form/demo-campaign-form.component'
                  ).then((m) => m.DemoCampaignFormComponent),
                data: {
                  header: 'page',
                  titleKey: path.endsWith('/new') ? 'd3.demoLeads.campaigns.form.createTitle' : 'd3.demoLeads.campaigns.form.editTitle',
                  breadcrumbKey: 'd3.demoLeads.campaigns.title',
                  breadcrumbRoute: 'demo-accounts/campaigns',
                  showBack: true,
                  recreateOnParamChange: true
                },
              })),
              {
                path: 'demo-accounts/campaign-results',
                canActivate: [authGuard, pageFlagGuard('demo-leads'), permissionGuard(canViewDemoLeads)],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/demo-accounts/demo-leads/demo-campaign-results/demo-campaign-results.component'
                  ).then((m) => m.DemoCampaignResultsComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.demoLeads.results.title',
                  breadcrumbKey: 'd3.demoAccounts.title',
                  breadcrumbRoute: 'demo-accounts',
                  showDate: true
                },
              },
              // Demo sign-up links (MUL-0004) — also above 'demo-accounts/:id'.
              {
                path: 'demo-accounts/signup-links',
                canActivate: [authGuard, pageFlagGuard('demo-accounts'), pageAccessGuard('demoAccounts'), permissionGuard(canOpenDemoSignupLinks)],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/demo-accounts/demo-signup-links/signup-links-list/signup-links-list.component'
                  ).then((m) => m.SignupLinksListComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.demoAccounts.signupLinks.list.title',
                  breadcrumbKey: 'd3.demoAccounts.title',
                  breadcrumbRoute: 'demo-accounts',
                  showDate: true
                },
              },
              {
                path: 'demo-accounts/signup-links/new',
                canActivate: [authGuard, pageFlagGuard('demo-accounts'), pageAccessGuard('demoAccounts'), permissionGuard(canOpenDemoSignupLinks)],
                canDeactivate: [unsavedChangesGuard],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/demo-accounts/demo-signup-links/signup-links-create/signup-links-create.component'
                  ).then((m) => m.SignupLinksCreateComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.demoAccounts.signupLinks.create.title',
                  breadcrumbKey: 'd3.demoAccounts.signupLinks.list.title',
                  breadcrumbRoute: 'demo-accounts/signup-links',
                  showBack: true
                },
              },
              {
                path: 'demo-accounts/new',
                canActivate: [authGuard, pageFlagGuard('demo-accounts'), pageAccessGuard('demoAccounts'), permissionGuard(p => hasPermission(p, 'demoaccounts.manage'))],
                canDeactivate: [unsavedChangesGuard],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/demo-accounts/demo-account-create/demo-account-create.component'
                  ).then((m) => m.DemoAccountCreateComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.demoAccounts.create.title',
                  breadcrumbKey: 'd3.demoAccounts.title',
                  breadcrumbRoute: 'demo-accounts',
                  showBack: true
                },
              },
              {
                path: 'demo-accounts/:id/resend',
                canActivate: [authGuard, pageFlagGuard('demo-accounts'), pageAccessGuard('demoAccounts'), permissionGuard(p => hasPermission(p, 'demoaccounts.manage'))],
                canDeactivate: [unsavedChangesGuard],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/demo-accounts/demo-account-resend/demo-account-resend.component'
                  ).then((m) => m.DemoAccountResendComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.demoAccounts.dialogs.resend.title',
                  breadcrumbKey: 'd3.demoAccounts.title',
                  breadcrumbRoute: 'demo-accounts',
                  showBack: true,
                  recreateOnParamChange: true
                },
              },
              {
                path: 'demo-accounts/:id',
                canActivate: [authGuard, pageFlagGuard('demo-accounts'), pageAccessGuard('demoAccounts')],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/demo-accounts/demo-account-details/demo-account-details.component'
                  ).then((m) => m.DemoAccountDetailsComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.demoAccounts.detailsTitle',
                  breadcrumbKey: 'd3.demoAccounts.title',
                  breadcrumbRoute: 'demo-accounts',
                  breadcrumbKeepListQuery: true,
                  showBack: true,
                  recreateOnParamChange: true
                },
              },
              // Connected systems (LFEEN Connect) + calendar sync (TAS-2609). One sidebar item and one
              // permission (ConnectivityPartners.View / .Manage); fixed paths stay above ':id'.
              ...([
                ['connectivity-partners', 'partners', 'd3.connect.partners.title'],
                ['connectivity-partners/calendar-health', 'calendar-health', 'd3.connect.calendar.title'],
                ['connectivity-partners/channel-connections', 'channel-connections', 'd3.connect.connections.title'],
                ['connectivity-partners/channel-issues', 'channel-issues', 'd3.connect.issues.title'],
              ] as const).map(([path, page, titleKey]) => ({
                path,
                canActivate: [authGuard, pageFlagGuard('connectivity-partners'), pageAccessGuard('connectivityPartners')],
                loadComponent: () => loadConnectPage(page),
                data: {
                  header: 'page',
                  titleKey,
                  breadcrumbKey: path === 'connectivity-partners' ? 'd3.header.platform' : 'd3.connect.title',
                  ...(path === 'connectivity-partners' ? {} : { breadcrumbRoute: 'connectivity-partners' }),
                  showDate: true
                },
              })),
              ...(['connectivity-partners/new', 'connectivity-partners/:id/edit'].map(path => ({
                path,
                canActivate: [authGuard, pageFlagGuard('connectivity-partners'), pageAccessGuard('connectivityPartners'), permissionGuard(p => hasPermission(p, 'connectivitypartners.manage'))],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/connectivity-partners/partner-form/partner-form.component'
                  ).then((m) => m.PartnerFormComponent),
                data: {
                  header: 'page',
                  titleKey: path.endsWith('edit') ? 'd3.connect.form.editTitle' : 'd3.connect.form.createTitle',
                  breadcrumbKey: 'd3.connect.partners.title',
                  breadcrumbRoute: 'connectivity-partners',
                  showBack: true,
                  recreateOnParamChange: true
                },
              }))),
              {
                path: 'connectivity-partners/:id',
                canActivate: [authGuard, pageFlagGuard('connectivity-partners'), pageAccessGuard('connectivityPartners')],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/connectivity-partners/partner-details/partner-details.component'
                  ).then((m) => m.PartnerDetailsComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.connect.details.title',
                  breadcrumbKey: 'd3.connect.partners.title',
                  breadcrumbRoute: 'connectivity-partners',
                  showBack: true,
                  recreateOnParamChange: true
                },
              },
              {
                path: 'esim',
                canActivate: [authGuard, pageFlagGuard('esim'), pageAccessGuard('esim')],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/esim/esim.component'
                  ).then((m) => m.EsimComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.esim.title',
                  breadcrumbKey: 'd3.header.platform',
                  showDate: true
                },
              },
              {
                path: 'control-center',
                // authGuard first: it may refresh the token, which reloads the permissions.
                canActivate: [authGuard, pageFlagGuard('control-center'), appRuntimeViewGuard],
                // BUG-4245: unsaved maintenance / release / alert-threshold edits.
                canDeactivate: [unsavedChangesGuard],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/control-center/control-center.component'
                  ).then((m) => m.ControlCenterComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.controlCenter.title',
                  breadcrumbKey: 'd3.header.platform',
                  showLive: false,
                  showDate: false
                },
              },
              {
                // TAS-2999: all results of the header search. Every type is filtered by the
                // server (and the page) to what the admin may open, so no page guard here.
                path: 'search',
                canActivate: [authGuard],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/global-search/search-results.component'
                  ).then((m) => m.SearchResultsComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.globalSearch.pageTitle',
                  showDate: false
                },
              },
              {
                // TAS-2854: where guests search and find nothing. Needs SearchDemand.View.
                path: 'search-demand',
                // authGuard first: it may refresh the token, which reloads the permissions.
                canActivate: [authGuard, pageFlagGuard('search-demand'), pageAccessGuard('searchDemand')],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/search-demand/search-demand.component'
                  ).then((m) => m.SearchDemandComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.searchDemand.title',
                  breadcrumbKey: 'd3.header.platform',
                  showDate: false
                },
              },
              {
                // TAS-2944: API performance (TAS-2941). Needs Monitoring.View; when the backend's
                // Monitoring:Enabled flag is off the page itself shows "monitoring is off".
                path: 'monitoring',
                canActivate: [authGuard, pageFlagGuard('monitoring'), pageAccessGuard('monitoring')],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/monitoring/monitoring.component'
                  ).then((m) => m.MonitoringComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.monitoring.title',
                  breadcrumbKey: 'd3.header.platform',
                  showDate: false
                },
              },
              {
                // TAS-2929: turn the nine add-on features on / off for everyone.
                // FeatureSwitches.View to see them, FeatureSwitches.Manage to switch.
                path: 'feature-switches',
                canActivate: [authGuard, pageFlagGuard('feature-switches'), pageAccessGuard('featureSwitches')],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/feature-switches/feature-switches.component'
                  ).then((m) => m.FeatureSwitchesComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.featureSwitches.title',
                  breadcrumbKey: 'd3.header.platform',
                  showDate: false
                },
              },
              // TAS-3900: data integration. «طلبات نقل البيانات» (DataMigrations.View; .Manage for the steps):
              // the list, one request, and preparing its import in the host's name (no run, no guests' consent).
              {
                path: 'data-migration-requests',
                canActivate: [authGuard, pageFlagGuard('data-migration-requests'), pageAccessGuard('dataMigrations')],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/data-integration/migration-requests/migration-requests.component'
                  ).then((m) => m.MigrationRequestsComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.dataIntegration.requests.title',
                  breadcrumbKey: 'd3.header.platform',
                  showDate: false
                },
              },
              {
                path: 'data-migration-requests/:id',
                canActivate: [authGuard, pageFlagGuard('data-migration-requests'), pageAccessGuard('dataMigrations')],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/data-integration/migration-request-detail/migration-request-detail.component'
                  ).then((m) => m.MigrationRequestDetailComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.dataIntegration.detail.title',
                  breadcrumbKey: 'd3.dataIntegration.requests.title',
                  breadcrumbRoute: 'data-migration-requests',
                  showBack: true
                },
              },
              {
                path: 'data-migration-requests/:id/import',
                canActivate: [authGuard, pageFlagGuard('data-migration-requests'), pageAccessGuard('dataMigrations')],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/data-integration/migration-import/migration-import.component'
                  ).then((m) => m.MigrationImportComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.dataIntegration.import.title',
                  breadcrumbKey: 'd3.dataIntegration.requests.title',
                  breadcrumbRoute: 'data-migration-requests',
                  showBack: true
                },
              },
              // TAS-3900: «ربط الأعمدة المحفوظ» (DataImportProfiles.View; .Manage to promote / rename / switch off).
              {
                path: 'data-import-profiles',
                canActivate: [authGuard, pageFlagGuard('data-import-profiles'), pageAccessGuard('dataImportProfiles')],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/data-integration/import-profiles/import-profiles.component'
                  ).then((m) => m.ImportProfilesComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.dataIntegration.profiles.title',
                  breadcrumbKey: 'd3.header.platform',
                  showDate: false
                },
              },
              {
                path: 'data-import-profiles/:id',
                canActivate: [authGuard, pageFlagGuard('data-import-profiles'), pageAccessGuard('dataImportProfiles')],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/data-integration/import-profile-detail/import-profile-detail.component'
                  ).then((m) => m.ImportProfileDetailComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.dataIntegration.profiles.detailTitle',
                  breadcrumbKey: 'd3.dataIntegration.profiles.title',
                  breadcrumbRoute: 'data-import-profiles',
                  showBack: true
                },
              },
              // TAS-3055: Lfeen Payments (contract v1). LfeenPayments.View opens every screen; with the
              // backend's LfeenPayments:Enabled off the API answers 404 and the screens say so.
              {
                path: 'lfeen-payments',
                pathMatch: 'full',
                redirectTo: 'lfeen-payments/merchants',
              },
              {
                path: 'lfeen-payments/merchants',
                canActivate: [authGuard, pageFlagGuard('lfeen-payments'), pageAccessGuard('lfeenPayments')],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/lfeen-payments/merchants-list/merchants-list.component'
                  ).then((m) => m.LpMerchantsListComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.lfeenPayments.merchants.title',
                  breadcrumbKey: 'd3.lfeenPayments.title',
                  showDate: false
                },
              },
              {
                path: 'lfeen-payments/merchants/:merchantId',
                canActivate: [authGuard, pageFlagGuard('lfeen-payments'), pageAccessGuard('lfeenPayments')],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/lfeen-payments/merchant-details/merchant-details.component'
                  ).then((m) => m.LpMerchantDetailsComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.lfeenPayments.merchant.title',
                  breadcrumbKey: 'd3.lfeenPayments.merchants.title',
                  breadcrumbRoute: 'lfeen-payments/merchants',
                  showBack: true,
                  showDate: false,
                  recreateOnParamChange: true
                },
              },
              {
                path: 'lfeen-payments/clients',
                canActivate: [authGuard, pageFlagGuard('lfeen-payments'), pageAccessGuard('lfeenPayments')],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/lfeen-payments/clients-list/clients-list.component'
                  ).then((m) => m.LpClientsListComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.lfeenPayments.clients.title',
                  breadcrumbKey: 'd3.lfeenPayments.title',
                  showDate: false
                },
              },
              {
                path: 'lfeen-payments/clients/:clientId',
                canActivate: [authGuard, pageFlagGuard('lfeen-payments'), pageAccessGuard('lfeenPayments')],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/lfeen-payments/client-details/client-details.component'
                  ).then((m) => m.LpClientDetailsComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.lfeenPayments.clients.detailsTitle',
                  breadcrumbKey: 'd3.lfeenPayments.clients.title',
                  breadcrumbRoute: 'lfeen-payments/clients',
                  showBack: true,
                  showDate: false,
                  recreateOnParamChange: true
                },
              },
              {
                path: 'lfeen-payments/return-domains',
                canActivate: [authGuard, pageFlagGuard('lfeen-payments'), pageAccessGuard('lfeenPayments')],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/lfeen-payments/return-domains/return-domains.component'
                  ).then((m) => m.LpReturnDomainsComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.lfeenPayments.domains.title',
                  breadcrumbKey: 'd3.lfeenPayments.title',
                  showDate: false
                },
              },
              {
                path: 'lfeen-payments/reconciliation',
                canActivate: [authGuard, pageFlagGuard('lfeen-payments'), pageAccessGuard('lfeenPayments')],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/lfeen-payments/reconciliation/reconciliation.component'
                  ).then((m) => m.LpReconciliationComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.lfeenPayments.recon.title',
                  breadcrumbKey: 'd3.lfeenPayments.title',
                  showDate: false
                },
              },
              // TAS-3055 / contract v2 (TAS-3053): payment intents, refunds and events. LfeenPayments.View;
              // redelivering an event needs LfeenPayments.Operations (the button checks it).
              {
                path: 'lfeen-payments/payments',
                canActivate: [authGuard, pageFlagGuard('lfeen-payments'), pageAccessGuard('lfeenPayments')],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/lfeen-payments/payments-list/payments-list.component'
                  ).then((m) => m.LpPaymentsListComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.lfeenPayments.payments.title',
                  breadcrumbKey: 'd3.lfeenPayments.title',
                  showDate: false
                },
              },
              {
                path: 'lfeen-payments/payments/:intentId',
                canActivate: [authGuard, pageFlagGuard('lfeen-payments'), pageAccessGuard('lfeenPayments')],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/lfeen-payments/payment-details/payment-details.component'
                  ).then((m) => m.LpPaymentDetailsComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.lfeenPayments.payments.detailsTitle',
                  breadcrumbKey: 'd3.lfeenPayments.payments.title',
                  breadcrumbRoute: 'lfeen-payments/payments',
                  showBack: true,
                  showDate: false,
                  recreateOnParamChange: true
                },
              },
              {
                path: 'lfeen-payments/refunds',
                canActivate: [authGuard, pageFlagGuard('lfeen-payments'), pageAccessGuard('lfeenPayments')],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/lfeen-payments/refunds-list/refunds-list.component'
                  ).then((m) => m.LpRefundsListComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.lfeenPayments.refunds.title',
                  breadcrumbKey: 'd3.lfeenPayments.title',
                  showDate: false
                },
              },
              {
                path: 'lfeen-payments/events',
                canActivate: [authGuard, pageFlagGuard('lfeen-payments'), pageAccessGuard('lfeenPayments')],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/lfeen-payments/events-list/events-list.component'
                  ).then((m) => m.LpEventsListComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.lfeenPayments.events.title',
                  breadcrumbKey: 'd3.lfeenPayments.title',
                  showDate: false
                },
              },
              {
                path: 'ban-refunds',
                canActivate: [authGuard, pageAccessGuard('banRefunds')],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/ban-refunds/ban-refunds.component'
                  ).then((m) => m.BanRefundsComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.banRefunds.title',
                  breadcrumbKey: 'd3.header.platform',
                  showDate: true
                },
              },
              {
                path: 'cancellation-refunds',
                // authGuard first: it may refresh the token, which reloads the permissions.
                canActivate: [authGuard, cancellationRefundsViewGuard],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/cancellation-refunds/cancellation-refunds.component'
                  ).then((m) => m.CancellationRefundsComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.cancellationRefunds.title',
                  breadcrumbKey: 'd3.header.platform',
                  showDate: true
                },
              },
              {
                path: 'agreements',
                // authGuard first: it may refresh the token, which reloads the permissions.
                canActivate: [authGuard, agreementsViewGuard],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/agreements/agreements-list.component'
                  ).then((m) => m.AgreementsListComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.agreements.title',
                  breadcrumbKey: 'd3.header.platform',
                  showLive: false,
                  showDate: true
                },
              },
              {
                path: 'agreements/:id',
                canActivate: [authGuard, agreementsViewGuard],
                canDeactivate: [unsavedAgreementGuard],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/agreements/agreement-page.component'
                  ).then((m) => m.AgreementPageComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.agreements.title',
                  breadcrumbKey: 'd3.header.platform',
                  showLive: false,
                  showDate: true
                },
              },
              {
                path: 'account-management',
                canActivate: [authGuard, pageAccessGuard('accounts')],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/account-management/account-management.component'
                  ).then((m) => m.AccountManagementComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.accountManagement.title',
                  breadcrumbKey: 'd3.header.platform',
                  showLive: true,
                  showDate: true
                },
              },
              {
                path: 'account-management/review/:id',
                canActivate: [authGuard, pageAccessGuard('accounts')],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/account-management/components/review-account/review-account.component'
                  ).then((m) => m.ReviewAccountComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.accountManagement.reviewTitle',
                  breadcrumbKey: 'd3.accountManagement.title',
                  breadcrumbRoute: 'account-management',
                  showBack: true
                },
              },
              {
                // Opened from the "profile changes" tab of account management.
                path: 'account-management/profile-changes/:accountId',
                canActivate: [authGuard, pageFlagGuard('profile-changes'), pageAccessGuard('accounts')],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/profile-changes/profile-change-review/profile-change-review.component'
                  ).then((m) => m.ProfileChangeReviewComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.profileChanges.reviewTitle',
                  breadcrumbKey: 'd3.accountManagement.title',
                  breadcrumbRoute: 'account-management',
                  showBack: true
                },
              },
              {
                // TAS-2552: every warning / suspension / ban on every merchant (Accounts.View).
                path: 'merchant-sanctions',
                canActivate: [authGuard, pageFlagGuard('merchant-sanctions'), pageAccessGuard('merchantSanctions')],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/merchant-sanctions/merchant-sanctions.component'
                  ).then((m) => m.MerchantSanctionsComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.sanctions.log.merchantTitle',
                  breadcrumbKey: 'd3.header.platform',
                  showDate: true
                },
              },
              {
                // TAS-2552 phase 2: client (guest) list + the client actions log tab (Clients.View).
                path: 'clients',
                canActivate: [authGuard, pageFlagGuard('clients'), pageAccessGuard('clients')],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/clients/clients-list/clients-list.component'
                  ).then((m) => m.ClientsListComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.clients.title',
                  breadcrumbKey: 'd3.header.platform',
                  showDate: true
                },
              },
              {
                path: 'clients/:userId',
                canActivate: [authGuard, pageFlagGuard('clients'), pageAccessGuard('clients')],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/clients/client-details/client-details.component'
                  ).then((m) => m.ClientDetailsComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.clients.detailsTitle',
                  breadcrumbKey: 'd3.clients.title',
                  breadcrumbRoute: 'clients',
                  showBack: true
                },
              },
              {
                path: 'additional-conditions',
                canActivate: [authGuard, pageFlagGuard('additional-conditions'), pageAccessGuard('additionalConditions')],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/additional-conditions-pending/additional-conditions-pending.component'
                  ).then((m) => m.AdditionalConditionsPendingComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.additionalConditions.pendingTitle',
                  breadcrumbKey: 'd3.header.platform',
                  showDate: true
                },
              },
              {
                path: 'wallet-approvals',
                canActivate: [authGuard, pageFlagGuard('wallet-approvals'), pageAccessGuard('wallet'), permissionGuard(canOpenWalletApprovals)],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/wallet/wallet-approvals/wallet-approvals.component'
                  ).then((m) => m.WalletApprovalsComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.wallet.approvals.title',
                  breadcrumbKey: 'd3.header.platform',
                  showDate: true
                },
              },
              {
                path: 'wallet/:id',
                canActivate: [authGuard, pageFlagGuard('wallet'), pageAccessGuard('wallet')],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/wallet/wallet.component'
                  ).then((m) => m.WalletComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.wallet.title',
                  breadcrumbKey: 'd3.accountManagement.title',
                  breadcrumbRoute: 'account-management',
                  showBack: true
                },
              },
              {
                path: 'permissions/:id',
                canActivate: [authGuard, pageFlagGuard('permissions'), pageAccessGuard('permissions')],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/permissions/permissions.component'
                  ).then((m) => m.PermissionsComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.permissions.pageTitle',
                  breadcrumbKey: 'd3.teamManagement.title',
                  breadcrumbRoute: 'team-management/:id',
                  showBack: true
                },
              },
              {
                path: 'permissions/:id/add-role',
                canActivate: [authGuard, pageFlagGuard('permissions'), pageAccessGuard('permissions'), pageActionGuard(...ADD_ROLE_PERMISSIONS)],
                canDeactivate: [unsavedChangesGuard],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/permissions/add-role/add-role.component'
                  ).then((m) => m.AddRoleComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.addRolePage.title',
                  breadcrumbKey: 'd3.permissions.roleSettingsTitle',
                  breadcrumbRoute: 'permissions/:id',
                  showBack: true
                },
              },
              {
                path: 'permissions/:id/role/:roleId',
                canActivate: [authGuard, pageFlagGuard('permissions'), pageAccessGuard('permissions')],
                canDeactivate: [unsavedChangesGuard],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/permissions/role-permissions/role-permissions.component'
                  ).then((m) => m.RolePermissionsComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.permissions.roleSettingsTitle',
                  breadcrumbKey: 'd3.permissions.pageTitle',
                  breadcrumbRoute: 'permissions/:id',
                  showBack: true
                },
              },
              {
                path: 'roles',
                canActivate: [authGuard, pageAccessGuard('roles')],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/roles/roles.component'
                  ).then((m) => m.RolesComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.rolesPage.title',
                  breadcrumbKey: 'd3.header.platform',
                  showLive: true,
                  showDate: true
                },
              },
              // Permissions & permission-group management pages removed from routing —
              // permissions come ready from the backend and are not edited in the frontend.
              // Components kept on disk under pages-d3/all-permissions & pages-d3/permission-groups.
              {
                path: 'roles/add',
                canActivate: [authGuard, pageAccessGuard('roles'), pageActionGuard(...ADD_ROLE_PERMISSIONS)],
                canDeactivate: [unsavedChangesGuard],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/permissions/add-role/add-role.component'
                  ).then((m) => m.AddRoleComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.addRolePage.title',
                  breadcrumbKey: 'd3.rolesPage.title',
                  breadcrumbRoute: 'roles',
                  showBack: true
                },
              },
              {
                path: 'roles/:roleId',
                canActivate: [authGuard, pageAccessGuard('roles')],
                canDeactivate: [unsavedChangesGuard],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/permissions/role-permissions/role-permissions.component'
                  ).then((m) => m.RolePermissionsComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.permissions.roleSettingsTitle',
                  breadcrumbKey: 'd3.rolesPage.title',
                  breadcrumbRoute: 'roles',
                  showBack: true
                },
              },
              {
                // BUG-4497: the old assign page is gone (assigning happens in the complaints list
                // now). Old links open the ticket itself, so an unknown id shows "Ticket not found"
                // instead of the generic 404 page.
                path: 'complaints/:id/assign',
                redirectTo: 'complaints/:id',
              },
              {
                // A complaint against an employee (api/complaints) — not a ticket, so it
                // has its own page (BUG-2813). Read-only with Complaints.View; status,
                // investigator and notes need Complaints.Manage, checked on the page (BUG-4119).
                path: 'complaints/employee/:id',
                canActivate: [authGuard, pageAccessGuard('complaints')],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/complaint-management/components/employee-complaint-detail/employee-complaint-detail.component'
                  ).then((m) => m.EmployeeComplaintDetailComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.complaints.employeeDetail.title',
                  breadcrumbKey: 'd3.complaints.title',
                  breadcrumbRoute: 'complaints',
                  showBack: true,
                  showLive: false,
                  showDate: true,
                },
              },
              {
                path: 'complaints/:id',
                canActivate: [authGuard, pageAccessGuard('complaints')],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/complaint-management/components/host-complaint-detail/host-complaint-detail.component'
                  ).then((m) => m.HostComplaintDetailComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.complaints.title',
                  breadcrumbKey: 'd3.complaints.title',
                  breadcrumbRoute: 'complaints',
                  showBack: true,
                  showLive: false,
                  showDate: true,
                  // "Close & resolve" lives in the page itself, beside the ticket number.
                },
              },
              {
                path: 'complaints',
                canActivate: [authGuard, pageAccessGuard('complaints')],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/complaint-management/complaint-management.component'
                  ).then((m) => m.ComplaintManagementComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.complaints.title',
                  breadcrumbKey: 'd3.header.platform',
                  showLive: false,
                  showDate: true
                },
              },
              {
                path: 'bookings',
                canActivate: [authGuard, pageAccessGuard('bookings')],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/all-bookings/all-bookings.component'
                  ).then((m) => m.AllBookingsComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.bookings.title',
                  breadcrumbKey: 'd3.header.platform',
                  showLive: false,
                  showDate: true
                },
              },
              {
                path: 'contact-us',
                canActivate: [authGuard, pageAccessGuard('contactUs')],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/contact-us-management/contact-us-management.component'
                  ).then((m) => m.ContactUsManagementComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.contactUs.title',
                  breadcrumbKey: 'd3.header.platform',
                  showLive: false,
                  showDate: true
                },
              },
              {
                path: 'platform-offers',
                canActivate: [authGuard, pageAccessGuard('platformOffers')],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/platform-offers/platform-offers-list.component'
                  ).then((m) => m.PlatformOffersListComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.platformOffers.title',
                  breadcrumbKey: 'd3.header.platform',
                  showLive: false,
                  showDate: true
                },
              },
              {
                path: 'platform-offers/create',
                // BUG-4090: POST platform-offers needs PlatformOffers.Create, not just any offer permission.
                canActivate: [authGuard, pageAccessGuard('platformOffers'), permissionGuard(p => hasPermission(p, 'platformoffers.create'))],
                canDeactivate: [unsavedChangesGuard],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/platform-offers/platform-offer-form.component'
                  ).then((m) => m.PlatformOfferFormComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.platformOffers.form.createTitle',
                  breadcrumbKey: 'd3.platformOffers.title',
                  breadcrumbRoute: 'platform-offers',
                  showLive: false,
                  showDate: false,
                  showBack: true
                },
              },
              {
                path: 'platform-offers/:id',
                canActivate: [authGuard, pageAccessGuard('platformOffers')],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/platform-offers/platform-offer-detail.component'
                  ).then((m) => m.PlatformOfferDetailComponent),
                data: {
                  header: 'page',
                  // BUG-4391: its own title (was the list's, so the header read "Platform Offers › Platform Offers");
                  // the component replaces it with the offer's name once loaded.
                  titleKey: 'd3.platformOffers.detailTitle',
                  breadcrumbKey: 'd3.platformOffers.title',
                  breadcrumbRoute: 'platform-offers',
                  breadcrumbKeepListQuery: true,
                  showLive: false,
                  showDate: false,
                  showBack: true
                },
              },
              {
                path: 'platform-offers/:id/edit',
                // BUG-4090: PUT platform-offers/{id} needs PlatformOffers.Update.
                canActivate: [authGuard, pageAccessGuard('platformOffers'), permissionGuard(p => hasPermission(p, 'platformoffers.update'))],
                canDeactivate: [unsavedChangesGuard],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/platform-offers/platform-offer-form.component'
                  ).then((m) => m.PlatformOfferFormComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.platformOffers.form.editTitle',
                  breadcrumbKey: 'd3.platformOffers.title',
                  breadcrumbRoute: 'platform-offers',
                  showLive: false,
                  showDate: false,
                  showBack: true
                },
              },
              {
                path: 'client-faq',
                canActivate: [authGuard, pageAccessGuard('clientFaq')],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/faq-management/faq-management.component'
                  ).then((m) => m.FaqManagementComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.faq.title',
                  breadcrumbKey: 'd3.header.platform',
                  showLive: false,
                  showDate: true
                },
              },
              {
                // Service (worker) app FAQ — BUG-2453 / TAS-2317.
                // The service (worker) app FAQ is a tab of the FAQ page (TAS-2317); old links land on it.
                path: 'service-faq',
                // A string redirectTo drops its ?tab=service (BUG-3008), so a guard builds the UrlTree.
                pathMatch: 'full',
                canActivate: [serviceFaqRedirectGuard],
                children: [],
              },
              {
                path: 'call-scripts',
                canActivate: [authGuard, pageFlagGuard('call-scripts'), pageAccessGuard('callScripts')],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/call-scripts/call-scripts.component'
                  ).then((m) => m.CallScriptsComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.callScripts.title',
                  breadcrumbKey: 'd3.header.platform',
                  showLive: false,
                  showDate: true
                },
              },
              {
                path: 'subscriptions/management',
                canActivate: [authGuard, pageFlagGuard('subscriptions-management'), pageAccessGuard('subscriptions')],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/subscriptions/subscription-management/subscription-management.component'
                  ).then((m) => m.SubscriptionManagementComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.subscriptions.pageTitle',
                  breadcrumbKey: 'd3.header.platform',
                  showLive: false,
                  showDate: true
                },
              },
              {
                path: 'subscriptions/log',
                canActivate: [authGuard, pageAccessGuard('subscriptions')],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/subscriptions/subscription-log/subscription-log.component'
                  ).then((m) => m.SubscriptionLogComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.subscriptionLog.pageTitle',
                  breadcrumbKey: 'd3.header.platform',
                  showLive: false,
                  showDate: true
                },
              },
              {
                path: 'subscriptions/requests',
                canActivate: [authGuard, pageAccessGuard('subscriptions')],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/subscriptions/subscription-requests/subscription-requests.component'
                  ).then((m) => m.SubscriptionRequestsComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.subscriptionRequests.pageTitle',
                  breadcrumbKey: 'd3.header.platform',
                  showLive: false,
                  showDate: true
                },
              },
              {
                path: 'subscriptions/discount-codes',
                canActivate: [authGuard, pageAccessGuard('subscriptions')],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/subscriptions/subscription-discount-codes/subscription-discount-codes.component'
                  ).then((m) => m.SubscriptionDiscountCodesComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.discountCodes.pageTitle',
                  breadcrumbKey: 'd3.header.platform',
                  showLive: false,
                  showDate: true
                },
              },
              {
                path: 'subscriptions/settings',
                canActivate: [authGuard, pageAccessGuard('subscriptions')],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/subscriptions/subscription-settings/subscription-settings.component'
                  ).then((m) => m.SubscriptionSettingsComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.subscriptions.settings.pageTitle',
                  breadcrumbKey: 'd3.header.platform',
                  showLive: false,
                  showDate: false
                },
              },
              {
                path: 'subscriptions/settings/:id',
                canActivate: [authGuard, pageAccessGuard('subscriptions')],
                canDeactivate: [unsavedChangesGuard],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/subscriptions/subscription-service-settings/subscription-service-settings.component'
                  ).then((m) => m.SubscriptionServiceSettingsComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.subscriptions.serviceSettings.pageTitle',
                  breadcrumbKey: 'd3.subscriptions.settings.pageTitle',
                  breadcrumbRoute: 'subscriptions/settings',
                  showLive: false,
                  showDate: false,
                  showBack: true
                },
              },
              {
                path: 'settings',
                canActivate: [authGuard, pageFlagGuard('settings'), settingsViewGuard],
                canDeactivate: [unsavedChangesGuard],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/platform-settings/platform-settings.component'
                  ).then((m) => m.PlatformSettingsComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.settings.title',
                  breadcrumbKey: 'd3.header.platform',
                  showLive: false,
                  showDate: false
                },
              },
              {
                path: 'profile',
                canActivate: [authGuard],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/profile/profile.component'
                  ).then((m) => m.ProfileComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.profile.title',
                  breadcrumbKey: 'd3.header.platform',
                  showLive: false,
                  showDate: false
                },
              },
              {
                path: 'notifications',
                canActivate: [authGuard, pageFlagGuard('notifications')],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/notifications/notifications.component'
                  ).then((m) => m.NotificationsComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.notifications.pageTitle',
                  breadcrumbKey: 'd3.header.platform',
                  showLive: false,
                  showDate: false,
                  showBack: true,
                },
              },
              {
                // Lfeen Ride: its pages are registered in apps/ride/ride.routes.ts.
                path: 'ride',
                canActivate: [authGuard, pageFlagGuard('ride'), ridePlatformGuard],
                loadChildren: () =>
                  import(
                    './pages/dashboards/dashboard3/apps/ride/ride.routes'
                  ).then((m) => m.RIDE_ROUTES),
              },
              {
                // Where permission guards send an admin who may not open a page (BUG-2496).
                path: 'no-access',
                canActivate: [authGuard],
                loadComponent: () =>
                  import(
                    './pages/dashboards/dashboard3/pages-d3/no-access/no-access.component'
                  ).then((m) => m.NoAccessComponent),
                data: {
                  header: 'page',
                  titleKey: 'd3.noAccess.pageTitle',
                  breadcrumbKey: 'd3.header.platform',
                  showLive: false,
                  showDate: false,
                },
              },
            ],
          },
          {
            path: 'authentication/error',
            loadComponent: () =>
              import('./pages/authentication/error/error.component').then(
                (m) => m.AppErrorComponent
              ),
          },
        ],
      },
      {
        path: '**',
        redirectTo: 'authentication/error',
      },
    ],
  },
  {
    path: '**',
    redirectTo: '',
  },
];

/** The four tab screens of "Connected systems" — static imports, so each stays its own lazy chunk. */
function loadConnectPage(page: 'partners' | 'calendar-health' | 'channel-connections' | 'channel-issues') {
  switch (page) {
    case 'calendar-health':
      return import('./pages/dashboards/dashboard3/pages-d3/connectivity-partners/calendar-health/calendar-health.component')
        .then(m => m.CalendarHealthComponent);
    case 'channel-connections':
      return import('./pages/dashboards/dashboard3/pages-d3/connectivity-partners/channel-connections/channel-connections.component')
        .then(m => m.ChannelConnectionsComponent);
    case 'channel-issues':
      return import('./pages/dashboards/dashboard3/pages-d3/connectivity-partners/channel-issues/channel-issues.component')
        .then(m => m.ChannelIssuesComponent);
    default:
      return import('./pages/dashboards/dashboard3/pages-d3/connectivity-partners/partners-list/partners-list.component')
        .then(m => m.PartnersListComponent);
  }
}
