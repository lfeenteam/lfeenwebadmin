import { TranslateService } from '@ngx-translate/core';
import { Account } from '../../interfaces/account.model';
import { translatePlural } from 'src/app/pipes/app-plural.pipe';

/**
 * How an account reads on the page — shared by the card, the table and the side summary so all
 * three show the same label, colour and values. Rules moved unchanged from AccountCardComponent.
 */

export type AccountTone = 'ok' | 'warn' | 'bad' | 'mute';

/** BUG-3920: approved but disabled by the admins — not counted or shown as "Active". */
export function isDisabledApproved(account: Account): boolean {
  return account?.onboardingStatus === 'Approved' && account?.isDisabled === true;
}

export function accountStatusLabel(account: Account, translate: TranslateService): string {
  // A draft also carries onboardingStatus=PendingReview, so check the derived status first (BUG-2530)
  if (account?.status === 'incomplete') {
    return translate.instant('d3.accountManagement.card.statusIncomplete');
  }
  if (isDisabledApproved(account)) {
    return translate.instant('d3.accountManagement.card.statusDisabled');
  }
  const onboardingMap: Record<string, string> = {
    PendingReview: 'd3.accountManagement.card.statusPending',
    Approved:      'd3.accountManagement.card.statusActive',
    Rejected:      'd3.accountManagement.card.statusRejected',
  };
  const onboarding = account?.onboardingStatus;
  if (onboarding && onboardingMap[onboarding]) {
    return translate.instant(onboardingMap[onboarding]);
  }
  const fallbackMap: Record<string, string> = {
    active:       'd3.accountManagement.card.statusActive',
    under_review: 'd3.accountManagement.card.statusUnderReview',
    rejected:     'd3.accountManagement.card.statusRejected',
    suspended:    'd3.accountManagement.card.statusSuspended',
  };
  const key = fallbackMap[account?.status];
  return key ? translate.instant(key) : '';
}

/** Badge colour, following the same order as the label (draft → onboarding → status). */
export function accountTone(account: Account): AccountTone {
  if (account?.status === 'incomplete') return 'mute';
  if (isDisabledApproved(account)) return 'mute';
  switch (account?.onboardingStatus) {
    case 'PendingReview': return 'warn';
    case 'Approved':      return 'ok';
    case 'Rejected':      return 'bad';
  }
  switch (account?.status) {
    case 'active':       return 'ok';
    case 'under_review': return 'warn';
    case 'rejected':     return 'bad';
    default:             return 'mute';
  }
}

/** Individuals use a national ID; companies and sole proprietorships a commercial register. */
export function accountIdLabel(account: Account, translate: TranslateService): string {
  return translate.instant(account?.type === 'individual'
    ? 'd3.accountManagement.card.idFieldIndividual'
    : 'd3.accountManagement.card.idFieldCompany');
}

export function accountTypeLabel(account: Account, translate: TranslateService): string {
  const keyByType: Record<Account['type'], string> = {
    company:             'd3.accountManagement.card.actionCompany',
    sole_proprietorship: 'd3.accountManagement.card.actionSoleProprietorship',
    individual:          'd3.accountManagement.card.actionIndividual',
  };
  return translate.instant(keyByType[account?.type] ?? keyByType.individual);
}

/** Under review / incomplete accounts have no verified ID or properties yet: shown as "—". */
function isPending(account: Account): boolean {
  return account?.status === 'under_review' || account?.status === 'incomplete';
}

export function accountIdValue(account: Account): string {
  return isPending(account) ? '—' : (account?.idNumber || '—');
}

export function accountPropertiesValue(account: Account, translate: TranslateService): string {
  if (isPending(account) || account?.propertyCount == null) return '—';
  // Plural forms by count: "1 Property", "مبنيان", "5 مبانٍ" (BUG-3057)
  return translatePlural(translate, 'd3.accountManagement.card.propertiesCount', account.propertyCount);
}

export function accountInitials(account: Account): string {
  return account?.avatarInitials || (account?.name ?? '').trim().slice(0, 2) || '—';
}

/** Same URLs the card used. */
export function accountReviewLink(account: Account, currentUrl: string): string[] {
  const lang = currentUrl.split('/')[1] || 'ar';
  return [lang, 'd3', 'account-management', 'review', account.id];
}

export function accountWalletLink(account: Account, currentUrl: string): string[] {
  const lang = currentUrl.split('/')[1] || 'ar';
  return [lang, 'd3', 'wallet', account.id];
}
