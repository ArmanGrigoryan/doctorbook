import { afterAll, describe, expect, it } from "vitest";
import { brusselsToUtc } from "./common";
import { db } from "./db";
import { addTimeOff, availability, cancelByToken, cancelWait, createAppointment, createDoctor, joinWaitlist, leaveWaitlist, saveSpecialty, saveWorkDay, setDoctorActive, setStatus, stats } from "./doc";
import { codeOf } from "./svc";

const stamp = Date.now().toString(36);
let n = 0;
const mail = () => `c${++n}-${stamp}@it.example`;
const now = new Date("2040-03-15T10:00:00Z"); // a Thursday, 11:00 in Brussels
const TUE = "2040-03-20";
const HOUR = 3_600_000;
const at = (day: string, hhmm: string) => brusselsToUtc(`${day}T${hhmm}`)!;

const specialty = (label: string, first = 30, follow = 15) =>
  db.specialty.create({ data: { slug: `it-${label.toLowerCase()}-${++n}-${stamp}`, nameEn: `IT ${label}`, nameNl: `IT ${label}`, nameFr: `IT ${label}`, firstMinutes: first, followMinutes: follow, firstCents: 6000, followCents: 3500 } });
async function doctor(label: string, specialtyId: string, from = 9 * 60, to = 17 * 60) {
  const d = await db.doctor.create({ data: { slug: `it-${label.toLowerCase()}-${++n}-${stamp}`, name: `IT ${label} ${stamp}`, specialtyId } });
  await db.workDay.createMany({ data: [1, 2, 3, 4, 5, 6].map((weekday) => ({ doctorId: d.id, weekday, startMin: from, endMin: to })) });
  return d;
}
type Own = { doctorIds: string[] };
const visit = (specialtyId: string, own: Own, over: Record<string, unknown> = {}) => ({ specialtyId, kind: "FIRST", day: TUE, startMin: 10 * 60, name: "IT Patient", email: mail(), ...own, ...over });
const book = (specialtyId: string, own: Own, over: Record<string, unknown> = {}, at2 = now) => createAppointment(visit(specialtyId, own, over), at2);
const avail = (specialtyId: string, own: Own, over: Record<string, unknown> = {}) => availability({ specialtyId, kind: "FIRST", day: TUE, now, ...own, ...over });
const wait = (specialtyId: string, over: Record<string, unknown> = {}, at2 = now) => joinWaitlist({ specialtyId, kind: "FIRST", day: TUE, name: "IT Waiter", email: mail(), ...over }, at2);
/** An appointment written straight into the database (for the past or to fill a day). */
async function raw(doctorId: string, specialtyId: string, email: string, startsAt: Date, minutes = 30, status: "CONFIRMED" | "COMPLETED" = "CONFIRMED", kind: "FIRST" | "FOLLOW_UP" = "FIRST") {
  const p = await db.patient.upsert({ where: { email }, update: {}, create: { email, name: "IT Patient" } });
  const end = new Date(startsAt.getTime() + minutes * 60_000);
  return db.appointment.create({ data: { token: `it-${++n}-${stamp}`, doctorId, patientId: p.id, specialtyId, kind, startsAt, endsAt: end, blockedUntil: new Date(end.getTime() + 5 * 60_000), minutes, cents: 6000, status } });
}

afterAll(async () => {
  await db.waitEntry.deleteMany({ where: { patient: { email: { endsWith: "@it.example" } } } });
  await db.appointment.deleteMany({ where: { patient: { email: { endsWith: "@it.example" } } } });
  await db.patient.deleteMany({ where: { email: { endsWith: "@it.example" } } });
  await db.doctor.deleteMany({ where: { name: { startsWith: "IT " } } });
  await db.specialty.deleteMany({ where: { slug: { startsWith: "it-" } } });
  await db.activityLog.deleteMany({ where: { actor: { in: ["it-admin", "waitlist", "patient"] } } });
});

