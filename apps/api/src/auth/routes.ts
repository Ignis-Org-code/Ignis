import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { companies, users } from "../db/schema.js";
import { hashPassword, verifyPassword } from "./password.js";
import { bindUser } from "../logging.js";
import { createSessionToken, readSessionToken, SESSION_COOKIE, SESSION_TTL_S } from "./session.js";

export type AuthConfig = { sessionSecret: string; secureCookies: boolean };

export type Lang = "en" | "pt";
export type AuthUser = {
  id: string;
  companyId: string;
  email: string;
  name: string | null;
  isAdmin: boolean;
  nativeLang: Lang;
  targetLang: Lang;
};

declare module "fastify" {
  interface FastifyRequest {
    user: AuthUser | null;
  }
  interface FastifyInstance {
    /** preHandler for protected routes: answers 401 when there is no valid session. */
    requireAuth: (req: FastifyRequest, reply: FastifyReply) => Promise<void>;
  }
}

const email = z.string().trim().toLowerCase().pipe(z.email());
const password = z.string().min(8, "must be at least 8 characters").max(200);

const signupBody = z.object({ email, password, name: z.string().trim().min(1).max(120).optional() });
const loginBody = z.object({ email, password: z.string().min(1).max(200) });

// Compared against when the email is unknown, so "no such user" costs the same as "wrong password".
const dummyHash = hashPassword("not-a-real-password");

const patchBody = z
  .object({
    name: z.string().trim().min(1).max(120).nullable(),
    nativeLang: z.enum(["en", "pt"]),
    targetLang: z.enum(["en", "pt"]),
  })
  .partial()
  .strict()
  .refine((b) => Object.keys(b).length > 0, "at least one field is required");

export const toAuthUser = (u: AuthUser & { passwordHash?: unknown }): AuthUser => ({
  id: u.id,
  companyId: u.companyId,
  email: u.email,
  name: u.name,
  isAdmin: u.isAdmin,
  nativeLang: u.nativeLang,
  targetLang: u.targetLang,
});
const publicUser = (u: AuthUser) => ({
  id: u.id,
  email: u.email,
  name: u.name,
  isAdmin: u.isAdmin,
  nativeLang: u.nativeLang,
  targetLang: u.targetLang,
});

export function registerAuth(app: FastifyInstance, cfg: AuthConfig) {
  app.decorateRequest("user", null);

  const setSession = (reply: FastifyReply, userId: string) =>
    reply.setCookie(SESSION_COOKIE, createSessionToken(userId, cfg.sessionSecret), {
      httpOnly: true,
      sameSite: "lax",
      secure: cfg.secureCookies,
      path: "/",
      maxAge: SESSION_TTL_S,
    });

  // Resolve the session on every request; routes decide whether they need it.
  app.addHook("onRequest", async (req, reply) => {
    const uid = readSessionToken(req.cookies[SESSION_COOKIE], cfg.sessionSecret);
    if (!uid) return;
    const [row] = await app.db.select().from(users).where(eq(users.id, uid));
    if (row) {
      req.user = toAuthUser(row);
      bindUser(req, reply, row.id);
    }
  });

  app.decorate("requireAuth", async (req: FastifyRequest, reply: FastifyReply) => {
    if (!req.user) return reply.code(401).send({ error: "unauthorized" });
  });

  app.post("/auth/signup", async (req, reply) => {
    const body = signupBody.safeParse(req.body);
    if (!body.success)
      return reply.code(400).send({ error: "invalid_body", issues: body.error.issues.map((i) => i.path.join(".") + ": " + i.message) });
    const { email: addr, password: pw, name } = body.data;

    const [taken] = await app.db.select({ id: users.id }).from(users).where(eq(users.email, addr));
    if (taken) {
      req.log.info({ event: "auth.signup_rejected", reason: "email_in_use" }, "signup rejected");
      return reply.code(409).send({ error: "email_in_use" });
    }

    const passwordHash = await hashPassword(pw);
    // Each signup gets its own workspace (RF-01); the first user of it is its admin.
    const user = await app.db.transaction(async (tx) => {
      const [company] = await tx
        .insert(companies)
        .values({ slug: `ws-${crypto.randomUUID().slice(0, 8)}`, name: name ? `Espaço de ${name}` : addr })
        .returning();
      const [u] = await tx
        .insert(users)
        .values({ companyId: company!.id, email: addr, name: name ?? null, passwordHash, isAdmin: true })
        .returning();
      return u!;
    });

    setSession(reply, user.id);
    bindUser(req, reply, user.id);
    req.log.info({ event: "auth.signup", companyId: user.companyId }, "user signed up");
    return reply.code(201).send({ user: publicUser(toAuthUser(user)) });
  });

  app.post("/auth/login", async (req, reply) => {
    const body = loginBody.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "invalid_body" });

    const [row] = await app.db.select().from(users).where(eq(users.email, body.data.email));
    const ok = await verifyPassword(body.data.password, row?.passwordHash ?? (await dummyHash));
    if (!row || !row.passwordHash || !ok) {
      // No email in the log: it is personal data, and "unknown user" vs "wrong password" stays hidden.
      req.log.warn({ event: "auth.login_failed" }, "login failed");
      return reply.code(401).send({ error: "invalid_credentials" });
    }

    setSession(reply, row.id);
    bindUser(req, reply, row.id);
    req.log.info({ event: "auth.login" }, "user logged in");
    return { user: publicUser(toAuthUser(row)) };
  });

  app.post("/auth/logout", async (_req, reply) => {
    reply.clearCookie(SESSION_COOKIE, { path: "/" });
    return reply.code(204).send();
  });

  app.get("/auth/me", { preHandler: app.requireAuth }, async (req) => ({ user: publicUser(req.user!) }));

  /** Profile and language preferences (RF-01, D-08). Only the fields sent are changed. */
  app.patch("/auth/me", { preHandler: app.requireAuth }, async (req, reply) => {
    const body = patchBody.safeParse(req.body);
    if (!body.success)
      return reply.code(400).send({ error: "invalid_body", issues: body.error.issues.map((i) => i.path.join(".") + ": " + i.message) });
    req.log.info({ event: "auth.profile_updated", fields: Object.keys(body.data) }, "profile updated");
    const [row] = await app.db.update(users).set(body.data).where(eq(users.id, req.user!.id)).returning();
    return { user: publicUser(toAuthUser(row!)) };
  });
}
