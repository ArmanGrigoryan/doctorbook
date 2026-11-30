import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getDictionary, hasLocale } from "./dictionaries";
import { dur } from "@/lib/format";
import { specialties } from "@/lib/doc";
import { alternates, formatPrice, pick } from "@/lib/site";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: PageProps<"/[lang]">): Promise<Metadata> {
  const { lang } = await params;
  if (!hasLocale(lang)) return {};
  const d = await getDictionary(lang);
  return { title: { absolute: d.meta.homeTitle }, description: d.meta.homeDesc, alternates: alternates(lang), openGraph: { title: d.meta.homeTitle, description: d.meta.homeDesc } };
}

export default async function Home({ params }: PageProps<"/[lang]">) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  const d = await getDictionary(lang);
  const h = d.home;
  const list = await specialties();
  const ld = { "@context": "https://schema.org", "@type": "MedicalClinic", name: "Zonnebloem Medical Centre (demo)", description: d.meta.homeDesc, address: { "@type": "PostalAddress", streetAddress: "Demo street 1", postalCode: "9000", addressLocality: "Ghent", addressCountry: "BE" } };
  return (
    <div>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ld) }} />
      <section className="hero-doc">
        <div className="mx-auto max-w-6xl px-4 py-16 md:py-24">
          <p className="eyebrow">{h.kicker}</p>
          <h1 className="mt-3 max-w-3xl text-5xl md:text-7xl">{h.title}</h1>
          <p className="mt-6 max-w-xl text-lg">{h.lead}</p>
          <p className="mt-8"><Link href={`/${lang}/book`} className="btn btn-accent" data-testid="hero-book">{h.cta}</Link></p>
        </div>
      </section>
      <section className="mx-auto mt-12 max-w-6xl px-4" aria-labelledby="sv">
        <h2 id="sv" className="text-3xl">{h.specialtiesTitle}</h2>
        <ul className="mt-4 grid gap-4 md:grid-cols-3">
          {list.map((s) => <li key={s.id} className="card"><h3 className="text-xl">{pick(s, "name", lang)}</h3><p className="byline">{d.sp.first}: {dur(s.firstMinutes, d.fmt)} · {formatPrice(s.firstCents, lang)}</p><p className="byline">{d.sp.follow}: {dur(s.followMinutes, d.fmt)} · {formatPrice(s.followCents, lang)}</p></li>)}
        </ul>
        <p className="mt-4"><Link href={`/${lang}/specialties`} className="underline">{d.nav.specialties} →</Link></p>
      </section>
      <section className="mx-auto my-12 grid max-w-6xl gap-4 px-4 md:grid-cols-2">
        <div className="card"><h2 className="text-3xl">{h.rulesTitle}</h2><p className="mt-2">{h.rules}</p></div>
        <div className="card"><h2 className="text-3xl">{h.urgentTitle}</h2><p className="mt-2">{h.urgent}</p></div>
      </section>
    </div>
  );
}
