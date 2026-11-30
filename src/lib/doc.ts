// The practice's service layer: free times per specialty, first visit versus follow-up (checked against the patient's history), the red-flag check,
// appointments that can never double-book a doctor, a waiting list for full days that is filled automatically when a time is cancelled,
// private cancel links and the admin changes.
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { db } from "@/lib/db";
import { addDays, brusselsToUtc, dayString, formatMinute, isSpam, parseDay, slugify, todayIn, validEmail, validName, validPhone, weekdayOf } from "@/lib/common";
import { AppError, inTx, isUnique, lock, log, text, type Tx } from "@/lib/svc";
import {
  BUFFER_MIN, MAX_OPEN, MAX_WAITING, canCancel, candidateStarts, followUpAllowed, freeStarts, hasRedFlag, inWindow, isHoliday, pickWaiting, validDayRule, validKind, visitFor,
  type Busy, type DayRule, type Kind,
} from "@/lib/rules";

export const specialties = (all = false) => db.specialty.findMany({ where: all ? {} : { active: true }, orderBy: { position: "asc" } });
export const doctors = (all = false) => db.doctor.findMany({ where: all ? {} : { active: true }, orderBy: { name: "asc" }, include: { specialty: true, days: true } });

const dayBounds = (day: Date) => ({ from: brusselsToUtc(`${dayString(day)}T00:00`)!, to: brusselsToUtc(`${dayString(addDays(day, 1))}T00:00`)! });
const active = ["CONFIRMED", "COMPLETED"] as const;

export type Query = { specialtyId: string; kind: string; day: string };
async function specialtyOf(tx: Tx | typeof db, id: string) {
  const s = await tx.specialty.findFirst({ where: { id, active: true } });
  if (!s) throw new AppError("NOT_FOUND");
  return s;
}

type Slot = { minute: number; doctorId: string };
/** Start minutes (and the doctor that would be used) for a visit of this kind with the specialty on a Brussels day. Pass `tx` to read inside a transaction. */
export async function availability(o: Query & { now?: Date; doctorIds?: string[] }, tx: Tx | typeof db = db): Promise<Slot[]> {
  const now = o.now ?? new Date();
  const day = parseDay(o.day);
  const s = await specialtyOf(tx, o.specialtyId);
  if (!validKind(o.kind) || !day) throw new AppError("INVALID");
  if (!inWindow(day, todayIn(now)) || isHoliday(day)) return [];
  const minutes = visitFor(s, o.kind).minutes;
  const { from, to } = dayBounds(day);
  const list = await tx.doctor.findMany({
    where: { active: true, specialtyId: s.id, ...(o.doctorIds ? { id: { in: o.doctorIds } } : {}) }, orderBy: { name: "asc" },
    include: { days: { where: { weekday: weekdayOf(day) } }, timeOff: { where: { startsAt: { lt: to }, endsAt: { gt: from } } }, appointments: { where: { status: { in: [...active] }, startsAt: { lt: to }, blockedUntil: { gt: from } } } },
  });
  const starts = new Map<string, Set<number>>();
  for (const d of list) {
    const w = d.days[0];
    const rule: DayRule | null = w ? { startMin: w.startMin, endMin: w.endMin, breakStart: w.breakStart, breakEnd: w.breakEnd } : null;
    const busy: Busy[] = [...d.appointments.map((b) => ({ start: b.startsAt.getTime(), end: b.blockedUntil.getTime() })), ...d.timeOff.map((b) => ({ start: b.startsAt.getTime(), end: b.endsAt.getTime() }))];
    starts.set(d.id, new Set(freeStarts({ day, rule, minutes, busy, now })));
  }
  const out: Slot[] = [];
  for (const m of candidateStarts({ startMin: 0, endMin: 1440, breakStart: null, breakEnd: null }, minutes)) {
    const free = list.filter((d) => starts.get(d.id)!.has(m)).sort((a, b) => a.appointments.length - b.appointments.length || a.name.localeCompare(b.name))[0];
    if (free) out.push({ minute: m, doctorId: free.id });
  }
  return out;
}

