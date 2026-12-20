import { AdminOperationAuditItem } from '../../../../interfaces/operation-audit.model';
import { auditEntityRoute } from './audit-presentation';

const ZERO = '00000000-0000-0000-0000-000000000000';
const BOOKING = '8d6ce286-e2e3-4d88-b020-51f47123bfda';

const item = (entityType: string, entityId: string | null): AdminOperationAuditItem => ({
  id: 'a1',
  occurredAt: '2026-10-28T13:28:00Z',
  actorUserId: null,
  actorName: 'Super Admin',
  actorEmail: null,
  actorRoles: [],
  actorDepartments: [],
  actionCode: 'X',
  actionText: 'X',
  entityType,
  entityId,
  entityDisplayName: null,
  affectedDepartmentId: null,
  affectedDepartmentName: null,
  status: 'Succeeded',
  durationMilliseconds: 1
});

describe('auditEntityRoute (BUG-4003)', () => {
  it('opens the booking itself through ?booking=, like the header search and notifications', () => {
    expect(auditEntityRoute(item('Booking', BOOKING))).toEqual({ path: ['bookings'], queryParams: { booking: BOOKING } });
  });

  it('opens a settlement and a subscription order by their id', () => {
    expect(auditEntityRoute(item('Settlement', 's1'))).toEqual({ path: ['settlements'], queryParams: { settlementId: 's1' } });
    expect(auditEntityRoute(item('SubscriptionOrder', 'o1')))
      .toEqual({ path: ['subscriptions', 'requests'], queryParams: { id: 'o1' } });
  });

  it('still opens the list when the id is missing', () => {
    expect(auditEntityRoute(item('Booking', null))).toEqual({ path: ['bookings'] });
    expect(auditEntityRoute(item('Settlement', '  '))).toEqual({ path: ['settlements'] });
    expect(auditEntityRoute(item('SubscriptionOrder', null))).toEqual({ path: ['subscriptions', 'requests'] });
  });

  it('hides the button for an all-zero id, whatever the entity', () => {
    for (const type of ['Booking', 'Settlement', 'SubscriptionOrder', 'ClientTicket', 'Ticket', 'MerchantAccount', 'Unit']) {
      expect(auditEntityRoute(item(type, ZERO))).withContext(type).toBeNull();
    }
  });

  it('keeps the routes that already worked unchanged', () => {
    expect(auditEntityRoute(item('MerchantAccount', 'm1'))).toEqual({ path: ['wallet', 'm1'] });
    expect(auditEntityRoute(item('MerchantAccount', null))).toBeNull();
    expect(auditEntityRoute(item('Unit', 'u1'))).toEqual({ path: ['units'] });
    expect(auditEntityRoute(item('Property', 'p1'))).toEqual({ path: ['buildings'] });
    expect(auditEntityRoute(item('Complaint', 'c1'))).toEqual({ path: ['complaints', 'employee', 'c1'] });
    expect(auditEntityRoute(item('Ticket', 't1'))).toEqual({ path: ['complaints', 't1'] });
    expect(auditEntityRoute(item('ClientTicket', 'ct1')))
      .toEqual({ path: ['complaints'], queryParams: { tab: 'customers', type: 'customer', openTicket: 'ct1' } });
    expect(auditEntityRoute(item('PlatformOffer', '7'))).toEqual({ path: ['platform-offers', '7'] });
    expect(auditEntityRoute(item('Employee', 'e1'))).toBeNull();
  });
});
