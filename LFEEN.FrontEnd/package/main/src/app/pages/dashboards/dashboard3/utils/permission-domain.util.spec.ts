import {
  apiFieldMessage,
  domainBlockingSide,
  isDomainConcurrencyConflict,
  permissionDomain,
  permissionSide,
  readAllowsBothDomains,
  selectedSide,
} from './permission-domain.util';

describe('permission-domain.util (TAS-3649 / TAS-3743)', () => {
  const host = { domain: 'Host' };
  const ride = { domain: 'Ride' };
  const general = { domain: 'General' };

  it('recognises the domain concurrency 409 by its errorCode', () => {
    expect(isDomainConcurrencyConflict({ status: 409, error: { errorCode: 'PERMISSION_DOMAIN_CONCURRENCY_CONFLICT' } })).toBeTrue();
    expect(isDomainConcurrencyConflict({ status: 409, error: { errorCode: 'ROLE_PERMISSIONS_CONFLICT' } })).toBeFalse();
    expect(isDomainConcurrencyConflict(null)).toBeFalse();
  });

  it('reads one field message from a validation error, whatever the casing or prefix', () => {
    const err = {
      status: 400,
      error: {
        errorCode: 'VALIDATION_ERROR',
        errors: [
          { field: 'PermissionIds', message: ' لا يمكن لدور أو موظف الجمع بين صلاحيات لفين هوست وصلاحيات رايد ' },
          { field: 'AllowsBothDomains', message: 'لا تملك صلاحية' },
        ],
      },
    };
    expect(apiFieldMessage(err, 'permissionId', 'permissionIds')).toBe('لا يمكن لدور أو موظف الجمع بين صلاحيات لفين هوست وصلاحيات رايد');
    expect(apiFieldMessage(err, 'allowsBothDomains')).toBe('لا تملك صلاحية');
    expect(apiFieldMessage(err, 'roleId')).toBeNull();
    expect(apiFieldMessage({ error: { message: 'x' } }, 'permissionIds')).toBeNull();
    expect(apiFieldMessage(null, 'permissionIds')).toBeNull();
  });

  it('reads allowsBothDomains only when the server sent a boolean', () => {
    expect(readAllowsBothDomains({ allowsBothDomains: true })).toBeTrue();
    expect(readAllowsBothDomains({ allowsBothDomains: false })).toBeFalse();
    expect(readAllowsBothDomains({ name: 'old API' })).toBeNull();
    expect(readAllowsBothDomains(undefined)).toBeNull();
  });

  it('shows no type for an untyped permission and reads an unknown one as Host (guide 12.4)', () => {
    expect(permissionDomain({ domain: ' ride ' })).toBe('Ride');
    expect(permissionDomain({ domain: 'GENERAL' })).toBe('General');
    expect(permissionDomain({ domain: 'Driver' })).toBe('Host');
    expect(permissionDomain({})).toBeNull();
  });

  it('gives a side only for a known Host / Ride type', () => {
    expect(permissionSide(host)).toBe('Host');
    expect(permissionSide(ride)).toBe('Ride');
    expect(permissionSide(general)).toBeNull();
    expect(permissionSide({ domain: 'Driver' })).toBeNull();
    expect(permissionSide({})).toBeNull();
  });

  it('finds the side the picked permissions are on', () => {
    expect(selectedSide([])).toBeNull();
    expect(selectedSide([general, {}])).toBeNull();
    expect(selectedSide([general, host])).toBe('Host');
    expect(selectedSide([ride, general, ride])).toBe('Ride');
    expect(selectedSide([host, ride])).toBe('mixed');
  });

  it('blocks only the other side on a role that is not exempt', () => {
    // Host picked: Ride blocked, Host and General open.
    expect(domainBlockingSide({ ...ride, selected: false }, [host], false)).toBe('Host');
    expect(domainBlockingSide({ ...host, selected: false }, [host], false)).toBeNull();
    expect(domainBlockingSide({ ...general, selected: false }, [host], false)).toBeNull();
    // Only General picked: both sides open.
    expect(domainBlockingSide({ ...ride, selected: false }, [general], false)).toBeNull();
    expect(domainBlockingSide({ ...host, selected: false }, [general], false)).toBeNull();
  });

  it('blocks nothing for an exempt role, an already mixed role, a picked or untyped permission', () => {
    expect(domainBlockingSide({ ...ride, selected: false }, [host], true)).toBeNull();
    expect(domainBlockingSide({ ...ride, selected: false }, [host, ride], false)).toBeNull();
    expect(domainBlockingSide({ ...ride, selected: true }, [host], false)).toBeNull();
    expect(domainBlockingSide({ selected: false }, [host], false)).toBeNull();
  });
});
