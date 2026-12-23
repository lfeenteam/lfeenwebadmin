import { Component, DestroyRef, ElementRef, EventEmitter, HostListener, Input, OnInit, Output, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { A11yModule } from '@angular/cdk/a11y';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { RideChatConversation, RideChatMessage, RideTripChat } from '../../../interfaces/ride-trip-chat.model';
import { RideTripChatApi } from '../../../services/ride-trip-chat.service';
import { parseRideTripChatError } from '../../../utils/ride-trip-chat-errors';
import { riyadhToday } from '../../../utils/ride-trips-normalize';
import { rideTripTime } from '../ride-trips-format';

type ChatStatus = 'loading' | 'ready' | 'private' | 'forbidden' | 'unavailable' | 'notFound' | 'error';

/**
 * TAS-3664: one trip's rider ↔ captain chat, read-only, in a side panel over the trip page. One tab
 * per captain who held the trip; a message someone reported is marked. Photos are read through the
 * relay (with the admin's token) and shown from a local object URL. A trip with no report and no SOS
 * answers 403 TRIP_CHAT_ADMIN_NOT_ALLOWED: the panel says "the chat is private".
 */
@Component({
  selector: 'app-ride-trip-chat',
  standalone: true,
  imports: [A11yModule, TranslateModule, TablerIconsModule],
  templateUrl: './ride-trip-chat.component.html',
  styleUrl: './ride-trip-chat.component.scss',
})
export class RideTripChatComponent implements OnInit {
  private api = inject(RideTripChatApi);
  private translate = inject(TranslateService);
  private destroyRef = inject(DestroyRef);
  private host: ElementRef<HTMLElement> = inject(ElementRef);

  @Input({ required: true }) tripId = '';
  /** The trip's short number, for the title. */
  @Input() shortId = '';
  @Input() riderName: string | null = null;
  /** driverId → name, from the trip (its captain and the captains it was offered to). */
  @Input() captains: Record<string, string> = {};
  /** The trip's captain now; the other conversations are captains who left. */
  @Input() currentDriverId: string | null = null;
  @Output() closed = new EventEmitter<void>();

  readonly status = signal<ChatStatus>('loading');
  readonly chat = signal<RideTripChat | null>(null);
  readonly selected = signal(0);
  /** messageId → object URL, or '' when the photo failed. */
  readonly photos = signal<Record<string, string>>({});
  readonly zoomed = signal<string | null>(null);
  readonly today = signal(riyadhToday());

  readonly conversation = computed<RideChatConversation | null>(() => this.chat()?.conversations[this.selected()] ?? null);
  readonly tabs = computed(() =>
    (this.chat()?.conversations ?? []).map((c, i) => ({
      index: i,
      name: this.captainName(c.driverId, i),
      current: !!this.currentDriverId && c.driverId === this.currentDriverId,
      reported: c.messages.some((m) => m.reportsCount > 0),
    }))
  );
  readonly reportedHere = computed(() => (this.conversation()?.messages ?? []).filter((m) => m.reportsCount > 0).length);

  private urls: string[] = [];
  private asked = new Set<string>();

  constructor() {
    this.destroyRef.onDestroy(() => this.urls.forEach((u) => URL.revokeObjectURL(u)));
  }

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.status.set('loading');
    this.api
      .chat(this.tripId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (c) => {
          this.chat.set(c);
          this.today.set(riyadhToday());
          // Open on the conversation that holds a reported message, else the last captain's.
          const withReport = c.conversations.findIndex((x) => x.messages.some((m) => m.reportsCount > 0));
          this.selected.set(withReport >= 0 ? withReport : Math.max(0, c.conversations.length - 1));
          this.status.set('ready');
          this.loadPhotos();
        },
        error: (err) => {
          const e = parseRideTripChatError(err);
          this.status.set(
            e.target === 'private' ? 'private'
            : e.target === 'forbidden' ? 'forbidden'
            : e.target === 'unavailable' ? 'unavailable'
            : e.target === 'notFound' ? 'notFound'
            : 'error'
          );
        },
      });
  }

  select(i: number): void {
    if (i === this.selected()) return;
    this.selected.set(i);
    this.loadPhotos();
  }

  close(): void {
    this.closed.emit();
  }

  /** Scrolls to the first reported message of the open conversation. */
  jumpToReported(): void {
    const el = this.host.nativeElement.querySelector<HTMLElement>('[data-reported="true"]');
    el?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
    el?.focus?.();
  }

  zoom(messageId: string): void {
    const url = this.photos()[messageId];
    if (url) this.zoomed.set(url);
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.zoomed()) this.zoomed.set(null);
    else this.close();
  }

  // ── View helpers ────────────────────────────────────────────────────────────

  time(utc: string | null): { time: string; day: string; full: string } {
    return rideTripTime(this.translate, utc, this.today());
  }

  /** The words of a message; a quick reply without text shows its key. */
  words(m: RideChatMessage): string {
    return m.text ?? (m.kind === 'quick_reply' ? m.quickReplyKey ?? '' : '');
  }

  roleName(role: string): string {
    return this.translate.instant(`d3.ride.trips.chat.${role === 'driver' ? 'captain' : 'rider'}`);
  }

  private captainName(driverId: string, i: number): string {
    return this.captains[driverId] || this.translate.instant('d3.ride.trips.chat.captainN', { n: i + 1 });
  }

  /** Reads the open conversation's photos once each, through the relay. */
  private loadPhotos(): void {
    const tripId = this.tripId;
    for (const m of this.conversation()?.messages ?? []) {
      if (!m.hasPhoto || this.asked.has(m.messageId)) continue;
      this.asked.add(m.messageId);
      this.api
        .photo(tripId, m.messageId)
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe({
          next: (blob) => {
            const url = URL.createObjectURL(blob);
            this.urls.push(url);
            this.photos.update((p) => ({ ...p, [m.messageId]: url }));
          },
          error: () => this.photos.update((p) => ({ ...p, [m.messageId]: '' })),
        });
    }
  }
}
