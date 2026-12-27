import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, provideRouter } from '@angular/router';

/**
 * BUG-5000: from a trip's page (/:lang/d3/ride/trips/:tripId) the commission rule link must reach
 * /:lang/d3/ride/pricing/commission. A real router on the same route shape as app.routes +
 * ride.routes (empty-path parents included), so the URL itself is checked, not just the commands.
 */
@Component({ standalone: true, template: '' })
class StubPage {}

describe('Trip page → commission rule link (BUG-5000)', () => {
  let router: Router;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          {
            path: ':lang',
            children: [
              {
                path: '',
                component: StubPage,
                children: [
                  {
                    path: 'd3',
                    component: StubPage,
                    children: [
                      {
                        path: 'ride',
                        children: [
                          { path: 'trips', children: [{ path: '', component: StubPage }, { path: 'reports', component: StubPage }, { path: ':tripId', component: StubPage }] },
                          { path: 'pricing/commission', component: StubPage },
                          { path: 'pricing', component: StubPage },
                        ],
                      },
                    ],
                  },
                  { path: 'authentication/error', component: StubPage },
                ],
              },
              { path: '**', redirectTo: 'authentication/error' },
            ],
          },
        ]),
      ],
    });
    router = TestBed.inject(Router);
  });

  /** The activated route of the deepest page (the trip's page). */
  function tripRoute(): ActivatedRoute {
    let r = router.routerState.root;
    while (r.firstChild) r = r.firstChild;
    return r;
  }

  for (const lang of ['ar', 'en']) {
    it(`${lang}: lands on the commission page, rules tab, with the rule`, async () => {
      await router.navigateByUrl(`/${lang}/d3/ride/trips/eaef61e6`);
      expect(tripRoute().snapshot.paramMap.get('tripId')).toBe('eaef61e6');

      await router.navigate(['../../pricing/commission'], { relativeTo: tripRoute(), queryParams: { tab: 'rules', rule: 'r-54c0' } });
      expect(router.url).toBe(`/${lang}/d3/ride/pricing/commission?tab=rules&rule=r-54c0`);
    });
  }

  it('the old commands (".." as separate items) went to the error page: the cause, kept as a guard', async () => {
    await router.navigateByUrl('/ar/d3/ride/trips/eaef61e6');
    await router.navigate(['..', '..', 'pricing', 'commission'], { relativeTo: tripRoute(), queryParams: { tab: 'rules', rule: 'r-54c0' } });
    expect(router.url).toBe('/ar/authentication/error?tab=rules&rule=r-54c0');
  });

  it('back to the list and to the reports tab still work (one "..")', async () => {
    await router.navigateByUrl('/ar/d3/ride/trips/eaef61e6');
    await router.navigate(['..'], { relativeTo: tripRoute() });
    expect(router.url).toBe('/ar/d3/ride/trips');

    await router.navigateByUrl('/ar/d3/ride/trips/eaef61e6');
    await router.navigate(['..', 'reports'], { relativeTo: tripRoute() });
    expect(router.url).toBe('/ar/d3/ride/trips/reports');
  });
});
