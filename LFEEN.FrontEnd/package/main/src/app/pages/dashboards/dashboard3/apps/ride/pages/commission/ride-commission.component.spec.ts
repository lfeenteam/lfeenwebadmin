import { HttpErrorResponse } from '@angular/common/http';
import { WritableSignal, signal } from '@angular/core';
import { ComponentFixture, TestBed, discardPeriodicTasks, fakeAsync, tick } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { BehaviorSubject, throwError } from 'rxjs';
import { LoginService } from '../../../../services/login/login.service';
import { RideCommissionApi, RideCommissionLocalService } from '../../services/ride-commission.service';
import { RideCommissionComponent } from './ride-commission.component';

const WAIT = 350;

/**
 * The local service's sample rules (see seed() in ride-commission.service.ts):
 * platform 15% (v2) · Jeddah zone 13% min 3 · Dammam zone 14% (scheduled) · Luxury category 18% min 10 max 50
 * · Riyadh Economy 10% + 1 min 5 (v1; v2 scheduled) · Riyadh Comfort 12%.
 * 6 zones × 5 categories = 30 cells.
 */
describe('RideCommissionComponent (TAS-3687)', () => {
  let fixture: ComponentFixture<RideCommissionComponent>;
  let component: RideCommissionComponent;
  let api: RideCommissionLocalService;
  let toastr: jasmine.SpyObj<ToastrService>;
  let query: BehaviorSubject<ReturnType<typeof convertToParamMap>>;
  let permissions: WritableSignal<string[]>;

  const el = (): HTMLElement => fixture.nativeElement;
  const settle = () => {
    fixture.detectChanges();
    tick(WAIT);
    fixture.detectChanges();
  };
  /** Lets the drawer's preview debounce and any focus move run out, then drops the minute clock. */
  const finish = () => {
    tick(1000);
    discardPeriodicTasks();
  };

  function setup(opts: { manage?: boolean; params?: Record<string, string> } = {}, tweak?: (a: RideCommissionLocalService) => void) {
    api = new RideCommissionLocalService();
    tweak?.(api);
    toastr = jasmine.createSpyObj('ToastrService', ['success', 'error', 'warning']);
    query = new BehaviorSubject(convertToParamMap(opts.params ?? {}));
    permissions = signal(opts.manage === false ? ['RidePricing.View'] : ['RidePricing.View', 'RidePricing.Manage']);
    TestBed.configureTestingModule({
      imports: [RideCommissionComponent, TranslateModule.forRoot(), TablerIconsModule.pick({})],
      providers: [
        { provide: RideCommissionApi, useValue: api },
        { provide: ActivatedRoute, useValue: { queryParamMap: query, snapshot: { queryParamMap: convertToParamMap(opts.params ?? {}) } } },
        { provide: Router, useValue: { navigate: jasmine.createSpy('navigate').and.callFake((_: unknown, extras: any) => {
          const current = Object.fromEntries(query.value.keys.map((k) => [k, query.value.get(k)]));
          const next = { ...current, ...extras.queryParams };
          query.next(convertToParamMap(Object.fromEntries(Object.entries(next).filter(([, v]) => v !== null && v !== undefined))));
          return Promise.resolve(true);
        }) } },
        { provide: ToastrService, useValue: toastr },
        { provide: LoginService, useValue: { permissions } },
      ],
    });
    fixture = TestBed.createComponent(RideCommissionComponent);
    component = fixture.componentInstance;
    // Two answers in a row: zones + categories, then the rules.
    settle();
    tick(WAIT);
    fixture.detectChanges();
  }

  const cell = (zone: string, category: string) =>
    component.matrix().rows.find((r) => r.zone === zone)?.cells.find((c) => c.category === category);

  it('summary: the platform default, the narrower rules, the scheduled changes', fakeAsync(() => {
    setup();
    expect(component.status()).toBe('ready');
    expect(component.hasPlatformDefault()).toBeTrue();
    expect(component.platformDefault()?.percent).toBe(15);
    const s = component.summary();
    expect(s.cells).toBe(30);
    expect(s.narrower).toBe(4); // Jeddah, Luxury, Riyadh·Economy, Riyadh·Comfort
    expect(s.covered).toBe(12); // Luxury ×6, Jeddah ×4 more, Riyadh·Economy, Riyadh·Comfort
    expect(s.empty).toBe(0);
    expect(s.scheduled).toBe(2);
    expect(s.range).toEqual({ min: 10, max: 18 });
    expect(el().querySelector('.rc-default-alert')).toBeNull();
    finish();
  }));

  it('coverage opens on the exceptions: zones and categories with a rule of their own, the rest folded', fakeAsync(() => {
    setup();
    const m = component.matrix();
    expect(m.rows.map((r) => r.zone)).toEqual(['riyadh', 'jeddah', 'dammam']);
    expect(m.shown).toEqual(['economy', 'comfort', 'luxury']);
    expect(m.rest).toEqual(['family_xl', 'electric']);
    expect(component.hiddenZones().map((z) => z.code)).toEqual(['makkah', 'madinah', 'khobar']);
    expect(el().querySelector('.rc-rowmore')).not.toBeNull();
    expect(el().querySelector('.rc-colmore')).not.toBeNull();
    // Showing everything: every zone and category.
    component.setExceptionsOnly(false);
    expect(component.matrix().rows.length).toBe(6);
    expect(component.matrix().shown.length).toBe(5);
    expect(component.matrix().rest).toEqual([]);
    finish();
  }));

  it('each cell shows the rule that wins (the narrowest) and where it comes from', fakeAsync(() => {
    setup();
    expect(cell('riyadh', 'economy')).toEqual(jasmine.objectContaining({ own: true, value: '10%' }));
    expect(cell('jeddah', 'economy')?.rule?.scopeKey).toBe('zone'); // 13% from Jeddah
    expect(cell('jeddah', 'luxury')?.rule?.scopeKey).toBe('zone'); // a zone rule beats a category rule
    expect(cell('riyadh', 'luxury')?.rule?.scopeKey).toBe('category');
    expect(cell('dammam', 'economy')?.rule?.scopeKey).toBe('platform');
    expect(cell('dammam', 'economy')?.scheduled).toBeTrue(); // Dammam's own rule starts later
    // The folded column: one value for all its categories (the zone's rule or the default).
    expect(component.matrix().rows.find((r) => r.zone === 'jeddah')?.rest?.rule?.scopeKey).toBe('zone');
    // The trip view: a 40 SAR trip in Riyadh · Economy pays the 5.00 minimum.
    component.setMode('trip');
    expect(cell('riyadh', 'economy')?.value).toBe('5.00');
    finish();
  }));

  it('the chosen cell is explained: order of precedence and an example trip', fakeAsync(() => {
    setup();
    component.selectCell('jeddah', 'luxury');
    const ins = component.inspector()!;
    // Zone + category, zone, category, default: Jeddah's zone rule wins over the Luxury rule.
    expect(ins.ladder.map((s) => s.scope)).toEqual(['zone_category', 'zone', 'category', 'platform']);
    expect(ins.rule?.scopeKey).toBe('zone');
    expect(ins.ladder.map((s) => s.state)).toEqual(['none', 'win', 'shadowed', 'shadowed']);
    component.selectCell('riyadh', 'economy');
    expect(component.inspector()!.trip).toEqual(jasmine.objectContaining({ fareExcludingVatHalalas: 3478, commissionHalalas: 500, driverNetHalalas: 2978 }));
    finish();
  }));

  it('search looks through every zone, exceptions or not', fakeAsync(() => {
    setup();
    component.setSearch('khob');
    expect(component.matrix().rows.map((r) => r.zone)).toEqual(['khobar']);
    component.setSearch('nowhere');
    fixture.detectChanges();
    expect(component.matrix().rows).toEqual([]);
    finish();
  }));

  it('without a platform default: the warning, and cells with no rule charge nothing', fakeAsync(() => {
    setup({}, (a) => { (a as any).rules = (a as any).rules.filter((r: any) => r.scopeKey !== 'platform'); });
    expect(component.hasPlatformDefault()).toBeFalse();
    expect(el().querySelector('.rc-default-alert')).not.toBeNull();
    expect(component.summary().empty).toBe(18);
    component.setExceptionsOnly(false);
    expect(cell('makkah', 'economy')?.rule).toBeNull();
    expect(cell('makkah', 'economy')?.value).toBe('0%');
    finish();
  }));

  it('rules view: one row per scope, grouped broadest to narrowest, with its versions on demand', fakeAsync(() => {
    setup();
    component.setTab('rules');
    fixture.detectChanges();
    const groups = component.groups();
    expect(groups.map((g) => g.scope)).toEqual(['platform', 'zone', 'category', 'zone_category']);
    expect(component.scopeCount()).toBe(6);
    const platform = groups[0].entries[0];
    expect(platform.current?.version).toBe(2);
    expect(platform.reach).toBe(18);
    expect(platform.history[0].changes).toEqual([{ field: 'percent', from: '12%', to: '15%' }]);
    expect(platform.history[1].first).toBeTrue();
    const economy = groups[3].entries.find((e) => e.rule.categoryKey === 'economy')!;
    expect(economy.next?.version).toBe(2);
    expect(economy.history.find((h) => h.rule.version === 2)?.changes).toEqual([{ field: 'minimum', from: '5.00', to: '4.00' }]);
    // History opens and closes.
    expect(el().querySelector('.rc-history')).toBeNull();
    component.toggleHistory(platform.id);
    fixture.detectChanges();
    expect(el().querySelector('.rc-history')).not.toBeNull();
    // Dammam's rule hasn't started: it shows, but governs nothing yet.
    const dammam = groups[1].entries.find((e) => e.rule.zoneCode === 'dammam')!;
    expect(dammam.current).toBeNull();
    expect(dammam.reach).toBe(0);
    finish();
  }));

  it('a link to a rule (?rule=) opens that scope\'s versions', fakeAsync(() => {
    setup({ params: { tab: 'rules', rule: 'zone_category:riyadh:economy:1' } });
    expect(component.tab()).toBe('rules');
    expect(component.openScopes().has('zone_category|riyadh|economy')).toBeTrue();
    finish();
  }));

  it('the drawer starts from the scope\'s running version and shows what the draft changes', fakeAsync(() => {
    setup();
    component.openNew(null, null);
    fixture.detectChanges();
    expect(el().querySelector('.rc-drawer')).not.toBeNull();
    expect(component.form().percent).toBe('15');
    expect(component.formScope()).toBe('platform');
    expect(component.formCurrent().nextVersion).toBe(3);
    // 15% → 20% on the platform default: it governs the 18 default cells; 12 keep a narrower rule.
    component.setField('percent', '20');
    expect(component.impact().reach).toBe(18);
    expect(component.impact().changed.size).toBe(18);
    expect(component.impact().shielded).toBe(12);
    expect(component.hits().has('makkah|economy')).toBeTrue();
    expect(component.hits().has('riyadh|economy')).toBeFalse();
    // The example trip (the chosen cell, Riyadh · Economy) keeps its own rule.
    expect(component.preview().diff).toBe(0);
    finish();
  }));

  it('preview: "now" comes from the relay, "after" from the draft', fakeAsync(() => {
    setup();
    const spy = spyOn(api, 'preview').and.callThrough();
    component.openNew('makkah', 'economy');
    component.setField('percent', '20');
    fixture.detectChanges();
    tick(WAIT); // debounce
    tick(WAIT); // the relay's answer
    fixture.detectChanges();
    expect(spy).toHaveBeenCalledWith('makkah', 'economy', 4000);
    const p = component.preview();
    expect(p.now.commissionHalalas).toBe(522); // 15% default
    expect(p.after.commissionHalalas).toBe(696); // 20% of 34.78
    expect(p.diff).toBe(174);
    finish();
  }));

  it('checks the numbers before sending: percent, amounts, maximum below minimum', fakeAsync(() => {
    setup();
    component.openNew('riyadh', 'economy');
    component.setField('percent', '15.555');
    component.setField('minimum', '10');
    component.setField('maximum', '5');
    const create = spyOn(api, 'create').and.callThrough();
    component.save();
    fixture.detectChanges();
    expect(create).not.toHaveBeenCalled();
    expect(component.showError('percent')).toBe('percentInvalid');
    expect(component.showError('maximum')).toBe('maxBelowMin');
    expect(el().querySelectorAll('.rc-drawer .rd-err').length).toBe(2);
    finish();
  }));

  it('saves a new version: platform default v3, toast, list reloaded', fakeAsync(() => {
    setup();
    component.openNew(null, null);
    component.setField('percent', '20');
    component.save();
    tick(WAIT); // create
    tick(WAIT); // reload
    fixture.detectChanges();
    expect(component.drawerOpen()).toBeFalse();
    expect(toastr.success).toHaveBeenCalled();
    expect(component.platformDefault()).toEqual(jasmine.objectContaining({ version: 3, percent: 20 }));
    expect(cell('dammam', 'economy')?.value).toBe('20%');
    finish();
  }));

  it('sends an empty maximum as no cap, and a zone + category rule as such', fakeAsync(() => {
    setup();
    const create = spyOn(api, 'create').and.callThrough();
    component.openNew('makkah', 'comfort');
    component.setField('percent', '11.5');
    component.setField('fixed', '1');
    component.save();
    tick(WAIT);
    tick(WAIT);
    expect(create).toHaveBeenCalledWith({
      zoneCode: 'makkah', categoryKey: 'comfort', percent: 11.5, fixedHalalas: 100, minimumHalalas: 0, maximumHalalas: null, effectiveFromUtc: null,
    });
    finish();
  }));

  it('a version conflict keeps the drawer open, says so, and refreshes the list', fakeAsync(() => {
    setup();
    spyOn(api, 'create').and.returnValue(throwError(() => new HttpErrorResponse({ status: 409, error: { errorCode: 'COMMISSION_RULE_VERSION_CONFLICT' } })));
    const list = spyOn(api, 'list').and.callThrough();
    component.openNew(null, null);
    component.setField('percent', '16');
    component.save();
    tick(WAIT);
    fixture.detectChanges();
    expect(component.drawerOpen()).toBeTrue();
    expect(component.formError()).toEqual({ target: 'conflict', key: 'd3.ride.commission.errors.versionConflict' });
    expect(list).toHaveBeenCalled();
    finish();
  }));

  it('view only without RidePricing.Manage: no add buttons, the drawer never opens', fakeAsync(() => {
    setup({ manage: false });
    expect(el().querySelector('.rc-viewonly')).not.toBeNull();
    expect(el().querySelector('.rc-insp-add')).toBeNull();
    component.openNew(null, null);
    expect(component.drawerOpen()).toBeFalse();
    finish();
  }));

  it('a 403 shows the permission page', fakeAsync(() => {
    setup({}, (a) => spyOn(a, 'list').and.returnValue(throwError(() => new HttpErrorResponse({ status: 403 }))));
    expect(component.status()).toBe('forbidden');
    expect(el().querySelector('.rd-blocker')).not.toBeNull();
    finish();
  }));
});
