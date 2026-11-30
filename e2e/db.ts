import "dotenv/config";
import pg from "pg";

const client = () => new pg.Client({ connectionString: process.env.DIRECT_URL ?? process.env.DATABASE_URL });

async function withDb<T>(fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = client();
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
}

/** Removes what an e2e run created (the seed's own rows keep the `seed-` / `demo-` tokens). */
export async function cleanup() {
  await withDb(async (c) => {
    await c.query(`delete from "WaitEntry" where token not like 'demo-%' and "patientId" in (select id from "Patient" where email like '%@e2e.example')`);
    await c.query(`delete from "Appointment" where token not like 'seed-%' and token <> 'demo-appointment-token'`);
    await c.query(`delete from "Patient" where email like '%@e2e.example'`);
    await c.query(`delete from "TimeOff" where reason like 'E2E%'`);
    await c.query(`delete from "Doctor" where name like 'E2E%'`);
    await c.query(`delete from "Specialty" where "nameEn" like 'E2E%'`);
    await c.query(`delete from "Message" where name like 'E2E%'`);
  });
}

/** The database stores UTC wall time without a zone: send it as a plain string so the machine's own time zone cannot shift it. */
const utc = (d: Date) => d.toISOString().replace("Z", "");

async function helper(c: pg.Client) {
  const found = (await c.query(`select id from "Doctor" where name = 'E2E Helper'`)).rows[0];
  if (found) return found.id as string;
  const gp = (await c.query(`select id from "Specialty" where slug = 'gp'`)).rows[0].id;
  const id = "e2e-helper-doctor";
  await c.query(`insert into "Doctor" (id, slug, name, "specialtyId", active) values ($1, 'e2e-helper', 'E2E Helper', $2, false) on conflict do nothing`, [id, gp]);
  return id;
}

/** A confirmed 30-minute first visit with a hidden helper GP, `offsetMin` minutes from now (negative = already started). Returns its token. */
export async function insertAppointment(email: string, offsetMin: number, tag: string): Promise<string> {
  return withDb(async (c) => {
    const stamp = Date.now().toString(36);
    const token = `e2e-${tag}-${stamp}`;
    const doctor = await helper(c);
    const gp = (await c.query(`select id, "firstMinutes", "firstCents" from "Specialty" where slug = 'gp'`)).rows[0];
    const patient = (await c.query(`insert into "Patient" (id, email, name) values ($1, $2, 'E2E Patient') on conflict (email) do update set name = excluded.name returning id`, [`e2e-${tag}-${stamp}`, email])).rows[0].id;
    const start = new Date(Date.now() + offsetMin * 60_000);
    start.setUTCSeconds(0, 0);
    const end = new Date(start.getTime() + gp.firstMinutes * 60_000);
    const blocked = new Date(end.getTime() + 5 * 60_000);
    await c.query(
      `insert into "Appointment" (id, token, "doctorId", "patientId", "specialtyId", kind, "startsAt", "endsAt", "blockedUntil", minutes, cents, status) values ($1, $1, $2, $3, $4, 'FIRST', $5, $6, $7, $8, $9, 'CONFIRMED')`,
      [token, doctor, patient, gp.id, utc(start), utc(end), utc(blocked), gp.firstMinutes, gp.firstCents],
    );
    return token;
  });
}

/**
 * A specialty "E2E Spec" with one doctor who works 09:00 to 09:30 on Monday to Saturday and one patient already booked at 09:00 on `day`
 * (YYYY-MM-DD, Brussels): that day is full. Returns the appointment's token.
 */
export async function fullDay(day: string, tag: string): Promise<string> {
  return withDb(async (c) => {
    let spec = (await c.query(`select id from "Specialty" where slug = 'e2e-spec'`)).rows[0]?.id as string | undefined;
    if (!spec) {
      spec = "e2e-spec";
      await c.query(`insert into "Specialty" (id, slug, "nameEn", "nameNl", "nameFr", "firstMinutes", "followMinutes", "firstCents", "followCents", position) values ($1, 'e2e-spec', 'E2E Spec', 'E2E Spec', 'E2E Spec', 30, 15, 5000, 3000, 900)`, [spec]);
      await c.query(`insert into "Doctor" (id, slug, name, "specialtyId") values ('e2e-doc', 'e2e-doc', 'E2E Doc', $1)`, [spec]);
      for (const w of [1, 2, 3, 4, 5, 6]) await c.query(`insert into "WorkDay" (id, "doctorId", weekday, "startMin", "endMin") values ($1, 'e2e-doc', $2, 540, 570)`, [`e2e-wd-${w}`, w]);
    }
    const token = `e2e-${tag}-${Date.now().toString(36)}`;
    const patient = (await c.query(`insert into "Patient" (id, email, name) values ($1, $2, 'E2E Booked') on conflict (email) do update set name = excluded.name returning id`, [`e2e-p-${token}`, `${tag}@e2e.example`])).rows[0].id;
    await c.query(
      `insert into "Appointment" (id, token, "doctorId", "patientId", "specialtyId", kind, "startsAt", "endsAt", "blockedUntil", minutes, cents, status)
       select $1, $1, 'e2e-doc', $2, $3, 'FIRST', s, s + interval '30 minutes', s + interval '35 minutes', 30, 5000, 'CONFIRMED'
       from (select (($4::date + time '09:00') at time zone 'Europe/Brussels') at time zone 'UTC' as s) t`,
      [token, patient, spec, day],
    );
    return token;
  });
}

const brussels = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Brussels" }).format(d);

/** The Brussels calendar day (YYYY-MM-DD) of an appointment token's start time. */
export async function appointmentDay(token: string): Promise<string> {
  return withDb(async (c) => brussels(new Date((await c.query(`select to_char("startsAt", 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as s from "Appointment" where token = $1`, [token])).rows[0].s)));
}

/** The Brussels day of the seeded time off (Dr. Aerts, the only dermatologist, is away all day: dermatology is full). */
export async function timeOffDay(): Promise<string> {
  return withDb(async (c) => brussels(new Date((await c.query(`select to_char("startsAt" + interval '12 hours', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as s from "TimeOff" where reason = 'Congress' limit 1`)).rows[0].s)));
}
