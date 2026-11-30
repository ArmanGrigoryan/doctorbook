"use server";

import { redirect } from "next/navigation";
import { createAppointment, joinWaitlist } from "@/lib/doc";
import { AppError } from "@/lib/svc";

export type BookState = { error?: string; values?: { reason: string; name: string; email: string; phone: string; flags: string[] } } | null;

function read(fd: FormData) {
  const s = (k: string) => String(fd.get(k) ?? "").trim();
  return { specialtyId: s("specialty"), kind: s("kind"), day: s("day"), startMin: s("startMin"), reason: s("reason"), name: s("name"), email: s("email"), phone: s("phone"), website: String(fd.get("website") ?? ""), redFlags: fd.getAll("flag").map(String) };
}
const keep = (i: ReturnType<typeof read>) => ({ reason: i.reason, name: i.name, email: i.email, phone: i.phone, flags: i.redFlags }); // keep what was typed

export async function bookAction(lang: string, _p: BookState, fd: FormData): Promise<BookState> {
  const i = read(fd);
  let token = "";
  try {
    token = (await createAppointment(i)).token;
  } catch (e) {
    if (e instanceof AppError) return { error: e.code, values: keep(i) };
    throw e;
  }
  redirect(`/${lang}/appointment/${token}?new=1`);
}
export async function waitAction(lang: string, _p: BookState, fd: FormData): Promise<BookState> {
  const i = read(fd);
  let token = "";
  try {
    token = (await joinWaitlist(i)).token;
  } catch (e) {
    if (e instanceof AppError) return { error: e.code, values: keep(i) };
    throw e;
  }
  redirect(`/${lang}/waiting/${token}?new=1`);
}
