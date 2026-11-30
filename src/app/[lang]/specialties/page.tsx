import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getDictionary, hasLocale } from "../dictionaries";
import { dur } from "@/lib/format";
import { specialties } from "@/lib/doc";
import { alternates, formatPrice, pick } from "@/lib/site";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: PageProps<"/[lang]/specialties">): Promise<Metadata> {
  const { lang } = await params;
  if (!hasLocale(lang)) return {};
  const d = await getDictionary(lang);
  return { title: d.meta.specialtiesTitle, description: d.meta.specialtiesDesc, alternates: alternates(lang, "/specialties") };
}

export default async function Specialties({ params }: PageProps<"/[lang]/specialties">) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  const d = await getDictionary(lang);
  const t = d.sp;
  const list = await specialties();
  return (
    <div className="mx-auto max-w-4xl px-4 py-12">
      <h1 className="text-4xl md:text-5xl">{t.title}</h1>
      <p className="mt-3 text-lg text-muted">{t.lead}</p>
      <ul className="mt-8 grid gap-4" data-testid="specialties">
        {list.map((s) => (
          <li key={s.id} className="card" data-testid="specialty" data-slug={s.slug}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-2xl">{pick(s, "name", lang)}</h2>
              <Link className="btn btn-ghost !min-h-[38px] !px-4" href={`/${lang}/book?s=${s.id}`}>{t.book}</Link>
            </div>
            <p className="mt-2"><strong>{t.first}:</strong> {dur(s.firstMinutes, d.fmt)} · {formatPrice(s.firstCents, lang)}</p>
            <p className="mt-1"><strong>{t.follow}:</strong> {dur(s.followMinutes, d.fmt)} · {formatPrice(s.followCents, lang)}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}
