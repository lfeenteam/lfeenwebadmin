import { ApplicationRef, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { NoopAnimationsModule, provideNoopAnimations } from '@angular/platform-browser/animations';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { TablerIconsModule } from 'angular-tabler-icons';
import { IconAlertTriangle, IconHelpCircle, IconToggleRight } from 'angular-tabler-icons/icons';
import { BehaviorSubject, firstValueFrom, of } from 'rxjs';
import { LoginService } from '../../../services/login/login.service';
import { ConnectivityService } from '../../../services/connectivity.service';
import { CONNECT_PERMISSIONS, ChannelConnection } from '../../../interfaces/connectivity.model';
import { CONNECT_CONFIRM_A11Y, ConnectConfirmData, ConnectConfirmDialogComponent } from '../components/connect-confirm-dialog.component';
import { ChannelConnectionsComponent } from './channel-connections.component';

/**
 * BUG-4469: the «إيقاف …» (flag off) and «تغيير الحالة» dialogs opened from the ⋮ menu put focus on
 * the confirm button, so Enter on the menu item then Enter again turned «استلام الحجوزات» off. After
 * Esc / «إلغاء» focus fell to <body>. They now open on «إلغاء» and focus goes back to ⋮ on close.
 * The other callers of the shared dialog keep their focus on the confirm button.
 */
describe('Channel link dialogs: initial focus and focus on close (BUG-4469)', () => {
  const talia = (over: Partial<ChannelConnection> = {}): ChannelConnection => ({
    id: '04e0eb74-0a58-4639-9b11-76234048e5e3', accountId: null, providerCode: 'channex', kind: 'ChannelManager',
    platform: null, propertyId: 12, environment: 'Sandbox', externalPropertyId: 'c6895d01', displayName: 'Talia Hotel',
    status: 'Active', publishAvailabilityEnabled: true, receiveReservationsEnabled: true, publishRatesEnabled: true,
    activeUnitCount: 1, lastSuccessAtUtc: null, lastFailureAtUtc: null, lastError: null, updatedAtUtc: null,
    ...over,
  } as ChannelConnection);

  describe('the shared dialog with a real MatDialog', () => {
    let dialog: MatDialog;

    beforeEach(() => {
      TestBed.configureTestingModule({
        imports: [TranslateModule.forRoot(), TablerIconsModule.pick({ IconAlertTriangle, IconHelpCircle, IconToggleRight })],
        providers: [provideNoopAnimations()],
      });
      dialog = TestBed.inject(MatDialog);
    });

    afterEach(() => dialog.closeAll());

    async function open(data: Partial<ConnectConfirmData>) {
      const ref = dialog.open(ConnectConfirmDialogComponent, {
        ...CONNECT_CONFIRM_A11Y,
        disableClose: true,
        data: { title: 'إيقاف «استلام الحجوزات»', lines: ['…'], confirmLabel: 'إيقاف', tone: 'danger', ...data },
      });
      TestBed.inject(ApplicationRef).tick();
      await new Promise(r => setTimeout(r, 50)); // the dialog focuses once it is attached
      return ref;
    }

    it("initialFocus 'cancel' puts focus on «إلغاء», not on «إيقاف»", async () => {
      await open({ initialFocus: 'cancel' });
      const active = document.activeElement as HTMLElement;
      expect(active.classList).toContain('cc-cancel');
      expect(active.textContent?.trim()).not.toBe('إيقاف');
    });

    it('Enter on the focused button cancels: nothing is confirmed', async () => {
      const ref = await open({ initialFocus: 'cancel' });
      const result = firstValueFrom(ref.afterClosed());
      (document.activeElement as HTMLButtonElement).click(); // what Enter does on a focused button
      expect(await result).toBeUndefined();
    });

    it('callers that do not ask keep the old focus on the confirm button (no regression)', async () => {
      await open({});
      expect((document.activeElement as HTMLElement).classList).toContain('cc-confirm');
    });
  });

  describe('channel links page', () => {
    let api: jasmine.SpyObj<ConnectivityService>;
    let opened: ConnectConfirmData[];
    let answers: boolean[];
    let cmp: ChannelConnectionsComponent;
    let trigger: HTMLButtonElement;

    beforeEach(() => {
      api = jasmine.createSpyObj('ConnectivityService', ['listConnections', 'updateConnection']);
      api.listConnections.and.returnValue(of([talia()]));
      api.updateConnection.and.callFake((id: string, body: any) => of({ ...talia(), ...body, id }));

      opened = [];
      answers = [];
      const dialog = jasmine.createSpyObj('MatDialog', ['open', 'closeAll']);
      dialog.open.and.callFake(((_c: unknown, config?: { data?: ConnectConfirmData }) => {
        opened.push(config?.data as ConnectConfirmData);
        const yes = answers.length ? answers.shift() : false;
        // MatDialog's own restore targets the removed menu item → focus is on <body> here.
        return { afterClosed: () => { (document.activeElement as HTMLElement | null)?.blur(); return of(yes ? { action: 'confirm', text: '', checked: false } : undefined); } } as any;
      }) as any);

      TestBed.configureTestingModule({
        imports: [ChannelConnectionsComponent, TranslateModule.forRoot(), NoopAnimationsModule],
        providers: [
          provideRouter([]),
          { provide: ConnectivityService, useValue: api },
          { provide: MatDialog, useValue: dialog },
          { provide: ToastrService, useValue: jasmine.createSpyObj('ToastrService', ['error', 'success', 'info']) },
          { provide: LoginService, useValue: { permissions: signal([CONNECT_PERMISSIONS.manage]) } },
          { provide: ActivatedRoute, useValue: { queryParamMap: new BehaviorSubject(convertToParamMap({})) } },
        ],
      });
      TestBed.overrideComponent(ChannelConnectionsComponent, { set: { template: '', imports: [] } });
      TestBed.inject(TranslateService).use('ar');
      const fixture = TestBed.createComponent(ChannelConnectionsComponent);
      fixture.detectChanges();
      cmp = fixture.componentInstance;

      trigger = document.createElement('button');
      trigger.setAttribute('aria-label', 'المزيد');
      document.body.appendChild(trigger);
    });

    afterEach(() => trigger.remove());

    it('«إيقاف استلام الحجوزات» opens on «إلغاء»; Esc / إلغاء sends nothing and focus goes back to ⋮', () => {
      cmp.toggleFlag(cmp.items[0], 'receiveReservationsEnabled', trigger);
      expect(opened[0].initialFocus).toBe('cancel');
      expect(api.updateConnection).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(trigger);
    });

    it('«تغيير الحالة» opens on «إلغاء» and focus goes back to ⋮ on cancel', () => {
      cmp.setStatus(cmp.items[0], 'Paused' as any, trigger);
      expect(opened[0].initialFocus).toBe('cancel');
      expect(api.updateConnection).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(trigger);
    });

    it('confirming still sends the PUT (behaviour of BUG-4423 unchanged)', () => {
      answers = [true];
      cmp.toggleFlag(cmp.items[0], 'receiveReservationsEnabled', trigger);
      expect(api.updateConnection).toHaveBeenCalledOnceWith(talia().id, { receiveReservationsEnabled: false });
    });

    it('works without a trigger (old call shape) and does not steal focus moved elsewhere', () => {
      expect(() => cmp.toggleFlag(cmp.items[0], 'publishRatesEnabled')).not.toThrow();

      const other = document.createElement('input');
      document.body.appendChild(other);
      (TestBed.inject(MatDialog).open as jasmine.Spy).and.callFake(() => ({ afterClosed: () => { other.focus(); return of(undefined); } }) as any);
      cmp.setStatus(cmp.items[0], 'Paused' as any, trigger);
      expect(document.activeElement).toBe(other);
      other.remove();
    });
  });
});
