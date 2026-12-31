import { Component, OnInit, OnDestroy, inject } from '@angular/core';
import { Subscription } from 'rxjs';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { MatDialog } from '@angular/material/dialog';
import { MaterialModule } from 'src/app/material.module';
import { ReviewConfirmDialogComponent } from '../../../../build-review/review-confirm-dialog/review-confirm-dialog.component';
import { UnitReviewDecision, UnitsService } from '../../../../../services/units.service';
import { PermissionService } from '../../../../../services/permission.service';
import { REVIEW_PERMISSION } from 'src/app/guards/page-access';
import {
  UnitBasicDataFacility,
  UnitBasicDataResponse,
  UnitBasicDataRoom,
  UnitBasicDataService,
  UnitAmenityItem,
  UnitRoomBed,
  UnitRoomSection,
  UnitSubArea
} from '../../../../../interfaces/unit-card.model';
import { PageBreadcrumbTrailService } from '../../../../../services/page-breadcrumb-trail.service';
import { ReviewEmptyStateComponent } from 'src/app/components/dashboard3/review-empty-state/review-empty-state.component';
import { CatalogIconComponent } from 'src/app/components/dashboard3/catalog-icon/catalog-icon.component';
import { UnitLoadStateComponent } from 'src/app/components/dashboard3/unit-load-state/unit-load-state.component';
import { UnitReviewStepperComponent } from '../unit-review-stepper/unit-review-stepper.component';
import { actionErrorMessage, classifyLoadError, LoadFailure } from '../../../../../utils/api-error.util';
import { REVIEW_REJECTION_REASON_MAX } from '../../../../../interfaces/review-text-limits.model';
import { ToastrService } from 'ngx-toastr';
import { sectionDecisionMessage } from '../../section-decision-message';

@Component({
  selector: 'app-basic-info-review',
  standalone: true,
  imports: [CommonModule, FormsModule, TablerIconsModule, TranslateModule, MaterialModule, ReviewEmptyStateComponent, CatalogIconComponent, UnitLoadStateComponent, UnitReviewStepperComponent],
  templateUrl: './basic-info-review.component.html',
  styleUrls: ['./basic-info-review.component.scss', './basic-info-layout.scss']
})
export class BasicInfoReviewComponent implements OnInit, OnDestroy {
  private langSub?: Subscription;
  unitData: UnitBasicDataResponse | null = null;
  dynamicRooms: UnitRoomSection[] = [];
  finalNotes = '';
  /** BUG-3848: column limit of the section rejection reason this field is sent as. */
  readonly reasonMax = REVIEW_REJECTION_REASON_MAX;
  buildingId = '';
  unitId = '';
  isLoading = false;
  isReadOnly = false;
  /** BUG-5311: the decision in flight; locks both buttons so a second click can't send a duplicate. */
  submittingDecision: UnitReviewDecision | null = null;
  get isSubmitting(): boolean { return this.submittingDecision != null; }
  private perms = inject(PermissionService);
  // The page body (and its approve/reject buttons) renders only once this is 'loaded'.
  loadState: 'loaded' | LoadFailure = 'loaded';

  constructor(
    private route: ActivatedRoute,
    private router: Router,
    private unitsService: UnitsService,
    private translate: TranslateService,
    private dialog: MatDialog,
    private pageBreadcrumbTrail: PageBreadcrumbTrailService,
    private toastr: ToastrService
  ) {}

  get currentDir(): 'rtl' | 'ltr' {
    return this.translate.currentLang === 'en' ? 'ltr' : 'rtl';
  }

  get unitTitle(): string { return this.unitData?.title ?? ''; }

  get unitLocation(): string {
    return [this.unitData?.propertyName, this.unitData?.district].filter(Boolean).join(' - ');
  }

  get unitNumber(): string { return String(this.unitData?.apartmentNumberInFloor ?? ''); }
  get unitType(): string   { return this.unitData?.unitTypeName ?? ''; }
  get unitTypeIconUrl(): string | null { return this.unitData?.unitTypeIconUrl ?? null; }
  get unitTypeIconKey(): string | null { return this.unitData?.unitTypeIconKey ?? null; }
  get unitFloor(): string  { return String(this.unitData?.floorNumber ?? ''); }

  get unitArea(): string {
    if (this.unitData?.sizeM == null) return '';
    const unit = this.translate.currentLang === 'en' ? 'm²' : 'م²';
    return `${this.unitData.sizeM} ${unit}`;
  }

  // Admin maxGuests is still the adult capacity (legacy), so it's only a fallback here.
  get adultCapacity(): string {
    const adults = this.unitData?.adultCapacity ?? this.unitData?.maxGuests;
    return adults != null ? String(adults) : '';
  }

  get childrenCapacity(): number { return this.unitData?.childrenCapacity ?? 0; }

