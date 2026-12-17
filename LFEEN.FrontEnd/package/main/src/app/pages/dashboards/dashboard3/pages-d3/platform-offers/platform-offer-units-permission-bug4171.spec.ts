import { signal } from '@angular/core';
import { Subject, of } from 'rxjs';
import { PlatformOfferFormComponent } from './platform-offer-form.component';
import { PagedListState } from '../../utils/paged-list-state';

/**
 * BUG-4171: the offer form's unit picker searches GET units (Units.View), which
 * PlatformOffers.Create/Update don't imply. Without Units.View the search must not be
 * sent (it only answers 403 and left the list silently empty).
 * The picker logic runs against a minimal stand-in for the component.
 */
describe('Platform offer form — unit picker needs Units.View (BUG-4171)', () => {
  const proto = PlatformOfferFormComponent.prototype as any;

  function ctx(canList: boolean) {
    const searchPublishedUnits = jasmine
      .createSpy('searchPublishedUnits')
      .and.returnValue(of({ items: [{ id: 7, name: 'شاليه 7', propertyId: 1 }], totalCount: 1, hasMore: false }));
    const c: any = {
      canListUnits: signal(canList),
      unitSearch$: new Subject<string>(),
      unitLoad$: new Subject<{ search: string; page: number }>(),
      unitPaging: new PagedListState(),
      bookingService: { searchPublishedUnits },
      unitResults: signal<any[]>([]),
      unitTotal: signal(0),
      unitHasMore: signal(false),
      unitsLoading: signal(false),
      unitsFailed: signal(false),
      unitLabels: new Map<number, string>(),
      searchPublishedUnits,
    };
    proto.initUnitPicker.call(c);
    return c;
  }

  it('does not search units without Units.View (no 403, no error state)', () => {
    const c = ctx(false);
    c.unitLoad$.next({ search: 'x', page: 2 });
    expect(c.searchPublishedUnits).not.toHaveBeenCalled();
    expect(c.unitsFailed()).toBeFalse();
    expect(c.unitsLoading()).toBeFalse();
  });

  it('still loads the first page of units with Units.View', () => {
    const c = ctx(true);
    expect(c.searchPublishedUnits).toHaveBeenCalledWith({ search: '', page: 1 });
    expect(c.unitResults().map((u: any) => u.id)).toEqual([7]);
    expect(c.unitLabels.get(7)).toBe('شاليه 7');
  });
});
