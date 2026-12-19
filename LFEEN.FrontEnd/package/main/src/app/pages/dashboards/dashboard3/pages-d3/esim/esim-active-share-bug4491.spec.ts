import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { Observable, of, throwError } from 'rxjs';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TABLER_ICONS } from 'src/app/icon/tabler-icons';
import { LoginService } from '../../services/login/login.service';
import { CopyService } from '../../services/copy.service';
import { EsimComponent } from './esim.component';
import { EsimService } from './services/esim.service';
import { EsimListResponse, EsimSummary } from './interfaces/esim.model';

/**
 * BUG-4491: in the eSIM sales card the «Active share» number sat in a <span> inside the <b>, so it took the
 * small-label rule (11px/700, muted) while the «%» after it stayed 18px — «₀%». The count-up now sits on the
 * <b> itself like «Total SIMs» and «Total users», and the «%» is part of the formatted text.
 */
const SUMMARY: EsimSummary = {
  totalEsims: 10, newEsimsThisMonth: 0, activeEsims: 0, activePercentage: 0, totalUsers: 4, newUsersThisMonth: 0,
  totalSalesSar: 296, salesDeltaVsLastMonthSar: 0, needsSupportAttentionCount: 2,
  statusCounts: { active: 0, pendingActivation: 0, suspended: 0, expired: 8, cancelled: 2 },
};
const LIST: EsimListResponse = { items: [], total: 0, page: 1, pageSize: 10, globalCount: 0, regionalCount: 0, localCount: 0 };

function render(summary: () => Observable<EsimSummary>, lang = 'en') {
  TestBed.configureTestingModule({
    imports: [EsimComponent, TranslateModule.forRoot(), TablerIconsModule.pick(TABLER_ICONS)],
    providers: [
      provideRouter([]),
      provideNoopAnimations(),
      { provide: LoginService, useValue: { permissions: signal([]), currentUser: signal(null) } },
      { provide: ToastrService, useValue: { error: () => undefined, success: () => undefined } },
      { provide: CopyService, useValue: { copy: () => true } },
      { provide: EsimService, useValue: { getSummary: summary, getList: () => of(LIST) } },
    ],
  });
  TestBed.inject(TranslateService).use(lang);
  const fixture = TestBed.createComponent(EsimComponent);
  fixture.detectChanges();
  return { fixture, cmp: fixture.componentInstance, el: fixture.nativeElement as HTMLElement };
}

/** The three KPI numbers under «Total sales»: SIMs, users, active share. */
const miniNumbers = (el: HTMLElement) => Array.from(el.querySelectorAll<HTMLElement>('.ez-sales__mini > div > b'));

describe('eSIM sales card — active share (BUG-4491)', () => {
  // Reduced motion: the count-up writes the final value at once instead of waiting to scroll into view.
  beforeEach(() => {
    const real = window.matchMedia.bind(window);
    spyOn(window, 'matchMedia').and.callFake((q: string) => {
      const mql = real(q);
      return q.includes('prefers-reduced-motion') ? Object.create(mql, { matches: { value: true } }) : mql;
    });
  });

  it('the active-share number is a plain <b> like its neighbours, with no <span> inside', () => {
    const { el } = render(() => of(SUMMARY));
    const nums = miniNumbers(el);
    expect(nums.length).toBe(3);
    nums.forEach(b => expect(b.querySelector('span')).withContext(b.textContent!).toBeNull());
  });

  it('shows the number and «%» together as one text: 0 → «0%»', () => {
    const { el } = render(() => of(SUMMARY));
    const [sims, users, share] = miniNumbers(el).map(b => b.textContent!.trim());
    expect(sims).toBe('10');
    expect(users).toBe('4');
    expect(share).toBe('0%');
  });

  it('a non-zero share also carries its «%»: 60 → «60%»', () => {
    const { el } = render(() => of({ ...SUMMARY, activePercentage: 60 }));
    expect(miniNumbers(el)[2].textContent!.trim()).toBe('60%');
  });

  it('keeps one decimal for fractional shares: 33.33 → «33.3%»', () => {
    const { cmp } = render(() => of(SUMMARY));
    expect(cmp.fmtPercent(33.33)).toBe('33.3%');
    expect(cmp.fmtPercent(100)).toBe('100%');
  });

  it('renders at the same computed size and weight as «Total SIMs»', () => {
    const { el } = render(() => of(SUMMARY));
    const [sims, , share] = miniNumbers(el).map(b => getComputedStyle(b));
    expect(share.fontSize).toBe(sims.fontSize);
    expect(share.fontWeight).toBe(sims.fontWeight);
    expect(share.color).toBe(sims.color);
  });

  it('a failed summary reads «—» with no dangling «%»', () => {
    const { el } = render(() => throwError(() => ({ status: 500 })));
    const share = miniNumbers(el)[2].textContent!.trim();
    expect(share).toBe('—');
  });

  it('the small labels under the numbers keep their own label style', () => {
    const { el } = render(() => of(SUMMARY));
    const labels = el.querySelectorAll('.ez-sales__mini > div > span');
    expect(labels.length).toBe(3);
  });
});
