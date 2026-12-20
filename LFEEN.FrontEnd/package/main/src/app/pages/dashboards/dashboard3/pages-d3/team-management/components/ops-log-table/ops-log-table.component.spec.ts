import { ComponentFixture, TestBed } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { OpsLogTableComponent } from './ops-log-table.component';

describe('OpsLogTableComponent pager', () => {
  let fixture: ComponentFixture<OpsLogTableComponent>;

  const pager = (current: number, total: number): string[] => {
    fixture.componentInstance.currentPage = current;
    fixture.componentInstance.totalPages = total;
    fixture.detectChanges();
    return Array.from(
      fixture.nativeElement.querySelectorAll('.pagination-controls .page-number-btn, .pagination-controls .page-ellipsis') as NodeListOf<HTMLElement>
    ).map(el => el.textContent!.trim());
  };

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [OpsLogTableComponent, NoopAnimationsModule, TranslateModule.forRoot(), TablerIconsModule.pick({})]
    });
    fixture = TestBed.createComponent(OpsLogTableComponent);
  });

  it('always shows the first and last pages, with "..." for the gaps', () => {
    expect(pager(8, 121)).toEqual(['1', '2', '3', '...', '8', '...', '119', '120', '121']);
    expect(pager(1, 121)).toEqual(['1', '2', '3', '4', '...', '119', '120', '121']);
    expect(pager(121, 121)).toEqual(['1', '2', '3', '...', '118', '119', '120', '121']);
  });

  it('lists every page when there are few', () => {
    expect(pager(2, 5)).toEqual(['1', '2', '3', '4', '5']);
  });

  it('marks the current page and emits the clicked one', () => {
    pager(8, 121);
    const emitted: number[] = [];
    fixture.componentInstance.pageChange.subscribe(p => emitted.push(p));
    const buttons = fixture.nativeElement.querySelectorAll('.page-number-btn') as NodeListOf<HTMLButtonElement>;
    const active = Array.from(buttons).find(b => b.classList.contains('active'))!;
    expect(active.textContent!.trim()).toBe('8');
    expect(active.getAttribute('aria-current')).toBe('page');
    Array.from(buttons).find(b => b.textContent!.trim() === '121')!.click();
    expect(emitted).toEqual([121]);
  });
});
