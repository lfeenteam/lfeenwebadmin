import { Component, DestroyRef, EventEmitter, Input, OnInit, Output, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { MatDialog } from '@angular/material/dialog';
import {
  BasicDataReviewPayload,
  BasicDataReviewResponse,
  BuildingReviewInfo,
  PropertyBasicDataResponse,
  PropertyBasicDataSnapshot
} from '../../../interfaces/building-card.model';

/** Fields of the basic-data section the admin can see a change in (BUG-4500). */
export type BasicDataChangeField =
  'name' | 'propertyType' | 'usage' | 'viewTypes' | 'spokenLanguages' | 'hasUnitServices' | 'hasLock'
  | 'floors' | 'services' | 'facilities';

/** One line of "what the host changed": current value(s) beside the new one(s). */
export interface BasicDataChangeRow {
  field: BasicDataChangeField | null;
  /** Translation key; null for a field this page doesn't know (rawField is shown). */
  labelKey: string | null;
  rawField: string;
  current: string | null;
  next: string | null;
  added: string[];
  removed: string[];
}

// changedFields uses the backend's property names; a few aliases keep us safe if it
// sends the DTO name instead of the display one. Compared lower-case.
const CHANGE_FIELD_ALIASES: Record<string, BasicDataChangeField> = {
  name: 'name',
  propertytype: 'propertyType', propertytypeid: 'propertyType', propertytypename: 'propertyType',
  usage: 'usage',
  availableviewtypes: 'viewTypes', viewtypes: 'viewTypes',
  spokenlanguages: 'spokenLanguages',
  hasunitservices: 'hasUnitServices',
  haslock: 'hasLock',
  floors: 'floors', numberoffloors: 'floors', numberofunits: 'floors',
  services: 'services',
  facilities: 'facilities'
};

const CHANGE_FIELD_LABELS: Record<BasicDataChangeField, string> = {
  name: 'd3.buildReview.basicInfo.nameLabel',
  propertyType: 'd3.buildReview.basicInfo.typeLabel',
  usage: 'd3.buildReview.basicInfo.usageLabel',
  viewTypes: 'd3.buildReview.basicInfo.viewTypesLabel',
  spokenLanguages: 'd3.buildReview.basicInfo.spokenLanguagesLabel',
  hasUnitServices: 'd3.buildReview.basicInfo.extraServicesTitle',
  hasLock: 'd3.buildReview.basicInfo.pendingUpdate.hasLockLabel',
  floors: 'd3.buildReview.basicInfo.floorsTitle',
  services: 'd3.buildReview.basicInfo.pendingUpdate.servicesLabel',
  facilities: 'd3.buildReview.basicInfo.pendingUpdate.facilitiesLabel'
};

const IDENTITY_FIELDS: BasicDataChangeField[] =
  ['name', 'propertyType', 'usage', 'viewTypes', 'spokenLanguages', 'hasUnitServices', 'hasLock'];
import { ReviewConfirmDialogComponent } from '../review-confirm-dialog/review-confirm-dialog.component';
import { BuildingReviewService } from '../../../services/building-review.service';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ReviewEmptyStateComponent } from 'src/app/components/dashboard3/review-empty-state/review-empty-state.component';
import { CatalogIconComponent } from 'src/app/components/dashboard3/catalog-icon/catalog-icon.component';
import { AppPluralPipe, translatePlural } from 'src/app/pipes/app-plural.pipe';
import { CountUpDirective } from '../../../directives/count-up.directive';
import { REVIEW_REJECTION_REASON_MAX, reviewTextTooLongMessage } from '../../../interfaces/review-text-limits.model';

@Component({
  selector: 'app-review-basic-info',
  standalone: true,
  imports: [CommonModule, FormsModule, TablerIconsModule, TranslateModule, ReviewEmptyStateComponent, CatalogIconComponent, AppPluralPipe, CountUpDirective],
  templateUrl: './review-basic-info.component.html',
  styleUrl: './review-basic-info.component.scss'
})
export class ReviewBasicInfoComponent implements OnInit {
  @Input() building!: BuildingReviewInfo;
  @Input() propertyId = '';
  @Input() readOnly = false;
  @Output() back = new EventEmitter<void>();
  @Output() approve = new EventEmitter<BasicDataReviewResponse>();
  /** Decision already on record for this section (shown when read-only). */
  @Input() sectionStatus: 'pending' | 'accepted' | 'rejected' = 'pending';
  /** Title of the section after this one; null on the last section. */
  @Input() nextTitleKey: string | null = null;
  @Output() next = new EventEmitter<void>();

