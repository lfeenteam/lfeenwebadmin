import { SidebarComponent } from './sidebar.component';

// BUG-4579: the collapse button's icon and the names of page links in the icon-only rail.
// Calls the members on a minimal stand-in, so no services or router are needed.
describe('SidebarComponent — collapse icon and rail link names (BUG-4579)', () => {
  const proto = SidebarComponent.prototype as any;
  const collapseIcon = Object.getOwnPropertyDescriptor(proto, 'collapseIcon')!.get!;

  const fake = (opts: { dir?: 'rtl' | 'ltr'; collapsed?: boolean; iconOnly?: boolean; count?: number; lang?: string }) => ({
    collapsed: !!opts.collapsed,
    isIconOnly: !!opts.iconOnly,
    currentLang: opts.lang ?? 'ar',
    settings: { getOptionsSignal: () => () => ({ dir: opts.dir ?? 'rtl' }) },
    getItemTitle: (item: any) => item.title,
    itemCount: () => opts.count ?? 0,
    translate: { instant: (_key: string, p: any) => `${p.count} pending` },
  });

  describe('collapseIcon', () => {
    it('Arabic (RTL): right-collapse when open, right-expand when collapsed', () => {
      expect(collapseIcon.call(fake({ dir: 'rtl', collapsed: false }))).toBe('layout-sidebar-right-collapse');
      expect(collapseIcon.call(fake({ dir: 'rtl', collapsed: true }))).toBe('layout-sidebar-right-expand');
    });

    it('English (LTR): left-collapse when open, left-expand when collapsed', () => {
      expect(collapseIcon.call(fake({ dir: 'ltr', collapsed: false }))).toBe('layout-sidebar-left-collapse');
      expect(collapseIcon.call(fake({ dir: 'ltr', collapsed: true }))).toBe('layout-sidebar-left-expand');
    });
  });

  describe('itemAriaLabel', () => {
    const item = { title: 'الإعدادات' };

    it('is null while the sidebar is expanded (the visible title names the link)', () => {
      expect(proto.itemAriaLabel.call(fake({ iconOnly: false }), item)).toBeNull();
    });

    it('is the item title in the icon-only rail', () => {
      expect(proto.itemAriaLabel.call(fake({ iconOnly: true }), item)).toBe('الإعدادات');
    });

    it('keeps the pending count in the name when there is one', () => {
      expect(proto.itemAriaLabel.call(fake({ iconOnly: true, count: 3 }), item)).toBe('الإعدادات، 3 pending');
      expect(proto.itemAriaLabel.call(fake({ iconOnly: true, count: 3, lang: 'en' }), { title: 'Settings' }))
        .toBe('Settings, 3 pending');
    });
  });
});
