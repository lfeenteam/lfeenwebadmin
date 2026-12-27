import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { MatDialog } from '@angular/material/dialog';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import * as TablerIcons from 'angular-tabler-icons/icons';
import { ToastrService } from 'ngx-toastr';
import { NEVER, Observable, of, throwError } from 'rxjs';

import { PlatformSettingsComponent } from './platform-settings.component';
import { PlatformSettingsService } from '../../services/platform-settings.service';
import { LoginService } from '../../services/login/login.service';
import { PlatformGeneralSettings } from '../../interfaces/platform-settings.model';

const SAVED: PlatformGeneralSettings = {
  platformName: 'Lfeen',
  platformUrl: 'https://lfeen.com',
  supportEmail: 'support@lfeen.com',
  timeZone: 'Asia/Riyadh',
  updatedAt: '2026-12-17T06:00:00Z',
};
const LOCKED: PlatformGeneralSettings = {
  ...SAVED,
  isTimeZoneReadOnly: true,
  isPlatformUrlReadOnly: true,
  isSupportEmailReadOnly: true,
};

/**
 * BUG-4131: time zone, platform URL and support email are fixed platform-wide. When the API says
 * so (is*ReadOnly), the page shows them read-only with a note and sends them back unchanged; the
 * platform name stays editable. Without the flags (older API) nothing changes.
 */
describe('BUG-4131 — platform settings: fixed fields', () => {
  let fixture: ComponentFixture<PlatformSettingsComponent>;
  let updateGeneral: jasmine.Spy;

  function setup(general: PlatformGeneralSettings, update: Observable<unknown> = NEVER) {
    updateGeneral = jasmine.createSpy('updateGeneral').and.returnValue(update);
    TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot(), TablerIconsModule.pick(TablerIcons)],
      providers: [
        provideNoopAnimations(),
        provideRouter([]),
        { provide: MatDialog, useValue: { open: jasmine.createSpy('open') } },
        { provide: ToastrService, useValue: jasmine.createSpyObj('ToastrService', ['success', 'error', 'warning', 'info']) },
        { provide: LoginService, useValue: { permissions: () => ['settings.manage'] } },
        {
          provide: PlatformSettingsService,
          useValue: {
            getGeneral: () => of(general),
            getPlatformNotifications: () => of([]),
            getReviewReward: () => throwError(() => new HttpErrorResponse({ status: 403 })),
            updateGeneral,
          },
        },
      ],
    });
    fixture = TestBed.createComponent(PlatformSettingsComponent);
    fixture.detectChanges();
  }

  const field = (id: string) => fixture.nativeElement.querySelector(`#${id}`) as HTMLInputElement | HTMLSelectElement;
  const lockNote = () =>
    Array.from(fixture.nativeElement.querySelectorAll('.defaults-note') as NodeListOf<HTMLElement>)
      .find(p => p.textContent?.includes('d3.settings.sysInfo.lockedNote'));
  const clickSave = () => {
    (fixture.nativeElement.querySelector('.save-btn') as HTMLButtonElement).click();
    fixture.detectChanges();
  };

  afterEach(() => fixture.destroy());

  describe('API marks the fields read-only', () => {
    beforeEach(async () => {
      setup(LOCKED);
      await fixture.whenStable();
      fixture.detectChanges();
    });

    it('URL, email and time zone are disabled; the name is editable; the lock note shows', () => {
      expect(field('platformUrl').disabled).toBeTrue();
      expect(field('supportEmail').disabled).toBeTrue();
      expect(field('timeZone').disabled).toBeTrue();
      expect(field('platformName').disabled).toBeFalse();
      expect(lockNote()).withContext('lock note').toBeTruthy();
    });

    it('Save sends the name change and the fixed values exactly as the server sent them', () => {
      const c = fixture.componentInstance;
      c.form = { ...c.form, platformName: '  Lfeen Hospitality  ', timeZone: 'Africa/Cairo', supportEmail: 'x@y.z' };
      clickSave();
      expect(updateGeneral).toHaveBeenCalledOnceWith({
        platformName: 'Lfeen Hospitality',
        platformUrl: 'https://lfeen.com',
        supportEmail: 'support@lfeen.com',
        timeZone: 'Asia/Riyadh',
        // TAS-3308: the version the form was loaded with.
        expectedUpdatedAt: '2026-12-17T06:00:00Z',
      });
    });

    it('only a name change counts as unsaved', () => {
      const c = fixture.componentInstance;
      c.form = { ...c.form, timeZone: 'UTC' };
      expect(c.hasUnsavedChanges()).toBeFalse();
      c.form = { ...c.form, platformName: 'Other' };
      expect(c.hasUnsavedChanges()).toBeTrue();
    });

    it('an empty name is still refused locally', () => {
      fixture.componentInstance.form = { ...fixture.componentInstance.form, platformName: '' };
      clickSave();
      expect(updateGeneral).not.toHaveBeenCalled();
      expect(fixture.componentInstance.fieldErrors.platformName).toBeTruthy();
    });
  });

  it('a value the server refuses on a fixed field shows its message under that field', async () => {
    const refusal = new HttpErrorResponse({
      status: 400,
      error: { message: 'Validation failed', errors: [{ field: 'Request.TimeZone', message: 'التوقيت الزمني غير مدعوم' }] },
    });
    setup(LOCKED, throwError(() => refusal));
    await fixture.whenStable();
    fixture.detectChanges();
    clickSave();
    expect(fixture.nativeElement.querySelector('#timeZone-err')?.textContent).toContain('التوقيت الزمني غير مدعوم');
  });

  describe('older API without the flags (unchanged behaviour)', () => {
    beforeEach(async () => {
      setup(SAVED);
      await fixture.whenStable();
      fixture.detectChanges();
    });

    it('every field is editable and there is no lock note', () => {
      expect(field('platformUrl').disabled).toBeFalse();
      expect(field('supportEmail').disabled).toBeFalse();
      expect(field('timeZone').disabled).toBeFalse();
      expect(lockNote()).toBeUndefined();
    });

    it('a changed time zone is sent and a bad email is still refused locally', () => {
      const c = fixture.componentInstance;
      c.form = { ...c.form, supportEmail: 'not-an-email' };
      clickSave();
      expect(updateGeneral).not.toHaveBeenCalled();
      expect(c.fieldErrors.supportEmail).toBeTruthy();

      c.form = { ...c.form, supportEmail: 'support@lfeen.com', timeZone: 'UTC' };
      clickSave();
      expect(updateGeneral).toHaveBeenCalledOnceWith(jasmine.objectContaining({ timeZone: 'UTC' }));
    });
  });
});
