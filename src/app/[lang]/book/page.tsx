import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getDictionary, hasLocale } from "../dictionaries";
import { BookingForm } from "./BookingForm";
import { addDays, dayString, parseDay, todayIn } from "@/lib/common";
import { dur } from "@/lib/format";
import { KINDS, MAX_DAYS, inWindow, isHoliday, validKind, visitFor, type Kind } from "@/lib/rules";
import { availability, specialties } from "@/lib/doc";
import { alternates, formatPrice, pick } from "@/lib/site";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: PageProps<"/[lang]/book">): Promise<Metadata> {
  const { lang } = await params;
  if (!hasLocale(lang)) return {};
  const d = await getDictionary(lang);
  return { title: d.meta.bookTitle, description: d.meta.bookDesc, alternates: alternates(lang, "/book") };
}

const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");

export default async function Book({ params, searchParams }: PageProps<"/[lang]/book">) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  const sp = await searchParams;
  const d = await getDictionary(lang);
  const t = d.bk;
  const list = await specialties();
  const now = new Date();
  const today = todayIn(now);
  const chosen = list.find((x) => x.id === one(sp.s));
  const kind: Kind = validKind(one(sp.kind)) ? (one(sp.kind) as Kind) : "FIRST";
  const day = parseDay(one(sp.day));
  const open = !!day && inWindow(day, today) && !isHoliday(day);
  const slots = chosen && day && open ? await availability({ specialtyId: chosen.id, kind, day: dayString(day), now }) : null;
  const heading = day ? new Intl.DateTimeFormat(`${lang}-BE`, { dateStyle: "full", timeZone: "UTC" }).format(day) : "";
  const v = chosen ? visitFor(chosen, kind) : null;
  return (
    <div className="mx-auto max-w-3xl px-4 py-12">
      <h1 className="text-4xl md:text-5xl">{t.title}</h1>
      <p className="mt-3 text-lg text-muted">{t.lead}</p>
      <form method="get" className="card mt-8 grid gap-4 sm:grid-cols-3">
        <div><label className="label" htmlFor="s">{t.specialty}</label>
          <select id="s" name="s" className="field" defaultValue={chosen?.id ?? ""} required data-testid="pick-specialty"><option value="" disabled>—</option>{list.map((x) => <option key={x.id} value={x.id}>{pick(x, "name", lang)}</option>)}</select></div>
        <div><label className="label" htmlFor="kind">{t.kind}</label>
          <select id="kind" name="kind" className="field" defaultValue={kind} data-testid="pick-kind">{KINDS.map((k) => <option key={k} value={k}>{d.kind[k]}</option>)}</select></div>
        <div><label className="label" htmlFor="day">{t.day}</label><input id="day" name="day" type="date" className="field" min={dayString(today)} max={dayString(addDays(today, MAX_DAYS))} defaultValue={day ? dayString(day) : ""} required data-testid="pick-day" /></div>
        <div className="sm:col-span-3"><button className="btn w-fit" data-testid="show-times">{t.show}</button></div>
      </form>
      {day && !chosen && <p className="err mt-4" role="alert" data-testid="pick-error">{t.pickOne}</p>}
      {chosen && v && <p className="mt-4 font-bold" data-testid="visit-total">{t.summary.replace("{time}", dur(v.minutes, d.fmt)).replace("{price}", formatPrice(v.cents, lang))}</p>}
      {chosen && day && open && slots && (
        <section className="mt-6" aria-labelledby="times" data-testid="times">
          <h2 id="times" className="text-2xl">{t.times.replace("{day}", heading)}</h2>
          {slots.length === 0 ? (
            <div data-testid="no-slots"><p className="mt-3 text-muted">{t.full}</p><BookingForm lang={lang} specialtyId={chosen.id} kind={kind} day={dayString(day)} slots={null} t={t} flags={d.flag} errors={d.bkerr} /></div>
          ) : <BookingForm lang={lang} specialtyId={chosen.id} kind={kind} day={dayString(day)} slots={slots.map((x) => x.minute)} t={t} flags={d.flag} errors={d.bkerr} />}
        </section>
      )}
    </div>
  );
}
