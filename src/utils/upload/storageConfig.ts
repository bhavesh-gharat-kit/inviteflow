/**
 * utils/upload/storageConfig.ts
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * STORAGE PROVIDER TOGGLE
 * ─────────────────────────────────────────────────────────────────────────────
 * Change ONE value in your .env to switch where files are stored:
 *
 *   STORAGE_PROVIDER=local          → /public/uploads/ on this server
 *   STORAGE_PROVIDER=s3             → Amazon S3 bucket
 *   STORAGE_PROVIDER=mediahost      → media.kumarinfotech.com (your PHP host)
 *
 * On Vercel there is no persistent disk, so "local" works only on a VPS.
 *
 * Every other part of the system (wrappers, API routes, Prisma usage) stays
 * identical regardless of the provider chosen.
 * ─────────────────────────────────────────────────────────────────────────────
 */

// ---------------------------------------------------------------------------
// Provider type
// ---------------------------------------------------------------------------
export type StorageProvider = "local" | "s3" | "mediahost";

// ---------------------------------------------------------------------------
// File limits & allowed types (shared across all providers)
// ---------------------------------------------------------------------------
export const FILE_RULES = {
  limits: {
    image:    5  * 1024 * 1024,  // 5 MB   - logos, event banners
    video:   20  * 1024 * 1024,  // 20 MB
    document: 15 * 1024 * 1024,  // 15 MB  - proposal PDFs ride along on every email
  },
  allowedMimeTypes: {
    image:    ["image/jpeg", "image/png", "image/webp"] as string[],
    video:    ["video/mp4",  "video/webm"]              as string[],
    // "document" covers three different jobs in this app:
    //   campaign attachments        - pdf, docx
    //   contact imports             - csv, xls, xlsx
    //   RSVP uploads (team rosters) - any of the above, plus a photo of a form
    document: [
      "application/pdf",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document", // .docx
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",       // .xlsx
      "application/vnd.ms-excel",                                                // .xls
      "text/csv",
      "text/plain",
      "image/jpeg",
      "image/png",
      "image/webp",
    ] as string[],
  },
} as const;

// ---------------------------------------------------------------------------
// Local storage config
// ---------------------------------------------------------------------------
export const LOCAL_CONFIG = {
  /** Absolute path to the upload root – files land in public/ so Next.js serves them */
  baseDir: `${process.cwd()}/public/uploads`,
  /** Public URL prefix */
  baseUrl: "/uploads",
};

// ---------------------------------------------------------------------------
// Amazon S3 config
// ---------------------------------------------------------------------------
export const S3_CONFIG = {
  region:          process.env.AWS_REGION          ?? "ap-south-1",
  bucket:          process.env.AWS_S3_BUCKET        ?? "",
  accessKeyId:     process.env.AWS_ACCESS_KEY_ID    ?? "",
  secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY ?? "",
  /**
   * Public CDN or S3 base URL for constructing file URLs.
   * Examples:
   *   https://my-bucket.s3.ap-south-1.amazonaws.com
   *   https://cdn.example.com                         ← CloudFront
   */
  baseUrl: process.env.AWS_S3_BASE_URL ?? "",
};

// ---------------------------------------------------------------------------
// MediaHost (media.kumarinfotech.com) config
// ---------------------------------------------------------------------------
export const MEDIAHOST_CONFIG = {
  /**
   * Project → token mapping.
   *
   * Each key must match a project name configured in the remote projects.json.
   * Tokens are read from environment variables – never hardcode them here.
   *
   * Env var convention:  MEDIAHOST_TOKEN_{PROJECT_UPPER}
   * e.g. MEDIAHOST_TOKEN_IMAGES, MEDIAHOST_TOKEN_VIDEOS, etc.
   *
   * Projects whose token env var is missing/empty are treated as public
   * (no Authorization header sent), matching the server's own behaviour.
   */

  /** Base URL of the hosted PHP upload service */
  baseUrl:    "https://media.kumarinfotech.com",
  /** upload.php endpoint */
  uploadPath: "/upload.php",

  projects: {
    images:    { name: process.env.MEDIAHOST_PROJECT_NAME ?? "", token: process.env.MEDIAHOST_TOKEN ?? "" },
    videos:    { name: process.env.MEDIAHOST_PROJECT_NAME ?? "", token: process.env.MEDIAHOST_TOKEN ?? "" },
    documents: { name: process.env.MEDIAHOST_PROJECT_NAME ?? "", token: process.env.MEDIAHOST_TOKEN ?? "" },
  } satisfies Record<string, { name: string; token: string }>,
};

// ---------------------------------------------------------------------------
// Active provider – read once at startup
// ---------------------------------------------------------------------------
export const ACTIVE_PROVIDER: StorageProvider =
  (process.env.STORAGE_PROVIDER as StorageProvider | undefined) ?? "local";

// Validate the env value at startup so mis-configs surface early
const VALID_PROVIDERS: StorageProvider[] = ["local", "s3", "mediahost"];
if (!VALID_PROVIDERS.includes(ACTIVE_PROVIDER)) {
  throw new Error(
    `[upload] Invalid STORAGE_PROVIDER="${ACTIVE_PROVIDER}". ` +
    `Must be one of: ${VALID_PROVIDERS.join(", ")}`
  );
}