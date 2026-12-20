import { ComponentFixture, TestBed, fakeAsync, tick } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { of, throwError } from 'rxjs';

import { EmployeeComplaintDetailComponent } from './employee-complaint-detail.component';
import { ComplaintService } from '../../services/complaint.service';
import { EmployeeComplaintDetail, normalizeEmployeeComplaintStatus } from '../../interfaces/complaint.model';
import { PermissionService } from '../../../../services/permission.service';
import { TABLER_ICONS } from 'src/app/icon/tabler-icons';

const ID = 'c8d6a855-eb1a-4158-9b85-5c13d6a35312';
const ACCUSED = 'u-accused';

const complaint = (extra: Partial<EmployeeComplaintDetail> = {}): EmployeeComplaintDetail => ({
  id: ID,
  complainantType: 'MerchantHost',
  complainantName: 'اميره ابو زيد',
  accusedEmployeeUserId: ACCUSED,
  accusedEmployeeName: 'نور محمد احمد',
  reasonCategory: 'Other',
  description: 'تفاصيل',
  status: 'New',
  priority: 'Normal',
  assignedInvestigatorUserId: null,
  assignedInvestigatorName: null,
  resolutionSummary: null,
  notes: [],
  createdAt: '2026-07-13T10:00:00+03:00',
  ...extra,
});

describe('normalizeEmployeeComplaintStatus (BUG-4119)', () => {
  it('reads any casing and rejects unknown values', () => {
    expect(normalizeEmployeeComplaintStatus('underreview')).toBe('UnderReview');
    expect(normalizeEmployeeComplaintStatus(' Resolved ')).toBe('Resolved');
    expect(normalizeEmployeeComplaintStatus('Closed')).toBeNull();
    expect(normalizeEmployeeComplaintStatus(null)).toBeNull();
  });
});

