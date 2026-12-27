import { DestroyRef } from '@angular/core';
import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { ToastrService } from 'ngx-toastr';
import { TranslateService } from '@ngx-translate/core';
import { Subject } from 'rxjs';
import {
  CROSS_TAB_DEBOUNCE_MS,
  CROSS_TAB_KEYS,
  CrossTabSyncService,
} from './cross-tab-sync.service';

/** TAS-3308 — a change in one tab refreshes the same data in the other tabs. */
describe('TAS-3308 — CrossTabSyncService', () => {
  let service: CrossTabSyncService;
  let info: jasmine.Spy;
  let tap$: Subject<void>;
  let destroyCallbacks: (() => void)[];
  let destroyRef: DestroyRef;
  let visibility: DocumentVisibilityState;

  /** A message as it arrives from another tab. */
  const fromOtherTab = (entity: string, action = 'POST') =>
    (service as unknown as { receive(d: unknown): void }).receive({ entity, action, tabId: 'other-tab', at: Date.now() });

  beforeEach(() => {
    tap$ = new Subject<void>();
    info = jasmine.createSpy('info').and.returnValue({ onTap: tap$ });
    TestBed.configureTestingModule({
      providers: [
        { provide: ToastrService, useValue: { info } },
        { provide: TranslateService, useValue: { instant: (k: string) => k } },
      ],
    });
    service = TestBed.inject(CrossTabSyncService);
    destroyCallbacks = [];
    destroyRef = { onDestroy: (fn: () => void) => { destroyCallbacks.push(fn); return () => {}; } } as unknown as DestroyRef;
    visibility = 'visible';
    spyOnProperty(document, 'visibilityState', 'get').and.callFake(() => visibility);
  });

  afterEach(() => destroyCallbacks.forEach(fn => fn()));

  it('reloads once after a burst of changes to its entity, ignores other entities', fakeAsync(() => {
    const reload = jasmine.createSpy('reload');
    service.watch({ entities: ['wallet'], reload, destroyRef });

    fromOtherTab('complaints');
    tick(CROSS_TAB_DEBOUNCE_MS);
    expect(reload).not.toHaveBeenCalled();

    fromOtherTab('wallet');
    fromOtherTab('wallet');
    fromOtherTab('wallet');
    tick(CROSS_TAB_DEBOUNCE_MS - 1);
    expect(reload).not.toHaveBeenCalled();
    tick(1);
    expect(reload).toHaveBeenCalledTimes(1);
  }));

  it('a details page ignores changes to another record of the same entity', fakeAsync(() => {
    const reload = jasmine.createSpy('reload');
    service.watch({ entities: ['profile-changes'], id: () => 'ACC-1', reload, destroyRef });
    const receive = (id?: string) =>
      (service as unknown as { receive(d: unknown): void }).receive({ entity: 'profile-changes', action: 'POST', id, tabId: 'other' });

    receive('ACC-2');
    tick(CROSS_TAB_DEBOUNCE_MS);
    expect(reload).not.toHaveBeenCalled();

    receive('acc-1');
    tick(CROSS_TAB_DEBOUNCE_MS);
    expect(reload).toHaveBeenCalledTimes(1);

    // No id on the message: it may be about this record.
    receive(undefined);
    tick(CROSS_TAB_DEBOUNCE_MS);
    expect(reload).toHaveBeenCalledTimes(2);
  }));

  it("ignores the tab's own messages", fakeAsync(() => {
    const reload = jasmine.createSpy('reload');
    service.watch({ entities: ['wallet'], reload, destroyRef });
    const own = (service as unknown as { tabId: string }).tabId;
    (service as unknown as { receive(d: unknown): void }).receive({ entity: 'wallet', action: 'POST', tabId: own });
    tick(CROSS_TAB_DEBOUNCE_MS);
    expect(reload).not.toHaveBeenCalled();
  }));

  it('with unsaved edits: no reload, a notice asks first and reloads when tapped', fakeAsync(() => {
    const reload = jasmine.createSpy('reload');
    service.watch({ entities: ['roles'], reload, hasUnsavedChanges: () => true, destroyRef });

    fromOtherTab('roles');
    tick(CROSS_TAB_DEBOUNCE_MS);
    expect(reload).not.toHaveBeenCalled();
    expect(info).toHaveBeenCalledOnceWith(
      CROSS_TAB_KEYS.changedElsewhere,
      CROSS_TAB_KEYS.reloadAction,
      jasmine.objectContaining({ disableTimeOut: true })
    );

    tap$.next();
    expect(reload).toHaveBeenCalledTimes(1);
  }));

  it('with a dialog open: asks instead of reloading', fakeAsync(() => {
    const overlay = document.createElement('div');
    overlay.className = 'cdk-overlay-container';
    overlay.innerHTML = '<div class="mat-mdc-dialog-container"></div>';
    document.body.appendChild(overlay);
    try {
      const reload = jasmine.createSpy('reload');
      service.watch({ entities: ['wallet'], reload, destroyRef });
      fromOtherTab('wallet');
      tick(CROSS_TAB_DEBOUNCE_MS);
      expect(reload).not.toHaveBeenCalled();
      expect(info).toHaveBeenCalledTimes(1);
    } finally {
      overlay.remove();
    }
  }));

  it('a hidden tab reloads once when shown again', fakeAsync(() => {
    const reload = jasmine.createSpy('reload');
    service.watch({ entities: ['wallet'], reload, destroyRef });
    visibility = 'hidden';

    fromOtherTab('wallet');
    tick(CROSS_TAB_DEBOUNCE_MS);
    fromOtherTab('wallet');
    tick(CROSS_TAB_DEBOUNCE_MS);
    expect(reload).not.toHaveBeenCalled();

    visibility = 'visible';
    document.dispatchEvent(new Event('visibilitychange'));
    expect(reload).toHaveBeenCalledTimes(1);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(reload).toHaveBeenCalledTimes(1);
  }));

  it('stops when the page is destroyed', fakeAsync(() => {
    const reload = jasmine.createSpy('reload');
    service.watch({ entities: ['wallet'], reload, destroyRef });
    destroyCallbacks.forEach(fn => fn());
    destroyCallbacks = [];
    fromOtherTab('wallet');
    tick(CROSS_TAB_DEBOUNCE_MS);
    expect(reload).not.toHaveBeenCalled();
  }));

  it('publish sends the change with this tab id on the shared channel', () => {
    const channel = (service as unknown as { channel: BroadcastChannel | null }).channel;
    if (!channel) {
      pending('BroadcastChannel not available in this browser');
      return;
    }
    const post = spyOn(channel, 'postMessage');
    service.publish({ entity: 'wallet', action: 'POST' });
    expect(post).toHaveBeenCalledOnceWith(jasmine.objectContaining({
      entity: 'wallet',
      action: 'POST',
      tabId: (service as unknown as { tabId: string }).tabId,
    }));
  });
});