const person = z.object({ name: z.string().trim(), email: z.string().trim(), phone: z.string().trim().optional(), website: z.string().optional(), redFlags: z.array(z.string()).default([]) });
const base = z.object({ specialtyId: z.string().min(1), kind: z.string(), day: z.string() }).merge(person);
const bookInput = base.extend({ startMin: z.coerce.number().int(), reason: z.string().trim().max(200).optional(), doctorIds: z.array(z.string()).optional() });
const isOverlap = (e: unknown) => JSON.stringify(e).includes("23P01") || String(e).includes("no_overlap");

/** The last completed visit with the specialty before the day, as a Brussels calendar day (null if none). */
async function lastVisit(tx: Tx | typeof db, patientId: string, specialtyId: string): Promise<Date | null> {
  const a = await tx.appointment.findFirst({ where: { patientId, specialtyId, status: "COMPLETED" }, orderBy: { startsAt: "desc" }, select: { startsAt: true } });
  return a ? todayIn(a.startsAt) : null;
}
function check(raw: unknown, now: Date) {
  const p = base.safeParse(raw);
  if (!p.success) throw new AppError("INVALID");
  const i = p.data;
  if (isSpam(i.website)) throw new AppError("SPAM");
  if (!validName(i.name) || !validEmail(i.email) || !validPhone(i.phone ?? "") || !validKind(i.kind)) throw new AppError("INVALID");
  if (hasRedFlag(i.redFlags)) throw new AppError("RED_FLAG");
  const day = parseDay(i.day);
  if (!day) throw new AppError("INVALID");
  if (!inWindow(day, todayIn(now))) throw new AppError("OUT_OF_WINDOW");
  if (isHoliday(day)) throw new AppError("CLOSED");
  return { i, day, kind: i.kind as Kind, email: i.email.toLowerCase() };
}

/**
 * Books an appointment. The server prices it from the specialty and the kind of visit (a follow-up needs a completed visit with the specialty in the
 * last 365 days), chooses the doctor, re-checks inside a per-day lock; the database exclusion constraint is the last guard.
 */
export async function createAppointment(raw: unknown, now = new Date()) {
  const { day, kind, email } = check(raw, now);
  const p = bookInput.safeParse(raw);
  if (!p.success) throw new AppError("INVALID");
  const i = p.data;
  const start = brusselsToUtc(`${i.day}T${formatMinute(i.startMin)}`);
  if (!start || i.startMin < 0 || i.startMin >= 1440) throw new AppError("INVALID");
  const known = await db.patient.findUnique({ where: { email }, include: { appointments: { select: { status: true, startsAt: true } } } });
  if (known && known.appointments.filter((b) => b.status === "CONFIRMED" && b.startsAt > now).length >= MAX_OPEN) throw new AppError("TOO_MANY");
  try {
    return await inTx(async (tx) => {
      await lock(tx, `day:${i.day}`);
      const s = await specialtyOf(tx, i.specialtyId);
      const patient = await tx.patient.upsert({ where: { email }, update: { name: i.name, phone: i.phone || null }, create: { email, name: i.name, phone: i.phone || null } });
      if (kind === "FOLLOW_UP" && !followUpAllowed(await lastVisit(tx, patient.id, s.id), day)) throw new AppError("FOLLOWUP_NOT_ALLOWED");
      const slot = (await availability({ specialtyId: i.specialtyId, kind, day: i.day, now, doctorIds: i.doctorIds }, tx)).find((x) => x.minute === i.startMin);
      if (!slot) throw new AppError("SLOT_TAKEN");
      return create(tx, { doctorId: slot.doctorId, patientId: patient.id, specialtyId: s.id, kind, start, reason: i.reason || null, fromWaitlist: false }, s);
    });
  } catch (e) {
    if (isOverlap(e)) throw new AppError("SLOT_TAKEN");
    throw e;
  }
}
async function create(tx: Tx, o: { doctorId: string; patientId: string; specialtyId: string; kind: Kind; start: Date; reason: string | null; fromWaitlist: boolean }, s: { slug: string; firstMinutes: number; followMinutes: number; firstCents: number; followCents: number }) {
  const v = visitFor(s, o.kind);
  const end = new Date(o.start.getTime() + v.minutes * 60_000);
  const a = await tx.appointment.create({
    data: { token: randomBytes(18).toString("base64url"), doctorId: o.doctorId, patientId: o.patientId, specialtyId: o.specialtyId, kind: o.kind, reason: o.reason, fromWaitlist: o.fromWaitlist, startsAt: o.start, endsAt: end, blockedUntil: new Date(end.getTime() + BUFFER_MIN * 60_000), minutes: v.minutes, cents: v.cents },
  });
  await log(tx, o.fromWaitlist ? "waitlist" : "patient", "appointment.created", "Appointment", a.id, `${s.slug} ${o.kind}`);
  return a;
}

