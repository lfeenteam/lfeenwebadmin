import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import {
  IconAlertCircle, IconAlertTriangle, IconCircleCheck, IconDownload, IconFileCheck, IconFileUpload,
  IconGitMerge, IconInfoCircle, IconRefreshAlert, IconReplace, IconX,
} from 'angular-tabler-icons/icons';
import { NEVER, Subject, of } from 'rxjs';

import { HostFaqBulkDialogComponent, HostFaqBulkDialogData } from './host-faq-bulk-dialog.component';
import { HostFaqService } from '../../services/host-faq.service';
import { CoreService } from 'src/app/services/core.service';
import { HostFaqBulkRequest } from '../../interfaces/host-faq.model';

const item = (n: number) => ({ id: `id-${n}`, questionAr: `سؤال ${n}`, questionEn: `Q ${n}`, answerAr: 'ج', answerEn: 'A', displayOrder: n, isActive: true });
const PREVIEW = { created: [item(61)], updated: [{ id: 'id-12', questionAr: 'سؤال 12', changedFields: ['answerAr'] }], deleted: [item(9)], unchangedCount: 58, totalAfter: 60, activeAfter: 59 };

describe('HostFaqBulkDialogComponent (TAS-4096)', () => {
  let fixture: ComponentFixture<HostFaqBulkDialogComponent>;
  let c: HostFaqBulkDialogComponent;
  let bulk: jasmine.Spy;
  let responses: Subject<unknown>[];
  let close: jasmine.Spy;
  let exportNow: jasmine.Spy;

  function setup(lastExportVersion: string | null = null) {
    responses = [];
    bulk = jasmine.createSpy('bulk').and.callFake(() => {
      const s = new Subject<unknown>();
      responses.push(s);
      return s;
    });
    close = jasmine.createSpy('close');
    exportNow = jasmine.createSpy('exportNow').and.returnValue(of('v-fresh'));
    const data: HostFaqBulkDialogData = { lastExportVersion, exportNow };
    TestBed.configureTestingModule({
      imports: [HostFaqBulkDialogComponent, TranslateModule.forRoot(), TablerIconsModule.pick({
        IconX, IconFileUpload, IconFileCheck, IconGitMerge, IconReplace, IconAlertCircle, IconRefreshAlert,
        IconDownload, IconCircleCheck, IconInfoCircle, IconAlertTriangle,
      })],
      providers: [
        provideNoopAnimations(),
        { provide: HostFaqService, useValue: { bulk } },
        { provide: CoreService, useValue: { getOptionsSignal: () => signal({ dir: 'rtl', language: 'ar' }) } },
        { provide: MatDialogRef, useValue: { close, disableClose: false, backdropClick: () => NEVER, keydownEvents: () => NEVER } },
        { provide: MAT_DIALOG_DATA, useValue: data },
      ],
    });
    fixture = TestBed.createComponent(HostFaqBulkDialogComponent);
    c = fixture.componentInstance;
    fixture.detectChanges();
  }

  async function pick(content: unknown, name = 'host-faqs.json') {
    const text = typeof content === 'string' ? content : JSON.stringify(content);
    const input = { files: [new File([text], name, { type: 'application/json' })], value: 'x' };
    await c.onFileChange({ target: input } as unknown as Event);
    fixture.detectChanges();
  }

  const lastBody = () => bulk.calls.mostRecent().args[0] as HostFaqBulkRequest;
  const text = () => (fixture.nativeElement as HTMLElement).textContent ?? '';

  it('previews with dryRun: true, the file version and no confirm', async () => {
    setup();
    await pick({ version: 'v1', items: [item(1), item(2)] });
    c.runPreview();
    expect(lastBody()).toEqual({ mode: 'merge', dryRun: true, version: 'v1', items: [item(1), item(2)] });
    responses[0].next(PREVIEW);
    fixture.detectChanges();
    expect(c.preview()?.createdCount).toBe(1);
    expect(c.preview()?.updated[0].fields).toEqual(['answerAr']);
    expect(close).not.toHaveBeenCalled();
  });

  it('merge: applies the same request with dryRun: false, deleteIds kept, no confirm', async () => {
    setup();
    await pick({ version: 'v1', items: [item(1)], deleteIds: ['id-9'] });
    c.runPreview();
    responses[0].next(PREVIEW);
    c.apply();
    expect(lastBody()).toEqual({ mode: 'merge', dryRun: false, version: 'v1', items: [item(1)], deleteIds: ['id-9'] });
    responses[1].next({ ...PREVIEW, versionAfter: 'v2' });
    expect(close).toHaveBeenCalledTimes(1);
    expect(close.calls.mostRecent().args[0].versionAfter).toBe('v2');
  });

  it('replace: will not run until the warning is acknowledged, then sends the confirm sentence', async () => {
    setup();
    await pick({ version: 'v1', items: [item(1)], deleteIds: ['id-9'] });
    c.setMode('replace');
    c.runPreview();
    expect(lastBody().confirm).toBeUndefined();
    // deleteIds are a merge-only field.
    expect(lastBody().deleteIds).toBeUndefined();
    responses[0].next(PREVIEW);
    fixture.detectChanges();

    c.apply();
    expect(bulk).toHaveBeenCalledTimes(1);
    expect(c.replaceAckMissing()).toBeTrue();

    c.onReplaceAckChange(true);
    c.apply();
    expect(lastBody()).toEqual({ mode: 'replace', dryRun: false, version: 'v1', confirm: 'REPLACE MERCHANT FAQS', items: [item(1)] });
  });

  it('changing the mode after a preview throws the preview away', async () => {
    setup();
    await pick({ version: 'v1', items: [item(1)] });
    c.runPreview();
    responses[0].next(PREVIEW);
    expect(c.preview()).not.toBeNull();
    c.setMode('replace');
    expect(c.preview()).toBeNull();
    expect(c.canApply()).toBeFalse();
  });

  it('400 BULK_FAQ_INVALID lists the errors and closes nothing', async () => {
    setup();
    await pick({ version: 'v1', items: [item(1)] });
    c.runPreview();
    responses[0].error(new HttpErrorResponse({
      status: 400,
      error: { errorCode: 'BULK_FAQ_INVALID', errors: ['items[3].answerEn: REQUIRED'] },
    }));
    fixture.detectChanges();
    expect(c.serverError()?.kind).toBe('invalid');
    expect(text()).toContain('items[3].answerEn: REQUIRED');
    expect(c.preview()).toBeNull();
    expect(close).not.toHaveBeenCalled();
  });

  it('409 STALE_STATE on apply: shows the stale message and offers a fresh export', async () => {
    setup();
    await pick({ version: 'v-old', items: [item(1)] });
    c.runPreview();
    responses[0].next(PREVIEW);
    c.apply();
    responses[1].error(new HttpErrorResponse({ status: 409, error: { errorCode: 'STALE_STATE' } }));
    fixture.detectChanges();
    expect(c.serverError()?.kind).toBe('stale');
    expect(c.preview()).toBeNull();
    expect(close).not.toHaveBeenCalled();

    c.exportAgain();
    expect(exportNow).toHaveBeenCalledTimes(1);
    expect(c.reexported()).toBeTrue();
    // The picked file still carries its own (old) version — the admin uploads the new file.
    expect(c.version()).toBe('v-old');
  });

  it('a file without version uses the last export, and asks for one when there is none', async () => {
    setup(null);
    await pick([item(1)]);
    expect(c.localProblem()).toBe('noVersion');
    expect(c.canPreview()).toBeFalse();

    TestBed.resetTestingModule();
    setup('v-export');
    await pick([item(1)]);
    expect(c.localProblem()).toBeNull();
    c.runPreview();
    expect(lastBody().version).toBe('v-export');
  });

  it('rejects a broken file without calling the server', async () => {
    setup('v');
    await pick('{not json');
    expect(c.localProblem()).toBe('notJson');
    await pick({ items: Array.from({ length: 201 }, (_, i) => item(i)) });
    expect(c.localProblem()).toBe('tooMany');
    expect(bulk).not.toHaveBeenCalled();
  });

  it('a preview with no changes offers no save button', async () => {
    setup();
    await pick({ version: 'v1', items: [item(1)] });
    c.runPreview();
    responses[0].next({ created: [], updated: [], deleted: [], unchangedCount: 1 });
    fixture.detectChanges();
    expect(c.emptyPreview()).toBeTrue();
    expect(c.canApply()).toBeFalse();
  });
});
