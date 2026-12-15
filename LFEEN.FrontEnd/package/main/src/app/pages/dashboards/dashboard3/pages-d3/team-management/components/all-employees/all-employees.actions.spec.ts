import { moduleActions } from 'src/app/guards/page-access';
import { Employee } from '../../../../interfaces/department.model';
import { AllEmployeesComponent, NO_EMPLOYEE_ACTIONS } from './all-employees.component';

describe('AllEmployeesComponent row actions (BUG-4116)', () => {
  const active = { isActive: true } as Employee;
  const inactive = { isActive: false } as Employee;

  function make(perms: string[] | null): AllEmployeesComponent {
    const c = new AllEmployeesComponent({} as any);
    c.actions = perms ? moduleActions(perms, 'departments') : null;
    return c;
  }

  it('no actions by default: no actions column', () => {
    const c = new AllEmployeesComponent({} as any);
    expect(c.actions).toEqual(NO_EMPLOYEE_ACTIONS);
    expect(c.displayedColumns).not.toContain('action');
  });

  it('view only: no actions column', () => {
    const c = make(['Departments.View']);
    expect(c.displayedColumns).not.toContain('action');
    expect(c.hasRowActions(active)).toBeFalse();
  });

  it('Activate only: column shown, ⋮ only on inactive employees, no edit/delete', () => {
    const c = make(['Departments.View', 'Departments.Activate']);
    expect(c.displayedColumns).toContain('action');
    expect(c.actions.create).toBeFalse();
    expect(c.actions.update).toBeFalse();
    expect(c.actions.delete).toBeFalse();
    expect(c.canToggle(inactive)).toBeTrue();
    expect(c.canToggle(active)).toBeFalse();
    expect(c.hasRowActions(inactive)).toBeTrue();
    expect(c.hasRowActions(active)).toBeFalse();
  });

  it('Create only: "add first" allowed, no actions column', () => {
    const c = make(['Departments.Create']);
    expect(c.actions.create).toBeTrue();
    expect(c.displayedColumns).not.toContain('action');
  });

  it('full permissions: every row has actions', () => {
    const c = make(['Create', 'Update', 'Delete', 'Activate', 'Deactivate'].map(x => `Departments.${x}`));
    expect(c.displayedColumns).toContain('action');
    expect(c.hasRowActions(active)).toBeTrue();
    expect(c.hasRowActions(inactive)).toBeTrue();
    expect(c.canToggle(active)).toBeTrue();
  });

  describe('own row (BUG-3908)', () => {
    const ALL = ['Create', 'Update', 'Delete', 'Activate', 'Deactivate'].map(x => `Departments.${x}`);
    const me = { userId: 'AAAA-1111', isActive: true } as Employee;
    const other = { userId: 'bbbb-2222', isActive: true } as Employee;

    it('hides deactivate and delete on your own row, keeps edit', () => {
      const c = make(ALL);
      c.currentUserId = 'aaaa-1111';
      expect(c.isSelf(me)).toBeTrue();
      expect(c.canToggle(me)).toBeFalse();
      expect(c.canDelete(me)).toBeFalse();
      expect(c.hasRowActions(me)).toBeTrue();
    });

    it('other rows are unchanged', () => {
      const c = make(ALL);
      c.currentUserId = 'aaaa-1111';
      expect(c.canToggle(other)).toBeTrue();
      expect(c.canDelete(other)).toBeTrue();
    });

    it('no ⋮ on your own row when only deactivate/delete are held', () => {
      const c = make(['Departments.Delete', 'Departments.Deactivate']);
      c.currentUserId = 'aaaa-1111';
      expect(c.hasRowActions(me)).toBeFalse();
      expect(c.hasRowActions(other)).toBeTrue();
    });

    it('unknown current user: nothing is hidden', () => {
      const c = make(ALL);
      expect(c.isSelf(me)).toBeFalse();
      expect(c.canDelete(me)).toBeTrue();
    });
  });
});
