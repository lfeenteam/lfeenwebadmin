import { TestBed } from '@angular/core/testing';
import { MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { TranslateModule } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { NEVER, of } from 'rxjs';
import { SubscriptionsService } from '../../../services/subscriptions.service';
import { SERVICE_FORM_LIMITS, ServiceFormDialogComponent } from './service-form-dialog.component';

/** BUG-4037: SubscriptionService.LogoUrl is nvarchar(500); a longer URL used to fail with a 500. */
describe('ServiceFormDialogComponent — logo URL length (BUG-4037)', () => {
  let service: jasmine.SpyObj<SubscriptionsService>;
  let component: ServiceFormDialogComponent;
  const url = (len: number) => {
    const base = 'https://cdn.example.com/logo.png?sig=';
    return base + 'a'.repeat(len - base.length);
  };

  beforeEach(() => {
    service = jasmine.createSpyObj<SubscriptionsService>('SubscriptionsService', ['createCatalogItem', 'updateCatalogItem']);
    service.createCatalogItem.and.returnValue(of({} as any));
    TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot()],
      providers: [
        { provide: MatDialogRef, useValue: jasmine.createSpyObj('MatDialogRef', { close: undefined, backdropClick: NEVER, keydownEvents: NEVER }) },
        { provide: MAT_DIALOG_DATA, useValue: { mode: 'create' } },
        { provide: SubscriptionsService, useValue: service },
        { provide: ToastrService, useValue: jasmine.createSpyObj('ToastrService', ['warning']) },
      ],
    });
    component = TestBed.runInInjectionContext(
      () => new ServiceFormDialogComponent(TestBed.inject(MatDialogRef) as any, TestBed.inject(MAT_DIALOG_DATA)),
    );
    component.key = 'myService';
    component.nameAr = 'خدمة';
    component.nameEn = 'Service';
    component.category = 'Other'; // required on create (BUG-4347)
    // A complete billing setup, so only the logo decides whether the form can be sent.
    component.billing = { ...component.billing, billingModel: 'Free' };
  });

  it('uses the database column size', () => {
    expect(SERVICE_FORM_LIMITS.logoMax).toBe(500);
  });

  it('accepts an empty logo and a URL of exactly 500 characters', () => {
    component.logoUrl = '';
    expect(component.logoErrorKey).toBeNull();
    component.logoUrl = url(500);
    expect(component.logoUrl.length).toBe(500);
    expect(component.logoErrorKey).toBeNull();
    expect(component.canSubmit).toBeTrue();
  });

  it('rejects a 501-character URL with the length message and does not send it', () => {
    component.logoUrl = url(501);
    expect(component.logoErrorKey).toBe('d3.serviceForm.errors.logoTooLong');
    expect(component.logoError).toBeTrue();
    expect(component.canSubmit).toBeFalse();
    expect(component.checks.find(c => c.labelKey === 'd3.serviceForm.layout.checkLogo')!.ok).toBeFalse();
    component.submit();
    expect(service.createCatalogItem).not.toHaveBeenCalled();
  });

  it('keeps the existing http(s) rule for a short URL', () => {
    component.logoUrl = 'ftp://example.com/logo.png';
    expect(component.logoErrorKey).toBe('d3.serviceForm.errors.logo');
  });
});
