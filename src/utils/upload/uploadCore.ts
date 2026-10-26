/**
 * utils/upload/uploadCore.ts
 *
 * Central upload engine.
 *
 * Responsibilities:
 *  1. Validate file type and size (shared rules, provider-agnostic)
 *  2. Build a unique, sanitised filename
 *  3. Route to the correct storage provider based on ACTIVE_PROVIDER
 *  4. Return a uniform UploadResult regardless of provider
 *
 * ─── Adding a new provider ───────────────────────────────────────────────────
 *  1. Add its identifier to StorageProvider in storageConfig.ts
 *  2. Create  utils/upload/providers/myProvider.ts  exporting myUpload()
 *  3. Add a case to the switch in persistFile() below
 *  4. Set STORAGE_PROVIDER=my in .env
 * ─────────────────────────────────────────────────────────────────────────────
 */

import path                            from "path";
import { randomUUID }                  from "node:crypto";
import { ACTIVE_PROVIDER, FILE_RULES } from "./storageConfig";
import { localUpload }                 from "./providers/localProvider";
import { s3Upload }                    from "./providers/s3Provider";
import { mediaHostUpload }             from "./providers/mediaHostProvider";
import type {
  UploadableFile,
  FileCategory,
  UploadOptions,
  UploadResult,
} from "./types";

const ORIENTABLE_MIME = new Set(["image/jpeg", "image/png", "image/webp"]);

// Re-export types + config so callers only need to import from uploadCore or index
export type { UploadableFile, FileCategory, UploadOptions, UploadResult };
export { FILE_RULES, ACTIVE_PROVIDER };

// ---------------------------------------------------------------------------
// Filename helpers
// ---------------------------------------------------------------------------

/**
 * Strip characters that are unsafe in filenames or URLs.
 */
export function sanitiseFilename(name: string): string {
  return name
    .replace(/[/\\?%*:|"<>]/g, "")
    .replace(/\s+/g, "_")
    .replace(/\.{2,}/g, ".")
    .trim();
}

/**
 * Generate a collision-resistant filename:  {base}_{timestamp}_{uuid8}.{ext}
 */
function buildUniqueFilename(originalName: string): string {
  const ext  = path.extname(originalName).toLowerCase();
  const base = sanitiseFilename(path.basename(originalName, ext));
  const ts   = Date.now();
  const uid  = randomUUID().replace(/-/g, "").slice(0, 8);
  return `${base}_${ts}_${uid}${ext}`;
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

function validateFile(file: UploadableFile, category: FileCategory): void {
  const allowedTypes = FILE_RULES.allowedMimeTypes[category];
  const maxSize      = FILE_RULES.limits[category];

  if (!allowedTypes.includes(file.mimetype)) {
    throw new Error(
      `Invalid file type "${file.mimetype}" for ${category}. ` +
      `Allowed: ${allowedTypes.join(", ")}`
    );
  }

  if (file.size > maxSize) {
    const maxMB = (maxSize / 1024 / 1024).toFixed(0);
    throw new Error(
      `File too large (${(file.size / 1024 / 1024).toFixed(2)} MB). ` +
      `Maximum for ${category}s: ${maxMB} MB.`
    );
  }
}

// ---------------------------------------------------------------------------
// Provider router
// ---------------------------------------------------------------------------

async function persistFile(
  file:     UploadableFile,
  filename: string,
  subPath:  string
): Promise<UploadResult> {
  switch (ACTIVE_PROVIDER) {
    case "local":     return localUpload(file, filename, subPath);
    case "s3":        return s3Upload(file, filename, subPath);
    case "mediahost": return mediaHostUpload(file, filename, subPath);
    default:
      throw new Error(`[uploadCore] Unknown provider: "${ACTIVE_PROVIDER}"`);
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * uploadFileCore – validate, name, and store a file via the active provider.
 *
 * @param file      File-like object (buffer, mimetype, size, originalFilename)
 * @param category  "image" | "video" | "document"
 * @param options   Optional sub-folder (module name)
 */
export async function uploadFileCore(
  file:     UploadableFile,
  category: FileCategory,
  options:  UploadOptions = {}
): Promise<UploadResult> {
  validateFile(file, category);

  // Normalize EXIF orientation for images so pixels are stored upright.
  // jsPDF and some older browsers ignore the EXIF orientation tag, which
  // causes phone photos to appear rotated in PDF reports.
  if (ORIENTABLE_MIME.has(file.mimetype)) {
    const { default: sharp } = await import("sharp");
    const oriented = await sharp(file.buffer).rotate().toBuffer();
    file = { ...file, buffer: oriented, size: oriented.length };
  }

  const bucket    = `${category}s`;
  const subFolder = options.folder ? `/${options.folder}` : "";
  const subPath   = `${bucket}${subFolder}`;
  const filename  = buildUniqueFilename(file.originalFilename);

  return persistFile(file, filename, subPath);
}
