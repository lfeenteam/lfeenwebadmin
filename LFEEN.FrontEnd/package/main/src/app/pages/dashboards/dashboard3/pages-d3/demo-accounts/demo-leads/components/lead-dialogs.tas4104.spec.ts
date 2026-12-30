import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { IconAlertCircle, IconCircleCheck, IconCircleX, IconInfoCircle, IconMail } from 'angular-tabler-icons/icons';
import { NEVER, Subject } from 'rxjs';
import { DemoLeadsService } from '../../../../services/demo-leads.service';
import { DemoLead } from '../../../../interfaces/demo-lead.model';
import { ApproveLeadDialogComponent, buildApproveBody } from './approve-lead-dialog.component';
import { RejectLeadDialogComponent } from './reject-lead-dialog.component';

const lead: DemoLead = {
  id: 'l1', createdAt: '2026-12-30T09:15:00Z', fullName: 'محمد القحطاني', companyName: 'استراحات الريف',
  email: 'm@example.com', campaign: null, status: 'New', stageKey: 'new',
};

describe('buildApproveBody (TAS-4104)', () => {
  it('sends nothing for an untouched form (campaign / defaults decide)', () => {
    expect(buildApproveBody({ days: '', language: '', subject: ' ', message: '', note: '' })).toEqual({});
  });

  it('sends only what was filled, trimmed, days as a number', () => {
    expect(buildApproveBody({ days: '21', language: 'en', subject: ' Hi ', message: ' Text ', note: ' n ' }))
      .toEqual({ durationDays: 21, invitationLanguage: 'en', invitationSubject: 'Hi', invitationMessage: 'Text', note: 'n' });
  });
});

describe('lead dialogs (TAS-4104)', () => {
  let answer: Subject<unknown>;
  let close: jasmine.Spy;
  let approve: jasmine.Spy;
  let reject: jasmine.Spy;

  function configure(component: unknown) {
    answer = new Subject();
    close = jasmine.createSpy('close');
    approve = jasmine.createSpy('approve').and.callFake(() => answer);
    reject = jasmine.createSpy('reject').and.callFake(() => answer);
    TestBed.configureTestingModule({
      imports: [
        component as any,
        TranslateModule.forRoot(),
        TablerIconsModule.pick({ IconAlertCircle, IconCircleCheck, IconCircleX, IconInfoCircle, IconMail }),
      ],
      providers: [
        { provide: DemoLeadsService, useValue: { approve, reject } },
        { provide: MatDialogRef, useValue: { close, backdropClick: () => NEVER, keydownEvents: () => NEVER } },
        { provide: MAT_DIALOG_DATA, useValue: { lead } },
      ],
    });
  }

  describe('reject', () => {
    let fixture: ComponentFixture<RejectLeadDialogComponent>;

    beforeEach(async () => {
      configure(RejectLeadDialogComponent);
      fixture = TestBed.createComponent(RejectLeadDialogComponent);
      fixture.detectChanges();
      await fixture.whenStable();
    });

    it('«other» without a note does not call the API and shows the error', () => {
      const c = fixture.componentInstance;
      c.reason = 'other';
      c.note = '  ';
      c.submit();
      fixture.detectChanges();
      expect(reject).not.toHaveBeenCalled();
      expect(fixture.nativeElement.querySelector('#rl-note-error')).not.toBeNull();
    });

    it('«fake» without a note is sent, and the dialog returns the request', () => {
      const c = fixture.componentInstance;
      c.reason = 'fake';
      c.submit();
      expect(reject).toHaveBeenCalledWith('l1', { reason: 'fake' });
      answer.next({ ...lead, status: 'Rejected', stageKey: 'rejected' });
      expect(close).toHaveBeenCalledWith(jasmine.objectContaining({ type: 'rejected' }));
    });

    it('a request decided elsewhere closes with «reload»', () => {
      const c = fixture.componentInstance;
      c.reason = 'duplicate';
      c.submit();
      answer.error(new HttpErrorResponse({ status: 409, error: { errorCode: 'DEMO_LEAD_ALREADY_DECIDED', message: 'x' } }));
      expect(close).toHaveBeenCalledWith(jasmine.objectContaining({ type: 'reload' }));
    });

    it('another error stays in the dialog, and the button works again', () => {
      const c = fixture.componentInstance;
      c.reason = 'fake';
      c.submit();
      answer.error(new HttpErrorResponse({ status: 400, error: { errorCode: 'DEMO_LEAD_REJECT_REASON_INVALID', message: 'x' } }));
      expect(close).not.toHaveBeenCalled();
      expect(c.error).toBeTruthy();
      expect(c.submitting).toBeFalse();
    });
  });

  describe('approve', () => {
    let fixture: ComponentFixture<ApproveLeadDialogComponent>;

    beforeEach(async () => {
      configure(ApproveLeadDialogComponent);
      fixture = TestBed.createComponent(ApproveLeadDialogComponent);
      fixture.detectChanges();
      await fixture.whenStable();
    });

    it('an empty form approves with an empty body', () => {
      fixture.componentInstance.submit();
      expect(approve).toHaveBeenCalledWith('l1', {});
    });

    it('days out of the demo limits block the submit', () => {
      const c = fixture.componentInstance;
      c.days = '999';
      expect(c.daysValid).toBeFalse();
      c.submit();
      expect(approve).not.toHaveBeenCalled();
    });

    it('a second press while sending does not call again', () => {
      const c = fixture.componentInstance;
      c.submit();
      c.submit();
      expect(approve).toHaveBeenCalledTimes(1);
    });

    it('closes with the approved request', () => {
      fixture.componentInstance.submit();
      answer.next({ ...lead, status: 'Approved', stageKey: 'sent' });
      expect(close).toHaveBeenCalledWith(jasmine.objectContaining({ type: 'approved' }));
    });
  });
});
