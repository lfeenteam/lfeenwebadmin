import { CommonModule } from '@angular/common';
import { Component, DestroyRef, HostListener, OnInit, computed, inject, signal } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { HasUnsavedChanges } from 'src/app/guards/unsaved-changes.guard';
import { confirmLeaveUnsaved } from 'src/app/utils/confirm-leave-unsaved.util';
import {
  AbstractControl,
  FormArray,
  FormBuilder,
  ReactiveFormsModule,
  Validators,
} from '@angular/forms';
import {
  ActivatedRoute,
  NavigationCancel,
  NavigationEnd,
  NavigationError,
  NavigationSkipped,
  Router,
  RouterModule,
} from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import {
  EMPTY,
  Subject,
  catchError,
  debounceTime,
  distinctUntilChanged,
  filter,
  map,
  merge,
  of,
  startWith,
  switchMap,
  take,
  tap,
} from 'rxjs';
import { MatSelect } from '@angular/material/select';
import { MaterialModule } from 'src/app/material.module';
import { CoreService } from 'src/app/services/core.service';
import { extractApiErrorMessage, extractApiFieldErrors } from '../../utils/api-error.util';
import { isStaleError, sendableVersion } from 'src/app/guards/stale-state.util';
import { SingleDateCalendarComponent } from '../all-bookings/components/single-date-calendar/single-date-calendar.component';
import { BookingUnitOption, PublishedUnitsPage } from '../all-bookings/interfaces/booking.model';
import { PagedListState, PagedQuery } from '../../utils/paged-list-state';
import { BookingService } from '../all-bookings/services/booking.service';
import { TimeSelectComponent } from './components/time-select/time-select.component';
import {
  OfferExpirationPolicy,
  OfferFormValue,
  PLATFORM_OFFER_BANNER_ACCEPT,
  PLATFORM_OFFER_BANNER_MAX_BYTES,
  PlatformOfferBannerRejection,
  PlatformOfferDetail,
  normalizeDisplayChannel,
  platformOfferBannerRejection,
} from './interfaces/platform-offer.model';
import { PlatformOffersService } from './services/platform-offers.service';
import { appLocale, formatAppNumber } from 'src/app/utils/locale-format.util';
import { PermissionService } from '../../services/permission.service';
import {
  OFFER_DAYS,
  OFFER_LIMITS,
  daysFromApi,
  daysOfWeekValidator,
  dayOf,
  daysToApi,
  todayDay,
  discountValueMaxValidator,
  LoadedExpiration,
  exclusionRowValidator,
  happyHourWindow,
  isOfferId,
  normalizeOfferCode,
  notBlankValidator,
  offerCodeValidator,
  offerFormValidator,
  timeValidator,
  toHhmm,
} from './platform-offer.validators';
import { maxValueValidator, wholeNumberValidator } from '../../utils/number-validators';
import { ForecastOfferPrefill, parseForecastOfferPrefill } from './platform-offer-prefill';
import { AppPluralPipe } from 'src/app/pipes/app-plural.pipe';
import { FieldErrorDirective } from '../../directives/field-error.directive';
import { DashboardEmptyComponent } from 'src/app/components/dashboard3/dashboard-empty/dashboard-empty.component';
import { NumericInputDirective } from '../../directives/numeric-input.directive';

/** A whole number from 0 to `max` (the API binds these fields as int). */
const wholeCount = (max: number) => [Validators.min(0), maxValueValidator(max), wholeNumberValidator];

