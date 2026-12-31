import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router } from '@angular/router';
import { Clipboard } from '@angular/cdk/clipboard';
import { MatSlideToggleChange } from '@angular/material/slide-toggle';
import { TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { Subject, of, throwError } from 'rxjs';
import { DemoCampaignsListComponent } from './demo-campaigns-list.component';
import { DemoCampaignsService } from '../../../../services/demo-campaigns.service';
import { LoginService } from '../../../../services/login/login.service';
import { DemoCampaign } from '../../../../interfaces/demo-lead.model';

// BUG-5325: a failed start / stop left the switch on the clicked side
// while the label next to it showed the real (unchanged) state.
describe('demo campaigns list: switch after start / stop (BUG-5325)', () => {
  let service: jasmine.SpyObj<DemoCampaignsService>;
  let toastr: jasmine.SpyObj<ToastrService>;
  let permissions: ReturnType<typeof signal<string[]>>;

  const campaign = (active: boolean): DemoCampaign =>
    ({ id: 'c1', name: 'QA TEST TAS-4213', active, isActive: active, endsAt: null } as unknown as DemoCampaign);

  /** What mat-slide-toggle hands over after a click: already moved to the new side. */
  const clicked = (from: boolean) => ({ source: { checked: !from } } as unknown as MatSlideToggleChange);

  function create(): DemoCampaignsListComponent {
    return TestBed.runInInjectionContext(() => new DemoCampaignsListComponent());
  }

  beforeEach(() => {
    service = jasmine.createSpyObj<DemoCampaignsService>('DemoCampaignsService', ['start', 'stop', 'list']);
    toastr = jasmine.createSpyObj<ToastrService>('ToastrService', ['success', 'error']);
    permissions = signal<string[]>(['demoleads.manage']);
    TestBed.configureTestingModule({
      providers: [
        { provide: DemoCampaignsService, useValue: service },
        { provide: ToastrService, useValue: toastr },
        { provide: LoginService, useValue: { permissions } },
        { provide: TranslateService, useValue: { currentLang: 'ar', onLangChange: new Subject(), instant: (k: string) => k } },
        { provide: Router, useValue: {} },
        { provide: ActivatedRoute, useValue: {} },
        { provide: Clipboard, useValue: {} },
      ],
    });
  });

  it('start fails (500) → switch goes back to off, list unchanged, error toast', () => {
    service.start.and.returnValue(throwError(() => ({ status: 500 })));
    const cmp = create();
    const c = campaign(false);
    cmp.items = [c];
    const event = clicked(false);

    cmp.toggle(c, event);

    expect(service.start).toHaveBeenCalledOnceWith('c1');
    expect(event.source.checked).toBeFalse();
    expect(cmp.state(cmp.items[0])).toBe('stopped');
    expect(cmp.busyId).toBeNull();
    expect(toastr.error).toHaveBeenCalled();
  });

  it('stop fails (500) → switch goes back to on', () => {
    service.stop.and.returnValue(throwError(() => ({ status: 500 })));
    const cmp = create();
    const c = campaign(true);
    cmp.items = [c];
    const event = clicked(true);

    cmp.toggle(c, event);

    expect(service.stop).toHaveBeenCalledOnceWith('c1');
    expect(event.source.checked).toBeTrue();
    expect(cmp.state(cmp.items[0])).toBe('active');
  });

  it('start succeeds → switch stays on and the row becomes active (unchanged behaviour)', () => {
    service.start.and.returnValue(of({ ...campaign(true) }));
    const cmp = create();
    const c = campaign(false);
    cmp.items = [c];
    const event = clicked(false);

    cmp.toggle(c, event);

    expect(event.source.checked).toBeTrue();
    expect(cmp.state(cmp.items[0])).toBe('active');
    expect(toastr.success).toHaveBeenCalled();
    expect(toastr.error).not.toHaveBeenCalled();
  });

  it('stop succeeds with an empty answer → row flipped locally, switch stays off', () => {
    service.stop.and.returnValue(of(null as unknown as DemoCampaign));
    const cmp = create();
    const c = campaign(true);
    cmp.items = [c];
    const event = clicked(true);

    cmp.toggle(c, event);

    expect(event.source.checked).toBeFalse();
    expect(cmp.state(cmp.items[0])).toBe('stopped');
  });

  it('click while another campaign is busy → no request, switch put back', () => {
    const cmp = create();
    const c = campaign(false);
    cmp.items = [c];
    cmp.busyId = 'other';
    const event = clicked(false);

    cmp.toggle(c, event);

    expect(service.start).not.toHaveBeenCalled();
    expect(event.source.checked).toBeFalse();
  });

  it('no manage permission → no request, switch put back', () => {
    permissions.set([]);
    const cmp = create();
    const c = campaign(true);
    cmp.items = [c];
    const event = clicked(true);

    cmp.toggle(c, event);

    expect(service.stop).not.toHaveBeenCalled();
    expect(event.source.checked).toBeTrue();
  });

  it('called without the event (old callers) → still works, no crash', () => {
    service.start.and.returnValue(throwError(() => ({ status: 500 })));
    const cmp = create();
    const c = campaign(false);
    cmp.items = [c];

    expect(() => cmp.toggle(c)).not.toThrow();
    expect(cmp.busyId).toBeNull();
  });
});
