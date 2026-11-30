import { describe, expect, it } from "vitest";
import { brusselsToUtc } from "./common";
import { BUFFER_MIN, canCancel, candidateStarts, followUpAllowed, freeStarts, hasRedFlag, inWindow, isHoliday, pickWaiting, validDayRule, validKind, visitFor, type DayRule } from "./rules";

const rule: DayRule = { startMin: 9 * 60, endMin: 12 * 60 + 30, breakStart: null, breakEnd: null };
const day = (s: string) => new Date(`${s}T00:00:00Z`);
const TUE = day("2040-03-20");
const now = new Date("2040-03-15T10:00:00Z");

describe("working day and free times", () => {
  it("validates a day rule", () => {
    expect(validDayRule(rule)).toBe(true);
    expect(validDayRule({ ...rule, startMin: 13 * 60 })).toBe(false);
    expect(validDayRule({ ...rule, breakStart: 10 * 60, breakEnd: null })).toBe(false);
  });
  it("offers a start every five minutes that fits before closing and avoids the break", () => {
    const s = candidateStarts(rule, 15);
    expect(s[0]).toBe(9 * 60);
    expect(s[1]).toBe(9 * 60 + 5);
    expect(s.at(-1)).toBe(12 * 60 + 15); // ends exactly at closing
    const withBreak = candidateStarts({ ...rule, breakStart: 11 * 60, breakEnd: 11 * 60 + 30 }, 15);
    expect(withBreak).not.toContain(10 * 60 + 50); // 10:50 to 11:05 touches the break
    expect(withBreak).toContain(10 * 60 + 45);
    expect(withBreak).toContain(11 * 60 + 30);
  });
  it("keeps the buffer after each visit and the notice before", () => {
    const b = brusselsToUtc("2040-03-20T10:00")!.getTime();
    const f = freeStarts({ day: TUE, rule, minutes: 15, busy: [{ start: b, end: b + (15 + BUFFER_MIN) * 60_000 }], now });
    expect(f).not.toContain(10 * 60 + 15); // inside the buffer after the 10:00 visit
    expect(f).toContain(10 * 60 + 20);
    expect(f).toContain(9 * 60 + 40); // 9:40 + 15 + 5 ends exactly at 10:00
    expect(f).not.toContain(9 * 60 + 45);
    const near = brusselsToUtc("2040-03-20T08:00")!; // two hours of notice: nothing before 10:00
    expect(freeStarts({ day: TUE, rule, minutes: 15, busy: [], now: near })[0]).toBe(10 * 60);
  });
  it("is closed on public holidays and limits bookings to 30 days", () => {
    expect(isHoliday(day("2040-05-01"))).toBe(true);
    expect(isHoliday(day("2040-04-02"))).toBe(true); // Easter is 1 April 2040, so Easter Monday is 2 April
    expect(freeStarts({ day: day("2040-05-01"), rule, minutes: 15, busy: [], now })).toEqual([]);
    expect(inWindow(day("2040-04-14"), day("2040-03-15"))).toBe(true);
    expect(inWindow(day("2040-04-15"), day("2040-03-15"))).toBe(false);
  });
});

describe("first visit, follow-up and red flags", () => {
  const spec = { firstMinutes: 30, followMinutes: 15, firstCents: 6000, followCents: 3500 };
  it("picks time and price from the kind of visit", () => {
    expect(visitFor(spec, "FIRST")).toEqual({ minutes: 30, cents: 6000 });
    expect(visitFor(spec, "FOLLOW_UP")).toEqual({ minutes: 15, cents: 3500 });
    expect(validKind("FIRST")).toBe(true);
    expect(validKind("OTHER")).toBe(false);
  });
  it("allows a follow-up only within 365 days of a completed visit", () => {
    expect(followUpAllowed(null, TUE)).toBe(false);
    expect(followUpAllowed(day("2039-03-21"), TUE)).toBe(true); // 365 days
    expect(followUpAllowed(day("2039-03-20"), TUE)).toBe(false); // 366 days (2040 is a leap year)
    expect(followUpAllowed(day("2040-03-21"), TUE)).toBe(false); // the visit is after the new day
  });
  it("sends red-flag symptoms to the emergency number", () => {
    expect(hasRedFlag([])).toBe(false);
    expect(hasRedFlag(["chest"])).toBe(true);
    expect(hasRedFlag(["cough", "stroke"])).toBe(true);
    expect(hasRedFlag(["cough"])).toBe(false);
  });
});

describe("waiting list and cancelling", () => {
  const w = (id: string, minutes: number, at: string) => ({ id, minutes, createdAt: new Date(at) });
  it("gives a freed time to the longest waiter whose visit fits, skipping those who do not", () => {
    const list = [w("a", 30, "2040-03-10T09:00:00Z"), w("b", 15, "2040-03-11T09:00:00Z"), w("c", 15, "2040-03-12T09:00:00Z")];
    expect(pickWaiting(list, 35)).toBe("a"); // 30 + 5 buffer fits exactly
    expect(pickWaiting(list, 34)).toBe("b"); // the first is too long, the next longest waiter gets it
    expect(pickWaiting(list, 19)).toBeNull(); // 15 + 5 does not fit in 19
    expect(pickWaiting(list, 20)).toBe("b");
    expect(pickWaiting([], 60)).toBeNull();
    expect(pickWaiting([w("x", 15, "2040-03-10T09:00:00Z"), w("y", 15, "2040-03-10T09:00:00Z")], 60)).toBe("x"); // the same minute: by id
  });
  it("closes online cancelling 24 hours before", () => {
    const start = new Date(now.getTime() + 24 * 3_600_000);
    expect(canCancel(start, now)).toBe(true);
    expect(canCancel(new Date(start.getTime() - 60_000), now)).toBe(false);
  });
});
