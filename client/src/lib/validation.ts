/**
 * Client-side form validation — the same limits the server enforces
 * (CONTRACT.md validation rules, spec §6–§8). A form that fails here
 * never hits the network; the server still re-validates everything.
 *
 * Every failure maps to the `invalid_input` error code so the UI shows
 * the localized `errors.invalidInput` string, never a raw code.
 */

export const GIVEAWAY_LIMITS = {
  titleMin: 1,
  titleMax: 128,
  descriptionMax: 512,
  winnerMin: 1,
  winnerMax: 20,
  reserveMin: 0,
  reserveMax: 5,
  /** Deadline must be 10 min – 30 days in the future. */
  deadlineMinMinutes: 10,
  deadlineMaxDays: 30,
  maxChannels: 3,
} as const;

export const POLL_LIMITS = {
  questionMin: 1,
  questionMax: 300,
  optionsMin: 2,
  optionsMax: 10,
  optionMin: 1,
  optionMax: 100,
  maxChoicesMin: 1,
  maxChoicesMax: 10,
  /** Deadline must be in the future and at most 30 days ahead. */
  deadlineMaxDays: 30,
} as const;

export const EVENT_LIMITS = {
  titleMin: 1,
  titleMax: 128,
  descriptionMax: 512,
} as const;

export const SCHEDULED_LIMITS = {
  textMin: 1,
  textMax: 4000,
  /** Send time must be in the future and at most 30 days ahead. */
  sendAtMaxDays: 30,
} as const;

export const MEMBERSHIP_LIMITS = {
  priceMin: 1,
  priceMax: 10000,
  daysMin: 1,
  daysMax: 365,
} as const;

const CHANNEL_RE = /^[A-Za-z0-9_]+$/;

/** Parse a comma-separated channel list; null when any name is invalid. */
export function parseChannels(raw: string): string[] | null {
  const names = raw
    .split(',')
    .map((s) => s.trim().replace(/^@/, ''))
    .filter((s) => s.length > 0);
  if (names.length > GIVEAWAY_LIMITS.maxChannels) return null;
  if (names.some((n) => !CHANNEL_RE.test(n))) return null;
  return names;
}

export interface GiveawayFormValues {
  title: string;
  description: string;
  winnerCount: number;
  reserveCount: number;
  deadlineAt: string;
  channelsRaw: string;
  minMembershipDays: number;
  excludeRecentWinners: boolean;
}

export function validateGiveaway(v: GiveawayFormValues): string | null {
  if (
    v.title.trim().length < GIVEAWAY_LIMITS.titleMin ||
    v.title.trim().length > GIVEAWAY_LIMITS.titleMax
  ) {
    return 'invalid_input';
  }
  if (v.description.length > GIVEAWAY_LIMITS.descriptionMax) {
    return 'invalid_input';
  }
  if (
    !Number.isInteger(v.winnerCount) ||
    v.winnerCount < GIVEAWAY_LIMITS.winnerMin ||
    v.winnerCount > GIVEAWAY_LIMITS.winnerMax
  ) {
    return 'invalid_input';
  }
  if (
    !Number.isInteger(v.reserveCount) ||
    v.reserveCount < GIVEAWAY_LIMITS.reserveMin ||
    v.reserveCount > GIVEAWAY_LIMITS.reserveMax
  ) {
    return 'invalid_input';
  }
  const deadline = new Date(v.deadlineAt).getTime();
  const now = Date.now();
  if (
    Number.isNaN(deadline) ||
    deadline < now + GIVEAWAY_LIMITS.deadlineMinMinutes * 60_000 ||
    deadline > now + GIVEAWAY_LIMITS.deadlineMaxDays * 86_400_000
  ) {
    return 'invalid_input';
  }
  if (parseChannels(v.channelsRaw) === null) return 'invalid_input';
  if (!Number.isInteger(v.minMembershipDays) || v.minMembershipDays < 0) {
    return 'invalid_input';
  }
  return null;
}

