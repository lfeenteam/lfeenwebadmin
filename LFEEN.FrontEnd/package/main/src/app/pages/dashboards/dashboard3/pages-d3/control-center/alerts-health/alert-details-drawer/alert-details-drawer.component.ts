import { Component, DestroyRef, EventEmitter, HostListener, Input, Output, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { A11yModule } from '@angular/cdk/a11y';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { formatLocalizedNumber } from 'src/app/utils/pagination.util';
import { formatRiyadh } from '../../interfaces/riyadh-time.util';
import { OpsAlert } from '../../interfaces/ops-alerts.model';

/** Side drawer with one alert's full record and its `details` as formatted JSON. */
@Component({
  selector: 'app-alert-details-drawer',
  standalone: true,
  imports: [CommonModule, A11yModule, TablerIconsModule, TranslateModule],
  templateUrl: './alert-details-drawer.component.html',
  styleUrl: './alert-details-drawer.component.scss'
})
export class AlertDetailsDrawerComponent {
  private readonly destroyRef = inject(DestroyRef);
  private translate = inject(TranslateService);
  private toastr = inject(ToastrService);

  @Input() alert: OpsAlert | null = null;
  @Output() closed = new EventEmitter<void>();

  currentLang = this.translate.currentLang || 'ar';
  /** Show the whole row as the API sent it instead of `details` only. */
  showRaw = false;

  constructor() {
    this.translate.onLangChange
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(event => { this.currentLang = event.lang; });
  }

  get currentDir(): 'rtl' | 'ltr' {
    return this.currentLang === 'en' ? 'ltr' : 'rtl';
  }

  @HostListener('document:keydown.escape')
  close(): void {
    if (!this.alert) return;
    this.showRaw = false;
    this.closed.emit();
  }

  time(utc: string | null): string {
    return utc ? formatRiyadh(utc, this.currentLang) : '—';
  }

  fmt(value: number): string {
    return formatLocalizedNumber(value, this.currentLang);
  }

  label(group: 'severity' | 'status' | 'operation', value: string | null, raw: string): string {
    return value ? this.translate.instant(`d3.controlCenter.alerts.${group}.${value}`) : raw || '—';
  }

  get json(): string {
    const a = this.alert;
    if (!a) return '';
    const value = this.showRaw ? a.raw : a.details;
    if (value === null || value === undefined) return '';
    return typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  }

  copy(): void {
    const text = this.json;
    if (!text || !navigator.clipboard) return;
    navigator.clipboard.writeText(text).then(
      () => this.toastr.success(this.translate.instant('d3.controlCenter.alerts.drawer.copied')),
      () => { /* clipboard blocked — nothing to do */ },
    );
  }
}
