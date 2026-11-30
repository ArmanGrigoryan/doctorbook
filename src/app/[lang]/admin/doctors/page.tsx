import { notFound } from "next/navigation";
import { getDictionary, hasLocale } from "../../dictionaries";
import { createDoctorAction, doctorActiveAction, removeTimeOffAction, timeOffAction, workDaysAction } from "../actions";
import { Flash } from "@/components/Flash";
import { brusselsInput, formatMinute } from "@/lib/common";
import { db } from "@/lib/db";
import { specialties } from "@/lib/doc";
import { requireUser } from "@/lib/session";
import { formatWhen, pick } from "@/lib/site";

export const dynamic = "force-dynamic";

export default async function DoctorsAdmin({ params, searchParams }: PageProps<"/[lang]/admin/doctors">) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  await requireUser(lang, ["OWNER"]);
  const sp = await searchParams;
  const d = await getDictionary(lang);
  const t = d.admin.dr;
  const now = new Date();
  const [list, specs] = await Promise.all([
    db.doctor.findMany({ orderBy: { name: "asc" }, include: { specialty: true, days: true, timeOff: { where: { endsAt: { gt: now } }, orderBy: { startsAt: "asc" } } } }),
    specialties(true),
  ]);
  const btn = "btn btn-ghost !min-h-[34px] !px-3";
  return (
    <div>
      <h1 className="text-4xl md:text-5xl">{t.title}</h1>
      <Flash sp={sp} errors={d.admin.errors} ok={d.admin.done} />
      <ul className="mt-6 grid gap-6" data-testid="doctors-admin">
        {list.map((v) => (
          <li key={v.id} className="card" data-testid="doctor-row" data-name={v.name} data-active={v.active ? "1" : "0"}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-2xl">{v.name} <span className="byline">· {pick(v.specialty, "name", lang)}</span></h2>
              <form action={doctorActiveAction.bind(null, lang, v.id, !v.active)}><button className={btn} data-testid="toggle-doctor">{v.active ? t.hide : t.show}</button></form>
            </div>
            <form action={workDaysAction.bind(null, lang, v.id)} className="mt-6 grid gap-2">
              <p className="font-bold">{t.hours}</p>
              <p className="text-sm text-muted">{t.hint}</p>
              {[1, 2, 3, 4, 5, 6, 7].map((w) => {
                const r = v.days.find((x) => x.weekday === w);
                const f = (k: string, val: number | null | undefined, label: string) => <div key={k}><label className="sr-only" htmlFor={`${v.slug}-${k}${w}`}>{d.day[String(w) as "1"]} {label}</label><input id={`${v.slug}-${k}${w}`} name={`${k}${w}`} className="field" placeholder={label} defaultValue={val == null ? "" : formatMinute(val)} maxLength={5} data-testid={`${k}${w}`} /></div>;
                return <div key={w} className="grid grid-cols-[6rem_repeat(4,minmax(0,1fr))] items-center gap-2"><span className="font-bold">{d.day[String(w) as "1"]}</span>{f("s", r?.startMin, t.start)}{f("e", r?.endMin, t.end)}{f("bs", r?.breakStart, t.breakFrom)}{f("be", r?.breakEnd, t.breakTo)}</div>;
              })}
              <button className="btn w-fit" data-testid="save-hours">{d.admin.save}</button>
            </form>
            <h3 className="mt-6 text-xl">{t.timeOff}</h3>
            <ul className="mt-2 grid gap-2">{v.timeOff.map((o) => (
              <li key={o.id} className="flex flex-wrap items-center justify-between gap-2" data-testid="timeoff-row"><span>{formatWhen(o.startsAt, lang)} → {formatWhen(o.endsAt, lang)}{o.reason ? ` · ${o.reason}` : ""}</span><form action={removeTimeOffAction.bind(null, lang, o.id)}><button className={btn}>{t.remove}</button></form></li>
            ))}</ul>
            <form action={timeOffAction.bind(null, lang, v.id)} className="mt-3 grid gap-3 sm:grid-cols-4 sm:items-end">
              <div><label className="label" htmlFor={`${v.slug}-from`}>{t.from}</label><input id={`${v.slug}-from`} name="from" type="datetime-local" className="field" required defaultValue={brusselsInput(now).slice(0, 11) + "09:00"} data-testid="off-from" /></div>
              <div><label className="label" htmlFor={`${v.slug}-to`}>{t.to}</label><input id={`${v.slug}-to`} name="to" type="datetime-local" className="field" required defaultValue={brusselsInput(now).slice(0, 11) + "18:00"} data-testid="off-to" /></div>
              <div><label className="label" htmlFor={`${v.slug}-reason`}>{t.reason}</label><input id={`${v.slug}-reason`} name="reason" className="field" maxLength={80} /></div>
              <button className="btn" data-testid="add-off">{t.addOff}</button>
            </form>
          </li>
        ))}
      </ul>
      <h2 className="mt-8 text-2xl">{t.add}</h2>
      <form action={createDoctorAction.bind(null, lang)} className="card mt-3 flex flex-wrap items-end gap-3">
        <div><label className="label" htmlFor="new-doctor">{t.name}</label><input id="new-doctor" name="name" className="field" required minLength={2} maxLength={80} /></div>
        <div><label className="label" htmlFor="new-specialty">{t.specialty}</label><select id="new-specialty" name="specialty" className="field" required>{specs.map((s) => <option key={s.id} value={s.id}>{pick(s, "name", lang)}</option>)}</select></div>
        <button className="btn" data-testid="create-doctor">{t.add}</button>
      </form>
    </div>
  );
}
