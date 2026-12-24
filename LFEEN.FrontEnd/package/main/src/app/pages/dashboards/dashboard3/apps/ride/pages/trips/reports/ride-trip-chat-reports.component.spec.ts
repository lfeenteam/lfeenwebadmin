import { HttpErrorResponse } from '@angular/common/http';
import { WritableSignal, signal } from '@angular/core';
import { ComponentFixture, TestBed, discardPeriodicTasks, fakeAsync, tick } from '@angular/core/testing';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { BehaviorSubject, throwError } from 'rxjs';
import { LoginService } from '../../../../../services/login/login.service';
import { RideTripChatApi } from '../../../services/ride-trip-chat.service';
import { RideTripChatLocalService } from '../../../services/ride-trip-chat.testing';
import { RideTripChatReportsComponent, readReportsState } from './ride-trip-chat-reports.component';

/** The local source answers after 250 ms. */
const WAIT = 300;

describe('RideTripChatReportsComponent: the trips "Reports" tab (TAS-3664)', () => {
  let fixture: ComponentFixture<RideTripChatReportsComponent>;
  let api: RideTripChatLocalService;
  let permissions: WritableSignal<string[]>;
  let navigate: jasmine.Spy;
  let toastr: jasmine.SpyObj<ToastrService>;
  const el = (): HTMLElement => fixture.nativeElement;
  const settle = () => {
    fixture.detectChanges();
    tick(WAIT);
    fixture.detectChanges();
  };

  function setup(manage = true, tweak?: (a: RideTripChatLocalService) => void) {
    api = new RideTripChatLocalService();
    tweak?.(api);
    navigate = jasmine.createSpy('navigate').and.returnValue(Promise.resolve(true));
    toastr = jasmine.createSpyObj('ToastrService', ['success', 'error', 'warning']);
    permissions = signal(manage ? ['RideTrips.View', 'RideTrips.Manage'] : ['RideTrips.View']);
    TestBed.configureTestingModule({
      imports: [RideTripChatReportsComponent, TranslateModule.forRoot(), TablerIconsModule.pick({})],
      providers: [
        { provide: RideTripChatApi, useValue: api },
        { provide: ActivatedRoute, useValue: { queryParams: new BehaviorSubject({}) } },
        { provide: Router, useValue: { navigate } },
        { provide: ToastrService, useValue: toastr },
        { provide: LoginService, useValue: { permissions } },
      ],
    });
    fixture = TestBed.createComponent(RideTripChatReportsComponent);
    settle();
  }

  it('reads ?status and ?page, falling back to open / 1', () => {
    expect(readReportsState({})).toEqual({ status: 'open', page: 1 });
    expect(readReportsState({ status: 'reviewed', page: '3' })).toEqual({ status: 'reviewed', page: 3 });
    expect(readReportsState({ status: 'nope', page: '-2' })).toEqual({ status: 'open', page: 1 });
  });

  // The local sample: 23 open reports (two pages of 20) and 5 reviewed.
  it('shows the counts and the open reports, oldest first, in pages', fakeAsync(() => {
    setup();
    expect(el().querySelector('.rr-kpi-value')?.textContent?.trim()).toBe('23');
    const rows = Array.from(el().querySelectorAll('tbody tr'));
    expect(rows.length).toBe(20);
    expect(rows.every((r) => r.classList.contains('is-open'))).toBeTrue();
    expect(el().querySelector('.rr-tab[aria-selected="true"] .rr-tab-count')?.textContent?.trim()).toBe('23');
    expect(el().querySelector('.rr-pager')).not.toBeNull();
    discardPeriodicTasks();
  }));

  it('opens a report and reviews it with an optional note', fakeAsync(() => {
    setup();
    (el().querySelector('tbody tr') as HTMLElement).click();
    fixture.detectChanges();
    expect(el().querySelector('.rr-panel')).not.toBeNull();
    const note = el().querySelector('#rr-note') as HTMLTextAreaElement;
    note.value = 'تم التنبيه';
    note.dispatchEvent(new Event('input'));
    (el().querySelector('.rr-confirm') as HTMLButtonElement).click();
    settle();
    tick(WAIT);
    fixture.detectChanges();
    expect(toastr.success).toHaveBeenCalled();
    expect(el().querySelector('.rr-panel')).toBeNull();
    expect(el().querySelector('.rr-kpi-value')?.textContent?.trim()).toBe('22');
    discardPeriodicTasks();
  }));

  it('keeps a note over 500 characters in the panel with its message', fakeAsync(() => {
    setup();
    (el().querySelector('tbody tr') as HTMLElement).click();
    fixture.detectChanges();
    const note = el().querySelector('#rr-note') as HTMLTextAreaElement;
    note.value = 'x'.repeat(501);
    note.dispatchEvent(new Event('input'));
    (el().querySelector('.rr-confirm') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el().querySelector('.rd-err')).not.toBeNull();
    expect(toastr.success).not.toHaveBeenCalled();
    discardPeriodicTasks();
  }));

  it('hides "Reviewed" without RideTrips.Manage', fakeAsync(() => {
    setup(false);
    (el().querySelector('tbody tr') as HTMLElement).click();
    fixture.detectChanges();
    expect(el().querySelector('.rr-confirm')).toBeNull();
    expect(el().querySelector('.rr-viewonly')).not.toBeNull();
    discardPeriodicTasks();
  }));

  it('"Open the full chat" goes to the trip with its chat open', fakeAsync(() => {
    setup();
    (el().querySelector('tbody tr') as HTMLElement).click();
    fixture.detectChanges();
    (el().querySelector('.rr-chat-btn') as HTMLButtonElement).click();
    expect(navigate).toHaveBeenCalledWith(['..', jasmine.any(String)], jasmine.objectContaining({ queryParams: { chat: 1, from: 'reports' } }));
    discardPeriodicTasks();
  }));

  it('shows "no permission" on a plain 403', fakeAsync(() => {
    setup(true, (a) => spyOn(a, 'reports').and.returnValue(throwError(() => new HttpErrorResponse({ status: 403 }))));
    expect(el().querySelector('.rd-blocker')).not.toBeNull();
    expect(el().querySelector('.rr-perm')?.textContent).toContain('RideTrips.View');
    discardPeriodicTasks();
  }));
});