  get childrenAllowed(): boolean { return this.childrenCapacity > 0; }

  // Null while children are allowed means legacy pricing rows saved without an age.
  get maxChildAge(): number | null {
    return this.unitData?.maxChildAge ?? null;
  }

  get unitDescription(): string { return this.unitData?.description?.trim() ?? ''; }

  // BUG-4172: null → the Admin API doesn't send the field yet, so the section stays
  // hidden; [] → no views of its own, so the guest sees the property's views.
  get unitViewTypes(): { name: string; iconKey: string | null; iconUrl: string | null }[] | null {
    const views = this.unitData?.viewTypes;
    if (!Array.isArray(views)) return null;
    return views
      .map(view => ({ name: view.name?.trim() ?? '', iconKey: view.iconKey ?? null, iconUrl: view.iconUrl ?? null }))
      .filter(view => !!view.name);
  }

  get unitFacilities(): string[] {
    return this.unitData?.facilities.map(f => f.facilityTypeName) ?? [];
  }

  // Only the Wi-Fi facility carries these — every other facility has them null.
  get wifiFacility(): { wifiSsid: string | null; wifiPassword: string | null } | undefined {
    return this.unitData?.facilities.find(f => f.wifiSsid != null || f.wifiPassword != null);
  }

  get unitServices(): UnitBasicDataService[] { return this.unitData?.services ?? []; }

  get hasRoomsData(): boolean {
    return this.dynamicRooms.length > 0 || this.unitFacilities.length > 0 || this.unitServices.length > 0;
  }

  ngOnInit(): void {
    this.buildingId = this.route.snapshot.paramMap.get('buildingId') ?? '';
    this.unitId     = this.route.snapshot.paramMap.get('unitId')     ?? '';
    this.isReadOnly = this.route.snapshot.queryParamMap.get('mode') === 'view'
      // BUG-2739: no section decision for an admin who can't write units.
      || !this.perms.has(REVIEW_PERMISSION.unit);

    this.loadData();

    this.langSub = this.translate.onLangChange.subscribe(() => {
      if (this.unitData) {
        this.dynamicRooms = this.mapRooms(this.unitData.rooms);
      }
    });
  }

  loadData(): void {
    if (!this.unitId) {
      this.loadState = 'notFound';
      return;
    }
    this.isLoading = true;
    this.loadState = 'loaded';
    this.unitsService.getUnitBasicData(this.unitId).subscribe({
      next: (data) => {
        this.unitData     = data;
        this.dynamicRooms = this.mapRooms(data.rooms);
        this.isLoading    = false;
        const lang = this.translate.currentLang || 'ar';
        this.pageBreadcrumbTrail.set([
          { label: data.title ?? '', translate: false, route: ['/', lang, 'd3', 'unit-review', this.buildingId, this.unitId] }
        ]);
      },
      error: (err) => {
        this.unitData  = null;
        this.loadState = classifyLoadError(err);
        this.isLoading = false;
      }
    });
  }

  ngOnDestroy(): void {
    this.langSub?.unsubscribe();
    this.pageBreadcrumbTrail.clear();
  }

  getServiceLabel(service: UnitBasicDataService): string {
    return service.displayName;
  }

  onBack(): void {
    this.router.navigate(['../'], { relativeTo: this.route });
  }

  toggleRoom(room: UnitRoomSection): void {
    room.isOpen = !room.isOpen;
  }

