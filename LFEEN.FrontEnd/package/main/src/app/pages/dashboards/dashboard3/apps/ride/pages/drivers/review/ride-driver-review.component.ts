import { Component, DestroyRef, ElementRef, HostListener, Injector, OnInit, afterNextRender, computed, inject, signal } from '@angular/core';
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
  RIDE_CATEGORY_CARDS_MAX, RIDE_DOCUMENT_GROUPS, RIDE_MAX_CARS, RIDE_REASON_MAX, RIDE_VEHICLE_FILE_TYPES, RideDriverCar, RideDriverDetail,
  RideDriverDocument, RideDriverVehicle, RideVehicleChangeFile,
} from '../../../interfaces/ride-drivers.model';
import { RideVehicleCategory } from '../../../interfaces/ride-zones.model';
import { RIDE_MISMATCH_RULES, RIDE_MISMATCH_SYSTEM_REVIEWER } from '../../../interfaces/ride-trip-mismatch.model';
import { RIDE_DRIVERS_LOCAL_DATA, RideDriversApi, RideDriversQueue } from '../../../services/ride-drivers.service';
import { RideApprovalsBadgeService } from '../../../services/ride-approvals-badge.service';
import { parseRideDriversError, readBlobError } from '../../../utils/ride-drivers-errors';
import { driverStatusDisplayKey, vehicleLabel } from '../../../utils/ride-drivers-normalize';

type PageStatus = 'loading' | 'ready' | 'unavailable' | 'forbidden' | 'notFound' | 'error';
export type ReasonAction = 'reject' | 'rejectDocument' | 'rejectRenewal' | 'suspend' | 'rejectVehicleChange';
export type ConfirmAction = 'approve' | 'reinstate' | 'approveRenewal' | 'approveVehicleChange';

/** TAS-3734: the automatic suspension's reviewer (reviewedBy = "system:mismatch-reports"). */
export function isMismatchSystem(by: string | null | undefined): boolean {
  return (by ?? '').trim().toLowerCase() === RIDE_MISMATCH_SYSTEM_REVIEWER;
}

interface ReasonDialog { action: ReasonAction; type: string | null }
interface ConfirmDialog { action: ConfirmAction; type: string | null }

/**
 * What the viewer shows: the approved file, its waiting renewal, the waiting car change's copy
 * (TAS-3560), or a file of one of the captain's other cars (TAS-3565).
 */
type ViewerSource = 'document' | 'renewal' | 'change' | 'car';
/** The waiting request's kind as the page shows it (TAS-3565 adds `add`). */
type VcKind = 'edit' | 'replace' | 'add';
/** The least a file needs to open in the viewer. */
type ViewerFile = Pick<RideDriverDocument, 'type' | 'contentType'>;

/** One row of the car-change comparison (TAS-3560). */
interface VehicleChangeRow { key: 'plateNumber' | 'make' | 'model' | 'color' | 'year'; cur: string; next: string; changed: boolean }
/** One file type of the car change: the approved copy and the request's copy. */
interface VehicleChangeFileRow { type: string; current: RideDriverDocument | null; next: RideVehicleChangeFile | null }

interface Viewer {
  type: string;
  source: ViewerSource;
  /** source 'car': which car. */
  vehicleId: string | null;
  loading: boolean;
  error: string | null;
  kind: 'pdf' | 'image' | 'other';
  frameUrl: SafeResourceUrl | null;
  imageUrl: SafeUrl | null;
}

/** One side of the renewal comparison: the current copy or the renewed one. */
interface CompareSide {
  loading: boolean;
  error: string | null;
  kind: 'pdf' | 'image' | 'other';
  frameUrl: SafeResourceUrl | null;
  imageUrl: SafeUrl | null;
}

interface Compare {
  type: string;
  current: CompareSide;
  renewal: CompareSide;
}

interface Success {
  key: string;
  params: Record<string, string>;
  next: string | null;
}

/**
 * Registration steps that are not documents: Nafath identity, the vehicle details and (BUG-5288) the
 * accepted terms of service. They stay in the steps list but never count as a missing document.
 */
const NON_DOC_STEPS = new Set(['identity', 'vehicle', 'terms']);

/** How many decisions the log shows before "Show all". */
const LOG_PREVIEW = 4;
/** The relay returns at most this many decisions (newest first). */
export const LOG_MAX = 50;

interface DocState { tone: 'is-ok' | 'is-warn' | 'is-bad' | ''; key: string; params: Record<string, string | number> }

