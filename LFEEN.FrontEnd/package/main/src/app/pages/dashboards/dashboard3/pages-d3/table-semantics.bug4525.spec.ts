import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { of } from 'rxjs';

import { TABLER_ICONS } from 'src/app/icon/tabler-icons';
import { CoreService } from 'src/app/services/core.service';
import { LoginService } from '../services/login/login.service';
import { CopyService } from '../services/copy.service';

import { ComplaintsTableComponent } from './complaint-management/components/complaints-table/complaints-table.component';
import { ComplaintService } from './complaint-management/services/complaint.service';
import { Complaint, ComplaintTab } from './complaint-management/interfaces/complaint.model';
import { FeatureSwitchesComponent } from './feature-switches/feature-switches.component';
import { FeatureSwitchesService } from '../services/feature-switches.service';
import { FeatureSwitch } from './feature-switches/feature-switches.model';
import { CallScriptsComponent } from './call-scripts/call-scripts.component';
import { CallScriptsService } from './call-scripts/services/call-scripts.service';
import { CallScript } from './call-scripts/interfaces/call-script.model';
import { WalletApprovalsComponent } from './wallet/wallet-approvals/wallet-approvals.component';
import { WalletService } from './wallet/services/wallet.service';
import { WalletPendingAdjustment } from './wallet/interfaces/wallet.model';

/**
 * BUG-4525: tables a screen reader could not read.
 *  - The last (⋮) column of several tables had an empty <th>: it now carries a hidden name
 *    («الإجراءات» / "Actions", or «التفاصيل» for an expand column).
 *  - Lists drawn as a div grid had no table semantics: where the rows are plain divs they now carry
 *    role=table/row/columnheader/cell (only while rows are shown); where each row is one button
 *    (contact-us, subscriptions) or groups sit between rows (call-scripts), every value reads its
 *    own column name and the visual header is hidden so it isn't heard twice.
 *
 * TranslateModule has no strings here, so every label reads as its key.
 */

const toastr = { success: () => {}, error: () => {}, warning: () => {}, info: () => {} };
const visible = (el: Element) => !el.closest('[aria-hidden="true"]');
const text = (el: Element) => (el.textContent ?? '').trim();

// ─── Complaints table (div grid → ARIA table) ───────────────────────────────

const complaint = (over: Partial<Complaint> = {}): Complaint => ({
  id: 'c1', ticketId: 'T-1001', clientName: 'Ahmed Ali', clientInitials: 'AA', clientCode: 'C-1',
  status: 'in_progress', date: '2026-12-18', type: 'customer', resolved: false, messages: [],
  subject: 'Late check-in', department: 'General', ...over,
} as Complaint);

