import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { NEVER, of } from 'rxjs';
import { AccountProfileChangesService } from '../../../services/account-profile-changes.service';
import { LoginService } from '../../../services/login/login.service';
import { CrossTabSyncService, CrossTabWatch, crossTabMatchesId } from 'src/app/services/cross-tab-sync.service';
import { ProfileChangeReviewComponent } from './profile-change-review.component';

/**
 * TAS-3308 (Noor's retest on REL-0980): the account's profile-changes details page did not
 * refresh when its changes were reviewed in another tab. It now reloads — only for this account.
 */
describe('TAS-3308 — profile-change review refreshes after a review in another tab', () => {
  let fixture: ComponentFixture<ProfileChangeReviewComponent>;
  let service: { getProfile: jasmine.Spy };
  let watched: CrossTabWatch;

  beforeEach(() => {
    service = { getProfile: jasmine.createSpy('getProfile').and.returnValue(NEVER) };
    TestBed.configureTestingModule({
      imports: [ProfileChangeReviewComponent, TranslateModule.forRoot()],
      providers: [
        provideRouter([]),
        { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap({ accountId: 'ACC-1' })) } },
        { provide: AccountProfileChangesService, useValue: service },
        { provide: LoginService, useValue: { permissions: signal<string[]>(['accounts.review']) } },
        { provide: MatDialog, useValue: { open: jasmine.createSpy('open') } },
        { provide: ToastrService, useValue: jasmine.createSpyObj('ToastrService', ['success', 'error', 'warning']) },
        { provide: CrossTabSyncService, useValue: { watch: (o: CrossTabWatch) => (watched = o) } },
      ],
    });
    // Only the component's logic is under test: no template, so no icon set is needed.
    TestBed.overrideComponent(ProfileChangeReviewComponent, { set: { imports: [], template: '' } });
    fixture = TestBed.createComponent(ProfileChangeReviewComponent);
    fixture.detectChanges();
  });

  it('watches profile changes of this account only', () => {
    expect(watched.entities).toEqual(['profile-changes']);
    expect(watched.id!()).toBe('ACC-1');
    // The filter the service applies with that id:
    expect(crossTabMatchesId({ entity: 'profile-changes', action: 'POST', id: 'acc-1' }, 'ACC-1')).toBeTrue();
    expect(crossTabMatchesId({ entity: 'profile-changes', action: 'POST', id: 'ACC-2' }, 'ACC-1')).toBeFalse();
    expect(crossTabMatchesId({ entity: 'profile-changes', action: 'POST' }, 'ACC-1')).toBeTrue();
  });

  it('reload fetches the account again', () => {
    expect(service.getProfile).toHaveBeenCalledTimes(1);
    watched.reload();
    expect(service.getProfile).toHaveBeenCalledTimes(2);
    expect(service.getProfile).toHaveBeenCalledWith('ACC-1');
  });

  it('asks instead of reloading while a rejection reason is open or typed, or a decision runs', () => {
    const c = fixture.componentInstance;
    expect(watched.hasUnsavedChanges!()).toBeFalse();

    c.rejecting = 'Branding' as any;
    expect(watched.hasUnsavedChanges!()).toBeTrue();
    c.rejecting = null;

    c.reasons['Bank'] = 'سبب';
    expect(watched.hasUnsavedChanges!()).toBeTrue();
    c.reasons['Bank'] = '   ';
    expect(watched.hasUnsavedChanges!()).toBeFalse();

    c.submitting = 'CommercialRegister' as any;
    expect(watched.hasUnsavedChanges!()).toBeTrue();
  });
});