  private buildingService = inject(BuildingReviewService);
  private translate = inject(TranslateService);
  private toastr = inject(ToastrService);
  private dialog = inject(MatDialog);
  private destroyRef = inject(DestroyRef);

  basicData: PropertyBasicDataResponse | null = null;
  isLoading = false;
  isSubmitting = false;
  rejectionReason = '';
  readonly reasonMax = REVIEW_REJECTION_REASON_MAX;

  ngOnInit(): void {
    // The backend localizes propertyTypeName/usage/service & facility names based on
    // the Accept-Language header (set from the current language at request time), so
    // a language toggle needs a fresh fetch — the strings won't retranslate on their own.
    this.translate.onLangChange
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.loadBasicData());

    this.loadBasicData();
  }

  private loadBasicData(): void {
    if (!this.propertyId) return;

    this.isLoading = true;
    this.buildingService.getPropertyBasicData(this.propertyId).subscribe({
      next: (data) => {
        this.isLoading = false;
        this.basicData = data;
        this.rejectionReason = data.rejectionReason ?? '';
        this.changeRows = this.buildChangeRows(data);
      },
      error: () => {
        this.isLoading = false;
        this.toastr.error(this.translate.instant('d3.toast.errorOp'));
      }
    });
  }

  // ── BUG-4500: a pending edit of a published building ─────────────────────
  /** Current (published) vs. new value of every field the host changed. */
  changeRows: BasicDataChangeRow[] = [];

  /** True while the values on screen are the host's edit and `current` is what guests see. */
  get isPendingUpdate(): boolean {
    return !!this.basicData?.hasPendingChanges && !!this.basicData?.current;
  }

  /** The page block holding a changed field gets a highlight. */
  isBlockChanged(block: 'identity' | 'floors' | 'amenities'): boolean {
    if (!this.isPendingUpdate) return false;
    return this.changeRows.some(row => {
      if (!row.field) return false;
      if (block === 'identity') return IDENTITY_FIELDS.includes(row.field);
      if (block === 'floors') return row.field === 'floors';
      return row.field === 'services' || row.field === 'facilities';
    });
  }

  buildChangeRows(data: PropertyBasicDataResponse): BasicDataChangeRow[] {
    const current = data.current;
    if (!data.hasPendingChanges || !current) return [];

    const rows: BasicDataChangeRow[] = [];
    const seen = new Set<string>();
    for (const raw of data.changedFields ?? []) {
      const name = (raw ?? '').trim();
      if (!name) continue;
      const field = CHANGE_FIELD_ALIASES[name.toLowerCase()] ?? null;
      const dedupeKey = field ?? name.toLowerCase();
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      rows.push(field ? this.changeRow(field, name, current, data) : {
        field: null, labelKey: null, rawField: name, current: null, next: null, added: [], removed: []
      });
    }
    return rows;
  }

  private changeRow(field: BasicDataChangeField, rawField: string,
                    before: PropertyBasicDataSnapshot, after: PropertyBasicDataSnapshot): BasicDataChangeRow {
    const row: BasicDataChangeRow = {
      field, labelKey: CHANGE_FIELD_LABELS[field], rawField, current: null, next: null, added: [], removed: []
    };
    const onOff = (v: boolean | undefined) =>
      this.translate.instant(v ? 'd3.buildReview.layout.enabled' : 'd3.buildReview.layout.disabled');
    const text = (v: string | null | undefined) => (v ?? '').trim() || '—';

    switch (field) {
      case 'name':
        row.current = text(before.name); row.next = text(after.name); break;
      case 'propertyType':
        row.current = text(before.propertyTypeName); row.next = text(after.propertyTypeName); break;
      case 'usage':
        row.current = this.usageLabel(before.usage); row.next = this.usageLabel(after.usage); break;
      case 'hasUnitServices':
        row.current = onOff(before.hasUnitServices); row.next = onOff(after.hasUnitServices); break;
      case 'hasLock':
        row.current = onOff(before.hasLock); row.next = onOff(after.hasLock); break;
      case 'viewTypes':
        this.diffInto(row, (before.availableViewTypes ?? []).map(v => v.name), (after.availableViewTypes ?? []).map(v => v.name)); break;
      case 'spokenLanguages':
        this.diffInto(row,
          (before.spokenLanguages ?? []).map(l => l.displayName?.trim() || l.code),
          (after.spokenLanguages ?? []).map(l => l.displayName?.trim() || l.code)); break;
      case 'services':
        this.diffInto(row, (before.services ?? []).map(s => this.serviceLabel(s)), (after.services ?? []).map(s => this.serviceLabel(s))); break;
      case 'facilities':
        this.diffInto(row, (before.facilities ?? []).map(f => f.facilityTypeName), (after.facilities ?? []).map(f => f.facilityTypeName)); break;
      case 'floors': {
        const floorsLabel = (n: number) => translatePlural(this.translate, 'd3.buildReview.basicInfo.floorsCount', n);
        if ((before.numberOfFloors ?? 0) !== (after.numberOfFloors ?? 0)) {
          row.current = floorsLabel(before.numberOfFloors ?? 0);
          row.next = floorsLabel(after.numberOfFloors ?? 0);
        }
        const floorText = (f: { name: string; unitCount: number }) => `${text(f.name)} (${f.unitCount ?? 0})`;
        this.diffInto(row, (before.floors ?? []).map(floorText), (after.floors ?? []).map(floorText));
        break;
      }
    }
    return row;
  }

  // Compared by content, never by ID or order (the backend doesn't count those as a change).
  // Counted, so two services with the same name still show when one of them goes.
  private diffInto(row: BasicDataChangeRow, before: string[], after: string[]): void {
    const clean = (list: string[]) => list.map(v => (v ?? '').trim()).filter(Boolean);
    const remaining = new Map<string, number>();
    for (const v of clean(before)) remaining.set(v, (remaining.get(v) ?? 0) + 1);
    for (const v of clean(after)) {
      const left = remaining.get(v) ?? 0;
      if (left > 0) remaining.set(v, left - 1);
      else row.added.push(v);
    }
    remaining.forEach((count, v) => { for (let i = 0; i < count; i++) row.removed.push(v); });
  }

  // The price tells apart two services that share a name (e.g. two "Shopping" entries).
  private serviceLabel(service: { displayName: string; isFree: boolean; cost: number | null }): string {
    const name = (service.displayName ?? '').trim();
    if (service.isFree || service.cost == null) return name;
    return `${name} · ${service.cost}`;
  }

  private usageLabel(usage: string | null | undefined): string {
    const value = (usage ?? '').trim();
    if (!value) return '—';
    const key = `d3.buildReview.basicInfo.usageValues.${value}`;
    const label = this.translate.instant(key);
    return label && label !== key ? label : value;
  }

  get controlFeatures() {
    return [
      {
        icon: 'box',
        titleKey: 'd3.buildReview.basicInfo.extraServicesTitle',
        descKey: 'd3.buildReview.basicInfo.extraServicesDesc',
        enabled: !!this.basicData?.hasUnitServices
      }
    ];
  }

  get dir(): 'rtl' | 'ltr' {
    return this.translate.currentLang === 'en' ? 'ltr' : 'rtl';
  }

  get totalUnits(): number {
    return (this.basicData?.floors ?? []).reduce((sum, f) => sum + (f.unitCount ?? 0), 0);
  }

  /** Amenities split for display: highlighted-in-description first. */
  get highlightedAmenities() { return this.amenities.filter(a => a.highlighted); }
  get otherAmenities() { return this.amenities.filter(a => !a.highlighted); }

  /** Floor hovered in the list or the drawing; both light up together. */
  hoveredFloor: string | null = null;

  /** Window marks per floor in the drawing, capped so a big floor still fits. */
  windows(count: number): number[] {
    return Array.from({ length: Math.min(count, 8) }, (_, i) => i);
  }

  get totalFloors(): number {
    return this.basicData?.numberOfFloors ?? 0;
  }

  get floors() {
    return (this.basicData?.floors ?? [])
      .slice()
      .sort((a, b) => a.floorIndex - b.floorIndex)
      .map(floor => ({
        number: String(floor.floorIndex + 1).padStart(2, '0'),
        name: floor.name,
        units: floor.unitCount
      }));
  }

  get viewTypes(): { name: string; iconKey: string | null; iconUrl: string | null }[] {
    return (this.basicData?.availableViewTypes ?? [])
      .map(view => ({ name: view.name?.trim() ?? '', iconKey: view.iconKey ?? null, iconUrl: view.iconUrl ?? null }))
      .filter(view => !!view.name);
  }

  // null → individual-account property (or an older backend): the section is hidden.
  // Kept in the backend's order, which follows the spoken-languages catalog.
  get spokenLanguages(): { code: string; name: string }[] | null {
    const languages = this.basicData?.spokenLanguages;
    if (!languages) return null;
    return languages.map(language => ({
      code: language.code,
      name: language.displayName?.trim() || language.code
    }));
  }

  // iconUrl comes from the backend; the name-matched tabler icon stays as the
  // fallback until every environment sends it.
  get amenities(): { icon: string; iconKey: string | null; iconUrl: string | null; label: string; highlighted: boolean }[] {
    const services = (this.basicData?.services ?? []).map(service => ({
      icon: this.getServiceIcon(service.serviceTypeNameKey),
      iconKey: service.iconKey ?? null,
      iconUrl: service.iconUrl ?? null,
      label: service.displayName,
      highlighted: false
    }));
    const facilities = (this.basicData?.facilities ?? []).map(facility => ({
      icon: this.getFacilityIcon(facility.facilityTypeName),
      iconKey: facility.iconKey ?? null,
      iconUrl: facility.iconUrl ?? null,
      label: facility.facilityTypeName,
      highlighted: facility.isHighlightedInDescription === true
    }));
    return [...services, ...facilities];
  }

  private normalizeIconSearchValue(value: string): string {
    return value
      .toLowerCase()
      .replace(/[أإآ]/g, 'ا')
      .replace(/ة/g, 'ه')
      .replace(/ى/g, 'ي')
      .replace(/[ً-ْ]/g, '')
      .trim();
  }

  private matchIcon(value: string, items: { icon: string; keywords: string[] }[], fallback: string): string {
    const name = this.normalizeIconSearchValue(value);

    return items.find(item =>
      item.keywords.some(keyword => name.includes(this.normalizeIconSearchValue(keyword)))
    )?.icon ?? fallback;
  }

  private getFacilityIcon(facilityTypeName: string): string {
    return this.matchIcon(facilityTypeName, [
      { icon: 'device-tv', keywords: ['tv', 'television', 'screen', 'تلفزيون', 'شاشة', 'شاشه'] },
      { icon: 'wifi', keywords: ['wifi', 'wi-fi', 'internet', 'واي فاي', 'انترنت', 'إنترنت'] },
      { icon: 'snowflake', keywords: ['ac', 'air', 'cool', 'conditioner', 'مكيف', 'تكييف', 'تبريد'] },
      { icon: 'bed', keywords: ['bed', 'mattress', 'سرير', 'مرتبة', 'مرتبه'] },
      { icon: 'table', keywords: ['desk', 'table', 'مكتب', 'طاولة', 'طاوله'] },
      { icon: 'hanger', keywords: ['hanger', 'cloth', 'clothes', 'شماعة', 'شماعه', 'شماعات', 'ملابس'] },
      { icon: 'archive', keywords: ['wardrobe', 'closet', 'cabinet', 'خزانة', 'خزانه', 'دولاب'] },
      { icon: 'layout-sidebar', keywords: ['curtain', 'blind', 'blackout', 'ستائر', 'ستارة', 'ستاره', 'تعتيم'] },
      { icon: 'armchair', keywords: ['sofa', 'couch', 'chair', 'كرسي', 'كنبة', 'كنبه', 'اريكة', 'اريكه'] },
      { icon: 'tools-kitchen-2', keywords: ['kitchen', 'cook', 'restaurant', 'dining', 'مطبخ', 'مطعم', 'طعام', 'سفرة', 'سفره'] },
      { icon: 'ripple', keywords: ['pool', 'swim', 'مسبح', 'حمام سباحة', 'سباحه'] },
      { icon: 'barbell', keywords: ['gym', 'fitness', 'جيم', 'نادي رياضي', 'رياضة', 'رياضه'] },
      { icon: 'car', keywords: ['parking', 'park', 'موقف', 'جراج', 'كراج', 'سيارة', 'سياره'] },
      { icon: 'elevator', keywords: ['elevator', 'lift', 'مصعد', 'اسانسير'] },
      { icon: 'building', keywords: ['balcony', 'terrace', 'شرفة', 'شرفه', 'بلكونة', 'بلكونه', 'تراس'] },
      { icon: 'shower-head', keywords: ['shower', 'دش', 'شاور'] },
      { icon: 'bath', keywords: ['bath', 'bathroom', 'حمام', 'بانيو'] },
      { icon: 'lock', keywords: ['safe', 'lock', 'خزنة', 'خزنه', 'قفل', 'امان', 'أمان'] },
      { icon: 'ironing', keywords: ['iron', 'مكواة', 'مكواه', 'كي'] },
      { icon: 'coffee', keywords: ['coffee', 'kettle', 'قهوة', 'قهوه', 'غلاية', 'غلايه'] },
      { icon: 'fridge', keywords: ['fridge', 'refrigerator', 'ثلاجة', 'ثلاجه'] },
      { icon: 'microwave', keywords: ['microwave', 'oven', 'ميكرويف', 'فرن'] },
      { icon: 'washing-machine', keywords: ['wash', 'laundry', 'washing', 'غسيل', 'غسالة', 'غساله', 'مغسلة', 'مغسله'] }
    ], 'check');
  }

  private getServiceIcon(serviceTypeNameKey: string): string {
    return this.matchIcon(serviceTypeNameKey, [
      { icon: 'sparkles', keywords: ['cleaning', 'clean', 'نظافة', 'نظافه', 'تنظيف'] },
      { icon: 'user-circle', keywords: ['concierge', 'كونسيرج', 'استقبال', 'بواب'] },
      { icon: 'coffee', keywords: ['breakfast', 'فطار', 'افطار', 'إفطار'] },
      { icon: 'soup', keywords: ['lunch', 'dinner', 'meal', 'غداء', 'عشاء', 'وجبة', 'وجبه', 'طعام'] },
      { icon: 'wifi', keywords: ['wifi', 'wi-fi', 'internet', 'واي فاي', 'انترنت', 'إنترنت'] },
      { icon: 'bus', keywords: ['transport', 'shuttle', 'نقل', 'مواصلات', 'حافلة', 'حافله'] },
      { icon: 'washing-machine', keywords: ['laundry', 'wash', 'غسيل', 'مغسلة', 'مغسله'] },
      { icon: 'car', keywords: ['parking', 'موقف', 'جراج', 'كراج'] },
      { icon: 'door-enter', keywords: ['checkin', 'check-in', 'دخول', 'تسجيل وصول'] },
      { icon: 'door-exit', keywords: ['checkout', 'check-out', 'خروج', 'تسجيل مغادرة', 'تسجيل مغادره'] },
      { icon: 'barbell', keywords: ['gym', 'fitness', 'جيم', 'نادي رياضي', 'رياضة', 'رياضه'] }
    ], 'settings');
  }

  confirmDecision(decision: 'Approved' | 'Rejected'): void {
    if (this.isLoading || this.isSubmitting) return;

    const reason = this.rejectionReason.trim();
    if (decision === 'Rejected' && !reason) {
      this.toastr.warning(this.translate.instant('d3.buildReview.basicInfo.rejectionReasonRequired'));
      return;
    }

    const dialogRef = this.dialog.open(ReviewConfirmDialogComponent, {
      width: '440px',
      maxWidth: '92vw',
      panelClass: 'review-confirm-panel',
      data: {
        titleKey: decision === 'Rejected'
          ? 'd3.buildReview.confirm.basicInfoRejectTitle'
          : 'd3.buildReview.confirm.basicInfoApproveTitle',
        messageKey: decision === 'Rejected'
          ? 'd3.buildReview.confirm.basicInfoRejectMessage'
          : 'd3.buildReview.confirm.basicInfoApproveMessage',
        confirmKey: decision === 'Rejected'
          ? 'd3.buildReview.confirm.rejectAction'
          : 'd3.buildReview.confirm.approveAction',
        tone: decision === 'Rejected' ? 'reject' : 'approve'
      }
    });

    dialogRef.afterClosed().subscribe(confirmed => {
      if (confirmed) this.submitDecision(decision);
    });
  }

  private submitDecision(decision: 'Approved' | 'Rejected'): void {
    if (!this.propertyId || this.isSubmitting) return;

    const payload: BasicDataReviewPayload = {
      decision: decision === 'Rejected' ? '2' : '1',
      rejectionReason: decision === 'Rejected' ? this.rejectionReason.trim() : null
    };

    this.isSubmitting = true;
    this.buildingService.submitBasicDataReview(this.propertyId, payload).subscribe({
      next: (response) => {
        this.isSubmitting = false;
        const messageKey = response.decision === 'Rejected'
          ? 'd3.buildReview.basicInfo.rejectSuccess'
          : 'd3.buildReview.basicInfo.approveSuccess';
        this.toastr.success(this.translate.instant(messageKey));
        this.approve.emit(response);
      },
      error: (err) => {
        this.isSubmitting = false;
        const errorCode = err?.error?.code ?? err?.error?.errorCode;
        const messageKey = errorCode === 'REJECTION_REASON_REQUIRED'
          ? 'd3.buildReview.basicInfo.rejectionReasonRequired'
          : 'd3.toast.errorOp';
        this.toastr.error(reviewTextTooLongMessage(errorCode, this.translate) ?? this.translate.instant(messageKey));
      }
    });
  }
}
