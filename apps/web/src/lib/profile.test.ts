import { afterEach, describe, expect, it, vi } from "vitest";
import { updateMe, type Me } from "./api";
import { ApiError } from "./http";
import { errorsFromIssues, formFromSession, profilePatch, sessionFromMe, validateProfile } from "./profile";

afterEach(() => vi.unstubAllGlobals());

const me: Me = { id: "u1", email: "ana@acme.com", name: "Ana Souza", isAdmin: false, nativeLang: "pt", targetLang: "en" };

describe("profile form (#70)", () => {
  it("builds the session from the server's answer", () => {
    expect(sessionFromMe(me)).toEqual({
      email: "ana@acme.com",
      firstName: "Ana",
      isAdmin: false,
      name: "Ana Souza",
      nativeLang: "pt",
      targetLang: "en",
    });
    expect(sessionFromMe({ ...me, name: null }).firstName).toBe("ana");
  });

  it("fills the form from a session stored before the languages existed", () => {
    expect(formFromSession({ email: "a@b.c", firstName: "a", isAdmin: false })).toEqual({ name: "", nativeLang: "pt", targetLang: "en" });
  });

  it("accepts a normal form and an empty name", () => {
    expect(validateProfile({ name: "Ana", nativeLang: "pt", targetLang: "en" })).toEqual({});
    expect(validateProfile({ name: "   ", nativeLang: "en", targetLang: "en" })).toEqual({});
  });

  it("flags a name over 120 characters on the name field", () => {
    expect(validateProfile({ name: "a".repeat(121), nativeLang: "pt", targetLang: "en" })).toEqual({ name: "profileNameTooLong" });
  });

  it("sends only what changed, and an emptied name as null", () => {
    const before = { name: "Ana", nativeLang: "pt" as const, targetLang: "en" as const };
    expect(profilePatch(before, before)).toEqual({});
    expect(profilePatch({ ...before, targetLang: "pt" }, before)).toEqual({ targetLang: "pt" });
    expect(profilePatch({ ...before, name: "  " }, before)).toEqual({ name: null });
    expect(profilePatch({ name: " Ana Souza ", nativeLang: "en", targetLang: "en" }, before)).toEqual({
      name: "Ana Souza",
      nativeLang: "en",
    });
  });

  it("puts the server's validation issues on the matching fields", () => {
    expect(errorsFromIssues(["name: Too big", "targetLang: Invalid option", ": at least one field is required"])).toEqual({
      name: "profileInvalid",
      targetLang: "profileInvalid",
    });
  });

  it("saves with PATCH /auth/me and keeps the issues of a 400", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ user: { ...me, targetLang: "pt" } })));
    vi.stubGlobal("fetch", fetchMock);
    expect((await updateMe({ targetLang: "pt" })).targetLang).toBe("pt");
    expect(fetchMock).toHaveBeenCalledWith("/api/auth/me", expect.objectContaining({ method: "PATCH", body: '{"targetLang":"pt"}' }));

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: "invalid_body", issues: ["name: Too big"] }), { status: 400 })),
    );
    const err = await updateMe({ name: "x" }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).issues).toEqual(["name: Too big"]);
  });
});
