import {
  Component, DestroyRef, ElementRef, EventEmitter, HostListener, Injector, Input, OnInit, Output, afterNextRender, computed, inject, signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { Observable, Subscription, of } from 'rxjs';
import { switchMap } from 'rxjs/operators';
import { RIDE_SUPPORT_RULES, RideSupportMessage, RideSupportThread } from '../../../interfaces/ride-support.model';
import { RideSupportApi } from '../../../services/ride-support.service';
import { newRequestId } from '../../../utils/ride-money-normalize';
import { RideSupportError, parseRideSupportError, rideSupportErrorText } from '../../../utils/ride-support-errors';
import { riyadhToday } from '../../../utils/ride-trips-normalize';
import { rideTripTime } from '../../trips/ride-trips-format';
import { rideSafetyInitials } from '../../safety/ride-safety-format';

type ThreadStatus = 'loading' | 'ready' | 'forbidden' | 'unavailable' | 'error';

/** A message as the view draws it: the day line before it, the unread line, and whether it joins the one above. */
interface ThreadRow {
  m: RideSupportMessage;
  day: string | null;
  unreadBefore: boolean;
  cont: boolean;
}

/** A photo picked for the reply, shown from a local object URL until it is sent. */
interface PickedPhoto {
  file: File;
  url: string;
}

/** The same message sent again keeps its clientMessageId, so a retry never makes a second one. */
interface Pending {
  key: string;
  id: string;
}

/** Messages ten minutes apart or less from the same sender (same day) read as one group. */
const GROUP_MS = 10 * 60_000;

/**
 * TAS-3818: one support case's conversation between the team and the case's reporter, on the case's
 * page. The reporter's messages sit at the start, the team's at the end with the employee's name
 * (admins only see it). A photo is read through the relay (it needs the admin's token) and shown
 * from a local object URL.
 *
 * An admin with RideSupport.Manage replies with text (≤ 1000), a photo (an image ≤ 5 MB), or both
 * (the photo goes first, as its own message), while the relay says canSend and the case is open.
 * Every message carries a clientMessageId: new per message, the same one when the same message is
 * sent again after a failure. After a reply the thread is read again and `changed` tells the page
 * (its "waiting for your reply" mark clears). A failure here never blocks the case's page.
 */
@Component({
  selector: 'app-ride-support-thread',
  standalone: true,
  imports: [TranslateModule, TablerIconsModule],
  templateUrl: './ride-support-thread.component.html',
  styleUrl: './ride-support-thread.component.scss',
})
export class RideSupportThreadComponent implements OnInit {
  private api = inject(RideSupportApi);
  private translate = inject(TranslateService);
  private toastr = inject(ToastrService);
  private destroyRef = inject(DestroyRef);
  private injector = inject(Injector);
  private host: ElementRef<HTMLElement> = inject(ElementRef);

  @Input({ required: true }) caseId = '';
  @Input() reporterName = '';
  /** rider | driver */
  @Input() reporterRole = '';
  /** RideSupport.Manage (or local data). */
  @Input() canManage = false;
  /** The case isn't resolved (from the case's own details). */
  @Input() caseOpen = true;
  /** A reply went out, or the case turned out closed: the page reads the case again. */
  @Output() changed = new EventEmitter<void>();

  readonly messageMax = RIDE_SUPPORT_RULES.messageMax;

  readonly status = signal<ThreadStatus>('loading');
  readonly thread = signal<RideSupportThread | null>(null);
  readonly refreshing = signal(false);
  readonly today = signal(riyadhToday());
  /** messageId → object URL, or '' when the photo failed. */
  readonly photos = signal<Record<string, string>>({});
  readonly zoomed = signal<string | null>(null);

  readonly draft = signal('');
  readonly picked = signal<PickedPhoto | null>(null);
  readonly sending = signal(false);
  readonly messageError = signal<string | null>(null);
  readonly photoError = signal<string | null>(null);
  /** A refusal that isn't about the text or the photo (the 200-message limit, network…). */
  readonly sendError = signal<string | null>(null);

  readonly messages = computed(() => this.thread()?.messages ?? []);
  readonly length = computed(() => this.draft().trim().length);
  readonly tooLong = computed(() => this.length() > this.messageMax);
  /** Replying: the relay allows it, the case is open and this admin may manage cases. */
  readonly canReply = computed(() => !!this.thread()?.canSend && this.caseOpen && this.canManage);
  /** Why there is no reply box, when there is none. */
  readonly locked = computed<'closed' | 'viewOnly' | null>(() => {
    if (this.canReply()) return null;
    if (!this.caseOpen || (this.thread() && !this.thread()!.canSend)) return 'closed';
    return 'viewOnly';
  });
  /** The reporter's last messages with no reply yet (while the case is open). */
  readonly unanswered = computed(() => {
    if (!this.caseOpen) return 0;
    const list = this.messages();
    let n = 0;
    for (let i = list.length - 1; i >= 0 && list[i].senderKey === 'reporter'; i--) n++;
    return n;
  });
  readonly rows = computed<ThreadRow[]>(() => {
    this.today();
    const list = this.messages();
    const firstUnread = this.unanswered() ? list.length - this.unanswered() : -1;
    let lastDay = '';
    let prev: RideSupportMessage | null = null;
    return list.map((m, i) => {
      const dayText = this.time(m.sentAtUtc).day || '';
      const day = dayText !== lastDay ? dayText : null;
      if (day !== null) lastDay = dayText;
      const unreadBefore = i === firstUnread;
      const cont = !!prev && day === null && !unreadBefore && prev.senderKey === m.senderKey && prev.senderName === m.senderName
        && Math.abs((Date.parse(m.sentAtUtc ?? '') || 0) - (Date.parse(prev.sentAtUtc ?? '') || 0)) <= GROUP_MS;
      prev = m;
      return { m, day, unreadBefore, cont };
    });
  });

  private loadSub: Subscription | null = null;
  private urls: string[] = [];
  private asked = new Set<string>();
  private pendingText: Pending | null = null;
  private pendingPhoto: Pending | null = null;

  constructor() {
    const refresh = setInterval(() => this.autoRefresh(), RIDE_SUPPORT_RULES.threadRefreshMs);
    this.destroyRef.onDestroy(() => {
      clearInterval(refresh);
      this.urls.forEach((u) => URL.revokeObjectURL(u));
      const p = this.picked();
      if (p) URL.revokeObjectURL(p.url);
    });
  }

  ngOnInit(): void {
    this.load();
  }

  /** Reads the conversation. Silent keeps it on screen (and ignores a failure once shown). */
  load(silent = false): void {
    if (silent) this.refreshing.set(true);
    else this.status.set('loading');
    this.loadSub?.unsubscribe();
    this.loadSub = this.api
      .messages(this.caseId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (t) => {
          const grew = t.messages.length !== this.messages().length;
          this.refreshing.set(false);
          this.thread.set(t);
          this.today.set(riyadhToday());
          this.status.set('ready');
          this.loadPhotos();
          if (!silent || grew) afterNextRender(() => this.scrollToEnd(), { injector: this.injector });
        },
        error: (err) => {
          this.refreshing.set(false);
          if (silent && this.status() === 'ready') return;
          const e = parseRideSupportError(err);
          this.status.set(e.target === 'forbidden' ? 'forbidden' : e.target === 'unavailable' ? 'unavailable' : 'error');
        },
      });
  }

  // ── Reply ───────────────────────────────────────────────────────────────────

  onInput(value: string): void {
    this.draft.set(value);
    if (this.messageError()) this.messageError.set(null);
    if (this.sendError()) this.sendError.set(null);
  }

  /** Ctrl / ⌘ + Enter sends; Enter alone makes a new line. */
  onKeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      this.send();
    }
  }

  pickPhoto(): void {
    if (this.sending()) return;
    this.host.nativeElement.querySelector<HTMLInputElement>('.rspt-file')?.click();
  }

  onFile(input: HTMLInputElement): void {
    const file = input.files?.[0] ?? null;
    input.value = ''; // the same file can be picked again
    if (!file) return;
    this.sendError.set(null);
    if (!(file.type || '').startsWith('image/')) {
      this.photoError.set(this.translate.instant('d3.ride.support.thread.errors.notImage'));
      return;
    }
    if (file.size > RIDE_SUPPORT_RULES.photoMaxBytes) {
      this.photoError.set(this.translate.instant('d3.ride.support.thread.errors.photoTooBig'));
      return;
    }
    this.dropPhoto();
    this.photoError.set(null);
    this.picked.set({ file, url: URL.createObjectURL(file) });
  }

  dropPhoto(): void {
    const p = this.picked();
    if (p) URL.revokeObjectURL(p.url);
    this.picked.set(null);
    this.pendingPhoto = null;
    this.photoError.set(null);
  }

  send(): void {
    if (this.sending() || !this.canReply()) return;
    const text = this.draft().trim();
    const photo = this.picked();
    this.messageError.set(null);
    this.sendError.set(null);
    if (!text && !photo) {
      this.messageError.set(this.translate.instant('d3.ride.support.errors.messageRequired'));
      this.focusBox();
      return;
    }
    if (text.length > this.messageMax) {
      this.messageError.set(this.translate.instant('d3.ride.support.errors.messageTooLong'));
      this.focusBox();
      return;
    }

    const photoId = photo ? this.idFor('photo', `${photo.file.name}|${photo.file.size}|${photo.file.lastModified}`) : null;
    const textId = text ? this.idFor('text', text) : null;
    let photoSent = false;

    this.sending.set(true);
    const photo$: Observable<void> = photo && photoId ? this.api.sendPhoto(this.caseId, photo.file, photoId) : of(undefined);
    photo$
      .pipe(
        switchMap(() => {
          if (photo) {
            photoSent = true;
            this.dropPhoto();
          }
          return text && textId ? this.api.sendText(this.caseId, text, textId) : of(undefined);
        }),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe({
        next: () => {
          this.sending.set(false);
          this.pendingText = null;
          this.draft.set('');
          this.load(true);
          this.changed.emit();
          this.focusBox();
        },
        error: (err) => {
          this.sending.set(false);
          // The photo went out before the text failed: show it, and tell the page.
          if (photoSent) {
            this.load(true);
            this.changed.emit();
          }
          this.onSendError(parseRideSupportError(err), photoSent || !photo);
        },
      });
  }

  // ── Photos ──────────────────────────────────────────────────────────────────

  zoom(messageId: string): void {
    const url = this.photos()[messageId];
    if (url) this.zoomed.set(url);
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.zoomed()) this.zoomed.set(null);
  }

  // ── View helpers ────────────────────────────────────────────────────────────

  time(utc: string | null): { time: string; day: string; full: string } {
    return rideTripTime(this.translate, utc, this.today());
  }

  initials(name: string | null | undefined): string {
    return rideSafetyInitials(name);
  }

  roleText(): string {
    return this.translate.instant(`d3.ride.support.role.${this.reporterRole === 'driver' ? 'driver' : 'rider'}`);
  }

  // ── Private ─────────────────────────────────────────────────────────────────

  /** The clientMessageId for this content: the pending one when it's the same message again, else a new one. */
  private idFor(kind: 'text' | 'photo', key: string): string {
    const current = kind === 'text' ? this.pendingText : this.pendingPhoto;
    if (current && current.key === key) return current.id;
    const next = { key, id: newRequestId() };
    if (kind === 'text') this.pendingText = next;
    else this.pendingPhoto = next;
    return next.id;
  }

  private onSendError(e: RideSupportError, photoDone: boolean): void {
    const message = rideSupportErrorText(this.translate, e);
    if (e.target === 'message') {
      this.messageError.set(message);
      this.focusBox();
    } else if (e.target === 'photo' && !photoDone) {
      this.photoError.set(message);
    } else if (e.target === 'closed') {
      // Closed meanwhile: say so and show the case (and this thread) as they are now.
      this.toastr.warning(message);
      this.load(true);
      this.changed.emit();
    } else if (e.target === 'notFound') {
      this.changed.emit();
    } else {
      this.sendError.set(message);
    }
  }

  /** Reads each photo once, through the relay. */
  private loadPhotos(): void {
    const caseId = this.caseId;
    for (const m of this.messages()) {
      if (!m.hasPhoto || this.asked.has(m.messageId)) continue;
      this.asked.add(m.messageId);
      this.api
        .photo(caseId, m.messageId)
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

  private autoRefresh(): void {
    if (this.status() !== 'ready' || this.refreshing() || this.sending()) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    this.load(true);
  }

  private scrollToEnd(): void {
    const list = this.host.nativeElement.querySelector<HTMLElement>('.rspt-list');
    if (list) list.scrollTop = list.scrollHeight;
  }

  private focusBox(): void {
    queueMicrotask(() => this.host.nativeElement.querySelector<HTMLTextAreaElement>('#rspt-reply')?.focus());
  }
}
