import { Component, Input, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule } from '@ngx-translate/core';
import { DEMO_CHANNEL_ICONS, DemoChannel } from '../../../../interfaces/demo-account.model';
import { InvitationEditorStore } from './invitation-editor.store';
import { AppPluralPipe } from 'src/app/pipes/app-plural.pipe';
import { RovingFocusDirective } from '../../../../directives/roving-focus.directive';

// The server-rendered invitation in three tabs (Email · WhatsApp · SMS), plus the
// "send a copy to my email" button. The email HTML is shown only inside an iframe
// with sandbox="" (no scripts, no same-origin) — never through innerHTML.
@Component({
  selector: 'app-invitation-preview',
  standalone: true,
  imports: [CommonModule, TablerIconsModule, TranslateModule, AppPluralPipe, RovingFocusDirective],
  templateUrl: './invitation-preview.component.html',
  styleUrls: ['./invitation-preview.component.scss', './invitation-preview-layout.scss']
})
export class InvitationPreviewComponent {
  readonly store = inject(InvitationEditorStore);
  private readonly sanitizer = inject(DomSanitizer);

  /** Hides the test-copy button (no DemoAccounts.Manage). */
  @Input() canSendTest = true;
  @Input() disabled = false;

  /** The channels shown; sign-up links send only by SMS or Email. */
  @Input() tabs: DemoChannel[] = ['Email', 'WhatsApp', 'Sms'];
  readonly channelIcons = DEMO_CHANNEL_ICONS;

  /** null = follow the chosen channel. */
  private pickedTab: DemoChannel | null = null;
  private lastChannel: DemoChannel | null = null;
  private htmlCache: { html: string; safe: SafeHtml } | null = null;

  get tab(): DemoChannel {
    // A channel change in the form brings the matching tab forward.
    if (this.lastChannel !== this.store.channel) {
      this.lastChannel = this.store.channel;
      this.pickedTab = null;
    }
    const tab = this.pickedTab ?? this.store.channel;
    return this.tabs.includes(tab) ? tab : this.tabs[0];
  }

  pick(tab: DemoChannel): void {
    this.pickedTab = tab;
  }

  /**
   * The srcdoc for the sandboxed iframe. Trusted here only because sandbox="" keeps it
   * from running scripts or reaching this page. Cached so the frame is not reloaded on
   * every change detection.
   */
  get emailHtml(): SafeHtml | null {
    const html = this.store.preview?.email?.html;
    if (!html) return null;
    if (this.htmlCache?.html !== html) {
      this.htmlCache = { html, safe: this.sanitizer.bypassSecurityTrustHtml(withPhoneFit(html)) };
    }
    return this.htmlCache.safe;
  }
}

/**
 * Preview only (the email that is sent is untouched): the message is shown inside a phone screen,
 * so fit it to that width, break long links instead of scrolling sideways, and keep only a thin phone-like scrollbar.
 */
const PHONE_FIT_CSS =
  '<style>html,body{margin:0;overflow-x:hidden;scrollbar-width:thin;scrollbar-color:rgba(0,0,0,.28) transparent}' +
  '::-webkit-scrollbar{width:4px}::-webkit-scrollbar-thumb{background:rgba(0,0,0,.28);border-radius:4px}' +
  '::-webkit-scrollbar-track{background:transparent}' +
  'body{padding:12px 14px 20px;overflow-wrap:anywhere;word-break:break-word;font-size:13px;line-height:1.8}' +
  'img,table,div{max-width:100%!important}img{height:auto!important}table{width:100%!important}' +
  'a{word-break:break-all}</style>';

function withPhoneFit(html: string): string {
  const head = /<head[^>]*>/i.exec(html);
  if (head) return html.slice(0, head.index + head[0].length) + PHONE_FIT_CSS + html.slice(head.index + head[0].length);
  return PHONE_FIT_CSS + html;
}