describe("availability", () => {
  it("a follow-up is shorter than a first visit; closed days, the window and unknown input give nothing or errors", async () => {
    const s = await specialty("Gp");
    const d = await doctor("Anna", s.id);
    const own = { doctorIds: [d.id] };
    const first = await avail(s.id, own);
    const follow = await avail(s.id, own, { kind: "FOLLOW_UP" });
    expect(first[0].minute).toBe(9 * 60);
    expect(first.at(-1)!.minute).toBe(16 * 60 + 30); // a 30-minute visit ends exactly at closing
    expect(follow.at(-1)!.minute).toBe(16 * 60 + 45);
    expect(follow.length).toBeGreaterThan(first.length);
    expect(await avail(s.id, own, { day: "2040-04-02" })).toEqual([]); // Easter Monday
    expect(await avail(s.id, own, { day: "2040-04-20" })).toEqual([]); // beyond 30 days
    expect(await avail(s.id, { doctorIds: [] })).toEqual([]);
    expect(await codeOf(avail(s.id, own, { kind: "WALK_IN" }))).toBe("INVALID");
    expect(await codeOf(avail("nope", own))).toBe("NOT_FOUND");
  });

  it("offers each time with the less busy doctor of the specialty", async () => {
    const s = await specialty("Duo");
    const a = await doctor("Bea", s.id), b = await doctor("Cor", s.id);
    await raw(a.id, s.id, mail(), at(TUE, "09:00"));
    const slots = await avail(s.id, { doctorIds: [a.id, b.id] });
    expect(slots.find((x) => x.minute === 11 * 60)?.doctorId).toBe(b.id); // Bea already has a visit that day
    expect(slots.find((x) => x.minute === 9 * 60)?.doctorId).toBe(b.id); // 09:00 is taken for Bea
  });
});

describe("booking", () => {
  it("fixes time and price from the kind of visit and keeps the buffer after it", async () => {
    const s = await specialty("Fix");
    const own = { doctorIds: [(await doctor("Dirk", s.id)).id] };
    const a = await book(s.id, own, { startMin: 10 * 60 });
    expect([a.minutes, a.cents, a.kind]).toEqual([30, 6000, "FIRST"]);
    expect(a.blockedUntil.getTime() - a.endsAt.getTime()).toBe(5 * 60_000);
    expect(await codeOf(book(s.id, own, { startMin: 10 * 60 + 30 }))).toBe("SLOT_TAKEN"); // the buffer is still running
    expect(await codeOf(book(s.id, own, { startMin: 10 * 60 + 35 }))).toBe("OK");
    await db.specialty.update({ where: { id: s.id }, data: { firstCents: 99_000 } });
    expect((await db.appointment.findUniqueOrThrow({ where: { id: a.id } })).cents).toBe(6000); // history keeps its price
  });

  it("a follow-up needs a completed visit with the same specialty in the last 365 days", async () => {
    const s = await specialty("Follow"), other = await specialty("Other");
    const d = await doctor("Eva", s.id);
    const own = { doctorIds: [d.id] };
    const email = mail();
    expect(await codeOf(book(s.id, own, { email, kind: "FOLLOW_UP" }))).toBe("FOLLOWUP_NOT_ALLOWED"); // never seen
    await raw(d.id, s.id, email, new Date("2039-03-21T10:00:00Z"), 30, "COMPLETED"); // 365 days before 20 March 2040
    const ok = await book(s.id, own, { email, kind: "FOLLOW_UP" });
    expect([ok.minutes, ok.cents, ok.kind]).toEqual([15, 3500, "FOLLOW_UP"]);
    const old = mail();
    await raw(d.id, s.id, old, new Date("2039-03-20T10:00:00Z"), 30, "COMPLETED"); // 366 days
    expect(await codeOf(book(s.id, own, { email: old, kind: "FOLLOW_UP", startMin: 11 * 60 }))).toBe("FOLLOWUP_NOT_ALLOWED");
    expect(await codeOf(book(other.id, { doctorIds: [] }, { email, kind: "FOLLOW_UP" }))).toBe("FOLLOWUP_NOT_ALLOWED"); // a visit with another specialty does not count
    const pending = mail();
    await raw(d.id, s.id, pending, new Date("2040-03-20T14:00:00Z"), 30, "CONFIRMED"); // booked but not completed
    expect(await codeOf(book(s.id, own, { email: pending, kind: "FOLLOW_UP", startMin: 12 * 60 }))).toBe("FOLLOWUP_NOT_ALLOWED");
  });

  it("sends red-flag symptoms to the emergency number and books nothing", async () => {
    const s = await specialty("Flag");
    const own = { doctorIds: [(await doctor("Finn", s.id)).id] };
    const email = mail();
    expect(await codeOf(book(s.id, own, { email, redFlags: ["chest"] }))).toBe("RED_FLAG");
    expect(await db.patient.count({ where: { email } })).toBe(0);
    expect(await codeOf(book(s.id, own, { email, redFlags: ["cough", "fatigue"] }))).toBe("OK"); // symptoms that are not red flags
  });

  it("6 patients racing for the only doctor at one time: exactly one wins", async () => {
    const s = await specialty("Race");
    const own = { doctorIds: [(await doctor("Gus", s.id)).id] };
    const r = await Promise.all(Array.from({ length: 6 }, () => book(s.id, own, { startMin: 15 * 60 }).then(() => "ok", (e) => e.code)));
    expect(r.filter((x) => x === "ok")).toHaveLength(1);
    expect(r.filter((x) => x === "SLOT_TAKEN")).toHaveLength(5);
  });

  it("refuses spam, bad input, holidays, the window and a fourth open appointment", async () => {
    const s = await specialty("Rules");
    const own = { doctorIds: [(await doctor("Hana", s.id)).id] };
    expect(await codeOf(book(s.id, own, { website: "http://x.example" }))).toBe("SPAM");
    expect(await codeOf(book(s.id, own, { email: "nope" }))).toBe("INVALID");
    expect(await codeOf(book(s.id, own, { kind: "WALK_IN" }))).toBe("INVALID");
    expect(await codeOf(book(s.id, own, { reason: "x".repeat(201) }))).toBe("INVALID");
    expect(await codeOf(book(s.id, own, { day: "2040-02-30" }))).toBe("INVALID");
    expect(await codeOf(book(s.id, own, { day: "2040-04-02" }))).toBe("CLOSED");
    expect(await codeOf(book(s.id, own, { day: "2040-04-20" }))).toBe("OUT_OF_WINDOW");
    expect(await codeOf(book(s.id, own, { startMin: 3 * 60 }))).toBe("SLOT_TAKEN");
    expect(await codeOf(book("nope", own))).toBe("NOT_FOUND");
    const email = mail();
    for (const m of [9 * 60, 10 * 60, 11 * 60]) await book(s.id, own, { email, startMin: m });
    expect(await codeOf(book(s.id, own, { email, startMin: 14 * 60 }))).toBe("TOO_MANY");
  });
});

