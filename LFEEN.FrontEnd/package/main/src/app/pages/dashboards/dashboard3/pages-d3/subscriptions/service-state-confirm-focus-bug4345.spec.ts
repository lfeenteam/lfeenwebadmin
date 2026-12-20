import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import * as TablerIcons from 'angular-tabler-icons/icons';
import { ToastrService } from 'ngx-toastr';
import { of } from 'rxjs';
import { LoginService } from '../../services/login/login.service';
import { SubscriptionsService } from '../../services/subscriptions.service';
import { SubscriptionSettingsComponent } from './subscription-settings/subscription-settings.component';

const wait = (ms = 0) => new Promise<void>(r => setTimeout(r, ms));

/**
 * BUG-4345 retest: opening the stop dialog from the keyboard and closing it with Esc / Cancel left
 * focus on <body>. The switch was disabled while the dialog was open, and MatDialog can't return
 * focus to a disabled element. Real template + real MatDialog here, so the focus is the browser's.
 */
describe('Stop dialog returns focus to the card switch (BUG-4345)', () => {
  let fixture: ComponentFixture<SubscriptionSettingsComponent>;
  let api: jasmine.SpyObj<SubscriptionsService>;

  beforeEach(async () => {
    api = jasmine.createSpyObj('SubscriptionsService', ['getCatalog', 'getPricing', 'getPeriodOptions', 'getServiceSubscribers', 'updateCatalogItem']);
    api.getCatalog.and.returnValue(of([{
      id: 7, key: 'smsGateway', displayOrder: 1, nameAr: 'الرسائل النصية القصيرة', nameEn: 'SMS',
      isActive: true, isAvailable: true, billingModel: 'Paid', billingStyle: 'MessagePack', categoryLabel: 'المراسلة', features: [],
    }] as any));
    api.getPricing.and.returnValue(of([]));
    api.getPeriodOptions.and.returnValue(of([]));
    api.getServiceSubscribers.and.returnValue(of({ data: [{ status: 'Active' }], totalCount: 1, page: 1, nextpage: null, totalPages: 1 } as any));

    TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot(), TablerIconsModule.pick(TablerIcons)],
      providers: [
        provideNoopAnimations(),
        provideRouter([]),
        { provide: SubscriptionsService, useValue: api },
        { provide: ToastrService, useValue: jasmine.createSpyObj('ToastrService', ['error', 'success', 'info']) },
        { provide: LoginService, useValue: { permissions: signal(['Subscriptions.ManageCatalog']) } },
      ],
    });
    fixture = TestBed.createComponent(SubscriptionSettingsComponent);
    document.body.appendChild(fixture.nativeElement);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  });

  afterEach(() => {
    TestBed.inject(MatDialog).closeAll();
    fixture.destroy();
    fixture.nativeElement.remove();
  });

  const theSwitch = () => fixture.nativeElement.querySelector('.sv-switch') as HTMLButtonElement;

  async function openFromKeyboard(): Promise<void> {
    theSwitch().focus();
    theSwitch().click(); // Space / Enter on a <button> fire click
    fixture.detectChanges();
    await wait(50);
    fixture.detectChanges();
  }

  it('Cancel: focus goes back to the switch, not <body>', async () => {
    await openFromKeyboard();
    expect(document.querySelector('.d3c')).withContext('dialog open').not.toBeNull();
    expect(theSwitch().disabled).withContext('switch disabled while the dialog is open').toBeFalse();

    (document.querySelector('.d3c__btn--ghost') as HTMLButtonElement).click();
    fixture.detectChanges();
    await wait(50);
    fixture.detectChanges();

    expect(document.querySelector('.d3c')).withContext('dialog closed').toBeNull();
    expect(document.activeElement).toBe(theSwitch());
    expect(api.updateCatalogItem).not.toHaveBeenCalled();
  });

  it('Esc: focus goes back to the switch', async () => {
    await openFromKeyboard();
    const pane = document.querySelector('.cdk-overlay-pane') as HTMLElement;
    pane.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', keyCode: 27, bubbles: true } as KeyboardEventInit));
    fixture.detectChanges();
    await wait(50);
    fixture.detectChanges();

    expect(document.querySelector('.d3c')).toBeNull();
    expect(document.activeElement).toBe(theSwitch());
    expect(api.updateCatalogItem).not.toHaveBeenCalled();
  });
});
