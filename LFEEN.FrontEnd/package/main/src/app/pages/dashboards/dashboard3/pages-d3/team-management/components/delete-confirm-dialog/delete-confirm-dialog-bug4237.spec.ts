import { ApplicationRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { IconTrash, IconX } from 'angular-tabler-icons/icons';
import { firstValueFrom } from 'rxjs';
import { refocusMenuTrigger } from 'src/app/utils/dialog-trigger-focus.util';
import { Employee } from '../../../../interfaces/department.model';
import { AllEmployeesComponent, EmployeeRowAction } from '../all-employees/all-employees.component';
import { DELETE_CONFIRM_A11Y, DeleteConfirmDialogComponent } from './delete-confirm-dialog.component';

/**
 * BUG-4237: the shared confirm dialog opened from a ⋮ menu item (FAQ, department employees):
 * Esc / Cancel used to drop focus on <body>, and the dialog container had no accessible name.
 */
describe('Confirm dialog from a ⋮ menu (BUG-4237)', () => {
  let page: HTMLElement;
  let trigger: HTMLButtonElement;
  let menuItem: HTMLButtonElement;
  let other: HTMLButtonElement;

  beforeEach(() => {
    page = document.createElement('div');
    page.innerHTML = `
      <button type="button" class="row-menu-btn" aria-label="خيارات السؤال: ما هو لفين؟">⋮</button>
      <div class="fake-menu"><button type="button" class="menu-item">حذف</button></div>
      <button type="button" class="other">Other</button>`;
    document.body.appendChild(page);
    trigger = page.querySelector('.row-menu-btn')!;
    menuItem = page.querySelector('.menu-item')!;
    other = page.querySelector('.other')!;
    (document.activeElement as HTMLElement | null)?.blur();
  });

  afterEach(() => page.remove());

  describe('refocusMenuTrigger', () => {
    it('puts focus back on the ⋮ button when it was lost to <body>', () => {
      expect(document.activeElement).toBe(document.body);
      refocusMenuTrigger(trigger);
      expect(document.activeElement).toBe(trigger);
    });

    it('leaves focus alone when it is already somewhere sensible', () => {
      other.focus();
      refocusMenuTrigger(trigger);
      expect(document.activeElement).toBe(other);
    });

    it('does nothing when the ⋮ button was removed (row deleted) or disabled', () => {
      trigger.remove();
      refocusMenuTrigger(trigger);
      expect(document.activeElement).toBe(document.body);

      const disabled = document.createElement('button');
      disabled.disabled = true;
      page.appendChild(disabled);
      refocusMenuTrigger(disabled);
      expect(document.activeElement).toBe(document.body);
    });

    it('tolerates a missing trigger', () => {
      expect(() => refocusMenuTrigger(undefined)).not.toThrow();
      expect(() => refocusMenuTrigger(null)).not.toThrow();
    });
  });

  describe('with a real MatDialog', () => {
    let dialog: MatDialog;

    beforeEach(() => {
      TestBed.configureTestingModule({
        imports: [TranslateModule.forRoot(), TablerIconsModule.pick({ IconTrash, IconX })],
        providers: [provideNoopAnimations()],
      });
      dialog = TestBed.inject(MatDialog);
    });

    afterEach(() => dialog.closeAll());

    function openFromMenuItem() {
      // As in the app: the dialog opens from the menu item's click, while that item has focus.
      menuItem.focus();
      const ref = dialog.open(DeleteConfirmDialogComponent, {
        width: '440px',
        data: { title: 'تأكيد الحذف', message: 'هل أنت متأكد من حذف هذه المقالة؟' },
        panelClass: 'custom-confirm-dialog',
        ...DELETE_CONFIRM_A11Y,
      });
      TestBed.inject(ApplicationRef).tick();
      // mat-menu removes its panel once the dialog took focus.
      page.querySelector('.fake-menu')!.remove();
      return ref;
    }

    it('names the dialog container by its title and describes it by its message', () => {
      openFromMenuItem();
      const container = document.querySelector('mat-dialog-container')!;
      const labelledBy = container.getAttribute('aria-labelledby');
      expect(labelledBy).toBe('d3c-title');
      expect(container.getAttribute('aria-describedby')).toBe('d3c-message');
      expect(document.getElementById(labelledBy!)?.textContent?.trim()).toBe('تأكيد الحذف');
    });

    it('Esc / Cancel: focus goes back to the ⋮ button instead of <body>', async () => {
      const ref = openFromMenuItem();
      const closed = firstValueFrom(ref.afterClosed());
      ref.close(false); // what Esc and «إلغاء» both do
      await closed;
      refocusMenuTrigger(trigger); // what the pages now do first thing in afterClosed()
      expect(document.activeElement).toBe(trigger);
    });

    it('without the fix focus is lost (documents the bug)', async () => {
      const ref = openFromMenuItem();
      const closed = firstValueFrom(ref.afterClosed());
      ref.close(false);
      await closed;
      expect(document.activeElement).not.toBe(trigger);
    });
  });

  describe('department employees ⋮ menu hands its button to the page', () => {
    const employee = { userId: 'u1', fullName: 'أحمد', isActive: true } as Employee;

    it('emits the employee with the ⋮ button element for edit, toggle and delete', () => {
      const c = new AllEmployeesComponent({} as any);
      const menuBtn = { _elementRef: { nativeElement: trigger } } as any; // #menuBtn = MatIconButton
      const seen: Record<string, EmployeeRowAction> = {};
      c.edit.subscribe(a => (seen['edit'] = a));
      c.toggleStatus.subscribe(a => (seen['toggle'] = a));
      c.delete.subscribe(a => (seen['delete'] = a));

      c.onEdit(employee, menuBtn);
      c.onToggleStatus(employee, menuBtn);
      c.onDelete(employee, menuBtn);

      for (const key of ['edit', 'toggle', 'delete']) {
        expect(seen[key].employee).toBe(employee);
        expect(seen[key].trigger).toBe(trigger);
      }
    });

    it('still emits the employee when no button is passed', () => {
      const c = new AllEmployeesComponent({} as any);
      let seen: EmployeeRowAction | undefined;
      c.delete.subscribe(a => (seen = a));
      c.onDelete(employee);
      expect(seen).toEqual({ employee, trigger: null });
    });
  });
});