/** One line of "needs attention": what is wrong, and the button that deals with it. */
interface Issue { key: string; tone: 'bad' | 'warn'; title: string; sub: string; action: string; run: () => void }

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
  /** TAS-3829: a decision changes the sidebar's «طلبات الاعتماد» count: re-read it at once. */
  private approvalsBadge = inject(RideApprovalsBadgeService);
  private login = inject(LoginService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private translate = inject(TranslateService);
  private sanitizer = inject(DomSanitizer);
  private destroyRef = inject(DestroyRef);
  private host: ElementRef<HTMLElement> = inject(ElementRef);
  private injector = inject(Injector);

  readonly reasonMax = RIDE_REASON_MAX;
  readonly localData = RIDE_DRIVERS_LOCAL_DATA;

  readonly driverId = signal('');
  readonly status = signal<PageStatus>('loading');
  readonly detail = signal<RideDriverDetail | null>(null);
  readonly viewer = signal<Viewer | null>(null);
  /** The renewal comparison dialog (current copy next to the renewed one). */
  readonly compare = signal<Compare | null>(null);
  readonly reasonDialog = signal<ReasonDialog | null>(null);
  readonly confirmDialog = signal<ConfirmDialog | null>(null);
  readonly reasonText = signal('');
  readonly reasonError = signal<string | null>(null);
  readonly dialogError = signal<string | null>(null);
  readonly busy = signal(false);
  readonly success = signal<Success | null>(null);
  /** A page note after a refused decision that changed the page (e.g. the car change was cancelled). */
  readonly notice = signal<string | null>(null);

  readonly canReview = computed(() => this.localData || hasPermission(this.login.permissions(), 'RideDrivers.Review'));
  readonly statusKey = computed(() => this.detail()?.statusKey ?? '');
  /**
   * BUG-5289: the status the header names. `account_inactive` (the Lfeen account is Blocked or
   * Deleted in Core, so dispatch sends no trips) reads as blocked, or deleted by accountStatus.
   * No decision (approve / suspend / reinstate) applies to it, as statusKey is none of theirs.
   */
  readonly statusDisplayKey = computed(() => driverStatusDisplayKey(this.statusKey(), this.detail()?.accountStatus));
  readonly accountInactive = computed(() => this.statusKey() === 'account_inactive');
  readonly canApprove = computed(() => this.canReview() && this.statusKey() === 'pending_review');
  readonly canReject = this.canApprove;
  readonly canSuspend = computed(() => this.canReview() && this.statusKey() === 'approved');
  readonly canReinstate = computed(() => this.canReview() && this.statusKey() === 'suspended');
  readonly hasDecisions = computed(() => this.canApprove() || this.canSuspend() || this.canReinstate());

  // ── TAS-3734: riders' "car or captain does not match" reports ─────────────────
  readonly mismatchRules = RIDE_MISMATCH_RULES;
  /** The last 30 days' summary; null when the relay doesn't send it. */
  readonly mismatch = computed(() => this.detail()?.mismatchReports ?? null);
  /**
   * The suspension in force came from the reports: the captain is suspended and the newest
   * "suspend" decision was made by the system (decisions are newest first). Reinstating stays the
   * existing action (RideDrivers.Review).
   */
  readonly autoSuspension = computed(() => {
    const d = this.detail();
    if (!d || d.statusKey !== 'suspended') return null;
    const last = d.decisions.find((x) => x.action === 'suspend');
    return last && isMismatchSystem(last.reviewedBy) ? last : null;
  });
  /** The summary shows when there is something to say: reports in the window, or the auto suspension. */
  readonly showMismatch = computed(() => {
    const m = this.mismatch();
    return !!m && (m.reportsLast30Days > 0 || !!this.autoSuspension());
  });

  readonly vehicleText = computed(() => vehicleLabel(this.detail()?.vehicle ?? null));
  readonly expiredDocs = computed(() => (this.detail()?.documents ?? []).filter((d) => d.isExpired));
  readonly pendingRenewals = computed(() => (this.detail()?.documents ?? []).filter((d) => d.renewal?.status === 'pending'));

  /**
   * The registration stages only matter while the request is being reviewed; once decided, the
   * header line says it all.
   */
  readonly showStages = computed(() => ['onboarding', 'pending_review', 'rejected'].includes(this.statusKey()));

  /** One line over the documents instead of a "valid" pill on each: problems, or the nearest expiry. */
  readonly docsSummary = computed(() => {
    const docs = this.detail()?.documents ?? [];
    const problems = docs.filter((d) => d.isRejected || d.isExpired || d.expiresSoon).length;
    const nearest = docs.filter((d) => d.expiresOn && !d.isExpired).map((d) => d.expiresOn!).sort()[0] ?? null;
    return { total: docs.length, problems, nearest };
  });

  /** The compared document (its current details). */
  readonly compareDoc = computed(() => {
    const c = this.compare();
    return c ? (this.detail()?.documents ?? []).find((d) => d.type === c.type) ?? null : null;
  });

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

  // ── Car change (TAS-3560, C-056) ─────────────────────────────────────────────
  /** The car change waiting for a decision; drafts and decided ones are not the reviewer's. */
  readonly vehicleChange = computed(() => {
    const d = this.detail();
    return d?.vehicleChangePending ? d.vehicleChange : null;
  });
  /**
   * `edit` corrects the same car; `add` (TAS-3565) brings a new car next to the others; anything
   * else brings another car in place of one (copy, category rule).
   */
  readonly vcKind = computed<VcKind>(() => {
    const kind = this.vehicleChange()?.kind;
    return kind === 'edit' ? 'edit' : kind === 'add' ? 'add' : 'replace';
  });
  readonly canDecideVehicleChange = computed(() => this.canReview() && !!this.vehicleChange() && this.statusKey() !== 'closed');

  /** TAS-3565: the car the request is on (vehicleId); null for an add or when the relay does not say (= the active car). */
  readonly vcCar = computed<RideDriverCar | null>(() => {
    const id = this.vehicleChange()?.vehicleId;
    return id && this.vcKind() !== 'add' ? this.cars().find((c) => c.id === id) ?? null : null;
  });
  /** The request is not on the active car (an add, or another car): the captain stays online meanwhile. */
  readonly vcKeepsOnline = computed(() => this.vcKind() === 'add' || (!!this.vcCar() && !this.vcCar()!.isActive));
  /** The car the request is compared with: none for an add, the named car, else the active car (as before). */
  readonly vcBase = computed<RideDriverVehicle | null>(() =>
    this.vcKind() === 'add' ? null : this.vcCar()?.vehicle ?? this.detail()?.vehicle ?? null);
  readonly vcBaseCategory = computed(() => this.vcBase()?.categoryKey ?? null);
  /** The compared car's own files: the other car's, else the active car's documents. */
  readonly vcBaseDocs = computed<RideDriverDocument[]>(() => {
    if (this.vcKind() === 'add') return [];
    const car = this.vcCar();
    return car && !car.isActive ? car.documents : this.detail()?.documents ?? [];
  });
  readonly vcBaseText = computed(() => vehicleLabel(this.vcBase()));

  /** The five car fields, current next to requested; an edit starts from the current data. */
  readonly vcRows = computed<VehicleChangeRow[]>(() => {
    const c = this.vehicleChange();
    if (!c) return [];
    const v = this.vcBase();
    const row = (key: VehicleChangeRow['key'], cur: string | number | null | undefined, next: string | number | null | undefined): VehicleChangeRow => {
      const a = cur === null || cur === undefined ? '' : String(cur).trim();
      const b = next === null || next === undefined ? '' : String(next).trim();
      return { key, cur: a, next: b, changed: a !== b };
    };
    return [
      row('plateNumber', v?.plateNumber, c.plateNumber),
      row('make', v?.make, c.make),
      row('model', v?.model, c.model),
      row('color', v?.color, c.color),
      row('year', v?.year, c.year),
    ];
  });
  readonly vcChangedCount = computed(() => this.vcRows().filter((r) => r.changed).length);

  /** Every car photo and document: the approved copy and, when sent, the request's copy. */
  readonly vcFiles = computed<VehicleChangeFileRow[]>(() => {
    const c = this.vehicleChange();
    if (!c) return [];
    const docs = this.vcBaseDocs();
    const types = [...RIDE_VEHICLE_FILE_TYPES, ...c.files.map((f) => f.type).filter((t) => !RIDE_VEHICLE_FILE_TYPES.includes(t))];
    return types.map((type) => ({
      type,
      current: docs.find((d) => d.type === type) ?? null,
      next: c.files.find((f) => f.type === type) ?? null,
    }));
  });

  /** The requested car in one line ("هيونداي إلنترا 2024"). */
  readonly vcText = computed(() => vehicleLabel(this.vehicleChange()));

  /** The approval dialog's category: a key, '' = keep the current one (edit), null = none chosen yet. */
  readonly vcCategory = signal<string | null>(null);
  readonly vcCategoryError = signal<string | null>(null);
  /** A replacement or an add needs a category while Ride has an active one; an edit never does. */
  readonly vcCategoryRequired = computed(() => this.vcKind() !== 'edit' && this.categoryRequired());
  /** The categories offered: all active ones (an edit's current one is the "keep" choice instead). */
  readonly vcCategoryOptions = computed(() => {
    const current = this.vcKind() === 'edit' ? this.vcBaseCategory() : null;
    return this.activeCategories().filter((c) => c.key !== current);
  });

  // ── All the captain's cars (TAS-3565, C-020) ─────────────────────────────────
  readonly carsMax = RIDE_MAX_CARS;
  readonly cssId = cssId;
  readonly cars = computed<RideDriverCar[]>(() => this.detail()?.cars ?? []);
  /** One car stays in the vehicle card as before; the cars section shows from two cars on. */
  readonly showCars = computed(() => this.cars().length > 1);
  /** Categories can be set on a car (the active car keeps its own picker in the vehicle card). */
  readonly canSetCarCategory = computed(() => this.canReview() && this.statusKey() !== 'closed' && this.activeCategories().length > 0);
  /** The car whose category picker is open, its choice, error and request. */
  readonly carPicker = signal<string | null>(null);
  readonly carPicked = signal<string | null>(null);
  readonly carCategoryError = signal<string | null>(null);
  readonly carCategoryBusy = signal(false);
  /** Cards the reviewer opened or closed (id → open); the others follow the default (see carFilesOpen). */
  readonly carFilesToggled = signal<ReadonlyMap<string, boolean>>(new Map());
  /** The viewer's car (source 'car'). */
  readonly viewerCar = computed(() => {
    const v = this.viewer();
    return v?.source === 'car' ? this.cars().find((c) => c.id === v.vehicleId) ?? null : null;
  });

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
  /**
   * The previous / next arrows ("1 من 9") are for going through requests (approvals); a captain
   * opened from the captains list is a page of its own, so they are not shown there.
   */
  readonly showQueueNav = (this.route.snapshot?.data?.['driversView'] ?? 'approvals') !== 'captains';

  /** Every document in page order: the viewer's previous / next and its filmstrip. */
  readonly docOrder = computed(() => this.groups().flatMap((g) => g.docs));
  /** What the viewer's arrows move through: another car's own files (TAS-3565), else the page's documents. */
  readonly viewerList = computed<RideDriverDocument[]>(() => {
    const car = this.viewerCar();
    return car ? this.carFiles(car) : this.docOrder();
  });
  readonly viewerIndex = computed(() => {
    const v = this.viewer();
    return v ? this.viewerList().findIndex((d) => d.type === v.type) : -1;
  });

  readonly stepsOpen = signal(false);
  readonly stepProblems = computed(() => (this.detail()?.steps ?? []).filter((s) => s.problem));

  /**
   * Required documents that were never uploaded: they are not in documents[], only in steps
   * (problem "missing"). Without this an approved captain missing insurance looks "all valid".
   */
  readonly missingDocs = computed(() => {
    const d = this.detail();
    const uploaded = new Set((d?.documents ?? []).map((x) => x.type));
    return (d?.steps ?? [])
      .filter((s) => s.problem === 'missing' && !NON_DOC_STEPS.has(s.key) && !uploaded.has(s.key))
      .map((s) => s.key);
  });

  // ── Decision log: the newest few, grouped by day, the rest on request ─────────
  readonly logOpen = signal(false);
  readonly logPreview = LOG_PREVIEW;
  readonly logMax = LOG_MAX;
  /** The missing documents' names, for the summary line. */
  readonly missingDocsText = computed(() => this.missingDocs().map((t) => this.docLabel(t)).join('، '));
  readonly logGroups = computed(() => {
    const all = this.detail()?.decisions ?? [];
    const shown = this.logOpen() ? all : all.slice(0, LOG_PREVIEW);
    const groups: { day: string; items: typeof all }[] = [];
    for (const x of shown) {
      const day = this.dayLabel(x.decidedAtUtc);
      const last = groups[groups.length - 1];
      if (last && last.day === day) last.items.push(x);
      else groups.push({ day, items: [x] });
    }
    return groups;
  });
  /** The captain's name in the page's language (nameEn on the English page when sent). */
  readonly displayName = computed(() => {
    const d = this.detail();
    return (this.translate.currentLang === 'en' ? d?.nameEn : null) ?? d?.name ?? '';
  });
  readonly initials = computed(() => initialsOf(this.displayName()));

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
    const docSteps = steps.filter((s) => !NON_DOC_STEPS.has(s.key));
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

  private compareSubs: Subscription[] = [];
  private compareUrls: string[] = [];
  private loadSub: Subscription | null = null;
  private viewerSub: Subscription | null = null;
  private objectUrl: string | null = null;
  /** Where the focus goes back when the viewer's side panel closes. */
  private viewerReturn: HTMLElement | null = null;
  private readonly drafts = new Map<string, string>();
  private returnFocus: HTMLElement | null = null;

  constructor() {
    this.destroyRef.onDestroy(() => {
      this.revoke();
      this.closeCompare();
    });
  }

  ngOnInit(): void {
    this.loadCategories();
    this.route.paramMap
      .pipe(map((p) => p.get('driverId') ?? ''), takeUntilDestroyed(this.destroyRef))
      .subscribe((id) => {
        // The same component serves the previous / next captain: start clean.
        this.driverId.set(id);
        this.closeViewer();
        this.closeCompare();
        this.reasonDialog.set(null);
        this.confirmDialog.set(null);
        this.success.set(null);
        this.notice.set(null);
        this.detail.set(null);
        this.resetCategory();
        this.closeCarPicker(true);
        this.carFilesToggled.set(new Map());
        this.logOpen.set(false);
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
        // The first document opens by itself in the viewer beside the data, so the reviewer starts reading at once.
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

  /** TAS-3734: the support page's mismatch tab, narrowed to this captain. */
  openMismatchReports(): void {
    const driverId = this.detail()?.driverId;
    if (!driverId) return;
    this.router.navigate(['../../support'], { relativeTo: this.route, queryParams: { tab: 'mismatch', driverId } });
  }

  /** Who made a decision: an admin's name, or the system's words for the automatic suspension. */
  reviewerLabel(by: string | null): string {
    if (isMismatchSystem(by)) return this.translate.instant('d3.ride.drivers.review.mismatch.systemReviewer');
    return by || '—';
  }

  isSystemDecision(by: string | null): boolean {
    return isMismatchSystem(by);
  }

  // ── Documents ────────────────────────────────────────────────────────────────

  canRejectDocument(doc: RideDriverDocument): boolean {
    const s = this.statusKey();
    return this.canReview() && (s === 'pending_review' || s === 'rejected') && !doc.isRejected;
  }

  canDecideRenewal(doc: RideDriverDocument): boolean {
    return this.canReview() && doc.renewal?.status === 'pending' && this.statusKey() !== 'closed';
  }

  isOpen(doc: ViewerFile, source: ViewerSource = 'document', vehicleId: string | null = null): boolean {
    const v = this.viewer();
    return !!v && v.type === doc.type && v.source === source && (source !== 'car' || v.vehicleId === vehicleId);
  }

  openDocument(doc: ViewerFile, source: ViewerSource = 'document', vehicleId: string | null = null): void {
    if (this.isOpen(doc, source, vehicleId)) return;
    // The side panel opens over the page: remember where to put the focus back when it closes.
    if (!this.viewer()) this.viewerReturn = document.activeElement as HTMLElement | null;
    this.viewerSub?.unsubscribe();
    this.revoke();
    this.viewer.set({ type: doc.type, source, vehicleId: source === 'car' ? vehicleId : null, loading: true, error: null, kind: 'other', frameUrl: null, imageUrl: null });
    const request: Observable<Blob> =
      source === 'renewal' ? this.api.renewalFile(this.driverId(), doc.type)
      : source === 'change' ? this.api.vehicleChangeFile(this.driverId(), doc.type)
      : source === 'car' ? this.api.vehicleDocumentFile(this.driverId(), vehicleId ?? '', doc.type)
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
    const list = this.viewerList();
    const next = list[this.viewerIndex() + delta];
    if (!next) return;
    const car = this.viewerCar();
    if (car) this.openDocument(next, 'car', car.id);
    else this.openDocument(next);
  }

  /** ← / → move between documents while nothing else has the keyboard. */
  @HostListener('document:keydown', ['$event'])
  onKey(event: KeyboardEvent): void {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    if (this.reasonDialog() || this.confirmDialog() || this.compare() || !this.viewer() || event.altKey || event.ctrlKey || event.metaKey) return;
    // The target can be the document itself (no closest()) when nothing has focus.
    const target = event.target instanceof Element ? event.target : null;
    if (target?.closest('input, textarea, select, [contenteditable="true"], [role="tablist"]')) return;
    const rtl = (this.host.nativeElement.closest('[dir]')?.getAttribute('dir') ?? document.dir) !== 'ltr';
    const forward = event.key === 'ArrowLeft' ? rtl : !rtl;
    event.preventDefault();
    this.openRelative(forward ? 1 : -1);
  }

  /**
   * BUG-5263: Esc closes the reason / confirm dialog even when focus has fallen out of it (the
   * disabled button during a request drops it on <body>). Inside the dialog its own
   * (keydown.escape) does the job, so this only acts when the key comes from outside it.
   * closeReason() / closeConfirm() still ignore Esc while the request is running.
   */
  @HostListener('document:keydown.escape', ['$event'])
  onDialogEscape(event: KeyboardEvent): void {
    if (event.defaultPrevented) return;
    const target = event.target instanceof Element ? event.target : null;
    if (target?.closest('.rd-dialog')) return;
    if (this.reasonDialog()) this.closeReason();
    else if (this.confirmDialog()) this.closeConfirm();
  }

  /** The arrow key for the previous / next document, in the page's direction (RTL: ← is next). */
  navKey(forward: boolean): string {
    const rtl = (this.host.nativeElement.closest('[dir]')?.getAttribute('dir') ?? document.dir) !== 'ltr';
    return forward === rtl ? '←' : '→';
  }

  /** The small picture of a document's kind in the list and the filmstrip. */
  thumbKind(type: string): 'card' | 'person' | 'photo' | 'page' {
    if (type === 'driving_license' || type === 'vehicle_registration') return 'card';
    if (type === 'personal_photo') return 'person';
    return type.startsWith('vehicle_') && !['vehicle_insurance', 'vehicle_inspection'].includes(type) ? 'photo' : 'page';
  }

  closeViewer(): void {
    this.viewerSub?.unsubscribe();
    this.revoke();
    const wasOpen = !!this.viewer();
    this.viewer.set(null);
    const el = this.viewerReturn;
    this.viewerReturn = null;
    if (wasOpen && el?.isConnected) queueMicrotask(() => el.focus());
  }

  // ── Page layout: header facts and "needs attention" ───────────────────────────

  readonly licenseDoc = computed(() => (this.detail()?.documents ?? []).find((d) => d.type === 'driving_license') ?? null);
  readonly photoDoc = computed(() => (this.detail()?.documents ?? []).find((d) => d.type === 'personal_photo') ?? null);

  /** "3 · النشطة نيسان صني 2020", or just the car for a one-car captain. */
  readonly carsFact = computed(() => {
    const n = this.cars().length || (this.detail()?.vehicle ? 1 : 0);
    const active = this.vehicleText() ?? '—';
    return n > 1 ? this.translate.instant('d3.ride.drivers.facts.carsMany', { n, car: active }) : active;
  });

  /**
   * One line per problem the reviewer can act on: an expired file (the captain's, the active car's or
   * another car's) and another car without a category. The request and renewals have their own blocks.
   */
  readonly issues = computed<Issue[]>(() => {
    const d = this.detail();
    if (!d) return [];
    const out: Issue[] = [];
    const t = (key: string, params?: object) => this.translate.instant(`d3.ride.drivers.attention.${key}`, params);
    const active = this.vehicleText() ?? '';
    for (const doc of d.documents.filter((x) => x.isExpired)) {
      const owner = RIDE_VEHICLE_FILE_TYPES.includes(doc.type) ? active : t('captain');
      out.push({ key: `doc:${doc.type}`, tone: 'bad', title: t('expired', { doc: this.docLabel(doc.type), owner }),
        sub: t('expiredOn', { date: this.date(doc.expiresOn) }), action: t('view'), run: () => this.openDocument(doc) });
    }
    for (const car of this.cars().filter((c) => !c.isActive)) {
      for (const doc of car.documents.filter((x) => x.isExpired)) {
        out.push({ key: `car:${car.id}:${doc.type}`, tone: 'bad', title: t('expired', { doc: this.docLabel(doc.type), owner: this.carTitle(car) }),
          sub: t('expiredCar', { date: this.date(doc.expiresOn) }), action: t('view'), run: () => this.openDocument(doc, 'car', car.id) });
      }
      if (!car.vehicle.categoryKey && this.canSetCarCategory()) {
        out.push({ key: `cat:${car.id}`, tone: 'warn', title: t('noCategory', { car: this.carTitle(car) }),
          sub: t('noCategorySub'), action: t('setCategory'), run: () => { this.openCarPicker(car); this.goToCar(car.id); } });
      }
    }
    return out;
  });

  /** Everything under "needs attention": waiting renewals, the car request, then the problems. */
  readonly attentionCount = computed(() => this.pendingRenewals().length + (this.vehicleChange() ? 1 : 0) + this.issues().length);

  runIssue(issue: Issue): void {
    issue.run();
  }

  // ── Renewal comparison ───────────────────────────────────────────────────────

  /** Opens both copies side by side: the current file and the renewed one. */
  openCompare(type: string): void {
    this.closeCompare();
    this.returnFocus = document.activeElement as HTMLElement | null;
    const blank: CompareSide = { loading: true, error: null, kind: 'other', frameUrl: null, imageUrl: null };
    this.compare.set({ type, current: { ...blank }, renewal: { ...blank } });
    const id = this.driverId();
    const doc = (this.detail()?.documents ?? []).find((d) => d.type === type);
    this.loadCompareSide('current', this.api.documentFile(id, type), doc?.contentType ?? null);
    this.loadCompareSide('renewal', this.api.renewalFile(id, type), doc?.renewal?.contentType ?? doc?.contentType ?? null);
  }

  closeCompare(): void {
    this.compareSubs.forEach((s) => s.unsubscribe());
    this.compareSubs = [];
    this.compareUrls.forEach((u) => URL.revokeObjectURL(u));
    this.compareUrls = [];
    if (this.compare()) {
      this.compare.set(null);
      this.restoreFocus();
    }
  }

  /** Accept / reject from the comparison: the usual confirmation or reason dialog takes over. */
  decideFromCompare(accept: boolean): void {
    const c = this.compare();
    if (!c) return;
    this.closeCompare();
    if (accept) this.openConfirm('approveRenewal', c.type);
    else this.openReason('rejectRenewal', c.type);
  }

  private loadCompareSide(side: 'current' | 'renewal', request: Observable<Blob>, contentType: string | null): void {
    const sub = request.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (blob) => {
        const type = (blob.type || contentType || '').toLowerCase();
        const kind: CompareSide['kind'] = type.includes('pdf') ? 'pdf' : type.startsWith('image/') ? 'image' : 'other';
        const url = URL.createObjectURL(blob.type ? blob : new Blob([blob], { type: contentType || 'application/octet-stream' }));
        this.compareUrls.push(url);
        this.compare.update((c) => c && {
          ...c,
          [side]: {
            loading: false,
            error: null,
            kind,
            frameUrl: kind === 'pdf' ? this.sanitizer.bypassSecurityTrustResourceUrl(`${url}#view=FitH`) : null,
            imageUrl: kind === 'image' ? this.sanitizer.bypassSecurityTrustUrl(url) : null,
          },
        });
      },
      error: async (err) => {
        const e = parseRideDriversError(await readBlobError(err));
        const error = e.serverMessage ?? this.translate.instant('d3.ride.drivers.viewer.failed');
        this.compare.update((c) => c && { ...c, [side]: { ...c[side], loading: false, error } });
      },
    });
    this.compareSubs.push(sub);
  }

  /** A pill only when a document needs attention (rejected, expired, expiring soon); else nothing. */
  docWarn(doc: RideDriverDocument): DocState | null {
    return doc.isRejected || doc.isExpired || doc.expiresSoon ? this.docState(doc) : null;
  }

  /** The same in-memory copy in a new tab (zoom / print). */
  openInTab(): void {
    if (this.objectUrl) window.open(this.objectUrl, '_blank', 'noopener');
  }

  /** The viewer's document among the page's documents; null for another car's file (TAS-3565: see viewerCarDoc). */
  viewerDoc(): RideDriverDocument | null {
    const v = this.viewer();
    if (!v || v.source === 'car') return null;
    return (this.detail()?.documents ?? []).find((d) => d.type === v.type) ?? null;
  }

  viewerCarDoc(): RideDriverDocument | null {
    const v = this.viewer();
    return this.viewerCar()?.documents.find((d) => d.type === v?.type) ?? null;
  }

  // ── All the captain's cars (TAS-3565, C-020) ─────────────────────────────────

  /** "تويوتا كامري 2022". */
  carTitle(car: RideDriverCar): string {
    return vehicleLabel(car.vehicle) ?? '—';
  }

  /** A car's files in page order: the three documents, then the four photos (unknown types last). */
  carFiles(car: RideDriverCar): RideDriverDocument[] {
    const order = [...RIDE_VEHICLE_FILE_TYPES];
    const rank = (t: string) => (order.indexOf(t) < 0 ? order.length : order.indexOf(t));
    return [...car.documents].sort((a, b) => rank(a.type) - rank(b.type));
  }

  /** A card shows its files when opened, or when the waiting request is on that car (the reviewer compares them). */
  carFilesOpen(car: RideDriverCar): boolean {
    return this.carFilesToggled().get(car.id) ?? this.vcCar()?.id === car.id;
  }

  toggleCarFiles(car: RideDriverCar): void {
    const open = this.carFilesOpen(car);
    this.carFilesToggled.update((m) => new Map(m).set(car.id, !open));
  }

  /** The files that need attention (rejected, expired, expiring soon): shown even on a compact card. */
  carIssues(car: RideDriverCar): RideDriverDocument[] {
    return this.carFiles(car).filter((d) => d.isRejected || d.isExpired || d.expiresSoon);
  }

  carDocs(car: RideDriverCar): RideDriverDocument[] {
    return this.carFiles(car).filter((d) => this.thumbKind(d.type) !== 'photo');
  }

  carPhotos(car: RideDriverCar): RideDriverDocument[] {
    return this.carFiles(car).filter((d) => this.thumbKind(d.type) === 'photo');
  }

  /** The active car's files are the page's documents; another car's come from …/vehicles/{id}/documents. */
  openCarFile(car: RideDriverCar, doc: RideDriverDocument): void {
    if (car.isActive) this.openDocument(doc);
    else this.openDocument(doc, 'car', car.id);
  }

  isCarFileOpen(car: RideDriverCar, doc: RideDriverDocument): boolean {
    return car.isActive ? this.isOpen(doc) : this.isOpen(doc, 'car', car.id);
  }

  /** Whether the car could become the active one, as Ride says (C-020). */
  carEligibility(car: RideDriverCar): { tone: string; key: string } {
    if (car.isActive) return { tone: 'is-ok', key: 'active' };
    if (car.canChoose) return { tone: 'is-ok', key: 'eligible' };
    switch (car.cannotChooseReason) {
      case 'documents_expired': return { tone: 'is-bad', key: 'documents_expired' };
      case 'category_missing': return { tone: 'is-warn', key: 'category_missing' };
      case 'change_pending': return { tone: 'is-warn', key: 'change_pending' };
      default: return { tone: '', key: 'notEligible' };
    }
  }

  /** The insurance line: its state and date (C-056 states). */
  carInsurance(car: RideDriverCar): { tone: string; key: string; params: Record<string, string | number> } | null {
    const i = car.insurance;
    if (!i) return null;
    switch (i.status) {
      case 'valid': return { tone: 'is-ok', key: i.expiresOn ? 'validUntil' : 'valid', params: { date: this.date(i.expiresOn) } };
      case 'expires_soon': return { tone: 'is-warn', key: 'expiresIn', params: { n: i.expiresInDays ?? 0 } };
      case 'expired': return { tone: 'is-bad', key: 'expired', params: { date: this.date(i.expiresOn) } };
      case 'missing': return { tone: 'is-bad', key: 'missing', params: {} };
      default: return { tone: '', key: 'unknown', params: { status: i.status } };
    }
  }

  /**
   * "Change" on a car opens its own picker (PUT …/vehicles/{id}/category, the active car too).
   * Only a one-car page keeps the vehicle card's picker, and that card has its own button.
   */
  openCarPicker(car: RideDriverCar): void {
    if (car.isActive && !this.showCars()) {
      this.openPicker();
      return;
    }
    this.carPicker.set(car.id);
    this.carDdOpen.set(false);
    this.carPicked.set(car.vehicle.categoryKey);
    this.carCategoryError.set(null);
    this.focusCarPicker(car.id);
  }

  closeCarPicker(force = false): void {
    if (this.carCategoryBusy() && !force) return;
    this.carPicker.set(null);
    this.carPicked.set(null);
    this.carCategoryError.set(null);
    this.carDdOpen.set(false);
    if (force) this.carCategoryBusy.set(false);
  }

  pickCarCategory(key: string): void {
    this.carPicked.set(key || null);
    if (this.carCategoryError()) this.carCategoryError.set(null);
  }

  /** PUT …/vehicles/{vehicleId}/category; the silent reload then brings the server's copy and the decision line. */
  saveCarCategory(car: RideDriverCar): void {
    if (this.carCategoryBusy()) return;
    const key = this.carPicked();
    if (!key) {
      this.carCategoryError.set(this.translate.instant('d3.ride.drivers.errors.categoryPick'));
      this.focusCarPicker(car.id);
      return;
    }
    if (key === car.vehicle.categoryKey) {
      this.closeCarPicker();
      return;
    }
    this.carCategoryBusy.set(true);
    this.carCategoryError.set(null);
    this.api.setCarCategory(this.driverId(), car.id, key).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        this.carCategoryBusy.set(false);
        this.closeCarPicker();
        const chosen = this.categories()?.find((c) => c.key === key);
        this.detail.update((d) => d && {
          ...d,
          cars: d.cars.map((c) => c.id === car.id
            ? { ...c, vehicle: { ...c.vehicle, categoryKey: key, categoryNameAr: chosen?.nameAr ?? null, categoryNameEn: chosen?.nameEn ?? null } }
            : c),
        });
        this.success.set({
          key: 'd3.ride.drivers.done.setCarCategory',
          params: { name: this.detail()?.name ?? '', doc: '', category: this.categoryName(key), car: this.carTitle(car) },
          next: null,
        });
        this.load(true);
        setTimeout(() => this.host.nativeElement.querySelector<HTMLElement>('.rdr-success')?.focus());
      },
      error: (err) => {
        this.carCategoryBusy.set(false);
        const e = parseRideDriversError(err);
        if (e.target === 'unavailable') {
          this.status.set('unavailable');
          return;
        }
        this.carCategoryError.set(e.serverMessage ?? this.translate.instant(
          e.errorCode === 'DRIVER_VEHICLE_NOT_FOUND' ? 'd3.ride.drivers.errors.carNotFound' : e.messageKey));
        if (e.errorCode === 'CATEGORY_NOT_AVAILABLE') {
          this.carPicked.set(null);
          this.loadCategories();
        }
        // The car is gone (deleted from the app meanwhile): show the current list.
        if (e.errorCode === 'DRIVER_VEHICLE_NOT_FOUND') this.load(true);
        this.focusCarPicker(car.id);
      },
    });
  }

  /** From the request to its car's card, and back. */
  goToCar(vehicleId: string): void {
    this.scrollTo(`#rdr-car-${cssId(vehicleId)}`);
  }

  goToRequest(): void {
    this.scrollTo('#rdr-vc');
  }

  private scrollTo(selector: string): void {
    setTimeout(() => {
      const target = this.host.nativeElement.querySelector<HTMLElement>(selector);
      const reduce = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      target?.scrollIntoView?.({ block: 'center', behavior: reduce ? 'auto' : 'smooth' });
      target?.focus({ preventScroll: true });
    });
  }

  /** The car's category drop-down button. */
  private focusCarPicker(vehicleId: string): void {
    setTimeout(() => this.host.nativeElement.querySelector<HTMLElement>(`#rdr-car-cat-${cssId(vehicleId)}`)?.focus());
  }

  // ── The car category drop-down (a button and a listbox, in the panel's style) ──
  readonly carDdOpen = signal(false);
  /** The highlighted option (keyboard / mouse); -1 = none. */
  readonly carDdIndex = signal(-1);

  categorySeatsN(key: string | null): number | null {
    return this.categories()?.find((c) => c.key === key)?.seats ?? null;
  }

  toggleCarDd(): void {
    if (this.carDdOpen()) {
      this.carDdOpen.set(false);
      return;
    }
    const list = this.activeCategories();
    this.carDdIndex.set(Math.max(0, list.findIndex((c) => c.key === this.carPicked())));
    this.carDdOpen.set(true);
  }

  chooseCarCategory(key: string): void {
    this.pickCarCategory(key);
    this.carDdOpen.set(false);
    const id = this.carPicker();
    if (id) this.focusCarPicker(id);
  }

  /** ↑ ↓ move, Enter / Space choose, Escape / Tab close; ↓ or Enter on the closed button opens it. */
  onCarDdKey(event: KeyboardEvent): void {
    const list = this.activeCategories();
    if (!list.length) return;
    const open = this.carDdOpen();
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowUp': {
        event.preventDefault();
        if (!open) { this.toggleCarDd(); return; }
        const step = event.key === 'ArrowDown' ? 1 : -1;
        this.carDdIndex.update((i) => (i + step + list.length) % list.length);
        return;
      }
      case 'Home': case 'End':
        if (!open) return;
        event.preventDefault();
        this.carDdIndex.set(event.key === 'Home' ? 0 : list.length - 1);
        return;
      case 'Enter': case ' ':
        if (!open) return; // the button's own click opens it
        event.preventDefault();
        if (this.carDdIndex() >= 0) this.chooseCarCategory(list[this.carDdIndex()].key);
        return;
      case 'Escape':
        if (!open) return;
        event.preventDefault();
        event.stopPropagation();
        this.carDdOpen.set(false);
        return;
      case 'Tab':
        this.carDdOpen.set(false);
        return;
    }
  }

  /** A click anywhere outside the drop-down closes it. */
  @HostListener('document:click', ['$event'])
  onDocumentClick(event: MouseEvent): void {
    if (!this.carDdOpen()) return;
    const target = event.target instanceof Element ? event.target : null;
    if (!target?.closest('.rdr-dd')) this.carDdOpen.set(false);
  }

  /** The request's current copy of a file: the named other car's, else the page's document. */
  openVcCurrent(doc: RideDriverDocument): void {
    const car = this.vcCar();
    if (car && !car.isActive) this.openDocument(doc, 'car', car.id);
    else this.openDocument(doc);
  }

  isVcCurrentOpen(doc: RideDriverDocument): boolean {
    const car = this.vcCar();
    return car && !car.isActive ? this.isOpen(doc, 'car', car.id) : this.isOpen(doc);
  }

  // ── Car change files (TAS-3560) ──────────────────────────────────────────────

  /** The waiting car change's copy of a file type, if it sent one. */
  changeFileOf(type: string): RideVehicleChangeFile | null {
    return this.vehicleChange()?.files.find((f) => f.type === type) ?? null;
  }

  /** Opens the request's copy in the side viewer (GET …/vehicle-change/files/{type}). */
  openChangeFile(type: string): void {
    const file = this.changeFileOf(type);
    if (file) this.openDocument(file, 'change');
  }

  /** Opens the approval dialog; an edit starts on "keep the current category", a replacement on none. */
  openVehicleChangeApprove(): void {
    this.vcCategory.set(this.vcKind() === 'edit' ? '' : null);
    this.vcCategoryError.set(null);
    this.openConfirm('approveVehicleChange');
  }

  pickVcCategory(key: string): void {
    this.vcCategory.set(key);
    if (this.vcCategoryError()) this.vcCategoryError.set(null);
  }

  /** The confirmation's copy: the car change has its own per kind (edit / replace). */
  confirmCopy(action: ConfirmAction): string {
    if (action !== 'approveVehicleChange') return `d3.ride.drivers.confirm.${action}`;
    // TAS-3565: an edit / replacement of another car does not take the captain offline: its own copy.
    const kind = this.vcKind();
    return `d3.ride.drivers.confirm.approveVehicleChange.${kind !== 'add' && this.vcKeepsOnline() ? `${kind}Other` : kind}`;
  }

  /** The note after a decision; a car request that kept the captain online says so (TAS-3565). */
  private doneKey(action: ReasonAction | ConfirmAction): string {
    if (action === 'approveVehicleChange' || action === 'rejectVehicleChange') {
      if (this.vcKind() === 'add') return `d3.ride.drivers.done.${action}Add`;
      if (action === 'approveVehicleChange' && this.vcKeepsOnline()) return 'd3.ride.drivers.done.approveVehicleChangeOther';
    }
    return `d3.ride.drivers.done.${action}`;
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
    // The details carry the names too: the active car, then the other cars (TAS-3565).
    const v = [this.detail()?.vehicle, ...this.cars().map((c) => c.vehicle)].find((x) => x?.categoryKey === key);
    if (v) return (en ? v.categoryNameEn : v.categoryNameAr) ?? v.categoryNameAr ?? v.categoryNameEn ?? key;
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
      : d.action === 'rejectVehicleChange' ? this.api.rejectVehicleChange(id, reason)
      : this.api.rejectRenewal(id, d.type!, reason);
    // A rejection of a waiting request takes the captain out of the queue.
    const leavesQueue = d.action === 'rejectVehicleChange'
      ? this.fromVehicleChangeQueue()
      : (d.action === 'reject' || d.action === 'rejectDocument') && this.statusKey() === 'pending_review';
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
    if (c.action === 'approveVehicleChange') {
      this.submitVehicleChangeApprove(id);
      return;
    }
    const request =
      c.action === 'approve' ? this.api.approve(id)
      : c.action === 'reinstate' ? this.api.reinstate(id)
      : this.api.approveRenewal(id, c.type!);
    this.run(request, c.action, c.type, c.action === 'approve', () => this.confirmDialog.set(null));
  }

  /**
   * TAS-3560: a replacement sends its chosen category (required while one is active); an edit
   * sends one only when the reviewer picked a different category ('' = keep).
   */
  private submitVehicleChangeApprove(id: string): void {
    const picked = this.vcCategory();
    if (this.vcKind() !== 'edit' && !picked && this.vcCategoryRequired()) {
      this.vcCategoryError.set(this.translate.instant('d3.ride.drivers.errors.categoryPick'));
      queueMicrotask(() => this.host.nativeElement.ownerDocument
        .querySelector<HTMLElement>('.rdr-vc-cats input:checked, .rdr-vc-cats input, .rdr-vc-cats select')?.focus());
      return;
    }
    const categoryKey = picked && picked !== (this.vcKind() === 'edit' ? this.vcBaseCategory() : null) ? picked : null;
    this.run(this.api.approveVehicleChange(id, categoryKey), 'approveVehicleChange', null, this.fromVehicleChangeQueue(),
      () => this.confirmDialog.set(null));
  }

  /** The review was opened from the "car requests" tab: a decided request leaves that list. */
  private fromVehicleChangeQueue(): boolean {
    return this.queue.filter() === 'vehicle_change_pending';
  }

  private run(request: Observable<unknown>, action: ReasonAction | ConfirmAction, type: string | null, leavesQueue: boolean, onDone: () => void): void {
    this.busy.set(true);
    this.dialogError.set(null);
    const id = this.driverId();
    const next = this.queue.neighbors(id).next;
    // Read now: after the decision the request is gone from the page.
    const doneKey = this.doneKey(action);
    request.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        this.busy.set(false);
        onDone();
        if (leavesQueue) this.queue.remove(id);
        this.approvalsBadge.refresh(true);
        // A decided renewal has no renewal file any more: show the document itself.
        const v = this.viewer();
        if (type && v?.type === type && v.source === 'renewal') {
          const doc = this.docOrder().find((d) => d.type === type);
          if (doc) this.openDocument(doc);
        }
        // TAS-3560: a decided car change has no files any more: show the car's own copy.
        if (v?.source === 'change') {
          const doc = this.docOrder().find((d) => d.type === v.type);
          if (doc) this.openDocument(doc);
          else this.closeViewer();
        }
        this.success.set({
          key: doneKey,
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
        if (e.errorCode === 'DRIVER_VEHICLE_CHANGE_NOT_PENDING') {
          // TAS-3560: cancelled by the captain or decided meanwhile: close, say so, show the current state.
          this.reasonDialog.set(null);
          this.confirmDialog.set(null);
          this.notice.set(text);
          this.load(true);
          return;
        }
        if (action === 'approveVehicleChange' && e.target === 'category') {
          // TAS-3560: the category is chosen in this dialog, not in the vehicle card.
          this.vcCategoryError.set(text);
          if (e.errorCode === 'CATEGORY_NOT_AVAILABLE') this.vcCategory.set(this.vcKind() === 'edit' ? '' : null);
          this.loadCategories();
          return;
        }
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
        // BUG-5263: the disabled button dropped focus on <body>: bring it back into the dialog.
        this.focusOpenDialog();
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
      case 'rejected': case 'suspended': case 'account_inactive': case 'account_deleted': return 'is-bad';
      case 'pending_review': return 'is-info';
      default: return '';
    }
  }

  reasonCopy(action: ReasonAction): string {
    return `d3.ride.drivers.reason.${action}`;
  }

  /** A date-only value (expiresOn) or a timestamp, in the page's language. */
  /** A timestamp's day in the page's language ("20 ديسمبر 2026"), in the viewer's time zone. */
  dayLabel(value: string | null): string {
    if (!value) return '—';
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return value;
    const lang = this.translate.currentLang === 'en' ? 'en-GB' : 'ar-u-ca-gregory-nu-latn';
    return new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'long', year: 'numeric' }).format(d);
  }

  /** A timestamp's time only ("7:17 ص"), for rows under a day heading. */
  timeLabel(value: string | null): string {
    if (!value) return '';
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return '';
    const lang = this.translate.currentLang === 'en' ? 'en-GB' : 'ar-u-ca-gregory-nu-latn';
    return new Intl.DateTimeFormat(lang, { hour: 'numeric', minute: '2-digit' }).format(d);
  }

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

  fileKind(doc: Pick<RideDriverDocument, 'contentType'>): string {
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

  /**
   * BUG-5263: after a failed request, focus goes back into the open dialog: the reason field
   * (to edit and retry) or the confirm button. It waits for the next render, when the buttons
   * are enabled again; focus the user has meanwhile put somewhere in the dialog is kept.
   */
  private focusOpenDialog(): void {
    afterNextRender(() => {
      const dialog = this.host.nativeElement.querySelector<HTMLElement>('.rd-dialog');
      if (!dialog || dialog.contains(document.activeElement)) return;
      const target = this.reasonDialog()
        ? dialog.querySelector<HTMLElement>('#rdr-reason')
        : dialog.querySelector<HTMLElement>('.rdr-confirm-go');
      (target ?? dialog.querySelector<HTMLElement>('button:not([disabled])'))?.focus();
    }, { injector: this.injector });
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

/** A car id as part of an element id / selector (ids are GUIDs, but stay safe for anything). */
export function cssId(id: string): string {
  return id.replace(/[^A-Za-z0-9_-]/g, '_');
}

function draftKey(action: string, type: string | null): string {
  return `${action}:${type ?? ''}`;
}