@Component({
  selector: 'app-platform-offer-form',
  standalone: true,
  imports: [
    CommonModule,
    ReactiveFormsModule,
    RouterModule,
    TranslateModule,
    TablerIconsModule,
    MaterialModule,
    SingleDateCalendarComponent,
    TimeSelectComponent,
    AppPluralPipe,
    FieldErrorDirective,
    DashboardEmptyComponent,
    NumericInputDirective
  ],
  templateUrl: './platform-offer-form.component.html',
  styleUrls: ['./platform-offers.component.scss', './platform-offers-layout.scss'],
})
export class PlatformOfferFormComponent implements OnInit, HasUnsavedChanges {
  private dialog = inject(MatDialog);
  readonly messageTypes = ['None', 'NotFound', 'NotStarted', 'Expired', 'UsageLimitReached', 'UserUsageLimitReached', 'InvalidUnit', 'StayPeriodMismatch', 'MinDaysBeforeArrivalNotMet', 'MinStayDaysNotMet', 'MaxStayDaysExceeded', 'PaymentMethodNotAllowed', 'ExclusionPeriodConflict', 'MinAmountNotMet', 'DayOfWeekMismatch', 'HappyHourMismatch', 'ChannelMMismatch', 'StayDayOfWeekMismatch'];
  private fb = inject(FormBuilder);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private service = inject(PlatformOffersService);
  private bookingService = inject(BookingService);
  private core = inject(CoreService);
  private tr = inject(TranslateService);
  private toast = inject(ToastrService);
  private code$ = new Subject<string>();
  private destroyRef = inject(DestroyRef);
  private destroyed = false;
  private reload$ = new Subject<void>();
  private perms = inject(PermissionService);
  /**
   * BUG-2739 / BUG-4090: saving a new offer needs PlatformOffers.Create (POST) and
   * saving an existing one PlatformOffers.Update (PUT) — the routes check the same.
   */
  private readonly can = computed(() => this.perms.actions('platformoffers'));
  canManage(): boolean {
    return this.id === undefined ? this.can().create : this.can().update;
  }
  /**
   * BUG-4171: the unit picker searches GET units (Units.View), which PlatformOffers.Create/
   * Update don't imply. Without it the search isn't sent (it would only answer 403),
   * "Specific units" can't be picked for a new scope, and a note says why. An offer that
   * already has specific units keeps them — their names come with the offer itself.
   */
  readonly canListUnits = computed(() => this.perms.has('Units.View'));
  dir =computed(() => this.core.getOptionsSignal()().dir);
  id?: number;
  loading = signal(false);
  saving = signal(false);
  error = signal('');
  /** BUG-2991: /:id/edit for an id that is not an offer (bad id, or the server answered 404). */
  notFound = signal(false);
  open = signal(new Set(['basics']));
  /** TAS-3223: the stay period came from a forecast opportunity (shown as a note). */
  forecastPrefill = signal<ForecastOfferPrefill | null>(null);
  banner?: File;
  preview = signal('');
  /** BUG-3358: why the last picked banner was refused (the previous image stays). */
  bannerError = signal<PlatformOfferBannerRejection | null>(null);
  readonly bannerAccept = PLATFORM_OFFER_BANNER_ACCEPT;
  readonly bannerMaxMb = PLATFORM_OFFER_BANNER_MAX_BYTES / (1024 * 1024);
  codeState = signal<'idle' | 'checking' | 'ok' | 'taken'>('idle');
  /** Units found by the current server search (all loaded pages of it). */
  unitResults = signal<BookingUnitOption[]>([]);
  unitTotal = signal(0);
  unitHasMore = signal(false);
  unitsLoading = signal(false);
  unitsFailed = signal(false);
  /** The text in the picker's search box. */
  unitSearchText = signal('');
  /**
   * Which page to ask for next and what a failed page means (BUG-4205: a failed page is
   * retried, never skipped). The signals above mirror it for the template.
   */
  private unitPaging = new PagedListState<BookingUnitOption>();
  private unitSearch$ = new Subject<string>();
  private unitLoad$ = new Subject<PagedQuery>();
  /**
   * Names of every unit seen so far — search results and the offer's saved units —
   * so a selected unit keeps its name after the search moves on.
   */
  private unitLabels = new Map<number, string>();
  readonly limits = OFFER_LIMITS;
  days = OFFER_DAYS;
  /** BUG-3736: the expiration policy + total limit the edited offer came with. */
  private loadedExpiration: LoadedExpiration | null = null;
  /** TAS-3308: the version the edited offer was loaded with, sent back with the save. */
  private loadedVersion: string | number | null = null;
  form = this.fb.group(
    {
      internalNameAr: ['', [Validators.required, notBlankValidator, Validators.maxLength(OFFER_LIMITS.nameMax)]],
      internalNameEn: ['', [Validators.required, notBlankValidator, Validators.maxLength(OFFER_LIMITS.nameMax)]],
      externalNameAr: ['', Validators.maxLength(OFFER_LIMITS.nameMax)],
      externalNameEn: ['', Validators.maxLength(OFFER_LIMITS.nameMax)],
      descriptionAr: ['', Validators.maxLength(OFFER_LIMITS.descriptionMax)],
      descriptionEn: ['', Validators.maxLength(OFFER_LIMITS.descriptionMax)],
      triggerType: ['Automatic', Validators.required],
      code: [''],
      discountType: ['Percentage', Validators.required],
      discountValue: [
        null as number | null,
        [Validators.required, Validators.min(0.01), discountValueMaxValidator],
      ],
      maxDiscountAmount: [null as number | null, [Validators.min(0), maxValueValidator(OFFER_LIMITS.amountMax)]],
      appliedTo: ['AllUnits', Validators.required],
      unitIds: [[] as number[]],
      offerStartDate: [''],
      offerEndDate: [''],
      offerDaysOfWeek: ['', daysOfWeekValidator],
      happyHourStart: ['', timeValidator],
      happyHourEnd: ['', timeValidator],
      stayStartDate: [''],
      stayEndDate: [''],
      stayDaysOfWeek: ['', daysOfWeekValidator],
      maxTotalUsage: [null as number | null, wholeCount(OFFER_LIMITS.usageMax)],
      maxDailyUsage: [null as number | null, wholeCount(OFFER_LIMITS.usageMax)],
      maxDailyUsagePerUser: [null as number | null, wholeCount(OFFER_LIMITS.usageMax)],
      maxTotalUsagePerUser: [null as number | null, wholeCount(OFFER_LIMITS.usageMax)],
      minDaysBeforeArrival: [null as number | null, wholeCount(OFFER_LIMITS.arrivalDaysMax)],
      minStayDays: [null as number | null, wholeCount(OFFER_LIMITS.stayDaysMax)],
      maxStayDays: [null as number | null, wholeCount(OFFER_LIMITS.stayDaysMax)],
      allowedPaymentMethods: [''],
      minBookingAmount: [null as number | null, [Validators.min(0), maxValueValidator(OFFER_LIMITS.amountMax)]],
      displayChannel: ['All', Validators.required],
      canBeCombined: [false],
      // BUG-3660: no policy by default — null isn't sent, so the API picks it
      // (by date when there's no total usage limit).
      expirationPolicy: [null as OfferExpirationPolicy | null],
      loyaltyPointsMultiplier: [1, Validators.min(0)],
      exclusionPeriods: this.fb.array([]),
      customMessages: this.fb.array([]),
      offerTerms: this.fb.array([]),
    },
    { validators: offerFormValidator(() => !this.id, () => this.loadedExpiration) },
  );
  /** The empty form's values, to start over when the URL moves to another offer. */
  private readonly emptyValue = this.form.getRawValue();
  get exclusions() {
    return this.form.controls.exclusionPeriods as FormArray;
  }
  get messages() {
    return this.form.controls.customMessages as FormArray;
  }
  get terms() {
    return this.form.controls.offerTerms as FormArray;
  }
  private selectedUnitIds = toSignal(
    this.form.controls.unitIds.valueChanges.pipe(
      startWith(this.form.controls.unitIds.value),
      map((ids) => ids ?? []),
    ),
    { initialValue: [] as number[] },
  );
  /**
   * Options of the unit picker: the selected units the current results don't hold
   * first, then the results. Every selected id must keep an option — mat-select only
   * reports the values of its options, so a selected id without one would be dropped
   * from the offer on the next click.
   */
  unitOptions = computed<BookingUnitOption[]>(() => {
    const results = this.unitResults();
    const shown = new Set(results.map((u) => u.id));
    const kept = this.selectedUnitIds()
      .filter((id) => !shown.has(id))
      .map((id) => ({ id, name: this.unitLabel(id), propertyId: 0 }));
    return [...kept, ...results];
  });
  selectedUnitCount = computed(() => this.selectedUnitIds().length);
  enumLabel(value: string | null | undefined): string {
    if (value === null || value === undefined || value === '') return '—';
    const key = `d3.platformOffers.enums.${value}`;
    const label = this.tr.instant(key);
    return label === key ? '—' : label;
  }
  ngOnInit() {
    this.destroyRef.onDestroy(() => (this.destroyed = true));
    this.syncCodeValidators();
    this.form.controls.triggerType.valueChanges.subscribe(() =>
      this.syncCodeValidators(),
    );
    // The max of discountValue depends on the type, so re-check it on change.
    this.form.controls.discountType.valueChanges.subscribe(() =>
      this.form.controls.discountValue.updateValueAndValidity(),
    );
    // Exclusion rows must stay inside the offer period.
    const recheckExclusions = () =>
      this.exclusions.controls.forEach((r) => r.updateValueAndValidity());
    this.form.controls.offerStartDate.valueChanges.subscribe(recheckExclusions);
    this.form.controls.offerEndDate.valueChanges.subscribe(recheckExclusions);
    this.code$
      .pipe(
        debounceTime(450),
        distinctUntilChanged(),
        switchMap((code) => this.service.checkCode(code)),
      )
      .subscribe({
        next: (r) => this.codeState.set(r.isAvailable ? 'ok' : 'taken'),
        error: () => this.codeState.set('idle'),
      });
    this.initUnitPicker();
    this.watchOfferId();
  }

