import { HttpErrorResponse } from '@angular/common/http';
import { ComponentFixture, TestBed, fakeAsync, tick } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { Observable, of, throwError } from 'rxjs';
import { RideFareSimulation, RideFareSimulationInput } from '../../interfaces/ride-admin-screens.model';
import { GoogleMapsLoaderService } from 'src/app/services/google-maps-loader.service';
import { RideFareSimulationApi } from '../../services/ride-fare-simulation.service';
import { RIDE_SIM_SAMPLE, RidePriceSimulationComponent } from './ride-price-simulation.component';

const SIM: RideFareSimulation = {
  zoneCode: 'riyadh', categoryKey: 'economy', distanceMeters: 14400, durationSeconds: 900, isRouteEstimate: false,
  baseFareHalalas: 700, distanceHalalas: 2200, timeHalalas: 520, minimumApplied: false, fareHalalas: 3420,
  commissionRuleId: '3', commissionHalalas: 446, driverNetHalalas: 2528, fareExcludingVatHalalas: 2974, vatHalalas: 446,
  hasFeeRule: true, cancelFeeHalalas: 500, cancelFreeMinutes: 1, waitPerMinuteHalalas: 100, waitFreeMinutes: 1, waitMaxMinutes: 10,
  feeDriverSharePercent: 80,
};