describe("waiting list", () => {
  /** A doctor who works 09:00 to 09:30 only, so one first visit fills the day. */
  async function fullDay(label: string, first = 30, follow = 15, to = 9 * 60 + 30) {
    const s = await specialty(label, first, follow);
    const d = await doctor(label, s.id, 9 * 60, to);
    const a = await book(s.id, { doctorIds: [d.id] }, { startMin: 9 * 60 });
    return { s, d, a };
  }
  let hist = 0;
  /** A patient with a completed visit last month (each at its own hour: one doctor cannot hold two at once). */
  const withHistory = async (d: { id: string }, s: { id: string }) => {
    const email = mail();
    await raw(d.id, s.id, email, new Date(Date.parse("2040-02-01T06:00:00Z") + ++hist * HOUR), 30, "COMPLETED");
    return email;
  };

  it("you can only wait for a day that is full; one place per day, two days at most; leaving frees the place", async () => {
    const s = await specialty("Open");
    await doctor("Ivo", s.id);
    expect(await codeOf(wait(s.id))).toBe("WAIT_NOT_NEEDED"); // there are free times
    const full = await fullDay("Full");
    const email = mail();
    const w = await joinWaitlist({ specialtyId: full.s.id, kind: "FIRST", day: TUE, name: "IT Waiter", email }, now);
    expect(w.status).toBe("WAITING");
    expect(await codeOf(joinWaitlist({ specialtyId: full.s.id, kind: "FIRST", day: TUE, name: "IT Waiter", email }, now))).toBe("DUPLICATE");
    expect(await codeOf(wait(full.s.id, { kind: "FOLLOW_UP" }))).toBe("FOLLOWUP_NOT_ALLOWED"); // a follow-up needs a history even on the list
    expect(await codeOf(wait(full.s.id, { redFlags: ["stroke"] }))).toBe("RED_FLAG");
    expect(await codeOf(wait(full.s.id, { day: "2040-04-02" }))).toBe("CLOSED");
    await leaveWaitlist(w.token);
    expect(await codeOf(leaveWaitlist(w.token))).toBe("BAD_STATE");
    expect(await codeOf(leaveWaitlist("nope"))).toBe("NOT_FOUND");
    expect(await codeOf(joinWaitlist({ specialtyId: full.s.id, kind: "FIRST", day: TUE, name: "IT Waiter", email }, now))).toBe("OK"); // the place was given back
    const f2 = await fullDay("Full2"), f3 = await fullDay("Full3");
    await joinWaitlist({ specialtyId: f2.s.id, kind: "FIRST", day: TUE, name: "IT Waiter", email }, now);
    expect(await codeOf(joinWaitlist({ specialtyId: f3.s.id, kind: "FIRST", day: TUE, name: "IT Waiter", email }, now))).toBe("TOO_MANY_WAITING"); // already waiting for two days
  });

  it("a cancelled time goes to the longest waiter, who is booked at once; the next one waits for the next cancellation", async () => {
    const f = await fullDay("Fill");
    const w1 = await wait(f.s.id), w2 = await wait(f.s.id);
    expect(await cancelByToken(f.a.token, now)).toBe(1);
    const e1 = await db.waitEntry.findUniqueOrThrow({ where: { id: w1.id }, include: { appointment: true } });
    expect(e1.status).toBe("BOOKED");
    expect(e1.appointment?.fromWaitlist).toBe(true);
    expect(e1.appointment?.startsAt.getTime()).toBe(at(TUE, "09:00").getTime());
    expect((await db.waitEntry.findUniqueOrThrow({ where: { id: w2.id } })).status).toBe("WAITING");
    expect(await cancelByToken(e1.appointment!.token, now)).toBe(1); // the second waiter is next
    expect((await db.waitEntry.findUniqueOrThrow({ where: { id: w2.id } })).status).toBe("BOOKED");
    expect(await cancelByToken(e1.appointment!.token, now).catch((e) => e.code)).toBe("BAD_STATE");
  });

  it("the longest waiter gets the gap if the visit fits; a waiter whose visit is too long is skipped", async () => {
    // first visit 45 minutes, follow-up 15; the doctor works 09:00 to 09:45, so the first visit fills the day
    const big = await fullDay("GapBig", 45, 15, 9 * 60 + 45);
    const first = await wait(big.s.id); // the oldest waiter wants a 45-minute first visit
    const histA = await withHistory(big.d, big.s);
    const shortA = await wait(big.s.id, { kind: "FOLLOW_UP", email: histA });
    expect(await cancelByToken(big.a.token, now)).toBe(1); // 45 + 5 fits the freed 50 minutes: the oldest waiter takes it
    expect((await db.waitEntry.findUniqueOrThrow({ where: { id: first.id } })).status).toBe("BOOKED");
    expect((await db.waitEntry.findUniqueOrThrow({ where: { id: shortA.id } })).status).toBe("WAITING");

    // a follow-up of 15 minutes is cancelled: the freed gap (20 minutes with the buffer) is too small for the older first-visit waiter
    const s = await specialty("GapSmall", 45, 15);
    const d = await doctor("GapSmall", s.id, 9 * 60, 9 * 60 + 30);
    const own = { doctorIds: [d.id] };
    const hist = await withHistory(d, s);
    const a = await book(s.id, own, { kind: "FOLLOW_UP", email: hist, startMin: 9 * 60 });
    const longWaiter = await wait(s.id);
    const shortWaiter = await wait(s.id, { kind: "FOLLOW_UP", email: await withHistory(d, s) });
    expect(await cancelByToken(a.token, now)).toBe(1);
    expect((await db.waitEntry.findUniqueOrThrow({ where: { id: longWaiter.id } })).status).toBe("WAITING"); // skipped, still waiting
    expect((await db.waitEntry.findUniqueOrThrow({ where: { id: shortWaiter.id } })).status).toBe("BOOKED");
  });

  it("a gap may take several short visits one after the other; staff cancelling also fills it", async () => {
    const f = await fullDay("Several", 45, 15, 9 * 60 + 45);
    const emails = await Promise.all([withHistory(f.d, f.s), withHistory(f.d, f.s), withHistory(f.d, f.s)]);
    const ws = [];
    for (const email of emails) ws.push(await wait(f.s.id, { kind: "FOLLOW_UP", email }));
    expect(await setStatus(f.a.id, "CANCELLED", "it-admin", now)).toBe(2); // 09:00 and 09:20 fit in the freed 50 minutes, a third does not
    const rows = await Promise.all(ws.map((w) => db.waitEntry.findUniqueOrThrow({ where: { id: w.id }, include: { appointment: true } })));
    expect(rows.map((r) => r.status)).toEqual(["BOOKED", "BOOKED", "WAITING"]);
    expect(rows[0].appointment!.startsAt.getTime()).toBe(at(TUE, "09:00").getTime());
    expect(rows[1].appointment!.startsAt.getTime()).toBe(at(TUE, "09:20").getTime());
    await cancelWait(ws[2].id, "it-admin");
    expect(await codeOf(cancelWait(ws[2].id, "it-admin"))).toBe("BAD_STATE");
    expect(await codeOf(cancelWait("nope", "it-admin"))).toBe("NOT_FOUND");
    expect((await waitState(ws[2].id))).toBe("CANCELLED");
  });
});

