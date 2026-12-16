import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TABLER_ICONS } from 'src/app/icon/tabler-icons';
import { LfeenPaymentsService } from '../../services/lfeen-payments.service';
import { LoginService } from '../../services/login/login.service';
import { CopyService } from '../../services/copy.service';
import { LpEventDialogComponent } from './event-dialog/event-dialog.component';
import { LpEventsListComponent } from './events-list/events-list.component';
import { DELIVERY_STATUSES, PayEvent, lpEventQueued, lpEventStatus, lpTone } from './lfeen-payments.model';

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
    events: { nextIn: 'المحاولة التالية {{when}}', nextAttempt: 'المحاولة التالية', noEndpoint: 'غير موجود', hasEndpoint: 'موجود' },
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

    it('does not add «لن يُرسل» to the filter chips (they go to the API as deliveryStatus)', () => {
      expect([...DELIVERY_STATUSES]).toEqual(['pending', 'delivered', 'dead_lettered']);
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

    it('keeps only the three API statuses as filter chips', () => {
      const el = render([stuck]);
      expect(el.querySelectorAll('.pl-chip').length).toBe(3);
      expect(sentStatus ?? []).toEqual([]);
    });
  });
});
