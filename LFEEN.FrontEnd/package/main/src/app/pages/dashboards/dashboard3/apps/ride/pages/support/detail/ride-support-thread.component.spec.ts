import { HttpErrorResponse } from '@angular/common/http';
import { ComponentFixture, TestBed, discardPeriodicTasks, fakeAsync, tick } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { throwError } from 'rxjs';
import { RideSupportCase, RideSupportPage } from '../../../interfaces/ride-support.model';
import { RideSupportApi, RideSupportLocalService } from '../../../services/ride-support.service';
import { RideSupportThreadComponent } from './ride-support-thread.component';

/** TAS-3818: the case's conversation card (local data: same rules and error codes as the relay). */

const WAIT = 300;

describe('RideSupportThreadComponent (TAS-3818)', () => {
  let fixture: ComponentFixture<RideSupportThreadComponent>;
  let component: RideSupportThreadComponent;
  let api: RideSupportLocalService;
  let toastr: jasmine.SpyObj<ToastrService>;
  let changed: number;
  const el = (): HTMLElement => fixture.nativeElement;

  function cases(): RideSupportCase[] {
    let page: RideSupportPage | undefined;
    api.list({ status: 'all', kind: 'all', pageNumber: 1, pageSize: 50 }).subscribe((p) => (page = p));
    tick(WAIT);
    return page!.items;
  }

  /** Opens the thread of the first case matching `pick`. */
  function setup(pick: (c: RideSupportCase) => boolean, opts: { canManage?: boolean } = {}) {
    api = new RideSupportLocalService();
    const c = cases().find(pick)!;
    toastr = jasmine.createSpyObj('ToastrService', ['success', 'error', 'warning']);
    spyOn(URL, 'createObjectURL').and.returnValue('blob:test');
    spyOn(URL, 'revokeObjectURL');
    TestBed.configureTestingModule({
      imports: [RideSupportThreadComponent, TranslateModule.forRoot(), TablerIconsModule.pick({})],
      providers: [
        { provide: RideSupportApi, useValue: api },
        { provide: ToastrService, useValue: toastr },
      ],
    });
    fixture = TestBed.createComponent(RideSupportThreadComponent);
    component = fixture.componentInstance;
    fixture.componentRef.setInput('caseId', c.caseId);
    fixture.componentRef.setInput('reporterName', c.reporterName);
    fixture.componentRef.setInput('reporterRole', c.reporterRole);
    fixture.componentRef.setInput('canManage', opts.canManage ?? true);
    fixture.componentRef.setInput('caseOpen', c.statusKey !== 'resolved');
    changed = 0;
    component.changed.subscribe(() => changed++);
    fixture.detectChanges();
    tick(WAIT);
    fixture.detectChanges();
    return c;
  }

  const waiting = (c: RideSupportCase) => c.awaitingSupportReply && c.messagesCount > 2;
  const type = (text: string) => {
    component.onInput(text);
    fixture.detectChanges();
  };

  it('shows the conversation oldest first, the team\'s name, the photo and the "waiting" line', fakeAsync(() => {
    setup(waiting);
    const msgs = Array.from(el().querySelectorAll('.rspt-msg'));
    expect(msgs.length).toBe(4);
    expect(msgs[0].classList).not.toContain('is-support');
    expect(msgs[1].classList).toContain('is-support');
    expect(msgs[1].textContent).toContain('d3.ride.support.thread.fromSupport');
    expect(el().querySelector('.rspt-photo img')?.getAttribute('src')).toBe('blob:test');
    // The last two are the reporter's with no reply: one line before them.
    expect(component.unanswered()).toBe(2);
    expect(el().querySelectorAll('.rspt-unread').length).toBe(1);
    expect(el().querySelector('#rspt-reply')).not.toBeNull();
    discardPeriodicTasks();
  }));

  it('view-only admins read the conversation with no reply box', fakeAsync(() => {
    setup(waiting, { canManage: false });
    expect(el().querySelectorAll('.rspt-msg').length).toBe(4);
    expect(el().querySelector('#rspt-reply')).toBeNull();
    expect(component.locked()).toBe('viewOnly');
    discardPeriodicTasks();
  }));

  it('a closed case shows its conversation, "closed" instead of the reply box, and no waiting line', fakeAsync(() => {
    setup((c) => c.statusKey === 'resolved');
    expect(el().querySelectorAll('.rspt-msg').length).toBeGreaterThan(0);
    expect(el().querySelector('#rspt-reply')).toBeNull();
    expect(component.locked()).toBe('closed');
    expect(el().querySelector('.rspt-unread')).toBeNull();
    discardPeriodicTasks();
  }));

  it('a case with no messages invites the first reply', fakeAsync(() => {
    setup((c) => c.statusKey === 'open' && c.messagesCount === 0);
    expect(el().querySelector('.rspt-empty')?.textContent).toContain('d3.ride.support.thread.empty.canReply');
    discardPeriodicTasks();
  }));

  it('an empty or too long reply is refused before sending', fakeAsync(() => {
    setup(waiting);
    const send = spyOn(api, 'sendText').and.callThrough();
    component.send();
    expect(component.messageError()).toBe('d3.ride.support.errors.messageRequired');
    type('x'.repeat(1001));
    expect(el().querySelector('.rspt-counter')?.classList).toContain('is-over');
    component.send();
    expect(component.messageError()).toBe('d3.ride.support.errors.messageTooLong');
    expect(send).not.toHaveBeenCalled();
    discardPeriodicTasks();
  }));

  it('a reply goes out with a clientMessageId, clears the box and the waiting line, and tells the page', fakeAsync(() => {
    const c = setup(waiting);
    const send = spyOn(api, 'sendText').and.callThrough();
    type('  وجد الكابتن الحقيبة، وسيتواصل معك اليوم.  ');
    component.send();
    expect(send).toHaveBeenCalledTimes(1);
    const [caseId, text, id] = send.calls.mostRecent().args;
    expect(caseId).toBe(c.caseId);
    expect(text).toBe('وجد الكابتن الحقيبة، وسيتواصل معك اليوم.');
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(component.sending()).toBeTrue();
    component.send(); // a second press while sending does nothing
    expect(send).toHaveBeenCalledTimes(1);
    tick(WAIT); // send
    tick(WAIT); // re-read
    fixture.detectChanges();
    expect(component.draft()).toBe('');
    expect(changed).toBe(1);
    expect(component.unanswered()).toBe(0);
    expect(el().querySelector('.rspt-unread')).toBeNull();
    const last = Array.from(el().querySelectorAll('.rspt-msg')).pop()!;
    expect(last.classList).toContain('is-support');
    discardPeriodicTasks();
  }));

  it('sending the same text again after a failure keeps its clientMessageId; new text gets a new one', fakeAsync(() => {
    setup(waiting);
    const send = spyOn(api, 'sendText').and.returnValue(throwError(() => new HttpErrorResponse({ status: 0 })));
    type('نتابع طلبك.');
    component.send();
    expect(component.sendError()).toBe('d3.ride.support.errors.network');
    expect(component.draft()).toBe('نتابع طلبك.'); // kept for the retry
    component.send();
    const first = send.calls.argsFor(0)[2];
    expect(send.calls.argsFor(1)[2]).toBe(first);
    type('نص آخر');
    component.send();
    expect(send.calls.argsFor(2)[2]).not.toBe(first);
    discardPeriodicTasks();
  }));

  it('a photo: a non-image or a big file is refused; a good one goes first, then the text', fakeAsync(() => {
    setup(waiting);
    const input = document.createElement('input');
    const pick = (file: File) => {
      Object.defineProperty(input, 'files', { value: [file], configurable: true });
      component.onFile(input);
    };
    pick(new File(['pdf'], 'a.pdf', { type: 'application/pdf' }));
    expect(component.photoError()).toBe('d3.ride.support.thread.errors.notImage');
    expect(component.picked()).toBeNull();
    pick(new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'big.png', { type: 'image/png' }));
    expect(component.photoError()).toBe('d3.ride.support.thread.errors.photoTooBig');
    pick(new File(['img'], 'bag.png', { type: 'image/png' }));
    expect(component.photoError()).toBeNull();
    expect(component.picked()?.file.name).toBe('bag.png');

    const order: string[] = [];
    const realPhoto = api.sendPhoto.bind(api);
    const realText = api.sendText.bind(api);
    const photo = spyOn(api, 'sendPhoto').and.callFake((caseId, file, id) => {
      order.push('photo');
      return realPhoto(caseId, file, id);
    });
    const text = spyOn(api, 'sendText').and.callFake((caseId, words, id) => {
      order.push('text');
      return realText(caseId, words, id);
    });
    type('هذه صورة الحقيبة.');
    component.send();
    tick(WAIT); // photo
    tick(WAIT); // text
    tick(WAIT); // re-read
    fixture.detectChanges();
    expect(order).toEqual(['photo', 'text']);
    expect(photo.calls.argsFor(0)[2]).not.toBe(text.calls.argsFor(0)[2]);
    expect(component.picked()).toBeNull();
    expect(changed).toBe(1);
    discardPeriodicTasks();
  }));

  it('a photo alone (no text) is enough to send', fakeAsync(() => {
    setup(waiting);
    const text = spyOn(api, 'sendText').and.callThrough();
    const input = document.createElement('input');
    Object.defineProperty(input, 'files', { value: [new File(['img'], 'p.jpg', { type: 'image/jpeg' })] });
    component.onFile(input);
    component.send();
    tick(WAIT);
    tick(WAIT);
    expect(component.messageError()).toBeNull();
    expect(text).not.toHaveBeenCalled();
    expect(changed).toBe(1);
    discardPeriodicTasks();
  }));

  it('409 closed meanwhile: says so with the API\'s words and tells the page to reload', fakeAsync(() => {
    setup(waiting);
    spyOn(api, 'sendText').and.returnValue(throwError(() => new HttpErrorResponse({
      status: 409, error: { success: false, errorCode: 'TRIP_SUPPORT_CASE_CLOSED', message: 'البلاغ مغلق، فلا يمكن الرد عليه.' },
    })));
    type('مرحبًا');
    component.send();
    expect(toastr.warning).toHaveBeenCalledWith('البلاغ مغلق، فلا يمكن الرد عليه.');
    expect(changed).toBe(1);
    tick(WAIT);
    discardPeriodicTasks();
  }));

  it('400 from the relay shows its message under the reply box; the 200 limit shows above it', fakeAsync(() => {
    setup(waiting);
    const send = spyOn(api, 'sendText');
    send.and.returnValue(throwError(() => new HttpErrorResponse({
      status: 400, error: { success: false, errorCode: 'TRIP_SUPPORT_MESSAGE_TOO_LONG', message: 'الرد أطول من 1000 حرف.' },
    })));
    type('نص');
    component.send();
    expect(component.messageError()).toBe('الرد أطول من 1000 حرف.');

    send.and.returnValue(throwError(() => new HttpErrorResponse({
      status: 409, error: { success: false, errorCode: 'TRIP_SUPPORT_MESSAGE_LIMIT', message: 'بلغت المحادثة حدّها.' },
    })));
    component.send();
    fixture.detectChanges();
    expect(component.sendError()).toBe('بلغت المحادثة حدّها.');
    expect(el().querySelector('.rspt-alert')?.textContent).toContain('بلغت المحادثة حدّها.');
    expect(changed).toBe(0);
    discardPeriodicTasks();
  }));

  it('a failed load says so inside the card, with a retry, and never throws', fakeAsync(() => {
    setup(waiting);
    spyOn(api, 'messages').and.returnValue(throwError(() => new HttpErrorResponse({ status: 500 })));
    component.load();
    fixture.detectChanges();
    expect(component.status()).toBe('error');
    expect(el().querySelector('.rspt-state')).not.toBeNull();
    discardPeriodicTasks();
  }));

  it('re-reads itself every 30 seconds while visible', fakeAsync(() => {
    setup(waiting);
    const read = spyOn(api, 'messages').and.callThrough();
    tick(30_000);
    expect(read).toHaveBeenCalledTimes(1);
    tick(WAIT);
    discardPeriodicTasks();
  }));
});
