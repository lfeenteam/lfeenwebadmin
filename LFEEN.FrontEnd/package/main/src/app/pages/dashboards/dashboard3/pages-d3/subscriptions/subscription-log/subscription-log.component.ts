import { Component, DestroyRef, OnInit, inject } from '@angular/core';
import { isForbiddenError } from '../../../utils/transport-error.util';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { Subscription, catchError, of } from 'rxjs';
import { MaterialModule } from 'src/app/material.module';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { DashboardEmptyComponent } from 'src/app/components/dashboard3/dashboard-empty/dashboard-empty.component';
import { DashboardLoadingComponent } from 'src/app/components/dashboard3/dashboard-loading/dashboard-loading.component';
import { formatApiDateLocal, parseApiUtc } from 'src/app/utils/date-format.util';
import { appLocale, formatAppNumber } from 'src/app/utils/locale-format.util';
import { getVisiblePages, getCompactVisiblePages, formatLocalizedNumber } from 'src/app/utils/pagination.util';
import { BreakpointObserver } from '@angular/cdk/layout';
import { SubscriptionsService } from '../../../services/subscriptions.service';
import { SubscriptionAuditLog, SubscriptionCatalogItem } from '../interfaces/subscription.model';
import { resolveSubscriptionError } from '../interfaces/subscription-error.util';
import { AppPluralPipe } from 'src/app/pipes/app-plural.pipe';

type ActionTone = 'add' | 'renew' | 'cancel' | 'neutral';

interface LogRow {
  id: number;
  merchantName: string;
  actionLabel: string;
  actionTone: ActionTone;
  serviceName: string;
  actorLabel: string;
  date: string;
  /** Shown on its own line under the date, so the column stays narrow. */
  time: string;
  /** The first few meaningful "Key=Value" pairs; empty when `details` is free text (see detailsText). */
  detailPairs: DetailPair[];
  /** The pairs beyond the first few, revealed in the row by the "+N" button (BUG-4356). */
  extraPairs: DetailPair[];
  /** How many more pairs exist beyond the ones shown. */
  detailsMore: number;
  detailsText: string;
  /** Who acted, for the actor chip (system / admin / merchant). */
  actorKind: string;
}

interface DetailPair {
  label: string;
  value: string;
  /** Set when the entry records a change ("Old->New"): the previous value. */
  from?: string;
  /** An amount in SAR — shown with the riyal mark. */
  money?: boolean;
}

/** Most pairs shown in a row before the rest collapses into "+N". */
const MAX_DETAILS = 5;
// Already shown in the row's own columns, so repeating them in the details is noise.
const HIDDEN_DETAIL_KEYS = new Set(['Key', 'NameAr', 'NameEn', 'ServiceKey']);
// Internal row ids (a feature, a period option it replaced…) mean nothing to an admin.
const ID_DETAIL_KEYS = new Set(['FeatureId', 'PeriodOptionId', 'SupersededPeriodOptionId']);
// On integration-field entries "Key" is the field's key (e.g. sender_name), not the service's.
const INTEGRATION_FIELD_ACTION = /^IntegrationField/;

