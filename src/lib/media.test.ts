import { describe, expect, it } from "vitest";
import {
  formatMediaSize,
  fromInspectedMedia,
  MAX_IMAGE_BYTES,
  readBrowserFileAsMedia,
  toPromptMediaAttachment,
} from "./media";

describe("media attachment helpers", () => {
  it("formats byte sizes cleanly", () => {
    expect(formatMediaSize(512)).toBe("512 B");
    expect(formatMediaSize(4096)).toBe("4 KB");
    expect(formatMediaSize(2.5 * 1024 * 1024)).toBe("2.5 MB");
  });

  it("converts inspected local files without duplicating base64 in PromptMediaAttachment", () => {
    const item = fromInspectedMedia({
      kind: "image",
      name: "mockup.png",
      path: "C:\\Users\\Daniel\\mockup.png",
      mimeType: "image/png",
      sizeBytes: 12000,
      previewBase64: "iVBORw0KGgo=",
    });

    expect(item.previewUrl).toBe("data:image/png;base64,iVBORw0KGgo=");
    expect(toPromptMediaAttachment(item)).toEqual({
      name: "mockup.png",
      mimeType: "image/png",
      path: "C:\\Users\\Daniel\\mockup.png",
      dataBase64: null,
    });
  });

  it("reads pasted clipboard image as base64 and rejects oversized images", async () => {
    const smallFile = new File(["hello"], "screenshot.png", { type: "image/png" });
    const item = await readBrowserFileAsMedia(smallFile);
    expect(item.kind).toBe("image");
    expect(item.name).toBe("screenshot.png");
    expect(item.path).toBeNull();
    expect(item.dataBase64).toBeTruthy();
    expect(item.previewUrl).toContain("data:image/png;base64,");
    expect(toPromptMediaAttachment(item).dataBase64).toBe(item.dataBase64);

    const hugeFile = new File([new Uint8Array(16)], "huge.png", { type: "image/png" });
    Object.defineProperty(hugeFile, "size", { value: MAX_IMAGE_BYTES + 1 });
    await expect(readBrowserFileAsMedia(hugeFile)).rejects.toThrow(/10 MB/);
  });
});
