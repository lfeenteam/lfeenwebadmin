import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivePlatform } from './platform.service';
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

  describe('platform (TAS-3677)', () => {
    const request = (key: 'lfeen' | 'ride' | null) => {
      const service = create();
      TestBed.inject(ActivePlatform).key.set(key);
      service.search('رحلة').subscribe();
      const http = TestBed.inject(HttpTestingController);
      const req = http.expectOne(r => r.url.endsWith('/api/admin/search'));
      req.flush({ data: {} });
      return req.request.params;
    };

    it('platforms off: the request is exactly as before', () => {
      expect(request(null).has('platform')).toBeFalse();
    });

    it('inside Lfeen: still no platform param', () => {
      expect(request('lfeen').has('platform')).toBeFalse();
    });

    it('inside Lfeen Ride: asks for platform=ride', () => {
      expect(request('ride').get('platform')).toBe('ride');
    });
  });

  it('keeps the recent searches while the admin stays signed in', () => {
    sessionStorage.setItem(ADMIN_SEARCH_RECENT_KEY, JSON.stringify(['0501234567']));
    const service = create();
    expect(service.recent()).toEqual(['0501234567']);
  });
});