export interface PollFormValues {
  kind: 'single' | 'multiple' | 'quiz';
  question: string;
  options: string[];
  maxChoices: number;
  correctOption: number | null;
  explanation: string;
  anonymous: boolean;
  deadlineAt: string;
}

export function validatePoll(v: PollFormValues): string | null {
  if (
    v.question.trim().length < POLL_LIMITS.questionMin ||
    v.question.trim().length > POLL_LIMITS.questionMax
  ) {
    return 'invalid_input';
  }
  const options = v.options.map((o) => o.trim());
  if (
    options.length < POLL_LIMITS.optionsMin ||
    options.length > POLL_LIMITS.optionsMax
  ) {
    return 'invalid_input';
  }
  if (
    options.some(
      (o) =>
        o.length < POLL_LIMITS.optionMin || o.length > POLL_LIMITS.optionMax,
    )
  ) {
    return 'invalid_input';
  }
  if (v.kind === 'multiple') {
    if (
      !Number.isInteger(v.maxChoices) ||
      v.maxChoices < POLL_LIMITS.maxChoicesMin ||
      v.maxChoices > Math.min(POLL_LIMITS.maxChoicesMax, options.length)
    ) {
      return 'invalid_input';
    }
  }
  if (v.kind === 'quiz') {
    if (
      v.correctOption === null ||
      v.correctOption < 0 ||
      v.correctOption >= options.length
    ) {
      return 'invalid_input';
    }
  }
  const deadline = new Date(v.deadlineAt).getTime();
  const now = Date.now();
  if (
    Number.isNaN(deadline) ||
    deadline <= now ||
    deadline > now + POLL_LIMITS.deadlineMaxDays * 86_400_000
  ) {
    return 'invalid_input';
  }
  return null;
}

export interface EventFormValues {
  title: string;
  description: string;
  startsAt: string;
  location: string;
  link: string;
  capacity: number;
}

export function validateEvent(v: EventFormValues): string | null {
  if (
    v.title.trim().length < EVENT_LIMITS.titleMin ||
    v.title.trim().length > EVENT_LIMITS.titleMax
  ) {
    return 'invalid_input';
  }
  if (v.description.length > EVENT_LIMITS.descriptionMax) {
    return 'invalid_input';
  }
  const starts = new Date(v.startsAt).getTime();
  if (Number.isNaN(starts) || starts <= Date.now()) return 'invalid_input';
  if (!Number.isInteger(v.capacity) || v.capacity < 0) {
    return 'invalid_input';
  }
  return null;
}

export interface ScheduledPostFormValues {
  text: string;
  sendAt: string;
}

export function validateScheduledPost(v: ScheduledPostFormValues): string | null {
  if (
    v.text.trim().length < SCHEDULED_LIMITS.textMin ||
    v.text.trim().length > SCHEDULED_LIMITS.textMax
  ) {
    return 'invalid_input';
  }
  const sendAt = new Date(v.sendAt).getTime();
  const now = Date.now();
  if (
    Number.isNaN(sendAt) ||
    sendAt <= now ||
    sendAt > now + SCHEDULED_LIMITS.sendAtMaxDays * 86_400_000
  ) {
    return 'invalid_input';
  }
  return null;
}

export interface MembershipSettingsFormValues {
  priceStars: number;
  days: number;
}

export function validateMembershipSettings(
  v: MembershipSettingsFormValues,
): string | null {
  if (
    !Number.isInteger(v.priceStars) ||
    v.priceStars < MEMBERSHIP_LIMITS.priceMin ||
    v.priceStars > MEMBERSHIP_LIMITS.priceMax
  ) {
    return 'invalid_input';
  }
  if (
    !Number.isInteger(v.days) ||
    v.days < MEMBERSHIP_LIMITS.daysMin ||
    v.days > MEMBERSHIP_LIMITS.daysMax
  ) {
    return 'invalid_input';
  }
  return null;
}
