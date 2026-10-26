/**
 * utils/upload/providers/localProvider.ts
 *
 * Writes files to /public/uploads/ on the local filesystem.
 * Next.js serves everything under /public/ statically, so files become
 * immediately accessible at the returned URL.
 */

import fs   from "fs";
import path from "path";
import { LOCAL_CONFIG }                  from "../storageConfig";
import { UploadableFile, UploadResult }  from "../types";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function ensureDir(dir: string): void {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function getPublicUrl(absolutePath: string): string {
  return absolutePath
    .replace(path.join(process.cwd(), "public"), "")
    .replace(/\\/g, "/"); // Windows path normalisation
}

// ---------------------------------------------------------------------------
// Upload
// ---------------------------------------------------------------------------

export async function localUpload(
  file: UploadableFile,
  filename: string,
  subPath: string          // e.g. "images/pmts"
): Promise<UploadResult> {
  const destDir     = path.join(LOCAL_CONFIG.baseDir, subPath);
  ensureDir(destDir);

  const absolutePath = path.join(destDir, filename);
  await fs.promises.writeFile(absolutePath, file.buffer);

  return {
    url:          getPublicUrl(absolutePath),
    absolutePath,
    filename,
    size:         file.size,
    mimetype:     file.mimetype,
    provider:     "local",
  };
}

// ---------------------------------------------------------------------------
// Delete
// ---------------------------------------------------------------------------

export async function localDelete(filePath: string): Promise<void> {
  // Accept either a public URL (/uploads/images/…) or absolute path
  const absolute = filePath.startsWith(process.cwd())
    ? filePath
    : path.join(process.cwd(), "public", filePath);

  try {
    await fs.promises.unlink(absolute);
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
    // File already gone – idempotent, not an error
  }
}
