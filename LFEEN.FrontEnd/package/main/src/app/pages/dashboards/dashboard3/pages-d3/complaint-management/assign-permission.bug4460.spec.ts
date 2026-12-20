import { TestBed } from '@angular/core/testing';
import { WritableSignal, signal } from '@angular/core';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { of } from 'rxjs';

import { ComplaintsTableComponent } from './components/complaints-table/complaints-table.component';
import { AssignEmployeePageComponent } from './components/assign-employee-page/assign-employee-page.component';
import { ComplaintService } from './services/complaint.service';
import { AssignableEmployeePage, Complaint, canAssignTicket } from './interfaces/complaint.model';
import { LoginService } from '../../services/login/login.service';
import { PageBreadcrumbTrailService } from '../../services/page-breadcrumb-trail.service';
import { TABLER_ICONS } from 'src/app/icon/tabler-icons';

const toastr = { success: () => {}, error: () => {}, warning: () => {}, info: () => {} };
const emptyPage: AssignableEmployeePage = { data: [], totalCount: 0, page: 1, totalPages: 1 };
const row = (type: Complaint['type']) =>
  ({ id: 't1', ticketId: 'CTK-20261201-2872', type, status: 'new', assignedAdminName: null }) as unknown as Complaint;

/**
 * BUG-4460: «تعيين» on a client ticket was enabled by any complaints write permission
 * (ClientTickets.Reply / Update / Claim, or even another module's), then dead-ended on a 403
 * employee list. It now needs ClientTickets.Assign; a host ticket needs a merchant tickets one.
 */