/** Waiting is only for a day with no free time for that kind of visit; one place per person, specialty and day, and at most two days at once. */
export async function joinWaitlist(raw: unknown, now = new Date()) {
  const { i, day, kind, email } = check(raw, now);
  try {
    return await inTx(async (tx) => {
      await lock(tx, `day:${i.day}`);
      const s = await specialtyOf(tx, i.specialtyId);
      if ((await availability({ specialtyId: s.id, kind, day: i.day, now }, tx)).length > 0) throw new AppError("WAIT_NOT_NEEDED");
      const patient = await tx.patient.upsert({ where: { email }, update: { name: i.name, phone: i.phone || null }, create: { email, name: i.name, phone: i.phone || null } });
      if (kind === "FOLLOW_UP" && !followUpAllowed(await lastVisit(tx, patient.id, s.id), day)) throw new AppError("FOLLOWUP_NOT_ALLOWED");
      if ((await tx.waitEntry.count({ where: { patientId: patient.id, status: "WAITING" } })) >= MAX_WAITING) throw new AppError("TOO_MANY_WAITING");
      if (await tx.waitEntry.findFirst({ where: { patientId: patient.id, specialtyId: s.id, day: i.day, status: "WAITING" } })) throw new AppError("DUPLICATE");
      const w = await tx.waitEntry.create({ data: { token: randomBytes(18).toString("base64url"), specialtyId: s.id, patientId: patient.id, day: i.day, kind } });
      await log(tx, "patient", "wait.joined", "WaitEntry", w.id, `${s.slug} ${i.day}`);
      return w;
    });
  } catch (e) {
    if (isUnique(e)) throw new AppError("DUPLICATE");
    throw e;
  }
}
export const waitByToken = (token: string) => db.waitEntry.findUnique({ where: { token }, include: { specialty: true, patient: true, appointment: { select: { token: true, startsAt: true } } } });
export async function leaveWaitlist(token: string) {
  const r = await db.waitEntry.updateMany({ where: { token, status: "WAITING" }, data: { status: "CANCELLED" } });
  if (r.count === 0) throw new AppError((await db.waitEntry.findUnique({ where: { token } })) ? "BAD_STATE" : "NOT_FOUND");
}

function brusselsLocal(d: Date) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Brussels", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(d).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, minute: +p.hour * 60 + +p.minute };
}
/**
 * A time was freed: give it to waiting people (longest waiter first, only those whose visit fits in the gap with the same doctor), possibly several
 * short visits one after the other. Runs inside the cancelling transaction, which holds the day lock. Returns how many were booked.
 */
