import { ComponentFixture, TestBed, fakeAsync, tick } from '@angular/core/testing';
import { signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { Observable, of, throwError } from 'rxjs';

import { AssignEmployeePageComponent } from './assign-employee-page.component';
import { ComplaintService } from '../../services/complaint.service';
import { AssignableEmployeePage } from '../../interfaces/complaint.model';
import { LoginService } from '../../../../services/login/login.service';
import { PageBreadcrumbTrailService } from '../../../../services/page-breadcrumb-trail.service';
import { TABLER_ICONS } from 'src/app/icon/tabler-icons';

const TICKET_ID = 'b31f54a6-0000-4000-8000-000000002872';

const page = (names: string[]): AssignableEmployeePage => ({
  data: names.map((fullName, i) => ({
    userId: `u${i + 1}`, fullName, email: `${i + 1}@lfeen.test`, phoneNumber: null, isActive: true,
  })),
  totalCount: names.length,
  page: 1,
  totalPages: 1,
});

const httpError = (status: number) => new HttpErrorResponse({ status, url: '/api/departments/employees' });

/**
 * BUG-4123: a failed GET api/departments/employees (403 for a role with ClientTickets.Assign
 * but no Departments.View, or 500 / network) used to show "no matching employees" with the
 * confirm button locked and no way to retry.
 */
describe('AssignEmployeePageComponent employee list errors (BUG-4123)', () => {
  let fixture: ComponentFixture<AssignEmployeePageComponent>;
  let getAssignableEmployees: jasmine.Spy;

  function setup(employees: () => Observable<AssignableEmployeePage>) {
    getAssignableEmployees = jasmine.createSpy('getAssignableEmployees').and.callFake(employees);
    TestBed.configureTestingModule({
      imports: [AssignEmployeePageComponent, TranslateModule.forRoot(), TablerIconsModule.pick(TABLER_ICONS)],
      providers: [
        provideRouter([]),
        provideNoopAnimations(),
        {
          provide: ActivatedRoute,
          useValue: {
            paramMap: of(convertToParamMap({ id: TICKET_ID })),
            queryParamMap: of(convertToParamMap({ type: 'customer' })),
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
        // The «تيست1» role: ticket permissions only, no Departments.View.
        {
          provide: LoginService,
          useValue: {
            permissions: signal(['ClientTickets.View', 'ClientTickets.Assign', 'ClientTickets.Claim', 'ClientTickets.Reply', 'ClientTickets.ViewAllRatings']),
            sidebar: signal([]),
          },
        },
        { provide: PageBreadcrumbTrailService, useValue: { set: () => {}, clear: () => {} } },
        { provide: ToastrService, useValue: { success: () => {}, error: () => {}, warning: () => {}, info: () => {} } },
      ],
    });
    fixture = TestBed.createComponent(AssignEmployeePageComponent);
    fixture.detectChanges();
  }

  const text = () => (fixture.nativeElement as HTMLElement).textContent ?? '';
  const retryBtn = () => (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.employees-retry-btn');
  const pagination = () => (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('.assign-pagination');

  it('403: shows a no-permission error with retry instead of "no matching employees"', () => {
    setup(() => throwError(() => httpError(403)));

    expect(getAssignableEmployees).toHaveBeenCalledTimes(1);
    expect(fixture.componentInstance.employeesError()).toBeTrue();
    expect(fixture.componentInstance.employeesForbidden()).toBeTrue();
    expect(text()).toContain('d3.complaints.assignDialog.employeesForbidden');
    expect(text()).not.toContain('d3.complaints.assignDialog.empty');
    expect(retryBtn()).not.toBeNull();
    // Gone from the DOM — a [hidden] attribute alone lost to the class's display:flex on staging.
    expect(pagination()).toBeNull();
    expect(text()).not.toContain('عرض 0 من أصل 0');
  });

  it('500 / network: shows the generic load error', () => {
    setup(() => throwError(() => httpError(500)));

    expect(fixture.componentInstance.employeesForbidden()).toBeFalse();
    expect(text()).toContain('d3.complaints.assignDialog.employeesLoadError');
    expect(text()).not.toContain('d3.complaints.assignDialog.empty');
    expect(pagination()).toBeNull();
  });

  it('retry refetches and, on success, shows the employees and clears the error', () => {
    let fail = true;
    setup(() => (fail ? throwError(() => httpError(500)) : of(page(['أحمد علي', 'سارة محمد']))));

    fail = false;
    retryBtn()!.click();
    fixture.detectChanges();

    expect(getAssignableEmployees).toHaveBeenCalledTimes(2);
    expect(fixture.componentInstance.employeesError()).toBeFalse();
    expect(retryBtn()).toBeNull();
    expect(text()).toContain('أحمد علي');
    expect(text()).not.toContain('d3.complaints.assignDialog.employeesLoadError');
    // The pager and summary come back, visibly, once the list loads.
    expect(pagination()).not.toBeNull();
    expect(getComputedStyle(pagination()!).display).not.toBe('none');
    expect(text()).toContain('عرض 2 من أصل 2 موظف');
  });

  it('a later search clears the error state before the new request', fakeAsync(() => {
    let fail = true;
    setup(() => (fail ? throwError(() => httpError(403)) : of(page(['سارة محمد']))));

    fail = false;
    fixture.componentInstance.onSearchChange('سارة');
    tick(300);
    fixture.detectChanges();

    expect(fixture.componentInstance.employeesError()).toBeFalse();
    expect(text()).toContain('سارة محمد');
  }));

  it('unchanged: an empty successful result still shows "no matching employees"', () => {
    setup(() => of(page([])));

    expect(fixture.componentInstance.employeesError()).toBeFalse();
    expect(text()).toContain('d3.complaints.assignDialog.empty');
    expect(retryBtn()).toBeNull();
    // Unchanged: a real empty result still shows the pager with "0 of 0".
    expect(pagination()).not.toBeNull();
    expect(text()).toContain('عرض 0 من أصل 0 موظف');
  });

  it('unchanged: a successful result lists employees and selecting one enables confirm', () => {
    setup(() => of(page(['أحمد علي'])));

    const row = (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('.assign-table tbody tr')!;
    row.click();
    fixture.detectChanges();

    const confirm = (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.confirm-btn')!;
    expect(confirm.disabled).toBeFalse();
  });
});