// `details` on system-generated entries is a technical "Key=Value, Key=Value" string.
const DETAIL_PAIR = /^\s*([A-Za-z][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/;

// Values that are names, not amounts: a numeric discount code must stay as typed.
// A payment result code ("05") is an identifier too, not a number to re-format.
const TEXT_DETAIL_KEYS = new Set(['Code', 'Name', 'Note', 'Reason', 'Tier', 'Service', 'Action', 'Key', 'ResultCode', 'RefundError']);
// A refund error message is free text the backend always writes last; it can itself contain
// commas, "=" or "->", so everything after the key is kept as its value, untouched.
const TRAILING_TEXT_DETAIL = /(?:^|,)\s*(RefundError)\s*=([\s\S]*)$/;
const PLAIN_NUMBER = /^-?\d+(\.\d+)?$/;
// Keys whose values are SAR amounts.
const MONEY_DETAIL_KEYS = new Set(['Price', 'Setup', 'SetupFee', 'Discount', 'Total', 'Subtotal', 'Tax', 'Amount', 'Charged', 'Refunded', 'BalanceBefore']);

/**
 * Whole English sentences the backend still writes into `details` instead of an `actionKey`
 * (BUG-2406). Each maps to the same sentence id the structured field will use, so the
 * wording lives in the translation files either way. Unknown sentences are shown as sent.
 */
const DETAIL_SENTENCES: { pattern: RegExp; key: string; params?: (m: RegExpExecArray) => Record<string, string> }[] = [
  { pattern: /^Free service applied instantly\.?$/i, key: 'FreeServiceAppliedInstantly' },
  { pattern: /^Paid from merchant wallet; instant service activated\.?$/i, key: 'PaidFromWalletInstantActivated' },
  { pattern: /^Paid instant service activated on payment\.?$/i, key: 'PaidInstantActivatedOnPayment' },
  {
    pattern: /^PeriodOption '(.+)' \(Id=\d+\) deactivated\.?$/i,
    key: 'PeriodOptionDeactivated',
    params: m => ({ name: m[1].trim() }),
  },
];

const PAGE_SIZE = 20;

/** Platform-level changes (catalog / pricing edits) carry no merchant. */
const PLATFORM_ACCOUNT_ID = '00000000-0000-0000-0000-000000000000';

// Badge color per documented action value; anything unknown stays neutral.
const ACTION_TONES: Record<string, ActionTone> = {
  OrderSubmitted: 'add',
  OrderSucceeded: 'add',
  OrderFailed: 'cancel',
  OrderCancelled: 'cancel',
  CatalogServiceCreated: 'add',
  CatalogServiceUpdated: 'renew',
  PricingChanged: 'renew',
  TierCreated: 'add',
  DiscountCodeCreated: 'add',
  DiscountCodeRedeemed: 'renew',
  DiscountCodeDeactivated: 'cancel',
  DiscountCodeActivated: 'add',
  DiscountCodeDeleted: 'cancel',
  UsageChargeGenerated: 'neutral',
  TrialExpired: 'cancel',
};

@Component({
  selector: 'app-subscription-log',
  standalone: true,
  imports: [CommonModule, MaterialModule, TablerIconsModule, TranslateModule, DashboardEmptyComponent, DashboardLoadingComponent, AppPluralPipe],
  templateUrl: './subscription-log.component.html',
  styleUrls: ['./subscription-log.component.scss', './subscription-log-layout.scss']
})
export class SubscriptionLogComponent implements OnInit {
  private readonly destroyRef = inject(DestroyRef);
  private translate = inject(TranslateService);
  private toastr = inject(ToastrService);
  private subscriptionsService = inject(SubscriptionsService);
  private breakpoints = inject(BreakpointObserver);

  /** Phone width: the full 9-slot pager is wider than the card (BUG-2902). */
  private compactPager = false;

  isLoading = true;
  /** The log failed to load — shown as error + retry, not "no activity". */
  loadError = false;
  /** The failed load was a 403 — the inline error says "no permission" (BUG-2496). */
  loadForbidden = false;
  /** 'all' rather than null: mat-select renders a null value as an empty field. */
  serviceFilter: number | 'all' = 'all';
  currentPage = 1;
  totalPages = 1;
  totalCount = 0;

  entries: LogRow[] = [];
  services: SubscriptionCatalogItem[] = [];
  /**
   * Rows whose hidden details are shown. The extra pairs open in the row itself rather than a
   * hover tooltip, so keyboard and touch reach them and amounts keep the riyal mark (BUG-4356).
   */
  expandedRows = new Set<number>();

  private pageRequest?: Subscription;

  get currentLang(): string {
    return this.translate.currentLang || 'ar';
  }

  get selectedServiceLabel(): string {
    const s = this.services.find(x => x.id === this.serviceFilter);
    return s ? this.serviceName(s) : this.translate.instant('d3.subscriptionLog.filters.allServices');
  }

  fmt(value: number): string {
    return formatLocalizedNumber(value, this.currentLang);
  }

  serviceName(s: SubscriptionCatalogItem): string {
    return this.currentLang === 'en' ? s.nameEn : s.nameAr;
  }

  ngOnInit(): void {
    this.breakpoints.observe('(max-width: 576px)')
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(state => this.compactPager = state.matches);

    this.subscriptionsService.getCatalog()
      .pipe(catchError(() => of([] as SubscriptionCatalogItem[])), takeUntilDestroyed(this.destroyRef))
      .subscribe(catalog => {
        this.services = [...catalog].sort((a, b) => a.displayOrder - b.displayOrder);
      });
    this.loadPage();

    // Row labels are resolved once per load, and service names come back per
    // Accept-Language — refetch so a language switch doesn't leave the old one.
    this.translate.onLangChange
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.loadPage());
  }

  loadPage(): void {
    this.pageRequest?.unsubscribe();
    this.isLoading = true;
    this.loadError = false;
    this.loadForbidden = false;
    this.pageRequest = this.subscriptionsService.getActivityLog({
      subscriptionServiceId: this.serviceFilter === 'all' ? undefined : this.serviceFilter,
      pageNumber: this.currentPage,
      pageSize: PAGE_SIZE,
    }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: res => {
        this.expandedRows.clear();
        this.entries = (res.data ?? []).map(e => this.toRow(e));
        this.totalCount = res.totalCount ?? this.entries.length;
        this.totalPages = Math.max(1, res.totalPages ?? 1);
        this.isLoading = false;
      },
      error: err => {
        this.entries = [];
        this.totalCount = 0;
        this.totalPages = 1;
        this.isLoading = false;
        this.loadError = true;
        this.loadForbidden = isForbiddenError(err);
        // 403 is the only case a retry can't fix — say why; otherwise the inline error is enough.
        if (err?.status === 403) this.toastr.error(resolveSubscriptionError(err, this.translate));
      }
    });
  }

  private toRow(e: SubscriptionAuditLog): LogRow {
    const actor = this.labelFor('actor', e.actorType);
    const isPlatform = !e.accountId || e.accountId === PLATFORM_ACCOUNT_ID;
    return {
      id: e.id,
      merchantName: isPlatform ? this.translate.instant('d3.subscriptionLog.platform') : (e.merchantName?.trim() || '-'),
      actionLabel: this.labelFor('actions', e.action),
      actionTone: this.actionTone(e.action),
      serviceName: e.serviceName?.trim() || '-',
      actorLabel: actor,
      actorKind: (e.actorType ?? '').toLowerCase(),
      date: formatApiDateLocal(e.createdAt, this.currentLang) ?? '-',
      time: parseApiUtc(e.createdAt)?.toLocaleTimeString(appLocale(this.currentLang), { hour: 'numeric', minute: '2-digit' }) ?? '',
      ...this.rowDetails(e),
    };
  }

  // A structured sentence id wins; otherwise fall back to parsing the free-text `details`.
  private rowDetails(e: SubscriptionAuditLog): Pick<LogRow, 'detailPairs' | 'extraPairs' | 'detailsMore' | 'detailsText'> {
    const sentence = e.actionKey ? this.sentence(e.actionKey, e.params ?? {}) : null;
    if (sentence) return { detailPairs: [], extraPairs: [], detailsMore: 0, detailsText: sentence };
    return this.parseDetails(e.details);
  }

  /** The translated sentence for an id, or null when the id has no translation. */
  private sentence(id: string, params: Record<string, unknown>): string | null {
    const key = `d3.subscriptionLog.detailSentences.${id}`;
    const translated = this.translate.instant(key, params);
    return translated === key ? null : translated;
  }

  /** Translates a known English sentence from `details`; null when it isn't one of them. */
  private knownSentence(text: string): string | null {
    for (const rule of DETAIL_SENTENCES) {
      const m = rule.pattern.exec(text);
      if (m) return this.sentence(rule.key, rule.params?.(m) ?? {});
    }
    return null;
  }

  // Splits "Price=100, Setup=0" into labelled pairs. Anything that isn't entirely made of
  // Key=Value parts (an admin's note, a rejection reason) is kept as plain text.
  private parseDetails(raw: string | null): Pick<LogRow, 'detailPairs' | 'extraPairs' | 'detailsMore' | 'detailsText'> {
    const empty = { detailPairs: [], extraPairs: [], detailsMore: 0 };
    const text = raw?.trim() ?? '';
    if (!text) return { ...empty, detailsText: '—' };

    const sentence = this.knownSentence(text);
    if (sentence) return { ...empty, detailsText: sentence };

    const trailing = TRAILING_TEXT_DETAIL.exec(text);
    const head = trailing ? text.slice(0, trailing.index) : text;
    const matches = head.trim() ? head.split(',').map(part => DETAIL_PAIR.exec(part)) : [];
    if (matches.some(m => !m)) return { ...empty, detailsText: text };

    const isIntegrationField = matches.some(m => m![1] === 'Action' && INTEGRATION_FIELD_ACTION.test(m![2]));
    const pairs: DetailPair[] = [];
    for (const m of matches) {
      const key = m![1];
      const value = m![2];
      if (ID_DETAIL_KEYS.has(key)) continue;
      if (HIDDEN_DETAIL_KEYS.has(key) && !(key === 'Key' && isIntegrationField)) continue;
      // "Deactivated…=0" counters: nothing was closed, so there's nothing to report.
      if (key.startsWith('Deactivated') && value === '0') continue;

      // An edit is logged as "Old->New" for every field, including the ones that didn't change.
      const change = value.split('->');
      if (change.length === 2) {
        const [from, to] = change.map(v => v.trim());
        if (from === to) continue;
        pairs.push({
          label: this.detailLabel('detailKeys', key),
          from: this.detailValue(key, from),
          value: this.detailValue(key, to),
          money: MONEY_DETAIL_KEYS.has(key),
        });
        continue;
      }
      pairs.push({ label: this.detailLabel('detailKeys', key), value: this.detailValue(key, value), money: MONEY_DETAIL_KEYS.has(key) });
    }

    if (trailing) {
      pairs.push({ label: this.detailLabel('detailKeys', trailing[1]), value: trailing[2].trim() || '—' });
    }

    // Every field was unchanged or already shown elsewhere.
    if (!pairs.length) return { ...empty, detailsText: '—' };

    return {
      detailPairs: pairs.slice(0, MAX_DETAILS),
      extraPairs: pairs.slice(MAX_DETAILS),
      detailsMore: Math.max(0, pairs.length - MAX_DETAILS),
      detailsText: '',
    };
  }

  // The backend writes some amounts with the Arabic decimal mark ("80٫00") and others with a
  // dot ("80.00"); numbers are re-formatted for the page language so a column reads one way.
  private detailValue(key: string, raw: string): string {
    if (!raw) return '—';
    if (!TEXT_DETAIL_KEYS.has(key)) {
      const normalized = raw
        .replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660))
        .replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x06F0))
        .replace(/٫/g, '.')
        .replace(/٬/g, '');
      if (PLAIN_NUMBER.test(normalized)) {
        return formatAppNumber(Number(normalized), this.currentLang, { maximumFractionDigits: 2 });
      }
    }
    return this.detailLabel('detailValues', raw);
  }

  // Known keys/values get a translation; anything else is shown exactly as the backend sent it.
  // The backend isn't consistent about case ("True"/"true", "Standard"/"standard"), so a
  // miss is retried with a leading capital.
  private detailLabel(group: 'detailKeys' | 'detailValues', raw: string): string {
    const capitalized = raw.charAt(0).toUpperCase() + raw.slice(1);
    for (const candidate of capitalized === raw ? [raw] : [raw, capitalized]) {
      const key = `d3.subscriptionLog.${group}.${candidate}`;
      const translated = this.translate.instant(key);
      if (translated !== key) return translated;
    }
    return raw;
  }

  // action/actorType have no label fields — every documented value has a translation, and
  // anything new is shown as the raw value rather than a missing key.
  private labelFor(group: 'actions' | 'actor', raw: string | null): string {
    if (!raw) return '-';
    const key = `d3.subscriptionLog.${group}.${raw}`;
    const translated = this.translate.instant(key);
    return translated === key ? raw : translated;
  }

  // Only picks a badge color — the text always comes from the translation.
  private actionTone(action: string | null): ActionTone {
    return (action && ACTION_TONES[action]) || 'neutral';
  }

  get currentDir(): 'rtl' | 'ltr' {
    return this.currentLang === 'en' ? 'ltr' : 'rtl';
  }

  get visiblePages(): (number | '...')[] {
    return this.compactPager
      ? getCompactVisiblePages(this.currentPage, this.totalPages)
      : getVisiblePages(this.currentPage, this.totalPages);
  }

  // ── Layout helpers (display only) ──

  /** The page's entries grouped by day, keeping the server's order (newest first). */
  get dayGroups(): { date: string; items: LogRow[] }[] {
    const groups: { date: string; items: LogRow[] }[] = [];
    for (const e of this.entries) {
      const last = groups[groups.length - 1];
      if (last && last.date === e.date) last.items.push(e);
      else groups.push({ date: e.date, items: [e] });
    }
    return groups;
  }

  toggleDetails(id: number): void {
    if (this.expandedRows.has(id)) this.expandedRows.delete(id);
    else this.expandedRows.add(id);
  }

  toneIcon(tone: ActionTone): string {
    return tone === 'add' ? 'plus' : tone === 'renew' ? 'refresh' : tone === 'cancel' ? 'x' : 'coin';
  }

  get currencyIconSrc(): string {
    return this.currentLang === 'en' ? './assets/images/logos/saudi-riyal-en.svg' : './assets/images/logos/saudi-riyal.svg';
  }

  get currencyIconEn(): boolean {
    return this.currentLang === 'en';
  }

  onServiceFilterChange(value: number | 'all'): void {
    this.serviceFilter = value;
    this.currentPage = 1;
    this.loadPage();
  }

  changePage(page: number): void {
    if (page < 1 || page > this.totalPages || page === this.currentPage) return;
    this.currentPage = page;
    this.loadPage();
  }
}
