import { TestBed } from '@angular/core/testing';
import { EMPTY, of } from 'rxjs';
import { MatDialogRef } from '@angular/material/dialog';
import { TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { WalletLedgerEntry } from '../../interfaces/wallet.model';
import { WalletService } from '../../services/wallet.service';
import {
  WALLET_EDIT_REASON_MAX,
  WalletEditEntryDialogComponent,
  WalletEditEntryDialogData,
} from './wallet-edit-entry-dialog.component';

const dialogRef = {
  disableClose: false,
  backdropClick: () => EMPTY,
  keydownEvents: () => EMPTY,
  close: () => {},
} as unknown as MatDialogRef<WalletEditEntryDialogComponent>;

function entry(description: string, extra: Partial<WalletLedgerEntry> = {}): WalletLedgerEntry {
  return {
    id: 'e1',
    direction: 'Credit',
    amount: 10,
    category: 'Other',
    description,
    attachments: [],
    ...extra,
  } as unknown as WalletLedgerEntry;
}

describe('WalletEditEntryDialogComponent reason limit (BUG-4523)', () => {
  let updateEntry: jasmine.Spy;

  function create(description = 'old reason'): WalletEditEntryDialogComponent {
    const data: WalletEditEntryDialogData = {
      merchantAccountId: 'm1',
      entry: entry(description),
      categories: [],
    };
    return TestBed.runInInjectionContext(() => new WalletEditEntryDialogComponent(dialogRef, data));
  }

  beforeEach(() => {
    updateEntry = jasmine.createSpy('updateEntry').and.returnValue(of(entry('x')));
    TestBed.configureTestingModule({
      providers: [
        { provide: TranslateService, useValue: { instant: (k: string) => k, currentLang: 'ar' } },
        { provide: ToastrService, useValue: { error: () => {}, success: () => {} } },
        { provide: WalletService, useValue: { updateEntry } },
      ],
    });
  });

  it('the limit matches the audit log column (1000), not 2000', () => {
    expect(WALLET_EDIT_REASON_MAX).toBe(1000);
    expect(create().reasonMax).toBe(1000);
  });

  it('a reason of exactly 1000 characters can be saved', () => {
    const c = create();
    c.reason = 'a'.repeat(1000);
    expect(c.reasonTooLong).toBeFalse();
    expect(c.canSave).toBeTrue();
  });

  it('a reason of 1001 characters blocks Save and is never sent', () => {
    const c = create();
    c.reason = 'a'.repeat(1001);
    expect(c.reasonTooLong).toBeTrue();
    expect(c.canSave).toBeFalse();
    c.save();
    expect(updateEntry).not.toHaveBeenCalled();
  });

  it('a reason of 1503 characters (the reported case) blocks Save', () => {
    const c = create();
    c.reason = 'b'.repeat(1503);
    expect(c.canSave).toBeFalse();
  });

  it('surrounding spaces do not count, because the reason is sent trimmed', () => {
    const c = create();
    c.reason = `   ${'a'.repeat(1000)}   `;
    expect(c.reasonTooLong).toBeFalse();
    expect(c.canSave).toBeTrue();
  });

  it('an older entry with a 1500-character description: changing only the category still saves, without sending the reason', () => {
    const c = create('c'.repeat(1500));
    c.category = 'Compensation';
    expect(c.reasonTooLong).toBeFalse();
    expect(c.canSave).toBeTrue();
    c.save();
    expect(updateEntry).toHaveBeenCalledTimes(1);
    const changes = updateEntry.calls.mostRecent().args[2];
    expect(changes.reason).toBeUndefined();
    expect(changes.category).toBe('Compensation');
  });

  it('an older entry with a 1500-character description: editing the reason but leaving it above 1000 blocks Save', () => {
    const c = create('c'.repeat(1500));
    c.reason = 'c'.repeat(1400);
    expect(c.reasonTooLong).toBeTrue();
    expect(c.canSave).toBeFalse();
  });

  it('an older entry with a 1500-character description: shortening the reason to 1000 saves', () => {
    const c = create('c'.repeat(1500));
    c.reason = 'c'.repeat(1000);
    expect(c.canSave).toBeTrue();
    c.save();
    expect(updateEntry.calls.mostRecent().args[2].reason.length).toBe(1000);
  });

  it('unchanged: a short edited reason saves as before', () => {
    const c = create();
    c.reason = 'new reason';
    expect(c.canSave).toBeTrue();
  });

  it('unchanged: no changes means Save stays disabled', () => {
    const c = create();
    expect(c.canSave).toBeFalse();
  });
});
