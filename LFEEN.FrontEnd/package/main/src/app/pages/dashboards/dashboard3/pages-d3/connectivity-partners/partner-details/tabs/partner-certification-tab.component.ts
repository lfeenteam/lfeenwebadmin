import { Component, DestroyRef, Input, OnInit, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { DashboardLoadingComponent } from 'src/app/components/dashboard3/dashboard-loading/dashboard-loading.component';
import { ConnectivityService } from '../../../../services/connectivity.service';
import {
  CertificationReport,
  CertificationStep,
  ConnectivityPartner,
  ShadowComparison,
} from '../../../../interfaces/connectivity.model';
import { certStepEvidence, certStepEvidenceFullId, certStepTitle, connectErrorMessage, readConnectError } from '../../connectivity.util';

@Component({
  selector: 'app-partner-certification-tab',
  standalone: true,
  imports: [CommonModule, FormsModule, TablerIconsModule, TranslateModule, DashboardLoadingComponent],
  template: `
    <div class="da-root ce">
      @if (loading) {
        <app-dashboard-loading variant="table" [rows]="6"></app-dashboard-loading>
      } @else if (loadError) {
        <div class="da-alert danger">
          <i-tabler name="alert-circle" class="icon-18"></i-tabler>
          <div class="da-alert__body">
            <p>{{ loadError }}</p>
            <button type="button" class="da-btn sm" (click)="load()">{{ 'd3.connect.actions.retry' | translate }}</button>
          </div>
        </div>
      } @else if (report) {
        <div class="da-alert" [class.success]="report.readyForCertification" [class.warning]="!report.readyForCertification" role="status">
          <i-tabler [name]="report.readyForCertification ? 'circle-check' : 'circle-x'" class="icon-18"></i-tabler>
          <p>{{ (report.readyForCertification ? 'd3.connect.certification.ready' : 'd3.connect.certification.notReady') | translate }}</p>
          <button type="button" class="da-icon-btn ce__refresh" [attr.aria-label]="'d3.connect.actions.refresh' | translate" (click)="load()">
            <i-tabler name="refresh" class="icon-18"></i-tabler>
          </button>
        </div>

        <section class="da-card">
          <h3><i-tabler name="list-check" class="icon-18"></i-tabler>{{ 'd3.connect.certification.steps' | translate }}</h3>
          <ol class="ce__steps">
            @for (s of report.steps; track s.key) {
              <li class="ce__step" [class.passed]="s.passed">
                <span class="ce__mark" [attr.aria-label]="(s.passed ? 'd3.connect.certification.passed' : 'd3.connect.certification.notPassed') | translate">
                  <i-tabler [name]="s.passed ? 'check' : 'x'" class="icon-16"></i-tabler>
                </span>
                <div class="ce__body">
                  <div class="ce__title">
                    <strong>{{ stepTitle(s) }}</strong>
                    @if (!s.automatic) { <span class="cn-badge sm tone-violet">{{ 'd3.connect.certification.manual' | translate }}</span> }
                    @if (s.optional) { <span class="cn-badge sm">{{ 'd3.connect.certification.optional' | translate }}</span> }
                  </div>
                  @if (stepEvidence(s); as evidence) { <small dir="auto" [attr.title]="stepEvidenceFullId(s)">{{ evidence }}</small> }
                </div>
              </li>
            }
          </ol>
        </section>
      }

      <!-- Test reservations: sandbox accounts only -->
      <section class="da-card">
        <h3><i-tabler name="flask" class="icon-18"></i-tabler>{{ 'd3.connect.certification.testTitle' | translate }}</h3>
        <p class="ce__text">{{ 'd3.connect.certification.testDesc' | translate }}</p>
        @if (!units.length) {
          <p class="da-muted ce__text">{{ 'd3.connect.certification.noUnits' | translate }}</p>
        } @else {
          <div class="ce__test">
            <div class="da-field ce__select">
              <label for="ce-unit">{{ 'd3.connect.certification.unit' | translate }}</label>
              <select id="ce-unit" class="da-input" [(ngModel)]="mappingId">
                @for (u of units; track u.mappingId) {
                  <option [value]="u.mappingId">{{ u.unitName || u.unitExternalId || u.unitId }}{{ u.roomId ? ' · ' + u.roomId : '' }}</option>
                }
              </select>
            </div>
            @if (canManage) {
              <button type="button" class="da-btn primary" [disabled]="!mappingId || sending" (click)="sendTest()">
                @if (sending) { <span class="da-spin"></span> } @else { <i-tabler name="send" class="icon-18"></i-tabler> }
                {{ 'd3.connect.certification.testAction' | translate }}
              </button>
            }
          </div>
        }
        @if (testResult) {
          <div class="da-alert success" role="status">
            <i-tabler name="circle-check" class="icon-18"></i-tabler>
            <p>{{ 'd3.connect.certification.testSent' | translate }} <span class="da-mono da-ltr" dir="ltr">{{ testResult }}</span></p>
          </div>
        }
      </section>
    </div>
  `,
  styles: [`
    @use '../../connect';
    .ce { display: flex; flex-direction: column; gap: 16px; }
    .ce__refresh { margin-inline-start: auto; }
    .ce__text { margin: 0; font-size: 13px; font-weight: 600; color: var(--d3-slate-600); line-height: 1.8; }
    .ce__steps { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
    .ce__step { display: flex; gap: 12px; align-items: flex-start; padding: 10px 12px; border-radius: 12px; border: 1px solid var(--d3-slate-200); }
    .ce__mark {
      width: 26px; height: 26px; border-radius: 50%; flex-shrink: 0; display: inline-flex; align-items: center; justify-content: center;
      background: var(--d3-red-50); color: var(--d3-red-600);
    }
    .ce__step.passed .ce__mark { background: var(--d3-green-50); color: var(--d3-green-600); }
    .ce__body { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
    .ce__title { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; strong { font-size: 13px; font-weight: 700; color: var(--d3-ink-900); } }
    .ce__body small { font-size: 12px; font-weight: 600; color: var(--d3-ink-500); word-break: break-word; }
    .ce__test { display: flex; align-items: flex-end; gap: 12px; flex-wrap: wrap; }
    .ce__select { flex: 1 1 260px; min-width: 0; }
  `]
})
export class PartnerCertificationTabComponent implements OnInit {
  @Input({ required: true }) partner!: ConnectivityPartner;
  @Input() canManage = false;

  private readonly destroyRef = inject(DestroyRef);
  private readonly translate = inject(TranslateService);
  private readonly toastr = inject(ToastrService);
  private readonly service = inject(ConnectivityService);

  report: CertificationReport | null = null;
  units: ShadowComparison[] = [];
  mappingId = '';
  loading = false;
  loadError: string | null = null;
  sending = false;
  testResult: string | null = null;

  ngOnInit(): void {
    this.load();
    this.loadUnits();
  }

  load(): void {
    this.loading = true;
    this.loadError = null;
    this.service.certification(this.partner.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: r => {
        this.report = r;
        this.loading = false;
      },
      error: err => {
        this.loading = false;
        this.loadError = connectErrorMessage(readConnectError(err), this.translate);
      },
    });
  }

  /** The units come from the comparison — the only source of a mappingId. */
  private loadUnits(): void {
    this.service.partnerShadow(this.partner.id, 7).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: list => {
        this.units = list;
        if (!this.mappingId && list.length) this.mappingId = list[0].mappingId;
      },
      error: () => { this.units = []; },
    });
  }

  stepTitle(s: CertificationStep): string {
    return certStepTitle(this.translate, s);
  }

  stepEvidence(s: CertificationStep): string | null {
    return certStepEvidence(this.translate, s);
  }

  stepEvidenceFullId(s: CertificationStep): string | null {
    return certStepEvidenceFullId(s);
  }

  sendTest(): void {
    if (!this.mappingId || this.sending) return;
    this.sending = true;
    this.testResult = null;
    this.service.sendTestReservations(this.partner.id, this.mappingId).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: ids => {
        this.sending = false;
        this.testResult = ids.length ? ids.join(' · ') : '—';
        this.toastr.success(this.translate.instant('d3.connect.toasts.testSent'));
        this.load();
      },
      error: err => {
        this.sending = false;
        this.toastr.error(connectErrorMessage(readConnectError(err), this.translate));
      },
    });
  }
}