describe('RidePriceSimulationComponent (TAS-3728)', () => {
  let fixture: ComponentFixture<RidePriceSimulationComponent>;
  let calls: RideFareSimulationInput[];
  let answer: () => Observable<RideFareSimulation | null>;

  const el = (): HTMLElement => fixture.nativeElement;
  const cmp = () => fixture.componentInstance;

  function setup() {
    calls = [];
    const api: RideFareSimulationApi = {
      simulate: (i) => { calls.push(i); return answer(); },
      categories: () => of([{ code: 'economy', nameAr: 'اقتصادي', nameEn: 'Economy' }, { code: 'comfort', nameAr: 'كومفورت', nameEn: 'Comfort' }]),
      zones: () => of([{ code: 'riyadh', nameAr: 'الرياض', nameEn: 'Riyadh' }]),
    };
    TestBed.configureTestingModule({
      imports: [RidePriceSimulationComponent, TranslateModule.forRoot(), TablerIconsModule.pick({})],
      providers: [
        { provide: RideFareSimulationApi, useValue: api },
        // No Google Maps in tests: the map stays on its loading state; the page works without it.
        { provide: GoogleMapsLoaderService, useValue: { load: () => new Promise<void>(() => {}) } },
      ],
    });
    fixture = TestBed.createComponent(RidePriceSimulationComponent);
    fixture.detectChanges();
  }

  beforeEach(() => (answer = () => of(SIM)));

  it('asks for valid coordinates before calling the API', () => {
    setup();
    cmp().patch({ pickup: 'العليا', dropoff: '' });
    cmp().calculate();
    fixture.detectChanges();
    expect(calls.length).toBe(0);
    expect(el().querySelectorAll('.rd-err').length).toBe(2);
    expect(el().querySelector('select')).toBeNull(); // the category is a menu pill
    expect(el().querySelector('.rps-pill')?.textContent).toContain('اقتصادي');
  });

  it('sends the two points and the category, and shows the fare, VAT, commission, net and fees', () => {
    setup();
    cmp().useSample();
    cmp().patch({ categoryKey: 'comfort' });
    cmp().calculate();
    fixture.detectChanges();
    expect(calls[0]).toEqual({ pickup: { lat: 24.6907, lng: 46.6852 }, dropoff: { lat: 24.8106, lng: 46.6106 }, categoryKey: 'comfort' });
    expect(cmp().form().pickup).toBe(RIDE_SIM_SAMPLE.pickup);
    const text = el().textContent ?? '';
    for (const k of ['line.fare', 'line.vat', 'line.commission', 'line.driverNet', 'fees.cancel', 'fees.wait']) {
      expect(text).withContext(k).toContain('d3.ride.screens.sim.' + k);
    }
    expect(text).toContain('34.20');
    expect(text).toContain('25.28');
    expect(text).not.toContain('d3.ride.screens.sim.fees.none');
    expect(text).not.toContain('d3.ride.screens.sim.estimate');
  });

  it('a point picked on the map fills its field; after the pickup the next click is the drop-off', () => {
    setup();
    expect(el().querySelector('app-ride-sim-point-map')).not.toBeNull();
    expect(cmp().picking()).toBe('pickup');
    cmp().onPicked({ kind: 'pickup', point: { lat: 24.69, lng: 46.68 } });
    expect(cmp().form().pickup).toBe('24.69, 46.68');
    expect(cmp().picking()).toBe('dropoff');
    cmp().onPicked({ kind: 'dropoff', point: { lat: 24.81, lng: 46.61 } });
    cmp().calculate();
    expect(calls[0]).toEqual(jasmine.objectContaining({ pickup: { lat: 24.69, lng: 46.68 }, dropoff: { lat: 24.81, lng: 46.61 } }));
    // Dragging the pickup again keeps the drop-off as it is.
    cmp().onPicked({ kind: 'pickup', point: { lat: 24.7, lng: 46.7 } });
    expect(cmp().picking()).toBe('dropoff');
    expect(cmp().form().dropoff).toBe('24.81, 46.61');
  });

  it('says so when no fee rule runs, and when the distance is an estimate', () => {
    answer = () => of({ ...SIM, hasFeeRule: false, cancelFeeHalalas: 0, isRouteEstimate: true });
    setup();
    cmp().useSample();
    cmp().calculate();
    fixture.detectChanges();
    expect(el().textContent).toContain('d3.ride.screens.sim.fees.none');
    expect(el().textContent).toContain('d3.ride.screens.sim.estimate');
    expect(el().querySelector('.rps-fees')).toBeNull();
  });

  it('explains the API refusals in words and shows no price', () => {
    const cases: [string, string][] = [
      ['FARE_NOT_AVAILABLE', 'fare'], ['ZONE_NOT_COVERED', 'zone'], ['CATEGORY_NOT_AVAILABLE', 'category'], ['OTHER', 'failed'],
    ];
    setup();
    cmp().useSample();
    for (const [code, kind] of cases) {
      answer = () => throwError(() => new HttpErrorResponse({ status: 400, error: { errorCode: code } }));
      cmp().calculate();
      fixture.detectChanges();
      expect(cmp().failure()).withContext(code).toBe(kind as never);
      expect(cmp().result()).toBeNull();
      expect(el().textContent).toContain(`d3.ride.screens.sim.fail.${kind}.title`);
    }
  });

  it('an answer with no fare is never shown as a price', () => {
    answer = () => of(null);
    setup();
    cmp().useSample();
    cmp().calculate();
    expect(cmp().failure()).toBe('empty');
    expect(cmp().result()).toBeNull();
  });

  describe('TAS-3994: stops', () => {
    const addFilled = (...points: string[]) => points.forEach((p) => {
      cmp().addStop();
      cmp().setStop(cmp().form().stops.length - 1, p);
    });

    it('starts with no stops: one «add» button, and the request has no stops key', () => {
      setup();
      expect(cmp().form().stops).toEqual([]);
      expect(el().querySelector('.rps-add-stop.is-first')).not.toBeNull();
      expect(el().querySelector('.rps-stops')).toBeNull();
      cmp().useSample();
      cmp().calculate();
      expect('stops' in calls[0]).toBeFalse();
    });

    it('sends the stops in order and says the route went through them', () => {
      setup();
      cmp().useSample();
      addFilled('24.7225, 46.6835', '24.7318, 46.6912');
      cmp().calculate();
      fixture.detectChanges();
      expect(calls[0].stops).toEqual([{ lat: 24.7225, lng: 46.6835 }, { lat: 24.7318, lng: 46.6912 }]);
      expect(cmp().pricedStops()).toBe(2);
      expect(el().querySelectorAll('.rps-stop').length).toBe(2);
    });

    it('a new stop only after the last is filled, never past 3', () => {
      setup();
      cmp().addStop();
      expect(cmp().canAddStop()).toBeFalse(); // stop 1 still empty
      cmp().addStop();
      expect(cmp().form().stops.length).toBe(1);
      cmp().setStop(0, '24.72, 46.68');
      addFilled('24.73, 46.69', '24.735, 46.695');
      expect(cmp().form().stops.length).toBe(3);
      expect(cmp().canAddStop()).toBeFalse();
      cmp().addStop();
      expect(cmp().form().stops.length).toBe(3);
      fixture.detectChanges();
      expect(el().querySelector('.rps-add-stop')).toBeNull();
      expect(el().textContent).toContain('d3.ride.screens.sim.stops.max');
    });

    it('an empty or wrong stop blocks the price (never dropped silently)', () => {
      setup();
      cmp().useSample();
      cmp().addStop();
      cmp().calculate();
      expect(calls.length).toBe(0);
      cmp().setStop(0, '24.73');
      cmp().calculate();
      fixture.detectChanges();
      expect(calls.length).toBe(0);
      expect(el().querySelectorAll('.rps-stop-err').length).toBe(1);
      cmp().removeStop(0);
      cmp().calculate();
      expect(calls.length).toBe(1);
      expect('stops' in calls[0]).toBeFalse();
    });

    it('removing the middle stop renumbers the rest (no gap)', () => {
      setup();
      cmp().useSample();
      addFilled('24.72, 46.68', '24.73, 46.69', '24.735, 46.695');
      cmp().removeStop(1);
      cmp().calculate();
      expect(calls[0].stops).toEqual([{ lat: 24.72, lng: 46.68 }, { lat: 24.735, lng: 46.695 }]);
    });

    it('the map picker lists the stops, and a click fills the picked stop', () => {
      setup();
      cmp().useSample();
      cmp().addStop();
      expect(cmp().pointKinds()).toEqual(['pickup', 'stop1', 'dropoff']);
      expect(cmp().picking()).toBe('stop1');
      cmp().onPicked({ kind: 'stop1', point: { lat: 24.72, lng: 46.68 } });
      expect(cmp().form().stops[0]).toBe('24.72, 46.68');
      cmp().removeStop(0);
      expect(cmp().picking()).toBe('pickup');
    });

    it('a changed stop marks the shown price as stale', () => {
      setup();
      cmp().useSample();
      addFilled('24.72, 46.68');
      cmp().calculate();
      expect(cmp().stale()).toBeFalse();
      cmp().setStop(0, '24.725, 46.685');
      expect(cmp().stale()).toBeTrue();
    });

    it('explains the stop refusals without a retry button', () => {
      setup();
      cmp().useSample();
      addFilled('24.72, 46.68');
      for (const [code, kind] of [['RIDE_STOPS_NOT_AVAILABLE', 'stopsOff'], ['RIDE_TOO_MANY_STOPS', 'tooManyStops']]) {
        answer = () => throwError(() => new HttpErrorResponse({ status: 400, error: { errorCode: code } }));
        cmp().calculate();
        fixture.detectChanges();
        expect(cmp().failure()).withContext(code).toBe(kind as never);
        expect(el().textContent).toContain(`d3.ride.screens.sim.fail.${kind}.title`);
        expect(el().querySelector('.rd-blocker .rd-btn')).withContext(code).toBeNull();
      }
    });
  });

  describe('BUG-5250: brings the result into view when the columns stack', () => {
    let scroll: jasmine.Spy;
    let top: number;
    /** Whether the (first, smooth) scroll gets there, or a late layout change stops it midway. */
    let smoothArrives: boolean;

    beforeEach(() => {
      top = window.innerHeight + 400; // under the form and the map, as at 390px wide
      smoothArrives = true;
      scroll = spyOn(HTMLElement.prototype, 'scrollIntoView').and.callFake((o?: boolean | ScrollIntoViewOptions) => {
        if (typeof o === 'object' && o.behavior === 'smooth' && !smoothArrives) top = window.innerHeight - 55;
        else top = 96;
      });
      const real = HTMLElement.prototype.getBoundingClientRect;
      spyOn(HTMLElement.prototype, 'getBoundingClientRect').and.callFake(function (this: HTMLElement) {
        return this.classList.contains('rps-result') ? ({ top } as DOMRect) : real.call(this);
      });
    });

    function run() {
      setup();
      cmp().useSample();
      cmp().calculate();
      fixture.detectChanges(); // the render afterNextRender waits for
    }

    it('scrolls to the fare after the render, not before it', fakeAsync(() => {
      setup();
      cmp().useSample();
      cmp().calculate();
      tick(); // a bare timer: the result isn't rendered yet, so nothing is measured
      expect(scroll).not.toHaveBeenCalled();
      fixture.detectChanges();
      expect(scroll).toHaveBeenCalledTimes(1);
      expect((scroll.calls.mostRecent().object as HTMLElement).classList).toContain('rps-result');
      expect(scroll.calls.mostRecent().args[0]).toEqual(jasmine.objectContaining({ block: 'start' }));
      tick(1000);
      expect(scroll).toHaveBeenCalledTimes(1); // it got there: no second scroll
    }));

    it('finishes a smooth scroll that a late layout change stopped midway (re-test: 0 → 409, then stuck)', fakeAsync(() => {
      smoothArrives = false;
      run();
      expect(scroll).toHaveBeenCalledTimes(1);
      tick(1000);
      expect(scroll).toHaveBeenCalledTimes(2);
      expect(scroll.calls.mostRecent().args[0]).toEqual(jasmine.objectContaining({ block: 'start', behavior: 'auto' }));
      expect(top).toBe(96);
    }));

    it('leaves the page alone if the admin scrolls on their own meanwhile', fakeAsync(() => {
      smoothArrives = false;
      run();
      window.dispatchEvent(new Event('wheel'));
      tick(1000);
      expect(scroll).toHaveBeenCalledTimes(1);
    }));

    it('scrolls to the refusal too (FARE_NOT_AVAILABLE)', fakeAsync(() => {
      answer = () => throwError(() => new HttpErrorResponse({ status: 400, error: { errorCode: 'FARE_NOT_AVAILABLE' } }));
      run();
      expect(cmp().failure()).toBe('fare');
      expect(scroll).toHaveBeenCalledTimes(1);
      tick(1000);
    }));

    it('does not move the page when the result is already in view (wide screen)', fakeAsync(() => {
      top = 200;
      run();
      tick(1000);
      expect(scroll).not.toHaveBeenCalled();
    }));

    it('does not scroll when the points are invalid and nothing was asked', fakeAsync(() => {
      setup();
      cmp().calculate();
      tick();
      expect(scroll).not.toHaveBeenCalled();
    }));
  });
});
