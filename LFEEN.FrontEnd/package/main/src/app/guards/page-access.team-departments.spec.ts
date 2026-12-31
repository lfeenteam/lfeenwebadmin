import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';

import { canViewOwnDepartmentOnly, canViewTeamDepartments } from './page-access';
import { DepartmentService } from '../pages/dashboards/dashboard3/services/department.service';
import { LoginService } from '../pages/dashboards/dashboard3/services/login/login.service';
import { environment } from 'src/environments/environment';

// BUG-3704: an admin with only OperationAudits.View gets team management's log tab alone.
describe('canViewTeamDepartments (BUG-3704)', () => {
  it('OperationAudits.View alone hides the departments tabs', () => {
    expect(canViewTeamDepartments(['OperationAudits.View'])).toBeFalse();
  });

  it('Departments.View shows them, with or without the log', () => {
    expect(canViewTeamDepartments(['Departments.View'])).toBeTrue();
    expect(canViewTeamDepartments(['Departments.View', 'OperationAudits.View'])).toBeTrue();
  });

  it('another Departments.* permission is not Departments.View', () => {
    expect(canViewTeamDepartments(['OperationAudits.View', 'Departments.Create'])).toBeFalse();
  });

  it('matches case-insensitively', () => {
    expect(canViewTeamDepartments(['operationaudits.view'])).toBeFalse();
    expect(canViewTeamDepartments(['DEPARTMENTS.VIEW', 'operationaudits.view'])).toBeTrue();
  });

  it('without the log permission the page stays as it was', () => {
    expect(canViewTeamDepartments([])).toBeTrue();
    expect(canViewTeamDepartments(null)).toBeTrue();
    expect(canViewTeamDepartments(['Roles.View'])).toBeTrue();
  });
});

// BUG-4166: IT.View / CS.View / Ops.View alone open their own department's page, nothing more.
describe('department-only admins (BUG-4166)', () => {
  it('IT.View / CS.View / Ops.View alone hide the departments tabs', () => {
    expect(canViewTeamDepartments(['IT.View'])).toBeFalse();
    expect(canViewTeamDepartments(['CS.View', 'ClientTickets.View'])).toBeFalse();
    expect(canViewTeamDepartments(['Ops.View', 'Dashboard.View'])).toBeFalse();
    expect(canViewTeamDepartments(['it.view', 'OperationAudits.View'])).toBeFalse();
  });

  it('and give their own department page only', () => {
    expect(canViewOwnDepartmentOnly(['IT.View'])).toBeTrue();
    expect(canViewOwnDepartmentOnly(['CS.View'])).toBeTrue();
    expect(canViewOwnDepartmentOnly(['OPS.VIEW', 'OperationAudits.View'])).toBeTrue();
  });

  it('Departments.View or Admins.View still see everything', () => {
    expect(canViewTeamDepartments(['IT.View', 'Departments.View'])).toBeTrue();
    expect(canViewTeamDepartments(['CS.View', 'Admins.View'])).toBeTrue();
    expect(canViewOwnDepartmentOnly(['IT.View', 'Departments.View'])).toBeFalse();
    expect(canViewOwnDepartmentOnly(['Ops.View', 'Admins.View'])).toBeFalse();
  });

  it('a manage permission is not a view one', () => {
    expect(canViewOwnDepartmentOnly(['IT.Manage'])).toBeFalse();
    expect(canViewTeamDepartments(['IT.Manage'])).toBeTrue();
  });

  it('no department permission is not department-only', () => {
    expect(canViewOwnDepartmentOnly([])).toBeFalse();
    expect(canViewOwnDepartmentOnly(null)).toBeFalse();
    expect(canViewOwnDepartmentOnly(['OperationAudits.View'])).toBeFalse();
    expect(canViewOwnDepartmentOnly(['Roles.View'])).toBeFalse();
  });
});

describe('DepartmentService lists for a department-only admin (BUG-4166)', () => {
  let http: HttpTestingController;
  const departmentsUrl = `${environment.apiBaseUrl}/api/departments`;

  function setup(permissions: string[]): DepartmentService {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    TestBed.inject(LoginService).permissions.set(permissions);
    const service = TestBed.inject(DepartmentService);
    http = TestBed.inject(HttpTestingController);
    TestBed.flushEffects();
    return service;
  }

  afterEach(() => http.verify());

  it('asks for neither the departments list nor departments/employees on start', () => {
    const service = setup(['IT.View']);
    http.expectNone(req => req.url.startsWith(departmentsUrl));
    expect(service.departmentsError()).toBeUndefined();
    expect(service.employeesError()).toBeUndefined();
  });

  it('loads their department\'s employees from departments/{id}/employees', () => {
    const service = setup(['IT.View']);
    service.loadEmployeesForDept('it-1');
    TestBed.flushEffects();
    http.expectOne(req => req.url.startsWith(`${departmentsUrl}/it-1/employees?`)).flush({ data: [] });
    http.expectNone(req => req.url.startsWith(`${departmentsUrl}/employees`));
  });

  it('never the flat list, even when asked for it', () => {
    const service = setup(['CS.View']);
    service.loadEmployeesForDept(null);
    service.reloadDepartments();
    TestBed.flushEffects();
    http.expectNone(req => req.url.startsWith(departmentsUrl));
  });
});

describe('DepartmentService lists for a log-only admin (BUG-3704)', () => {
  let http: HttpTestingController;
  const departmentsUrl = `${environment.apiBaseUrl}/api/departments`;

  function setup(permissions: string[]): DepartmentService {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    TestBed.inject(LoginService).permissions.set(permissions);
    const service = TestBed.inject(DepartmentService);
    http = TestBed.inject(HttpTestingController);
    TestBed.flushEffects();
    return service;
  }

  afterEach(() => http.verify());

  it('asks for neither departments nor employees, and shows no error', () => {
    const service = setup(['OperationAudits.View']);
    http.expectNone(req => req.url.startsWith(departmentsUrl));
    expect(service.departmentsError()).toBeUndefined();
    expect(service.employeesError()).toBeUndefined();
    expect(service.isLoading()).toBeFalse();
    expect(service.departments()).toEqual([]);
  });

  it('a reload does not send them either', () => {
    const service = setup(['OperationAudits.View']);
    service.reloadDepartments();
    service.loadEmployeesForDept(null);
    TestBed.flushEffects();
    http.expectNone(req => req.url.startsWith(departmentsUrl));
  });

  it('with Departments.View both lists load as before', () => {
    setup(['Departments.View', 'OperationAudits.View']);
    http.expectOne(req => req.url === `${departmentsUrl}?page=1&pageSize=9`).flush({ data: [] });
    http.expectOne(req => req.url.startsWith(`${departmentsUrl}/employees?`)).flush({ data: [] });
  });
});
