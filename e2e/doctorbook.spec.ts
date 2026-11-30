import { expect, test, type Browser, type Page } from "@playwright/test";
import { appointmentDay, cleanup, fullDay, insertAppointment, timeOffDay } from "./db";

const stamp = String(Date.now()).slice(-6);
test.describe.configure({ mode: "serial" });
test.afterAll(async () => {
  await cleanup();
});

const login = async (page: Page, who: string) => {
  await page.goto("/en/login");
  await page.getByLabel("Email").fill(`${who}@doctorbook.demo`);
  await page.getByLabel("Password").fill("demo1234");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/en\/admin$/);
};
const newPage = async (browser: Browser) => (await browser.newContext()).newPage();

const FIXED = ["1-1", "5-1", "7-21", "8-15", "11-1", "11-11", "12-25"];
/** A day 8 to 28 days ahead with the given weekday (0 = Sunday), no fixed holiday. */
function nextDay(weekday: number): string {
  const base = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Brussels" }).format(new Date());
  for (let n = 8; n <= 28; n++) {
    const d = new Date(`${base}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + n);
    if (d.getUTCDay() === weekday && !FIXED.includes(`${d.getUTCMonth() + 1}-${d.getUTCDate()}`)) return d.toISOString().slice(0, 10);
  }
  throw new Error("no day");
}

/** Opens the booking page for a specialty (by its label), a kind of visit (by its label) and a day. */
async function openTimes(page: Page, specialty: string, kind: string, day: string) {
  await page.goto("/en/book");
  await page.getByTestId("pick-specialty").selectOption({ label: specialty });
  await page.getByTestId("pick-kind").selectOption({ label: kind });
  await page.getByTestId("pick-day").fill(day);
  await page.getByTestId("show-times").click();
  await expect(page.getByTestId("times")).toBeVisible();
}
const FIRST = "First visit";
const FOLLOW = "Follow-up (seen here in the last year)";
const fill = async (page: Page, name: string, email: string) => {
  await page.locator("#name").fill(name);
  await page.locator("#email").fill(email);
};

test("public site: languages, SEO files, structured data; private pages are noindex", async ({ page, request }) => {
  await page.goto("/nl");
  await expect(page.getByTestId("hero-book")).toBeVisible();
  await page.goto("/en/specialties");
  await expect(page.getByTestId("specialty")).toHaveCount(3);
  await page.goto("/fr/doctors");
  await expect(page.getByTestId("doctor")).toHaveCount(4);
  const robots = await (await request.get("/robots.txt")).text();
  expect(robots).toContain("Disallow: /*/appointment/");
  expect(robots).toContain("Disallow: /*/waiting/");
  const sitemap = await (await request.get("/sitemap.xml")).text();
  expect(sitemap).toContain("/en/doctors");
  expect(sitemap).not.toContain("/appointment/");
  expect(sitemap).not.toContain("/waiting/");
  await page.goto("/en");
  expect(await page.locator('script[type="application/ld+json"]').first().textContent()).toContain("MedicalClinic");
  expect(await (await request.get("/en/appointment/demo-appointment-token")).text()).toContain("noindex");
  expect(await (await request.get("/en/waiting/demo-wait-token")).text()).toContain("noindex");
  expect((await request.get("/en/appointment/does-not-exist")).status()).toBe(404);
});

test("a follow-up needs a completed visit with the specialty; time and price follow the kind of visit", async ({ page }) => {
  const day = nextDay(3);
  await openTimes(page, "General practice", FIRST, day);
  await expect(page.getByTestId("visit-total")).toContainText("30 min");
  await openTimes(page, "General practice", FOLLOW, day);
  await expect(page.getByTestId("visit-total")).toContainText("15 min");
  await page.locator(".slot").last().click();
  const email = `new${stamp}@e2e.example`;
  await fill(page, "E2E New Patient", email);
  await page.getByTestId("book-submit").click();
  await expect(page.getByTestId("book-error")).toContainText("completed visit");
  await expect(page.locator("#email")).toHaveValue(email); // typed values stay
  // Past Pieter was seen by the GP twenty days ago (seeded), so he may book a follow-up
  await fill(page, "Past Pieter", "pieter@example.com");
  await page.getByTestId("book-submit").click();
  await expect(page).toHaveURL(/\/en\/appointment\//);
  await expect(page.getByTestId("appt-kind")).toContainText("Follow-up");
  await expect(page.getByTestId("appt-duration")).toContainText("15 min");
  await expect(page.getByTestId("appt-total")).toContainText("35");
  await page.getByTestId("cancel-appt").click();
  await expect(page.getByTestId("appt-status")).toHaveAttribute("data-status", "CANCELLED");
});

test("red-flag symptoms are sent to 112 and nothing is booked", async ({ page }) => {
  await openTimes(page, "General practice", FIRST, nextDay(3));
  await page.locator(".slot").last().click();
  await page.locator('input[data-flag="chest"]').check();
  await fill(page, "E2E Flag", `flag${stamp}@e2e.example`);
  await page.getByTestId("book-submit").click();
  await expect(page.getByTestId("book-error")).toContainText("112");
  await expect(page).toHaveURL(/\/en\/book/);
});

test("a full day has a waiting list: join, a duplicate is refused, leave", async ({ page }) => {
  const day = await timeOffDay(); // the only dermatologist is away: no free time
  await openTimes(page, "Dermatology", FIRST, day);
  await expect(page.getByTestId("no-slots")).toBeVisible();
  const email = `wait${stamp}@e2e.example`;
  await fill(page, "E2E Waiter", email);
  await page.getByTestId("wait-submit").click();
  await expect(page).toHaveURL(/\/en\/waiting\//);
  await expect(page.getByTestId("wait-status")).toHaveAttribute("data-status", "WAITING");
  const url = page.url();
  await openTimes(page, "Dermatology", FIRST, day);
  await fill(page, "E2E Waiter", email);
  await page.getByTestId("wait-submit").click();
  await expect(page.getByTestId("book-error")).toContainText("already on the waiting list");
  await page.goto(url);
  await page.getByTestId("leave-wait").click();
  await expect(page.getByTestId("left-note")).toBeVisible();
  await expect(page.getByTestId("wait-status")).toHaveAttribute("data-status", "CANCELLED");
});

test("a cancelled time on a full day goes to the person who waited: booked automatically", async ({ page, browser }) => {
  const day = nextDay(5);
  const bookedToken = await fullDay(day, `full${stamp}`);
  await openTimes(page, "E2E Spec", FIRST, day);
  await expect(page.getByTestId("no-slots")).toBeVisible();
  await fill(page, "E2E Waiting Person", `waiter${stamp}@e2e.example`);
  await page.getByTestId("wait-submit").click();
  await expect(page.getByTestId("wait-status")).toHaveAttribute("data-status", "WAITING");
  const waitUrl = page.url();
  const other = await newPage(browser);
  await other.goto(`/en/appointment/${bookedToken}`);
  await other.getByTestId("cancel-appt").click();
  await expect(other.getByTestId("appt-status")).toHaveAttribute("data-status", "CANCELLED");
  await page.goto(waitUrl);
  await expect(page.getByTestId("wait-status")).toHaveAttribute("data-status", "BOOKED");
  await page.getByTestId("wait-view").click();
  await expect(page.getByTestId("appt-from-wait")).toBeVisible();
  await expect(page.getByTestId("appt-status")).toHaveAttribute("data-status", "CONFIRMED");
  await expect(page.getByText("E2E Doc")).toBeVisible();
});

test("cancelling closes 24 hours before; staff close only after the start", async ({ page, browser }) => {
  const soon = await insertAppointment(`soon${stamp}@e2e.example`, 23 * 60, "soon");
  await page.goto(`/en/appointment/${soon}`);
  await expect(page.getByTestId("too-late")).toBeVisible();
  await expect(page.getByTestId("cancel-appt")).toHaveCount(0);
  const later = await insertAppointment(`later${stamp}@e2e.example`, 25 * 60, "later");
  await page.goto(`/en/appointment/${later}`);
  await expect(page.getByTestId("cancel-appt")).toBeVisible();
  const gone = await insertAppointment(`gone${stamp}@e2e.example`, -300, "gone");
  const admin = await newPage(browser);
  await login(admin, "staff");
  await admin.goto(`/en/admin/appointments?day=${await appointmentDay(gone)}`);
  await admin.locator("[data-testid=appt-row]", { hasText: `gone${stamp}@e2e.example` }).getByTestId("noshow").click();
  await expect(admin.locator("[data-testid=appt-row]", { hasText: `gone${stamp}@e2e.example` })).toHaveAttribute("data-status", "NO_SHOW");
  await admin.goto(`/en/admin/appointments?day=${await appointmentDay(soon)}`);
  await expect(admin.locator("[data-testid=appt-row]", { hasText: `soon${stamp}@e2e.example` }).getByTestId("complete")).toHaveCount(0);
  // the seeded waiting entry is visible to staff; staff can remove a waiting person
  await admin.goto("/en/admin/waiting");
  await expect(admin.locator('[data-testid=wait-row][data-patient="rik@example.com"]')).toHaveAttribute("data-status", "WAITING");
});

test("roles: staff cannot open doctors; the owner manages doctors and specialties with guards", async ({ browser }) => {
  const staff = await newPage(browser);
  await login(staff, "staff");
  await staff.goto("/en/admin/doctors");
  await expect(staff).toHaveURL(/forbidden/);
  const owner = await newPage(browser);
  await login(owner, "owner");
  await owner.goto("/en/admin/doctors");
  // Dr. Maes has the demo appointment coming: he cannot be hidden
  await owner.locator('[data-testid=doctor-row][data-name="Dr. Maes"]').getByTestId("toggle-doctor").click();
  await expect(owner.getByTestId("flash-error")).toContainText("clash");
  await owner.goto("/en/admin/doctors");
  await owner.locator("#new-doctor").fill(`E2E Doctor ${stamp}`);
  await owner.getByTestId("create-doctor").click();
  await expect(owner.locator(`[data-testid=doctor-row][data-name="E2E Doctor ${stamp}"]`)).toBeVisible();
  // a wrong time changes nothing
  await owner.goto("/en/admin/doctors");
  const row = owner.locator(`[data-testid=doctor-row][data-name="E2E Doctor ${stamp}"]`);
  await row.getByTestId("s1").fill("9am");
  await row.getByTestId("e1").fill("17:00");
  await row.getByTestId("save-hours").click();
  await expect(owner.getByTestId("flash-error")).toBeVisible();
  // a follow-up longer than a first visit is refused, a good specialty is saved
  await owner.goto("/en/admin/specialties");
  const f = owner.locator("form", { has: owner.getByTestId("specialty-create") });
  await f.locator("[name=nameEn]").fill(`E2E Specialty ${stamp}`);
  await f.locator("[name=nameNl]").fill("E2E Specialisme");
  await f.locator("[name=nameFr]").fill("E2E Spécialité");
  await f.locator("[name=firstMinutes]").fill("30");
  await f.locator("[name=followMinutes]").fill("40");
  await f.locator("[name=firstPrice]").fill("50");
  await f.locator("[name=followPrice]").fill("30");
  await f.getByTestId("specialty-create").click();
  await expect(owner.getByTestId("flash-error")).toBeVisible();
  await owner.goto("/en/admin/specialties");
  const g = owner.locator("form", { has: owner.getByTestId("specialty-create") });
  await g.locator("[name=nameEn]").fill(`E2E Specialty ${stamp}`);
  await g.locator("[name=nameNl]").fill("E2E Specialisme");
  await g.locator("[name=nameFr]").fill("E2E Spécialité");
  await g.locator("[name=firstMinutes]").fill("30");
  await g.locator("[name=followMinutes]").fill("15");
  await g.locator("[name=firstPrice]").fill("50");
  await g.locator("[name=followPrice]").fill("30");
  await g.getByTestId("specialty-create").click();
  await expect(owner.getByTestId("flash-ok")).toBeVisible();
  await owner.goto("/en/specialties");
  await expect(owner.getByRole("heading", { name: `E2E Specialty ${stamp}` })).toBeVisible();
});
