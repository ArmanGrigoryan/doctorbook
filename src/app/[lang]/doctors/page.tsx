import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getDictionary, hasLocale } from "../dictionaries";
import { doctors } from "@/lib/doc";
import { formatMinute } from "@/lib/common";
import { alternates, pick } from "@/lib/site";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: PageProps<"/[lang]/doctors">): Promise<Metadata> {
  const { lang } = await params;
  if (!hasLocale(lang)) return {};
  const d = await getDictionary(lang);
  return { title: d.meta.doctorsTitle, description: d.meta.doctorsDesc, alternates: alternates(lang, "/doctors") };
}

export default async function Doctors({ params }: PageProps<"/[lang]/doctors">) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  const d = await getDictionary(lang);
  const t = d.dr;
  const list = await doctors();
  return (
    <div className="mx-auto max-w-4xl px-4 py-12">
      <h1 className="text-4xl md:text-5xl">{t.title}</h1>
      <p className="mt-3 text-lg text-muted">{t.lead}</p>
      <ul className="mt-8 grid gap-4" data-testid="doctors">
        {list.map((v) => (
          <li key={v.id} className="card" data-testid="doctor" data-name={v.name}>
            <h2 className="text-2xl">{v.name}</h2>
            <p className="mt-2"><strong>{t.specialty}:</strong> {pick(v.specialty, "name", lang)}</p>
            <p className="mt-1"><strong>{t.hours}:</strong> {[1, 2, 3, 4, 5, 6, 7].filter((w) => v.days.some((x) => x.weekday === w)).map((w) => { const r = v.days.find((x) => x.weekday === w)!; return `${d.day[String(w) as "1"]} ${formatMinute(r.startMin)}–${formatMinute(r.endMin)}`; }).join(" · ")}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}
