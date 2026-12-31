import { ChangeDetectorRef, Component, DestroyRef, ElementRef, HostListener, OnDestroy, OnInit, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { Subscription } from 'rxjs';
import { DashboardLoadingComponent } from 'src/app/components/dashboard3/dashboard-loading/dashboard-loading.component';
import { ReviewEmptyStateComponent } from 'src/app/components/dashboard3/review-empty-state/review-empty-state.component';
import { AppPluralPipe } from 'src/app/pipes/app-plural.pipe';
import { formatAppAmount, formatAppNumber } from 'src/app/utils/locale-format.util';
import { LfeenPaymentsService } from '../../../services/lfeen-payments.service';
import { LoginService } from '../../../services/login/login.service';
import { PageTitleOverrideService } from '../../../services/page-title-override.service';
import { isForbiddenError, transportErrorMessage } from '../../../utils/transport-error.util';
import { isGuid } from '../../../utils/guid-param.util';
import { LpConfirmDialogComponent } from '../lp-confirm-dialog/lp-confirm-dialog.component';
import { LpMerchantStatusDialogComponent } from '../merchant-status-dialog/merchant-status-dialog.component';
import { LpDocumentViewerComponent } from '../document-viewer/document-viewer.component';
import { LpRiyalComponent } from '../lp-riyal/lp-riyal.component';
import {
  CAPABILITIES, CAPABILITY_STATES, CapabilitiesRequest, CapabilityKey, CapabilityState, DocTile, LFEEN_PAY_ERRORS, LIMIT_MAX_HALALAS,
  LIMIT_MIN_HALALAS, LfeenAbilities, LimitsRequest,
  MerchantDocument, MerchantJourney, MerchantStatus, PayClient, PayMerchant, docTileHintKey, documentTypeKey, halalasToRiyals, isCapabilityState,
  isLimitInRange, isModuleOff, isUncertainWrite, lfeenAbilities, looksLikeMerchant, lpDate, lpErrorCode, lpErrorKey, lpRiyals, merchantDocTiles,
  merchantJourney, merchantName, riyalsToHalalas, secretState, shortKey,
} from '../lfeen-payments.model';
import { CopyService } from '../../../services/copy.service';
import { lpFocusAfterRender } from '../lp-focus';
import { RovingFocusDirective } from '../../../directives/roving-focus.directive';

type LoadState = 'loaded' | 'notFound' | 'error' | 'forbidden' | 'off';

/** Words that open many merchant names and so tell nobody apart in the avatar. */
const GENERIC_NAME_WORDS = new Set([
  'متجر', 'مطعم', 'مقهى', 'كافيه', 'مخبز', 'محل', 'محلات', 'شركة', 'مؤسسة', 'مجموعة', 'صيدلية', 'سوبرماركت', 'بقالة', 'معرض', 'مركز',
  'al', 'the', 'store', 'shop', 'restaurant', 'cafe', 'café', 'bakery', 'company', 'co', 'est',
]);

/**
 * TAS-3055 — one merchant (contract §4.2–4.7). A grey header carries who the merchant is and
 * the activation journey (registered → documents uploaded → reviewed → activated, or activated
 * despite missing documents); the cards below hold the documents (view, accept, reject with a
 * reason), payment methods, bank account, identity, contact, amount limits, the connected
 * system and return domains. Writes need LfeenPayments.Merchants.Manage.
 */
@Component({
  selector: 'app-lp-merchant-details',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, MatTooltipModule, TablerIconsModule, TranslateModule, DashboardLoadingComponent,
    ReviewEmptyStateComponent, LpConfirmDialogComponent, LpMerchantStatusDialogComponent, LpDocumentViewerComponent, LpRiyalComponent,
    AppPluralPipe, RovingFocusDirective],
  templateUrl: './merchant-details.component.html',
  styleUrl: './merchant-details.component.scss',
})
export class LpMerchantDetailsComponent implements OnInit, OnDestroy {
  private readonly copier = inject(CopyService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private service = inject(LfeenPaymentsService);
  private translate = inject(TranslateService);
  private login = inject(LoginService);
  private pageTitle = inject(PageTitleOverrideService);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  private destroyRef = inject(DestroyRef);
  private cdr = inject(ChangeDetectorRef);

  readonly capabilities = CAPABILITIES;
  readonly capabilityStates = CAPABILITY_STATES;

  merchantId: string | null = null;
  merchant: PayMerchant | null = null;
  tiles: DocTile[] = [];
  journey: MerchantJourney | null = null;
  system: PayClient | null = null;
  loading = true;
  loadState: LoadState = 'loaded';
  private loadSub?: Subscription;

  // Payment methods draft
  capDraft: Record<CapabilityKey, CapabilityState | ''> = { card: '', mada: '', applePay: '' };
  capMenu: CapabilityKey | null = null;
  capSaving = false;
  capError: string | null = null;
  capSaved = false;

  // Limits (riyals as typed)
  limitsEditing = false;
  maxAmountText = '';
  maxAmountLinkText = '';
  limitsSaving = false;
  limitsError: string | null = null;
  limitsSaved = false;
  private destroyed = false;

  // Documents
  viewing: MerchantDocument | null = null;
  rejecting: MerchantDocument | null = null;
  rejectBusy = false;
  rejectError: string | null = null;
  acceptingId: string | null = null;
  docError: { id: string; text: string } | null = null;

  // Status
  statusOpen = false;
  statusPreset: MerchantStatus | null = null;
  notice: string | null = null;

  copied: string | null = null;
  private copiedTimer?: ReturnType<typeof setTimeout>;
  private noticeTimer?: ReturnType<typeof setTimeout>;

  ngOnInit(): void {
    this.route.paramMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(p => {
      this.merchantId = p.get('merchantId');
      this.merchant = null;
      this.load();
    });
    this.translate.onLangChange.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => this.updateTitle());
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    this.loadSub?.unsubscribe();
    clearTimeout(this.copiedTimer);
    clearTimeout(this.noticeTimer);
    this.pageTitle.clear();
  }

