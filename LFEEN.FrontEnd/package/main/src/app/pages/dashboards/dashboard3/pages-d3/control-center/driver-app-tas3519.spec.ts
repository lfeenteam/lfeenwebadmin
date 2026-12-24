import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { MatDialog } from '@angular/material/dialog';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { BehaviorSubject, of } from 'rxjs';
import { LoginService } from '../../services/login/login.service';
import {
  API_APP, CONTROL_CENTER_APP_OPTIONS, ControlCenterSummary, SummaryPlatform,
} from './interfaces/control-center.model';
import { HEALTH_APPS } from './interfaces/ops-alerts.model';
import { ControlCenterService } from './services/control-center.service';
import { ControlCenterComponent } from './control-center.component';

/**
 * TAS-3519 (backend TAS-3515): the Driver app is the 4th app of the Control Center — releases,
 * maintenance, summary and app health — mobile only and never a theme target.
 */

const platform = (app: string, p: string, overrides: Partial<SummaryPlatform> = {}): SummaryPlatform => ({
  app: app as SummaryPlatform['app'], platform: p as SummaryPlatform['platform'], status: 'Running',
  maintenanceStartsAtUtc: null, maintenanceEndsAtUtc: null, latestVersion: null, minSupportedVersion: null,
  ...overrides,
});

const summary = (platforms: SummaryPlatform[]): ControlCenterSummary => ({
  platformsCount: platforms.length, underMaintenanceCount: 0, liveThemesCount: 0, scheduledThemesCount: 0,
  pendingReviewThemesCount: 0, lastUpdatedAtUtc: null, platforms,
});

describe('TAS-3519 – Driver app in the Control Center', () => {
  describe('app lists', () => {
    it('adds Driver last to the releases / maintenance picker, keeping the other three as they were', () => {
      expect(CONTROL_CENTER_APP_OPTIONS.map(o => o.value)).toEqual(['client', 'host', 'serviceapp', 'driver']);
      expect(CONTROL_CENTER_APP_OPTIONS[3].labelKey).toBe('d3.controlCenter.apps.Driver');
      expect(API_APP.driver).toBe('Driver');
    });

    it('adds a Driver card to app health', () => {
      expect(HEALTH_APPS.map(a => a.value)).toEqual(['client', 'host', 'service', 'driver']);
    });
  });

  describe('service URLs', () => {
    let service: ControlCenterService;
    let http: HttpTestingController;

    beforeEach(() => {
      TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
      service = TestBed.inject(ControlCenterService);
      http = TestBed.inject(HttpTestingController);
    });

    afterEach(() => http.verify());

    it('saves Driver maintenance on Android only', () => {
      service.saveMaintenance('driver', { target: 'Android', isEnabled: true, messageAr: 'صيانة', messageEn: '' }).subscribe();
      const req = http.expectOne(r => r.url.endsWith('/api/app-runtime/maintenance/driver'));
      expect(req.request.method).toBe('PUT');
      expect(req.request.body.target).toBe('Android');
      req.flush([]);
    });

    it('reads and saves Driver releases per platform', () => {
      service.getReleases('driver').subscribe();
      const list = http.expectOne(r => r.url.endsWith('/api/app-runtime/releases'));
      expect(list.request.params.get('app')).toBe('driver');
      list.flush([]);

      service.saveRelease('driver', 'ios', { latestVersion: '1.4.0', updatePolicy: 'Forced' }).subscribe();
      http.expectOne(r => r.url.endsWith('/api/app-runtime/releases/driver/ios')).flush({});
    });
  });

  describe('summary cards', () => {
    let component: ControlCenterComponent;

    beforeEach(() => {
      const service = jasmine.createSpyObj<ControlCenterService>('ControlCenterService', ['getSummary']);
      service.getSummary.and.returnValue(of(summary([])));
      TestBed.configureTestingModule({
        imports: [ControlCenterComponent, TranslateModule.forRoot()],
        providers: [
          { provide: ControlCenterService, useValue: service },
          { provide: MatDialog, useValue: {} },
          { provide: LoginService, useValue: { permissions: () => ['appruntime.view'], sidebar: () => [], isLoggedIn: () => true } },
          { provide: ActivatedRoute, useValue: { queryParamMap: new BehaviorSubject(convertToParamMap({})) } },
          { provide: Router, useValue: { navigate: () => Promise.resolve(true) } },
        ],
      });
      TestBed.overrideComponent(ControlCenterComponent, { set: { template: '', imports: [] } });
      component = TestBed.createComponent(ControlCenterComponent).componentInstance;
    });

    it('shows one card per app in a fixed order, Android before iOS, without Web', () => {
      component.summary = summary([
        platform('Driver', 'Ios'),
        platform('Client', 'Web'),
        platform('Driver', 'Android', { status: 'UnderMaintenance' }),
        platform('Client', 'Ios'),
        platform('Client', 'Android'),
        platform('Host', 'Android'),
        platform('Host', 'Ios'),
        platform('ServiceApp', 'Android'),
        platform('ServiceApp', 'Ios'),
      ]);

      const groups = component.appGroups;
      expect(groups.map(g => g.app)).toEqual(['Client', 'Host', 'ServiceApp', 'Driver']);
      expect(groups[0].platforms.map(p => p.platform)).toEqual(['Android', 'Ios']);
      expect(groups[3].platforms.map(p => `${p.platform}:${p.status}`)).toEqual(['Android:UnderMaintenance', 'Ios:Running']);
    });

    it('keeps working when the backend does not return Driver yet (no empty card)', () => {
      component.summary = summary([platform('Client', 'Android'), platform('Client', 'Ios')]);
      expect(component.appGroups.map(g => g.app)).toEqual(['Client']);
    });

    it('ignores an app the screen does not manage', () => {
      component.summary = summary([platform('Unknown', 'Android'), platform('Host', 'Android')]);
      expect(component.appGroups.map(g => g.app)).toEqual(['Host']);
    });

    it('labels the versions of a platform only when they are configured', () => {
      const translate = TestBed.inject(TranslateService);
      spyOn(translate, 'instant').and.callFake(((key: string, params?: { version: string }) =>
        `${key.split('.').pop()} ${params?.version}`) as TranslateService['instant']);

      expect(component.versionsLabel(platform('Driver', 'Android', { latestVersion: '1.4.0', minSupportedVersion: '1.2.0' })))
        .toBe('latest 1.4.0 · min 1.2.0');
      expect(component.versionsLabel(platform('Driver', 'Android', { latestVersion: '1.4.0' }))).toBe('latest 1.4.0');
      expect(component.versionsLabel(platform('Driver', 'Android'))).toBeNull();
    });
  });
});
