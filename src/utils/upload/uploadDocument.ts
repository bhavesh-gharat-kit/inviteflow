/**
 * utils/upload/uploadDocument.ts
 * Wrapper for document uploads. See FILE_RULES in storageConfig.ts for the
 * accepted types and the 15 MB limit.
 */
import { uploadFileCore } from "./uploadCore";
import type { UploadableFile, UploadResult } from "./types";

/**
 * Which part of the app the file belongs to. Becomes the storage sub-folder,
 * so files stay separable per concern:
 *   attachment - PDFs/DOCX attached to campaign emails
 *   import     - uploaded contact CSV/XLSX, retained so an import can be undone
 *   rsvp       - files an invitee submits (team rosters, etc.)
 */
export type DocumentModule = "attachment" | "import" | "rsvp" | "general";

export async function uploadDocument(
  file: UploadableFile,
  module: DocumentModule = "general"
): Promise<UploadResult> {
  return uploadFileCore(file, "document", { folder: module });
}