  get lang(): string {
    return this.translate.currentLang || 'ar';
  }

  get dir(): 'rtl' | 'ltr' {
    return this.lang === 'en' ? 'ltr' : 'rtl';
  }

  get can(): LfeenAbilities {
    return lfeenAbilities(this.login.permissions());
  }

  get name(): string {
    return merchantName(this.merchant, this.lang) || '—';
  }

  /** The other language's name, under the main one. */
  get altName(): string {
    const m = this.merchant;
    if (!m) return '';
    const alt = (this.lang === 'en' ? m.displayNameAr : m.displayNameEn)?.trim() ?? '';
    return alt && alt !== this.name ? alt : '';
  }

  get initial(): string {
    const words = this.name.trim().split(/\s+/).filter(Boolean);
    const word = words.find(w => !GENERIC_NAME_WORDS.has(w.toLowerCase())) ?? words[0] ?? '';
    const bare = word.replace(/^ال(?=\S{2,})/, '').replace(/^al-(?=\S{2,})/i, '');
    return bare ? bare.charAt(0).toUpperCase() : '؟';
  }

  load(): void {
    if (!this.merchantId) return;
    this.loadSub?.unsubscribe();
    // BUG-5323: the Admin API route only takes a GUID, so any other id (the publicId mer_…, abc)
    // gets a bare 404 that reads as "module off". No such merchant can exist — say so, send nothing.
    if (!isGuid(this.merchantId)) {
      this.loading = false;
      this.loadState = 'notFound';
      return;
    }
    this.loading = true;
    const id = this.merchantId;
    this.loadSub = this.service.merchant(id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: m => {
        this.loading = false;
        this.loadState = 'loaded';
        this.apply(m);
      },
      error: err => {
        this.loading = false;
        if (this.merchant) return; // a refresh failing keeps what is on screen
        this.loadState = isModuleOff(err) ? 'off'
          : isForbiddenError(err) ? 'forbidden'
          : err?.status === 404 || err?.status === 400 ? 'notFound'
          : 'error';
      },
    });
  }

  /** Puts a fresh merchant on screen and resets the drafts to it. */
  private apply(m: PayMerchant): void {
    const systemChanged = m.clientKey !== this.merchant?.clientKey || !this.system;
    this.merchant = m;
    this.tiles = merchantDocTiles(m);
    this.journey = merchantJourney(m);
    this.resetCapabilities();
    this.resetLimits();
    this.updateTitle();
    if (systemChanged) this.loadSystem(m.clientKey);
  }

  private loadSystem(clientKey: string | null | undefined): void {
    this.system = null;
    if (!clientKey) return;
    this.service.client(clientKey).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: c => (this.system = c ?? null),
      error: () => { /* the short id is shown instead */ },
    });
  }

  private updateTitle(): void {
    if (this.merchant) this.pageTitle.set(merchantName(this.merchant, this.lang));
  }

  /** Writes that may not answer a merchant: use it when they do, reload otherwise. */
  private afterWrite(reply: unknown): void {
    if (looksLikeMerchant(reply)) this.apply(reply);
    else this.load();
  }

  backToList(): void {
    this.router.navigate([this.lang, 'd3', 'lfeen-payments', 'merchants']);
  }

  // ===== Display =====

  get systemName(): string {
    return this.system?.name?.trim() || shortKey(this.merchant?.clientKey);
  }

  get systemKeys(): number {
    return (this.system?.secrets ?? []).filter(s => ['active', 'expiring'].includes(secretState(s))).length;
  }

  get systemLastUsed(): string | null {
    const times = (this.system?.secrets ?? []).map(s => s.lastUsedAtUtc).filter((t): t is string => !!t).sort();
    return times.length ? times[times.length - 1] : null;
  }

  get maskedClientId(): string {
    const id = this.system?.clientId ?? '';
    return id.length > 18 ? `${id.slice(0, 13)}…${id.slice(-6)}` : id;
  }

  statusTone(s: string | null | undefined): string {
    return s === 'active' ? 'is-ok' : s === 'pending_review' ? 'is-warn' : s === 'restricted' ? 'is-info' : s === 'suspended' ? 'is-bad' : '';
  }

  capTone(s: string | null | undefined): string {
    return s === 'active' ? 'is-ok' : s === 'inactive' ? 'is-bad' : 'is-warn';
  }

  docLabel(type: string): string {
    const key = documentTypeKey(type);
    return key ? this.translate.instant(key) : type;
  }

  tileHint(t: DocTile): string {
    return docTileHintKey(t);
  }

  /** Names of the documents not accepted yet, joined for a sentence. */
  get missingNames(): string {
    return (this.merchant?.missingAcceptedDocuments ?? []).map(t => this.docLabel(t)).join(this.lang === 'en' ? ', ' : ' و');
  }

  get requiredTiles(): number {
    return this.tiles.filter(t => t.required).length;
  }

  get acceptedTiles(): number {
    return this.journey?.review.accepted ?? 0;
  }

  get activeMethods(): number {
    return CAPABILITIES.filter(k => this.merchant?.[k] === 'active').length;
  }

  date(v: string | null | undefined, withTime = false): string {
    return lpDate(v, this.lang, withTime);
  }

  riyals(h: number | null | undefined): string {
    return lpRiyals(h, this.lang);
  }

  num(n: number): string {
    return formatAppNumber(n, this.lang);
  }

  size(bytes: number | null | undefined): string {
    if (!bytes && bytes !== 0) return '';
    const kb = bytes / 1024;
    const n = kb >= 1024
      ? formatAppNumber(kb / 1024, this.lang, { maximumFractionDigits: 1 })
      : formatAppNumber(Math.max(1, Math.round(kb)), this.lang);
    return this.translate.instant(kb >= 1024 ? 'd3.lfeenPayments.documents.mb' : 'd3.lfeenPayments.documents.kb', { n });
  }

  isPdf(doc: MerchantDocument | null): boolean {
    return !!doc?.contentType?.toLowerCase().includes('pdf');
  }

  /** The card button on the pay page shows when card OR mada is on (contract §4.4). */
  get cardButtonShown(): boolean {
    return this.capDraft.card === 'active' || this.capDraft.mada === 'active';
  }

  copy(value: string | null | undefined, which: string): void {
    if (!this.copier.copy(value)) return;
    this.copied = which;
    clearTimeout(this.copiedTimer);
    this.copiedTimer = setTimeout(() => (this.copied = null), 1500);
  }

  private flash(key: string): void {
    this.notice = this.translate.instant(key);
    clearTimeout(this.noticeTimer);
    this.noticeTimer = setTimeout(() => (this.notice = null), 4000);
  }

  private message(err: unknown, context: 'merchant' | 'document' = 'merchant'): string {
    if (isUncertainWrite(err)) return this.translate.instant('d3.lfeenPayments.errors.uncertain');
    const key = lpErrorKey(err, context);
    if (key) return this.translate.instant(key);
    return transportErrorMessage(err, this.translate) ?? this.translate.instant('d3.lfeenPayments.errors.generic');
  }

  // ===== Status =====

  openStatus(preset: MerchantStatus | null = null): void {
    this.statusPreset = preset;
    this.statusOpen = true;
  }

  onStatusSaved(reply: unknown): void {
    this.statusOpen = false;
    this.afterWrite(reply);
    this.flash('d3.lfeenPayments.status.saved');
  }

  /**
   * BUG-4112 — focus `selector` once this view has rendered. Focus still inside `withinSelector`
   * (default: the target's card) may be moved; focus the admin put elsewhere is left alone.
   */
  private focusAfterRender(selector: string, withinSelector?: string): void {
    const root = this.host.nativeElement;
    lpFocusAfterRender({
      cdr: this.cdr,
      alive: () => !this.destroyed,
      target: () => root.querySelector<HTMLElement>(selector),
      within: () => (withinSelector ? root.querySelector(withinSelector) : root.querySelector(selector)?.closest('section')),
    });
  }

  // ===== Documents =====

  /**
   * «قبول» stays focusable while the call runs (aria-disabled, guarded here), so focus isn't lost.
   * Accepted: the row's buttons go away, so focus goes to the success notice. Failed: back on «قبول».
   */
  accept(doc: MerchantDocument): void {
    if (this.acceptingId || !this.can.manageMerchants) return;
    this.acceptingId = doc.id;
    this.docError = null;
    this.service.reviewDocument(doc.id, true).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: m => {
        this.acceptingId = null;
        this.afterWrite(m);
        this.flash('d3.lfeenPayments.documents.accepted');
        this.focusAfterRender('[data-notice]', '[data-docs]');
      },
      error: err => {
        this.acceptingId = null;
        this.docError = { id: doc.id, text: this.message(err, 'document') };
        this.focusAfterRender(`[data-accept="${CSS.escape(doc.id)}"]`, '[data-docs]');
      },
    });
  }

  openReject(doc: MerchantDocument): void {
    this.rejecting = doc;
    this.rejectError = null;
  }

  confirmReject(reason: string | null): void {
    const doc = this.rejecting;
    if (!doc || !reason || this.rejectBusy) return;
    this.rejectBusy = true;
    this.rejectError = null;
    this.service.reviewDocument(doc.id, false, reason).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: m => {
        this.rejectBusy = false;
        this.rejecting = null;
        this.afterWrite(m);
        this.flash('d3.lfeenPayments.documents.rejected');
      },
      error: err => {
        this.rejectBusy = false;
        this.rejectError = this.message(err, 'document');
      },
    });
  }

  // ===== Payment methods =====

  resetCapabilities(): void {
    const m = this.merchant;
    const pick = (v: unknown): CapabilityState | '' => (isCapabilityState(v) ? v : '');
    this.capDraft = { card: pick(m?.card), mada: pick(m?.mada), applePay: pick(m?.applePay) };
    this.capError = null;
    this.capMenu = null;
  }

  toggleCapMenu(key: CapabilityKey): void {
    if (!this.can.manageMerchants || this.capSaving) return;
    this.capMenu = this.capMenu === key ? null : key;
  }

  setCap(key: CapabilityKey, value: CapabilityState): void {
    if (!this.can.manageMerchants || this.capSaving) return;
    this.capDraft = { ...this.capDraft, [key]: value };
    this.capMenu = null;
    this.capSaved = false;
  }

  /** Only the methods that changed are sent (contract: a field left out stays). */
  get capChanges(): CapabilitiesRequest {
    const out: CapabilitiesRequest = {};
    for (const k of CAPABILITIES) {
      const v = this.capDraft[k];
      if (v && v !== this.merchant?.[k]) out[k] = v;
    }
    return out;
  }

  get capDirty(): boolean {
    return Object.keys(this.capChanges).length > 0;
  }

  saveCapabilities(): void {
    if (!this.merchant || !this.capDirty || this.capSaving) return;
    this.capSaving = true;
    this.capError = null;
    this.service.setCapabilities(this.merchant.id, this.capChanges).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: reply => {
        this.capSaving = false;
        this.capSaved = true;
        this.afterWrite(reply);
      },
      error: err => {
        this.capSaving = false;
        this.capError = this.message(err);
      },
    });
  }

  @HostListener('document:click', ['$event'])
  onDocClick(e: MouseEvent): void {
    if (!this.capMenu) return;
    const open = this.host.nativeElement.querySelector('.dt-cap.is-open');
    if (open && !open.contains(e.target as Node)) this.capMenu = null;
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    this.capMenu = null;
  }

  // ===== Limits =====

  resetLimits(): void {
    const fmt = (h: number | null | undefined) => {
      const r = halalasToRiyals(h);
      return r == null ? '' : String(r);
    };
    this.maxAmountText = fmt(this.merchant?.maxAmount);
    this.maxAmountLinkText = fmt(this.merchant?.maxAmountLink);
    this.limitsError = null;
  }

  /** "Edit limits" leaves the DOM as the form opens, so focus goes to the form's first field (BUG-4112). */
  editLimits(): void {
    this.resetLimits();
    this.limitsSaved = false;
    this.limitsEditing = true;
    this.focusAfterRender('[data-limits-first]');
  }

  cancelLimits(): void {
    if (this.limitsSaving) return;
    this.resetLimits();
    this.closeLimits();
  }

  /**
   * Leaves the form and puts focus back on "Edit limits" (the form's fields leave the DOM).
   * The app coalesces its renders, so a timer can fire before the button is back: render this
   * view now, then focus the button as it is in the DOM (same as app-chargeback-dialog, BUG-3640).
   * Focus is only moved when it was lost (on <body>) or is still inside the limits card, so a
   * click elsewhere while the save was on its way isn't undone.
   */
  private closeLimits(): void {
    this.limitsEditing = false;
    if (this.destroyed) return;
    this.cdr.detectChanges();
    Promise.resolve().then(() => {
      if (this.destroyed) return;
      const btn = this.host.nativeElement.querySelector<HTMLButtonElement>('[data-edit-limits]');
      if (!btn) return;
      const active = document.activeElement;
      const card = btn.closest('section');
      if (!active || active === document.body || card?.contains(active)) btn.focus();
    });
  }

  get maxAmountInvalid(): boolean {
    return this.limitInvalid(this.maxAmountText, this.merchant?.maxAmount);
  }

  get maxAmountLinkInvalid(): boolean {
    return this.limitInvalid(this.maxAmountLinkText, this.merchant?.maxAmountLink);
  }

  /**
   * A filled field is wrong when it isn't an amount, or when it is a new amount outside what the
   * API takes (1–1,000,000 riyals, BUG-3829). The merchant's current value is left alone even if
   * it is outside the range: it isn't sent (only changed fields are), so it can't be refused.
   */
  private limitInvalid(text: string, current: number | null | undefined): boolean {
    if (text.trim() === '') return false;
    const h = riyalsToHalalas(text);
    if (h == null) return true;
    return h !== current && !isLimitInRange(h);
  }

  /** The allowed range, for the messages: { min: "1", max: "1,000,000" } in the page's language. */
  get limitsRange(): { min: string; max: string } {
    return {
      min: formatAppAmount(halalasToRiyals(LIMIT_MIN_HALALAS), this.lang),
      max: formatAppAmount(halalasToRiyals(LIMIT_MAX_HALALAS), this.lang),
    };
  }

  /**
   * A limit the merchant already has can't be removed (the API only sets amounts), so
   * emptying its field is an error instead of being taken as "no change".
   */
  get maxAmountMissing(): boolean {
    return this.maxAmountText.trim() === '' && this.merchant?.maxAmount != null;
  }

  get maxAmountLinkMissing(): boolean {
    return this.maxAmountLinkText.trim() === '' && this.merchant?.maxAmountLink != null;
  }

  get limitsBlocked(): boolean {
    return this.maxAmountInvalid || this.maxAmountLinkInvalid || this.maxAmountMissing || this.maxAmountLinkMissing;
  }

  get limitsChanges(): LimitsRequest {
    const out: LimitsRequest = {};
    const a = riyalsToHalalas(this.maxAmountText);
    const b = riyalsToHalalas(this.maxAmountLinkText);
    if (a != null && a !== this.merchant?.maxAmount) out.maxAmount = a;
    if (b != null && b !== this.merchant?.maxAmountLink) out.maxAmountLink = b;
    return out;
  }

  get limitsDirty(): boolean {
    return Object.keys(this.limitsChanges).length > 0;
  }

  saveLimits(): void {
    if (!this.merchant || this.limitsSaving || this.limitsBlocked) return;
    if (!this.limitsDirty) {
      this.closeLimits();
      return;
    }
    this.limitsSaving = true;
    this.limitsError = null;
    this.service.setLimits(this.merchant.id, this.limitsChanges).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: reply => {
        this.limitsSaving = false;
        this.limitsSaved = true;
        this.afterWrite(reply); // the fresh merchant first, so the focused card isn't redrawn after
        this.closeLimits();
      },
      error: err => {
        this.limitsSaving = false;
        // The only thing PUT …/limits checks is the range, so its PAY_MERCHANT_INVALID says so
        // (if the API's range ever changes) instead of the generic "check the fields".
        this.limitsError = !isUncertainWrite(err) && lpErrorCode(err) === LFEEN_PAY_ERRORS.merchantInvalid
          ? this.translate.instant('d3.lfeenPayments.limits.rejected', this.limitsRange)
          : this.message(err);
      },
    });
  }
}
