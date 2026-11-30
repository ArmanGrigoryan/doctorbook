"use server";

import { redirect } from "next/navigation";
import { leaveWaitlist } from "@/lib/doc";
import { AppError } from "@/lib/svc";

export async function leaveAction(lang: string, token: string) {
  try {
    await leaveWaitlist(token);
  } catch (e) {
    if (e instanceof AppError) redirect(`/${lang}/waiting/${token}?err=${e.code}`);
    throw e;
  }
  redirect(`/${lang}/waiting/${token}?left=1`);
}
