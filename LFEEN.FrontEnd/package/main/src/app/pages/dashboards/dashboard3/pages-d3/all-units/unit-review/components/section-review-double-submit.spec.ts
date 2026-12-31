import { of, Subject } from 'rxjs';
import { BasicInfoReviewComponent } from './basic-info-review/basic-info-review.component';
import { CancelPolicyReviewComponent } from './cancel-policy-review/cancel-policy-review.component';
import { UnitAccessReviewComponent } from './unit-access-review/unit-access-review.component';
import { UnitDepositReviewComponent } from './unit-deposit-review/unit-deposit-review.component';
import { UnitLicenseReviewComponent } from './unit-license-review/unit-license-review.component';
import { UnitPricingReviewComponent } from './unit-pricing-review/unit-pricing-review.component';
import { UnitTermsReviewComponent } from './unit-terms-review/unit-terms-review.component';

/**
 * BUG-5311: while a section decision is in flight, a second click on reject/approve must not open
 * another confirm dialog nor send a second POST; a failed request unlocks the buttons again.
 * Built without DI (Object.create) — only the members submitDecision touches are stubbed.
 */
type Decision = 'approved' | 'rejected';

interface Case {
  name: string;
  type: any;
  serviceMethod: string;
  decision: Decision;
  state: Record<string, unknown>;
}

const CASES: Case[] = [
  { name: 'pricing',       type: UnitPricingReviewComponent,  serviceMethod: 'reviewUnitPricing',            decision: 'rejected', state: { rejectionNote: 'السعر مرتفع', pricingConfigured: true } },
  { name: 'terms',         type: UnitTermsReviewComponent,    serviceMethod: 'reviewUnitTerms',              decision: 'rejected', state: { finalNotes: 'الشروط غير واضحة' } },
  { name: 'cancel policy', type: CancelPolicyReviewComponent, serviceMethod: 'reviewUnitCancellationPolicy', decision: 'rejected', state: { rejectionNote: 'السياسة غير مناسبة' } },
  { name: 'license',       type: UnitLicenseReviewComponent,  serviceMethod: 'reviewUnitLicense',            decision: 'rejected', state: { rejectionNote: 'الترخيص غير مقروء' } },
  { name: 'access',        type: UnitAccessReviewComponent,   serviceMethod: 'reviewUnitAccess',             decision: 'approved', state: { rejectionNote: '', accessPhotos: [] } },
  { name: 'deposit',       type: UnitDepositReviewComponent,  serviceMethod: 'reviewUnitDeposit',            decision: 'rejected', state: { rejectionNote: 'مبلغ التأمين غير صحيح' } },
  { name: 'basic info',    type: BasicInfoReviewComponent,    serviceMethod: 'reviewUnitBasicData',          decision: 'rejected', state: { finalNotes: 'الوصف ناقص' } },
];

function build(c: Case) {
  const response$ = new Subject<unknown>();
  const unitsService = jasmine.createSpyObj('UnitsService', [c.serviceMethod, 'setReviewDecision']);
  unitsService[c.serviceMethod].and.returnValue(response$);
  const dialog = jasmine.createSpyObj('MatDialog', ['open']);
  dialog.open.and.returnValue({ afterClosed: () => of(true) });
  const toastr = jasmine.createSpyObj('ToastrService', ['success', 'error', 'warning']);
  const router = jasmine.createSpyObj('Router', ['navigate']);

  const cmp = Object.assign(Object.create(c.type.prototype), {
    isReadOnly: false,
    unitId: '20',
    buildingId: '14',
    unitsService,
    dialog,
    toastr,
    router,
    route: {},
    translate: { instant: (k: string) => k },
    destroyRef: { onDestroy: () => () => undefined },
    ...c.state,
  });
  return { cmp, response$, unitsService, dialog, toastr, router };
}

describe('Unit section review — no duplicate decision while submitting (BUG-5311)', () => {
  CASES.forEach(c => {
    describe(c.name, () => {
      it('starts unlocked', () => {
        const { cmp } = build(c);
        expect(cmp.isSubmitting).toBeFalse();
      });

      it('a second click while the first request is pending sends nothing and opens no dialog', () => {
        const { cmp, unitsService, dialog } = build(c);
        cmp.submitDecision(c.decision);
        expect(cmp.isSubmitting).toBeTrue();
        expect(cmp.submittingDecision).toBe(c.decision);

        cmp.submitDecision(c.decision);
        cmp.submitDecision(c.decision === 'approved' ? 'rejected' : 'approved');

        expect(dialog.open).toHaveBeenCalledTimes(1);
        expect(unitsService[c.serviceMethod]).toHaveBeenCalledTimes(1);
      });

      it('success: one decision recorded and the page goes back (unchanged behaviour)', () => {
        const { cmp, response$, unitsService, toastr, router } = build(c);
        cmp.submitDecision(c.decision);
        response$.next({});
        response$.complete();
        expect(unitsService.setReviewDecision).toHaveBeenCalledTimes(1);
        expect(toastr.success).toHaveBeenCalledTimes(1);
        expect(router.navigate).toHaveBeenCalledTimes(1);
      });

      it('error: buttons unlock and a retry sends a new request', () => {
        const { cmp, response$, unitsService, toastr } = build(c);
        cmp.submitDecision(c.decision);
        response$.error({ status: 500 });
        expect(toastr.error).toHaveBeenCalledTimes(1);
        expect(cmp.isSubmitting).toBeFalse();

        unitsService[c.serviceMethod].and.returnValue(new Subject());
        cmp.submitDecision(c.decision);
        expect(unitsService[c.serviceMethod]).toHaveBeenCalledTimes(2);
      });

      it('cancelling the confirm dialog leaves the buttons unlocked', () => {
        const { cmp, unitsService, dialog } = build(c);
        dialog.open.and.returnValue({ afterClosed: () => of(false) });
        cmp.submitDecision(c.decision);
        expect(cmp.isSubmitting).toBeFalse();
        expect(unitsService[c.serviceMethod]).not.toHaveBeenCalled();
      });
    });
  });
});