async function fillFreed(tx: Tx, freed: { doctorId: string; specialtyId: string; startsAt: Date; endsAt: Date; blockedUntil: Date }, now: Date): Promise<number> {
  const s = await tx.specialty.findUniqueOrThrow({ where: { id: freed.specialtyId } });
  const at = brusselsLocal(freed.startsAt);
  const gapStart = at.minute;
  const gapEnd = at.minute + Math.round((freed.blockedUntil.getTime() - freed.startsAt.getTime()) / 60_000);
  let booked = 0;
  for (let round = 0; round < 6; round++) {
    const waiting = await tx.waitEntry.findMany({ where: { specialtyId: s.id, day: at.day, status: "WAITING" }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], include: { patient: { include: { appointments: { select: { status: true, startsAt: true } } } } } });
    const eligible = waiting.filter((w) => w.patient.appointments.filter((a) => a.status === "CONFIRMED" && a.startsAt > now).length < MAX_OPEN);
    let done = false;
    let rest = eligible;
    while (rest.length > 0 && !done) {
      const id = pickWaiting(rest.map((w) => ({ id: w.id, createdAt: w.createdAt, minutes: visitFor(s, w.kind).minutes })), gapEnd - gapStart);
      if (!id) break;
      const w = rest.find((x) => x.id === id)!;
      const minutes = visitFor(s, w.kind).minutes;
      const slots = (await availability({ specialtyId: s.id, kind: w.kind, day: at.day, now, doctorIds: [freed.doctorId] }, tx)).filter((x) => x.minute >= gapStart && x.minute + minutes + BUFFER_MIN <= gapEnd);
      if (slots.length === 0) { rest = rest.filter((x) => x.id !== id); continue; }
      const start = brusselsToUtc(`${at.day}T${formatMinute(slots[0].minute)}`)!;
      const a = await create(tx, { doctorId: freed.doctorId, patientId: w.patientId, specialtyId: s.id, kind: w.kind, start, reason: null, fromWaitlist: true }, s);
      await tx.waitEntry.update({ where: { id: w.id }, data: { status: "BOOKED", appointmentId: a.id } });
      booked++;
      done = true;
    }
    if (!done) break;
  }
  return booked;
}

export const appointmentByToken = (token: string) => db.appointment.findUnique({ where: { token }, include: { doctor: true, patient: true, specialty: true } });

/** Cancelling through the private link needs 24 hours of notice; the freed time goes to the waiting list. Returns how many waiting people were booked into it. */
export async function cancelByToken(token: string, now = new Date()) {
  const a = await db.appointment.findUnique({ where: { token } });
  if (!a) throw new AppError("NOT_FOUND");
  if (a.status !== "CONFIRMED") throw new AppError("BAD_STATE");
  if (!canCancel(a.startsAt, now)) throw new AppError("LATE");
  return cancelAndFill(a.id, now, "patient");
}
async function cancelAndFill(id: string, now: Date, actor: string) {
  return inTx(async (tx) => {
    const a = await tx.appointment.findUniqueOrThrow({ where: { id } });
    await lock(tx, `day:${brusselsLocal(a.startsAt).day}`);
    const r = await tx.appointment.updateMany({ where: { id, status: "CONFIRMED" }, data: { status: "CANCELLED", cancelledAt: now } });
    if (r.count === 0) throw new AppError("BAD_STATE");
    await log(tx, actor, "appointment.cancelled", "Appointment", id);
    return fillFreed(tx, a, now);
  });
}
/** Staff close an appointment: completed or no-show only after the start; cancelling any time before (that frees the time for the waiting list). One change wins. */
export async function setStatus(id: string, to: "COMPLETED" | "NO_SHOW" | "CANCELLED", actor: string, now = new Date()) {
  const a = await db.appointment.findUnique({ where: { id } });
  if (!a) throw new AppError("NOT_FOUND");
  if (a.status !== "CONFIRMED") throw new AppError("BAD_STATE");
  if (to !== "CANCELLED" && a.startsAt > now) throw new AppError("TOO_EARLY");
  if (to === "CANCELLED") return cancelAndFill(id, now, actor);
  const r = await db.appointment.updateMany({ where: { id, status: "CONFIRMED" }, data: { status: to } });
  if (r.count === 0) throw new AppError("BAD_STATE");
  await log(db, actor, `appointment.${to.toLowerCase()}`, "Appointment", id);
  return 0;
}
export async function cancelWait(id: string, actor: string) {
  const r = await db.waitEntry.updateMany({ where: { id, status: "WAITING" }, data: { status: "CANCELLED" } });
  if (r.count === 0) throw new AppError((await db.waitEntry.findUnique({ where: { id } })) ? "BAD_STATE" : "NOT_FOUND");
  await log(db, actor, "wait.cancelled", "WaitEntry", id);
}

