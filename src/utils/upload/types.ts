/**
 * utils/upload/types.ts
 *
 * Shared types used across all upload utilities and providers.
 * Keeping them in one file prevents circular imports.
 */

import type { StorageProvider } from "./storageConfig";

// ---------------------------------------------------------------------------
// File input
// ---------------------------------------------------------------------------

/**
 * A normalised file object.  Works with formidable, multer, busboy,
 * or any custom parser – just populate the four fields.
 */
export interface UploadableFile {
  /** Filename as reported by the client (pre-sanitisation) */
  originalFilename: string;
  /** MIME type string, e.g. "image/jpeg" */
  mimetype: string;
  /** File size in bytes */
  size: number;
  /** Raw file contents */
  buffer: Buffer;
}

// ---------------------------------------------------------------------------
// Upload options
// ---------------------------------------------------------------------------

export type FileCategory = "image" | "video" | "document";

export interface UploadOptions {
  /**
   * Sub-folder name, e.g. "pmts", "style".
   * Combined with the category bucket to form the storage path.
   */
  folder?: string;
}

// ---------------------------------------------------------------------------
// Upload result
// ---------------------------------------------------------------------------

export interface UploadResult {
  /**
   * The URL to store in your database.
   * - local:     relative path,  e.g. /uploads/images/pmts/file.jpg
   * - s3:        full CDN URL,   e.g. https://cdn.example.com/images/pmts/file.jpg
   * - mediahost: full remote URL e.g. https://media.kumarinfotech.com/media/images/file.jpg
   */
  url: string;

  /**
   * - local:     absolute filesystem path
   * - s3:        S3 object key
   * - mediahost: same as url (no local path exists)
   */
  absolutePath: string;

  /** Safe, unique filename that was used */
  filename: string;

  /** File size in bytes */
  size: number;

  /** MIME type */
  mimetype: string;

  /** Which provider handled this upload */
  provider: StorageProvider;
}

// ---------------------------------------------------------------------------
// Delete result
// ---------------------------------------------------------------------------

export interface DeleteResult {
  success: boolean;
  path:    string;
  message: string;
}
