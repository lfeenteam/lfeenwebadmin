import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { Observable, of, throwError } from 'rxjs';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TABLER_ICONS } from 'src/app/icon/tabler-icons';
import { LoginService } from '../services/login/login.service';
import { LfeenPaymentsService } from '../services/lfeen-payments.service';
import { CopyService } from '../services/copy.service';
import { EsimComponent } from './esim/esim.component';
import { EsimService } from './esim/services/esim.service';
import { EsimListResponse, EsimSummary } from './esim/interfaces/esim.model';
import { LpMerchantsListComponent } from './lfeen-payments/merchants-list/merchants-list.component';
import { LpClientsListComponent } from './lfeen-payments/clients-list/clients-list.component';
import { PayClient } from './lfeen-payments/lfeen-payments.model';

/**
 * BUG-3835: when a read fails, eSIM (status card + scope tabs), payment-gateway merchants (status chips +
 * «لا يوجد تجار» footer) and connected systems (status chips) showed 0 next to the error. Counts that
 * aren't known now read «—», and the merchants footer is gone while the error shows. Successful loads
 * keep their numbers exactly as before.
 */
const FAIL = () => throwError(() => ({ status: 500 }));

const AR = {
  d3: {
    lfeenPayments: {
      merchants: { total: { zero: 'لا يوجد تجار', one: 'تاجر واحد', two: 'تاجران', few: '{{count}} تجار', many: '{{count}} تاجرًا', other: '{{count}} تاجر' } },
    },
  },
};

function setup(component: unknown, providers: unknown[]) {
  TestBed.configureTestingModule({
    imports: [component as never, TranslateModule.forRoot(), TablerIconsModule.pick(TABLER_ICONS)],
    providers: [
      provideRouter([]),
      provideNoopAnimations(),
      { provide: LoginService, useValue: { permissions: signal([]), currentUser: signal(null) } },
      { provide: ToastrService, useValue: { error: () => undefined, success: () => undefined } },
      { provide: CopyService, useValue: { copy: () => true } },
      ...(providers as never[]),
    ],
  });
  const t = TestBed.inject(TranslateService);
  t.setTranslation('ar', AR);
  t.use('ar');
}

