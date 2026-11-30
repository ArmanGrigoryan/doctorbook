// Pure rules for the doctors' practice (no database): first visit versus follow-up (time and price), the red-flag symptom check, free times with a short
// buffer after each visit, the waiting list that fills a cancelled time, and the cancel window.
import { addDays, brusselsToUtc, dayString, formatMinute } from "@/lib/common";

export const STEP_MIN = 5;
export const LEAD_MIN = 120;
export const MAX_DAYS = 30;
export const CANCEL_HOURS = 24;
export const BUFFER_MIN = 5; // the doctor's notes and the next patient coming in
export const MAX_OPEN = 3; // upcoming appointments per patient
export const MAX_WAITING = 2; // days a patient may wait for at the same time
export const FOLLOW_UP_DAYS = 365; // a follow-up needs a completed visit with the same specialty in the last year

export const KINDS = ["FIRST", "FOLLOW_UP"] as const;
export type Kind = (typeof KINDS)[number];
export const validKind = (s: string): s is Kind => (KINDS as readonly string[]).includes(s);

// ---- Belgian public holidays (closed) ----
export function easter(year: number): Date {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  return new Date(Date.UTC(year, Math.floor((h + l - 7 * m + 114) / 31) - 1, ((h + l - 7 * m + 114) % 31) + 1));
}
export function isHoliday(day: Date): boolean {
  const fixed = [[1, 1], [5, 1], [7, 21], [8, 15], [11, 1], [11, 11], [12, 25]];
  if (fixed.some(([m, d]) => day.getUTCMonth() + 1 === m && day.getUTCDate() === d)) return true;
  const e = easter(day.getUTCFullYear());
  return [1, 39, 50].some((n) => addDays(e, n).getTime() === day.getTime());
}
export const inWindow = (day: Date, today: Date) => day.getTime() >= today.getTime() && day.getTime() <= addDays(today, MAX_DAYS).getTime();

// ---- First visit or follow-up ----
export type Visit = { firstMinutes: number; followMinutes: number; firstCents: number; followCents: number };
export const visitFor = (s: Visit, kind: Kind) => (kind === "FIRST" ? { minutes: s.firstMinutes, cents: s.firstCents } : { minutes: s.followMinutes, cents: s.followCents });
/** `last` and `day` are Brussels calendar days (UTC midnight dates): a follow-up needs a completed visit within the last 365 days before that day. */
export function followUpAllowed(last: Date | null, day: Date): boolean {
  if (!last) return false;
  const diff = Math.round((day.getTime() - last.getTime()) / 86_400_000);
  return diff >= 0 && diff <= FOLLOW_UP_DAYS;
}

// ---- Red flags: symptoms that need the emergency number, not an appointment ----
export const RED_FLAGS = ["chest", "breathing", "stroke", "bleeding", "consciousness"] as const;
export type RedFlag = (typeof RED_FLAGS)[number];
export const hasRedFlag = (ticked: readonly string[]) => ticked.some((x) => (RED_FLAGS as readonly string[]).includes(x));

// ---- The waiting list ----
export type Waiting = { id: string; createdAt: Date; minutes: number };
/**
 * Who gets a time that was just freed: the person who has waited longest AND whose visit fits in the freed window (`room` minutes, the buffer included).
 * People whose visit is longer than the gap are skipped, not removed. Null when nobody fits.
 */
export function pickWaiting(list: Waiting[], room: number): string | null {
  const ok = list.filter((w) => w.minutes + BUFFER_MIN <= room).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id));
  return ok[0]?.id ?? null;
}

// ---- Working day and free times ----
export type DayRule = { startMin: number; endMin: number; breakStart: number | null; breakEnd: number | null };
export type Busy = { start: number; end: number }; // absolute milliseconds, the buffer included

export function validDayRule(r: DayRule): boolean {
  if (!Number.isInteger(r.startMin) || !Number.isInteger(r.endMin) || r.startMin < 0 || r.endMin > 1440 || r.startMin >= r.endMin) return false;
  if (r.breakStart == null && r.breakEnd == null) return true;
  return r.breakStart != null && r.breakEnd != null && r.breakStart >= r.startMin && r.breakEnd <= r.endMin && r.breakStart < r.breakEnd;
}
/** Start minutes (every 5 minutes) where the visit itself fits in the working day and does not touch the break. */
export function candidateStarts(rule: DayRule, minutes: number): number[] {
  if (!validDayRule(rule) || minutes <= 0) return [];
  const out: number[] = [];
  for (let t = rule.startMin; t + minutes <= rule.endMin; t += STEP_MIN) {
    const hitsBreak = rule.breakStart != null && rule.breakEnd != null && t < rule.breakEnd && rule.breakStart < t + minutes;
    if (!hitsBreak) out.push(t);
  }
  return out;
}
/** Free start minutes of one doctor on one Brussels day: the visit plus the buffer must not touch a busy interval. */
export function freeStarts(o: { day: Date; rule: DayRule | null; minutes: number; busy: Busy[]; now: Date }): number[] {
  if (!o.rule || isHoliday(o.day)) return [];
  const ds = dayString(o.day);
  const earliest = o.now.getTime() + LEAD_MIN * 60_000;
  return candidateStarts(o.rule, o.minutes).filter((t) => {
    const start = brusselsToUtc(`${ds}T${formatMinute(t)}`);
    if (!start) return false;
    const s = start.getTime();
    const e = s + (o.minutes + BUFFER_MIN) * 60_000;
    return s >= earliest && !o.busy.some((b) => s < b.end && b.start < e);
  });
}

/** Cancelling through the private link needs 24 hours of notice. Exactly 24 hours is allowed. */
export const canCancel = (startsAt: Date, now: Date) => startsAt.getTime() - now.getTime() >= CANCEL_HOURS * 3_600_000;
