import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { IconAlertCircle, IconHomeOff, IconLock } from 'angular-tabler-icons/icons';
import { UnitLoadStateComponent } from './unit-load-state.component';
import { LoadFailure } from 'src/app/pages/dashboards/dashboard3/utils/api-error.util';

// BUG-3836: the unit-review pages show "no permission" for a 403 — no "check your connection", no retry.
describe('UnitLoadStateComponent (BUG-3836)', () => {
  let fixture: ComponentFixture<UnitLoadStateComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [
        UnitLoadStateComponent,
        TranslateModule.forRoot(),
        TablerIconsModule.pick({ IconAlertCircle, IconHomeOff, IconLock }),
      ],
      providers: [provideRouter([])],
    }).compileComponents();
    fixture = TestBed.createComponent(UnitLoadStateComponent);
  });

  const render = (state: LoadFailure) => {
    fixture.componentRef.setInput('state', state);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  };
  const buttons = (el: HTMLElement) => Array.from(el.querySelectorAll('button')).map(b => b.textContent?.trim());

  it('forbidden: shows the shared no-permission copy and only "back to units"', () => {
    const el = render('forbidden');
    expect(el.textContent).toContain('d3.state.forbidden');
    expect(el.textContent).toContain('d3.state.forbiddenDesc');
    expect(el.textContent).not.toContain('d3.unitReview.loadState.errorDescription');
    expect(buttons(el)).toEqual(['d3.unitReview.loadState.backToUnits']);
  });

  it('error: unchanged — the connection copy with a retry', () => {
    const el = render('error');
    expect(el.textContent).toContain('d3.unitReview.loadState.errorDescription');
    expect(buttons(el)).toContain('d3.unitReview.loadState.retry');
  });

  it('notFound: unchanged', () => {
    const el = render('notFound');
    expect(el.textContent).toContain('d3.unitReview.loadState.notFoundTitle');
    expect(buttons(el)).not.toContain('d3.unitReview.loadState.retry');
  });
});
