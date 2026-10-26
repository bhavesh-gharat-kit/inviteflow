/**
 * utils/upload/index.ts
 *
 * Single import point for the entire upload system.
 *
 *   import { uploadImage, uploadVideo, uploadDocument,
 *            deleteFile, ACTIVE_PROVIDER, FILE_RULES } from "@/utils/upload";
 */

// Config + active provider
export { ACTIVE_PROVIDER, FILE_RULES, MEDIAHOST_CONFIG, S3_CONFIG, LOCAL_CONFIG } from "./storageConfig";
export type { StorageProvider } from "./storageConfig";

// Core engine
export { uploadFileCore, sanitiseFilename } from "./uploadCore";

// Types
export type { UploadableFile, FileCategory, UploadOptions, UploadResult, DeleteResult } from "./types";

// Specialised wrappers
export { uploadImage }    from "./uploadImage";
export type { ImageModule } from "./uploadImage";

export { uploadVideo }    from "./uploadVideo";
export type { VideoModule } from "./uploadVideo";

export { uploadDocument } from "./uploadDocument";

// Delete utilities
export { deleteFile, deleteFiles } from "./deleteFile";

