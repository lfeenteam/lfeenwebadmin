import { Component, input, output } from '@angular/core';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';

/**
 * "Couldn't load this page" over the app, shown when a page's chunk fails to load twice
 * (BUG-4035). Part of the main bundle on purpose — a lazy page here could fail the same way.
 */
@Component({
  selector: 'app-page-load-failed',
  imports: [TranslateModule, TablerIconsModule],
  template: `
    <div class="page-load-failed" role="alertdialog" aria-modal="true"
         aria-labelledby="page-load-failed-title" aria-describedby="page-load-failed-text">
      <div class="page-load-failed-card">
        <div class="page-load-failed-icon">
          <i-tabler name="cloud-off" class="icon-32"></i-tabler>
        </div>
        <h2 id="page-load-failed-title" class="page-load-failed-title">
          {{ 'common.pageLoadFailed.title' | translate }}
        </h2>
        <p id="page-load-failed-text" class="page-load-failed-text">
          {{ 'common.pageLoadFailed.text' | translate }}
        </p>
        <p class="page-load-failed-offline" role="status" aria-live="polite">
          @if (offline()) {
            <i-tabler name="wifi-off" class="icon-18"></i-tabler>
            {{ 'common.noInternet' | translate }}
          }
        </p>
        <div class="page-load-failed-actions">
          <button type="button" class="btn-solid" (click)="retry.emit()" autofocus>
            <i-tabler name="refresh" class="icon-18"></i-tabler>
            {{ 'common.pageLoadFailed.retry' | translate }}
          </button>
          @if (canClose()) {
            <button type="button" class="btn-outline" (click)="closed.emit()">
              {{ 'common.pageLoadFailed.back' | translate }}
            </button>
          }
        </div>
      </div>
    </div>
  `,
  styles: `
    .page-load-failed {
      position: fixed;
      inset: 0;
      z-index: 2000;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px 16px;
      background: var(--d3-ink-50, #f9fafb);
    }
    .page-load-failed-card {
      display: flex;
      flex-direction: column;
      align-items: center;
      text-align: center;
      max-width: 460px;
    }
    .page-load-failed-icon {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 72px;
      height: 72px;
      border-radius: 50%;
      background: var(--d3-amber-50, #fffbeb);
      color: var(--d3-amber-600, #d97706);
      margin-bottom: 16px;
    }
    .page-load-failed-title {
      font-size: 22px;
      font-weight: 700;
      color: var(--d3-gray-900, #111827);
      margin: 0 0 12px;
    }
    .page-load-failed-text {
      font-size: 14px;
      color: var(--d3-gray-500, #6b7280);
      line-height: 1.7;
      margin: 0 0 24px;
    }
    .page-load-failed-offline {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-size: 13px;
      font-weight: 600;
      color: var(--d3-amber-700, #b45309);
      margin: -12px 0 20px;
    }
    .page-load-failed-offline:empty {
      display: none;
    }
    .page-load-failed-actions {
      display: flex;
      gap: 12px;
      flex-wrap: wrap;
      justify-content: center;
    }
    .btn-outline,
    .btn-solid {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      height: 44px;
      padding: 0 22px;
      border-radius: 22px;
      font-size: 14px;
      font-weight: 600;
      font-family: inherit;
      cursor: pointer;
      border: 1.5px solid transparent;
    }
    .btn-outline {
      background: var(--d3-ink-0, #fff);
      color: var(--d3-gray-900, #111827);
      border-color: var(--d3-gray-300, #d1d5db);
    }
    .btn-solid {
      background: var(--d3-gray-900, #111827);
      color: var(--d3-ink-0, #fff);
    }
  `,
})
export class PageLoadFailedComponent {
  /** False on a direct link: there is no page behind the message to go back to. */
  readonly canClose = input(false);
  /** Offline: "Retry" waits for the connection and the page retries by itself (BUG-4519). */
  readonly offline = input(false);
  readonly retry = output<void>();
  readonly closed = output<void>();
}
