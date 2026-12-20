import { Component, ComponentRef, DestroyRef, ElementRef, HostListener, Injector, computed, inject, signal, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationStart, Router } from '@angular/router';
import { Overlay, OverlayRef } from '@angular/cdk/overlay';
import { ComponentPortal } from '@angular/cdk/portal';
import { MatDialog } from '@angular/material/dialog';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { filter } from 'rxjs';
import { CoreService } from 'src/app/services/core.service';
import { LoginService } from 'src/app/pages/dashboards/dashboard3/services/login/login.service';
import { AdminSearchService } from 'src/app/pages/dashboards/dashboard3/services/admin-search.service';
import { GlobalSearchPanelComponent } from './global-search-panel.component';

const SHEET_ID = 'd3-global-search';
/** The list is as wide as the field, but never narrower than this. */
const MIN_LIST_WIDTH = 440;

/**
 * The header's search field (TAS-2999). On wide screens it's a real input: typing in it
 * opens the result list right under it (the list is a CDK overlay that the field drives —
 * text, arrows, Enter, Esc). On small screens an icon opens the search full screen.
 * Ctrl/⌘+K focuses the field (or opens the full-screen search) from anywhere.
 */
@Component({
  selector: 'app-d3-global-search',
  standalone: true,
  imports: [TablerIconsModule, TranslateModule],
  template: `
    <div #box class="gs-box" [class.is-open]="isOpen()">
      <i-tabler name="search" class="gs-box-icon" aria-hidden="true"></i-tabler>
      <input #field
             class="gs-box-input"
             type="search"
             autocomplete="off"
             spellcheck="false"
             enterkeyhint="search"
             role="combobox"
             aria-autocomplete="list"
             [attr.aria-expanded]="isOpen()"
             [attr.aria-controls]="isOpen() ? 'gs-listbox' : null"
             [attr.aria-activedescendant]="activeId()"
             [attr.aria-label]="'d3.globalSearch.label' | translate"
             [attr.aria-keyshortcuts]="isMac ? 'Meta+K' : 'Control+K'"
             [attr.dir]="query() ? 'auto' : (isRtl() ? 'rtl' : 'ltr')"
             [placeholder]="'d3.globalSearch.trigger' | translate"
             [value]="query()"
             (focus)="openList()"
             (click)="openList()"
             (input)="onInput($any($event.target).value)"
             (keydown)="onKeydown($event)" />
      @if (query()) {
        <button type="button" class="gs-box-clear" tabindex="-1"
                (mousedown)="$event.preventDefault()" (click)="clear()"
                [attr.aria-label]="'d3.globalSearch.clear' | translate">
          <i-tabler name="x"></i-tabler>
        </button>
      } @else {
        <kbd class="gs-box-kbd" aria-hidden="true">{{ isMac ? '⌘' : 'Ctrl' }} K</kbd>
      }
    </div>

    <button #iconBtn type="button" class="gs-icon-btn" (click)="openSheet()"
            aria-haspopup="dialog"
            [attr.aria-label]="'d3.globalSearch.label' | translate">
      <i-tabler name="search" aria-hidden="true"></i-tabler>
    </button>
  `,
  styleUrl: './global-search-trigger.component.scss',
})
export class GlobalSearchTriggerComponent {
  private readonly dialog = inject(MatDialog);
  private readonly overlay = inject(Overlay);
  private readonly injector = inject(Injector);
  private readonly settings = inject(CoreService);
  private readonly login = inject(LoginService);
  private readonly translate = inject(TranslateService);
  private readonly search = inject(AdminSearchService);
  private readonly box = viewChild.required<ElementRef<HTMLElement>>('box');
  private readonly field = viewChild.required<ElementRef<HTMLInputElement>>('field');
  private readonly iconBtn = viewChild.required<ElementRef<HTMLButtonElement>>('iconBtn');

