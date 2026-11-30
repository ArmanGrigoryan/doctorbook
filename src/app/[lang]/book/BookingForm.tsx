"use client";

import { useActionState } from "react";
import { bookAction, waitAction, type BookState } from "./actions";

type D = Record<string, string>;
const fmt = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

/** Free times as radio buttons (or, for a full day, only the waiting-list button), the red-flag check and the patient's details. The server re-checks everything and keeps typed values on an error. */
export function BookingForm({ lang, specialtyId, kind, day, slots, t, flags, errors }: { lang: string; specialtyId: string; kind: string; day: string; slots: number[] | null; t: D; flags: D; errors: D }) {
  const waiting = slots === null;
  const [state, action, pending] = useActionState<BookState, FormData>((waiting ? waitAction : bookAction).bind(null, lang), null);
  const msg = state?.error ? (errors[state.error] ?? errors.generic) : null;
  const v = state?.values;
  return (
    <form action={action} className="mt-4 grid gap-5">
      <input type="hidden" name="specialty" value={specialtyId} />
      <input type="hidden" name="kind" value={kind} />
      <input type="hidden" name="day" value={day} />
      {slots && (
        <fieldset>
          <legend className="sr-only">{t.times.replace("{day}", day)}</legend>
          <div className="flex flex-wrap gap-2" data-testid="slots">
            {slots.map((m, i) => <label key={m} className="contents"><input type="radio" name="startMin" value={m} className="slot-input sr-only" required defaultChecked={i === 0} data-testid="slot" /><span className="slot">{fmt(m)}</span></label>)}
          </div>
        </fieldset>
      )}
      <fieldset className="grid gap-2">
        <legend className="font-bold">{t.redTitle}</legend>
        {Object.entries(flags).map(([k, label]) => <label key={k} className="check-row"><input type="checkbox" name="flag" value={k} defaultChecked={v?.flags.includes(k)} data-flag={k} /><span>{label}</span></label>)}
      </fieldset>
      <h3 className="text-xl">{t.details}</h3>
      <div className="grid gap-4 sm:grid-cols-3">
        <div><label className="label" htmlFor="name">{t.name}</label><input id="name" name="name" autoComplete="name" className="field" required minLength={2} maxLength={80} defaultValue={v?.name} /></div>
        <div><label className="label" htmlFor="email">{t.email}</label><input id="email" name="email" type="email" autoComplete="email" className="field" required maxLength={120} defaultValue={v?.email} /></div>
        <div><label className="label" htmlFor="phone">{t.phone}</label><input id="phone" name="phone" type="tel" autoComplete="tel" className="field" maxLength={20} defaultValue={v?.phone} /></div>
        {!waiting && <div className="sm:col-span-3"><label className="label" htmlFor="reason">{t.reason}</label><input id="reason" name="reason" className="field" maxLength={200} defaultValue={v?.reason} /></div>}
      </div>
      <div className="hp" aria-hidden><label htmlFor="website">{t.hp}</label><input id="website" name="website" tabIndex={-1} autoComplete="off" /></div>
      {msg && <p className="err" role="alert" data-testid="book-error">{msg}</p>}
      <button className="btn w-fit" disabled={pending} data-testid={waiting ? "wait-submit" : "book-submit"}>{waiting ? (pending ? t.joining : t.join) : pending ? t.submitting : t.submit}</button>
    </form>
  );
}
