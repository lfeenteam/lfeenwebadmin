import { Component, DestroyRef, OnDestroy, OnInit, ViewChild, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { Subscription } from 'rxjs';
import { DashboardLoadingComponent } from 'src/app/components/dashboard3/dashboard-loading/dashboard-loading.component';
import { ReviewEmptyStateComponent } from 'src/app/components/dashboard3/review-empty-state/review-empty-state.component';
import { SanctionBadgesComponent } from 'src/app/components/dashboard3/sanctions/sanction-badges/sanction-badges.component';
import { SanctionPanelComponent } from 'src/app/components/dashboard3/sanctions/sanction-panel/sanction-panel.component';
import { plural, riyadhDate, sanctionAbilities } from 'src/app/components/dashboard3/sanctions/sanction-ui.util';
import { formatAppDate } from 'src/app/utils/locale-format.util';
import { ClientsService } from '../../../services/clients.service';
import { SanctionsService } from '../../../services/sanctions.service';
import { LoginService } from '../../../services/login/login.service';
import { PageTitleOverrideService } from '../../../services/page-title-override.service';
import { ClientDetail, clientName } from '../../../interfaces/client.model';
import { SanctionState, SanctionTarget, daysLeft, parseUtc } from '../../../interfaces/sanction.model';
import { isForbiddenError } from '../../../utils/transport-error.util';

/** TAS-2552 phase 2: one client — who they are, their bookings, and the platform actions on them. */
@Component({
  selector: 'app-client-details',
  standalone: true,
  imports: [CommonModule, TablerIconsModule, TranslateModule, MatTooltipModule, DashboardLoadingComponent, ReviewEmptyStateComponent,
    SanctionBadgesComponent, SanctionPanelComponent],
  templateUrl: './client-details.component.html',
  styleUrl: './client-details.component.scss',
})
export class ClientDetailsComponent implements OnInit, OnDestroy {
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private service = inject(ClientsService);
  private sanctions = inject(SanctionsService);
  private translate = inject(TranslateService);
  private login = inject(LoginService);
  private pageTitle = inject(PageTitleOverrideService);
  private destroyRef = inject(DestroyRef);

  @ViewChild(SanctionPanelComponent) private panel?: SanctionPanelComponent;

  private userId: string | null = null;
  private loadSub?: Subscription;

  detail: ClientDetail | null = null;
  /** Built once per client so the panel isn't reset on every change detection. */
  target: SanctionTarget | null = null;
  initialState: SanctionState | null = null;
  loading = true;
  loadState: 'loaded' | 'notFound' | 'error' | 'forbidden' = 'loaded';

  ngOnInit(): void {
    this.route.paramMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(p => {
      this.userId = p.get('userId');
      this.detail = null;
      this.target = null;
      this.initialState = null;
      this.load(true);
    });
    // Names may change language.
    this.translate.onLangChange.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => this.updateTarget());
  }

  ngOnDestroy(): void {
    this.loadSub?.unsubscribe();
    clearTimeout(this.copiedTimer);
    this.pageTitle.clear();
  }

  get lang(): string {
    return this.translate.currentLang || 'ar';
  }

  get dir(): 'rtl' | 'ltr' {
    return this.lang === 'en' ? 'ltr' : 'rtl';
  }

  get canAct(): boolean {
    return sanctionAbilities('Client', this.login.permissions()).act;
  }

  get name(): string {
    return clientName(this.detail?.client, this.lang) ?? '—';
  }

  /** First page load shows the spinner; refreshes after an action keep the page in place. */
  load(withSpinner = false): void {
    const id = this.userId;
    if (!id) return;
    this.loadSub?.unsubscribe();
    if (withSpinner) this.loading = true;
    this.loadSub = this.service.get(id).subscribe({
      next: d => {
        this.detail = d;
        this.initialState = this.sanctions.fromClientState(d.sanctions);
        this.loading = false;
        this.loadState = 'loaded';
        this.updateTarget();
      },
      error: err => {
        this.loading = false;
        if (this.detail) return; // a failed quiet refresh keeps what's on screen
        this.loadState = err?.status === 404 || err?.status === 400 ? 'notFound' : isForbiddenError(err) ? 'forbidden' : 'error';
      },
    });
  }

  private updateTarget(): void {
    const c = this.detail?.client;
    if (!c) return;
    const name = this.name;
    if (!this.target || this.target.id !== c.userId || this.target.name !== name) {
      this.target = { type: 'Client', id: c.userId, name, phone: c.phoneNumber };
    }
    this.pageTitle.set(name !== '—' ? name : null);
  }

  openAction(): void {
    this.panel?.openAction();
  }

  /** The panel's own state is fresher — keep the header badge in step with it. */
  onState(s: SanctionState): void {
    if (!this.detail) return;
    this.detail = {
      ...this.detail,
      client: { ...this.detail.client, sanctionKey: s.sanctionKey, sanctionEndsAtUtc: s.sanctionEndsAtUtc },
    };
  }

  /** After an action: booking counts change too when the bookings were cancelled. */
  onChanged(): void {
    this.load(false);
  }

  backToList(): void {
    this.router.navigate([this.lang, 'd3', 'clients']);
  }

  date(v: string | null | undefined, withTime = false): string {
    return riyadhDate(v, this.lang, withTime);
  }

  /** "3 hours ago" — the full date is in the tooltip. */
  get lastActivity(): string {
    const d = parseUtc(this.detail?.lastClientActivityUtc);
    if (!d) return '—';
    const diffSec = Math.round((d.getTime() - Date.now()) / 1000);
    const abs = Math.abs(diffSec);
    const rtf = new Intl.RelativeTimeFormat(this.lang === 'en' ? 'en' : 'ar', { numeric: 'auto' });
    if (abs < 60) return rtf.format(Math.round(diffSec), 'second');
    if (abs < 3600) return rtf.format(Math.round(diffSec / 60), 'minute');
    if (abs < 86400) return rtf.format(Math.round(diffSec / 3600), 'hour');
    if (abs < 86400 * 30) return rtf.format(Math.round(diffSec / 86400), 'day');
    return formatAppDate(d, this.lang);
  }

  /** Two letters from the first two words of the name; nothing when there is no name. */
  get initials(): string {
    const n = this.name;
    if (!n || n === '—') return '';
    const words = n.trim().split(/\s+/).filter(Boolean);
    return words.slice(0, 2).map(w => Array.from(w)[0]).join('').toUpperCase();
  }

  /** "EG" → "مصر" / "Egypt"; anything that isn't a region code is shown as it is. */
  get nationality(): string {
    const v = this.detail?.nationality?.trim();
    if (!v) return '—';
    if (/^[A-Za-z]{2}$/.test(v)) {
      try {
        return new Intl.DisplayNames([this.lang === 'en' ? 'en' : 'ar'], { type: 'region' }).of(v.toUpperCase()) ?? v;
      } catch { return v; }
    }
    return v;
  }

  copied: 'phone' | 'email' | null = null;
  private copiedTimer?: ReturnType<typeof setTimeout>;

  copy(value: string | null | undefined, which: 'phone' | 'email'): void {
    if (!value || !navigator.clipboard) return;
    navigator.clipboard.writeText(value).then(() => {
      this.copied = which;
      clearTimeout(this.copiedTimer);
      this.copiedTimer = setTimeout(() => (this.copied = null), 1500);
    }).catch(() => { /* clipboard blocked: nothing to show */ });
  }

  get suspensionLine(): string | null {
    const c = this.detail?.client;
    if (c?.sanctionKey !== 'Suspension') return null;
    const n = daysLeft(c.sanctionEndsAtUtc);
    if (n <= 0) return null;
    return this.translate.instant('d3.sanctions.panel.endsLine', {
      date: this.date(c.sanctionEndsAtUtc, true),
      left: plural(this.translate, 'd3.sanctions.panel.daysLeft', n),
    });
  }
}
