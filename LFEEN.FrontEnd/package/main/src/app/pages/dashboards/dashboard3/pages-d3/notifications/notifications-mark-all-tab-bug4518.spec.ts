import { Component, Input, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { ActivatedRoute, Params, Router, convertToParamMap } from '@angular/router';
import { BehaviorSubject, map } from 'rxjs';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { CoreService } from 'src/app/services/core.service';
import { AdminNotificationsStore } from '../../services/admin-notifications-store.service';
import { AdminNotificationsService } from '../../services/admin-notifications.service';
import { NotificationNavigator } from '../../services/notification-navigator.service';
import { NotificationsComponent } from './notifications.component';
import { typesOf } from './notification-presentation';

/**
 * BUG-4518: «تعليم الكل كمقروء» inside a tab (e.g. «المراجعات») marks that tab's notifications only;
 * under «الكل» it still marks everything, with the same request as before.
 */

@Component({ selector: 'i-tabler', standalone: true, template: '' })
class IconStub {
  @Input() name = '';
}

describe('BUG-4518 – Notifications page: «تعليم الكل كمقروء» follows the open tab', () => {
  let fixture: ComponentFixture<NotificationsComponent>;
  let store: { markAllAsRead: jasmine.Spy } & Record<string, unknown>;

  function create(params: Params = {}) {
    store = {
      items: signal([]), categoryItems: signal([]),
      unreadCount: signal(38), markingAll: signal(false), forbidden: signal(false),
      initialized: signal(true), loading: signal(false), loadingMore: signal(false),
      listError: signal(false), loadMoreError: signal(false), hasMore: signal(false),
      categoryLoading: signal(false), categoryLoadingMore: signal(false),
      categoryListError: signal(false), categoryLoadMoreError: signal(false), categoryHasMore: signal(false),
      refresh: jasmine.createSpy('refresh'),
      restoreFirstPages: jasmine.createSpy('restoreFirstPages'),
      setCategoryTypes: jasmine.createSpy('setCategoryTypes'),
      loadMore: jasmine.createSpy('loadMore').and.resolveTo(true),
      loadMoreCategory: jasmine.createSpy('loadMoreCategory').and.resolveTo(true),
      markAllAsRead: jasmine.createSpy('markAllAsRead').and.resolveTo(true),
      delete: jasmine.createSpy('delete'),
    };
    const query$ = new BehaviorSubject<Params>(params);
    TestBed.configureTestingModule({
      imports: [NotificationsComponent, TranslateModule.forRoot(), NoopAnimationsModule],
      providers: [
        { provide: AdminNotificationsStore, useValue: store },
        { provide: Router, useValue: { navigate: jasmine.createSpy('navigate').and.resolveTo(true) } },
        {
          provide: ActivatedRoute,
          useValue: {
            get snapshot() { return { queryParamMap: convertToParamMap(query$.value) }; },
            queryParamMap: query$.pipe(map(p => convertToParamMap(p))),
          },
        },
        { provide: NotificationNavigator, useValue: { openingId: signal(null), open: jasmine.createSpy(), openInNewTab: jasmine.createSpy(), hasDestination: () => false } },
        { provide: CoreService, useValue: { getOptionsSignal: () => signal({ language: 'ar' }) } },
        { provide: ToastrService, useValue: jasmine.createSpyObj('ToastrService', ['error']) },
      ],
    });
    TestBed.overrideComponent(NotificationsComponent, { remove: { imports: [TablerIconsModule] }, add: { imports: [IconStub] } });
    fixture = TestBed.createComponent(NotificationsComponent);
    fixture.detectChanges();
  }

  const markAllButton = () => fixture.nativeElement.querySelector('.mark-all-btn') as HTMLButtonElement;
  const tab = (i: number) => (fixture.nativeElement.querySelectorAll('.tab-btn') as NodeListOf<HTMLButtonElement>)[i];

  afterEach(() => fixture?.destroy());

  it('«الكل»: marks everything, with no types (as before)', () => {
    create();
    markAllButton().click();
    expect(store.markAllAsRead).toHaveBeenCalledOnceWith(undefined);
  });

  it('«المراجعات» opened from ?tab=reviews: sends only the reviews types', () => {
    create({ tab: 'reviews' });
    markAllButton().click();
    expect(store.markAllAsRead).toHaveBeenCalledOnceWith(typesOf('reviews'));
  });

  it('switching tabs by click: each press sends the tab shown at that moment', () => {
    create();
    tab(1).click(); // «الشكاوى»
    fixture.detectChanges();
    markAllButton().click();
    tab(0).click(); // back to «الكل»
    fixture.detectChanges();
    markAllButton().click();
    expect(store.markAllAsRead.calls.allArgs()).toEqual([[typesOf('complaints')], [undefined]]);
  });
});

describe('BUG-4518 – AdminNotificationsService.markAllAsRead', () => {
  let http: HttpTestingController;
  let service: AdminNotificationsService;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    http = TestBed.inject(HttpTestingController);
    service = TestBed.inject(AdminNotificationsService);
  });

  afterEach(() => http.verify());

  it('no types: PATCH read-all with an empty body and no query, exactly as before', () => {
    service.markAllAsRead().subscribe();
    const req = http.expectOne(r => r.url.endsWith('/api/notifications/read-all'));
    expect(req.request.method).toBe('PATCH');
    expect(req.request.body).toEqual({});
    expect(req.request.params.keys()).toEqual([]);
    req.flush({ success: true, message: '' });
  });

  it('types: sent as repeated ?types= like GET', () => {
    service.markAllAsRead(['PropertyReviewRequested', 'UnitReviewRequested']).subscribe();
    const req = http.expectOne(r => r.url.endsWith('/api/notifications/read-all'));
    expect(req.request.params.getAll('types')).toEqual(['PropertyReviewRequested', 'UnitReviewRequested']);
    expect(req.request.urlWithParams).toContain('types=PropertyReviewRequested&types=UnitReviewRequested');
    req.flush({ success: true, message: '' });
  });
});
