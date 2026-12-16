import { signal } from '@angular/core';
import { of, throwError } from 'rxjs';
import { ClientChatFabComponent } from './client-chat-fab.component';

/**
 * BUG-4171: the floating "Help Center" button asked GET client-tickets (ClientTickets.View)
 * for every user, and a 403 showed as "no active conversations". Now no request goes out
 * without the permission, and a failed load is an error, not an empty list.
 * The load logic runs against a minimal stand-in for the component.
 */
describe('Client chat FAB — ClientTickets.View (BUG-4171)', () => {
  const proto = ClientChatFabComponent.prototype as any;

  function ctx(perms: string[], answer: () => any) {
    const getClientTickets = jasmine.createSpy('getClientTickets').and.callFake(answer);
    return {
      perms: { has: (n: string) => perms.includes(n) },
      service: { getClientTickets, mapClientTicketToComplaint: (t: any) => ({ id: t.id }) },
      loading: signal(false),
      loadFailed: signal(false),
      activeChats: signal<any[]>([]),
      activeTotal: signal(0),
      getClientTickets,
    };
  }
  const load = (c: any) => proto.loadActiveChats.call(c);

  it('sends no client-tickets request without ClientTickets.View', () => {
    const c = ctx(['Bookings.View'], () => of({ data: [], totalCount: 0 }));
    load(c);
    expect(c.getClientTickets).not.toHaveBeenCalled();
    expect(c.loading()).toBeFalse();
  });

  it('loads the open tickets with ClientTickets.View', () => {
    const c = ctx(['ClientTickets.View'], () =>
      of({ data: [{ id: 't1', status: 'New', createdAt: '2026-12-01T00:00:00Z' }], totalCount: 1 }),
    );
    load(c);
    expect(c.getClientTickets).toHaveBeenCalledWith(jasmine.objectContaining({ isOpen: true, page: 1 }));
    expect(c.loadFailed()).toBeFalse();
    expect(c.activeChats().length).toBe(1);
    expect(c.activeTotal()).toBe(1);
  });

  it('marks a failed load (e.g. 403) as an error instead of an empty list', () => {
    const c = ctx(['ClientTickets.View'], () => throwError(() => ({ status: 403 })));
    load(c);
    expect(c.loadFailed()).toBeTrue();
    expect(c.loading()).toBeFalse();
  });

  it('clears the error once a retry succeeds', () => {
    let fail = true;
    const c = ctx(['ClientTickets.View'], () =>
      fail ? throwError(() => ({ status: 500 })) : of({ data: [], totalCount: 0 }),
    );
    load(c);
    expect(c.loadFailed()).toBeTrue();
    fail = false;
    load(c);
    expect(c.loadFailed()).toBeFalse();
  });
});
