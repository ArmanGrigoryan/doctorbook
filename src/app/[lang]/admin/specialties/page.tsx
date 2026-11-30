import { notFound } from "next/navigation";
import { getDictionary, hasLocale } from "../../dictionaries";
import { saveSpecialtyAction, specialtyActiveAction } from "../actions";
import { Flash } from "@/components/Flash";
import { specialties } from "@/lib/doc";
import { requireUser } from "@/lib/session";

export const dynamic = "force-dynamic";

type Row = { nameEn: string; nameNl: string; nameFr: string; firstMinutes: number; followMinutes: number; firstCents: number; followCents: number };

export default async function SpecialtiesAdmin({ params, searchParams }: PageProps<"/[lang]/admin/specialties">) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  await requireUser(lang, ["OWNER"]);
  const sp = await searchParams;
  const d = await getDictionary(lang);
  const t = d.admin.sp;
  const rows = await specialties(true);
  const fields = (s?: Row, p = "") => (
    <div className="grid gap-3 sm:grid-cols-4">
      {(["nameEn", "nameNl", "nameFr"] as const).map((k) => <div key={k}><label className="label" htmlFor={`${p}${k}`}>{t[k]}</label><input id={`${p}${k}`} name={k} className="field" required minLength={2} maxLength={60} defaultValue={s?.[k]} /></div>)}
      <div><label className="label" htmlFor={`${p}fm`}>{t.firstMinutes}</label><input id={`${p}fm`} name="firstMinutes" type="number" min={10} max={90} step={5} className="field" required defaultValue={s?.firstMinutes ?? 30} /></div>
      <div><label className="label" htmlFor={`${p}om`}>{t.followMinutes}</label><input id={`${p}om`} name="followMinutes" type="number" min={5} max={90} step={5} className="field" required defaultValue={s?.followMinutes ?? 15} /></div>
      <div><label className="label" htmlFor={`${p}fp`}>{t.firstPrice}</label><input id={`${p}fp`} name="firstPrice" inputMode="decimal" className="field" required defaultValue={s ? (s.firstCents / 100).toFixed(2) : ""} /></div>
      <div><label className="label" htmlFor={`${p}op`}>{t.followPrice}</label><input id={`${p}op`} name="followPrice" inputMode="decimal" className="field" required defaultValue={s ? (s.followCents / 100).toFixed(2) : ""} /></div>
    </div>
  );
  return (
    <div>
      <h1 className="text-4xl md:text-5xl">{t.title}</h1>
      <Flash sp={sp} errors={d.admin.errors} ok={d.admin.done} />
      <ul className="mt-6 grid gap-3" data-testid="specialties-admin">
        {rows.map((s) => (
          <li key={s.id} className="card" data-testid="specialty-row" data-slug={s.slug} data-active={s.active ? "1" : "0"}>
            <form action={saveSpecialtyAction.bind(null, lang, s.id)} className="grid gap-3">{fields(s, `${s.slug}-`)}<button className="btn w-fit !min-h-[38px]" data-testid="specialty-save">{d.admin.save}</button></form>
            <form action={specialtyActiveAction.bind(null, lang, s.id, !s.active)} className="mt-2"><button className="btn btn-ghost !min-h-[34px] !px-3" data-testid="specialty-toggle">{s.active ? t.hide : t.show}</button></form>
          </li>
        ))}
      </ul>
      <h2 className="mt-8 text-2xl">{t.new}</h2>
      <form action={saveSpecialtyAction.bind(null, lang, null)} className="card mt-3 grid gap-3">{fields(undefined, "new-")}<button className="btn w-fit" data-testid="specialty-create">{t.new}</button></form>
    </div>
  );
}
