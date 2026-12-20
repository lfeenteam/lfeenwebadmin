import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { Router, provideRouter } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { of } from 'rxjs';

import { InsightsComponent } from './insights.component';
import { DashboardService } from '../../../pages/dashboards/dashboard3/services/dashboard.service';
import { LoginService } from '../../../pages/dashboards/dashboard3/services/login/login.service';
import {
  DashboardInsight,
  DashboardInsights,
} from '../../../pages/dashboards/dashboard3/pages-d3/ceo-page/interfaces/dashboard.model';

function insight(key: string, actionPath: string | null): DashboardInsight {
  return {
    key, category: 'finance', severity: 'warning',
    titleAr: key, titleEn: key, descriptionAr: '', descriptionEn: '',
    value: 1, unit: 'count', actionPath,
  };
}

const INSIGHTS: DashboardInsights = {
  generatedAtUtc: '',
  insights: [
    insight('payouts', '/settlements'),
    insight('cancellations', '/bookings'),
    insight('occupancy', '/properties'),
    insight('tickets', '/tickets'),
    insight('noAction', null),
  ],
};

function setup(permissions: string[], sidebar: { key: string }[] = []) {
  TestBed.configureTestingModule({
    imports: [InsightsComponent, TranslateModule.forRoot(), TablerIconsModule.pick({})],
    providers: [
      provideRouter([]),
      {
        provide: DashboardService,
        useValue: {
          filters: signal({}),
          getInsights: () => of(INSIGHTS),
          getSummary: () => of(null),
          getTopCities: () => of(null),
        },
      },
      { provide: LoginService, useValue: { permissions: signal(permissions), sidebar: signal(sidebar) } },
    ],
  });
  const fixture: ComponentFixture<InsightsComponent> = TestBed.createComponent(InsightsComponent);
  fixture.detectChanges();
  return fixture;
}

const actionable = (f: ComponentFixture<InsightsComponent>) =>
  f.componentInstance.decisions().filter((d) => d.actionPath).map((d) => d.key).sort();

const buttons = (f: ComponentFixture<InsightsComponent>) =>
  (f.nativeElement as HTMLElement).querySelectorAll('.d3-decision-action').length;

describe('InsightsComponent — "View details" follows page access (BUG-4177)', () => {
  it('dashboard-only admin: every card stays, read-only, with no "View details"', () => {
    const fixture = setup(['Dashboard.View', 'Dashboard.ViewFinance', 'Dashboard.ViewBookings']);
    expect(fixture.componentInstance.decisions().length).toBe(5);
    expect(actionable(fixture)).toEqual([]);
    expect(buttons(fixture)).toBe(0);
  });

  it('shows the button only for the pages the admin may open', () => {
    const fixture = setup(['Dashboard.View', 'Settlements.View']);
    expect(actionable(fixture)).toEqual(['payouts']);
    expect(buttons(fixture)).toBe(1);
  });

  it('checks the aliased route: /properties needs Units, /tickets needs Complaints/Tickets', () => {
    const fixture = setup(['Units.View', 'ClientTickets.View']);
    expect(actionable(fixture)).toEqual(['occupancy', 'tickets']);
  });

  it('a page listed in the sidebar payload is enough, like the route guard', () => {
    const fixture = setup([], [{ key: 'bookings' }]);
    expect(actionable(fixture)).toEqual(['cancellations']);
  });

  it('full access keeps every button and still opens the rebased route', () => {
    const fixture = setup(['Settlements.View', 'Bookings.View', 'Units.View', 'Complaints.View']);
    expect(actionable(fixture)).toEqual(['cancellations', 'occupancy', 'payouts', 'tickets']);
    expect(buttons(fixture)).toBe(4);

    const nav = spyOn(TestBed.inject(Router), 'navigateByUrl').and.resolveTo(true);
    fixture.componentInstance.open('/properties');
    expect(nav).toHaveBeenCalledWith('/ar/d3/units');
  });

  it('never navigates to a page the admin may not open', () => {
    const fixture = setup(['Dashboard.View']);
    const nav = spyOn(TestBed.inject(Router), 'navigateByUrl').and.resolveTo(true);
    fixture.componentInstance.open('/settlements');
    expect(nav).not.toHaveBeenCalled();
  });

  it('a route with no known guard keeps its button as before', () => {
    const fixture = setup([]);
    const nav = spyOn(TestBed.inject(Router), 'navigateByUrl').and.resolveTo(true);
    fixture.componentInstance.open('/agreements');
    expect(nav).toHaveBeenCalledWith('/ar/d3/agreements');
  });
});

describe('InsightsComponent — "Delayed payouts" opens the Late filter (TAS-3648)', () => {
  it('DELAYED_PAYOUTS opens settlements on ?filter=late', () => {
    const fixture = setup(['Settlements.View']);
    const nav = spyOn(TestBed.inject(Router), 'navigateByUrl').and.resolveTo(true);
    fixture.componentInstance.open('/payouts', 'DELAYED_PAYOUTS');
    expect(nav).toHaveBeenCalledWith('/ar/d3/settlements?filter=late');
  });

  it('keeps a query the backend already sent', () => {
    const fixture = setup(['Settlements.View']);
    const nav = spyOn(TestBed.inject(Router), 'navigateByUrl').and.resolveTo(true);
    fixture.componentInstance.open('/settlements?tab=current', 'DELAYED_PAYOUTS');
    expect(nav).toHaveBeenCalledWith('/ar/d3/settlements?tab=current&filter=late');
  });

  it('other payout insights open settlements unfiltered, as before', () => {
    const fixture = setup(['Settlements.View']);
    const nav = spyOn(TestBed.inject(Router), 'navigateByUrl').and.resolveTo(true);
    fixture.componentInstance.open('/payouts', 'FAILED_OR_HELD_PAYOUTS');
    expect(nav).toHaveBeenCalledWith('/ar/d3/settlements');
  });

  it('still never navigates without settlements access', () => {
    const fixture = setup(['Dashboard.View']);
    const nav = spyOn(TestBed.inject(Router), 'navigateByUrl').and.resolveTo(true);
    fixture.componentInstance.open('/payouts', 'DELAYED_PAYOUTS');
    expect(nav).not.toHaveBeenCalled();
  });
});