describe('Counts while a load failed (BUG-3835)', () => {
  describe('eSIM', () => {
    const SUMMARY: EsimSummary = {
      totalEsims: 10, newEsimsThisMonth: 1, activeEsims: 6, activePercentage: 60, totalUsers: 4, newUsersThisMonth: 1,
      totalSalesSar: 100, salesDeltaVsLastMonthSar: 0, needsSupportAttentionCount: 0,
      statusCounts: { active: 5, pendingActivation: 1, suspended: 1, expired: 2, cancelled: 1 },
    };
    const LIST: EsimListResponse = { items: [], total: 0, page: 1, pageSize: 10, globalCount: 3, regionalCount: 2, localCount: 5 };

    function render(summary: () => Observable<EsimSummary>, list: () => Observable<EsimListResponse>) {
      setup(EsimComponent, [{ provide: EsimService, useValue: { getSummary: summary, getList: list } }]);
      const fixture = TestBed.createComponent(EsimComponent);
      fixture.detectChanges();
      return { fixture, cmp: fixture.componentInstance, el: fixture.nativeElement as HTMLElement };
    }

    const tabTexts = (el: HTMLElement) => Array.from(el.querySelectorAll('[data-tab] span')).map(s => s.textContent!.trim());

    it('summary and list fail: «—» in the status card and every scope tab, never 0', () => {
      const { cmp, el } = render(FAIL, FAIL);
      expect(cmp.loadError).toBeTrue();
      expect(cmp.statusSum).toBeNull();
      expect(el.querySelector('.ez-dist__head b')!.textContent!.trim()).toBe('—');
      el.querySelectorAll('.ez-legend b').forEach(b => expect(b.textContent!.trim()).toBe('—'));
      expect(tabTexts(el)).toEqual(['—', '—', '—', '—']);
    });

    it('a successful load keeps the real numbers', () => {
      const { cmp, el } = render(() => of(SUMMARY), () => of(LIST));
      expect(cmp.statusSum).toBe(10);
      expect(cmp.tabCount('all')).toBe(10);
      expect(cmp.tabCount('Global')).toBe(3);
      expect(cmp.tabCount('Local')).toBe(5);
      expect(tabTexts(el)).not.toContain('—');
    });

    it('only the list fails: tabs read «—», the status card keeps the summary', () => {
      const { cmp, el } = render(() => of(SUMMARY), FAIL);
      expect(cmp.statusSum).toBe(10);
      expect(tabTexts(el)).toEqual(['—', '—', '—', '—']);
    });

    it('a list that loaded then fails on retry drops the old tab counts', () => {
      let fail = false;
      const { cmp, fixture, el } = render(() => of(SUMMARY), () => (fail ? FAIL() : of(LIST)));
      expect(cmp.tabCount('all')).toBe(10);
      fail = true;
      cmp.load();
      fixture.detectChanges();
      expect(cmp.tabCount('all')).toBeNull();
      expect(tabTexts(el)).toEqual(['—', '—', '—', '—']);
    });
  });

  describe('payment-gateway merchants', () => {
    let failing: boolean;
    let total: number;

    function render() {
      setup(LpMerchantsListComponent, [{
        provide: LfeenPaymentsService, useValue: {
          clients: () => of([]),
          merchants: () => (failing ? FAIL() : of([])),
          merchantsPage: (q: { pageSize: number; status?: string[] }) => {
            if (failing) return FAIL();
            const n = q.pageSize === 1 && q.status?.length ? (q.status[0] === 'pending_review' ? 2 : 1) : total;
            return of({ legacy: false, items: [], totalCount: n, totalPages: n ? 1 : 0 });
          },
        },
      }]);
      const fixture = TestBed.createComponent(LpMerchantsListComponent);
      fixture.detectChanges();
      return { fixture, cmp: fixture.componentInstance, el: fixture.nativeElement as HTMLElement };
    }

    const chipTexts = (el: HTMLElement) => Array.from(el.querySelectorAll('.ml-chip-n')).map(s => s.textContent!.trim());

    beforeEach(() => { failing = false; total = 12; });

    it('the list fails: «—» on every status chip, no footer and no «لا يوجد تجار»', () => {
      failing = true;
      const { el } = render();
      expect(chipTexts(el).length).toBe(5);
      expect(chipTexts(el)).toEqual(['—', '—', '—', '—', '—']);
      expect(el.querySelector('.lp-foot')).toBeNull();
      expect(el.textContent).not.toContain('لا يوجد تجار');
      expect(el.querySelector('app-dashboard-empty')).not.toBeNull();
    });

    it('a list that loaded then fails drops the old counts, total and awaiting-review callout', () => {
      const { cmp, fixture, el } = render();
      expect(cmp.statusCount('')).toBe(12);
      expect(cmp.pendingTotal).toBe(2);
      failing = true;
      cmp.load();
      fixture.detectChanges();
      expect(cmp.statusCount('')).toBeNull();
      expect(cmp.pendingTotal).toBe(0);
      expect(cmp.grandTotal).toBeNull();
      expect(chipTexts(el)).toEqual(['—', '—', '—', '—', '—']);
      expect(el.querySelector('.lp-foot')).toBeNull();
      expect(el.querySelector('.ml-callout')).toBeNull();
    });

    it('a really empty platform (load succeeded, no filters) still says «لا يوجد تجار»', () => {
      total = 0;
      const { cmp, el } = render();
      expect(cmp.statusCount('')).toBe(0);
      expect(el.querySelector('.lp-foot')!.textContent).toContain('لا يوجد تجار');
    });
  });

  describe('connected systems', () => {
    const sys = (p: Partial<PayClient>): PayClient => ({ id: 'c1', name: 'نظام أ', clientId: 'cid_1', status: 'Active', ...p } as PayClient);

    function render(clients: () => Observable<PayClient[]>) {
      setup(LpClientsListComponent, [{
        provide: LfeenPaymentsService, useValue: { clients, allMerchants: () => of([]) },
      }]);
      const fixture = TestBed.createComponent(LpClientsListComponent);
      fixture.detectChanges();
      return { fixture, cmp: fixture.componentInstance, el: fixture.nativeElement as HTMLElement };
    }

    const chipTexts = (el: HTMLElement) => Array.from(el.querySelectorAll('.sl-chip-n')).map(s => s.textContent!.trim());

    it('the list fails: «—» on every status chip, not 0', () => {
      const { cmp, el } = render(FAIL);
      expect(cmp.count('')).toBeNull();
      expect(chipTexts(el)).toEqual(['—', '—', '—', '—']);
    });

    it('a successful load keeps the real counts', () => {
      const { cmp, el } = render(() => of([sys({}), sys({ id: 'c2', status: 'Suspended' })]));
      expect(cmp.count('')).toBe(2);
      expect(cmp.count('suspended')).toBe(1);
      expect(chipTexts(el)).not.toContain('—');
    });

    it('a successful empty load still counts 0 (that is a real answer)', () => {
      const { cmp } = render(() => of([]));
      expect(cmp.count('')).toBe(0);
    });
  });
});
