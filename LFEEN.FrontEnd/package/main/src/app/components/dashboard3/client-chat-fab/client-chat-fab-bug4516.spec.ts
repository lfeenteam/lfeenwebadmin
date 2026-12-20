import { signal } from '@angular/core';
import { of, throwError } from 'rxjs';
import { ClientChatFabComponent } from './client-chat-fab.component';

/**
 * BUG-4516 (same component as the "+9" badge fix, which is template-only: dir="ltr"):
 * a failed chat open now tells the user instead of silently doing nothing, and a 404
 * (ticket closed/removed after the list loaded) refreshes the list.
 */
describe('Client chat FAB — badge direction & open errors (BUG-4516)', () => {
  const proto = ClientChatFabComponent.prototype as any;

  function openCtx(err: any) {
    return {
      openingTicketId: signal<string | null>(null),
      selectedTicket: signal<any>(null),
      service: { getClientTicketById: jasmine.createSpy().and.returnValue(throwError(() => err)) },
      toastr: { error: jasmine.createSpy('error') },
      translate: { instant: (k: string) => k },
      loadActiveChats: jasmine.createSpy('loadActiveChats'),
    };
  }

  it('shows an error toast when the ticket fails to open (500)', () => {
    const c = openCtx({ status: 500 });
    proto.openTicket.call(c, { id: 't1' });
    expect(c.openingTicketId()).toBeNull();
    expect(c.toastr.error).toHaveBeenCalledWith('d3.chatFab.openError');
    expect(c.loadActiveChats).not.toHaveBeenCalled();
  });

  it('refreshes the list when the ticket is gone (404)', () => {
    const c = openCtx({ status: 404 });
    proto.openTicket.call(c, { id: 't1' });
    expect(c.toastr.error).toHaveBeenCalled();
    expect(c.loadActiveChats).toHaveBeenCalled();
  });

  it('still opens the chat normally on success', () => {
    const c: any = openCtx(null);
    const detail = { id: 't1', chatExternalId: null };
    c.service = {
      getClientTicketById: () => of(detail),
      mapClientTicketDetailToComplaint: (d: any) => ({ id: d.id }),
    };
    proto.openTicket.call(c, { id: 't1' });
    expect(c.selectedTicket()).toEqual({ id: 't1' });
    expect(c.toastr.error).not.toHaveBeenCalled();
  });
});