// ---- Admin ----
const specInput = z.object({
  nameEn: text(2, 60), nameNl: text(2, 60), nameFr: text(2, 60), firstMinutes: z.coerce.number().int().min(10).max(90), followMinutes: z.coerce.number().int().min(5).max(90),
  firstCents: z.coerce.number().int().min(0).max(50_000), followCents: z.coerce.number().int().min(0).max(50_000),
});
export async function saveSpecialty(id: string | null, raw: unknown, actor: string) {
  const p = specInput.safeParse(raw);
  if (!p.success || p.data.firstMinutes % 5 !== 0 || p.data.followMinutes % 5 !== 0 || p.data.followMinutes > p.data.firstMinutes) throw new AppError("INVALID");
  if (id) {
    if (!(await db.specialty.findUnique({ where: { id } }))) throw new AppError("NOT_FOUND");
    await db.specialty.update({ where: { id }, data: p.data });
    await log(db, actor, "specialty.updated", "Specialty", id);
    return;
  }
  const b = slugify(p.data.nameEn) || "specialty";
  for (let n = 0; n < 5; n++) {
    try {
      const x = await db.specialty.create({ data: { ...p.data, slug: n === 0 ? b : `${b}-${n + 1}`, position: (await db.specialty.count()) * 10 } });
      await log(db, actor, "specialty.created", "Specialty", x.id);
      return;
    } catch (e) {
      if (!isUnique(e)) throw e;
    }
  }
  throw new AppError("INVALID");
}
export async function setSpecialtyActive(id: string, on: boolean, actor: string) {
  const r = await db.specialty.updateMany({ where: { id }, data: { active: on } });
  if (r.count === 0) throw new AppError("NOT_FOUND");
  await log(db, actor, on ? "specialty.shown" : "specialty.hidden", "Specialty", id);
}
const upcoming = (where: Record<string, unknown>, now: Date) => db.appointment.count({ where: { ...where, status: "CONFIRMED", startsAt: { gte: now } } });

