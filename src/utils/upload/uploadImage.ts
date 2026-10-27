/**
 * utils/upload/uploadImage.ts
 * Wrapper for image uploads – enforces JPEG/PNG/WEBP, 5 MB limit.
 */
import { uploadFileCore } from "./uploadCore";
import type { UploadableFile, UploadResult } from "./types";

export type ImageModule = "candidate" | "verification" | "branding" | "event" | "general";

/**
 * @param file    File-like object (buffer, mimetype, size, originalFilename)
 * @param module  Product module - determines sub-folder on all providers
 *
 * @example
 * const result = await uploadImage(file, "pmts");
 * // local:     result.url → "/uploads/images/pmts/logo_1700000000_ab12cd34.jpg"
 * // s3:        result.url → "https://cdn.example.com/images/pmts/logo_…jpg"
 * // mediahost: result.url → "https://media.kumarinfotech.com/media/images/logo_…jpg"
 */
export async function uploadImage(
  file: UploadableFile,
  module: ImageModule = "general"
): Promise<UploadResult> {
  return uploadFileCore(file, "image", { folder: module });
}