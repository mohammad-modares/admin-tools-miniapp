/**
 * Date, time and number formatting, per language.
 *
 * Dates use Intl with the language's BCP-47 tag. For fa, deadlines show
 * the Jalali calendar first with the Gregorian date alongside it
 * (spec §9); other languages use the Gregorian calendar with their own
 * digits. All timestamps from the API are ISO-8601 UTC strings.
 */
import { languageDef, type LanguageCode } from '../../../src/shared/languages.js';

const EASTERN_ARABIC_DIGITS = '۰۱۲۳۴۵۶۷۸۹';

/** Convert Latin digits in a string/number to the language's digits. */
export function toDigits(
  input: string | number,
  lang: LanguageCode = 'fa',
): string {
  if (lang === 'fa' || lang === 'ar') {
    return String(input).replace(
      /[0-9]/g,
      (d) => EASTERN_ARABIC_DIGITS[Number(d)],
    );
  }
  return String(input);
}

/** Format a number with the language's grouping and digits. */
export function formatNumber(
  value: number,
  lang: LanguageCode,
): string {
  return new Intl.NumberFormat(languageDef(lang).bcp47).format(value);
}

/**
 * Format an ISO timestamp as a full date + time in the language's locale.
 * `timeZone` is the group's IANA zone when known (spec §5: deadlines
 * show in the group's local time); without it, UTC is used.
 */
export function formatDateTime(
  iso: string,
  lang: LanguageCode,
  timeZone?: string,
): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat(languageDef(lang).bcp47, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    ...(timeZone ? { timeZone } : { timeZone: 'UTC' }),
  }).format(d);
}

/** Format an ISO timestamp as a date (no time) in the language's locale. */
export function formatDate(
  iso: string,
  lang: LanguageCode,
  timeZone?: string,
): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat(languageDef(lang).bcp47, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    ...(timeZone ? { timeZone } : { timeZone: 'UTC' }),
  }).format(d);
}

/**
 * Jalali date for a timestamp, in Persian digits — e.g. «۱۳ آذر ۱۴۰۴».
 * Uses the Intl Persian calendar; no hand-rolled conversion.
 */
export function formatJalaliDate(
  iso: string,
  timeZone?: string,
): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    ...(timeZone ? { timeZone } : { timeZone: 'UTC' }),
  }).format(d);
}

/** Jalali date + time, e.g. «۱۳ آذر ۱۴۰۴، ۱۴:۳۰». */
export function formatJalaliDateTime(
  iso: string,
  timeZone?: string,
): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    ...(timeZone ? { timeZone } : { timeZone: 'UTC' }),
  }).format(d);
}

/**
 * Deadline display: for fa, Jalali first with the Gregorian date in
 * parentheses («۱۳ آذر ۱۴۰۴، ۱۴:۳۰ (۴ دسامبر ۲۰۲۵، ۱۴:۳۰)»); every other
 * language gets its own localized Gregorian date + time.
 */
export function formatDeadline(
  iso: string,
  lang: LanguageCode,
  timeZone?: string,
): string {
  if (lang === 'fa') {
    const gregorian = new Intl.DateTimeFormat('fa-IR-u-ca-gregory', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      ...(timeZone ? { timeZone } : { timeZone: 'UTC' }),
    }).format(new Date(iso));
    return `${formatJalaliDateTime(iso, timeZone)} (${gregorian})`;
  }
  return formatDateTime(iso, lang, timeZone);
}

/** Whole days from now until an ISO timestamp (negative when past). */
export function daysUntil(iso: string): number {
  const ms = new Date(iso).getTime() - Date.now();
  if (Number.isNaN(ms)) return 0;
  return Math.ceil(ms / 86_400_000);
}

/**
 * Convert a `datetime-local` input value (local wall time, no zone) to an
 * ISO-8601 UTC string for the API.
 */
export function localInputToIso(value: string): string {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return d.toISOString();
}

/**
 * Convert an ISO timestamp to the `datetime-local` input format
 * (local wall time, `YYYY-MM-DDTHH:mm`).
 */
export function isoToLocalInput(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number): string => String(n).padStart(2, '0');
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` +
    `T${pad(d.getHours())}:${pad(d.getMinutes())}`
  );
}
