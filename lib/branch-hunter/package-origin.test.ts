import { describe, expect, it } from "vitest"
import { bindExtensionOrigin, extensionOrigin } from "./package-origin"

const env = {
  VERCEL_ENV: "preview",
  VERCEL_URL: "branch-commerce-abc.vercel.app",
  VERCEL_BRANCH_URL: "branch-commerce-git-v2.vercel.app",
}

describe("extension deployment origin", () => {
  it("uses the exact preview or branch origin", () => {
    expect(extensionOrigin(env, "https://branch-commerce-git-v2.vercel.app/api/download")).toBe(
      "https://branch-commerce-git-v2.vercel.app",
    )
    expect(extensionOrigin(env, "https://branch-commerce-abc.vercel.app/api/download")).toBe(
      "https://branch-commerce-abc.vercel.app",
    )
  })
  it("never trusts an arbitrary request host or falls back to production in preview", () => {
    expect(extensionOrigin(env, "https://branchcommercehub.com/api/download")).toBe(
      "https://branch-commerce-abc.vercel.app",
    )
    expect(() => extensionOrigin({ VERCEL_ENV: "preview" }, "https://evil.test")).toThrow()
    expect(() =>
      extensionOrigin(
        { VERCEL_ENV: "preview", VERCEL_URL: "evil.test/@a.vercel.app" },
        "https://evil.test",
      ),
    ).toThrow()
  })
  it("keeps production separate and refuses unconfigured deployments", () => {
    expect(extensionOrigin({ VERCEL_ENV: "production" }, "https://evil.test")).toBe(
      "https://branchcommercehub.com",
    )
    expect(() => extensionOrigin({}, "http://localhost:3000")).toThrow()
  })
  it("rewrites all three files, with no wildcard host permissions for other Vercel apps", () => {
    const files: Record<string, Uint8Array> = Object.fromEntries(
      ["manifest.json", "src/background.js", "popup/popup.html"].map((file) => [
        `branch-hunter/${file}`,
        new TextEncoder().encode(
          "https://branchcommercehub.com/* https://branchcommercehub.com/dashboard",
        ),
      ]),
    )
    bindExtensionOrigin(files, "https://branch-commerce-abc.vercel.app")
    for (const value of Object.values(files)) {
      expect(new TextDecoder().decode(value)).not.toContain("branchcommercehub.com")
      expect(new TextDecoder().decode(value)).toContain("https://branch-commerce-abc.vercel.app/*")
    }
  })
})
