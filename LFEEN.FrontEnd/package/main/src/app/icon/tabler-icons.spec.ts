import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TablerIconsModule } from 'angular-tabler-icons';
import * as AllTablerIcons from 'angular-tabler-icons/icons';
import { TABLER_ICONS } from './tabler-icons';
import { NavItem } from '../layouts/full/vertical/sidebar/nav-item/nav-item';
import { navItems as verticalNav } from '../layouts/full/vertical/sidebar/sidebar-data';
import { navItems as horizontalNav } from '../layouts/full/horizontal/sidebar/sidebar-data';

// Same name → export mapping angular-tabler-icons uses at runtime.
const exportName = (name: string) =>
  'Icon' +
  name
    .toLowerCase()
    .replace(/(?:^\w|[A-Z]|\b\w)/g, (c) => c.toUpperCase())
    .replace(/[-_]/g, '');

const iconNames = (items: NavItem[]): string[] =>
  items.flatMap((i) => [...(i.iconName ? [i.iconName] : []), ...iconNames(i.children ?? [])]);

@Component({
  standalone: true,
  imports: [TablerIconsModule],
  template: `<i-tabler name="settings"></i-tabler>`,
})
class HostComponent {}

describe('TABLER_ICONS (the picked icon set)', () => {
  it('is a real subset of Tabler with identical SVGs (no icon changes shape)', () => {
    const all = AllTablerIcons as unknown as Record<string, string>;
    const picked = TABLER_ICONS as unknown as Record<string, string>;
    const entries = Object.entries(picked);
    expect(entries.length).toBeGreaterThan(0);
    expect(entries.length).toBeLessThan(Object.keys(all).length);
    for (const [key, svg] of entries) {
      expect(svg).withContext(key).toBe(all[key]);
    }
  });

  it('has every sidebar icon (vertical and horizontal menus)', () => {
    const picked = TABLER_ICONS as unknown as Record<string, string>;
    const missing = [...new Set([...iconNames(verticalNav), ...iconNames(horizontalNav)])].filter(
      (n) => !picked[exportName(n)]
    );
    expect(missing).withContext('sidebar icons not in TABLER_ICONS — run npm run icons').toEqual([]);
  });

  it('has the d3 sidebar collapse/expand icons for both directions (BUG-4579)', () => {
    const picked = TABLER_ICONS as unknown as Record<string, string>;
    for (const name of [
      'layout-sidebar-right-expand',
      'layout-sidebar-right-collapse',
      'layout-sidebar-left-expand',
      'layout-sidebar-left-collapse',
    ]) {
      expect(picked[exportName(name)]).withContext(name).toBeTruthy();
    }
  });

  it('renders an icon as an SVG through the module', () => {
    TestBed.configureTestingModule({
      imports: [HostComponent, TablerIconsModule.pick(TABLER_ICONS)],
    });
    const fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('i-tabler svg')).not.toBeNull();
  });
});