const waitState = async (id: string) => (await db.waitEntry.findUniqueOrThrow({ where: { id } })).status;

describe("cancelling, closing and admin guards", () => {
  it("cancelling needs 24 hours; completing needs the start; two clicks, one winner", async () => {
    const s = await specialty("Close");
    const d = await doctor("Jan", s.id);
    const a = await raw(d.id, s.id, mail(), new Date(now.getTime() + 24 * HOUR));
    expect(await codeOf(cancelByToken(a.token, new Date(now.getTime() + 60_000)))).toBe("LATE");
    expect(await codeOf(cancelByToken(a.token, now))).toBe("OK"); // exactly 24 hours
    expect(await codeOf(cancelByToken(a.token, now))).toBe("BAD_STATE");
    expect(await codeOf(cancelByToken("nope", now))).toBe("NOT_FOUND");
    const early = await raw(d.id, s.id, mail(), new Date(now.getTime() + 5 * HOUR));
    expect(await codeOf(setStatus(early.id, "COMPLETED", "it-admin", now))).toBe("TOO_EARLY");
    const past = await raw(d.id, s.id, mail(), new Date("2040-03-12T09:00:00Z"));
    const res = await Promise.all([setStatus(past.id, "COMPLETED", "it-admin", now), setStatus(past.id, "NO_SHOW", "it-admin", now)].map((p) => p.then(() => "ok", (e) => e.code)));
    expect(res.filter((x) => x === "ok")).toHaveLength(1);
  });

  it("specialties are validated; a doctor with upcoming appointments keeps hours and visibility", async () => {
    const bad = { nameEn: "IT Bad", nameNl: "IT Bad", nameFr: "IT Bad", firstMinutes: 30, followMinutes: 15, firstCents: 6000, followCents: 3500 };
    expect(await codeOf(saveSpecialty(null, { ...bad, followMinutes: 40 }, "it-admin"))).toBe("INVALID"); // a follow-up longer than a first visit
    expect(await codeOf(saveSpecialty(null, { ...bad, firstMinutes: 32 }, "it-admin"))).toBe("INVALID"); // not a multiple of 5
    await saveSpecialty(null, { ...bad, nameEn: "IT Good", nameNl: "IT Good", nameFr: "IT Good" }, "it-admin");
    expect((await db.specialty.findFirstOrThrow({ where: { nameEn: "IT Good" } })).firstMinutes).toBe(30);

    const s = await specialty("Guard");
    const d = await doctor("Kim", s.id);
    await raw(d.id, s.id, mail(), at("2040-03-21", "10:00")); // a Wednesday
    expect(await codeOf(setDoctorActive(d.id, false, "it-admin", now))).toBe("HAS_BOOKINGS");
    expect(await codeOf(saveWorkDay(d.id, 3, { startMin: 11 * 60, endMin: 17 * 60, breakStart: null, breakEnd: null }, "it-admin", now))).toBe("HAS_BOOKINGS");
    await saveWorkDay(d.id, 3, { startMin: 9 * 60, endMin: 17 * 60, breakStart: 12 * 60, breakEnd: 13 * 60 }, "it-admin", now);
    await saveWorkDay(d.id, 7, null, "it-admin", now);
    expect(await codeOf(saveWorkDay(d.id, 3, { startMin: 18 * 60, endMin: 9 * 60, breakStart: null, breakEnd: null }, "it-admin", now))).toBe("INVALID");
    expect(await codeOf(addTimeOff(d.id, "2040-03-21T09:00", "2040-03-21T11:00", "x", "it-admin"))).toBe("HAS_BOOKINGS");
    await addTimeOff(d.id, "2040-03-21T14:00", "2040-03-21T16:00", "x", "it-admin");
    expect(await codeOf(createDoctor("x", s.id, "it-admin"))).toBe("INVALID");
    expect(await codeOf(createDoctor("IT New Doctor", "nope", "it-admin"))).toBe("NOT_FOUND");
    expect((await createDoctor("IT New Doctor", s.id, "it-admin")).name).toBe("IT New Doctor");
    expect((await stats(now)).upcoming).toBeGreaterThanOrEqual(1);
  });
});
