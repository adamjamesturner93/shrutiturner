import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { readAppLoginCode } from "@/lib/app-login/code";
import { isHoldingAllowedPathname } from "@/lib/site-stage";

describe("app login link", () => {
  it("reads a six-digit code", () => {
    expect(readAppLoginCode("#code=012345")).toBe("012345");
  });

  it.each([
    "",
    "#",
    "#code=",
    "#code=12345",
    "#code=1234567",
    "#code=12a456",
    "#code=abcdef",
    "#code=123456&next=/",
    "#code=123456\n",
    "#other=123456",
    "?code=123456",
    "#code=١٢٣٤٥٦",
  ])("ignores %j", (hash) => {
    expect(readAppLoginCode(hash)).toBeNull();
  });

  it("stays open while the site is holding", () => {
    expect(isHoldingAllowedPathname("/app/login")).toBe(true);
    expect(isHoldingAllowedPathname("/app")).toBe(false);
  });

  it("lets Android open the preview app", () => {
    expect(JSON.parse(readFileSync("public/.well-known/assetlinks.json", "utf8"))).toEqual([
      {
        relation: ["delegate_permission/common.handle_all_urls"],
        target: {
          namespace: "android_app",
          package_name: "uk.co.shrutiturner.app.preview",
          sha256_cert_fingerprints: [
            "1D:17:FD:D7:B7:61:43:D8:2B:F3:F3:AD:DB:03:D7:3F:1F:3B:B2:EF:23:42:DF:11:E9:17:F1:39:31:EA:1B:09",
          ],
        },
      },
    ]);
  });
});
