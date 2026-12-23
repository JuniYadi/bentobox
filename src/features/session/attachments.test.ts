import { expect, test } from "bun:test";
import { appendAttachments, attachmentExtension, attachmentFilters, attachmentLabel, CODE_EXTENSIONS, DOCUMENT_EXTENSIONS, extractAttachedImages, hasClipboardAttachment, IMAGE_EXTENSIONS, isAcceptedAttachment, isImageAttachment, MAX_ATTACHMENT_BYTES, MAX_ATTACHMENTS, reviewAttachments } from "./attachments";

/** [ADR-0048.D1] */
test("[ADR-0048.D1] the picker accepts images, documents and code in one filter", () => {
  expect(attachmentFilters).toHaveLength(1);
  expect(attachmentFilters[0].name).toBe("Images, documents and code");
  expect(attachmentFilters[0].extensions).toEqual([...IMAGE_EXTENSIONS, ...DOCUMENT_EXTENSIONS, ...CODE_EXTENSIONS]);
  for (const extension of ["png", "jpeg", "heic", "pdf", "docx", "md", "csv", "xlsx", "pptx", "epub", "ts", "tsx", "js", "jsx", "mjs", "cjs", "json"]) expect(attachmentFilters[0].extensions).toContain(extension);
  for (const extension of ["zip", "tar", "gz", "exe", "sh", "lock", "so", "dylib", "png.", ".png", "webm"]) expect(attachmentFilters[0].extensions).not.toContain(extension);
  expect(attachmentFilters[0].extensions.every((extension) => /^[a-z0-9]+$/.test(extension))).toBe(true);
});

/** [ADR-0048.D1] */
test("[ADR-0048.D1] an extension is the lowercase text after the last dot of the base name", () => {
  expect(attachmentExtension("/a/b/spec.PDF")).toBe("pdf");
  expect(attachmentExtension("C:\\repo\\shot.png")).toBe("png");
  expect(attachmentExtension("README")).toBeNull();
  expect(attachmentExtension("/a/b/.gitignore")).toBeNull();
  expect(attachmentExtension("/a/b/archive.tar.gz")).toBe("gz");
  expect(isAcceptedAttachment("/repo/main.ts")).toBe(true);
  expect(isAcceptedAttachment("/repo/.gitignore")).toBe(false);
  expect(isAcceptedAttachment("/repo/bundle.zip")).toBe(false);
});

/** [ADR-0048.D1] */
test("[ADR-0048.D1] review enforces the allow-list, the file kind and the 10 MB cap", () => {
  const big = MAX_ATTACHMENT_BYTES + 1;
  const stats = [
    { path: "/repo/shot.png", size: 1024, file: true },
    { path: "/repo/exact.pdf", size: MAX_ATTACHMENT_BYTES, file: true },
    { path: "/repo/big.pdf", size: big, file: true },
    { path: "/repo/folder", size: null, file: false },
    { path: "/repo/notes.zip", size: 10, file: true },
    { path: "/repo/unreadable.txt", size: null, file: true },
  ];
  const review = reviewAttachments(["/repo/shot.png", "/repo/exact.pdf", "/repo/big.pdf", "/repo/folder", "/repo/notes.zip", "/repo/unreadable.txt", "/repo/absent.ts"], stats);
  expect(review.accepted).toEqual(["/repo/shot.png", "/repo/exact.pdf"]);
  expect(review.rejected).toEqual([
    { path: "/repo/big.pdf", reason: "larger than 10 MB" },
    { path: "/repo/folder", reason: "not a file" },
    { path: "/repo/notes.zip", reason: "not an image, document or code file" },
    { path: "/repo/unreadable.txt", reason: "could not be read" },
    { path: "/repo/absent.ts", reason: "could not be read" },
  ]);
  for (const item of review.rejected) expect(review.accepted).not.toContain(item.path);
});

/** [ADR-0048.D1] */
test("[ADR-0048.D1] review counts attached files toward the cap and skips duplicates quietly", () => {
  const stats = Array.from({ length: 12 }, (_, index) => ({ path: `/repo/f${index}.ts`, size: 1, file: true }));
  const paths = stats.map((stat) => stat.path);
  const full = reviewAttachments(paths, stats, ["/repo/kept.ts"]);
  expect(full.accepted).toEqual(paths.slice(0, MAX_ATTACHMENTS - 1));
  expect(full.rejected).toEqual(paths.slice(MAX_ATTACHMENTS - 1).map((path) => ({ path, reason: "over the 10-file limit" })));
  const duplicates = reviewAttachments(["/repo/a.ts", "/repo/a.ts", "/repo/b.ts"], [{ path: "/repo/a.ts", size: 1, file: true }, { path: "/repo/b.ts", size: 1, file: true }]);
  expect(duplicates).toEqual({ accepted: ["/repo/a.ts", "/repo/b.ts"], rejected: [] });
  expect(reviewAttachments(["/repo/a.ts"], [], ["/repo/a.ts"])).toEqual({ accepted: [], rejected: [] });
});

/** [ADR-0048.D2] */
test("[ADR-0048.D2] the chip label is the base name", () => {
  expect(attachmentLabel("/a/b/spec.pdf")).toBe("spec.pdf");
  expect(attachmentLabel("C:\\repo\\shot.png")).toBe("shot.png");
  expect(attachmentLabel("name.ts")).toBe("name.ts");
});

/** [ADR-0048.D2] */
test("[ADR-0048.D2] marker lines are appended once per path when the message is composed", () => {
  expect(appendAttachments("Fix this", ["/a/b.ts", "/a/c.ts"])).toBe("Fix this\n[attached: /a/b.ts]\n[attached: /a/c.ts]\n");
  expect(appendAttachments("Fix this\n[attached: /a/b.ts]\n", ["/a/b.ts", "/a/b.ts"])).toBe("Fix this\n[attached: /a/b.ts]\n");
  expect(appendAttachments("", ["/x y.png"])).toBe("[attached: /x y.png]\n");
  expect(appendAttachments("Fix this", [])).toBe("Fix this");
});

test("extractAttachedImages separates image attachment lines from prompt text", () => {
  expect(isImageAttachment("/repo/shot.png")).toBe(true);
  expect(isImageAttachment("/repo/spec.pdf")).toBe(false);
  expect(extractAttachedImages("Line 1\nLine 2\n[attached: /repo/shot.png]\n[attached: /repo/spec.pdf]\n")).toEqual({
    text: "Line 1\nLine 2\n[attached: /repo/spec.pdf]",
    images: ["/repo/shot.png"],
  });
});

test("hasClipboardAttachment detects files and images but ignores plain text", () => {
  expect(hasClipboardAttachment(null)).toBe(false);
  expect(hasClipboardAttachment({ files: [], types: ["text/plain"], items: [] } as unknown as DataTransfer)).toBe(false);
  expect(hasClipboardAttachment({ files: [], types: ["text/plain", "text/html"], items: [] } as unknown as DataTransfer)).toBe(false);
  expect(hasClipboardAttachment({ files: [{}], types: ["Files"], items: [] } as unknown as DataTransfer)).toBe(true);
  expect(hasClipboardAttachment({ files: [], types: ["Files", "text/plain"], items: [] } as unknown as DataTransfer)).toBe(true);
  expect(hasClipboardAttachment({ files: [], types: ["image/png"], items: [] } as unknown as DataTransfer)).toBe(true);
  expect(hasClipboardAttachment({ files: [], types: [], items: [{ kind: "file" }] } as unknown as DataTransfer)).toBe(true);
});
