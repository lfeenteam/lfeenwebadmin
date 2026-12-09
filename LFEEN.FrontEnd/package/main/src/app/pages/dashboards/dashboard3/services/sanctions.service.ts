import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable, map } from 'rxjs';
import { environment } from 'src/environments/environment';
import {
  ClientSanctionPreview,
  ClientSanctionState,
  CreateSanctionRequest,
  MerchantSanctionPreview,
  MerchantSanctionState,
  Sanction,
  SanctionCreated,
  SanctionLevel,
  SanctionPage,
  SanctionPreview,
  SanctionState,
  SanctionTargetType,
} from '../interfaces/sanction.model';

export interface SanctionLogQuery {
  status?: string;
  level?: string;
  /** accountId (merchant) or userId (client). */
  targetId?: string;
  search?: string;
  pageNumber: number;
  pageSize: number;
}

/**
 * TAS-2552: warnings / suspensions / bans on a merchant account (/api/accounts/{id}/sanctions)
 * or a client (/api/clients/{id}/sanctions). Both are mapped onto one shape so the dialogs
 * and the panel don't care which target they act on.
 * Write calls are never retried here: a request that timed out may still have gone through.
 */
@Injectable({ providedIn: 'root' })
export class SanctionsService {
  private http = inject(HttpClient);
  private readonly api = `${environment.apiBaseUrl}/api`;

  private base(type: SanctionTargetType, id: string): string {
    const resource = type === 'Merchant' ? 'accounts' : 'clients';
    return `${this.api}/${resource}/${encodeURIComponent(id)}/sanctions`;
  }

  preview(type: SanctionTargetType, id: string, level: SanctionLevel): Observable<SanctionPreview> {
    const params = new HttpParams().set('level', level);
    if (type === 'Merchant') {
      return this.http.get<MerchantSanctionPreview>(`${this.base(type, id)}/preview`, { params }).pipe(
        map(p => ({
          level: p.level,
          bookingsCount: p.bookingsToCancel ?? 0,
          refundTotal: p.refundTotal ?? 0,
          currencyCode: p.currencyCode || 'SAR',
          staysInProgress: p.staysInProgress ?? 0,
          payoutsWillBeHeld: !!p.payoutsWillBeHeld,
          payoutsAlreadyOnHold: !!p.payoutsAlreadyOnHold,
          alsoHostMember: false,
          currentSanction: p.currentSanction ?? null,
        })),
      );
    }
    return this.http.get<ClientSanctionPreview>(`${this.base(type, id)}/preview`, { params }).pipe(
      map(p => ({
        level: p.level,
        bookingsCount: p.upcomingBookings ?? 0,
        refundTotal: p.upcomingRefundTotal ?? 0,
        currencyCode: p.currencyCode || 'SAR',
        staysInProgress: p.staysInProgress ?? 0,
        payoutsWillBeHeld: false,
        payoutsAlreadyOnHold: false,
        alsoHostMember: !!p.alsoHostMember,
        currentSanction: p.currentSanction ?? null,
      })),
    );
  }

  state(type: SanctionTargetType, id: string): Observable<SanctionState> {
    if (type === 'Merchant') {
      return this.http.get<MerchantSanctionState>(this.base(type, id)).pipe(map(s => this.fromMerchantState(s)));
    }
    return this.http.get<ClientSanctionState>(this.base(type, id)).pipe(map(s => this.fromClientState(s)));
  }

  fromMerchantState(s: MerchantSanctionState): SanctionState {
    return {
      sanctionKey: s.sanctionKey ?? null,
      sanctionEndsAtUtc: s.sanctionEndsAtUtc ?? null,
      payoutsOnHold: !!s.payoutsOnHold,
      payoutsOnHoldSinceUtc: s.payoutsOnHoldSinceUtc ?? null,
      canReleasePayouts: !!s.canReleasePayouts,
      history: s.history ?? [],
    };
  }

  fromClientState(s: ClientSanctionState | null | undefined): SanctionState {
    return {
      sanctionKey: s?.sanctionKey ?? null,
      sanctionEndsAtUtc: s?.sanctionEndsAtUtc ?? null,
      payoutsOnHold: false,
      payoutsOnHoldSinceUtc: null,
      canReleasePayouts: false,
      history: s?.history ?? [],
    };
  }

  /** 201. Only the fields the level allows are sent (see the dialog). */
  create(type: SanctionTargetType, id: string, body: CreateSanctionRequest): Observable<SanctionCreated> {
    return this.http.post<SanctionCreated>(this.base(type, id), body);
  }

  /** The target is in the URL, so the server refuses a sanction that belongs to someone else (404). */
  lift(type: SanctionTargetType, id: string, sanctionId: number, reason: string): Observable<Sanction> {
    return this.http.post<Sanction>(`${this.base(type, id)}/${sanctionId}/lift`, { reason });
  }

  /** Merchant only; refused while a suspension / ban is still active. */
  releasePayouts(accountId: string): Observable<boolean> {
    return this.http.post<boolean>(`${this.base('Merchant', accountId)}/release-payouts`, null);
  }

  /** Merchant log: /api/sanctions. Client log: /api/clients/sanctions (clients only, whatever is sent). */
  log(type: SanctionTargetType, q: SanctionLogQuery): Observable<SanctionPage> {
    let params = new HttpParams().set('pageNumber', q.pageNumber).set('pageSize', q.pageSize);
    if (q.status) params = params.set('status', q.status);
    if (q.level) params = params.set('level', q.level);
    if (q.search?.trim()) params = params.set('search', q.search.trim());
    if (q.targetId) params = params.set(type === 'Merchant' ? 'accountId' : 'userId', q.targetId);
    const url = type === 'Merchant' ? `${this.api}/sanctions` : `${this.api}/clients/sanctions`;
    return this.http.get<SanctionPage>(url, { params });
  }
}
