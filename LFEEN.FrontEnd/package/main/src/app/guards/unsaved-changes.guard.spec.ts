import { TestBed } from '@angular/core/testing';
import { ActivatedRouteSnapshot, RouterStateSnapshot } from '@angular/router';
import { LoginService } from '../pages/dashboards/dashboard3/services/login/login.service';
import { HasUnsavedChanges, isLanguageSwitchOnly, unsavedChangesGuard } from './unsaved-changes.guard';

/** A page whose dirty state, confirm answer and in-flight save the test controls. */
class FakePage implements HasUnsavedChanges {
  dirty = true;
  confirms = 0;
  private answer?: (leave: boolean) => void;
  save: Promise<boolean> | null = null;

  hasUnsavedChanges() {
    return this.dirty;
  }
  confirmDiscard() {
    this.confirms++;
    return new Promise<boolean>((r) => (this.answer = r));
  }
  answerConfirm(leave: boolean) {
    this.answer?.(leave);
  }
  pendingSave() {
    return this.save;
  }
}

describe('unsavedChangesGuard (BUG-3885)', () => {
  let loggedIn: boolean;

  beforeEach(() => {
    loggedIn = true;
    TestBed.configureTestingModule({
      providers: [{ provide: LoginService, useValue: { isLoggedIn: () => loggedIn } }],
    });
  });

  const run = (page: HasUnsavedChanges) =>
    TestBed.runInInjectionContext(() =>
      unsavedChangesGuard(page, {} as ActivatedRouteSnapshot, {} as RouterStateSnapshot, {} as RouterStateSnapshot),
    ) as boolean | Promise<boolean>;

  const deferred = () => {
    let resolve!: (ok: boolean) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<boolean>((res, rej) => ((resolve = res), (reject = rej)));
    return { promise, resolve, reject };
  };

  it('lets a clean page go without asking', () => {
    const page = new FakePage();
    page.dirty = false;
    expect(run(page)).toBeTrue();
    expect(page.confirms).toBe(0);
  });

  it('asks on a dirty page (unchanged behavior)', async () => {
    const page = new FakePage();
    const result = run(page) as Promise<boolean>;
    expect(page.confirms).toBe(1);
    page.answerConfirm(true);
    expect(await result).toBeTrue();
  });

  it('lets a dirty page go after the session ended (unchanged behavior)', () => {
    const page = new FakePage();
    loggedIn = false;
    expect(run(page)).toBeTrue();
    expect(page.confirms).toBe(0);
  });

  it('waits for a save in flight instead of asking, then leaves when it succeeds', async () => {
    const page = new FakePage();
    const save = deferred();
    page.save = save.promise;
    const result = run(page) as Promise<boolean>;
    expect(page.confirms).toBe(0);
    page.dirty = false; // the page is clean once the server has it
    save.resolve(true);
    expect(await result).toBeTrue();
    expect(page.confirms).toBe(0);
  });

  it('stays when the save in flight fails', async () => {
    const page = new FakePage();
    const save = deferred();
    page.save = save.promise;
    const result = run(page) as Promise<boolean>;
    save.resolve(false);
    expect(await result).toBeFalse();
    expect(page.confirms).toBe(0);
  });

  it('stays when the save in flight throws', async () => {
    const page = new FakePage();
    const save = deferred();
    page.save = save.promise;
    const result = run(page) as Promise<boolean>;
    save.reject(new Error('boom'));
    expect(await result).toBeFalse();
  });

  it('lets the login redirect through when the save failed because the session ended', async () => {
    const page = new FakePage();
    const save = deferred();
    page.save = save.promise;
    const result = run(page) as Promise<boolean>;
    loggedIn = false;
    save.resolve(false);
    expect(await result).toBeTrue();
  });

  it('still asks when edits were made while the save was on its way', async () => {
    const page = new FakePage();
    const save = deferred();
    page.save = save.promise;
    const result = run(page) as Promise<boolean>;
    save.resolve(true); // page.dirty stays true: newer edits
    await Promise.resolve();
    await Promise.resolve();
    expect(page.confirms).toBe(1);
    page.answerConfirm(false);
    expect(await result).toBeFalse();
  });

  it('opens one dialog for two navigations at once (hash edit fires popstate + hashchange)', async () => {
    const page = new FakePage();
    const first = run(page) as Promise<boolean>;
    const second = run(page) as Promise<boolean>;
    expect(page.confirms).toBe(1);
    page.answerConfirm(true);
    expect(await first).toBeTrue();
    expect(await second).toBeTrue();
    // Once answered, a later navigation asks again.
    run(page);
    expect(page.confirms).toBe(2);
  });
});

describe('unsavedChangesGuard: language switch (BUG-3696)', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [{ provide: LoginService, useValue: { isLoggedIn: () => true } }],
    });
  });

  const go = (page: HasUnsavedChanges, from: string, to: string) =>
    TestBed.runInInjectionContext(() =>
      unsavedChangesGuard(
        page,
        {} as ActivatedRouteSnapshot,
        { url: from } as RouterStateSnapshot,
        { url: to } as RouterStateSnapshot,
      ),
    ) as boolean | Promise<boolean>;

  it('lets a dirty page switch language without asking (the page and its edits stay)', () => {
    const page = new FakePage();
    expect(go(page, '/ar/d3/roles/add', '/en/d3/roles/add')).toBeTrue();
    expect(go(page, '/en/d3/platform-offers/create', '/ar/d3/platform-offers/create')).toBeTrue();
    expect(page.confirms).toBe(0);
  });

  it('keeps query params in the comparison', () => {
    const page = new FakePage();
    expect(go(page, '/ar/d3/settings?tab=2', '/en/d3/settings?tab=2')).toBeTrue();
    expect(page.confirms).toBe(0);
    go(page, '/ar/d3/settings?tab=2', '/en/d3/settings?tab=3');
    expect(page.confirms).toBe(1);
  });

  it('still asks when the page changes too (unchanged behavior)', () => {
    const page = new FakePage();
    go(page, '/ar/d3/roles/add', '/en/d3/roles');
    expect(page.confirms).toBe(1);
  });

  it('still asks when leaving to another page in the same language (unchanged behavior)', () => {
    const page = new FakePage();
    go(page, '/ar/d3/roles/add', '/ar/d3/roles');
    expect(page.confirms).toBe(1);
  });
});

describe('isLanguageSwitchOnly (BUG-3696)', () => {
  it('is true only when the language segment alone differs', () => {
    expect(isLanguageSwitchOnly('/ar/d3/roles/add', '/en/d3/roles/add')).toBeTrue();
    expect(isLanguageSwitchOnly('/ar', '/en')).toBeTrue();
    expect(isLanguageSwitchOnly('/ar/d3/roles/add', '/ar/d3/roles/add')).toBeFalse();
    expect(isLanguageSwitchOnly('/ar/d3/roles/add', '/en/d3/roles/5')).toBeFalse();
    expect(isLanguageSwitchOnly('/ar/d3/x', '/fr/d3/x')).toBeFalse();
    expect(isLanguageSwitchOnly('/arabic/d3/x', '/en/d3/x')).toBeFalse();
    expect(isLanguageSwitchOnly(undefined, '/en/d3/x')).toBeFalse();
  });
});
