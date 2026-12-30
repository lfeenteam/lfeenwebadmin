import { Component, DestroyRef, ElementRef, HostListener, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { A11yModule } from '@angular/cdk/a11y';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { Observable, forkJoin, of } from 'rxjs';
import { concatMap, map, switchMap } from 'rxjs/operators';
import { hasPermission } from 'src/app/guards/page-access';
import { LoginService } from '../../../../services/login/login.service';
import {
  RIDE_ZONE_RULES, RideVehicleCategory, RideVehicleCategoryCreate, RideVehicleCategoryUpdate,
  RideZone, RideZoneCreate, RideZoneUpdate,
} from '../../interfaces/ride-zones.model';
import { RIDE_ZONES_LOCAL_DATA, RideZonesApi } from '../../services/ride-zones.service';
import { RideZonesErrorTarget, parseRideZonesError } from '../../utils/ride-zones-errors';
import { toLatinDigits } from '../../../../utils/digits.util';
import { RideZoneCircle, RideZonePlaceName, RideZonesMapComponent } from './ride-zones-map/ride-zones-map.component';

type Tab = 'zones' | 'categories';
type Kind = 'zone' | 'category';
type FieldTarget = Exclude<RideZonesErrorTarget, 'general' | 'unavailable'>;

interface DrawerState {
  kind: Kind;
  mode: 'add' | 'edit';
  /** The item being edited (edit only). */
  original: RideZone | RideVehicleCategory | null;
}

interface ConfirmState {
  kind: Kind;
  id: string;
  name: string;
}

const FLASH_MS = 1700;
const COUNT_UP_MS = 900;

/** Seats drawn as people; more than this shows only the number. */
const MAX_SEAT_ICONS = 7;

/**
 * Lfeen Ride service zones and vehicle categories (TAS-3541; designs A-016 / A-017).
 * One sidebar entry (ride-zones), two tabs kept in the URL (?tab=categories). Zones are circles
 * shown on Google Maps; nothing is deleted (stop = isActive false); the code / key is fixed after
 * create. RideZones.View shows the page; RideZones.Manage adds, edits and stops. Ride's errors are
 * shown by errorCode, under the field they belong to.
 */
@Component({
  selector: 'app-ride-zones',
  standalone: true,
  imports: [ReactiveFormsModule, A11yModule, TranslateModule, TablerIconsModule, RideZonesMapComponent],
  templateUrl: './ride-zones.component.html',
  styleUrl: './ride-zones.component.scss',
})
export class RideZonesComponent implements OnInit {
  private api = inject(RideZonesApi);
  private login = inject(LoginService);
  private toastr = inject(ToastrService);
  private translate = inject(TranslateService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private destroyRef = inject(DestroyRef);
  private host: ElementRef<HTMLElement> = inject(ElementRef);
  private fb = inject(FormBuilder);

  /**
   * The page language as a signal, so the texts built in code (the counts under the title, the
   * rider preview) follow a language switch from the header without a reload.
   */
  private readonly lang = toSignal(this.translate.onLangChange.pipe(map((e) => e.lang)), {
    initialValue: this.translate.currentLang,
  });

  readonly rules = RIDE_ZONE_RULES;
  readonly localData = RIDE_ZONES_LOCAL_DATA;

  readonly status = signal<'loading' | 'ready' | 'unavailable' | 'forbidden' | 'error'>('loading');
  readonly zones = signal<RideZone[]>([]);
  readonly categories = signal<RideVehicleCategory[]>([]);

  private readonly urlParams = toSignal(this.route.queryParamMap);
  readonly tab = computed<Tab>(() => (this.urlParams()?.get('tab') === 'categories' ? 'categories' : 'zones'));

  /** The zone picked in the list, a chip or on the map (the map zooms to it), and the one under the pointer. */
  readonly selectedCode = signal<string | null>(null);
  readonly hoverCode = signal<string | null>(null);
  /** The zones list's search. */
  readonly query = signal('');
  readonly flashId = signal<string | null>(null);
  readonly pending = signal<ReadonlySet<string>>(new Set());

  readonly drawer = signal<DrawerState | null>(null);
  readonly saving = signal(false);
  readonly fieldErrors = signal<Partial<Record<FieldTarget, string>>>({});
  readonly generalError = signal<string | null>(null);
  readonly confirm = signal<ConfirmState | null>(null);

  /** 0 → 1 once after the data arrives; the header counts read it (1 at once when motion is reduced). */
  readonly countUp = signal(1);

  readonly canManage = computed(
    () => this.localData || hasPermission(this.login.permissions(), 'RideZones.Manage')
  );

  readonly zoneForm = this.fb.nonNullable.group({
    code: '',
    nameAr: '',
    nameEn: '',
    lat: '',
    lng: '',
    radiusKm: '10',
    isActive: true,
  });

  readonly categoryForm = this.fb.nonNullable.group({
    key: '',
    nameAr: '',
    nameEn: '',
    seats: '4',
    sortOrder: '1',
    isActive: true,
  });

  private readonly zoneValue = toSignal(this.zoneForm.valueChanges, { initialValue: this.zoneForm.getRawValue() });
  private readonly categoryValue = toSignal(this.categoryForm.valueChanges, { initialValue: this.categoryForm.getRawValue() });

  // ── Derived view ────────────────────────────────────────────────────────────

  readonly activeZones = computed(() => this.zones().filter((z) => z.isActive));
  readonly activeCategories = computed(() =>
    this.categories()
      .filter((c) => c.isActive)
      .sort((a, b) => a.sortOrder - b.sortOrder || a.key.localeCompare(b.key))
  );

  /** The list after the search (name in either language, or code). */
  readonly visibleZones = computed(() => {
    const q = this.query().trim().toLowerCase();
    return this.zones().filter(
      (z) => !q || z.code.includes(q) || z.nameAr.toLowerCase().includes(q) || z.nameEn.toLowerCase().includes(q)
    );
  });

  readonly coverageKm2 = computed(() =>
    this.activeZones().reduce((sum, z) => sum + Math.PI * Math.pow(z.radiusMeters / 1000, 2), 0)
  );

  /** The counts under the title (where the design has its version line); they count up once after loading. */
  readonly pills = computed(() => {
    const p = this.countUp();
    this.lang();
    const n =(value: number) => Math.round(value * p).toLocaleString('en-US');
    const t = (key: string, value?: number) => this.translate.instant(`d3.ride.zones.pills.${key}`, { n: value === undefined ? '' : n(value) });
    const c = (key: string, value: number) => this.count(`pills.${key}`, Math.round(value * p));
    if (this.tab() === 'zones') {
      return [
        { text: c('zones', this.zones().length), ok: false },
        { text: c('active', this.activeZones().length), ok: true },
        { text: t('coverage', this.coverageKm2()), ok: false },
      ];
    }
    return [
      { text: c('categories', this.categories().length), ok: false },
      { text: c('active', this.activeCategories().length), ok: true },
      { text: t('everywhere'), ok: false },
    ];
  });

  /** The form's circle for the picker map; null until the centre and radius are numbers. */
  readonly draftCircle = computed<RideZoneCircle | null>(() => {
    const v = this.zoneValue();
    const lat = toNumber(v.lat);
    const lng = toNumber(v.lng);
    const km = toNumber(v.radiusKm);
    if (lat === null || lng === null || km === null || km <= 0) return null;
    if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
    return { lat, lng, radiusMeters: km * 1000 };
  });

  /** The category dialog's preview: the option as the rider will see it, as the admin types. */
  readonly categoryPreview = computed(() => {
    const v = this.categoryValue();
    const seats = toNumber(v.seats);
    const name = String((this.lang() === 'en' ? v.nameEn : v.nameAr) ?? '').trim();
    return {
      name,
      seats: seats === null ? 0 : Math.trunc(seats),
      hidden: !v.isActive,
    };
  });

  /** The phone preview, read out for screen readers. */
  readonly riderAria = computed(() => {
    this.lang();
    return this.translate.instant('d3.ride.zones.preview.aria', { list: this.activeCategories().map((c) => this.zoneName(c)).join('، ') });
  });

  readonly draftAreaKm2 = computed(() => {
    const km = toNumber(this.zoneValue().radiusKm);
    return km !== null && km > 0 ? Math.round(Math.PI * km * km).toLocaleString('en-US') : null;
  });

  readonly rangeValue = computed(() => {
    const km = toNumber(this.zoneValue().radiusKm);
    return km !== null ? Math.min(200, Math.max(0.5, km)) : 10;
  });

  /** How far along the radius slider the value sits (0–1): paints the filled part of its track. */
  readonly rangeFill = computed(() => (this.rangeValue() - 0.5) / (200 - 0.5));

  /** Edit: what would be sent; empty = nothing changed (save stays off). */
  readonly changes = computed<Record<string, unknown>>(() => {
    const d = this.drawer();
    if (!d) return {};
    // Read the form signals so this recomputes as the admin types.
    this.zoneValue();
    this.categoryValue();
    return d.kind === 'zone' ? this.zoneChanges(d) : this.categoryChanges(d);
  });

  readonly canSave = computed(() => {
    const d = this.drawer();
    if (!d || this.saving()) return false;
    return d.mode === 'add' || Object.keys(this.changes()).length > 0;
  });

  private flashTimer: ReturnType<typeof setTimeout> | undefined;
  private countRaf = 0;
  private returnFocus: HTMLElement | null = null;
  /** What the map last filled in, so a later click may replace it but never the admin's own text. */
  private mapSuggestion = { nameAr: '', nameEn: '', code: '' };

  constructor() {
    this.destroyRef.onDestroy(() => {
      clearTimeout(this.flashTimer);
      cancelAnimationFrame(this.countRaf);
    });
  }

  ngOnInit(): void {
    this.load();
  }

  // ── Loading ─────────────────────────────────────────────────────────────────

  load(): void {
    this.status.set('loading');
    this.api
      .status()
      .pipe(
        switchMap((s) =>
          s?.enabled
            ? forkJoin({ zones: this.api.listZones(), categories: this.api.listCategories() })
            : of(null)
        ),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe({
        next: (data) => {
          if (!data) {
            this.status.set('unavailable');
            return;
          }
          this.zones.set(sortZones(data.zones));
          this.categories.set(sortCategories(data.categories));
          this.status.set('ready');
          this.runCountUp();
        },
        error: (err) => {
          const e = parseRideZonesError(err);
          this.status.set(e.target === 'unavailable' ? 'unavailable' : e.status === 403 ? 'forbidden' : 'error');
        },
      });
  }

  setTab(tab: Tab): void {
    this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { tab: tab === 'zones' ? null : tab },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  /** Arrow keys move between the two tabs (WAI-ARIA tabs pattern). */
  onTabKey(event: KeyboardEvent): void {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const next: Tab = this.tab() === 'zones' ? 'categories' : 'zones';
    this.setTab(event.key === 'Home' ? 'zones' : event.key === 'End' ? 'categories' : next);
    queueMicrotask(() => this.host.nativeElement.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus());
  }

  // ── Zones list & map ────────────────────────────────────────────────────────

  /** Picks a zone (the map zooms to it); picking it again lets it go and shows every zone. */
  selectZone(code: string): void {
    this.selectedCode.update((current) => (current === code ? null : code));
  }

  radiusKm(meters: number): string {
    return (Math.round(meters / 100) / 10).toLocaleString('en-US');
  }

  when(utc: string): string {
    const d = new Date(utc);
    if (Number.isNaN(d.getTime())) return '';
    const lang = this.translate.currentLang === 'en' ? 'en-GB' : 'ar-u-ca-gregory-nu-latn';
    return new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(d);
  }

  /**
   * A counted phrase in the right plural form for the language ("1 category" / "2 categories";
   * «فئة واحدة» / «فئتان» / «3 فئات» / «11 فئة»). The key under d3.ride.zones holds one string per
   * Intl plural category (zero, one, two, few, many, other); a missing one falls back to "other".
   */
  count(key: string, n: number): string {
    const lang = this.translate.currentLang === 'en' ? 'en' : 'ar';
    const form = new Intl.PluralRules(lang).select(n);
    const base = `d3.ride.zones.${key}`;
    const params = { n: n.toLocaleString('en-US') };
    const text = this.translate.instant(`${base}.${form}`, params);
    return text === `${base}.${form}` ? this.translate.instant(`${base}.other`, params) : text;
  }

  zoneName(z: { nameAr: string; nameEn: string }): string {
    return this.translate.currentLang === 'en' ? z.nameEn : z.nameAr;
  }

  zoneOtherName(z: { nameAr: string; nameEn: string }): string {
    return this.translate.currentLang === 'en' ? z.nameAr : z.nameEn;
  }

  isPending(id: string): boolean {
    return this.pending().has(id);
  }

  seatIcons(seats: number): number[] {
    return Array.from({ length: Math.min(Math.max(seats, 0), MAX_SEAT_ICONS) }, (_, i) => i);
  }

  // ── Category order ──────────────────────────────────────────────────────────

  /**
   * Moves a category one place up (-1) or down (+1) in the rider's order by swapping its
   * sortOrder with its neighbour's: two PUTs, one after the other, each sent once. Equal orders
   * are separated so the move always shows.
   */
  move(c: RideVehicleCategory, dir: -1 | 1): void {
    if (!this.canManage()) return;
    const list = this.categories();
    const i = list.findIndex((x) => x.key === c.key);
    const other = list[i + dir];
    if (i < 0 || !other || this.isPending(c.key) || this.isPending(other.key)) return;

    let mine = other.sortOrder;
    let theirs = c.sortOrder;
    if (mine === theirs) {
      // Same order (ties sort by key): make room so the swap is visible.
      if (dir < 0) theirs = Math.min(RIDE_ZONE_RULES.sortOrderMax, theirs + 1);
      else mine = Math.min(RIDE_ZONE_RULES.sortOrderMax, mine + 1);
    }

    const keys = [c.key, other.key];
    this.pending.update((s) => new Set([...s, ...keys]));
    const done = () => this.pending.update((s) => { const n = new Set(s); keys.forEach((k) => n.delete(k)); return n; });

    this.api
      .updateCategory(c.key, { sortOrder: mine })
      .pipe(
        concatMap((first) => this.api.updateCategory(other.key, { sortOrder: theirs }).pipe(map((second) => [first, second]))),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe({
        next: ([first, second]) => {
          done();
          this.upsert('category', first);
          this.upsert('category', second);
          this.flash(c.key);
          this.toastr.success(this.translate.instant('d3.ride.zones.toast.moved', { name: this.zoneName(c) }));
        },
        error: (err: unknown) => {
          done();
          this.handleActionError(err);
          // The first PUT may have gone through: show what Ride has now.
          this.api.listCategories().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
            next: (cats) => this.categories.set(sortCategories(cats)),
            error: () => {},
          });
        },
      });
  }

  // ── Stop / start ────────────────────────────────────────────────────────────

  /** Stopping asks first; starting goes straight through. */
  toggle(kind: Kind, item: RideZone | RideVehicleCategory): void {
    if (!this.canManage()) return;
    const id = kind === 'zone' ? (item as RideZone).code : (item as RideVehicleCategory).key;
    if (this.isPending(id)) return;
    if (item.isActive) {
      this.returnFocus = document.activeElement as HTMLElement | null;
      this.confirm.set({ kind, id, name: this.zoneName(item) });
    } else {
      this.setActive(kind, id, true);
    }
  }

  confirmStop(): void {
    const c = this.confirm();
    if (!c) return;
    this.confirm.set(null);
    this.setActive(c.kind, c.id, false);
    this.restoreFocus();
  }

  cancelStop(): void {
    this.confirm.set(null);
    this.restoreFocus();
  }

  private setActive(kind: Kind, id: string, isActive: boolean): void {
    this.pending.update((s) => new Set(s).add(id));
    const done = () => this.pending.update((s) => { const n = new Set(s); n.delete(id); return n; });
    const request: Observable<RideZone | RideVehicleCategory> =
      kind === 'zone' ? this.api.updateZone(id, { isActive }) : this.api.updateCategory(id, { isActive });
    request.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (saved) => {
        done();
        this.upsert(kind, saved);
        this.flash(id);
        this.toastr.success(
          this.translate.instant(`d3.ride.zones.toast.${isActive ? 'started' : 'stopped'}.${kind}`, { name: this.zoneName(saved) })
        );
      },
      error: (err: unknown) => {
        done();
        this.handleActionError(err);
      },
    });
  }

  // ── Dialog (add / edit) ─────────────────────────────────────────────────────

  openAdd(): void {
    if (!this.canManage()) return;
    const kind: Kind = this.tab() === 'zones' ? 'zone' : 'category';
    this.returnFocus = document.activeElement as HTMLElement | null;
    this.resetErrors();
    this.mapSuggestion = { nameAr: '', nameEn: '', code: '' };
    if (kind === 'zone') {
      this.zoneForm.reset({ code: '', nameAr: '', nameEn: '', lat: '', lng: '', radiusKm: '10', isActive: true });
    } else {
      const nextOrder = Math.min(
        RIDE_ZONE_RULES.sortOrderMax,
        this.categories().reduce((m, c) => Math.max(m, c.sortOrder), 0) + 1
      );
      this.categoryForm.reset({ key: '', nameAr: '', nameEn: '', seats: '4', sortOrder: String(nextOrder), isActive: true });
    }
    this.drawer.set({ kind, mode: 'add', original: null });
  }

  openEdit(kind: Kind, item: RideZone | RideVehicleCategory): void {
    if (!this.canManage()) return;
    this.returnFocus = document.activeElement as HTMLElement | null;
    this.resetErrors();
    this.mapSuggestion = { nameAr: '', nameEn: '', code: '' };
    if (kind === 'zone') {
      const z = item as RideZone;
      this.zoneForm.reset({
        code: z.code,
        nameAr: z.nameAr,
        nameEn: z.nameEn,
        lat: String(z.centerLatitude),
        lng: String(z.centerLongitude),
        radiusKm: String(z.radiusMeters / 1000),
        isActive: z.isActive,
      });
    } else {
      const c = item as RideVehicleCategory;
      this.categoryForm.reset({
        key: c.key,
        nameAr: c.nameAr,
        nameEn: c.nameEn,
        seats: String(c.seats),
        sortOrder: String(c.sortOrder),
        isActive: c.isActive,
      });
    }
    this.drawer.set({ kind, mode: 'edit', original: item });
  }

  closeDrawer(): void {
    if (this.saving()) return;
    this.drawer.set(null);
    this.resetErrors();
    this.restoreFocus();
  }

  /** Map → form: a click moves the centre; dragging / resizing the circle updates both. */
  onCircleChange(c: RideZoneCircle): void {
    this.zoneForm.patchValue({ lat: String(c.lat), lng: String(c.lng), radiusKm: String(Math.round(c.radiusMeters / 100) / 10) });
    this.clearError('point');
    this.clearError('radius');
  }

  /**
   * Map → form: the place's name where the admin clicked. Fills the names (and, when adding, a
   * code from the English name) only while they're empty or still hold an earlier map suggestion,
   * so nothing the admin typed is overwritten.
   */
  onPlaceNamed(place: RideZonePlaceName): void {
    const v = this.zoneForm.getRawValue();
    const free = (current: string, suggested: string) => !current.trim() || current === suggested;
    const patch: Partial<typeof v> = {};
    if (place.nameAr && free(v.nameAr, this.mapSuggestion.nameAr)) patch.nameAr = place.nameAr;
    if (place.nameEn && free(v.nameEn, this.mapSuggestion.nameEn)) patch.nameEn = place.nameEn;
    const code = codeFrom(place.nameEn);
    if (this.drawer()?.mode === 'add' && code && free(v.code, this.mapSuggestion.code)) patch.code = code;
    if (!Object.keys(patch).length) return;
    this.zoneForm.patchValue(patch);
    this.mapSuggestion = {
      nameAr: patch.nameAr ?? this.mapSuggestion.nameAr,
      nameEn: patch.nameEn ?? this.mapSuggestion.nameEn,
      code: patch.code ?? this.mapSuggestion.code,
    };
    if (patch.nameAr || patch.nameEn) this.clearError('name');
    if (patch.code) this.clearError('code');
  }

  onRange(event: Event): void {
    this.zoneForm.controls.radiusKm.setValue((event.target as HTMLInputElement).value);
    this.clearError('radius');
  }

  stepSeats(delta: number): void {
    const typed = toNumber(this.categoryForm.controls.seats.value);
    const current = typed === null ? 4 : Math.trunc(typed);
    const next = Math.min(RIDE_ZONE_RULES.seatsMax, Math.max(RIDE_ZONE_RULES.seatsMin, current + delta));
    this.categoryForm.controls.seats.setValue(String(next));
    this.clearError('seats');
  }

  toggleFormActive(): void {
    const form = this.drawer()?.kind === 'zone' ? this.zoneForm : this.categoryForm;
    form.controls.isActive.setValue(!form.controls.isActive.value);
  }

  clearError(target: FieldTarget): void {
    if (!this.fieldErrors()[target]) return;
    this.fieldErrors.update((e) => { const n = { ...e }; delete n[target]; return n; });
  }

  save(): void {
    const d = this.drawer();
    if (!d || !this.canSave()) return;
    this.generalError.set(null);
    const errors = d.kind === 'zone' ? this.validateZone(d.mode) : this.validateCategory(d.mode);
    this.fieldErrors.set(errors);
    if (Object.keys(errors).length) {
      this.focusFirstError();
      return;
    }

    this.saving.set(true);
    const request: Observable<RideZone | RideVehicleCategory> =
      d.kind === 'zone'
        ? d.mode === 'add'
          ? this.api.createZone(this.zoneCreateBody())
          : this.api.updateZone((d.original as RideZone).code, this.changes() as RideZoneUpdate)
        : d.mode === 'add'
          ? this.api.createCategory(this.categoryCreateBody())
          : this.api.updateCategory((d.original as RideVehicleCategory).key, this.changes() as RideVehicleCategoryUpdate);

    request.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (saved) => {
        this.saving.set(false);
        this.upsert(d.kind, saved);
        const id = d.kind === 'zone' ? (saved as RideZone).code : (saved as RideVehicleCategory).key;
        // A saved zone is picked, so the map shows where it is.
        if (d.kind === 'zone') this.selectedCode.set(id);
        this.flash(id);
        this.toastr.success(
          this.translate.instant(`d3.ride.zones.toast.${d.mode === 'add' ? 'added' : 'saved'}.${d.kind}`, { name: this.zoneName(saved) })
        );
        this.drawer.set(null);
        this.restoreFocus();
      },
      error: (err: unknown) => {
        this.saving.set(false);
        const e = parseRideZonesError(err);
        if (e.target === 'unavailable') {
          this.drawer.set(null);
          this.status.set('unavailable');
          return;
        }
        if (e.target === 'general') {
          this.generalError.set(e.messageKey);
          this.focusFirstError();
          return;
        }
        this.fieldErrors.set({ [e.target]: e.messageKey });
        this.focusFirstError();
      },
    });
  }

  // ── Internals ───────────────────────────────────────────────────────────────

  private validateZone(mode: 'add' | 'edit'): Partial<Record<FieldTarget, string>> {
    const v = this.zoneForm.getRawValue();
    const e: Partial<Record<FieldTarget, string>> = {};
    if (mode === 'add' && !RIDE_ZONE_RULES.codePattern.test(v.code.trim())) e.code = 'd3.ride.zones.errors.zoneCodeInvalid';
    if (!nameOk(v.nameAr) || !nameOk(v.nameEn)) e.name = 'd3.ride.zones.errors.zoneNameRequired';
    const lat = toNumber(v.lat);
    const lng = toNumber(v.lng);
    if (!(lat !== null && lat >= -90 && lat <= 90 && lng !== null && lng >= -180 && lng <= 180)) e.point = 'd3.ride.zones.errors.pointInvalid';
    const km = toNumber(v.radiusKm);
    const meters = km === null ? null : Math.round(km * 1000);
    if (meters === null || meters < RIDE_ZONE_RULES.radiusMinMeters || meters > RIDE_ZONE_RULES.radiusMaxMeters) {
      e.radius = 'd3.ride.zones.errors.radiusInvalid';
    }
    return e;
  }

  private validateCategory(mode: 'add' | 'edit'): Partial<Record<FieldTarget, string>> {
    const v = this.categoryForm.getRawValue();
    const e: Partial<Record<FieldTarget, string>> = {};
    if (mode === 'add' && !RIDE_ZONE_RULES.codePattern.test(v.key.trim())) e.code = 'd3.ride.zones.errors.categoryKeyInvalid';
    if (!nameOk(v.nameAr) || !nameOk(v.nameEn)) e.name = 'd3.ride.zones.errors.categoryNameRequired';
    const seats = toNumber(v.seats);
    if (seats === null || !Number.isInteger(seats) || seats < RIDE_ZONE_RULES.seatsMin || seats > RIDE_ZONE_RULES.seatsMax) {
      e.seats = 'd3.ride.zones.errors.seatsInvalid';
    }
    const order = toNumber(v.sortOrder);
    if (order === null || !Number.isInteger(order) || order < RIDE_ZONE_RULES.sortOrderMin || order > RIDE_ZONE_RULES.sortOrderMax) {
      e.sortOrder = 'd3.ride.zones.errors.sortOrderInvalid';
    }
    return e;
  }

  private zoneCreateBody(): RideZoneCreate {
    const v = this.zoneForm.getRawValue();
    return {
      code: v.code.trim(),
      nameAr: v.nameAr.trim(),
      nameEn: v.nameEn.trim(),
      // save() checked these first, so each is a number here.
      centerLatitude: toNumber(v.lat) ?? NaN,
      centerLongitude: toNumber(v.lng) ?? NaN,
      radiusMeters: Math.round((toNumber(v.radiusKm) ?? NaN) * 1000),
      isActive: v.isActive,
    };
  }

  private categoryCreateBody(): RideVehicleCategoryCreate {
    const v = this.categoryForm.getRawValue();
    return {
      key: v.key.trim(),
      nameAr: v.nameAr.trim(),
      nameEn: v.nameEn.trim(),
      seats: toNumber(v.seats) ?? NaN,
      sortOrder: toNumber(v.sortOrder) ?? NaN,
      isActive: v.isActive,
    };
  }

  /** Only the fields that changed (the guide allows either; this keeps the audit log readable). */
  private zoneChanges(d: DrawerState): RideZoneUpdate {
    if (d.mode !== 'edit' || !d.original) return {};
    const o = d.original as RideZone;
    const v = this.zoneForm.getRawValue();
    const out: RideZoneUpdate = {};
    if (v.nameAr.trim() !== o.nameAr) out.nameAr = v.nameAr.trim();
    if (v.nameEn.trim() !== o.nameEn) out.nameEn = v.nameEn.trim();
    const lat = toNumber(v.lat);
    const lng = toNumber(v.lng);
    const km = toNumber(v.radiusKm);
    if (lat === null || lat !== o.centerLatitude) out.centerLatitude = lat ?? NaN;
    if (lng === null || lng !== o.centerLongitude) out.centerLongitude = lng ?? NaN;
    const meters = km === null ? NaN : Math.round(km * 1000);
    if (meters !== o.radiusMeters) out.radiusMeters = meters;
    if (v.isActive !== o.isActive) out.isActive = v.isActive;
    return out;
  }

  private categoryChanges(d: DrawerState): RideVehicleCategoryUpdate {
    if (d.mode !== 'edit' || !d.original) return {};
    const o = d.original as RideVehicleCategory;
    const v = this.categoryForm.getRawValue();
    const out: RideVehicleCategoryUpdate = {};
    if (v.nameAr.trim() !== o.nameAr) out.nameAr = v.nameAr.trim();
    if (v.nameEn.trim() !== o.nameEn) out.nameEn = v.nameEn.trim();
    const seats = toNumber(v.seats);
    if (seats !== o.seats) out.seats = seats ?? NaN;
    const order = toNumber(v.sortOrder);
    if (order !== o.sortOrder) out.sortOrder = order ?? NaN;
    if (v.isActive !== o.isActive) out.isActive = v.isActive;
    return out;
  }

  private upsert(kind: Kind, saved: RideZone | RideVehicleCategory): void {
    if (kind === 'zone') {
      const z = saved as RideZone;
      this.zones.update((list) => sortZones(list.some((x) => x.code === z.code) ? list.map((x) => (x.code === z.code ? z : x)) : [...list, z]));
    } else {
      const c = saved as RideVehicleCategory;
      this.categories.update((list) => sortCategories(list.some((x) => x.key === c.key) ? list.map((x) => (x.key === c.key ? c : x)) : [...list, c]));
    }
  }

  private handleActionError(err: unknown): void {
    const e = parseRideZonesError(err);
    if (e.target === 'unavailable') {
      this.status.set('unavailable');
      return;
    }
    this.toastr.error(this.translate.instant(e.messageKey));
  }

  private flash(id: string): void {
    clearTimeout(this.flashTimer);
    this.flashId.set(id);
    this.flashTimer = setTimeout(() => this.flashId.set(null), FLASH_MS);
  }

  private resetErrors(): void {
    this.fieldErrors.set({});
    this.generalError.set(null);
  }

  /**
   * After the errors render, moves focus to the first bad field, else the general error, else the dialog itself.
   * Saving disables the focused button, so without this focus would fall to <body>, outside the dialog.
   */
  private focusFirstError(): void {
    setTimeout(() => {
      const dialog = this.host.nativeElement.querySelector<HTMLElement>('.rz-dialog');
      if (!dialog) return;
      const target =
        dialog.querySelector<HTMLElement>('[aria-invalid="true"]:not([disabled])') ??
        dialog.querySelector<HTMLElement>('.rz-alert') ??
        dialog;
      target.focus();
    });
  }

  /** Esc closes the top layer (the stop question, then the dialog), wherever focus is. */
  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.confirm()) this.cancelStop();
    else if (this.drawer()) this.closeDrawer();
  }

  private restoreFocus(): void {
    const el = this.returnFocus;
    this.returnFocus = null;
    if (el?.isConnected) queueMicrotask(() => el.focus());
  }

  private runCountUp(): void {
    cancelAnimationFrame(this.countRaf);
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      this.countUp.set(1);
      return;
    }
    const start = performance.now();
    const tick = (t: number) => {
      const k = Math.min(1, (t - start) / COUNT_UP_MS);
      this.countUp.set(1 - Math.pow(1 - k, 3));
      if (k < 1) this.countRaf = requestAnimationFrame(tick);
    };
    this.countUp.set(0);
    this.countRaf = requestAnimationFrame(tick);
  }
}

