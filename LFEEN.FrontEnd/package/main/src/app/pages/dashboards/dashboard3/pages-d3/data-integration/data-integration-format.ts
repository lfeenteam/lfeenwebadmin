import { TranslateService } from '@ngx-translate/core';
import { formatLocalizedDateTime } from 'src/app/utils/date-format.util';
import { formatAppNumber } from 'src/app/utils/locale-format.util';
import { MigrationEvent, MigrationRequest } from './data-integration.model';

/** «24 ديسمبر 2026، 10:12 ص» in Riyadh time; '—' when missing. */
export function diDateTime(iso: string | null | undefined, lang: string): string {
  const dt = formatLocalizedDateTime(iso, lang);
  return dt ? `${dt.date}${lang === 'en' ? ', ' : '، '}${dt.time}` : '—';
}

export function diDate(iso: string | null | undefined, lang: string): string {
  return formatLocalizedDateTime(iso, lang)?.date ?? '—';
}

export function diNumber(n: number | null | undefined, lang: string): string {
  return formatAppNumber(n ?? 0, lang);
}

/** 1.8 MB / 640 KB. */
export function diFileSize(bytes: number, lang: string): string {
  if (!bytes) return '—';
  const kb = bytes / 1024;
  if (kb < 1024) return `${formatAppNumber(Math.max(1, Math.round(kb)), lang)} KB`;
  return `${formatAppNumber(Math.round((kb / 1024) * 10) / 10, lang)} MB`;
}

/** The server's label when it sends one (in the request's language), else ours. */
export function diStatusText(r: MigrationRequest, translate: TranslateService): string {
  return r.statusLabel ?? translate.instant(`d3.dataIntegration.status.${r.statusKey}`);
}

const KNOWN_ACTIONS = new Set([
  'requested', 'taken', 'file_downloaded', 'import_prepared', 'sheet_changed', 'value_choice_set', 'row_edited',
  'row_excluded', 'ready', 'cancelled_by_team', 'cancelled_by_host', 'committed', 'import_ended', 'expired',
]);

/** Who did the step: the host, the system, or the member's name as written by the relay. */
export function diEventActor(e: MigrationEvent, translate: TranslateService): string {
  if (e.actor === 'host') return translate.instant('d3.dataIntegration.events.actorHost');
  if (e.actor === 'system') return translate.instant('d3.dataIntegration.events.actorSystem');
  return e.actor || translate.instant('d3.dataIntegration.events.actorTeam');
}

export function diEventAction(e: MigrationEvent, translate: TranslateService): string {
  return KNOWN_ACTIONS.has(e.action)
    ? translate.instant(`d3.dataIntegration.events.${e.action}`)
    : e.action;
}

/** Ids and file names in detail are technical; notes and reasons (ready / cancelled) are shown. */
export function diEventDetail(e: MigrationEvent): string | null {
  if (!e.detail) return null;
  return ['ready', 'cancelled_by_team', 'cancelled_by_host'].includes(e.action) ? e.detail : null;
}
