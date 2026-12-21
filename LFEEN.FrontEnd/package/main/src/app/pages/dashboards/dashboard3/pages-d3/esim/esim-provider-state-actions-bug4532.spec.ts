import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslateModule } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { of } from 'rxjs';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TABLER_ICONS } from 'src/app/icon/tabler-icons';
import { LoginService } from '../../services/login/login.service';
import { CopyService } from '../../services/copy.service';
import { EsimComponent } from './esim.component';
import { EsimService } from './services/esim.service';
import { EsimDetailDrawerComponent } from './esim-detail-drawer/esim-detail-drawer.component';
import {
  EsimDetail, EsimListItem, EsimListResponse, EsimStatusBucket, EsimSummary, esimSupportsStateActions,
} from './interfaces/esim.model';

/**
 * BUG-4532: the core refuses suspend / unsuspend / revoke for an eSIMerge SIM (422 ESIM_ACTION_NOT_SUPPORTED),
 * yet the buttons showed by status alone. With supportsStateActions=false they're gone from the row menu and
 * the drawer (the drawer says why); a missing flag keeps everything as before.
 */
const SUMMARY: EsimSummary = {
  totalEsims: 0, newEsimsThisMonth: 0, activeEsims: 0, activePercentage: 0, totalUsers: 0, newUsersThisMonth: 0,
  totalSalesSar: 0, salesDeltaVsLastMonthSar: 0, needsSupportAttentionCount: 0,
  statusCounts: { active: 0, pendingActivation: 0, suspended: 0, expired: 0, cancelled: 0 },
};

function item(esimId: string, statusBucket: EsimStatusBucket, extra: Partial<EsimListItem> = {}): EsimListItem {
  return {
    esimId, orderId: 'o-' + esimId, userId: 'u1', userName: 'Test User', userEmail: 't@example.com',
    destinationCode: 'SA', destinationName: 'Saudi Arabia', destinationType: 'Local', destinationFlagUrl: null,
    networkType: '5G', operatorsSummary: 'STC', priceSar: 17, packageName: 'SA 1GB', totalVolumeBytes: 1,
    totalVolumeText: '1GB', totalDuration: 7, durationUnit: 'DAY', dataPlanLabel: '1GB', statusBucket,
    rawStatus: statusBucket, needsSupportAttention: false, createdAtUtc: '2026-12-01T10:00:00Z',
    expiresAtUtc: '2027-01-15T10:00:00Z', ...extra,
  };
}

function detail(statusBucket: EsimStatusBucket, extra: Partial<EsimDetail> = {}): EsimDetail {
  return {
    esimId: 'e1', orderId: 'o1', userId: 'u1', userName: 'Test User', userEmail: 't@example.com', userTotalEsims: 1,
    iccid: '8966', esimTranNo: 'esm_esim_X', destinationCode: 'SA', destinationName: 'Saudi Arabia',
    destinationType: 'Local', networkType: '5G', operatorsSummary: 'STC', priceSar: 17, packageName: 'SA 1GB',
    totalVolumeBytes: 1, totalVolumeText: '1GB', usedVolumeBytes: 0, usedVolumeText: '0', usedPercent: 0,
    dataPlanLabel: '1GB', totalDuration: 7, durationUnit: 'DAY', statusBucket, rawStatus: statusBucket,
    needsSupportAttention: false, totalSar: 17, refundedSar: 0, paymentStatus: 'Paid', isRefundable: true,
    refundableRemainingSar: 17, timeline: [], adminActions: [], createdAtUtc: '2026-12-01T10:00:00Z',
    installedAtUtc: null, activatedAtUtc: null, expiresAtUtc: null, ...extra,
  };
}

describe('esimSupportsStateActions (BUG-4532)', () => {
  it('only an explicit false turns the actions off', () => {
    expect(esimSupportsStateActions({ supportsStateActions: false })).toBeFalse();
    expect(esimSupportsStateActions({ supportsStateActions: true })).toBeTrue();
    expect(esimSupportsStateActions({})).toBeTrue();
    expect(esimSupportsStateActions({ supportsStateActions: null })).toBeTrue();
    expect(esimSupportsStateActions(null)).toBeTrue();
  });
});