function sortZones(list: RideZone[]): RideZone[] {
  return [...list].sort((a, b) => a.code.localeCompare(b.code));
}

function sortCategories(list: RideVehicleCategory[]): RideVehicleCategory[] {
  return [...list].sort((a, b) => a.sortOrder - b.sortOrder || a.key.localeCompare(b.key));
}

function nameOk(value: string): boolean {
  const text = (value ?? '').trim();
  return !!text && text.length <= RIDE_ZONE_RULES.nameMax && !RIDE_ZONE_RULES.nameForbidden.test(text);
}

/** Suggests a zone code from an English place name ("New Cairo" → "new_cairo"), or '' when none fits. */
function codeFrom(nameEn: string): string {
  const code = (nameEn ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 30)
    .replace(/_+$/, '');
  return RIDE_ZONE_RULES.codePattern.test(code) ? code : '';
}

/**
 * What a typed number field stands for (BUG-5279): Arabic-Indic/Persian digits and the Arabic
 * decimal mark «٫» count like 0–9 and «.», so «٢٤٫٧» reads 24.7 the way the commission and
 * pricing forms read it. Only plain decimals pass — "1e2", "0x10", "Infinity" and "24.7abc"
 * are null rather than read as something else. A leading sign is kept: latitude and longitude
 * can be negative.
 */
function toNumber(value: unknown): number | null {
  const text = toLatinDigits(value)
    .replace(/[\u200e\u200f\u061c\u2066-\u2069]/g, '') // direction marks a paste can carry
    .trim()
    .replace(/٫/g, '.')
    .replace(/^[\u2212\u2013]/, '-');
  if (!/^[-+]?(\d+(\.\d*)?|\.\d+)$/.test(text)) return null;
  const n = Number(text);
  return Number.isFinite(n) ? n : null;
}
