import { TestBed } from '@angular/core/testing';
import { HTTP_INTERCEPTORS, HttpClient, provideHttpClient, withInterceptorsFromDi } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { CrossTabPublishInterceptor, crossTabEntityFor, crossTabMessageFor } from './cross-tab-publish.interceptor';
import { CrossTabSyncService } from '../services/cross-tab-sync.service';

const API = 'https://api.test';

describe('TAS-3308 — CrossTabPublishInterceptor', () => {
  it('maps the approval pages\' changes to their entity, never a read', () => {
    expect(crossTabEntityFor('PATCH', `${API}/api/tickets/5/status`)).toBe('complaints');
    expect(crossTabEntityFor('PATCH', `${API}/api/client-tickets/5/status`)).toBe('complaints');
    expect(crossTabEntityFor('PATCH', `${API}/api/complaints/5/assign`)).toBe('complaints');
    expect(crossTabEntityFor('POST', `${API}/api/wallet/adjustments/9/approve`)).toBe('wallet');
    expect(crossTabEntityFor('POST', `${API}/api/admin/demo-accounts/activation-requests/1/status`)).toBe('activation-requests');
    expect(crossTabEntityFor('POST', `${API}/api/accounts/abc/profile-changes/branding/review`)).toBe('profile-changes');
    expect(crossTabEntityFor('PUT', `${API}/api/roles/7/permissions`)).toBe('roles');
    expect(crossTabEntityFor('DELETE', `${API}/api/roles/7`)).toBe('roles');

    expect(crossTabEntityFor('GET', `${API}/api/wallet/pending`)).toBeNull();
    expect(crossTabEntityFor('POST', `${API}/api/ticketsx`)).toBeNull();
    expect(crossTabEntityFor('POST', `${API}/api/units/1/approve`)).toBeNull();
  });

  it('a profile-changes review carries the account id; other entities send none', () => {
    expect(crossTabMessageFor('POST', `${API}/api/accounts/ACC%201/profile-changes/bank/review`))
      .toEqual({ entity: 'profile-changes', action: 'POST', id: 'ACC 1' });
    expect(crossTabMessageFor('POST', `${API}/api/wallet/adjustments/9/approve`))
      .toEqual({ entity: 'wallet', action: 'POST' });
    expect(crossTabMessageFor('GET', `${API}/api/accounts/ACC/profile-changes`)).toBeNull();
  });

  describe('with HttpClient', () => {
    let http: HttpClient;
    let backend: HttpTestingController;
    let publish: jasmine.Spy;

    beforeEach(() => {
      publish = jasmine.createSpy('publish');
      TestBed.configureTestingModule({
        providers: [
          provideHttpClient(withInterceptorsFromDi()),
          provideHttpClientTesting(),
          { provide: HTTP_INTERCEPTORS, useClass: CrossTabPublishInterceptor, multi: true },
          { provide: CrossTabSyncService, useValue: { publish } },
        ],
      });
      http = TestBed.inject(HttpClient);
      backend = TestBed.inject(HttpTestingController);
    });

    afterEach(() => backend.verify());

    it('publishes after a successful change', () => {
      http.post(`${API}/api/wallet/adjustments/9/approve`, {}).subscribe();
      expect(publish).not.toHaveBeenCalled();
      backend.expectOne(`${API}/api/wallet/adjustments/9/approve`).flush({});
      expect(publish).toHaveBeenCalledOnceWith({ entity: 'wallet', action: 'POST' });
    });

    it('nothing for a failed change (409 included) or a read', () => {
      http.post(`${API}/api/wallet/adjustments/9/approve`, {}).subscribe({ error: () => {} });
      backend.expectOne(`${API}/api/wallet/adjustments/9/approve`).flush(
        { errorCode: 'STALE_STATE' },
        { status: 409, statusText: 'Conflict' }
      );
      http.get(`${API}/api/wallet/pending`).subscribe();
      backend.expectOne(`${API}/api/wallet/pending`).flush([]);
      expect(publish).not.toHaveBeenCalled();
    });
  });
});
