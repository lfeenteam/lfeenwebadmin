import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TABLER_ICONS } from 'src/app/icon/tabler-icons';
import { LfeenPaymentsService } from '../../services/lfeen-payments.service';
import { LoginService } from '../../services/login/login.service';
import { CopyService } from '../../services/copy.service';
import { LpEventDialogComponent } from './event-dialog/event-dialog.component';
import { LpEventsListComponent } from './events-list/events-list.component';
import { DELIVERY_STATUSES, EVENT_FILTER_STATUSES, PayEvent, lpEventQueued, lpEventStatus, lpTone } from './lfeen-payments.model';

/**
 * BUG-4162: a `pending` event with `deliverable: false` (no webhook URL) will never be sent and the
 * daily reconciliation doesn't count it — so it shows grey «لن يُرسل — لا يوجد رابط استقبال», never
 * «جارٍ الإرسال · المحاولة التالية أمس». Everything else stays as it was.
 */
const YESTERDAY = new Date(Date.now() - 24 * 3600_000).toISOString();
const SOON = new Date(Date.now() + 10 * 60_000).toISOString();

const ev = (p: Partial<PayEvent>): PayEvent =>
  ({ id: 'e1', publicId: 'evt_a217Wosz2M8OSgV0', type: 'payment_intent.succeeded', attempts: 0, ...p } as PayEvent);

const stuck = ev({ deliveryStatus: 'pending', deliverable: false, canRedeliver: false, nextAttemptAtUtc: YESTERDAY });
const queued = ev({ id: 'e2', publicId: 'evt_q', deliveryStatus: 'pending', deliverable: true, attempts: 1, nextAttemptAtUtc: SOON });

const AR = {
  d3: { lfeenPayments: {
    deliveryStatus: { pending: 'جارٍ الإرسال', delivered: 'وصل', dead_lettered: 'توقف الإرسال', undeliverable: 'لن يُرسَل — لا يوجد رابط استقبال' },
    events: { nextIn: 'المحاولة التالية {{when}}', nextAttempt: 'المحاولة التالية', noEndpoint: 'غير موجود', hasEndpoint: 'موجود',
      filterUndeliverable: 'لن تُرسَل', filterUndeliverableHint: 'أحداث معلّقة لا يوجد رابط استقبال سيستقبلها' },
  } },
};