describe('Ticket assign permission (BUG-4460)', () => {
  describe('canAssignTicket', () => {
    const client = (perms: string[]) => canAssignTicket(perms, 'customer');
    const host = (perms: string[]) => canAssignTicket(perms, 'host');

    it('client ticket: only ClientTickets.Assign (any case)', () => {
      expect(client(['ClientTickets.View'])).toBeFalse();
      expect(client(['ClientTickets.View', 'ClientTickets.Reply'])).toBeFalse();
      expect(client(['ClientTickets.View', 'ClientTickets.Update'])).toBeFalse();
      expect(client(['ClientTickets.View', 'ClientTickets.Claim'])).toBeFalse();
      expect(client(['ClientTickets.View', 'MerchantTickets.Assign', 'Complaints.Manage'])).toBeFalse();
      expect(client(['ClientTickets.View', 'ClientTickets.Assign'])).toBeTrue();
      expect(client(['clienttickets.assign'])).toBeTrue();
      expect(client([])).toBeFalse();
      expect(canAssignTicket(null, 'customer')).toBeFalse();
    });

    it('host ticket: MerchantTickets.Assign only, not another action or module (BUG-4117)', () => {
      expect(host(['MerchantTickets.View'])).toBeFalse();
      expect(host(['MerchantTickets.View', 'ClientTickets.Assign', 'Complaints.Manage'])).toBeFalse();
      // PATCH tickets/{id}/assignment refuses Reply / Update with 403.
      expect(host(['MerchantTickets.Reply'])).toBeFalse();
      expect(host(['MerchantTickets.Update'])).toBeFalse();
      expect(host(['MerchantTickets.View', 'MerchantTickets.Assign'])).toBeTrue();
      // Older names of the module still count.
      expect(host(['HostTickets.Assign'])).toBeTrue();
      expect(host(['Tickets.Assign'])).toBeTrue();
    });
  });

  describe('complaints table', () => {
    let perms: WritableSignal<string[]>;
    let getAssignableEmployees: jasmine.Spy;
    let cmp: ComplaintsTableComponent;

    beforeEach(() => {
      perms = signal<string[]>([]);
      getAssignableEmployees = jasmine.createSpy('getAssignableEmployees').and.returnValue(of(emptyPage));
      TestBed.configureTestingModule({
        imports: [ComplaintsTableComponent, TranslateModule.forRoot(), TablerIconsModule.pick(TABLER_ICONS)],
        providers: [
          provideRouter([]),
          provideNoopAnimations(),
          { provide: ComplaintService, useValue: { getAssignableEmployees } },
          { provide: LoginService, useValue: { permissions: perms, sidebar: signal([]), getUser: () => null } },
          { provide: ToastrService, useValue: toastr },
        ],
      });
      const fixture = TestBed.createComponent(ComplaintsTableComponent);
      fixture.detectChanges();
      cmp = fixture.componentInstance;
    });

    it('«تيست الدور» (View + Reply): client row stays locked and never asks for the employee list', () => {
      perms.set(['ClientTickets.View', 'ClientTickets.Reply']);
      const c = row('customer');

      expect(cmp.canAssign(c)).toBeFalse();
      expect(cmp.assignMenuFor(c)).toBeNull();
      cmp.onAssignBtnClick(c);
      expect(getAssignableEmployees).not.toHaveBeenCalled();
    });

    for (const extra of ['ClientTickets.Update', 'ClientTickets.Claim', 'MerchantTickets.Reply']) {
      it(`View + ${extra}: client row stays locked`, () => {
        perms.set(['ClientTickets.View', extra]);
        expect(cmp.canAssign(row('customer'))).toBeFalse();
      });
    }

    it('View + Assign: client row opens the popover and loads employees', () => {
      perms.set(['ClientTickets.View', 'ClientTickets.Assign']);
      const c = row('customer');

      expect(cmp.canAssign(c)).toBeTrue();
      expect(cmp.assignMenuFor(c)).not.toBeNull();
      cmp.onAssignBtnClick(c);
      expect(getAssignableEmployees).toHaveBeenCalledTimes(1);
    });

    it('host row follows merchant tickets permissions only', () => {
      perms.set(['ClientTickets.View', 'ClientTickets.Assign']);
      expect(cmp.canAssign(row('host'))).toBeFalse();
      perms.set(['MerchantTickets.View', 'MerchantTickets.Assign']);
      expect(cmp.canAssign(row('host'))).toBeTrue();
    });
  });

  describe('assign page', () => {
    function setup(permissions: string[], type: 'customer' | 'host' = 'customer') {
      const getAssignableEmployees = jasmine.createSpy('getAssignableEmployees').and.returnValue(of(emptyPage));
      TestBed.configureTestingModule({
        imports: [AssignEmployeePageComponent, TranslateModule.forRoot(), TablerIconsModule.pick(TABLER_ICONS)],
        providers: [
          provideRouter([]),
          provideNoopAnimations(),
          {
            provide: ActivatedRoute,
            useValue: {
              paramMap: of(convertToParamMap({ id: 'b31f54a6-0000-4000-8000-000000002872' })),
              queryParamMap: of(convertToParamMap({ type })),
            },
          },
          {
            provide: ComplaintService,
            useValue: {
              getClientTicketById: () => of({
                sessionNumber: 'CTK-20261201-2872', status: 'PendingAgent', closedAtUtc: null,
                assignedAgentUserId: null, assignedAgentName: null,
              }),
              getAssignableEmployees,
              assignClientTicket: () => of(void 0),
              assignErrorMessage: () => null,
            },
          },
          { provide: LoginService, useValue: { permissions: signal(permissions), sidebar: signal([]) } },
          { provide: PageBreadcrumbTrailService, useValue: { set: () => {}, clear: () => {} } },
          { provide: ToastrService, useValue: toastr },
        ],
      });
      const fixture = TestBed.createComponent(AssignEmployeePageComponent);
      fixture.detectChanges();
      const el = fixture.nativeElement as HTMLElement;
      return { fixture, el, getAssignableEmployees };
    }

    it('View + Reply: a no-permission notice, no request, no retry, no confirm', () => {
      const { el, getAssignableEmployees } = setup(['ClientTickets.View', 'ClientTickets.Reply']);

      expect(getAssignableEmployees).not.toHaveBeenCalled();
      expect(el.textContent).toContain('d3.complaints.assignDialog.employeesForbidden');
      expect(el.textContent).not.toContain('d3.complaints.assignDialog.empty');
      expect(el.querySelector('.employees-retry-btn')).toBeNull();
      expect(el.querySelector('.confirm-btn')).toBeNull();
    });

    it('unchanged: View + Assign loads the list and shows confirm', () => {
      const { el, getAssignableEmployees } = setup(['ClientTickets.View', 'ClientTickets.Assign']);

      expect(getAssignableEmployees).toHaveBeenCalledTimes(1);
      expect(el.textContent).toContain('d3.complaints.assignDialog.empty');
      expect(el.querySelector('.confirm-btn')).not.toBeNull();
    });
  });
});