  submitDecision(decision: UnitReviewDecision): void {
    if (this.isReadOnly || this.isSubmitting) return;
    if (!this.unitId) return;
    const isApprove = decision === 'approved';
    const dialogRef = this.dialog.open(ReviewConfirmDialogComponent, {
      width: '440px',
      maxWidth: '92vw',
      panelClass: 'review-confirm-panel',
      data: {
        titleKey:   isApprove ? 'd3.unitReview.confirm.basicInfoApproveTitle'   : 'd3.unitReview.confirm.basicInfoRejectTitle',
        messageKey: isApprove ? 'd3.unitReview.confirm.basicInfoApproveMessage' : 'd3.unitReview.confirm.basicInfoRejectMessage',
        confirmKey: isApprove ? 'd3.unitReview.confirm.approveAction'           : 'd3.unitReview.confirm.rejectAction',
        tone: isApprove ? 'approve' : 'reject'
      }
    });

    dialogRef.afterClosed().subscribe(confirmed => {
      if (!confirmed || this.isSubmitting) return;
      this.submittingDecision = decision;
      const apiDecision = isApprove ? 'Approved' : 'Rejected';
      const rejectionReason = isApprove ? null : (this.finalNotes.trim() || null);
      this.unitsService.reviewUnitBasicData(this.unitId, apiDecision, rejectionReason).subscribe({
        next: () => {
          if (this.buildingId) {
            this.unitsService.setReviewDecision(this.buildingId, this.unitId, 'basicInfo', decision);
          }
          this.toastr.success(sectionDecisionMessage(this.translate, 'basicInfo', isApprove));
          this.onBack();
        },
        error: (err) => {
          this.submittingDecision = null;
          this.toastr.error(actionErrorMessage(err, this.translate, 'd3.toast.errorOp')); // BUG-3836
        }
      });
    });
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

  private getRoomIcon(roomTypeName: string): string {
    return this.matchIcon(roomTypeName, [
      { icon: 'bath', keywords: ['bath', 'bathroom', 'حمام'] },
      { icon: 'bed', keywords: ['bed', 'sleep', 'bedroom', 'غرفة نوم', 'غرفه نوم', 'نوم'] },
      { icon: 'tools-kitchen-2', keywords: ['kitchen', 'مطبخ'] },
      { icon: 'sofa', keywords: ['living', 'saloon', 'lounge', 'hall', 'معيشة', 'معيشه', 'صالة', 'صاله', 'مجلس'] },
      { icon: 'building', keywords: ['balcony', 'terrace', 'شرفة', 'شرفه', 'بلكونة', 'بلكونه', 'تراس'] }
    ], 'home');
  }

  getFacilityIcon(facilityTypeName: string): string {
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

  getServiceIcon(displayName: string): string {
    return this.matchIcon(displayName, [
      { icon: 'sparkles', keywords: ['cleaning', 'clean', 'نظافة', 'نظافه', 'تنظيف', 'مناشف'] },
      { icon: 'user-circle', keywords: ['concierge', 'كونسيرج', 'استقبال', 'بواب'] },
      { icon: 'coffee', keywords: ['breakfast', 'فطار', 'افطار', 'إفطار'] },
      { icon: 'soup', keywords: ['lunch', 'dinner', 'meal', 'غداء', 'عشاء', 'وجبة', 'وجبه', 'طعام'] },
      { icon: 'wifi', keywords: ['wifi', 'wi-fi', 'internet', 'واي فاي', 'انترنت', 'إنترنت'] },
      { icon: 'bus', keywords: ['transport', 'shuttle', 'نقل', 'مواصلات', 'حافلة', 'حافله'] },
      { icon: 'washing-machine', keywords: ['laundry', 'wash', 'غسيل', 'مغسلة', 'مغسله'] },
      { icon: 'car', keywords: ['parking', 'موقف', 'جراج', 'كراج'] },
      { icon: 'door-enter', keywords: ['checkin', 'check-in', 'دخول', 'تسجيل وصول'] },
      { icon: 'door-exit', keywords: ['checkout', 'check-out', 'خروج', 'تسجيل مغادرة', 'تسجيل مغادره'] }
    ], 'settings');
  }

  // iconUrl comes from the backend; the name-matched tabler icon stays as the
  // fallback until every environment sends it.
  private mapFacility(f: UnitBasicDataFacility): UnitAmenityItem {
    return {
      icon:        this.getFacilityIcon(f.facilityTypeName),
      iconKey:     f.iconKey ?? null,
      iconUrl:     f.iconUrl ?? null,
      label:       f.facilityTypeName,
      highlighted: f.isHighlightedInDescription === true
    };
  }

  private mapService(s: UnitBasicDataService): UnitAmenityItem {
    return {
      icon:    this.getServiceIcon(s.displayName),
      iconKey: s.iconKey ?? null,
      iconUrl: s.iconUrl ?? null,
      label:   this.getServiceLabel(s)
    };
  }

  private mapRooms(rooms: UnitBasicDataRoom[]): UnitRoomSection[] {
    return rooms.map(room => {
      const beds: UnitRoomBed[] = room.beds.map(b => ({
        label:   `${b.quantity}× ${b.bedTypeName}`,
        iconKey: b.iconKey ?? null,
        iconUrl: b.iconUrl ?? null
      }));

      const amenities: UnitAmenityItem[] = room.facilities.map(f => this.mapFacility(f));
      const services: UnitAmenityItem[] = room.services.map(s => this.mapService(s));

      const subAreas: UnitSubArea[] = room.subRooms.map(sr => ({
        label:     sr.subRoomTypeName,
        iconKey:   sr.iconKey ?? null,
        iconUrl:   sr.iconUrl ?? null,
        amenities: sr.facilities.map(f => this.mapFacility(f)),
        services:  sr.services.map(s => this.mapService(s))
      }));

      return {
        icon:    this.getRoomIcon(room.roomTypeName),
        iconKey: room.iconKey ?? null,
        iconUrl: room.iconUrl ?? null,
        title:   room.roomTypeName,
        desc:    beds.map(b => b.label).join(', '),
        beds,
        amenities,
        services,
        subAreas,
        isOpen:  true
      };
    });
  }
}
