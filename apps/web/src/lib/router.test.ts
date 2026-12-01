import { describe, expect, it } from "vitest";
import { href } from "./router";

describe("href", () => {
  it("builds a hash link with or without a leading slash", () => {
    expect(href("overview")).toBe("#/overview");
    expect(href("/reports/r-2711")).toBe("#/reports/r-2711");
  });
});