describe('BUG-4525 complaints list reads as a table', () => {
  let fixture: ComponentFixture<ComplaintsTableComponent>;

  function render(tab: ComplaintTab, complaints: Complaint[], loading = false): HTMLElement {
    TestBed.configureTestingModule({
      imports: [ComplaintsTableComponent, TranslateModule.forRoot(), TablerIconsModule.pick(TABLER_ICONS)],
      providers: [
        provideRouter([]),
        provideNoopAnimations(),
        { provide: ComplaintService, useValue: { getAssignableEmployees: () => of({ data: [], totalCount: 0, page: 1, totalPages: 1 }) } },
        { provide: LoginService, useValue: {
          permissions: signal(['ClientTickets.View', 'ClientTickets.Assign', 'MerchantTickets.View', 'MerchantTickets.Assign']),
          sidebar: signal([]),
        } },
        { provide: ToastrService, useValue: toastr },
      ],
    });
    fixture = TestBed.createComponent(ComplaintsTableComponent);
    fixture.componentRef.setInput('activeTab', tab);
    fixture.componentRef.setInput('loading', loading);
    // As in the app: the table renders first, the rows arrive after the load. (Rows on the very first
    // pass would bind [matMenuTriggerFor] before the assignMenu ViewChild exists — NG0100 in tests only.)
    fixture.detectChanges();
    fixture.componentRef.setInput('complaints', complaints);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  afterEach(() => fixture?.destroy());

  const tabs: { tab: ComplaintTab; data: Complaint }[] = [
    { tab: 'customers', data: complaint() },
    { tab: 'hosts', data: complaint({ type: 'host', propertyName: 'Tower A', departmentName: 'Support' }) },
    { tab: 'resolved', data: complaint({ status: 'resolved', resolved: true, replyDate: '2026-12-19', resolvedOutcome: 'resolvedByAgent' }) },
  ];

  for (const { tab, data } of tabs) {
    it(`${tab}: table → header row of named columns → one cell per column in every row`, () => {
      const root = render(tab, [data, { ...data, id: 'c2', ticketId: 'T-1002' }]);
      const table = root.querySelector('.complaints-table')!;
      expect(table.getAttribute('role')).toBe('table');

      const head = table.querySelector('.table-head')!;
      expect(head.getAttribute('role')).toBe('row');
      expect(head.hasAttribute('aria-hidden')).toBeFalse();
      const headers = Array.from(head.querySelectorAll('[role="columnheader"]')).filter(visible);
      expect(headers.length).toBeGreaterThan(3);
      headers.forEach((h, i) => expect(text(h)).withContext(`column ${i + 1} has a name`).not.toBe(''));
      // Every header cell is either a named column or hidden (the decorative chevron) — none blank.
      Array.from(head.children).forEach(c => expect(c.getAttribute('role') === 'columnheader' || c.getAttribute('aria-hidden') === 'true').toBeTrue());

      const rows = Array.from(table.querySelectorAll('.table-row'));
      expect(rows.length).toBe(2);
      rows.forEach((row, r) => {
        expect(row.getAttribute('role')).toBe('row');
        const cells = Array.from(row.children).filter(c => c.getAttribute('role') === 'cell');
        expect(cells.length).withContext(`row ${r + 1}: cells = columns`).toBe(headers.length);
        // Nothing in the row sits outside a cell except the hidden chevron.
        Array.from(row.children).forEach(c => expect(c.getAttribute('role') === 'cell' || c.getAttribute('aria-hidden') === 'true').toBeTrue());
      });
    });
  }

  it('loading: no table role, the header is hidden (no orphan header row)', () => {
    const root = render('customers', [], true);
    expect(root.querySelector('.complaints-table')!.hasAttribute('role')).toBeFalse();
    expect(root.querySelector('.table-head')!.getAttribute('aria-hidden')).toBe('true');
  });

  it('empty: no table role, the empty message stays readable', () => {
    const root = render('customers', []);
    expect(root.querySelector('.complaints-table')!.hasAttribute('role')).toBeFalse();
    expect(root.querySelector('.table-head')!.getAttribute('aria-hidden')).toBe('true');
    expect(visible(root.querySelector('.empty-state')!)).toBeTrue();
  });

  it('unchanged: the row still opens the ticket on click and the classes are intact', () => {
    const root = render('customers', [complaint()]);
    const picked: Complaint[] = [];
    fixture.componentInstance.rowSelect.subscribe(c => picked.push(c));
    (root.querySelector('.table-row') as HTMLElement).click();
    expect(picked.length).toBe(1);
    expect(root.querySelector('.table-row .col-ticket .ticket-id')!.textContent).toContain('T-1001');
  });
});

// ─── Feature switches (div grid → ARIA table) ───────────────────────────────

describe('BUG-4525 feature switches read as a table', () => {
  let fixture: ComponentFixture<FeatureSwitchesComponent>;
  const items: FeatureSwitch[] = [
    { key: 'directBooking', isEnabled: true, serverReady: true, isLive: true },
    { key: 'qrLogin', isEnabled: false, serverReady: true, isLive: false },
  ];

  function render(canManage: boolean): HTMLElement {
    TestBed.configureTestingModule({
      imports: [FeatureSwitchesComponent, TranslateModule.forRoot(), TablerIconsModule.pick(TABLER_ICONS)],
      providers: [
        provideNoopAnimations(),
        { provide: FeatureSwitchesService, useValue: { list: () => of(items) } },
        { provide: LoginService, useValue: { permissions: signal(canManage ? ['featureswitches.view', 'featureswitches.manage'] : ['featureswitches.view']) } },
        { provide: ToastrService, useValue: toastr },
      ],
    });
    fixture = TestBed.createComponent(FeatureSwitchesComponent);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  afterEach(() => fixture?.destroy());

  it('with manage rights: 4 named columns, header no longer hidden, 4 cells per feature row', () => {
    const root = render(true);
    const table = root.querySelector('.fs-table')!;
    expect(table.getAttribute('role')).toBe('table');
    const head = table.querySelector('.fs-thead')!;
    expect(head.getAttribute('aria-hidden')).toBeNull();
    expect(head.getAttribute('role')).toBe('row');
    const headers = Array.from(head.querySelectorAll('[role="columnheader"]'));
    expect(headers.length).toBe(4);
    headers.forEach(h => expect(text(h)).not.toBe(''));

    const rows = Array.from(table.querySelectorAll('.fs-row'));
    expect(rows.length).toBe(2);
    rows.forEach(r => {
      expect(r.getAttribute('role')).toBe('row');
      expect(Array.from(r.children).filter(c => c.getAttribute('role') === 'cell').length).toBe(4);
      // The switch keeps its own role inside the cell.
      expect(r.querySelector('[role="switch"]')).not.toBeNull();
    });
  });

  it('a group row is one cell across the columns that reads the group and its count', () => {
    const root = render(true);
    root.querySelectorAll('.fs-group').forEach(g => {
      expect(g.getAttribute('role')).toBe('row');
      const cell = g.querySelector('[role="cell"]')!;
      expect(cell.getAttribute('aria-colspan')).toBe('4');
      expect(text(cell)).toMatch(/\(\s*\S+\s*\)$/);
      expect(g.querySelector('small')!.getAttribute('aria-hidden')).toBe('true');
    });
  });

  it('without manage rights: the empty switch column is hidden in head and rows alike (3 = 3)', () => {
    const root = render(false);
    const head = root.querySelector('.fs-thead')!;
    expect(head.querySelectorAll('[role="columnheader"]').length).toBe(3);
    root.querySelectorAll('.fs-row').forEach(r => {
      expect(Array.from(r.children).filter(c => c.getAttribute('role') === 'cell').length).toBe(3);
      expect(r.querySelector('.fs-c-ctrl')!.getAttribute('aria-hidden')).toBe('true');
    });
    root.querySelectorAll('.fs-group [role="cell"]').forEach(c => expect(c.getAttribute('aria-colspan')).toBe('3'));
  });

  it('a filter with no match: no table role and the header is hidden', () => {
    const root = render(true);
    fixture.componentInstance.query = 'no-such-feature-zzz';
    fixture.detectChanges();
    expect(root.querySelector('.fs-table')!.hasAttribute('role')).toBeFalse();
    expect(root.querySelector('.fs-thead')!.getAttribute('aria-hidden')).toBe('true');
  });
});

// ─── Call scripts (grouped rows → each value reads its column) ──────────────

describe('BUG-4525 call scripts: each value reads its column name', () => {
  const scripts: CallScript[] = [{
    id: 7, scenarioType: 'ExtensionOfferAvailable', scenarioLabel: 'Extension Offer Available',
    audioFileUrl: 'https://x/a.mp3', options: [{ digit: '1' } as CallScript['options'][number]], isActive: true,
    scenarioHasActiveScript: true, createdAt: '2026-12-01T10:00:00Z', updatedAt: '2026-12-01T10:00:00Z',
  }];

  it('labels audio, options, updated and status inside the row; the visual header is hidden', () => {
    TestBed.configureTestingModule({
      imports: [CallScriptsComponent, TranslateModule.forRoot(), TablerIconsModule.pick(TABLER_ICONS)],
      providers: [
        provideNoopAnimations(),
        { provide: CallScriptsService, useValue: { list: () => of(scripts) } },
        { provide: CoreService, useValue: { getOptionsSignal: () => signal({ dir: 'rtl' }) } },
        { provide: LoginService, useValue: { permissions: signal<string[]>([]) } },
        { provide: ToastrService, useValue: toastr },
        { provide: CopyService, useValue: { copy: () => true } },
      ],
    });
    const fixture = TestBed.createComponent(CallScriptsComponent);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;

    expect(root.querySelector('.cx-thead')!.getAttribute('aria-hidden')).toBe('true');
    const row = root.querySelector('.cx-row')!;
    const labels = Array.from(row.querySelectorAll('.tw-sr-only')).map(text);
    expect(labels).toEqual([
      'd3.callScripts.table.audio:', 'd3.callScripts.table.options:', 'd3.callScripts.table.updated:', 'd3.callScripts.table.status:',
    ]);
    // The grid cells are still the row's direct children in the same order (phone grid areas rely on it).
    expect(Array.from(row.children).map(c => c.className.split(' ')[0])).toEqual(['cx-ver', 'cx-aud', 'cx-keys', 'cx-date', '', 'cx-go']);
    fixture.destroy();
  });
});

// ─── Empty <th> → named action column ───────────────────────────────────────

describe('BUG-4525 the ⋮ column has a name', () => {
  it('wallet approvals: every header cell has a name, the last one «Actions»', () => {
    const pending = [{
      id: 'p1', accountId: 'a1', amount: -10, category: 'Penalty', reason: 'x', merchantNameAr: 'م', merchantNameEn: 'M',
      requestedByAdminName: 'A', currentBalance: 100, balanceAfter: 90, attachments: [], createdAt: '2026-12-17T10:30:00',
    }] as unknown as WalletPendingAdjustment[];
    TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot(), TablerIconsModule.pick({})],
      providers: [
        provideRouter([]),
        provideNoopAnimations(),
        { provide: WalletService, useValue: { getCategories: () => of([]), getPendingAdjustments: () => of(pending) } },
        { provide: ToastrService, useValue: toastr },
      ],
    });
    const fixture = TestBed.createComponent(WalletApprovalsComponent);
    fixture.detectChanges();
    const ths = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('thead th'));
    expect(ths.length).toBeGreaterThan(0);
    ths.forEach((th, i) => expect(text(th)).withContext(`th ${i + 1}`).not.toBe(''));
    const last = ths[ths.length - 1];
    expect(text(last)).toBe('common.actions');
    // Hidden on screen: the visible header row looks exactly as before.
    expect(last.querySelector('.tw-sr-only')).not.toBeNull();
    fixture.destroy();
  });
});
