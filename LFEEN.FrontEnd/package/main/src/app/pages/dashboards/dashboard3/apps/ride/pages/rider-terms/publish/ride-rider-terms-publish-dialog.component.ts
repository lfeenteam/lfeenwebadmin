import { A11yModule } from '@angular/cdk/a11y';
import { Component, HostListener, input, output, signal } from '@angular/core';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';

/**
 * TAS-3815: the confirmation before publishing a rider terms version. Publishing makes every rider
 * accept it on their next trip request, and the relay sends confirm: true on its own, so this
 * dialog is the real confirmation: "Publish" stays off until the admin ticks that they understand.
 * The parent calls the API and passes `busy` / `error` back. Styled by the captain terms' sheet
 * (same dialog, rider words).
 */
@Component({
  selector: 'app-ride-rider-terms-publish-dialog',
  standalone: true,
  imports: [A11yModule, TranslateModule, TablerIconsModule],
  template: `
    <div class="rd-scrim" (click)="close()"></div>
    <div class="rd-dialog rdt-publish rrt-publish" role="dialog" aria-modal="true" aria-labelledby="rrt-publish-title"
         cdkTrapFocus [cdkTrapFocusAutoCapture]="true">
      <div class="rd-dialog-head">
        <span class="rdt-publish-icon" aria-hidden="true"><i-tabler name="alert-triangle" class="icon-20"></i-tabler></span>
        <div class="rd-dialog-titles">
          <h2 id="rrt-publish-title">{{ 'd3.ride.riderTerms.publish.title' | translate: { v: version() } }}</h2>
          <span class="rd-dialog-sub">{{ 'd3.ride.riderTerms.publish.text' | translate }}</span>
        </div>
      </div>

      <ul class="rdt-impact">
        <li><i-tabler name="file-certificate" class="icon-16" aria-hidden="true"></i-tabler>
          @if (replaces()) { {{ 'd3.ride.riderTerms.publish.replaces' | translate: { v: replaces() } }} }
          @else { {{ 'd3.ride.riderTerms.publish.first' | translate }} }
        </li>
        <li><i-tabler name="users" class="icon-16" aria-hidden="true"></i-tabler>{{ 'd3.ride.riderTerms.publish.everyRider' | translate }}</li>
        <li><i-tabler name="lock" class="icon-16" aria-hidden="true"></i-tabler>{{ 'd3.ride.riderTerms.publish.locked' | translate }}</li>
      </ul>

      <label class="rdt-ack" [class.is-on]="ack()">
        <input type="checkbox" cdkFocusInitial [checked]="ack()" [disabled]="busy()" (change)="ack.set($any($event.target).checked)">
        <span>{{ 'd3.ride.riderTerms.publish.ack' | translate }}</span>
      </label>

      @if (error()) { <p class="rd-alert rrt-publish-error" role="alert"><i-tabler name="alert-triangle" class="icon-16" aria-hidden="true"></i-tabler>{{ error() }}</p> }

      <div class="rd-dialog-actions">
        <button type="button" class="rd-btn rd-btn-ghost" (click)="close()" [disabled]="busy()">{{ 'd3.ride.riderTerms.cancel' | translate }}</button>
        <button type="button" class="rd-btn rdt-publish-go" (click)="go()" [disabled]="!ack() || busy()">
          @if (busy()) { <span class="rd-spinner" aria-hidden="true"></span> } @else { <i-tabler name="send" class="icon-16" aria-hidden="true"></i-tabler> }
          {{ 'd3.ride.riderTerms.publish.confirm' | translate }}
        </button>
      </div>
    </div>
  `,
  styleUrls: ['../../driver-terms/ride-driver-terms.component.scss'],
})
export class RideRiderTermsPublishDialogComponent {
  readonly version = input.required<number>();
  /** The version in force now, which this one replaces; null when none is published yet. */
  readonly replaces = input<number | null>(null);
  readonly busy = input(false);
  readonly error = input<string | null>(null);

  readonly confirmed = output<void>();
  readonly cancelled = output<void>();

  readonly ack = signal(false);

  // BUG-5222: cdkTrapFocus (auto-capture) puts focus on the tick box once the dialog is on the page,
  // keeps Tab inside it, and gives focus back to the "Publish" button when it closes.

  /** BUG-5222: Esc closes the dialog wherever focus is (not while publishing). */
  @HostListener('document:keydown.escape', ['$event'])
  onEscape(e: KeyboardEvent): void {
    if (!e.defaultPrevented) this.close();
  }

  go(): void {
    if (this.ack() && !this.busy()) this.confirmed.emit();
  }

  close(): void {
    if (!this.busy()) this.cancelled.emit();
  }
}
