import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from 'src/environments/environment';
import { ClientDetail, ClientListQuery, ClientPage } from '../interfaces/client.model';

/** TAS-2552 phase 2: the client (guest) list and details. Clients.View. */
@Injectable({ providedIn: 'root' })
export class ClientsService {
  private http = inject(HttpClient);
  private readonly url = `${environment.apiBaseUrl}/api/clients`;

  list(q: ClientListQuery): Observable<ClientPage> {
    let params = new HttpParams().set('pageNumber', q.pageNumber).set('pageSize', q.pageSize);
    if (q.search?.trim()) params = params.set('search', q.search.trim());
    if (q.sanction) params = params.set('sanction', q.sanction);
    if (q.profile) params = params.set('profile', q.profile);
    return this.http.get<ClientPage>(this.url, { params });
  }

  get(userId: string): Observable<ClientDetail> {
    return this.http.get<ClientDetail>(`${this.url}/${encodeURIComponent(userId)}`);
  }
}
