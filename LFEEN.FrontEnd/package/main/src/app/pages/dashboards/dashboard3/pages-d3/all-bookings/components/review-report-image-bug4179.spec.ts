import { ComponentFixture, TestBed } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { MAT_DIALOG_DATA, MatDialog, MatDialogRef } from '@angular/material/dialog';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { of, throwError } from 'rxjs';
import { TablerIconsModule } from 'angular-tabler-icons';
import {
  IconAlertTriangle, IconArrowBackUp, IconBan, IconClock, IconDeviceMobile, IconEye, IconEyeOff,
  IconFlag, IconHome, IconPhotoOff, IconRefresh, IconUser, IconX,
} from 'angular-tabler-icons/icons';
import { BookingService } from '../services/booking.service';
import { ReviewReportItem } from '../interfaces/review-report.model';
import { ApproveReviewDialogComponent } from './approve-review-dialog/approve-review-dialog.component';
import { ReviewReportsComponent } from './review-reports/review-reports.component';

/**
 * BUG-4179 — a report targets the whole section (comment + image). The queue shows the section's
 * image (even while hidden) and an approve on a section with an image works without a blocked word;
 * a text-only section keeps the old rules (word required, and it must be in the comment).
 */
const ICONS = {
  IconAlertTriangle, IconArrowBackUp, IconBan, IconClock, IconDeviceMobile, IconEye, IconEyeOff,
  IconFlag, IconHome, IconPhotoOff, IconRefresh, IconUser, IconX,
};

const IMG = 'https://cdn.example.com/review/photo.jpg';

const base: ReviewReportItem = {
  bookingReviewId: 14,
  reviewExternalId: '740251ee-0000-0000-0000-000000000000',
  targetField: 'Host',
  commentText: 'المضيف محترم والمكان ممتاز',
  reportCount: 1,
  isHighPriority: false,
  reasons: [],
  firstReportedAt: '2026-12-15T10:00:00Z',
  lastReportedAt: '2026-12-15T10:00:00Z',
};

/** Image-only, auto-hidden after 5 reports — screenshot 1/2 of the bug. */
const IMAGE_ONLY: ReviewReportItem = {
  ...base, targetField: 'Unit', commentText: '', imageUrl: IMG, reportCount: 5, isHighPriority: true,
  reasons: ['صورة غير لائقة'],
};
const IMAGE_AND_TEXT: ReviewReportItem = { ...base, imageUrl: IMG, reasons: ['الصورة فيها إعلان'] };
/** Exactly what the API returned before the fix — no imageUrl key at all. */
const TEXT_ONLY_LEGACY: ReviewReportItem = { ...base };
const TEXT_ONLY_NULL: ReviewReportItem = { ...base, imageUrl: null };

const K = 'd3.bookings.reviewReports';

