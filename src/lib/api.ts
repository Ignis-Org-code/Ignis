// Stand-in for the backend. Every function here is async and returns the same
// shape the real endpoints should, so swapping in fetch() calls later is local to this file.
import type { Session } from "./app-context";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Demo-only values. Remove when the auth endpoints exist. */
export const DEMO = { unknownCompany: "nope", code: "481920" };

export async function lookupCompany(slug: string): Promise<{ slug: string; name: string } | null> {
  await wait(350);
  if (slug === DEMO.unknownCompany) return null;
  const name = slug
    .split("-")
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join(" ");
  return { slug, name };
}

export async function requestCode(_company: string, _email: string): Promise<void> {
  await wait(450);
}

export async function verifyCode(company: { slug: string; name: string }, email: string, code: string): Promise<Session | null> {
  await wait(400);
  if (code !== DEMO.code) return null;
  const local = email.split("@")[0] ?? "";
  const first = local.split(/[._-]/)[0] ?? local;
  return {
    company: company.slug,
    companyName: company.name,
    email,
    firstName: first.charAt(0).toUpperCase() + first.slice(1),
    isAdmin: true, // sample user sees the Company menu group
  };
}

export async function findCompaniesByEmail(_email: string): Promise<void> {
  await wait(450);
}
