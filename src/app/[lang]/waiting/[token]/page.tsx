import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getDictionary, hasLocale } from "../../dictionaries";
import { leaveAction } from "./actions";
import { waitByToken } from "@/lib/doc";
import { formatWhen, pick } from "@/lib/site";

export const dynamic = "force-dynamic";
// Private link: never indexed.
export const metadata: Metadata = { title: "Waiting list", robots: { index: false, follow: false } };

export default async function WaitingPage({ params, searchParams }: PageProps<"/[lang]/waiting/[token]">) {
  const { lang, token } = await params;
  if (!hasLocale(lang)) notFound();
  const sp = await searchParams;
  const w = await waitByToken(token);
  if (!w) notFound();
  const d = await getDictionary(lang);
  const t = d.wl;
  const err = typeof sp.err === "string" ? sp.err : null;
  const day = new Intl.DateTimeFormat(`${lang}-BE`, { dateStyle: "full", timeZone: "UTC" }).format(new Date(`${w.day}T00:00:00Z`));
  return (
    <div className="mx-auto max-w-2xl px-4 py-12">
      <h1 className="text-4xl md:text-5xl">{t.title}</h1>
      {sp.new && <p className="card mt-4" role="status" data-testid="new-note">{t.newNote}</p>}
      {sp.left && <p className="mt-4 font-bold text-ok" role="status" data-testid="left-note">{t.left}</p>}
      {err && <p className="err mt-4" role="alert" data-testid="wait-error">{(t.err as Record<string, string>)[err] ?? t.err.BAD_STATE}</p>}
      <p className="mt-4"><span className="chip" data-testid="wait-status" data-status={w.status}>{t.status[w.status]}</span></p>
      <dl className="card mt-4 grid grid-cols-[auto_1fr] gap-x-6 gap-y-2">
        <dt className="text-muted">{t.day}</dt><dd data-testid="wait-day">{day}</dd>
        <dt className="text-muted">{t.specialty}</dt><dd>{pick(w.specialty, "name", lang)}</dd>
        <dt className="text-muted">{t.kind}</dt><dd>{d.kind[w.kind]}</dd>
      </dl>
      {w.status === "BOOKED" && w.appointment && (
        <div className="card mt-4" data-testid="wait-booked">
          <p className="font-bold">{t.booked} {formatWhen(w.appointment.startsAt, lang)}</p>
          <p className="mt-2"><Link className="underline" href={`/${lang}/appointment/${w.appointment.token}`} data-testid="wait-view">{t.view}</Link></p>
        </div>
      )}
      {w.status === "WAITING" && <form action={leaveAction.bind(null, lang, token)} className="mt-6"><button className="btn btn-ghost" data-testid="leave-wait">{t.leave}</button></form>}
    </div>
  );
}
