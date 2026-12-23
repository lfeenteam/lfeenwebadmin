import { ComponentFixture, TestBed, fakeAsync, tick } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { RideTripChatApi } from '../../../services/ride-trip-chat.service';
import { RideTripChatLocalService } from '../../../services/ride-trip-chat.testing';
import { RideTripChatComponent } from './ride-trip-chat.component';

/** The local source answers after 250 ms. */
const WAIT = 300;

describe('RideTripChatComponent: a trip\'s chat (TAS-3664)', () => {
  let fixture: ComponentFixture<RideTripChatComponent>;
  const el = (): HTMLElement => fixture.nativeElement;

  function setup(tripId: string) {
    TestBed.configureTestingModule({
      imports: [RideTripChatComponent, TranslateModule.forRoot(), TablerIconsModule.pick({})],
      providers: [{ provide: RideTripChatApi, useValue: new RideTripChatLocalService() }],
    });
    spyOn(URL, 'createObjectURL').and.returnValue('blob:test');
    spyOn(URL, 'revokeObjectURL');
    fixture = TestBed.createComponent(RideTripChatComponent);
    fixture.componentInstance.tripId = tripId;
    fixture.componentInstance.captains = { 'd-1000': 'خالد الحربي', 'd-2002': 'سلمان القرني' };
    fixture.componentInstance.currentDriverId = 'd-1000';
    fixture.detectChanges();
    tick(WAIT);
    fixture.detectChanges();
    tick(WAIT);
    fixture.detectChanges();
  }

  it('says "the chat is private" on 403 TRIP_CHAT_ADMIN_NOT_ALLOWED', fakeAsync(() => {
    setup(RideTripChatLocalService.PRIVATE_TRIP);
    expect(el().querySelector('.rc-state-icon')?.getAttribute('data-tone')).toBe('private');
    expect(el().querySelector('.rc-msg')).toBeNull();
  }));

  it('opens on the captain whose chat holds the report, marks it, and loads its photo through the relay', fakeAsync(() => {
    setup(RideTripChatLocalService.TRIP_A);
    const tabs = Array.from(el().querySelectorAll('.rc-tab'));
    expect(tabs.length).toBe(2);
    expect(tabs[1].getAttribute('aria-selected')).toBe('true');
    expect(tabs[1].textContent).toContain('خالد الحربي');
    expect(el().querySelectorAll('.rc-msg.is-reported').length).toBe(1);
    expect(el().querySelector('.rc-photo img')?.getAttribute('src')).toBe('blob:test');
  }));

  it('switches to the earlier captain\'s chat', fakeAsync(() => {
    setup(RideTripChatLocalService.TRIP_A);
    (el().querySelectorAll('.rc-tab')[0] as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el().querySelectorAll('.rc-msg').length).toBe(1);
    expect(el().querySelector('.rc-jump')).toBeNull();
  }));

  it('emits closed from the close button', fakeAsync(() => {
    setup(RideTripChatLocalService.TRIP_B);
    const closed = jasmine.createSpy('closed');
    fixture.componentInstance.closed.subscribe(closed);
    (el().querySelector('.rc-head .rd-icon-btn') as HTMLButtonElement).click();
    expect(closed).toHaveBeenCalled();
  }));
});
