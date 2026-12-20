import { Component, Input, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { CoreService } from 'src/app/services/core.service';
import { AdminNotificationsStore } from '../../services/admin-notifications-store.service';
import { NotificationNavigator } from '../../services/notification-navigator.service';
import { NotificationsComponent } from './notifications.component';

/**
 * BUG-4526: the notification category bar looked like tabs but only the "active" class
 * marked the selected one, so a screen reader read «الكل، زر» with no selected state.
 * It is now a tablist (role=tab + aria-selected) like the other dashboard tab bars.
 */

@Component({ selector: 'i-tabler', standalone: true, template: '' })
class IconStub {
  @Input() name = '';
}

describe('BUG-4526 – Notifications: category tabs expose the selected one', () => {
  let fixture: ComponentFixture<NotificationsComponent>;
  let store: ReturnType<typeof makeStore>;

  function makeStore() {
    return {
      items: signal([]), categoryItems: signal([]),
      unreadCount: signal(0), markingAll: signal(false), forbidden: signal(false),
      initialized: signal(true), loading: signal(false), loadingMore: signal(false),
      listError: signal(false), loadMoreError: signal(false), hasMore: signal(false),
      categoryLoading: signal(false), categoryLoadingMore: signal(false),
      categoryListError: signal(false), categoryLoadMoreError: signal(false), categoryHasMore: signal(false),
      refresh: jasmine.createSpy('refresh'),
      setCategoryTypes: jasmine.createSpy('setCategoryTypes'),
      loadMore: jasmine.createSpy('loadMore'), loadMoreCategory: jasmine.createSpy('loadMoreCategory'),
      markAllAsRead: jasmine.createSpy('markAllAsRead'), delete: jasmine.createSpy('delete'),
    };
  }

  const tablist = () => fixture.nativeElement.querySelector('.tabs') as HTMLElement;
  const tabs = () => Array.from(fixture.nativeElement.querySelectorAll('.tab-btn')) as HTMLButtonElement[];
  const selected = () => tabs().filter(t => t.getAttribute('aria-selected') === 'true').map(t => t.textContent!.trim());

  beforeEach(() => {
    store = makeStore();
    TestBed.configureTestingModule({
      imports: [NotificationsComponent, TranslateModule.forRoot(), NoopAnimationsModule],
      providers: [
        provideRouter([]), // the tab is mirrored into ?tab= (BUG-4517)
        { provide: AdminNotificationsStore, useValue: store },
        { provide: NotificationNavigator, useValue: { openingId: signal(null), open: jasmine.createSpy(), openInNewTab: jasmine.createSpy(), hasDestination: () => false } },
        { provide: CoreService, useValue: { getOptionsSignal: () => signal({ language: 'ar' }) } },
        { provide: ToastrService, useValue: jasmine.createSpyObj('ToastrService', ['error']) },
      ],
    });
    TestBed.overrideComponent(NotificationsComponent, { remove: { imports: [TablerIconsModule] }, add: { imports: [IconStub] } });

    const translate = TestBed.inject(TranslateService);
    translate.setTranslation('ar', {
      d3: { notifications: {
        tabsLabel: 'تصنيفات الإشعارات',
        tabs: { all: 'الكل', complaints: 'الشكاوى', reviews: 'المراجعات', inquiries: 'الاستفسارات', finance: 'المالية', system: 'النظام' },
      } },
    });
    translate.use('ar');

    fixture = TestBed.createComponent(NotificationsComponent);
    // In the document so focus() and the roving directive's visibility check work.
    document.body.appendChild(fixture.nativeElement);
    fixture.detectChanges();
  });

  afterEach(() => {
    fixture.destroy();
    fixture.nativeElement.remove();
  });

  it('the bar is a labelled tablist and every category is a tab', () => {
    expect(tablist().getAttribute('role')).toBe('tablist');
    expect(tablist().getAttribute('aria-label')).toBe('تصنيفات الإشعارات');
    expect(tabs().length).toBe(6);
    expect(tabs().every(t => t.getAttribute('role') === 'tab')).toBeTrue();
  });

  it('on open only «الكل» is selected; the others say aria-selected="false"', () => {
    expect(selected()).toEqual(['الكل']);
    expect(tabs().slice(1).every(t => t.getAttribute('aria-selected') === 'false')).toBeTrue();
  });

  it('clicking a category moves aria-selected and the active class together, and still loads it', () => {
    tabs()[1].click(); // الشكاوى
    fixture.detectChanges();

    expect(selected()).toEqual(['الشكاوى']);
    expect(tabs()[1].classList).toContain('active');
    expect(tabs()[0].classList).not.toContain('active');
    expect(store.setCategoryTypes).toHaveBeenCalledTimes(1);
  });

  it('keyboard: one Tab stop on the selected tab; arrows move focus without loading another category', () => {
    expect(tabs().map(t => t.getAttribute('tabindex'))).toEqual(['0', '-1', '-1', '-1', '-1', '-1']);

    tabs()[0].focus();
    tabs()[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true }));
    fixture.detectChanges();

    expect(document.activeElement).toBe(tabs()[5]);
    expect(selected()).toEqual(['الكل']); // focus only — Enter/click selects
    expect(store.setCategoryTypes).not.toHaveBeenCalled();
  });
});
