import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';

import { ComplaintsTableComponent } from './complaints-table.component';
import { ComplaintService } from '../../services/complaint.service';
import { Complaint } from '../../interfaces/complaint.model';
import { LoginService } from '../../../../services/login/login.service';
import { TABLER_ICONS } from 'src/app/icon/tabler-icons';

const row = (extra: Partial<Complaint>): Complaint => ({
  id: extra.ticketId ?? 'x', ticketId: 'TK-1', clientName: 'اسم', clientInitials: 'ا', clientCode: '-',
  status: 'resolved', date: '-', type: 'host', resolved: true, messages: [], subject: 's',
  resolvedOutcome: 'closedBySelf', ...extra,
});

/**
 * BUG-5236: in the "resolved" tab a worker's ticket (ticketType "Merchant" + source ServiceApp)
 * shows the worker badge and "closed by the worker" — host, captain and client rows unchanged.
 */
describe('ComplaintsTableComponent resolved tab — worker tickets (BUG-5236)', () => {
  let fixture: ComponentFixture<ComplaintsTableComponent>;
  let cmp: ComplaintsTableComponent;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [ComplaintsTableComponent, TranslateModule.forRoot(), TablerIconsModule.pick(TABLER_ICONS)],
      providers: [
        provideRouter([]),
        provideNoopAnimations(),
        { provide: ComplaintService, useValue: {} },
        { provide: LoginService, useValue: { permissions: signal(['ClientTickets.View', 'MerchantTickets.View']), sidebar: signal([]) } },
        { provide: ToastrService, useValue: { success: () => {}, error: () => {}, warning: () => {}, info: () => {} } },
      ],
    });
    fixture = TestBed.createComponent(ComplaintsTableComponent);
    cmp = fixture.componentInstance;
    cmp.activeTab = 'resolved';
  });

  const render = (complaints: Complaint[]): HTMLElement[] => {
    cmp.complaints = complaints;
    fixture.detectChanges();
    return Array.from(fixture.nativeElement.querySelectorAll('.col-r-type .type-badge')) as HTMLElement[];
  };

  it('a worker row shows the source label in a worker badge', () => {
    const [badge] = render([row({ ticketId: 'TK-20261229-96769812', isFromWorker: true, sourceName: 'عامل' })]);
    expect(badge.classList).toContain('type-worker');
    expect(badge.classList).not.toContain('type-host');
    expect(badge.textContent?.trim()).toBe('عامل');
  });

  it('a worker row without sourceName falls back to the worker label key', () => {
    const [badge] = render([row({ isFromWorker: true, sourceName: null })]);
    expect(badge.textContent?.trim()).toBe('d3.complaints.hostFilters.source.worker');
  });

  it('host, captain and client rows keep their badges', () => {
    const [host, captain, client] = render([
      row({ ticketId: 'TK-H' }),
      row({ ticketId: 'TK-D', isFromDriver: true, sourceName: 'كابتن' }),
      row({ ticketId: 'CTK-C', type: 'customer' }),
    ]);
    expect(host.classList).toContain('type-host');
    expect(host.textContent?.trim()).toBe('d3.complaints.table.typeMerchant');
    expect(captain.classList).toContain('type-driver');
    expect(client.classList).toContain('type-customer');
  });

  it('closed by self: worker → closedByWorker; host, captain and client unchanged', () => {
    expect(cmp.resolvedOutcomeLabelKey(row({ isFromWorker: true }))).toBe('d3.complaints.resolvedOutcome.closedByWorker');
    expect(cmp.resolvedOutcomeLabelKey(row({}))).toBe('d3.complaints.resolvedOutcome.closedByHost');
    expect(cmp.resolvedOutcomeLabelKey(row({ isFromDriver: true }))).toBe('d3.complaints.resolvedOutcome.closedByDriver');
    expect(cmp.resolvedOutcomeLabelKey(row({ type: 'customer' }))).toBe('d3.complaints.resolvedOutcome.closedByClient');
  });

  it('other outcomes of a worker ticket are unchanged', () => {
    expect(cmp.resolvedOutcomeLabelKey(row({ isFromWorker: true, resolvedOutcome: 'closedByAdmin' })))
      .toBe('d3.complaints.resolvedOutcome.closedByAdmin');
    expect(cmp.resolvedOutcomeLabelKey(row({ isFromWorker: true, resolvedOutcome: 'autoClosed' })))
      .toBe('d3.complaints.resolvedOutcome.autoClosed');
    expect(cmp.resolvedOutcomeLabelKey(row({ isFromWorker: true, resolvedOutcome: 'resolvedByAgent' })))
      .toBe('d3.complaints.resolvedOutcome.resolvedByAgent');
  });

  it('a worker row still opens in the host detail', () => {
    const c = row({ isFromWorker: true });
    expect(cmp.canOpenResolved(c)).toBeTrue();
    let opened: Complaint | undefined;
    cmp.detailSelect.subscribe((x: Complaint) => (opened = x));
    cmp.onResolvedAction(c);
    expect(opened).toBe(c);
  });
});
