import { expect, it } from "vitest";
import { formatBytes } from "./format";

it("writes a size in the largest unit that keeps it at 1 or more", () => {
  expect(formatBytes(512)).toBe("512 B");
  expect(formatBytes(1536)).toBe("1.5 KB");
  expect(formatBytes(504_469_914)).toBe("481.1 MB");
  // Settings showed its backups as "71288.2 MB" and the free disk space as "720326.9 MB".
  expect(formatBytes(1_073_741_824)).toBe("1.0 GB");
  expect(formatBytes(74_750_887_526)).toBe("69.6 GB");
});
