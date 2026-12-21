import { Component, DestroyRef, ElementRef, HostListener, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { A11yModule } from '@angular/cdk/a11y';
import { DomSanitizer, SafeResourceUrl, SafeUrl } from '@angular/platform-browser';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { Observable, Subscription } from 'rxjs';
import { map } from 'rxjs/operators';
import { hasPermission } from 'src/app/guards/page-access';
import { LoginService } from '../../../../../services/login/login.service';
import {
  RIDE_CATEGORY_CARDS_MAX, RIDE_DOCUMENT_GROUPS, RIDE_REASON_MAX, RideDriverDetail, RideDriverDocument,
} from '../../../interfaces/ride-drivers.model';
import { RideVehicleCategory } from '../../../interfaces/ride-zones.model';
import { RIDE_DRIVERS_LOCAL_DATA, RideDriversApi, RideDriversQueue } from '../../../services/ride-drivers.service';
import { parseRideDriversError, readBlobError } from '../../../utils/ride-drivers-errors';
import { vehicleLabel } from '../../../utils/ride-drivers-normalize';

type PageStatus = 'loading' | 'ready' | 'unavailable' | 'forbidden' | 'notFound' | 'error';
export type ReasonAction = 'reject' | 'rejectDocument' | 'rejectRenewal' | 'suspend';
export type ConfirmAction = 'approve' | 'reinstate' | 'approveRenewal';

interface ReasonDialog { action: ReasonAction; type: string | null }
interface ConfirmDialog { action: ConfirmAction; type: string | null }

interface Viewer {
  type: string;
  source: 'document' | 'renewal';
  loading: boolean;
  error: string | null;
  kind: 'pdf' | 'image' | 'other';
  frameUrl: SafeResourceUrl | null;
  imageUrl: SafeUrl | null;
}

interface Success {
  key: string;
  params: Record<string, string>;
  next: string | null;
}

interface DocState { tone: 'is-ok' | 'is-warn' | 'is-bad' | ''; key: string; params: Record<string, string | number> }

/**
 * TAS-3518: one review page for a captain (replaces designs A-005…A-008, because the API decides
 * on the captain as a whole). Identity comes from Nafath (no ID image); documents are grouped
 * and open in a side viewer next to the data; the decision bar stays at the bottom. Decisions
 * need RideDrivers.Review; every reason is required (≤ 500). The server's message is shown as
 * is for refused steps (409 DRIVER_PROFILE_INVALID_TRANSITION).
 *
 * TAS-3536: the reviewer chooses the car's category in the vehicle card (active categories only;
 * cards up to RIDE_CATEGORY_CARDS_MAX, a drop-down beyond). The approval dialog only confirms:
 * approving without a category goes to the card instead.
 */
@Component({
  selector: 'app-ride-driver-review',
  standalone: true,
  imports: [A11yModule, TranslateModule, TablerIconsModule],
  templateUrl: './ride-driver-review.component.html',
  styleUrl: './ride-driver-review.component.scss',
})
export class RideDriverReviewComponent implements OnInit {
  private api = inject(RideDriversApi);
  private queue = inject(RideDriversQueue);
  private login = inject(LoginService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private translate = inject(TranslateService);
  private sanitizer = inject(DomSanitizer);
  private destroyRef = inject(DestroyRef);
  private host: ElementRef<HTMLElement> = inject(ElementRef);

  readonly reasonMax = RIDE_REASON_MAX;
  readonly localData = RIDE_DRIVERS_LOCAL_DATA;

  readonly driverId = signal('');
  readonly status = signal<PageStatus>('loading');
  readonly detail = signal<RideDriverDetail | null>(null);
  readonly viewer = signal<Viewer | null>(null);
  readonly reasonDialog = signal<ReasonDialog | null>(null);
  readonly confirmDialog = signal<ConfirmDialog | null>(null);
  readonly reasonText = signal('');
  readonly reasonError = signal<string | null>(null);
  readonly dialogError = signal<string | null>(null);
  readonly busy = signal(false);
  readonly success = signal<Success | null>(null);

  readonly canReview = computed(() => this.localData || hasPermission(this.login.permissions(), 'RideDrivers.Review'));
  readonly statusKey = computed(() => this.detail()?.statusKey ?? '');
  readonly canApprove = computed(() => this.canReview() && this.statusKey() === 'pending_review');
  readonly canReject = this.canApprove;
  readonly canSuspend = computed(() => this.canReview() && this.statusKey() === 'approved');
  readonly canReinstate = computed(() => this.canReview() && this.statusKey() === 'suspended');
  readonly hasDecisions = computed(() => this.canApprove() || this.canSuspend() || this.canReinstate());

  readonly vehicleText = computed(() => vehicleLabel(this.detail()?.vehicle ?? null));
  readonly expiredDocs = computed(() => (this.detail()?.documents ?? []).filter((d) => d.isExpired));
  readonly pendingRenewals = computed(() => (this.detail()?.documents ?? []).filter((d) => d.renewal?.status === 'pending'));

  // ── Vehicle category (TAS-3536) ──────────────────────────────────────────────
  /** All categories (inactive ones too, for names in the log); null until loaded or when the list failed. */
  readonly categories = signal<RideVehicleCategory[] | null>(null);
  readonly categoriesFailed = signal(false);
  /** The choosable ones, in the riders' order (sortOrder, then key). */
  readonly activeCategories = computed(() => (this.categories() ?? [])
    .filter((c) => c.isActive)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.key.localeCompare(b.key)));
  readonly categoryCards = computed(() => this.activeCategories().length <= RIDE_CATEGORY_CARDS_MAX);
  readonly categoryKey = computed(() => this.detail()?.vehicle?.categoryKey ?? null);
  /** Ride refuses an approval without a category only while one is active; unknown list = assume it does. */
  readonly categoryRequired = computed(() => this.categories() === null || this.activeCategories().length > 0);
  readonly categoryMissing = computed(() => !!this.detail()?.vehicle && !this.categoryKey() && this.categoryRequired());
  readonly canSetCategory = computed(() =>
    this.canReview() && !!this.detail()?.vehicle && this.statusKey() !== 'closed' && this.activeCategories().length > 0);
  readonly pickerOpen = signal(false);
  /** A missing category keeps the picker open (nothing to cancel back to); a set one opens it from "Change". */
  readonly pickerVisible = computed(() => this.canSetCategory() && (this.pickerOpen() || this.categoryMissing()));
  readonly pickedCategory = signal<string | null>(null);
  readonly categoryError = signal<string | null>(null);
  readonly categoryBusy = signal(false);
  /** The approve button was pressed without a category: the vehicle card is highlighted. */
  readonly categoryAttention = signal(false);

  readonly readiness = computed(() => {
    const steps = this.detail()?.steps ?? [];
    const done = steps.filter((s) => s.done && !s.problem).length;
    const problems = steps.filter((s) => s.problem).length;
    const expired = this.expiredDocs().length;
    const category = this.categoryMissing();
    return {
      done,
      total: steps.length,
      ready: this.statusKey() === 'pending_review' && done === steps.length && !problems && !expired && !category,
      expired,
      renewals: this.pendingRenewals().length,
      category,
    };
  });

  readonly groups = computed(() => {
    const docs = this.detail()?.documents ?? [];
    const known = new Set(RIDE_DOCUMENT_GROUPS.flatMap((g) => g.types));
    const out = RIDE_DOCUMENT_GROUPS.map((g) => ({
      key: g.key as string,
      docs: g.types.map((t) => docs.find((d) => d.type === t)).filter((d): d is RideDriverDocument => !!d),
    }));
    const other = docs.filter((d) => !known.has(d.type));
    if (other.length) out.push({ key: 'other', docs: other });
    return out.filter((g) => g.docs.length);
  });

  readonly neighbors = computed(() => this.queue.neighbors(this.driverId()));

  /** Every document in page order: the viewer's previous / next and its filmstrip. */
  readonly docOrder = computed(() => this.groups().flatMap((g) => g.docs));
  readonly viewerIndex = computed(() => {
    const v = this.viewer();
    return v ? this.docOrder().findIndex((d) => d.type === v.type) : -1;
  });

  readonly stepsOpen = signal(false);
  readonly stepProblems = computed(() => (this.detail()?.steps ?? []).filter((s) => s.problem));
  readonly initials = computed(() => initialsOf(this.detail()?.name ?? ''));

  /** The four review stages at the top: identity, vehicle, documents, decision. */
  readonly stages = computed(() => {
    const d = this.detail();
    const steps = d?.steps ?? [];
    const step = (key: string) => steps.find((s) => s.key === key);
    const clean = (key: string) => !!step(key)?.done && !step(key)?.problem;
    const identity = d?.isVerified === true || clean('identity');
    const vehicleData = step('vehicle') ? clean('vehicle') : !!d?.vehicle;
    const noCategory = vehicleData && this.categoryMissing();
    const vehicle = vehicleData && !noCategory;
    const docSteps = steps.filter((s) => s.key !== 'identity' && s.key !== 'vehicle');
    const docsDone = docSteps.filter((s) => s.done && !s.problem).length;
    const documents = !!docSteps.length && docsDone === docSteps.length && !this.expiredDocs().length;
    const status = d?.statusKey ?? '';
    const decided = status !== 'pending_review' && status !== 'onboarding';
    const t = (key: string, params?: object) => this.translate.instant(`d3.ride.drivers.stages.${key}`, params);
    return [
      { key: 'identity', done: identity, note: t(identity ? 'verified' : 'notVerified') },
      { key: 'vehicle', done: vehicle, note: t(vehicle ? 'complete' : noCategory ? 'noCategory' : 'missing') },
      { key: 'documents', done: documents, note: t('docs', { done: docsDone, total: docSteps.length }) },
      { key: 'decision', done: decided, note: decided ? this.statusLabel(status) : t('waiting') },
    ];
  });

  private loadSub: Subscription | null = null;
  private viewerSub: Subscription | null = null;
  private objectUrl: string | null = null;
  private readonly drafts = new Map<string, string>();
  private returnFocus: HTMLElement | null = null;

  constructor() {
    this.destroyRef.onDestroy(() => this.revoke());
  }

  ngOnInit(): void {
    this.loadCategories();
    this.route.paramMap
      .pipe(map((p) => p.get('driverId') ?? ''), takeUntilDestroyed(this.destroyRef))
      .subscribe((id) => {
        // The same component serves the previous / next captain: start clean.
        this.driverId.set(id);
        this.closeViewer();
        this.reasonDialog.set(null);
        this.confirmDialog.set(null);
        this.success.set(null);
        this.detail.set(null);
        this.resetCategory();
        this.load();
      });
  }

  /** The platform's categories, once per page (and again after a refused one). */
  loadCategories(): void {
    this.categoriesFailed.set(false);
    this.api.vehicleCategories().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (list) => this.categories.set(list),
      error: () => {
        this.categories.set(null);
        this.categoriesFailed.set(true);
      },
    });
  }

  load(silent = false): void {
    this.loadSub?.unsubscribe();
    if (!silent) this.status.set('loading');
    this.loadSub = this.api.get(this.driverId()).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (d) => {
        this.detail.set(d);
        this.status.set('ready');
        // The first document opens by itself, so the reviewer starts reading at once.
        if (!silent && !this.viewer()) {
          const first = this.docOrder()[0];
          if (first) this.openDocument(first);
        }
      },
      error: (err) => {
        const e = parseRideDriversError(err);
        if (silent && e.target === 'general') return; // keep what is on screen
        this.status.set(e.target === 'reason' || e.target === 'category' || e.target === 'general' ? 'error' : e.target);
      },
    });
  }

  backToList(): void {
    this.router.navigate(['..'], { relativeTo: this.route, queryParams: this.queue.listParams() });
  }

  goTo(driverId: string | null): void {
    if (driverId) this.router.navigate(['..', driverId], { relativeTo: this.route });
  }

  // ── Documents ────────────────────────────────────────────────────────────────

  canRejectDocument(doc: RideDriverDocument): boolean {
    const s = this.statusKey();
    return this.canReview() && (s === 'pending_review' || s === 'rejected') && !doc.isRejected;
  }

  canDecideRenewal(doc: RideDriverDocument): boolean {
    return this.canReview() && doc.renewal?.status === 'pending' && this.statusKey() !== 'closed';
  }

  isOpen(doc: RideDriverDocument, source: 'document' | 'renewal' = 'document'): boolean {
    const v = this.viewer();
    return !!v && v.type === doc.type && v.source === source;
  }

  openDocument(doc: RideDriverDocument, source: 'document' | 'renewal' = 'document'): void {
    if (this.isOpen(doc, source)) return;
    this.viewerSub?.unsubscribe();
    this.revoke();
    this.viewer.set({ type: doc.type, source, loading: true, error: null, kind: 'other', frameUrl: null, imageUrl: null });
    const request: Observable<Blob> = source === 'renewal'
      ? this.api.renewalFile(this.driverId(), doc.type)
      : this.api.documentFile(this.driverId(), doc.type);
    this.viewerSub = request.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (blob) => {
        const type = (blob.type || doc.contentType || '').toLowerCase();
        const kind: Viewer['kind'] = type.includes('pdf') ? 'pdf' : type.startsWith('image/') ? 'image' : 'other';
        const typed = blob.type ? blob : new Blob([blob], { type: doc.contentType || 'application/octet-stream' });
        this.objectUrl = URL.createObjectURL(typed);
        this.viewer.update((v) => v && {
          ...v,
          loading: false,
          kind,
          // FitH: Chrome's PDF viewer fits the page to the frame width (no sideways scroll).
          frameUrl: kind === 'pdf' ? this.sanitizer.bypassSecurityTrustResourceUrl(`${this.objectUrl!}#view=FitH`) : null,
          imageUrl: kind === 'image' ? this.sanitizer.bypassSecurityTrustUrl(this.objectUrl!) : null,
        });
      },
      error: async (err) => {
        const e = parseRideDriversError(await readBlobError(err));
        this.viewer.update((v) => v && { ...v, loading: false, error: e.serverMessage ?? this.translate.instant('d3.ride.drivers.viewer.failed') });
      },
    });
  }

  /** The previous / next document in the viewer (its arrows, the filmstrip, ← →). */
  openRelative(delta: number): void {
    const list = this.docOrder();
    const next = list[this.viewerIndex() + delta];
    if (next) this.openDocument(next);
  }

  /** ← / → move between documents while nothing else has the keyboard. */
  @HostListener('document:keydown', ['$event'])
  onKey(event: KeyboardEvent): void {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    if (this.reasonDialog() || this.confirmDialog() || !this.viewer() || event.altKey || event.ctrlKey || event.metaKey) return;
    // The target can be the document itself (no closest()) when nothing has focus.
    const target = event.target instanceof Element ? event.target : null;
    if (target?.closest('input, textarea, select, [contenteditable="true"], [role="tablist"]')) return;
    const rtl = (this.host.nativeElement.closest('[dir]')?.getAttribute('dir') ?? document.dir) !== 'ltr';
    const forward = event.key === 'ArrowLeft' ? rtl : !rtl;
    event.preventDefault();
    this.openRelative(forward ? 1 : -1);
  }

  /** The small picture of a document's kind in the list and the filmstrip. */
  thumbKind(type: string): 'card' | 'person' | 'photo' | 'page' {
    if (type === 'driving_license' || type === 'vehicle_registration') return 'card';
    if (type === 'personal_photo') return 'person';
    return type.startsWith('vehicle_') && !['vehicle_insurance', 'vehicle_inspection'].includes(type) ? 'photo' : 'page';
  }

  decisionInitials(name: string | null): string {
    return initialsOf(name ?? '') || '—';
  }

  closeViewer(): void {
    this.viewerSub?.unsubscribe();
    this.revoke();
    this.viewer.set(null);
  }

  /** The same in-memory copy in a new tab (zoom / print). */
  openInTab(): void {
    if (this.objectUrl) window.open(this.objectUrl, '_blank', 'noopener');
  }

  viewerDoc(): RideDriverDocument | null {
    const v = this.viewer();
    return v ? (this.detail()?.documents ?? []).find((d) => d.type === v.type) ?? null : null;
  }

  docState(doc: RideDriverDocument): DocState {
    if (doc.isRejected) return { tone: 'is-bad', key: 'rejected', params: {} };
    if (doc.isExpired) return { tone: 'is-bad', key: 'expired', params: {} };
    if (doc.expiresSoon && doc.expiresInDays !== null) return { tone: 'is-warn', key: 'expiresIn', params: { n: doc.expiresInDays } };
    if (doc.expiresOn) return { tone: 'is-ok', key: 'validUntil', params: { date: this.date(doc.expiresOn) } };
    return { tone: 'is-ok', key: 'uploaded', params: {} };
  }

  // ── Vehicle category (TAS-3536) ──────────────────────────────────────────────

  openPicker(): void {
    this.pickedCategory.set(this.categoryKey());
    this.categoryError.set(null);
    this.pickerOpen.set(true);
    this.focusCategory();
  }

  cancelPicker(): void {
    if (this.categoryBusy()) return;
    this.pickerOpen.set(false);
    this.categoryError.set(null);
  }

  pickCategory(key: string): void {
    this.pickedCategory.set(key || null);
    if (this.categoryError()) this.categoryError.set(null);
  }

  saveCategory(): void {
    if (this.categoryBusy()) return;
    const key = this.pickedCategory();
    if (!key) {
      this.categoryError.set(this.translate.instant('d3.ride.drivers.errors.categoryPick'));
      this.focusCategory();
      return;
    }
    if (key === this.categoryKey()) {
      this.pickerOpen.set(false);
      return;
    }
    this.categoryBusy.set(true);
    this.categoryError.set(null);
    this.api.setVehicleCategory(this.driverId(), key).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        this.categoryBusy.set(false);
        this.pickerOpen.set(false);
        this.categoryAttention.set(false);
        const chosen = this.categories()?.find((c) => c.key === key);
        // Shown at once; the silent reload then brings the server's copy and the decision line.
        this.detail.update((d) => d?.vehicle
          ? { ...d, vehicle: { ...d.vehicle, categoryKey: key, categoryNameAr: chosen?.nameAr ?? null, categoryNameEn: chosen?.nameEn ?? null } }
          : d);
        this.success.set({
          key: 'd3.ride.drivers.done.setCategory',
          params: { name: this.detail()?.name ?? '', doc: '', category: this.categoryName(key) },
          next: null,
        });
        this.load(true);
        setTimeout(() => this.host.nativeElement.querySelector<HTMLElement>('.rdr-success')?.focus());
      },
      error: (err) => {
        this.categoryBusy.set(false);
        const e = parseRideDriversError(err);
        if (e.target === 'unavailable') {
          this.status.set('unavailable');
          return;
        }
        this.categoryError.set(e.serverMessage ?? this.translate.instant(e.messageKey));
        if (e.errorCode === 'CATEGORY_NOT_AVAILABLE') {
          // Switched off meanwhile: refresh the list so it is no longer offered.
          this.pickedCategory.set(null);
          this.loadCategories();
        }
        if (e.errorCode === 'DRIVER_VEHICLE_NOT_FOUND') this.load(true);
        this.focusCategory();
      },
    });
  }

  /**
   * The approve button. Without a category (while Ride requires one) the dialog does not open:
   * the page goes to the vehicle card, highlights it and puts the focus on the choice.
   */
  requestApprove(): void {
    if (this.categoryMissing() && this.canSetCategory()) {
      this.categoryAttention.set(true);
      this.categoryError.set(null);
      this.focusCategory();
      return;
    }
    this.openConfirm('approve');
  }

  /** "Choose now" in the header: to the vehicle card. */
  goToCategory(): void {
    this.focusCategory();
  }

  /** The categories tab of the zones page (TAS-3541). */
  openCategories(): void {
    this.router.navigate(['/d3/ride/zones'], { queryParams: { tab: 'categories' } });
  }

  /** The category's name in the page's language: the list first, then the details, then the key. */
  categoryName(key: string | null): string {
    if (!key) return '';
    const en = this.translate.currentLang === 'en';
    const c = this.categories()?.find((x) => x.key === key);
    if (c) return en ? c.nameEn : c.nameAr;
    const v = this.detail()?.vehicle;
    if (v?.categoryKey === key) return (en ? v.categoryNameEn : v.categoryNameAr) ?? v.categoryNameAr ?? v.categoryNameEn ?? key;
    return key;
  }

  categorySeats(key: string | null): string {
    const seats = this.categories()?.find((x) => x.key === key)?.seats;
    return seats ? this.translate.instant('d3.ride.drivers.category.seats', { n: seats }) : '';
  }

  private resetCategory(): void {
    this.pickerOpen.set(false);
    this.pickedCategory.set(null);
    this.categoryError.set(null);
    this.categoryAttention.set(false);
    this.categoryBusy.set(false);
  }

  /** After the next render: brings the vehicle card into view and focuses the choice. */
  private focusCategory(): void {
    setTimeout(() => {
      const root = this.host.nativeElement;
      const card = root.querySelector<HTMLElement>('#rdr-vehicle');
      const reduce = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      card?.scrollIntoView?.({ block: 'center', behavior: reduce ? 'auto' : 'smooth' });
      const target = root.querySelector<HTMLElement>('.rdr-cat-picker input:checked')
        ?? root.querySelector<HTMLElement>('.rdr-cat-picker input, .rdr-cat-picker select')
        ?? root.querySelector<HTMLElement>('.rdr-cat-set');
      target?.focus({ preventScroll: true });
    });
  }

  // ── Decisions ────────────────────────────────────────────────────────────────

  openReason(action: ReasonAction, type: string | null = null): void {
    this.returnFocus = document.activeElement as HTMLElement | null;
    this.reasonText.set(this.drafts.get(draftKey(action, type)) ?? '');
    this.reasonError.set(null);
    this.dialogError.set(null);
    this.reasonDialog.set({ action, type });
  }

  onReasonInput(value: string): void {
    this.reasonText.set(value);
    const d = this.reasonDialog();
    if (d) this.drafts.set(draftKey(d.action, d.type), value);
    if (this.reasonError()) this.reasonError.set(null);
  }

  closeReason(): void {
    if (this.busy()) return;
    this.reasonDialog.set(null);
    this.restoreFocus();
  }

  submitReason(): void {
    const d = this.reasonDialog();
    if (!d || this.busy()) return;
    const reason = this.reasonText().trim();
    if (!reason) {
      this.reasonError.set(this.translate.instant('d3.ride.drivers.errors.reasonRequired'));
      this.focusReason();
      return;
    }
    if (reason.length > RIDE_REASON_MAX) {
      this.reasonError.set(this.translate.instant('d3.ride.drivers.errors.reasonTooLong'));
      this.focusReason();
      return;
    }
    const id = this.driverId();
    const request =
      d.action === 'reject' ? this.api.reject(id, reason)
      : d.action === 'suspend' ? this.api.suspend(id, reason)
      : d.action === 'rejectDocument' ? this.api.rejectDocument(id, d.type!, reason)
      : this.api.rejectRenewal(id, d.type!, reason);
    // A rejection of a waiting request takes the captain out of the queue.
    const leavesQueue = (d.action === 'reject' || d.action === 'rejectDocument') && this.statusKey() === 'pending_review';
    this.run(request, d.action, d.type, leavesQueue, () => {
      this.drafts.delete(draftKey(d.action, d.type));
      this.reasonDialog.set(null);
    });
  }

  openConfirm(action: ConfirmAction, type: string | null = null): void {
    this.returnFocus = document.activeElement as HTMLElement | null;
    this.dialogError.set(null);
    this.confirmDialog.set({ action, type });
  }

  closeConfirm(): void {
    if (this.busy()) return;
    this.confirmDialog.set(null);
    this.restoreFocus();
  }

  submitConfirm(): void {
    const c = this.confirmDialog();
    if (!c || this.busy()) return;
    const id = this.driverId();
    const request =
      c.action === 'approve' ? this.api.approve(id)
      : c.action === 'reinstate' ? this.api.reinstate(id)
      : this.api.approveRenewal(id, c.type!);
    this.run(request, c.action, c.type, c.action === 'approve', () => this.confirmDialog.set(null));
  }

  private run(request: Observable<unknown>, action: ReasonAction | ConfirmAction, type: string | null, leavesQueue: boolean, onDone: () => void): void {
    this.busy.set(true);
    this.dialogError.set(null);
    const id = this.driverId();
    const next = this.queue.neighbors(id).next;
    request.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        this.busy.set(false);
        onDone();
        if (leavesQueue) this.queue.remove(id);
        // A decided renewal has no renewal file any more: show the document itself.
        const v = this.viewer();
        if (type && v?.type === type && v.source === 'renewal') {
          const doc = this.docOrder().find((d) => d.type === type);
          if (doc) this.openDocument(doc);
        }
        this.success.set({
          key: `d3.ride.drivers.done.${action}`,
          params: { name: this.detail()?.name ?? '', doc: type ? this.docLabel(type) : '' },
          next: leavesQueue ? next : null,
        });
        this.load(true);
        queueMicrotask(() => this.host.nativeElement.querySelector<HTMLElement>('.rdr-success')?.focus());
      },
      error: (err) => {
        this.busy.set(false);
        const e = parseRideDriversError(err);
        if (e.target === 'unavailable') {
          this.reasonDialog.set(null);
          this.confirmDialog.set(null);
          this.status.set('unavailable');
          return;
        }
        const text = e.serverMessage ?? this.translate.instant(e.messageKey);
        if (e.errorCode === 'DRIVER_VEHICLE_CATEGORY_REQUIRED') {
          // Ride wants a category (e.g. one was switched on meanwhile): choose it in the vehicle card.
          this.confirmDialog.set(null);
          this.categoryAttention.set(true);
          this.categoryError.set(text);
          this.loadCategories();
          this.focusCategory();
          return;
        }
        if (e.target === 'reason' && this.reasonDialog()) {
          this.reasonError.set(text);
          this.focusReason();
          return;
        }
        this.dialogError.set(text);
        // The captain may have changed under us (409): show the current state behind the dialog.
        if (e.status === 409) this.load(true);
      },
    });
  }

  dismissSuccess(): void {
    this.success.set(null);
  }

  // ── Labels ───────────────────────────────────────────────────────────────────

  docLabel(type: string): string {
    return this.label(`d3.ride.drivers.docs.${type}`, type);
  }

  stepLabel(key: string): string {
    const step = `d3.ride.drivers.steps.${key}`;
    const text = this.translate.instant(step);
    return text === step ? this.docLabel(key) : text;
  }

  statusLabel(key: string | null): string {
    return key ? this.label(`d3.ride.drivers.status.${key}`, key) : '—';
  }

  decisionLabel(action: string): string {
    return this.label(`d3.ride.drivers.decisions.${action}`, action);
  }

  statusTone(key: string): string {
    switch (key) {
      case 'approved': return 'is-ok';
      case 'rejected': case 'suspended': return 'is-bad';
      case 'pending_review': return 'is-info';
      default: return '';
    }
  }

  reasonCopy(action: ReasonAction): string {
    return `d3.ride.drivers.reason.${action}`;
  }

  /** A date-only value (expiresOn) or a timestamp, in the page's language. */
  date(value: string | null, withTime = false): string {
    if (!value) return '—';
    const d = new Date(value.length === 10 ? `${value}T00:00:00Z` : value);
    if (Number.isNaN(d.getTime())) return value;
    const lang = this.translate.currentLang === 'en' ? 'en-GB' : 'ar-u-ca-gregory-nu-latn';
    const opts: Intl.DateTimeFormatOptions = withTime
      ? { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }
      : { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' };
    return new Intl.DateTimeFormat(lang, opts).format(d);
  }

  size(bytes: number | null): string {
    if (!bytes) return '';
    return bytes >= 1024 * 1024
      ? this.translate.instant('d3.ride.drivers.size.mb', { n: (bytes / 1024 / 1024).toFixed(1) })
      : this.translate.instant('d3.ride.drivers.size.kb', { n: Math.max(1, Math.round(bytes / 1024)) });
  }

  fileKind(doc: RideDriverDocument): string {
    const t = (doc.contentType ?? '').toLowerCase();
    return t.includes('pdf') ? 'PDF' : t.includes('png') ? 'PNG' : t.includes('jp') ? 'JPG' : t.startsWith('image/') ? 'IMG' : '';
  }

  private label(key: string, fallback: string): string {
    const text = this.translate.instant(key);
    return text === key ? fallback : text;
  }

  private revoke(): void {
    if (this.objectUrl) URL.revokeObjectURL(this.objectUrl);
    this.objectUrl = null;
  }

  private focusReason(): void {
    queueMicrotask(() => this.host.nativeElement.querySelector<HTMLElement>('#rdr-reason')?.focus());
  }

  private restoreFocus(): void {
    const el = this.returnFocus;
    this.returnFocus = null;
    if (el?.isConnected) queueMicrotask(() => el.focus());
  }
}

/** First letters of the first two words ("محمد عبدالله" → "مع"); Latin names upper-cased. */
function initialsOf(name: string): string {
  return name.trim().split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
}

function draftKey(action: string, type: string | null): string {
  return `${action}:${type ?? ''}`;
}
