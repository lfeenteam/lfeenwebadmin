import { Component, DestroyRef, Input, OnInit, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { UnitsService } from '../../../../../services/units.service';
import { UnitApiDetailItem } from '../../../../../interfaces/unit-card.model';

type StepState = 'approved' | 'rejected' | 'pending' | 'info';

interface Step { key: string; titleKey: string; path: string; state: StepState; }

// Same order, routes and visibility rules as the unit review overview (unit-review.component.ts).
const SECTIONS = [
  { key: 'basicInfo',    path: 'basic-info',    titleKey: 'd3.unitReview.sections.basicInfo.title' },
  { key: 'photos',       path: 'photos',        titleKey: 'd3.unitReview.sections.photos.title' },
  { key: 'terms',        path: 'terms',         titleKey: 'd3.unitReview.sections.terms.title' },
  { key: 'pricing',      path: 'pricing',       titleKey: 'd3.unitReview.sections.pricing.title' },
  { key: 'access',       path: 'access',        titleKey: 'd3.unitReview.sections.access.title' },
  { key: 'cancelPolicy', path: 'cancel-policy', titleKey: 'd3.unitReview.sections.cancelPolicy.title' },
  { key: 'deposit',      path: 'deposit',       titleKey: 'd3.unitReview.sections.deposit.title' },
  { key: 'services',     path: 'services',      titleKey: 'd3.unitReview.sections.services.title' },
  { key: 'license',      path: 'license',       titleKey: 'd3.unitReview.sections.license.title' },
];

// Last loaded unit per id, shared by every section page's stepper. Each section is its own
// route, so without this the bar redrew all nine sections as pending, then renumbered and
// recoloured them once the unit arrived. It is refreshed in the background on every visit.
const lastUnit = new Map<string, UnitApiDetailItem>();

/**
 * Section bar for a unit review section page: back to the overview, "section N of M",
 * the section's status, and connected circles for every section (click to jump).
 * Loads the unit itself, since each section is its own route.
 */
@Component({
  selector: 'app-unit-review-stepper',
  standalone: true,
  imports: [CommonModule, TranslateModule, TablerIconsModule],
  templateUrl: './unit-review-stepper.component.html',
  styleUrl: './unit-review-stepper.component.scss'
})
export class UnitReviewStepperComponent implements OnInit {
  /** Key of the section this page shows (e.g. 'basicInfo'). */
  @Input({ required: true }) current!: string;

  private units = inject(UnitsService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private translate = inject(TranslateService);
  private destroyRef = inject(DestroyRef);

  steps: Step[] = SECTIONS.map(s => ({ ...s, state: 'pending' as StepState }));
  /** False until the unit is known: steps show as neutral placeholders (no numbers / statuses). */
  ready = false;
  /** Drawn from the cache: skip the entrance animations so switching sections feels instant. */
  instant = false;
  unitName = '';
  propertyName = '';

  get currentDir(): 'rtl' | 'ltr' {
    return this.translate.currentLang === 'en' ? 'ltr' : 'rtl';
  }

  get currentStep(): Step | undefined {
    return this.steps.find(s => s.key === this.current);
  }

  get position(): number {
    return this.steps.findIndex(s => s.key === this.current) + 1;
  }

  ngOnInit(): void {
    const unitId = this.route.snapshot.paramMap.get('unitId');
    if (!unitId) return;
    const cached = lastUnit.get(unitId);
    if (cached) {
      this.instant = true;
      this.apply(cached);
    }
    this.units.getUnitById(unitId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: d => {
          lastUnit.set(unitId, d);
          this.apply(d);
        },
        // BUG-3839: no unit, no statuses. Keep the circles neutral (still clickable) instead of
        // claiming "section N of 9 · awaiting decision". A missing / forbidden unit also drops
        // its stale cache entry; other failures keep the last known unit if there is one.
        error: (err) => {
          if (err?.status === 404 || err?.status === 403) {
            lastUnit.delete(unitId);
            this.reset();
          }
        }
      });
  }

  private reset(): void {
    this.ready = false;
    this.instant = false;
    this.unitName = '';
    this.propertyName = '';
    this.steps = SECTIONS.map(s => ({ ...s, state: 'pending' as StepState }));
  }

  private apply(d: UnitApiDetailItem): void {
    this.ready = true;
    this.unitName = d.name ?? `${d.unitTypeName} ${d.apartmentNumberInFloor}`;
    this.propertyName = d.propertyName ?? '';
    const depositInfo = !!d.depositSection && !d.hasSecurityDeposit;
    this.steps = SECTIONS
      .filter(s => {
        if (s.key === 'license') return d.licenseApplicable;
        if (s.key === 'deposit') return !!d.depositSection;
        if (s.key === 'services') return !!d.servicesSection || !!d.hasAdditionalServices;
        return true;
      })
      .map(s => {
        const informational = (s.key === 'deposit' && depositInfo) || (s.key === 'services' && !d.servicesApplicable);
        return { ...s, state: informational ? 'info' : this.state(this.decision(d, s.key)) };
      });
  }

  private state(decision: string): StepState {
    return decision === 'Approved' ? 'approved' : decision === 'Rejected' ? 'rejected' : 'pending';
  }

  private decision(d: UnitApiDetailItem, key: string): string {
    switch (key) {
      case 'basicInfo':    return d.basicDataSection.decision;
      case 'photos':       return d.photosSection.decision;
      case 'terms':        return d.termsSection.decision;
      case 'pricing':      return d.pricingSection.decision;
      case 'access': {
        const instr = d.accessSection.decision;
        const photos = d.accessPhotosSection?.decision ?? instr;
        if (instr === 'Rejected' || photos === 'Rejected') return 'Rejected';
        if (instr === 'Approved' && photos === 'Approved') return 'Approved';
        return 'Pending';
      }
      case 'cancelPolicy': return d.cancellationPolicySection.decision;
      case 'deposit':      return d.depositSection?.decision ?? 'Pending';
      case 'services':     return d.servicesSection?.decision ?? 'Pending';
      case 'license':      return d.licenseSection?.decision ?? 'Pending';
      default:             return 'Pending';
    }
  }

  /** Same rule as the overview: approved / informational sections open read-only; a view-only visit stays view-only. */
  open(step: Step): void {
    if (step.key === this.current) return;
    const viewOnly = this.route.snapshot.queryParamMap.get('mode') === 'view' || step.state === 'approved' || step.state === 'info';
    this.router.navigate(['..', step.path], { relativeTo: this.route, ...(viewOnly ? { queryParams: { mode: 'view' } } : {}) });
  }

  back(): void {
    this.router.navigate(['..'], { relativeTo: this.route, queryParamsHandling: 'preserve' });
  }
}
