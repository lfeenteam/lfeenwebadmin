import { ComponentFixture, TestBed, fakeAsync, tick } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TablerIconsModule } from 'angular-tabler-icons';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';

import { BuildFilterOption, TabsFilterComponent } from './tabs-filter.component';

describe('TabsFilterComponent', () => {
  let component: TabsFilterComponent;
  let fixture: ComponentFixture<TabsFilterComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [TabsFilterComponent, TranslateModule.forRoot(), TablerIconsModule.pick({})],
      providers: [provideNoopAnimations(), provideHttpClient(), provideHttpClientTesting()],
    })
    .compileComponents();

    fixture = TestBed.createComponent(TabsFilterComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  // BUG-3918: a search inside a filter menu that matches nothing says "no results".
  describe('filter menu search (BUG-3918)', () => {
    const local: BuildFilterOption = {
      id: 'city',
      labelKey: 'all cities',
      items: [
        { value: 'all', labelKey: 'all cities' },
        { value: 'riyadh', labelKey: 'Riyadh' },
        { value: 'jeddah', labelKey: 'Jeddah' },
      ],
    };
    const property = (names: string[]): BuildFilterOption => ({
      id: 'property',
      labelKey: 'all buildings',
      items: [{ value: 'all', labelKey: 'all buildings' }, ...names.map((n, i) => ({ value: String(i + 1), labelKey: n }))],
    });

    it('still narrows a local menu by the typed term', () => {
      component.onFilterSearchInput(local, 'jed');
      expect(component.getFilteredItems(local).map(i => i.value)).toEqual(['all', 'jeddah']);
      expect(component.showNoFilterResults(local)).toBeFalse();
    });

    it('shows "no results" on a local menu when nothing matches', () => {
      component.onFilterSearchInput(local, 'Gulf House');
      expect(component.showNoFilterResults(local)).toBeTrue();
    });

    it('shows no "no results" without a term', () => {
      expect(component.showNoFilterResults(local)).toBeFalse();
      component.onFilterSearchInput(local, '   ');
      expect(component.showNoFilterResults(local)).toBeFalse();
    });

    it('emits the term (debounced) for a server-searched menu instead of filtering locally', fakeAsync(() => {
      component.serverSearchFilterIds = ['property'];
      const emitted: { filterId: string; term: string }[] = [];
      component.filterSearchChange.subscribe(e => emitted.push(e));
      const filter = property(['Elite houses', 'Star houses']);

      component.onFilterSearchInput(filter, ' Gulf House ');
      expect(component.getFilteredItems(filter).length).toBe(3);
      expect(emitted).toEqual([]);
      tick(300);
      expect(emitted).toEqual([{ filterId: 'property', term: 'Gulf House' }]);
    }));

    it('shows "searching" (not "no results") while a server search is loading', () => {
      component.serverSearchFilterIds = ['property'];
      const filter = property([]);
      component.onFilterSearchInput(filter, 'Gulf House');

      component.loadingFilterIds = ['property'];
      expect(component.isFilterLoading(filter)).toBeTrue();
      expect(component.showNoFilterResults(filter)).toBeFalse();

      component.loadingFilterIds = [];
      expect(component.isFilterLoading(filter)).toBeFalse();
      expect(component.showNoFilterResults(filter)).toBeTrue();
    });

    it('ignores loadingFilterIds for a menu that is not server-searched', () => {
      component.loadingFilterIds = ['city'];
      expect(component.isFilterLoading(local)).toBeFalse();
    });

    it('clears a server-searched menu term after a pick so it reopens with the full list', fakeAsync(() => {
      component.serverSearchFilterIds = ['property'];
      const emitted: { filterId: string; term: string }[] = [];
      component.filterSearchChange.subscribe(e => emitted.push(e));
      const filter = property(['Gulf House']);

      component.onFilterSearchInput(filter, 'Gulf');
      tick(300);
      component.selectFilterOption('property', '1');
      expect(component.filterSearchTerms['property']).toBe('');
      tick(300);
      expect(emitted).toEqual([
        { filterId: 'property', term: 'Gulf' },
        { filterId: 'property', term: '' },
      ]);
    }));

    it('keeps a local menu term after a pick (unchanged behaviour)', () => {
      component.onFilterSearchInput(local, 'jed');
      component.selectFilterOption('city', 'jeddah');
      expect(component.filterSearchTerms['city']).toBe('jed');
    });

    it('renders the "no results" line in the open menu', () => {
      component.filterOptions = [local];
      fixture.detectChanges();
      const pill = fixture.nativeElement.querySelector('.filter-dropdowns .filter-pill') as HTMLButtonElement;
      pill.click();
      fixture.detectChanges();
      component.onFilterSearchInput(local, 'Gulf House');
      fixture.detectChanges();
      const state = document.querySelector('.d3-builds-filter-menu .filter-menu-state');
      expect(state?.textContent?.trim()).toBe('d3.emptyState.noResults.title');
    });
  });
});