describe('EmployeeComplaintDetailComponent — manage a complaint (BUG-4119)', () => {
  let fixture: ComponentFixture<EmployeeComplaintDetailComponent>;
  let component: EmployeeComplaintDetailComponent;
  let service: jasmine.SpyObj<ComplaintService>;
  let toastr: jasmine.SpyObj<ToastrService>;

  function setup(detail: EmployeeComplaintDetail, perms: string[] = ['complaints.view', 'complaints.manage']) {
    service = jasmine.createSpyObj<ComplaintService>('ComplaintService', [
      'getEmployeeComplaintById', 'updateEmployeeComplaintStatus', 'assignEmployeeComplaint',
      'addEmployeeComplaintNote', 'getAssignableEmployees',
    ]);
    service.getEmployeeComplaintById.and.returnValue(of(detail));
    service.updateEmployeeComplaintStatus.and.returnValue(of(undefined));
    service.assignEmployeeComplaint.and.returnValue(of(undefined));
    service.addEmployeeComplaintNote.and.returnValue(of(undefined));
    service.getAssignableEmployees.and.returnValue(of({
      data: [
        { userId: ACCUSED, fullName: 'نور محمد احمد', email: 'n@x', phoneNumber: null, isActive: true },
        { userId: 'u-1', fullName: 'سارة علي', email: 's@x', phoneNumber: null, isActive: true },
        { userId: 'u-2', fullName: 'موظف موقوف', email: 'o@x', phoneNumber: null, isActive: false },
      ],
      totalCount: 3, page: 1, totalPages: 1,
    }));
    toastr = jasmine.createSpyObj<ToastrService>('ToastrService', ['success', 'error', 'warning', 'info']);

    TestBed.configureTestingModule({
      imports: [EmployeeComplaintDetailComponent, TranslateModule.forRoot(), TablerIconsModule.pick(TABLER_ICONS)],
      providers: [
        provideRouter([]),
        provideNoopAnimations(),
        {
          provide: ActivatedRoute,
          useValue: {
            paramMap: of(convertToParamMap({ id: ID })),
            snapshot: { queryParamMap: convertToParamMap({}) },
          },
        },
        { provide: ComplaintService, useValue: service },
        { provide: PermissionService, useValue: { has: (p: string) => perms.includes(p.toLowerCase()) } },
        { provide: ToastrService, useValue: toastr },
      ],
    });
    fixture = TestBed.createComponent(EmployeeComplaintDetailComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  }

  const el = () => fixture.nativeElement as HTMLElement;
  const actionKeys = () => Array.from(el().querySelectorAll<HTMLElement>('.ec-status-actions [data-action]'))
    .map(b => b.getAttribute('data-action'));

  it('Complaints.View only: read-only page — no actions, no note form', () => {
    setup(complaint({ notes: [{ id: 'n1', note: 'ملاحظة', authorName: 'أحمد', createdAt: '2026-12-01T10:00:00Z' }] }), ['complaints.view']);
    expect(actionKeys()).toEqual([]);
    expect(el().querySelector('.ec-link-btn')).toBeNull();
    expect(el().querySelector('.ec-note-form')).toBeNull();
    // Existing notes stay readable
    expect(el().querySelectorAll('.ec-note').length).toBe(1);
  });

  it('Complaints.View only and no notes: no notes section at all (page as before)', () => {
    setup(complaint(), ['complaints.view']);
    expect(el().querySelector('.ec-notes')).toBeNull();
  });

  it('Complaints.Manage: buttons follow the status', () => {
    setup(complaint());
    expect(actionKeys()).toEqual(['startReview', 'dismiss', 'resolve']);
    component.complaint.set(complaint({ status: 'UnderReview' }));
    fixture.detectChanges();
    expect(actionKeys()).toEqual(['dismiss', 'resolve']);
    component.complaint.set(complaint({ status: 'Resolved', resolutionSummary: 'تم' }));
    fixture.detectChanges();
    expect(actionKeys()).toEqual(['reopen']);
  });

  it('start review sends UnderReview without a summary (keeps the stored one)', () => {
    setup(complaint());
    component.runStatusAction(component.statusActions()[0]);
    expect(service.updateEmployeeComplaintStatus).toHaveBeenCalledWith(ID, { status: 'UnderReview' });
    expect(service.getEmployeeComplaintById).toHaveBeenCalledTimes(2); // re-read after the change
    expect(toastr.success).toHaveBeenCalled();
  });

  it('resolve asks for a summary first and refuses an empty one', () => {
    setup(complaint());
    const resolve = component.statusActions().find(a => a.key === 'resolve')!;
    component.runStatusAction(resolve);
    fixture.detectChanges();
    expect(component.summaryTarget()).toBe('Resolved');
    expect(service.updateEmployeeComplaintStatus).not.toHaveBeenCalled();

    component.summaryText = '   ';
    component.confirmSummary();
    expect(service.updateEmployeeComplaintStatus).not.toHaveBeenCalled();
    expect(component.summaryError()).toBeTruthy();

    component.summaryText = '  تم التواصل مع الموظف  ';
    component.confirmSummary();
    expect(service.updateEmployeeComplaintStatus).toHaveBeenCalledWith(ID, { status: 'Resolved', resolutionSummary: 'تم التواصل مع الموظف' });
    expect(component.summaryTarget()).toBeNull();
  });

  it('a refused status change keeps the dialog and the typed summary', () => {
    setup(complaint());
    service.updateEmployeeComplaintStatus.and.returnValue(throwError(() => new HttpErrorResponse({
      status: 400, error: { message: 'ملخص الحل مطلوب عند حل الشكوى أو رفضها.' },
    })));
    component.runStatusAction(component.statusActions().find(a => a.key === 'dismiss')!);
    component.summaryText = 'سبب';
    component.confirmSummary();
    expect(component.summaryTarget()).toBe('Dismissed');
    expect(component.summaryText).toBe('سبب');
    expect(component.summaryError()).toBe('ملخص الحل مطلوب عند حل الشكوى أو رفضها.');
  });

  it('a complaint deleted elsewhere shows "not found"', () => {
    setup(complaint());
    service.updateEmployeeComplaintStatus.and.returnValue(throwError(() => new HttpErrorResponse({
      status: 404, error: { message: 'الشكوى غير موجودة.' },
    })));
    component.runStatusAction(component.statusActions()[0]);
    expect(component.loadState()).toBe('notFound');
    expect(toastr.error).toHaveBeenCalledWith('الشكوى غير موجودة.');
  });

  it('investigator picker: the accused and inactive employees can\'t be picked', fakeAsync(() => {
    setup(complaint());
    component.openAssignDialog();
    fixture.detectChanges();
    const [accused, active, inactive] = component.employees();
    expect(component.investigatorBlock(accused)).toBe('accused');
    expect(component.investigatorBlock(active)).toBeNull();
    expect(component.investigatorBlock(inactive)).toBe('inactive');

    component.selectInvestigator(accused);
    expect(component.selectedInvestigator()).toBeNull();
    component.selectInvestigator(active);
    component.confirmAssign();
    expect(service.assignEmployeeComplaint).toHaveBeenCalledWith(ID, 'u-1');
    expect(component.showAssignDialog()).toBeFalse();
    tick(300);
  }));

  it('remove investigator sends null', () => {
    setup(complaint({ assignedInvestigatorUserId: 'u-1', assignedInvestigatorName: 'سارة علي' }));
    component.openAssignDialog();
    component.unassign();
    expect(service.assignEmployeeComplaint).toHaveBeenCalledWith(ID, null);
  });

  it('notes: oldest first, trimmed text sent, draft kept on failure', () => {
    setup(complaint({
      notes: [
        { id: 'b', note: 'الثانية', authorName: 'ب', createdAt: '2026-12-02T10:00:00Z' },
        { id: 'a', note: 'الأولى', authorName: 'أ', createdAt: '2026-12-01T10:00:00Z' },
      ],
    }));
    expect(component.notes().map(n => n.id)).toEqual(['a', 'b']);

    service.addEmployeeComplaintNote.and.returnValue(throwError(() => new HttpErrorResponse({ status: 500 })));
    component.noteDraft = '  ملاحظة جديدة  ';
    component.addNote();
    expect(service.addEmployeeComplaintNote).toHaveBeenCalledWith(ID, 'ملاحظة جديدة');
    expect(component.noteDraft).toBe('  ملاحظة جديدة  ');
    expect(toastr.error).toHaveBeenCalled();

    service.addEmployeeComplaintNote.and.returnValue(of(undefined));
    component.addNote();
    expect(component.noteDraft).toBe('');
  });

  it('an empty or over-long note is not sent', () => {
    setup(complaint());
    component.noteDraft = '   ';
    component.addNote();
    component.noteDraft = 'x'.repeat(4001);
    component.addNote();
    expect(service.addEmployeeComplaintNote).not.toHaveBeenCalled();
  });
});
