/**
 * utils/upload/uploadVideo.ts
 * Wrapper for video uploads – enforces MP4/WEBM, 20 MB limit.
 */
import { uploadFileCore } from "./uploadCore";
import type { UploadableFile, UploadResult } from "./types";

export type VideoModule = "general";

/**
 * @param file    File-like object
 * @param module  Product module - determines sub-folder on all providers
 */
export async function uploadVideo(
  file: UploadableFile,
  module: VideoModule = "general"
): Promise<UploadResult> {
  return uploadFileCore(file, "video", { folder: module });
}