describe('BUG-4179 — reported section image + optional blocked word', () => {
  let translate: TranslateService;

  describe('approve dialog', () => {
    let fixture: ComponentFixture<ApproveReviewDialogComponent>;
    let approve: jasmine.Spy;
    let close: jasmine.Spy;
    let toastSuccess: jasmine.Spy;

    function open(item: ReviewReportItem, result: any = of(true)): HTMLElement {
      approve = jasmine.createSpy('approveReviewReport').and.returnValue(result);
      close = jasmine.createSpy('close');
      toastSuccess = jasmine.createSpy('success');
      TestBed.configureTestingModule({
        imports: [ApproveReviewDialogComponent, NoopAnimationsModule, TranslateModule.forRoot(), TablerIconsModule.pick(ICONS)],
        providers: [
          { provide: MAT_DIALOG_DATA, useValue: item },
          { provide: MatDialogRef, useValue: { close } },
          { provide: BookingService, useValue: { approveReviewReport: approve } },
          { provide: ToastrService, useValue: { success: toastSuccess, info: () => {}, error: () => {} } },
        ],
      }).overrideComponent(ApproveReviewDialogComponent, { set: { styleUrl: undefined, styles: [] } });
      translate = TestBed.inject(TranslateService);
      translate.use('ar');
      fixture = TestBed.createComponent(ApproveReviewDialogComponent);
      fixture.detectChanges();
      return fixture.nativeElement as HTMLElement;
    }

    const q = (el: HTMLElement, id: string) => el.querySelector(`[data-testid=${id}]`) as HTMLElement | null;
    const confirmBtn = (el: HTMLElement) => q(el, 'approve-confirm') as HTMLButtonElement;

    function type(word: string): void {
      fixture.componentInstance.blockedWord = word;
      fixture.detectChanges();
    }

    it('image-only: shows the image, no empty comment box / word field, and confirm is enabled', () => {
      const el = open(IMAGE_ONLY);
      const img = q(el, 'approve-image');
      expect(img).not.toBeNull();
      expect(img!.getAttribute('href')).toBe(IMG);
      expect(img!.querySelector('img')!.getAttribute('src')).toBe(IMG);
      expect(q(el, 'approve-comment')).toBeNull();
      expect(el.querySelector('#blocked-word-input')).toBeNull();
      expect(confirmBtn(el).disabled).toBeFalse();
      expect(confirmBtn(el).textContent!.trim()).toBe(`${K}.approveDialog.confirmBtnDelete`);
      expect(q(el, 'approve-warning-desc')!.textContent!.trim()).toBe(`${K}.approveDialog.warningDescImageOnly`);
    });

    it('image-only: confirm sends an empty blockedWord and closes as approved', () => {
      const el = open(IMAGE_ONLY);
      confirmBtn(el).click();
      expect(approve).toHaveBeenCalledOnceWith(14, 'Unit', '');
      expect(toastSuccess).toHaveBeenCalledWith(`${K}.toast.approvedNoWord`);
      expect(close).toHaveBeenCalledWith('approved');
    });

    it('image + text: word is optional — enabled when empty, sends "" ', () => {
      const el = open(IMAGE_AND_TEXT);
      expect(q(el, 'approve-image')).not.toBeNull();
      expect(q(el, 'approve-comment')).not.toBeNull();
      expect(q(el, 'approve-word-optional')).not.toBeNull();
      expect(confirmBtn(el).disabled).toBeFalse();
      confirmBtn(el).click();
      expect(approve).toHaveBeenCalledOnceWith(14, 'Host', '');
    });

    it('image + text: a typed word must still be in the comment (notInComment / tooShort disable)', () => {
      const el = open(IMAGE_AND_TEXT);
      type('كلمةغيرموجودة');
      expect(fixture.componentInstance.blockedWordError).toBe('notInComment');
      expect(confirmBtn(el).disabled).toBeTrue();
      type('مح');
      expect(fixture.componentInstance.blockedWordError).toBe('tooShort');
      expect(confirmBtn(el).disabled).toBeTrue();
    });

    it('image + text: a valid word is sent and the button says it will be blocked', () => {
      const el = open(IMAGE_AND_TEXT);
      type('محترم');
      expect(confirmBtn(el).disabled).toBeFalse();
      expect(confirmBtn(el).textContent!.trim()).toBe(`${K}.approveDialog.confirmBtn`);
      confirmBtn(el).click();
      expect(approve).toHaveBeenCalledOnceWith(14, 'Host', 'محترم');
      expect(toastSuccess).toHaveBeenCalledWith(`${K}.toast.approved`);
    });

    [['no imageUrl key (old API)', TEXT_ONLY_LEGACY], ['imageUrl: null', TEXT_ONLY_NULL]].forEach(([label, item]) => {
      it(`text-only (${label}): unchanged — no image, word required, original wording`, () => {
        const el = open(item as ReviewReportItem);
        expect(q(el, 'approve-image')).toBeNull();
        expect(q(el, 'approve-word-optional')).toBeNull();
        expect(el.querySelector('#blocked-word-input')).not.toBeNull();
        expect(confirmBtn(el).disabled).toBeTrue();
        expect(confirmBtn(el).textContent!.trim()).toBe(`${K}.approveDialog.confirmBtn`);
        expect(el.querySelector('.dialog-title')!.textContent!.trim()).toBe(`${K}.approveDialog.title`);
        type('غيرموجودة');
        expect(confirmBtn(el).disabled).toBeTrue();
        type('محترم');
        expect(confirmBtn(el).disabled).toBeFalse();
        confirmBtn(el).click();
        expect(approve).toHaveBeenCalledOnceWith(14, 'Host', 'محترم');
      });
    });

    it('the API refusing the word (e.g. core says REQUIRED) still shows under the field', () => {
      const el = open(IMAGE_AND_TEXT, throwError(() => ({
        status: 400, error: { errorCode: 'BOOKING_REVIEW_REPORT_BLOCKED_WORD_REQUIRED', message: 'x' },
      })));
      confirmBtn(el).click();
      fixture.detectChanges();
      expect(fixture.componentInstance.serverError).toBe(`${K}.approveDialog.errors.required`);
      expect(close).not.toHaveBeenCalled();
    });

    it('a broken image shows a fallback, still linking to the full image', () => {
      const el = open(IMAGE_ONLY);
      el.querySelector('[data-testid=approve-image] img')!.dispatchEvent(new Event('error'));
      fixture.detectChanges();
      expect(q(el, 'approve-image')!.querySelector('img')).toBeNull();
      expect(q(el, 'approve-image')!.getAttribute('href')).toBe(IMG);
    });
  });

  describe('queue card', () => {
    let fixture: ComponentFixture<ReviewReportsComponent>;
    let dialogOpen: jasmine.Spy;

    function render(items: ReviewReportItem[]): HTMLElement {
      dialogOpen = jasmine.createSpy('open').and.returnValue({ afterClosed: () => of(undefined) });
      TestBed.configureTestingModule({
        imports: [ReviewReportsComponent, NoopAnimationsModule, TranslateModule.forRoot(), TablerIconsModule.pick(ICONS)],
        providers: [
          { provide: BookingService, useValue: { getReviewReports: () => of(items) } },
          { provide: ToastrService, useValue: { success: () => {}, info: () => {}, error: () => {} } },
        ],
      })
        .overrideComponent(ReviewReportsComponent, { set: { styleUrl: undefined, styles: [] } });
      TestBed.inject(TranslateService).use('ar');
      fixture = TestBed.createComponent(ReviewReportsComponent);
      // The component's own MatDialog instance — the reject dialog is only inspected, never shown.
      (fixture.componentInstance as unknown as { dialog: MatDialog }).dialog.open = dialogOpen;
      fixture.componentInstance.canModerate = true;
      fixture.detectChanges();
      return fixture.nativeElement as HTMLElement;
    }

    const cards = (el: HTMLElement) => Array.from(el.querySelectorAll('.report-card')) as HTMLElement[];

    it('image-only hidden section: image shown, no empty comment box', () => {
      const [card] = cards(render([IMAGE_ONLY]));
      const link = card.querySelector('[data-testid=report-image]')!;
      expect(link.getAttribute('href')).toBe(IMG);
      expect(link.getAttribute('target')).toBe('_blank');
      expect(link.getAttribute('rel')).toContain('noopener');
      expect(card.querySelector('img')!.getAttribute('src')).toBe(IMG);
      expect(card.querySelector('.comment-text')).toBeNull();
    });

    it('image + text: both the comment and the image', () => {
      const [card] = cards(render([IMAGE_AND_TEXT]));
      expect(card.querySelector('.comment-text')!.textContent).toContain('المضيف محترم');
      expect(card.querySelector('[data-testid=report-image]')).not.toBeNull();
    });

    it('text-only (old API shape / null): exactly as before — comment, no image', () => {
      const all = cards(render([TEXT_ONLY_LEGACY, { ...TEXT_ONLY_NULL, targetField: 'App' }]));
      expect(all.length).toBe(2);
      all.forEach(card => {
        expect(card.querySelector('.comment-text')!.textContent).toContain('المضيف محترم');
        expect(card.querySelector('[data-testid=report-image]')).toBeNull();
      });
    });

    it('reject on a hidden image section warns that the image comes back too', () => {
      const el = render([IMAGE_ONLY, { ...TEXT_ONLY_LEGACY, isHighPriority: true }]);
      const rejectButtons = el.querySelectorAll<HTMLButtonElement>('.action-btn.reject');
      rejectButtons[0].click();
      expect(dialogOpen.calls.mostRecent().args[1].data.message).toBe(`${K}.rejectDialog.messageHiddenWithImage`);
      rejectButtons[1].click();
      expect(dialogOpen.calls.mostRecent().args[1].data.message).toBe(`${K}.rejectDialog.messageHidden`);
    });

    it('a broken thumbnail falls back without breaking the card', () => {
      const el = render([IMAGE_ONLY]);
      el.querySelector('[data-testid=report-image] img')!.dispatchEvent(new Event('error'));
      fixture.detectChanges();
      expect(el.querySelector('[data-testid=report-image-error]')).not.toBeNull();
    });
  });
});
