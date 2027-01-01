import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { issueSignedToken } = vi.hoisted(() => ({ issueSignedToken: vi.fn() }));
vi.mock("@vercel/blob", async (original) => ({
  ...(await original<typeof import("@vercel/blob")>()),
  issueSignedToken,
}));

import { authoriseUpload } from "@/lib/storage";

const pathname = "workshops/w1/a/slides.pdf";
const body = {
  type: "blob.generate-presigned-url",
  payload: { pathname, clientPayload: null, multipart: false },
};
const ask = (content: object, file: { contentType: string; maximumBytes: number } | null) =>
  authoriseUpload(
    new Request("https://example.com/upload", { method: "POST" }),
    content,
    async () => file
  );

describe("permission to upload a file", () => {
  beforeEach(() => {
    vi.stubEnv("BLOB_READ_WRITE_TOKEN", "vercel_blob_rw_store_secret");
    // Vercel doesn't supply this when a store is connected.
    vi.stubEnv("BLOB_WEBHOOK_PUBLIC_KEY", "");
    issueSignedToken.mockReset().mockImplementation(async ({ validUntil }) => ({
      delegationToken: `${Buffer.from(JSON.stringify({ storeId: "store", pathname, operations: ["put"], validUntil })).toString("base64url")}.signature`,
      clientSigningToken: "signing",
      validUntil,
    }));
  });
  afterEach(() => vi.unstubAllEnvs());

  it("is given with only the settings Vercel supplies", async () => {
    await expect(
      ask(body, { contentType: "application/pdf", maximumBytes: 1000 })
    ).resolves.toMatchObject({ type: body.type, presignedUrlPayload: expect.anything() });
    expect(issueSignedToken).toHaveBeenCalledWith(
      expect.objectContaining({
        pathname,
        operations: ["put"],
        allowedContentTypes: ["application/pdf"],
        maximumSizeInBytes: 1000,
      })
    );
  });

  it("is refused for a file the site isn't expecting", async () => {
    await expect(ask(body, null)).rejects.toThrow("NOT_FOUND");
    expect(issueSignedToken).not.toHaveBeenCalled();
  });

  it("never accepts an upload-finished message", async () => {
    await expect(
      ask({ type: "blob.upload-completed", payload: { blob: { pathname } } }, null)
    ).rejects.toThrow();
  });
});
