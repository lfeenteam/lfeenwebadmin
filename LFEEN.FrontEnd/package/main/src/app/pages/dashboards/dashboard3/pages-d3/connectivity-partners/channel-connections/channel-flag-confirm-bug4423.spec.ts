import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { TablerIconsModule } from 'angular-tabler-icons';
import { BehaviorSubject, of } from 'rxjs';
import { TABLER_ICONS } from 'src/app/icon/tabler-icons';
import { LoginService } from '../../../services/login/login.service';
import { ConnectivityService } from '../../../services/connectivity.service';
import { CONNECT_PERMISSIONS, ChannelConnection } from '../../../interfaces/connectivity.model';
import { ConnectConfirmData } from '../components/connect-confirm-dialog.component';
import { ChannelConnectionsComponent } from './channel-connections.component';

/**
 * BUG-4423: «استلام الحجوزات» / «إرسال التوفر» / «إرسال الأسعار» in the ⋮ menu of a live Channex link
 * were turned off with one tap (PUT …{flag:false}), no confirmation — while «تغيير الحالة» asks first.
 * Turning a flag off now asks with what it stops; turning it back on is still sent at once. The
 * items are menuitemcheckbox with aria-checked and their state in text.
 */
describe('Confirm before turning off a channel-link flag (BUG-4423)', () => {
  const talia = (over: Partial<ChannelConnection> = {}): ChannelConnection => ({
    id: '04e0eb74-0000-0000-0000-000000000001', accountId: null, providerCode: 'channex', kind: 'ChannelManager',
    platform: null, propertyId: 12, environment: 'Sandbox', externalPropertyId: 'c6895d01', displayName: 'Talia Hotel',
    status: 'Active', publishAvailabilityEnabled: true, receiveReservationsEnabled: true, publishRatesEnabled: true,
    activeUnitCount: 1, lastSuccessAtUtc: null, lastFailureAtUtc: null, lastError: null, updatedAtUtc: null,
    ...over,
  } as ChannelConnection);

  const FLAGS = ['publishAvailabilityEnabled', 'receiveReservationsEnabled', 'publishRatesEnabled'] as const;

  let api: jasmine.SpyObj<ConnectivityService>;
  let dialog: jasmine.SpyObj<MatDialog>;
  /** What the admin answers in each dialog, in order: true = تأكيد, false = إلغاء / Esc. */
  let answers: boolean[];
  let opened: ConnectConfirmData[];

  function setup(withTemplate: boolean): ComponentFixture<ChannelConnectionsComponent> {
    api = jasmine.createSpyObj('ConnectivityService', ['listConnections', 'updateConnection', 'syncRates', 'fullSync', 'pullReservations', 'retryReservations']);
    api.listConnections.and.returnValue(of([talia()]));
    api.updateConnection.and.callFake((id: string, body: any) => of({ ...talia(), ...body, id }));
    api.syncRates.and.returnValue(of({} as any));
    api.fullSync.and.returnValue(of({} as any));
    api.pullReservations.and.returnValue(of({ id: talia().id, externalPropertyId: 'c6895d01' }));

    answers = [];
    opened = [];
    dialog = jasmine.createSpyObj('MatDialog', ['open', 'closeAll']);
    dialog.open.and.callFake(((_c: unknown, config?: { data?: ConnectConfirmData }) => {
      opened.push(config?.data as ConnectConfirmData);
      const yes = answers.length ? answers.shift() : false;
      return { afterClosed: () => of(yes ? { action: 'confirm', text: '', checked: false } : undefined) } as any;
    }) as any);

    TestBed.configureTestingModule({
      imports: [ChannelConnectionsComponent, TranslateModule.forRoot(), NoopAnimationsModule, TablerIconsModule.pick(TABLER_ICONS)],
      providers: [
        provideRouter([]),
        { provide: ConnectivityService, useValue: api },
        { provide: MatDialog, useValue: dialog },
        { provide: ToastrService, useValue: jasmine.createSpyObj('ToastrService', ['error', 'success', 'info']) },
        { provide: LoginService, useValue: { permissions: signal([CONNECT_PERMISSIONS.manage]) } },
        { provide: ActivatedRoute, useValue: { queryParamMap: new BehaviorSubject(convertToParamMap({})) } },
      ],
    });
    if (!withTemplate) TestBed.overrideComponent(ChannelConnectionsComponent, { set: { template: '', imports: [] } });
    TestBed.inject(TranslateService).use('ar');
    const fixture = TestBed.createComponent(ChannelConnectionsComponent);
    fixture.detectChanges();
    return fixture;
  }

  describe('behaviour', () => {
    let cmp: ChannelConnectionsComponent;
    beforeEach(() => { cmp = setup(false).componentInstance; });

    for (const key of FLAGS) {
      it(`turning «${key}» off asks first and sends nothing on cancel`, () => {
        answers = [false];
        cmp.toggleFlag(cmp.items[0], key);

        expect(opened.length).toBe(1);
        expect(opened[0].tone).toBe('danger');
        expect(opened[0].title).toBe('d3.connect.connections.flagOff.title');
        expect(opened[0].lines).toEqual([`d3.connect.connections.flagOff.${key}`]);
        expect(opened[0].confirmLabel).toBe('d3.connect.connections.flagOff.action');
        expect(api.updateConnection).not.toHaveBeenCalled();
      });

      it(`turning «${key}» off sends PUT {${key}: false} only after تأكيد`, () => {
        answers = [true];
        cmp.toggleFlag(cmp.items[0], key);

        expect(api.updateConnection).toHaveBeenCalledOnceWith(talia().id, { [key]: false });
        expect(cmp.items[0][key]).toBeFalse();
      });

      it(`turning «${key}» back on is sent at once, with no dialog`, () => {
        cmp.items = [talia({ [key]: false })];
        cmp.toggleFlag(cmp.items[0], key);

        expect(dialog.open).not.toHaveBeenCalled();
        expect(api.updateConnection).toHaveBeenCalledOnceWith(talia().id, { [key]: true });
      });
    }

    it('names the property in the message (falls back to the external id)', () => {
      const instant = spyOn(TestBed.inject(TranslateService), 'instant').and.callThrough();
      cmp.toggleFlag(talia({ displayName: null }), 'receiveReservationsEnabled');
      const call = instant.calls.all().find(c => c.args[0] === 'd3.connect.connections.flagOff.receiveReservationsEnabled');
      expect(JSON.stringify(call?.args[1])).toContain('c6895d01');
    });

    it('«تغيير الحالة» still asks, and the immediate actions are unchanged', () => {
      cmp.setStatus(cmp.items[0], 'Paused' as any);
      expect(opened.length).toBe(1);
      expect(api.updateConnection).not.toHaveBeenCalled();

      cmp.syncRates(cmp.items[0]);
      cmp.fullSync(cmp.items[0]);
      cmp.pullReservations(cmp.items[0]);
      expect(api.syncRates).toHaveBeenCalledTimes(1);
      expect(api.fullSync).toHaveBeenCalledTimes(1);
      expect(api.pullReservations).toHaveBeenCalledTimes(1);
      expect(opened.length).toBe(1);
    });
  });

  describe('menu items', () => {
    it('are menuitemcheckbox with aria-checked and the state in text', async () => {
      const fixture = setup(true);
      fixture.componentInstance.items = [talia({ publishRatesEnabled: false })];
      fixture.detectChanges();
      await fixture.whenStable();

      (fixture.nativeElement.querySelector('.cn-actions-cell button') as HTMLButtonElement).click();
      fixture.detectChanges();
      await fixture.whenStable();

      const items = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitemcheckbox"]'));
      expect(items.length).toBe(3);
      expect(items.map(i => i.getAttribute('aria-checked'))).toEqual(['true', 'true', 'false']);
      expect(items.map(i => i.querySelector('.cc-menu-state')?.textContent?.trim()))
        .toEqual(['d3.connect.connections.on', 'd3.connect.connections.on', 'd3.connect.connections.off']);

      // Clicking a checked item opens the confirmation and sends nothing yet. The real template's
      // MaterialModule provides its own MatDialog, so the dialog is watched at the component.
      const confirm = spyOn<any>(fixture.componentInstance, 'confirm').and.returnValue(of(undefined));
      items[1].click();
      expect(confirm).toHaveBeenCalledTimes(1);
      expect(api.updateConnection).not.toHaveBeenCalled();
    });
  });
});
