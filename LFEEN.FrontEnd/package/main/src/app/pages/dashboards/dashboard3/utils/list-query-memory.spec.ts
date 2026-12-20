import { clearListQueryMemory, recallListQuery, rememberListQuery } from './list-query-memory';

describe('list query memory (BUG-4392)', () => {
  beforeEach(() => clearListQueryMemory());

  it('returns null for a list that was never opened', () => {
    expect(recallListQuery('demo-accounts')).toBeNull();
  });

  it('returns the remembered filters as strings, without empty values', () => {
    rememberListQuery('platform-offers', { status: 'expired', trigger: null, search: '', min: undefined, page: 2 });
    expect(recallListQuery('platform-offers')).toEqual({ status: 'expired', page: '2' });
  });

  it('keeps each list separate', () => {
    rememberListQuery('demo-accounts', { status: 'Expired' });
    rememberListQuery('platform-offers', { status: 'active' });
    expect(recallListQuery('demo-accounts')).toEqual({ status: 'Expired' });
    expect(recallListQuery('platform-offers')).toEqual({ status: 'active' });
  });

  it('forgets the filters once the list is back on «All»', () => {
    rememberListQuery('demo-accounts', { status: 'Expired' });
    rememberListQuery('demo-accounts', {});
    expect(recallListQuery('demo-accounts')).toBeNull();
  });

  it('hands out a copy, so callers cannot change what is stored', () => {
    rememberListQuery('demo-accounts', { status: 'Expired' });
    recallListQuery('demo-accounts')!['status'] = 'Active';
    expect(recallListQuery('demo-accounts')).toEqual({ status: 'Expired' });
  });
});