  readonly isRtl = computed(() => this.settings.getOptionsSignal()().language !== 'en');
  readonly isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent);
  readonly query = this.search.lastQuery;

  private overlayRef: OverlayRef | null = null;
  private readonly panel = signal<ComponentRef<GlobalSearchPanelComponent> | null>(null);
  readonly isOpen = computed(() => !!this.panel());
  readonly activeId = computed(() => this.panel()?.instance.activeId() ?? null);

  constructor() {
    const destroyRef = inject(DestroyRef);
    // Back / forward or any other navigation closes the list.
    inject(Router).events
      .pipe(filter(e => e instanceof NavigationStart), takeUntilDestroyed(destroyRef))
      .subscribe(() => this.closeList());
    destroyRef.onDestroy(() => this.closeList());
  }

  @HostListener('document:keydown', ['$event'])
  onShortcut(event: KeyboardEvent): void {
    // event.code: K on any keyboard layout (Arabic included, where event.key is "ن").
    if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
    if (event.code !== 'KeyK' && event.key.toLowerCase() !== 'k') return;
    if (!this.login.isLoggedIn()) return;
    // A modal dialog is open (BUG-4412): the header is behind its backdrop, so the shortcut does
    // nothing — focus and typing stay in the dialog, and no result can navigate away under it.
    // The key is still taken, so the browser doesn't jump to its own address bar.
    if (this.isDialogOpen()) {
      event.preventDefault();
      return;
    }
    // Both headers may be in the DOM for a moment: only the visible one answers.
    const field = this.field().nativeElement;
    const iconBtn = this.iconBtn().nativeElement;
    if (!field.offsetParent && !iconBtn.offsetParent) return;
    event.preventDefault();
    if (field.offsetParent) {
      field.focus();
      field.select();
      this.openList();
    } else {
      this.openSheet();
    }
  }

  // ── Field ──

  onInput(value: string): void {
    this.query.set(value);
    this.openList();
  }

  clear(): void {
    this.query.set('');
    this.field().nativeElement.focus();
  }

  onKeydown(event: KeyboardEvent): void {
    switch (event.key) {
      case 'Escape':
        event.preventDefault();
        // The field owns this Esc (BUG-4412): it must not also reach an open dialog's Esc
        // (CDK dispatches keydown from <body> to the top overlay) or a drawer's
        // document:keydown.escape — one Esc, one action.
        event.stopPropagation();
        // First Esc closes the list, the next clears the text, the last leaves the field.
        if (this.isOpen()) this.closeList();
        else if (this.query()) this.query.set('');
        else this.field().nativeElement.blur();
        return;
      case 'Tab':
        // Tab moves between the type filters while there are any; otherwise it leaves the field.
        if (!this.isOpen() || !this.panel()?.instance.onKeydown(event)) this.closeList();
        return;
      case 'ArrowDown':
      case 'ArrowUp':
      case 'Enter':
        if (!this.isOpen()) {
          if (event.key !== 'Enter') {
            event.preventDefault();
            this.openList();
          }
          return;
        }
        this.panel()?.instance.onKeydown(event);
        return;
    }
  }

  // ── Result list (wide screens) ──

  openList(): void {
    if (this.overlayRef) return;
    // Never over a modal dialog (BUG-4412), e.g. when focus comes back to the field on its own.
    if (this.isDialogOpen()) return;
    // The list hangs right under the field, edge to edge with it, as one piece.
    const positionStrategy = this.overlay.position()
      .flexibleConnectedTo(this.box())
      .withPositions([
        { originX: 'start', originY: 'bottom', overlayX: 'start', overlayY: 'top', offsetY: 6 },
        { originX: 'end', originY: 'bottom', overlayX: 'end', overlayY: 'top', offsetY: 6 },
      ])
      .withFlexibleDimensions(false)
      .withPush(true)
      .withViewportMargin(16);

    const ref = this.overlay.create({
      positionStrategy,
      scrollStrategy: this.overlay.scrollStrategies.reposition(),
      // No backdrop: the field stays clickable; a click anywhere else closes the list.
      hasBackdrop: false,
      panelClass: 'd3-gs-list-pane',
      direction: this.isRtl() ? 'rtl' : 'ltr',
      width: this.listWidth(),
    });

    const panel = ref.attach(new ComponentPortal(GlobalSearchPanelComponent, null, this.injector));
    panel.setInput('mode', 'dropdown');
    // A result was opened: it navigates, so the field lets go of the focus too.
    panel.instance.closeRequest.subscribe(() => {
      this.closeList();
      this.field().nativeElement.blur();
    });
    ref.outsidePointerEvents().subscribe(e => {
      if (!this.box().nativeElement.contains(e.target as Node)) this.closeList();
    });

    this.overlayRef = ref;
    this.panel.set(panel);
  }

  /** Keeps the list as wide as the field, and attached to it (window resized, layout moved). */
  @HostListener('window:resize')
  relayout(): void {
    if (!this.overlayRef) return;
    // The bar got too narrow and the field turned into the icon: drop the list it anchored.
    if (!this.box().nativeElement.offsetParent) {
      this.closeList();
      return;
    }
    this.overlayRef.updateSize({ width: this.listWidth() });
    this.overlayRef.updatePosition();
  }

  private listWidth(): number {
    const field = this.box().nativeElement.getBoundingClientRect().width;
    return Math.min(Math.max(field, MIN_LIST_WIDTH), window.innerWidth - 32);
  }

  /** A modal dialog other than the search's own full-screen sheet is open (all app dialogs have a backdrop). */
  private isDialogOpen(): boolean {
    return this.dialog.openDialogs.some(d => d.id !== SHEET_ID);
  }

  private closeList(): void {
    if (!this.overlayRef) return;
    this.overlayRef.dispose();
    this.overlayRef = null;
    this.panel.set(null);
  }

  // ── Full screen (small screens) ──

  openSheet(): void {
    if (this.dialog.getDialogById(SHEET_ID)) return;
    const ref = this.dialog.open(GlobalSearchPanelComponent, {
      id: SHEET_ID,
      panelClass: 'd3-global-search-panel',
      backdropClass: 'd3-global-search-backdrop',
      direction: this.isRtl() ? 'rtl' : 'ltr',
      ariaLabel: this.translate.instant('d3.globalSearch.label'),
      // The panel focuses (and selects) its own field.
      autoFocus: false,
      restoreFocus: true,
      width: '100vw',
      maxWidth: '100vw',
      height: '100dvh',
      maxHeight: '100dvh',
      position: { top: '0' },
    });
    ref.componentRef?.setInput('mode', 'sheet');
    ref.componentInstance.closeRequest.subscribe(() => ref.close());
  }
}
