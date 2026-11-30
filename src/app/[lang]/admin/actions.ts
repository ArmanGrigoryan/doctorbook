"use server";

import { run, str } from "@/lib/admin-run";
import { parseTime } from "@/lib/common";
import type { DayRule } from "@/lib/rules";
import { addTimeOff, cancelWait, createDoctor, removeTimeOff, saveSpecialty, saveWorkDay, setDoctorActive, setSpecialtyActive, setStatus } from "@/lib/doc";
import { AppError } from "@/lib/svc";

const ALL = ["OWNER", "STAFF"] as ("OWNER" | "STAFF")[];

/** Cancelling frees the time for the waiting list; the number of people booked into it comes back as `?n=`. */
export async function statusAction(lang: string, id: string, to: "COMPLETED" | "NO_SHOW" | "CANCELLED", day: string) {
  await run(lang, `/appointments?day=${day}`, ALL, (actor) => setStatus(id, to, actor));
}
export async function cancelWaitAction(lang: string, id: string) {
  await run(lang, "/waiting", ALL, (actor) => cancelWait(id, actor));
}

export async function createDoctorAction(lang: string, fd: FormData) {
  await run(lang, "/doctors", ["OWNER"], (actor) => createDoctor(str(fd, "name"), str(fd, "specialty"), actor));
}
export async function doctorActiveAction(lang: string, id: string, active: boolean) {
  await run(lang, "/doctors", ["OWNER"], (actor) => setDoctorActive(id, active, actor));
}
/** Seven rows of start/end/break times. Everything is checked first, so a typo changes nothing. */
export async function workDaysAction(lang: string, doctorId: string, fd: FormData) {
  await run(lang, "/doctors", ["OWNER"], async (actor) => {
    const rules: [number, DayRule | null][] = [];
    for (let w = 1; w <= 7; w++) {
      const [s, e, bs, be] = ["s", "e", "bs", "be"].map((k) => str(fd, `${k}${w}`));
      if (!s && !e) { rules.push([w, null]); continue; }
      const start = parseTime(s), end = parseTime(e);
      const hasBreak = bs !== "" || be !== "";
      const b1 = hasBreak ? parseTime(bs) : null, b2 = hasBreak ? parseTime(be) : null;
      if (start == null || end == null || (hasBreak && (b1 == null || b2 == null))) throw new AppError("INVALID");
      rules.push([w, { startMin: start, endMin: end, breakStart: b1, breakEnd: b2 }]);
    }
    for (const [w, rule] of rules) await saveWorkDay(doctorId, w, rule, actor);
  });
}
export async function timeOffAction(lang: string, doctorId: string, fd: FormData) {
  await run(lang, "/doctors", ["OWNER"], (actor) => addTimeOff(doctorId, str(fd, "from"), str(fd, "to"), str(fd, "reason"), actor));
}
export async function removeTimeOffAction(lang: string, id: string) {
  await run(lang, "/doctors", ["OWNER"], (actor) => removeTimeOff(id, actor));
}

const euros = (v: string) => Math.round(Number(v.replace(",", ".")) * 100);
export async function saveSpecialtyAction(lang: string, id: string | null, fd: FormData) {
  await run(lang, "/specialties", ["OWNER"], (actor) => saveSpecialty(id, { nameEn: str(fd, "nameEn"), nameNl: str(fd, "nameNl"), nameFr: str(fd, "nameFr"), firstMinutes: str(fd, "firstMinutes"), followMinutes: str(fd, "followMinutes"), firstCents: euros(str(fd, "firstPrice")), followCents: euros(str(fd, "followPrice")) }, actor));
}
export async function specialtyActiveAction(lang: string, id: string, active: boolean) {
  await run(lang, "/specialties", ["OWNER"], (actor) => setSpecialtyActive(id, active, actor));
}