  /**
   * Follows the id in the URL: going from /2/edit to /3/edit reuses this component,
   * so the form starts over and is filled with the offer the URL now names.
   */
  private watchOfferId() {
    const id$ = this.route.paramMap.pipe(
      map((p) => {
        const raw = p.get('id');
        return raw ? +raw : undefined;
      }),
      distinctUntilChanged(),
      tap((id) => {
        this.resetFor(id);
        if (id === undefined) this.applyForecastPrefill();
      }),
    );
    merge(id$, this.reload$.pipe(map(() => this.id)))
      .pipe(
        // A newer id cancels the request of the previous one, so a late answer
        // for the old offer never fills the form of the new one.
        switchMap((id) => {
          if (id === undefined) return EMPTY; // /create
          this.error.set('');
          this.notFound.set(false);
          // BUG-2991: a non-numeric id (e.g. a GUID) can't be an offer — don't ask for "NaN".
          if (!isOfferId(id)) {
            this.notFound.set(true);
            return EMPTY;
          }
          this.loading.set(true);
          return this.service.get(id).pipe(
            tap({
              next: (d) => {
                this.patch(d);
                this.loadedVersion = sendableVersion(d.version);
                this.loading.set(false);
              },
              error: (e) => {
                if (e?.status === 404) {
                  this.notFound.set(true);
                  this.loading.set(false);
                  return;
                }
                this.error.set(
                  extractApiErrorMessage(
                    e,
                    this.tr.instant('d3.platformOffers.errors.detail'),
                  ),
                );
                this.loading.set(false);
              },
            }),
            catchError(() => EMPTY),
          );
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe();
  }

  /** Clears everything that belonged to the offer shown before. */
  private resetFor(id: number | undefined) {
    this.id = id;
    this.loadedExpiration = null;
    this.loadedVersion = null;
    this.loading.set(false);
    this.error.set('');
    this.notFound.set(false);
    this.submitted = false;
    this.banner = undefined;
    this.setPreview('');
    this.bannerError.set(null);
    this.codeState.set('idle');
    this.open.set(new Set(['basics']));
    this.exclusions.clear();
    this.messages.clear();
    this.terms.clear();
    this.form.reset(structuredClone(this.emptyValue));
    this.syncCodeValidators();
    this.forecastPrefill.set(null);
    this.saved = false;
    this.markClean();
  }

  /**
   * TAS-3223: opened from a forecast opportunity on the CEO dashboard — start with that
   * stay period and open its section. The values stay editable; nothing is saved until
   * the admin saves the offer.
   */
  private applyForecastPrefill() {
    const prefill = parseForecastOfferPrefill(this.route.snapshot.queryParamMap);
    if (!prefill) return;
    this.form.patchValue({ stayStartDate: prefill.stayStartDate, stayEndDate: prefill.stayEndDate });
    this.open.set(new Set(['basics', 'stay']));
    this.forecastPrefill.set(prefill);
    // The prefilled stay period isn't the admin's edit: leaving right away doesn't ask.
    this.markClean();
  }

  /**
   * The unit picker searches published units on the server a page at a time:
   * the platform has far more units than one page holds (the API caps a page at 100).
   */
  private initUnitPicker() {
    this.unitSearch$
      .pipe(
        debounceTime(350),
        map((s) => s.trim()),
        distinctUntilChanged(),
      )
      .subscribe((search) => this.unitLoad$.next(this.unitPaging.first(search)));
    this.unitLoad$
      .pipe(
        // BUG-4171: no unit search without Units.View.
        filter(() => this.canListUnits()),
        // A newer search or page cancels the one in flight, so stale results never land.
        switchMap((q) => {
          this.unitPaging.begin(q);
          this.unitsLoading.set(true);
          this.unitsFailed.set(false);
          return this.bookingService
            .searchPublishedUnits({ search: q.search, page: q.page })
            .pipe(
              map((r): PublishedUnitsPage | null => r),
              catchError(() => of(null)),
              map((r) => ({ q, r })),
            );
        }),
      )
      .subscribe(({ q, r }) => {
        if (!r) {
          this.unitPaging.fail(q);
        } else {
          r.items.forEach((u) => this.unitLabels.set(u.id, u.name));
          this.unitPaging.succeed(q, r);
        }
        const p = this.unitPaging;
        this.unitsLoading.set(p.loading);
        this.unitsFailed.set(p.failed);
        this.unitResults.set(p.items);
        this.unitTotal.set(p.total);
        this.unitHasMore.set(p.hasMore);
      });
    this.unitLoad$.next(this.unitPaging.first(''));
  }

  unitSearchChanged(value: string) {
    this.unitSearchText.set(value);
    this.unitSearch$.next(value);
  }

  /** Scroll / «more»: the page after the last one that arrived — never while loading or after a failure (BUG-4205). */
  loadMoreUnits(e?: Event) {
    e?.stopPropagation();
    const q = this.unitPaging.next();
    if (q) this.unitLoad$.next(q);
  }

  /** Asks again for the very page that failed. */
  retryUnits(e?: Event) {
    e?.stopPropagation();
    this.unitLoad$.next(this.unitPaging.retry());
  }

  private unitPanelScroll?: { el: HTMLElement; fn: () => void };

  /**
   * On open: focus the search box and load the next page when the list is scrolled
   * near its end. The panel lives in an overlay, so the listener is added by hand.
   */
  unitPickerToggled(open: boolean, select: MatSelect, input: HTMLInputElement) {
    const panelEl = this.unitPanelScroll?.el;
    this.unitPanelScroll?.el.removeEventListener('scroll', this.unitPanelScroll.fn);
    this.unitPanelScroll = undefined;
    if (!open) {
      this.restoreUnitPickerFocus(select, panelEl);
      return;
    }
    setTimeout(() => input.focus());
    const el = select.panel?.nativeElement as HTMLElement | undefined;
    if (!el) return;
    const fn = () => {
      if (el.scrollTop + el.clientHeight >= el.scrollHeight - 48) this.loadMoreUnits();
    };
    el.addEventListener('scroll', fn, { passive: true });
    this.unitPanelScroll = { el, fn };
  }

  /** Keys the search box hands on to mat-select (its panel listens for keydown). */
  private static readonly UNIT_PICKER_KEYS = new Set([
    'ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Enter', 'Escape', 'Tab',
  ]);

  /**
   * BUG-4218: arrows/Page keys move the active unit, Enter toggles it, Escape and Tab
   * close the panel — all handled by mat-select once the event reaches its panel.
   * Text keys stay in the search box (letters would trigger type-ahead); Space stays
   * there too, since unit names contain spaces, and only toggles the active unit when
   * the box is empty. Home/End keep moving the caret.
   */
  unitSearchKeydown(e: KeyboardEvent, input: HTMLInputElement) {
    if (PlatformOfferFormComponent.UNIT_PICKER_KEYS.has(e.key)) return;
    if (e.key === ' ' && !input.value) return;
    e.stopPropagation();
  }

  /** After a unit is picked mat-select focuses its trigger; keep typing in the search box. */
  unitPicked(select: MatSelect, input: HTMLInputElement) {
    if (select.panelOpen) setTimeout(() => select.panelOpen && input.focus());
  }

  /**
   * mat-select assumes focus never left its trigger, so closing doesn't restore it.
   * Ours sat in the search box inside the overlay: when that goes, focus would fall
   * to <body>. Put it back on the select — but leave it alone if it already moved on
   * (e.g. Tab to the next field).
   */
  private restoreUnitPickerFocus(select: MatSelect, panel?: HTMLElement) {
    const active = document.activeElement;
    if (!active || active === document.body || !active.isConnected || panel?.contains(active)) {
      select.focus();
    }
  }

  private unitLabel(id: number) {
    return this.unitLabels.get(id) ?? `#${id}`;
  }
  // ── Steps row + section states (display only) ──

  readonly offerDays = OFFER_DAYS;
  readonly optionalSections = ['stay', 'usage', 'exclusions', 'messages', 'terms'];
  readonly stepGroups: { k: string; secs: string[]; optional?: boolean }[] = [
    { k: 'basics', secs: ['basics'] },
    { k: 'discountScope', secs: ['discount', 'scope'] },
    { k: 'timingStay', secs: ['timing', 'stay'] },
    { k: 'limitsSettings', secs: ['usage', 'settings'] },
    { k: 'content', secs: ['exclusions', 'messages', 'terms'], optional: true },
  ];
  private readonly sectionControls: Record<string, string[]> = {
    basics: ['internalNameAr', 'internalNameEn', 'externalNameAr', 'externalNameEn', 'descriptionAr', 'descriptionEn'],
    discount: ['triggerType', 'code', 'discountType', 'discountValue', 'maxDiscountAmount'],
    scope: ['appliedTo', 'unitIds'],
    timing: ['offerStartDate', 'offerEndDate', 'offerDaysOfWeek', 'happyHourStart', 'happyHourEnd'],
    stay: ['stayStartDate', 'stayEndDate', 'stayDaysOfWeek', 'minDaysBeforeArrival', 'minStayDays', 'maxStayDays'],
    usage: ['maxTotalUsage', 'maxDailyUsage', 'maxDailyUsagePerUser', 'maxTotalUsagePerUser'],
    settings: ['allowedPaymentMethods', 'minBookingAmount', 'displayChannel', 'expirationPolicy', 'canBeCombined'],
    exclusions: ['exclusionPeriods'],
    messages: ['customMessages'],
    terms: ['offerTerms'],
  };
  /** The step whose sections are on screen (scroll-spy). */
  currentStep = signal(0);

  /** 'err' once a field in it is invalid and touched (or after a save attempt); 'done' when valid. */
  sectionState(k: string): 'err' | 'done' | 'idle' {
    const names = this.sectionControls[k] ?? [];
    const cross = this.form.errors?.['fields'] ?? {};
    let touched = this.submitted;
    let bad = false;
    for (const n of names) {
      const c = this.form.get(n);
      if (!c) continue;
      if (c.touched || c.dirty) touched = true;
      if (c.invalid || cross[n]) bad = true;
    }
    if (k === 'discount' && this.codeState() === 'taken') return 'err';
    if (bad) return touched ? 'err' : 'idle';
    // ✓ only once something in the section was actually entered (a value other than the
    // form's default) — an untouched section with nothing chosen stays neutral.
    return names.some((n) => this.isFilled(n)) ? 'done' : 'idle';
  }

  /** Defaults the form starts with: keeping them is not "filling" the field. */
  private readonly fieldDefaults: Record<string, unknown> = {
    triggerType: 'Automatic',
    discountType: 'Percentage',
    appliedTo: 'AllUnits',
    displayChannel: 'All',
    expirationPolicy: null,
    canBeCombined: false,
  };

  private isFilled(name: string): boolean {
    const v = this.form.get(name)?.value;
    if (Array.isArray(v)) return v.length > 0;
    if (v === null || v === undefined || `${v}`.trim() === '') return false;
    return !(name in this.fieldDefaults) || v !== this.fieldDefaults[name];
  }

  stepState(g: { secs: string[] }): 'err' | 'done' | 'idle' {
    const states = g.secs.map((k) => this.sectionState(k));
    if (states.includes('err')) return 'err';
    return states.includes('done') ? 'done' : 'idle';
  }

  /** Opens the step's sections and scrolls to the first one. */
  goStep(i: number) {
    const g = this.stepGroups[i];
    if (!g) return;
    this.open.update((set) => new Set([...set, ...g.secs]));
    this.currentStep.set(i);
    setTimeout(() => document.getElementById('po-sec-' + g.secs[0])?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  }

  private onAnyScroll = () => {
    if (this.spyQueued) return;
    this.spyQueued = true;
    requestAnimationFrame(() => {
      this.spyQueued = false;
      let cur = 0;
      this.stepGroups.forEach((g, i) => {
        const el = document.getElementById('po-sec-' + g.secs[0]);
        if (el && el.getBoundingClientRect().top < 220) cur = i;
      });
      if (cur !== this.currentStep()) this.currentStep.set(cur);
    });
  };
  private spyQueued = false;
  /** Listens on every scroll container (capture), since the page may scroll inside the layout. */
  private readonly scrollSpy = (() => {
    document.addEventListener('scroll', this.onAnyScroll, true);
    this.destroyRef.onDestroy(() => document.removeEventListener('scroll', this.onAnyScroll, true));
    return true;
  })();

  hasDay(name: 'offerDaysOfWeek' | 'stayDaysOfWeek', day: string): boolean {
    const v = `${this.form.get(name)?.value ?? ''}`.toLowerCase();
    return v.split(',').map((p) => p.trim()).includes(day.toLowerCase());
  }

  /** No day picked means the offer runs every day (sent as "All"), so "كل الأيام" shows as on. */
  isAllDays(name: 'offerDaysOfWeek' | 'stayDaysOfWeek'): boolean {
    return `${this.form.get(name)?.value ?? ''}`.trim() === '';
  }

  /** "كل الأيام" clears the specific days. */
  setAllDays(name: 'offerDaysOfWeek' | 'stayDaysOfWeek') {
    const c = this.form.get(name);
    if (!c || this.isAllDays(name)) return;
    c.setValue('');
    c.markAsDirty();
    c.markAsTouched();
  }

  /** Writes the same CSV the text input used to take ("Sat,Sun"), in week order. */
  toggleDay(name: 'offerDaysOfWeek' | 'stayDaysOfWeek', day: string) {
    const c = this.form.get(name);
    if (!c) return;
    const set = new Set(`${c.value ?? ''}`.split(',').map((p) => p.trim().toLowerCase()).filter(Boolean));
    set.has(day.toLowerCase()) ? set.delete(day.toLowerCase()) : set.add(day.toLowerCase());
    c.setValue(OFFER_DAYS.filter((d) => set.has(d.toLowerCase())).join(','));
    c.markAsDirty();
    c.markAsTouched();
  }

  requiredChecks(): { label: string; ok: boolean }[] {
    const ok = (n: string) => !!this.form.get(n)?.valid && `${this.form.get(n)?.value ?? ''}`.trim() !== '';
    const list = [
      { label: 'd3.platformOffers.layout.checks.names', ok: ok('internalNameAr') && ok('internalNameEn') },
      { label: 'd3.platformOffers.layout.checks.value', ok: ok('discountValue') },
    ];
    if (this.form.value.triggerType === 'Coupon') {
      list.push({ label: 'd3.platformOffers.layout.checks.code', ok: ok('code') && this.codeState() !== 'taken' });
    }
    if (this.form.value.appliedTo === 'SpecificUnits') {
      list.push({ label: 'd3.platformOffers.layout.checks.units', ok: (this.form.value.unitIds?.length ?? 0) > 0 });
    }
    return list;
  }

  missingCount(): number {
    return this.requiredChecks().filter((c) => !c.ok).length;
  }

  toggle(k: string) {
    this.open.update((s) => {
      const n = new Set(s);
      n.has(k) ? n.delete(k) : n.add(k);
      return n;
    });
  }
  isOpen(k: string) {
    return this.open().has(k);
  }
  load() {
    this.reload$.next();
  }
  patch(d: PlatformOfferDetail) {
    const date = (v?: string | null) => (v ? v.slice(0, 16) : '');
    // The saved units may be outside the loaded search results — name them from the
    // offer itself so they show (and stay selected) in the picker.
    const rtl = this.dir() === 'rtl';
    d.offerUnits.forEach((u) => {
      const title = (rtl ? u.unitTitleAr || u.unitTitleEn : u.unitTitleEn || u.unitTitleAr)?.trim();
      if (!this.unitLabels.has(u.unitId))
        this.unitLabels.set(u.unitId, title || u.unitExternalId || `#${u.unitId}`);
    });
    // Set before patching: the form re-validates while the values land.
    const loadedTotal = d.maxTotalUsage;
    this.loadedExpiration = {
      policy: d.expirationPolicy ?? null,
      maxTotalUsage:
        loadedTotal === null || loadedTotal === undefined || `${loadedTotal}` === '' ? null : Number(loadedTotal),
    };
    this.form.patchValue({
      ...d,
      offerStartDate: date(d.offerStartDate),
      offerEndDate: date(d.offerEndDate),
      stayStartDate: date(d.stayStartDate),
      stayEndDate: date(d.stayEndDate),
      // The API sends "22:00:00"; the picker and labels work in "22:00".
      happyHourStart: toHhmm(d.happyHourStart),
      happyHourEnd: toHhmm(d.happyHourEnd),
      unitIds: d.offerUnits.map((u) => u.unitId),
      // Older API builds send the channel as its number ("1") — map it back to the
      // name so editing an offer keeps its channel; only a truly unknown value is cleared.
      displayChannel: normalizeDisplayChannel(d.displayChannel) ?? '',
      // The API stores days as "1" / "6,0" / "All"; the day buttons work with names (BUG-3955).
      offerDaysOfWeek: daysFromApi(d.offerDaysOfWeek),
      stayDaysOfWeek: daysFromApi(d.stayDaysOfWeek),
    } as any);
    this.banner = undefined;
    this.setPreview(d.banner || '');
    this.bannerError.set(null);
    // Replace, never append: a retry or another offer must not duplicate the rows.
    this.exclusions.clear();
    this.messages.clear();
    this.terms.clear();
    d.exclusionPeriods.forEach((x) => this.exclusions.push(this.exclusion(x)));
    d.customMessages.forEach((x) => this.messages.push(this.message(x)));
    d.offerTerms.forEach((x) => this.terms.push(this.term(x)));
    // The offer as loaded is the starting point for "unsaved changes".
    this.markClean();
  }
  /** BUG-3358: check the banner as soon as it's picked (same rules as the server), so a
   * GIF or a >10 MB image is refused here instead of after the five steps and "Save". */
  file(e: Event) {
    const input = e.target as HTMLInputElement;
    const f = input.files?.[0];
    // Clear the input so picking the same file again (e.g. after fixing it) fires change.
    input.value = '';
    if (!f) return;
    const rejection = platformOfferBannerRejection(f);
    this.bannerError.set(rejection);
    if (rejection) return;
    this.banner = f;
    this.setPreview(URL.createObjectURL(f));
  }
  /** Swaps the preview and frees the previous local (blob:) preview URL. */
  private setPreview(url: string) {
    const old = this.preview();
    if (old && old !== url && old.startsWith('blob:')) URL.revokeObjectURL(old);
    this.preview.set(url);
  }
  lang() {
    return this.router.url.split('/')[1] || 'ar';
  }
  datePart(c: AbstractControl | null) {
    const v = (c?.value as string) || '';
    return v ? v.slice(0, 10) : '';
  }
  timePart(c: AbstractControl | null) {
    const v = (c?.value as string) || '';
    return v.length >= 16 ? v.slice(11, 16) : '';
  }
  // Dirty before the value: the form validator checks a date changed in this edit
  // against today, and it runs on setValue.
  setDatePart(c: AbstractControl | null, iso: string) {
    if (!c) return;
    c.markAsDirty();
    c.setValue(`${iso}T${this.timePart(c) || '00:00'}`);
  }
  setTimePart(c: AbstractControl | null, time: string) {
    if (!c) return;
    const datePart = this.datePart(c) || this.todayIso();
    c.markAsDirty();
    c.setValue(time ? `${datePart}T${time}` : datePart);
  }
  /**
   * First day a calendar can pick: today, or a later day it must not precede (the
   * start, for an end date). A saved past value still shows as selected. Only a lower
   * bound — an upper one would grey out every later day with no reason shown.
   */
  notBefore(...after: unknown[]): string {
    return [todayDay(), ...after.map(dayOf)].reduce((a, b) => (b > a ? b : a));
  }
  private todayIso() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  /**
   * Sets an exclusion day (BUG-4170). Exclusion periods are whole days, so the value
   * is the date alone ("YYYY-MM-DD") — the API applies only the date.
   */
  setDay(c: AbstractControl | null, iso: string) {
    if (!c) return;
    // Dirty first: the row validator checks a changed day against today.
    c.markAsDirty();
    c.setValue(iso);
    // A start picked after the row's end moves the end to the same day (one night),
    // instead of leaving the row red until the end is picked again.
    const end = c.parent?.get('endDate');
    if (end && c === c.parent?.get('startDate') && dayOf(end.value) && dayOf(end.value) < iso) {
      end.markAsDirty();
      end.setValue(iso);
    }
  }
  dateTimeLabel(c: AbstractControl | null) {
    const formatted = this.dateLabel(c);
    return formatted
      ? `${formatted} - ${this.formatTime12(this.timePart(c) || '00:00')}`
      : '';
  }
  /** "15 Dec 2026" — the day alone, for the exclusion periods. */
  dateLabel(c: AbstractControl | null) {
    const iso = this.datePart(c);
    if (!iso) return '';
    const [y, m, d] = iso.split('-').map(Number);
    const locale = appLocale(this.dir() === 'rtl' ? 'ar' : 'en');
    return new Intl.DateTimeFormat(locale, {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    }).format(new Date(y, m - 1, d));
  }
  timeLabel(hhmm: string | null | undefined) {
    return hhmm ? this.formatTime12(hhmm) : '';
  }

  /**
   * Sets one end of the happy hour. Both ends are re-validated (clearing a server
   * error left on either) and touched, so "set both" shows under the start field.
   */
  setHappyHour(name: 'happyHourStart' | 'happyHourEnd', time: string) {
    const { happyHourStart, happyHourEnd } = this.form.controls;
    this.form.controls[name].setValue(time);
    [happyHourStart, happyHourEnd].forEach((c) => {
      c.markAsTouched();
      c.updateValueAndValidity({ emitEvent: false });
    });
    this.form.updateValueAndValidity();
  }

  /**
   * "From 22:00 to 02:00 (next day)" — or with the "available" prefix for the summary,
   * matching the offer conditions text from the API. '' until the window is valid.
   */
  happyHourText(prefix: 'hint' | 'summary' = 'hint'): string {
    const w = happyHourWindow(
      this.form.controls.happyHourStart.value,
      this.form.controls.happyHourEnd.value,
    );
    if (!w) return '';
    return this.tr.instant(
      `d3.platformOffers.happyHour.${prefix}${w.overnight ? 'NextDay' : ''}`,
      { start: w.start, end: w.end },
    );
  }
  private formatTime12(hhmm: string) {
    const [hStr, m] = hhmm.split(':');
    const h24 = Number(hStr) || 0;
    const isAm = h24 < 12;
    let h12 = h24 % 12;
    if (h12 === 0) h12 = 12;
    const period =
      this.dir() === 'rtl' ? (isAm ? 'صباحًا' : 'مساءً') : isAm ? 'AM' : 'PM';
    return `${String(h12).padStart(2, '0')}:${m} ${period}`;
  }
  listLink() {
    return ['/', this.lang(), 'd3', 'platform-offers'];
  }
  /**
   * Shows the code upper-cased as it is typed (the API stores it that way, BUG-0900)
   * and checks availability for the normalized code, not the raw text.
   */
  codeChanged(input: HTMLInputElement) {
    const upper = input.value.toUpperCase();
    if (upper !== input.value) {
      const { selectionStart, selectionEnd } = input;
      this.form.controls.code.setValue(upper);
      input.setSelectionRange(selectionStart, selectionEnd);
    }
    const code = normalizeOfferCode(upper);
    if (this.form.value.triggerType === 'Coupon' && code.length > 2) {
      this.codeState.set('checking');
      this.code$.next(code);
    } else this.codeState.set('idle');
  }

  /** The form value with text trimmed and the coupon code normalized, as it is sent. */
  private cleanValue(): OfferFormValue {
    const trim = (o: Record<string, unknown>) =>
      Object.fromEntries(
        Object.entries(o).map(([k, v]) => [k, typeof v === 'string' ? v.trim() : v]),
      );
    const raw = this.form.getRawValue() as Record<string, unknown>;
    const rows = (k: string) => (raw[k] as Record<string, unknown>[]).map(trim);
    return {
      ...trim(raw),
      code: normalizeOfferCode(raw['code']),
      // Names → the API's numbers (0 = Sunday); no day picked is sent as "All" (BUG-3955).
      offerDaysOfWeek: daysToApi(raw['offerDaysOfWeek']),
      stayDaysOfWeek: daysToApi(raw['stayDaysOfWeek']),
      exclusionPeriods: rows('exclusionPeriods'),
      customMessages: rows('customMessages'),
      offerTerms: rows('offerTerms'),
    } as unknown as OfferFormValue;
  }
  exclusion(v: any = {}) {
    return this.fb.group(
      {
        id: [v.id],
        // Whole days (BUG-4170): a loaded "2026-09-16T00:00:00" becomes "2026-09-16".
        startDate: [dayOf(v.startDate), Validators.required],
        endDate: [dayOf(v.endDate), Validators.required],
        reason: [v.reason || '', Validators.maxLength(OFFER_LIMITS.nameMax)],
      },
      { validators: exclusionRowValidator },
    );
  }
  message(v: any = {}) {
    return this.fb.group({
      id: [v.id],
      type: [v.type || 'None', Validators.required],
      messageAr: [v.messageAr || '', [Validators.required, notBlankValidator, Validators.maxLength(OFFER_LIMITS.messageMax)]],
      messageEn: [v.messageEn || '', [Validators.required, notBlankValidator, Validators.maxLength(OFFER_LIMITS.messageMax)]],
    });
  }
  term(v: any = {}) {
    return this.fb.group({
      id: [v.id],
      termAr: [v.termAr || '', [Validators.required, notBlankValidator, Validators.maxLength(OFFER_LIMITS.termMax)]],
      termEn: [v.termEn || '', [Validators.required, notBlankValidator, Validators.maxLength(OFFER_LIMITS.termMax)]],
      order: [
        v.order ?? this.terms.length + 1,
        [
          Validators.required,
          Validators.min(1),
          maxValueValidator(OFFER_LIMITS.orderMax),
          wholeNumberValidator,
        ],
      ],
    });
  }
  /** True once the user has touched an invalid control — drives the inline error text. */
  showError(control: AbstractControl | null | undefined): boolean {
    return !!control && control.invalid && control.touched;
  }

  /**
   * Translated error for a field, or '' when it is valid / untouched.
   * Checks the control's own errors first, then the cross-field form errors.
   */
  fieldError(name: string): string {
    const c = this.form.get(name);
    if (!c || !(c.touched || c.dirty || this.submitted)) return '';
    const key = (k: string, p?: object) =>
      this.tr.instant(`d3.platformOffers.validation.${k}`, p);
    const e = c.errors;
    if (e) {
      if (e['server']) return e['server'];
      if (e['required']) return key('required');
      if (e['maxlength'])
        return key('maxLength', { max: e['maxlength'].requiredLength });
      if (e['min'])
        return key(e['min'].min > 0 ? 'positive' : 'notNegative');
      if (e['maxValue']) return key('maxValue', { max: this.formatLimit(e['maxValue'].max) });
      if (e['wholeNumber']) return key('wholeNumber');
      if (e['codePattern']) return key('codePattern');
      if (e['days']) return key('days');
      if (e['time']) return key('time');
    }
    const cross = this.form.errors?.['fields']?.[name];
    return cross
      ? key(cross, { years: OFFER_LIMITS.maxYearsAhead })
      : '';
  }

  /** Translated error for an exclusion row. */
  rowError(row: AbstractControl): string {
    if (!(row.touched || row.dirty || this.submitted) || row.valid) return '';
    const k = (['exclusionRange', 'exclusionPast', 'exclusionOutside'] as const).find(
      (e) => row.hasError(e),
    ) ?? (row.get('reason')?.hasError('maxlength') ? 'maxLength' : 'rowIncomplete');
    return this.tr.instant(`d3.platformOffers.validation.${k}`, {
      max: OFFER_LIMITS.nameMax,
    });
  }

  /** Error under a term row: the order's own rule when it fails, else "complete the row". */
  termRowError(row: AbstractControl): string {
    const order = row.get('order');
    const key = (k: string, p?: object) =>
      this.tr.instant(`d3.platformOffers.validation.${k}`, p);
    if (order?.value !== null && order?.value !== '') {
      if (order?.hasError('min')) return key('positive');
      if (order?.hasError('maxValue'))
        return key('maxValue', { max: this.formatLimit(OFFER_LIMITS.orderMax) });
      if (order?.hasError('wholeNumber')) return key('wholeNumber');
    }
    // BUG-4037: a too-long term says so instead of "complete the row".
    if (['termAr', 'termEn'].some((f) => row.get(f)?.hasError('maxlength')))
      return key('maxLength', { max: this.formatLimit(OFFER_LIMITS.termMax) });
    return key('rowIncomplete');
  }

  /** Error under a custom-message row: the length limit when it fails, else "complete the row" (BUG-4037). */
  messageRowError(row: AbstractControl): string {
    const key = (k: string, p?: object) =>
      this.tr.instant(`d3.platformOffers.validation.${k}`, p);
    if (['messageAr', 'messageEn'].some((f) => row.get(f)?.hasError('maxlength')))
      return key('maxLength', { max: this.formatLimit(OFFER_LIMITS.messageMax) });
    return key('rowIncomplete');
  }

  /** A limit in a validation message, in the panel's language (Latin digits) — never the browser's (BUG-4080). */
  private formatLimit(max: number): string {
    return formatAppNumber(max, this.dir() === 'rtl' ? 'ar' : 'en');
  }

  submitted = false;

  // ── Unsaved changes (BUG-3638) ──
  /** The form as it was last loaded / prefilled / reset, to compare against. */
  private baseline = '';
  private baselinePreview = '';
  /** Set once the offer is saved, so the navigation that follows doesn't ask. */
  private saved = false;

  private markClean() {
    this.baseline = JSON.stringify(this.form.getRawValue());
    this.baselinePreview = this.preview();
  }

  /**
   * Compares values rather than relying on `dirty`: several controls here are written
   * from code (unit picker, happy hour, rows added or removed) without marking dirty.
   */
  hasUnsavedChanges(): boolean {
    if (this.saved || this.loading() || this.notFound() || !this.canManage()) return false;
    return (
      !!this.banner ||
      this.preview() !== this.baselinePreview ||
      JSON.stringify(this.form.getRawValue()) !== this.baseline
    );
  }

  confirmDiscard(): Promise<boolean> {
    return confirmLeaveUnsaved(this.dialog);
  }

  /** The save in flight (BUG-3885): leaving meanwhile waits for it instead of warning. */
  private saveInFlight: Promise<boolean> | null = null;

  pendingSave(): Promise<boolean> | null {
    return this.saveInFlight;
  }

  @HostListener('window:beforeunload', ['$event'])
  onBeforeUnload(event: BeforeUnloadEvent): void {
    if (this.hasUnsavedChanges()) {
      event.preventDefault();
      event.returnValue = '';
    }
  }

  /** Opens every section and focuses the first invalid field. */
  private revealErrors() {
    this.open.set(
      new Set([
        'basics',
        'discount',
        'scope',
        'timing',
        'stay',
        'usage',
        'settings',
        'exclusions',
        'messages',
        'terms',
      ]),
    );
    setTimeout(() =>
      document.querySelector<HTMLElement>('.ng-invalid:not(form)')?.focus(),
    );
  }

  /**
   * Puts the server's field errors on the matching controls. Returns the messages
   * no control claims; model-binding errors (null message) get a local text.
   */
  private applyServerFieldErrors(e: unknown): { claimed: number; unclaimed: string[] } {
    const controls = new Map(
      Object.keys(this.form.controls).map((name) => [name.toLowerCase(), name]),
    );
    const invalid = this.tr.instant('d3.platformOffers.validation.invalidValue');
    let claimed = 0;
    const unclaimed: string[] = [];
    for (const item of extractApiFieldErrors(e)) {
      const name = controls.get(item.field);
      const control = name ? this.form.get(name) : null;
      if (control) {
        // Cleared by the control's own validators on the next edit.
        control.setErrors({ ...(control.errors ?? {}), server: item.message ?? invalid });
        control.markAsTouched();
        claimed++;
      } else if (item.message) unclaimed.push(item.message);
    }
    return { claimed, unclaimed };
  }

  private syncCodeValidators() {
    const coupon = this.form.controls.triggerType.value === 'Coupon';
    this.form.controls.code.setValidators(
      coupon
        ? [
            Validators.required,
            Validators.maxLength(OFFER_LIMITS.codeMax),
            offerCodeValidator,
          ]
        : [],
    );
    this.form.controls.code.updateValueAndValidity({ emitEvent: false });
  }

  submit() {
    if (!this.canManage()) return;
    // [disabled]="saving()" only lands on the next render, so a fast double click can
    // reach here twice before the button is actually disabled — and create two offers.
    if (this.saving()) return;
    this.submitted = true;
    this.syncCodeValidators();
    this.form.updateValueAndValidity();
    if (this.form.invalid || this.codeState() === 'taken') {
      this.form.markAllAsTouched();
      this.toast.error(this.tr.instant('d3.platformOffers.validation.fixErrors'));
      this.revealErrors();
      return;
    }
    this.saving.set(true);
    // The offer the admin is saving, kept even if the URL moves on while the request runs.
    const id = this.id;
    const value = this.cleanValue();
    let settle: (ok: boolean) => void = () => {};
    const inFlight = new Promise<boolean>((resolve) => (settle = resolve));
    this.saveInFlight = inFlight;
    const finish = (ok: boolean) => {
      if (this.saveInFlight === inFlight) this.saveInFlight = null;
      settle(ok);
    };
    const onDone = (newId?: number) => {
      this.saved = true;
      this.toast.success(this.tr.instant('d3.platformOffers.saved'));
      // BUG-2601: the button stays locked on "Saving…" until the page is left — enabling it
      // before the (async) navigation lands would let one more click create a duplicate offer.
      const savedId = id || (typeof newId === 'number' && newId > 0 ? newId : undefined);
      const target = savedId ? [...this.listLink(), savedId] : this.listLink();
      // BUG-3885: the admin clicked away while saving and that navigation waits on this save
      // in the leave guard. Let it go where the admin asked instead of replacing it with ours.
      if (this.router.getCurrentNavigation()) this.leaveAfterNavigation(id, target);
      else this.goAfterSave(target);
      finish(true);
    };
    const onErr = (e: unknown) => {
      finish(false);
      this.saving.set(false);
      // The form now shows another offer: its fields must not get this save's errors.
      if (this.id !== id) {
        this.toast.error(
          extractApiErrorMessage(e, this.tr.instant('d3.platformOffers.errors.save')),
        );
        return;
      }
      // TAS-3308: saved from another tab/admin since this form loaded — nothing was written.
      // The shared message is already shown; reload so the form shows the saved offer and
      // the next save carries its new version (never resent automatically).
      if (isStaleError(e)) {
        this.reload$.next();
        return;
      }
      const { claimed, unclaimed } = this.applyServerFieldErrors(e);
      if (claimed) {
        this.revealErrors();
        this.toast.error(
          unclaimed.length
            ? unclaimed.join(' - ')
            : this.tr.instant('d3.platformOffers.validation.serverFieldErrors'),
        );
        return;
      }
      this.toast.error(
        extractApiErrorMessage(
          e,
          this.tr.instant('d3.platformOffers.errors.save'),
        ),
      );
    };
    if (id)
      this.service
        .update(id, value, this.banner, this.loadedVersion)
        .subscribe({ next: () => onDone(), error: onErr });
    else
      this.service
        .create(value, this.banner)
        .subscribe({ next: (r) => onDone(r), error: onErr });
  }

  /** After a save: to the saved offer (or the list). The button stays locked until it lands. */
  private goAfterSave(target: unknown[]) {
    this.router.navigate(target).then(
      (ok) => !ok && this.saving.set(false),
      () => this.saving.set(false),
    );
  }

  /**
   * The save landed while the admin's own navigation was waiting on it. That navigation
   * normally leaves this page; if it ends with the form still here (cancelled, or blocked
   * further on), fall back to the usual post-save page so a saved form is never left
   * open to be submitted again.
   */
  private leaveAfterNavigation(savedOfferId: number | undefined, target: unknown[]) {
    this.router.events
      .pipe(
        filter(
          (e) =>
            e instanceof NavigationEnd ||
            e instanceof NavigationCancel ||
            e instanceof NavigationError ||
            e instanceof NavigationSkipped,
        ),
        take(1),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe(() =>
        // A redirect starts its navigation right after the cancel: let it begin first.
        setTimeout(() => {
          if (this.destroyed) return;
          if (this.router.getCurrentNavigation()) {
            this.leaveAfterNavigation(savedOfferId, target);
          } else if (this.id !== savedOfferId) {
            // The admin went to another offer on this same form: they are where they asked.
            this.saving.set(false);
          } else {
            this.goAfterSave(target);
          }
        }),
      );
  }
}
