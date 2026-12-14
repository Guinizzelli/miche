import { describe, expect, it } from "vitest";
import { configuredAllowedOrigins, requestOriginIsTrusted } from "../origins";

describe("trusted request origins", () => {
  it("trusts the configured frontend and Vercel deployment aliases", () => {
    const env = {
      FRONTEND_URL: "https://miche-pink.vercel.app",
      VERCEL_URL: "miche-preview-123.vercel.app",
      VERCEL_PROJECT_PRODUCTION_URL: "miche.vercel.app",
      VERCEL_BRANCH_URL: "miche-git-main-miche.vercel.app",
      NODE_ENV: "production",
    } as NodeJS.ProcessEnv;

    expect(requestOriginIsTrusted("https://miche-pink.vercel.app", env)).toBe(true);
    expect(requestOriginIsTrusted("https://miche-preview-123.vercel.app", env)).toBe(true);
    expect(requestOriginIsTrusted("https://miche.vercel.app", env)).toBe(true);
    expect(requestOriginIsTrusted("https://miche-git-main-miche.vercel.app", env)).toBe(true);
    expect(requestOriginIsTrusted("https://unrelated.vercel.app", env)).toBe(false);
  });

  it("does not trust invalid Vercel host values", () => {
    const origins = configuredAllowedOrigins({
      FRONTEND_URL: "https://miche-pink.vercel.app",
      VERCEL_URL: "https://evil.example/path",
      VERCEL_PROJECT_PRODUCTION_URL: "javascript:alert(1)",
      VERCEL_BRANCH_URL: "http://insecure.example",
      NODE_ENV: "production",
    } as NodeJS.ProcessEnv);

    expect(origins).toEqual(new Set(["https://miche-pink.vercel.app"]));
  });
});