export async function createDoctor(name: string, specialtyId: string, actor: string) {
  const n = name.trim();
  if (!validName(n)) throw new AppError("INVALID");
  if (!(await db.specialty.findUnique({ where: { id: specialtyId } }))) throw new AppError("NOT_FOUND");
  const b = slugify(n) || "doctor";
  for (let k = 0; k < 5; k++) {
    try {
      const d = await db.doctor.create({ data: { name: n, specialtyId, slug: k === 0 ? b : `${b}-${k + 1}` } });
      await log(db, actor, "doctor.created", "Doctor", d.id);
      return d;
    } catch (e) {
      if (!isUnique(e)) throw e;
    }
  }
  throw new AppError("INVALID");
}
/** A doctor with upcoming appointments cannot be hidden. */
export async function setDoctorActive(id: string, on: boolean, actor: string, now = new Date()) {
  if (!(await db.doctor.findUnique({ where: { id } }))) throw new AppError("NOT_FOUND");
  if (!on && (await upcoming({ doctorId: id }, now)) > 0) throw new AppError("HAS_BOOKINGS");
  await db.doctor.update({ where: { id }, data: { active: on } });
  await log(db, actor, on ? "doctor.shown" : "doctor.hidden", "Doctor", id);
}
/** Sets or clears (null) a doctor's working day. Shortening a day over confirmed appointments is refused. */
export async function saveWorkDay(doctorId: string, weekday: number, rule: DayRule | null, actor: string, now = new Date()) {
  if (!Number.isInteger(weekday) || weekday < 1 || weekday > 7) throw new AppError("INVALID");
  if (!(await db.doctor.findUnique({ where: { id: doctorId } }))) throw new AppError("NOT_FOUND");
  if (rule && !validDayRule(rule)) throw new AppError("INVALID");
  const future = await db.appointment.findMany({ where: { doctorId, status: "CONFIRMED", startsAt: { gte: now } }, select: { startsAt: true, endsAt: true } });
  for (const b of future) {
    const ds = brusselsLocal(b.startsAt);
    if (weekdayOf(parseDay(ds.day)!) !== weekday) continue;
    const endMin = ds.minute + Math.round((b.endsAt.getTime() - b.startsAt.getTime()) / 60_000);
    const fits = rule && ds.minute >= rule.startMin && endMin <= rule.endMin && !(rule.breakStart != null && rule.breakEnd != null && ds.minute < rule.breakEnd && rule.breakStart < endMin);
    if (!fits) throw new AppError("HAS_BOOKINGS");
  }
  if (!rule) await db.workDay.deleteMany({ where: { doctorId, weekday } });
  else await db.workDay.upsert({ where: { doctorId_weekday: { doctorId, weekday } }, update: rule, create: { doctorId, weekday, ...rule } });
  await log(db, actor, "workday.saved", "Doctor", doctorId, `${weekday}`);
}
export async function addTimeOff(doctorId: string, from: string, to: string, reason: string, actor: string) {
  const a = brusselsToUtc(from), b = brusselsToUtc(to);
  if (!a || !b || b <= a || reason.length > 80) throw new AppError("INVALID");
  if (!(await db.doctor.findUnique({ where: { id: doctorId } }))) throw new AppError("NOT_FOUND");
  return inTx(async (tx) => {
    await lock(tx, `doctor:${doctorId}`);
    if ((await tx.appointment.count({ where: { doctorId, status: "CONFIRMED", startsAt: { lt: b }, endsAt: { gt: a } } })) > 0) throw new AppError("HAS_BOOKINGS");
    const t = await tx.timeOff.create({ data: { doctorId, startsAt: a, endsAt: b, reason: reason.trim() || null } });
    await log(tx, actor, "timeoff.added", "Doctor", doctorId);
    return t;
  });
}
export async function removeTimeOff(id: string, actor: string) {
  const t = await db.timeOff.findUnique({ where: { id } });
  if (!t) throw new AppError("NOT_FOUND");
  await db.timeOff.delete({ where: { id } });
  await log(db, actor, "timeoff.removed", "Doctor", t.doctorId);
}

export async function stats(now = new Date()) {
  const { from, to } = dayBounds(todayIn(now));
  const monthStart = brusselsToUtc(`${dayString(todayIn(now)).slice(0, 8)}01T00:00`)!;
  const [today, upcomingN, waiting, month] = await Promise.all([
    db.appointment.count({ where: { status: { in: [...active] }, startsAt: { gte: from, lt: to } } }),
    db.appointment.count({ where: { status: "CONFIRMED", startsAt: { gte: now } } }),
    db.waitEntry.count({ where: { status: "WAITING" } }),
    db.appointment.aggregate({ where: { status: "COMPLETED", startsAt: { gte: monthStart } }, _sum: { cents: true } }),
  ]);
  return { today, upcoming: upcomingN, waiting, monthCents: month._sum.cents ?? 0 };
}
