import "dotenv/config";
import bcrypt from "bcryptjs";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import { addDays, brusselsToUtc, dayString, todayIn, weekdayOf } from "../src/lib/common";
import { BUFFER_MIN, isHoliday } from "../src/lib/rules";

const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DIRECT_URL ?? process.env.DATABASE_URL }) });
const at = (day: Date, minute: number) => brusselsToUtc(`${dayString(day)}T${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`)!;

// [slug, EN, NL, FR, first minutes, follow-up minutes, first cents, follow-up cents]
const S: [string, string, string, string, number, number, number, number][] = [
  ["gp", "General practice", "Huisartsgeneeskunde", "Médecine générale", 30, 15, 6000, 3500],
  ["cardio", "Cardiology", "Cardiologie", "Cardiologie", 45, 20, 12000, 8000],
  ["derma", "Dermatology", "Dermatologie", "Dermatologie", 30, 15, 9000, 6000],
];

async function main() {
  await db.activityLog.deleteMany();
  await db.message.deleteMany();
  await db.waitEntry.deleteMany();
  await db.appointment.deleteMany();
  await db.patient.deleteMany();
  await db.timeOff.deleteMany();
  await db.workDay.deleteMany();
  await db.doctor.deleteMany();
  await db.specialty.deleteMany();
  await db.user.deleteMany();

  const hash = await bcrypt.hash("demo1234", 10);
  await db.user.create({ data: { email: "owner@doctorbook.demo", name: "Demo Owner", passwordHash: hash, role: "OWNER" } });
  await db.user.create({ data: { email: "staff@doctorbook.demo", name: "Demo Receptionist", passwordHash: hash, role: "STAFF" } });

  const today = todayIn(new Date());
  const next = (wd: number, from: number) => {
    for (let d = from; d < 60; d++) {
      const day = addDays(today, d);
      if (weekdayOf(day) === wd && !isHoliday(day)) return day;
    }
    throw new Error("no day");
  };
  const tuesday = next(2, 3), thursday = next(4, 4);

  const sp: Record<string, { id: string; firstMinutes: number; followMinutes: number; firstCents: number; followCents: number }> = {};
  for (const [i, [slug, en, nl, fr, firstMinutes, followMinutes, firstCents, followCents]] of S.entries()) {
    const s = await db.specialty.create({ data: { slug, nameEn: en, nameNl: nl, nameFr: fr, firstMinutes, followMinutes, firstCents, followCents, position: i * 10 } });
    sp[slug] = { id: s.id, firstMinutes, followMinutes, firstCents, followCents };
  }
  const hours = async (doctorId: string, days: number[], from: number, to: number, bs: number, be: number) =>
    db.workDay.createMany({ data: days.map((weekday) => ({ doctorId, weekday, startMin: from, endMin: to, breakStart: bs, breakEnd: be })) });
  const maes = await db.doctor.create({ data: { slug: "dr-maes", name: "Dr. Maes", specialtyId: sp.gp.id } });
  const willems = await db.doctor.create({ data: { slug: "dr-willems", name: "Dr. Willems", specialtyId: sp.gp.id } });
  const claes = await db.doctor.create({ data: { slug: "dr-claes", name: "Dr. Claes", specialtyId: sp.cardio.id } });
  const aerts = await db.doctor.create({ data: { slug: "dr-aerts", name: "Dr. Aerts", specialtyId: sp.derma.id } });
  await hours(maes.id, [1, 2, 3, 4, 5], 8 * 60 + 30, 17 * 60 + 30, 12 * 60, 13 * 60 + 30);
  await hours(willems.id, [2, 3, 4, 5, 6], 9 * 60, 17 * 60, 12 * 60, 13 * 60);
  await hours(claes.id, [1, 3, 4], 9 * 60, 16 * 60, 12 * 60, 13 * 60);
  await hours(aerts.id, [2, 4, 5], 10 * 60, 17 * 60, 13 * 60, 14 * 60);
  // Dr. Aerts is away all day on that Thursday: dermatology has no free time, so the waiting list can be tried
  await db.timeOff.create({ data: { doctorId: aerts.id, startsAt: at(thursday, 0), endsAt: at(addDays(thursday, 1), 0), reason: "Congress" } });

  const patient = (name: string, email: string) => db.patient.create({ data: { name, email } });
  const appt = async (o: { token: string; doctorId: string; patientId: string; slug: string; kind: "FIRST" | "FOLLOW_UP"; start: Date; status: "CONFIRMED" | "COMPLETED" }) => {
    const s = sp[o.slug];
    const minutes = o.kind === "FIRST" ? s.firstMinutes : s.followMinutes;
    const end = new Date(o.start.getTime() + minutes * 60_000);
    await db.appointment.create({ data: { token: o.token, doctorId: o.doctorId, patientId: o.patientId, specialtyId: s.id, kind: o.kind, startsAt: o.start, endsAt: end, blockedUntil: new Date(end.getTime() + BUFFER_MIN * 60_000), minutes, cents: o.kind === "FIRST" ? s.firstCents : s.followCents, status: o.status } });
  };
  const demo = await patient("Demo Patient", "demo@example.com");
  await appt({ token: "demo-appointment-token", doctorId: maes.id, patientId: demo.id, slug: "gp", kind: "FIRST", start: at(tuesday, 10 * 60), status: "CONFIRMED" });
  // Past Pieter was seen by the GP twenty days ago, so he can book follow-ups
  const pieter = await patient("Past Pieter", "pieter@example.com");
  await appt({ token: "seed-past", doctorId: maes.id, patientId: pieter.id, slug: "gp", kind: "FIRST", start: at(addDays(today, -20), 10 * 60), status: "COMPLETED" });
  const rik = await patient("Rik Waiting", "rik@example.com");
  await db.waitEntry.create({ data: { token: "demo-wait-token", specialtyId: sp.derma.id, patientId: rik.id, day: dayString(thursday), kind: "FIRST" } });
  console.log("Seeded.");
}

main().then(() => db.$disconnect()).catch(async (e) => { console.error(e); await db.$disconnect(); process.exit(1); });
