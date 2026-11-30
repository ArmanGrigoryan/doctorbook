import type { Role } from "@/lib/session";

/** The one project-specific file of the shell: brand, public navigation and the admin menu per role. */
export const brand = { name: "Zonnebloem", initial: "Z", tagline: "Medical centre · Ghent" };

export const publicNav: { path: string; key: string }[] = [
  { path: "/specialties", key: "specialties" },
  { path: "/doctors", key: "doctors" },
  { path: "/book", key: "book" },
  { path: "/contact", key: "contact" },
];

export function adminItems(role: Role): [string, string][] {
  const base: [string, string][] = [["", "dashboard"], ["/appointments", "appts"], ["/waiting", "wait"], ["/messages", "messages"]];
  if (role === "OWNER") return [...base, ["/doctors", "doctors"], ["/specialties", "specialties"], ["/activity", "activity"]];
  return base;
}
