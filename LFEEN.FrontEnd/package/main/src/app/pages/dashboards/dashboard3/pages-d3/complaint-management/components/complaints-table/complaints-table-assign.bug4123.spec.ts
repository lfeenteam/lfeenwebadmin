import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { Observable, Subject } from 'rxjs';

import { ComplaintsTableComponent } from './complaints-table.component';
import { ComplaintService } from '../../services/complaint.service';
import { AssignableEmployeePage } from '../../interfaces/complaint.model';
import { LoginService } from '../../../../services/login/login.service';
import { TABLER_ICONS } from 'src/app/icon/tabler-icons';

const page = (n: number, from = 1, totalPages = 1): AssignableEmployeePage => ({
  data: Array.from({ length: n }, (_, i) => ({
    userId: `u${from + i}`, fullName: `Employee ${from + i}`, email: '', phoneNumber: null, isActive: true,
  })),
  totalCount: n,
  page: 1,
  totalPages,
});

const httpError = (status: number) => new HttpErrorResponse({ status, url: '/api/departments/employees' });

/** The bits of the inline assign popover these tests drive (some are private). */
interface AssignInternals {
  assignEmployees: { userId: string }[];
  assignLoading: boolean;
  assignError: boolean;
  assignForbidden: boolean;
  assignPage: number;
  assignTotalPages: number;
  assignSearchTerm: string;
  loadAssignEmployees(search?: string, reset?: boolean): void;
  retryAssignEmployees(event: Event): void;
  onAssignRetryKeydown(event: KeyboardEvent): void;
  onAssignMenuClosed(): void;
}

/**
 * BUG-4123: the inline assign popover in the complaints table — a failed employee-list load shows
 * an error with retry, only the latest request may update the list, and a failed "load more"
 * keeps the rows already shown.
 */
describe('ComplaintsTableComponent assign popover (BUG-4123)', () => {
  let fixture: ComponentFixture<ComplaintsTableComponent>;
  let cmp: AssignInternals;
  let requests: { args: unknown[]; res: Subject<AssignableEmployeePage> }[];

  beforeEach(() => {
    requests = [];
    const getAssignableEmployees = (...args: unknown[]): Observable<AssignableEmployeePage> => {
      const res = new Subject<AssignableEmployeePage>();
      requests.push({ args, res });
      return res;
    };
    TestBed.configureTestingModule({
      imports: [ComplaintsTableComponent, TranslateModule.forRoot(), TablerIconsModule.pick(TABLER_ICONS)],
      providers: [
        provideRouter([]),
        provideNoopAnimations(),
        { provide: ComplaintService, useValue: { getAssignableEmployees } },
        { provide: LoginService, useValue: { permissions: signal(['ClientTickets.View', 'ClientTickets.Assign']), sidebar: signal([]) } },
        { provide: ToastrService, useValue: { success: () => {}, error: () => {}, warning: () => {}, info: () => {} } },
      ],
    });
    fixture = TestBed.createComponent(ComplaintsTableComponent);
    fixture.detectChanges();
    cmp = fixture.componentInstance as unknown as AssignInternals;
  });

  const respond = (i: number, value: AssignableEmployeePage) => { requests[i].res.next(value); requests[i].res.complete(); };
  const fail = (i: number, status: number) => requests[i].res.error(httpError(status));
  const click = () => { const e = new MouseEvent('click'); spyOn(e, 'stopPropagation'); return e; };

  it('403 → error + forbidden flag, list stays empty', () => {
    cmp.loadAssignEmployees('', true);
    fail(0, 403);

    expect(cmp.assignError).toBeTrue();
    expect(cmp.assignForbidden).toBeTrue();
    expect(cmp.assignLoading).toBeFalse();
    expect(cmp.assignEmployees.length).toBe(0);
  });

  it('500 → error without the forbidden flag', () => {
    cmp.loadAssignEmployees('', true);
    fail(0, 500);

    expect(cmp.assignError).toBeTrue();
    expect(cmp.assignForbidden).toBeFalse();
  });

  it('retry after a first-page failure refetches page 1 and keeps the menu open', () => {
    cmp.loadAssignEmployees('', true);
    fail(0, 500);

    const e = click();
    cmp.retryAssignEmployees(e);
    expect(e.stopPropagation).toHaveBeenCalled();
    expect(requests[1].args[1]).toBe(1);

    respond(1, page(3));
    expect(cmp.assignError).toBeFalse();
    expect(cmp.assignEmployees.length).toBe(3);
  });

  it('a failed "load more" keeps the rows and retry fetches the same next page', () => {
    cmp.loadAssignEmployees('', true);
    respond(0, page(10, 1, 3));

    cmp.assignPage += 1;                 // what onAssignListScroll does
    cmp.loadAssignEmployees(cmp.assignSearchTerm);
    expect(requests[1].args[1]).toBe(2);
    fail(1, 500);

    expect(cmp.assignEmployees.length).toBe(10);
    expect(cmp.assignPage).toBe(1);

    cmp.retryAssignEmployees(click());
    expect(requests[2].args[1]).toBe(2);
    respond(2, page(10, 11, 3));
    expect(cmp.assignEmployees.length).toBe(20);
    expect(new Set(cmp.assignEmployees.map(e => e.userId)).size).toBe(20);
  });

  it('an older search answering late never overwrites the newer results', () => {
    cmp.loadAssignEmployees('a', true);
    cmp.loadAssignEmployees('ab', true);
    respond(1, page(2));

    // The cancelled request can no longer push values or errors into the popover.
    expect(requests[0].res.observed).toBeFalse();
    expect(cmp.assignEmployees.length).toBe(2);
    expect(cmp.assignError).toBeFalse();
    expect(cmp.assignLoading).toBeFalse();
  });

  it('the newest request keeps the spinner on while an older one is cancelled', () => {
    cmp.loadAssignEmployees('a', true);
    cmp.loadAssignEmployees('ab', true);
    expect(cmp.assignLoading).toBeTrue();
  });

  it('closing the menu cancels the request in flight and clears the error', () => {
    cmp.loadAssignEmployees('', true);
    fail(0, 500);
    cmp.loadAssignEmployees('', true);
    cmp.onAssignMenuClosed();

    expect(requests[1].res.observed).toBeFalse();
    expect(cmp.assignError).toBeFalse();
    expect(cmp.assignForbidden).toBeFalse();
  });

  it('ArrowUp on the retry item goes back to the search when no employee is above it', () => {
    cmp.loadAssignEmployees('', true);
    fail(0, 500);
    const input = document.createElement('input');
    document.body.appendChild(input);
    (fixture.componentInstance as unknown as { assignSearchInput: { nativeElement: HTMLInputElement } }).assignSearchInput = { nativeElement: input };

    const up = new KeyboardEvent('keydown', { key: 'ArrowUp', cancelable: true });
    cmp.onAssignRetryKeydown(up);
    expect(document.activeElement).toBe(input);
    expect(up.defaultPrevented).toBeTrue();

    const down = new KeyboardEvent('keydown', { key: 'ArrowDown', cancelable: true });
    cmp.onAssignRetryKeydown(down);
    expect(down.defaultPrevented).toBeFalse();
    input.remove();
  });

  it('unchanged: a successful empty search is not an error', () => {
    cmp.loadAssignEmployees('zzz', true);
    respond(0, page(0));

    expect(cmp.assignError).toBeFalse();
    expect(cmp.assignEmployees.length).toBe(0);
  });
});
