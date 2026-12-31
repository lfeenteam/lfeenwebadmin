import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, of } from 'rxjs';
import { catchError, map } from 'rxjs/operators';
import { environment } from '../../../../../../../environments/environment';
import { RIDE_SIM_MAX_STOPS, RideFareSimulation, RideFareSimulationInput } from '../interfaces/ride-admin-screens.model';
import { RidePricingOption } from '../interfaces/ride-pricing.model';
import { toFareSimulation } from '../utils/ride-admin-screens-normalize';
import { toOptions } from '../utils/ride-pricing-normalize';

/**
 * TAS-3728 (A-019): one trip priced by the pricing, commission and fee rules in force now, read from the
 * relay api/admin/ride/pricing-rules/simulate (RidePricing.View). A GET: no fare quote and no trip is made.
 * The zone comes from the pickup point (the API's own coverage check), so the page asks for none.
 */
export abstract class RideFareSimulationApi {
  /** null = an answer with no fare (never shown as a made-up price). */
  abstract simulate(input: RideFareSimulationInput): Observable<RideFareSimulation | null>;
  /** Categories for the picker, and zone names for the result. Best effort (RideZones.View). */
  abstract categories(): Observable<RidePricingOption[]>;
  abstract zones(): Observable<RidePricingOption[]>;
}

@Injectable()
export class RideFareSimulationHttpService extends RideFareSimulationApi {
  private http = inject(HttpClient);
  private url = `${environment.apiBaseUrl}/api/admin/ride/pricing-rules/simulate`;
  private zonesUrl = `${environment.apiBaseUrl}/api/admin/ride/zones`;
  private categoriesUrl = `${environment.apiBaseUrl}/api/admin/ride/vehicle-categories`;

  simulate(input: RideFareSimulationInput): Observable<RideFareSimulation | null> {
    let params = new HttpParams()
      .set('pickupLatitude', String(input.pickup.lat))
      .set('pickupLongitude', String(input.pickup.lng))
      .set('dropoffLatitude', String(input.dropoff.lat))
      .set('dropoffLongitude', String(input.dropoff.lng))
      .set('categoryKey', input.categoryKey);
    // TAS-3994: the stops in order, numbered from 1 with no gap, each as a whole lat + lng pair.
    (input.stops ?? []).slice(0, RIDE_SIM_MAX_STOPS).forEach((s, i) => {
      params = params.set(`stop${i + 1}Latitude`, String(s.lat)).set(`stop${i + 1}Longitude`, String(s.lng));
    });
    return this.http.get<unknown>(this.url, { params }).pipe(map(toFareSimulation));
  }

  categories(): Observable<RidePricingOption[]> {
    return this.http.get<unknown>(this.categoriesUrl).pipe(map((raw) => toOptions(raw, 'key')), catchError(() => of([])));
  }

  zones(): Observable<RidePricingOption[]> {
    return this.http.get<unknown>(this.zonesUrl).pipe(map((raw) => toOptions(raw, 'code')), catchError(() => of([])));
  }
}