describe('Events that will never be sent (BUG-4162)', () => {
  describe('lpEventStatus / lpEventQueued', () => {
    it('shows pending + deliverable:false as undeliverable, not queued', () => {
      expect(lpEventStatus(stuck)).toBe('undeliverable');
      expect(lpEventQueued(stuck)).toBeFalse();
      expect(lpTone(lpEventStatus(stuck))).toBe(''); // grey
    });

    it('keeps a deliverable pending event as «جارٍ الإرسال»', () => {
      expect(lpEventStatus(queued)).toBe('pending');
      expect(lpEventQueued(queued)).toBeTrue();
      expect(lpTone('pending')).toBe('is-warn');
    });

    it('keeps pending when the API does not send `deliverable` (older API)', () => {
      expect(lpEventStatus(ev({ deliveryStatus: 'pending' }))).toBe('pending');
      expect(lpEventStatus(ev({ deliveryStatus: 'pending', deliverable: null }))).toBe('pending');
    });

    it('never touches delivered / dead_lettered, whatever `deliverable` says', () => {
      expect(lpEventStatus(ev({ deliveryStatus: 'delivered', deliverable: false }))).toBe('delivered');
      expect(lpEventStatus(ev({ deliveryStatus: 'dead_lettered', deliverable: false }))).toBe('dead_lettered');
      expect(lpEventStatus(null)).toBe('');
    });

    it('keeps the API field values as they are; the filter adds «لن تُرسَل» (TAS-3599)', () => {
      expect([...DELIVERY_STATUSES]).toEqual(['pending', 'delivered', 'dead_lettered']);
      expect([...EVENT_FILTER_STATUSES]).toEqual(['pending', 'undeliverable', 'delivered', 'dead_lettered']);
    });
  });

  describe('event dialog', () => {
    function render(e: PayEvent) {
      TestBed.configureTestingModule({
        imports: [LpEventDialogComponent, TranslateModule.forRoot(), TablerIconsModule.pick(TABLER_ICONS)],
        providers: [
          { provide: LfeenPaymentsService, useValue: { event: () => of({ payload: {} }) } },
          { provide: LoginService, useValue: { permissions: signal([]) } },
          { provide: CopyService, useValue: { copy: () => true } },
        ],
      });
      const t = TestBed.inject(TranslateService);
      t.setTranslation('ar', AR);
      t.use('ar');
      const fixture = TestBed.createComponent(LpEventDialogComponent);
      fixture.componentRef.setInput('event', e);
      fixture.detectChanges();
      return fixture.nativeElement as HTMLElement;
    }

    it('shows «لن يُرسَل» in grey, no next attempt, no warning icon', () => {
      const el = render(stuck);
      const pill = el.querySelector('[data-delivery]')!;
      expect(pill.getAttribute('data-delivery')).toBe('undeliverable');
      expect(pill.textContent).toContain('لن يُرسَل');
      expect(pill.classList.contains('is-warn')).toBeFalse();
      expect(el.textContent).not.toContain('المحاولة التالية');
      expect(el.querySelector('.lp-dlg-ic')!.classList.contains('is-warn')).toBeFalse();
      expect(el.textContent).toContain('غير موجود');
    });

    it('a queued event keeps «جارٍ الإرسال» and its next attempt', () => {
      const el = render(queued);
      const pill = el.querySelector('[data-delivery]')!;
      expect(pill.getAttribute('data-delivery')).toBe('pending');
      expect(pill.classList.contains('is-warn')).toBeTrue();
      expect(el.textContent).toContain('المحاولة التالية');
      expect(el.querySelector('.lp-dlg-ic')!.classList.contains('is-warn')).toBeTrue();
    });
  });

  describe('events list', () => {
    let sentStatus: string[] | undefined;

    function render(rows: PayEvent[]) {
      sentStatus = undefined;
      TestBed.configureTestingModule({
        imports: [LpEventsListComponent, TranslateModule.forRoot(), TablerIconsModule.pick(TABLER_ICONS)],
        providers: [
          provideRouter([]),
          {
            provide: LfeenPaymentsService, useValue: {
              events: (q: { status?: string[] }) => {
                sentStatus = q.status;
                return of({ items: rows, totalCount: rows.length, totalPages: 1, legacy: false });
              },
              clients: () => of([]),
              event: () => of({ payload: {} }),
            },
          },
          { provide: LoginService, useValue: { permissions: signal([]) } },
          { provide: CopyService, useValue: { copy: () => true } },
        ],
      });
      const t = TestBed.inject(TranslateService);
      t.setTranslation('ar', AR);
      t.use('ar');
      const fixture = TestBed.createComponent(LpEventsListComponent);
      fixture.detectChanges();
      return fixture.nativeElement as HTMLElement;
    }

    const row = (el: HTMLElement, id: string) => el.querySelector(`tr[data-event-id="${id}"]`) as HTMLElement;

    it('shows the stuck event grey without «المحاولة التالية», the queued one as before', () => {
      const el = render([stuck, queued]);
      const s = row(el, 'e1');
      expect(s.querySelector('[data-delivery]')!.getAttribute('data-delivery')).toBe('undeliverable');
      expect(s.querySelector('[data-delivery]')!.textContent).toContain('لن يُرسَل');
      expect(s.textContent).not.toContain('المحاولة التالية');

      const q = row(el, 'e2');
      expect(q.querySelector('[data-delivery]')!.getAttribute('data-delivery')).toBe('pending');
      expect(q.querySelector('[data-delivery]')!.classList.contains('is-warn')).toBeTrue();
      expect(q.textContent).toContain('المحاولة التالية');
    });

    it('shows four filter chips, «لن تُرسَل» grey with its hint, none on at first (TAS-3599)', () => {
      const el = render([stuck]);
      const chips = Array.from(el.querySelectorAll<HTMLElement>('.pl-chip'));
      expect(chips.map(c => c.getAttribute('data-status'))).toEqual(['pending', 'undeliverable', 'delivered', 'dead_lettered']);
      const u = chips[1];
      expect(u.textContent!.trim()).toBe('لن تُرسَل');
      expect(u.getAttribute('title')).toBe('أحداث معلّقة لا يوجد رابط استقبال سيستقبلها');
      expect(u.getAttribute('data-tone')).toBe('');
      expect(u.getAttribute('aria-pressed')).toBe('false');
      // The other chips keep their labels and no hint.
      expect(chips[0].textContent!.trim()).toBe('جارٍ الإرسال');
      expect(chips[0].hasAttribute('title')).toBeFalse();
      expect(sentStatus ?? []).toEqual([]);
    });

    it('clicking «لن تُرسَل» asks the API for undeliverable, alone or with other statuses', async () => {
      const el = render([stuck]);
      const chip = (s: string) => el.querySelector<HTMLElement>(`.pl-chip[data-status="${s}"]`)!;

      chip('undeliverable').click();
      await new Promise(r => setTimeout(r));
      expect(sentStatus).toEqual(['undeliverable']);

      chip('pending').click();
      await new Promise(r => setTimeout(r));
      expect(sentStatus).toEqual(['undeliverable', 'pending']);

      chip('undeliverable').click();
      await new Promise(r => setTimeout(r));
      expect(sentStatus).toEqual(['pending']);
    });
  });

  describe('events list opened from a link', () => {
    function renderAt(status: string) {
      let sent: string[] | undefined;
      TestBed.configureTestingModule({
        imports: [LpEventsListComponent, TranslateModule.forRoot(), TablerIconsModule.pick(TABLER_ICONS)],
        providers: [
          provideRouter([]),
          { provide: ActivatedRoute, useValue: { queryParamMap: of(convertToParamMap({ status })) } },
          {
            provide: LfeenPaymentsService, useValue: {
              events: (q: { status?: string[] }) => {
                sent = q.status;
                return of({ items: [], totalCount: 0, totalPages: 0, legacy: false });
              },
              clients: () => of([]),
            },
          },
          { provide: LoginService, useValue: { permissions: signal([]) } },
          { provide: CopyService, useValue: { copy: () => true } },
        ],
      });
      const t = TestBed.inject(TranslateService);
      t.setTranslation('ar', AR);
      t.use('ar');
      const fixture = TestBed.createComponent(LpEventsListComponent);
      fixture.detectChanges();
      return { el: fixture.nativeElement as HTMLElement, sent: () => sent };
    }

    it('?status=undeliverable turns the chip on and filters by it', () => {
      const { el, sent } = renderAt('undeliverable');
      expect(sent()).toEqual(['undeliverable']);
      expect(el.querySelector('.pl-chip[data-status="undeliverable"]')!.getAttribute('aria-pressed')).toBe('true');
    });

    it('an unknown status in the link is still dropped', () => {
      const { sent } = renderAt('bogus,delivered');
      expect(sent()).toEqual(['delivered']);
    });
  });
});

describe('LfeenPaymentsService.events — undeliverable on the wire (TAS-3599)', () => {
  it('sends the statuses as deliveryStatus, comma-separated, never as status', () => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    const service = TestBed.inject(LfeenPaymentsService);
    const http = TestBed.inject(HttpTestingController);

    service.events({ pageNumber: 1, status: ['pending', 'undeliverable'] }).subscribe();
    const req = http.expectOne(r => r.url.endsWith('/events'));
    expect(req.request.params.get('deliveryStatus')).toBe('pending,undeliverable');
    expect(req.request.params.has('status')).toBeFalse();
    req.flush({ data: { items: [], totalCount: 0, totalPages: 0 } });
    http.verify();
  });
});