describe('eSIM list — row actions by provider (BUG-4532)', () => {
  const ITEMS = [
    item('access-active', 'Active', { provider: 'EsimAccess', supportsStateActions: true }),
    item('merge-active', 'Active', { provider: 'Esimerge', supportsStateActions: false }),
    item('merge-suspended', 'Suspended', { provider: 'Esimerge', supportsStateActions: false }),
    item('merge-pending', 'PendingActivation', { provider: 'Esimerge', supportsStateActions: false }),
    item('legacy-active', 'Active'), // an admin API that doesn't send the flag yet
  ];
  const LIST: EsimListResponse = {
    items: ITEMS, total: ITEMS.length, page: 1, pageSize: 10, globalCount: 0, regionalCount: 0, localCount: ITEMS.length,
  };

  function render() {
    TestBed.configureTestingModule({
      imports: [EsimComponent, TranslateModule.forRoot(), TablerIconsModule.pick(TABLER_ICONS)],
      providers: [
        provideRouter([]),
        provideNoopAnimations(),
        { provide: LoginService, useValue: { permissions: signal(['Esim.ManageState']), currentUser: signal(null) } },
        { provide: ToastrService, useValue: { error: () => undefined, success: () => undefined } },
        { provide: CopyService, useValue: { copy: () => true } },
        { provide: EsimService, useValue: { getSummary: () => of(SUMMARY), getList: () => of(LIST) } },
      ],
    });
    const fixture = TestBed.createComponent(EsimComponent);
    fixture.detectChanges();
    const cmp = fixture.componentInstance;
    // toRow is private; the template runs the same rules on its output.
    const rows = ITEMS.map(i => (cmp as unknown as { toRow(i: EsimListItem): Parameters<EsimComponent['canSuspend']>[0] }).toRow(i));
    return { fixture, cmp, rows, el: fixture.nativeElement as HTMLElement };
  }

  it('an eSIMerge SIM gets no suspend / unsuspend / revoke in any open state', () => {
    const { cmp, rows } = render();
    for (const row of rows.slice(1, 4)) {
      expect(cmp.canSuspend(row)).withContext(row.id).toBeFalse();
      expect(cmp.canUnsuspend(row)).withContext(row.id).toBeFalse();
      expect(cmp.canRevoke(row)).withContext(row.id).toBeFalse();
    }
  });

  it('an eSIM Access SIM and a SIM without the flag keep the actions as before', () => {
    const { cmp, rows } = render();
    for (const row of [rows[0], rows[4]]) {
      expect(cmp.canSuspend(row)).withContext(row.id).toBeTrue();
      expect(cmp.canUnsuspend(row)).withContext(row.id).toBeFalse();
      expect(cmp.canRevoke(row)).withContext(row.id).toBeTrue();
    }
  });

  it('the eSIMerge row shows the direct refund button instead of the ⋮ menu', () => {
    const { el } = render();
    const acts = (id: string) => el.querySelector<HTMLElement>(`[data-row-action="${id}"]`);
    expect(acts('merge-active')?.querySelector('i-tabler[name="receipt-refund"]')).not.toBeNull();
    expect(acts('access-active')?.querySelector('i-tabler[name="dots-vertical"]')).not.toBeNull();
    expect(acts('legacy-active')?.querySelector('i-tabler[name="dots-vertical"]')).not.toBeNull();
  });
});

describe('eSIM detail drawer — state actions by provider (BUG-4532)', () => {
  function render(sim: EsimDetail) {
    TestBed.configureTestingModule({
      imports: [EsimDetailDrawerComponent, TranslateModule.forRoot(), TablerIconsModule.pick(TABLER_ICONS)],
      providers: [{ provide: CopyService, useValue: { copy: () => true } }],
    });
    const fixture = TestBed.createComponent(EsimDetailDrawerComponent);
    fixture.componentRef.setInput('sim', sim);
    fixture.componentRef.setInput('canRefund', true);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const footerKeys = () => Array.from(el.querySelectorAll('.ezd-foot .ezd-btn')).map(b => b.textContent!.trim());
    return { fixture, cmp: fixture.componentInstance, el, footerKeys };
  }

  afterEach(() => (document.body.style.overflow = ''));

  it('eSIMerge Active: only the refund button, plus the note', () => {
    const { el, footerKeys } = render(detail('Active', { provider: 'Esimerge', supportsStateActions: false }));
    expect(footerKeys()).toEqual(['d3.esim.refund.action']);
    expect(el.querySelector('[data-testid="esim-state-unavailable"]')?.textContent).toContain('d3.esim.actions.unavailableForProvider');
  });

  it('eSIMerge Suspended: no resume either', () => {
    const { cmp } = render(detail('Suspended', { supportsStateActions: false }));
    expect(cmp.canUnsuspend).toBeFalse();
    expect(cmp.canRevoke).toBeFalse();
    expect(cmp.stateActionsUnavailable).toBeTrue();
  });

  it('eSIMerge Expired: no note — a closed SIM has no state actions for any provider', () => {
    const { el } = render(detail('Expired', { supportsStateActions: false }));
    expect(el.querySelector('[data-testid="esim-state-unavailable"]')).toBeNull();
  });

  it('eSIM Access / no flag: suspend and revoke as before, no note', () => {
    for (const sim of [detail('Active', { provider: 'EsimAccess', supportsStateActions: true }), detail('Active')]) {
      TestBed.resetTestingModule();
      const { el, footerKeys } = render(sim);
      expect(footerKeys()).toEqual(['d3.esim.refund.action', 'd3.esim.actions.suspend', 'd3.esim.actions.revoke']);
      expect(el.querySelector('[data-testid="esim-state-unavailable"]')).toBeNull();
    }
  });
});
