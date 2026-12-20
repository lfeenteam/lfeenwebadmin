import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { Subject } from 'rxjs';
import { AdminSearchService } from './admin-search.service';
import { LoginService } from './login/login.service';
import { ADMIN_SEARCH_RECENT_KEY } from '../interfaces/admin-search.model';

describe('AdminSearchService (recent searches, BUG-3735)', () => {
  let loggingOut: Subject<void>;

  const create = (): AdminSearchService => {
    loggingOut = new Subject<void>();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: LoginService, useValue: { loggingOut$: loggingOut.asObservable() } },
      ],
    });
    return TestBed.inject(AdminSearchService);
  };

  beforeEach(() => sessionStorage.removeItem(ADMIN_SEARCH_RECENT_KEY));
  afterEach(() => sessionStorage.removeItem(ADMIN_SEARCH_RECENT_KEY));

  it('remembers opened queries, newest first, without duplicates', () => {
    const service = create();
    service.remember('0501234567');
    service.remember('محمد أحمد');
    service.remember('0501234567');
    expect(service.recent()).toEqual(['0501234567', 'محمد أحمد']);
    expect(JSON.parse(sessionStorage.getItem(ADMIN_SEARCH_RECENT_KEY)!)).toEqual(['0501234567', 'محمد أحمد']);
  });

  it('forgets the recent searches and the last query on logout', () => {
    const service = create();
    service.remember('0501234567');
    service.lastQuery.set('محمد');

    loggingOut.next();

    expect(service.recent()).toEqual([]);
    expect(service.lastQuery()).toBe('');
    expect(sessionStorage.getItem(ADMIN_SEARCH_RECENT_KEY)).toBeNull();
  });

  it('keeps the recent searches while the admin stays signed in', () => {
    sessionStorage.setItem(ADMIN_SEARCH_RECENT_KEY, JSON.stringify(['0501234567']));
    const service = create();
    expect(service.recent()).toEqual(['0501234567']);
  });
});
