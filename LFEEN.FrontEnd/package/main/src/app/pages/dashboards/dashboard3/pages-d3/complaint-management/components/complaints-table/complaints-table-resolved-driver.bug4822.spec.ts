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
 * BUG-4822: in the "resolved" tab a Lfeen Ride captain's ticket (ticketType "Merchant" +
 * isFromDriver) shows the captain badge and "closed by the captain" — host and client rows unchanged.
 */
describe('ComplaintsTableComponent resolved tab — captain tickets (BUG-4822)', () => {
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

  it('a captain row shows the source label in a captain badge', () => {
    const [badge] = render([row({ ticketId: 'TK-20261222-89645798', isFromDriver: true, sourceName: 'كابتن' })]);
    expect(badge.classList).toContain('type-driver');
    expect(badge.classList).not.toContain('type-host');
    expect(badge.textContent?.trim()).toBe('كابتن');
  });

  it('a captain row without sourceName falls back to the captain label key', () => {
    const [badge] = render([row({ isFromDriver: true, sourceName: null })]);
    expect(badge.textContent?.trim()).toBe('d3.complaints.hostFilters.source.driver');
  });

  it('host and client rows keep their badges', () => {
    const [host, client] = render([
      row({ ticketId: 'TK-H', isFromDriver: false }),
      row({ ticketId: 'CTK-C', type: 'customer' }),
    ]);
    expect(host.classList).toContain('type-host');
    expect(host.textContent?.trim()).toBe('d3.complaints.table.typeMerchant');
    expect(client.classList).toContain('type-customer');
    expect(client.textContent?.trim()).toBe('d3.complaints.table.typeClient');
  });

  it('closed by self: captain → closedByDriver, host → closedByHost, client → closedByClient', () => {
    expect(cmp.resolvedOutcomeLabelKey(row({ isFromDriver: true }))).toBe('d3.complaints.resolvedOutcome.closedByDriver');
    expect(cmp.resolvedOutcomeLabelKey(row({}))).toBe('d3.complaints.resolvedOutcome.closedByHost');
    expect(cmp.resolvedOutcomeLabelKey(row({ type: 'customer' }))).toBe('d3.complaints.resolvedOutcome.closedByClient');
  });

  it('other outcomes of a captain ticket are unchanged', () => {
    expect(cmp.resolvedOutcomeLabelKey(row({ isFromDriver: true, resolvedOutcome: 'closedByAdmin' })))
      .toBe('d3.complaints.resolvedOutcome.closedByAdmin');
    expect(cmp.resolvedOutcomeLabelKey(row({ isFromDriver: true, resolvedOutcome: 'autoClosed' })))
      .toBe('d3.complaints.resolvedOutcome.autoClosed');
    expect(cmp.resolvedOutcomeLabelKey(row({ isFromDriver: true, resolvedOutcome: 'resolvedByAgent' })))
      .toBe('d3.complaints.resolvedOutcome.resolvedByAgent');
  });
});
