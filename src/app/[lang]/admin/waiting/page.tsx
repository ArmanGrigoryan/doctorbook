import { notFound } from "next/navigation";
import { getDictionary, hasLocale } from "../../dictionaries";
import { cancelWaitAction } from "../actions";
import { Flash } from "@/components/Flash";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/session";
import { pick } from "@/lib/site";

export const dynamic = "force-dynamic";

export default async function Waiting({ params, searchParams }: PageProps<"/[lang]/admin/waiting">) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  await requireUser(lang, ["OWNER", "STAFF"]);
  const sp = await searchParams;
  const d = await getDictionary(lang);
  const t = d.admin.wl;
  const rows = await db.waitEntry.findMany({ include: { patient: { select: { name: true, email: true } }, specialty: true }, orderBy: [{ status: "desc" }, { day: "asc" }, { createdAt: "asc" }] });
  const btn = "btn btn-ghost !min-h-[34px] !px-3";
  return (
    <div>
      <h1 className="text-4xl md:text-5xl">{t.title}</h1>
      <p className="mt-3 text-muted">{t.lead}</p>
      <Flash sp={sp} errors={d.admin.errors} ok={d.admin.done} />
      {rows.length === 0 ? <p className="mt-6 text-muted">{t.none}</p> : (
        <table className="mt-6 w-full text-left" data-testid="waitlist">
          <caption className="sr-only">{t.title}</caption>
          <thead><tr className="border-b-2 border-line"><th scope="col" className="py-2">{t.who}</th><th scope="col">{t.specialty}</th><th scope="col">{t.day}</th><th scope="col">{t.kind}</th><th scope="col">{t.status}</th><th scope="col"><span className="sr-only">{d.admin.edit}</span></th></tr></thead>
          <tbody>
            {rows.map((w) => (
              <tr key={w.id} className="border-b border-line" data-testid="wait-row" data-status={w.status} data-patient={w.patient.email} data-day={w.day}>
                <th scope="row" className="py-2 font-bold">{w.patient.name} <span className="byline">{w.patient.email}</span></th>
                <td>{pick(w.specialty, "name", lang)}</td>
                <td>{w.day}</td>
                <td>{d.kind[w.kind].split(" (")[0]}</td>
                <td><span className="chip">{d.wl.status[w.status]}</span></td>
                <td className="py-2">{w.status === "WAITING" && <form action={cancelWaitAction.bind(null, lang, w.id)}><button className={btn} data-testid="wait-remove">{t.cancel}</button></form>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
