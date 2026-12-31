import { A11yModule } from '@angular/cdk/a11y';
import { Component, HostListener, computed, input, output } from '@angular/core';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { RideRiderTermsBody } from '../../../interfaces/ride-rider-terms.model';
import { TermsDiffLine, diffTermsLines } from '../ride-rider-terms-format';

interface DiffSection {
  key: 'ar' | 'en';
  /** The direction of the terms' own lines in this language. */
  dir: 'rtl' | 'ltr';
  titleBefore: string;
  titleAfter: string;
  lines: TermsDiffLine[];
  added: number;
  removed: number;
}

/**
 * The draft's changes against the published version in force, before publishing: per language, the
 * title when it changed and the text line by line (added in green, removed struck through in red).
 * Front end only: the parent reads the published version (the API's own get) and passes both texts.
 */
@Component({
  selector: 'app-ride-rider-terms-compare-dialog',
  standalone: true,
  imports: [A11yModule, TranslateModule, TablerIconsModule],
  template: `
    <div class="rd-scrim" (click)="close()"></div>
    <div class="rd-dialog rrt-compare" role="dialog" aria-modal="true" aria-labelledby="rrt-compare-title"
         cdkTrapFocus [cdkTrapFocusAutoCapture]="true">
      <div class="rd-dialog-head">
        <div class="rd-dialog-titles">
          <h2 id="rrt-compare-title">{{ 'd3.ride.riderTerms.editor.compare.title' | translate: { v: version() } }}</h2>
          <span class="rd-dialog-sub">{{ 'd3.ride.riderTerms.editor.compare.sub' | translate }}</span>
        </div>
      </div>

      @if (failed()) {
        <p class="rd-alert rrt-compare-error" role="alert"><i-tabler name="alert-triangle" class="icon-16" aria-hidden="true"></i-tabler>{{ 'd3.ride.riderTerms.editor.compare.failed' | translate }}</p>
      } @else if (!before()) {
        <p class="rrt-compare-loading" role="status"><span class="rd-spinner is-dark" aria-hidden="true"></span>{{ 'd3.ride.riderTerms.editor.compare.loading' | translate }}</p>
      } @else {
        @for (s of sections(); track s.key) {
          <section class="rrt-diff-sec">
            <div class="rrt-diff-head">
              <strong>{{ 'd3.ride.riderTerms.editor.compare.' + s.key | translate }}</strong>
              <span>{{ 'd3.ride.riderTerms.editor.compare.summary' | translate: { added: s.added, removed: s.removed } }}</span>
            </div>
            <!-- Only the terms' own lines take their language's direction; the labels and "no change"
                 are the page's own words and keep the page's direction. -->
            <div class="rrt-diff">
              <!-- The title (only when it changed), then the text, each under its own label. -->
              @if (s.titleBefore !== s.titleAfter) {
                <div class="rrt-diff-block">
                  <span class="rrt-diff-label">{{ 'd3.ride.riderTerms.editor.compare.titleLabel' | translate }}</span>
                  @if (s.titleBefore) { <span class="rrt-dl is-del" [attr.dir]="s.dir">{{ s.titleBefore }}</span> }
                  @if (s.titleAfter) { <span class="rrt-dl is-add" [attr.dir]="s.dir">{{ s.titleAfter }}</span> }
                </div>
              }
              <div class="rrt-diff-block">
                <span class="rrt-diff-label">{{ 'd3.ride.riderTerms.editor.compare.textLabel' | translate }}</span>
                @if (s.added || s.removed) {
                  @for (l of s.lines; track $index) {
                    <span class="rrt-dl" [attr.dir]="s.dir" [class.is-add]="l.kind === 'add'" [class.is-del]="l.kind === 'del'" [class.is-same]="l.kind === 'same'">{{ l.text }}</span>
                  }
                } @else {
                  <span class="rrt-diff-same">{{ 'd3.ride.riderTerms.editor.compare.same' | translate }}</span>
                }
              </div>
            </div>
          </section>
        }
      }

      <div class="rd-dialog-actions">
        <button type="button" class="rd-btn rd-btn-ghost" cdkFocusInitial (click)="close()">{{ 'd3.ride.riderTerms.editor.compare.close' | translate }}</button>
      </div>
    </div>
  `,
  styleUrls: ['../../driver-terms/ride-driver-terms.component.scss', '../ride-rider-terms.component.scss'],
})
export class RideRiderTermsCompareDialogComponent {
  /** The published version in force. */
  readonly version = input.required<number>();
  /** Its text; null while it loads. */
  readonly before = input<RideRiderTermsBody | null>(null);
  /** The draft as typed now. */
  readonly after = input.required<RideRiderTermsBody>();
  readonly failed = input(false);
  readonly closed = output<void>();

  /** The page's language first. */
  readonly first = input<'ar' | 'en'>('ar');

  readonly sections = computed<DiffSection[]>(() => {
    const b = this.before();
    if (!b) return [];
    const a = this.after();
    const langs: ('ar' | 'en')[] = this.first() === 'en' ? ['en', 'ar'] : ['ar', 'en'];
    return langs.map((key): DiffSection => {
      const lines = diffTermsLines(key === 'ar' ? b.bodyAr : b.bodyEn, key === 'ar' ? a.bodyAr : a.bodyEn);
      return {
        key,
        dir: key === 'ar' ? 'rtl' : 'ltr',
        titleBefore: (key === 'ar' ? b.titleAr : b.titleEn).trim(),
        titleAfter: (key === 'ar' ? a.titleAr : a.titleEn).trim(),
        lines,
        added: lines.filter((l) => l.kind === 'add').length,
        removed: lines.filter((l) => l.kind === 'del').length,
      };
    });
  });

  @HostListener('document:keydown.escape', ['$event'])
  onEscape(e: KeyboardEvent): void {
    if (!e.defaultPrevented) this.close();
  }

  close(): void {
    this.closed.emit();
  }
}
