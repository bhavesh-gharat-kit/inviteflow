/**
 * utils/upload/providers/mediaHostProvider.ts
 *
 * Uploads, lists, and deletes files on the self-hosted PHP media service at:
 *   https://media.kumarinfotech.com
 *
 * Compatible with media-host v1.1.0+
 *
 * Endpoints:
 *   POST   /upload.php?project=x[&folder=a/b]              - upload a file
 *   GET    /upload.php?project=x[&folder=a/b]              - list files
 *   DELETE /upload.php?project=x&filename=f[&folder=a/b]   - delete a file
 *
 * ─── How subPath flows from uploadCore ──────────────────────────────────────
 *
 *  uploadCore builds:
 *    subPath = `${category}s`             e.g. "images", "videos", "documents"
 *    subPath = `${category}s/${folder}`   e.g. "images/profile-photos", "documents/contracts"
 *
 *  This provider splits subPath as:
 *    first segment → config key in MEDIAHOST_CONFIG.projects  → resolves project name + token
 *    remainder     → ?folder= query param sent to the server
 *
 *  Example:
 *    "images/profile-photos"  →  project="inviteflow"  &folder=profile-photos
 *    "images"       →  project="inviteflow"  (no folder param)
 *
 * ─── Web API FormData note ───────────────────────────────────────────────────
 *
 *  Uses native Web API FormData + Blob - NOT the `form-data` npm package.
 *  Next.js App Router's fetch() requires Web API types; the Node.js
 *  stream-based `form-data` package causes the remote server to receive an
 *  empty file field.
 */

import { MEDIAHOST_CONFIG } from "../storageConfig";
import { UploadableFile, UploadResult } from "../types";

// ---------------------------------------------------------------------------
// Remote API response types  (mirror the PHP service's JSON shapes exactly)
// ---------------------------------------------------------------------------

interface MediaHostUploadSuccess {
  status: "success";
  url: string;
  filename: string;
  originalFilename: string;
  /** Sub-folder the file was stored in, or null when none was provided. */
  folder: string | null;
  size: number;
  sizeFormatted: string;
  mimeType: string;
  project: string;
}

interface MediaHostListSuccess {
  status: "success";
  project: string;
  /** Sub-folder that was listed, or null when the full project was listed. */
  folder: string | null;
  count: number;
  files: MediaHostFileEntry[];
}

export interface MediaHostFileEntry {
  filename: string;
  /** Path relative to the project root, e.g. "profile-photos/photo.jpg". */
  path: string;
  url: string;
  size: number | null;
  sizeFormatted: string | null;
}

interface MediaHostDeleteSuccess {
  status: "success";
  project: string;
  /** Sub-folder the file lived in, or null. */
  folder: string | null;
  filename: string;
  deleted: true;
}

interface MediaHostErrorResponse {
  status: "error";
  message: string;
  hint?: string;
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

/**
 * Resolve project config (name + token) by config key.
 *
 * The config key is the first segment of the subPath that uploadCore passes:
 *   "images"    → MEDIAHOST_CONFIG.projects["images"]
 *   "videos"    → MEDIAHOST_CONFIG.projects["videos"]
 *   "documents" → MEDIAHOST_CONFIG.projects["documents"]
 *
 * Throws immediately on a missing key so misconfiguration is visible at
 * call-time rather than silently uploading with no token or to the wrong project.
 */
function resolveByKey(key: string): { name: string; token: string } {
  const project = MEDIAHOST_CONFIG.projects[key as keyof typeof MEDIAHOST_CONFIG.projects];

  if (!project) {
    throw new Error(
      `[mediaHostProvider] No project configured for key "${key}". ` +
      `Add an entry to MEDIAHOST_CONFIG.projects in storageConfig.ts. ` +
      `Available keys: ${Object.keys(MEDIAHOST_CONFIG.projects).join(", ")}`
    );
  }

  return project;
}

/**
 * Resolve project config (name + token) by project *name*.
 *
 * Used exclusively by mediaHostDelete, which parses the project name
 * (e.g. "inviteflow") from the stored file URL - not the
 * config key ("images" / "videos" / "documents").
 *
 * The URL produced by the PHP service looks like:
 *   https://media.kumarinfotech.com/media/inviteflow/profile-photos/file.jpg
 *                                         ^^^^^^^^^^^^^^^^^^^^^^^^
 *                                         this is the project name, not a config key
 *
 * This function scans the projects map to find whichever entry has a matching
 * name, then returns its token. Works correctly even when multiple config keys
 * point to the same project (as is the case here).
 */
function resolveByName(projectName: string): { name: string; token: string } {
  const entry = Object.values(MEDIAHOST_CONFIG.projects).find(
    (p) => p.name === projectName
  );

  if (!entry) {
    throw new Error(
      `[mediaHostProvider] No project configured with name "${projectName}". ` +
      `Check MEDIAHOST_CONFIG.projects in storageConfig.ts.`
    );
  }

  return entry;
}

/**
 * Split a subPath into its config key and optional folder.
 *
 *   "images"              → { key: "images",    folder: undefined }
 *   "images/profile-photos"         → { key: "images",    folder: "profile-photos" }
 *   "documents/a/b"       → { key: "documents", folder: "a/b" }
 */
function splitSubPath(subPath: string): { key: string; folder: string | undefined } {
  const segments = subPath.split("/");
  return {
    key: segments[0],
    folder: segments.length > 1 ? segments.slice(1).join("/") : undefined,
  };
}

/**
 * Build the upload.php URL with project (and optionally folder) query params.
 */
function buildUrl(projectName: string, folder?: string): URL {
  const url = new URL(MEDIAHOST_CONFIG.uploadPath, MEDIAHOST_CONFIG.baseUrl);
  url.searchParams.set("project", projectName);
  if (folder && folder.trim() !== "") {
    url.searchParams.set("folder", folder.trim());
  }
  return url;
}

/** Build auth headers. Returns an empty object for public projects. */
function authHeaders(token: string): Record<string, string> {
  return token ? { Authorization: `Bearer ${token}` } : {};
}

/**
 * Parse the JSON response from the server and assert it is a success shape.
 * Throws a descriptive, prefixed error on any failure or unparseable body.
 */
async function parseResponse<T extends { status: string }>(
  response: Response,
  context: string
): Promise<T> {
  let json: T | MediaHostErrorResponse;

  try {
    json = await response.json();
  } catch {
    throw new Error(
      `[mediaHostProvider] ${context}: invalid JSON response (HTTP ${response.status})`
    );
  }

  if (json.status !== "success") {
    const err = json as MediaHostErrorResponse;
    throw new Error(
      `[mediaHostProvider] ${context} failed: ${err.message}` +
      (err.hint ? ` - ${err.hint}` : "")
    );
  }

  return json as T;
}

// ---------------------------------------------------------------------------
// Upload  (called by uploadCore.ts → persistFile)
// ---------------------------------------------------------------------------

/**
 * Upload a file to the media host.
 *
 * Called by uploadCore as:  mediaHostUpload(file, filename, subPath)
 *
 * subPath examples and what gets sent to the server:
 *   "images"              →  ?project=inviteflow
 *   "images/profile-photos"         →  ?project=inviteflow&folder=profile-photos
 *   "documents/contracts" →  ?project=inviteflow&folder=contracts
 */
export async function mediaHostUpload(
  file: UploadableFile,
  filename: string,
  subPath: string
): Promise<UploadResult> {
  // Only the first segment is needed here; buildUrl() derives the ?folder=
  // query param from subPath itself.
  const { key } = splitSubPath(subPath);
  const { name: projectName, token } = resolveByKey(key);

  // Use native Web API FormData + Blob so Next.js fetch() sends a proper
  // multipart body. Do NOT set Content-Type manually - fetch() adds the
  // correct multipart boundary automatically when body is FormData.
  const arrayBuffer = file.buffer.buffer.slice(
    file.buffer.byteOffset,
    file.buffer.byteOffset + file.buffer.byteLength
  ) as ArrayBuffer;

  const form = new FormData();
  form.append("file", new Blob([arrayBuffer], { type: file.mimetype }), filename);

  const response = await fetch(buildUrl(projectName, subPath).toString(), {
    method: "POST",
    headers: authHeaders(token),
    body: form,
  });

  const data = await parseResponse<MediaHostUploadSuccess>(response, "upload");

  return {
    url: data.url,
    absolutePath: data.url,
    filename: data.filename,
    size: data.size,
    mimetype: data.mimeType,
    provider: "mediahost",
  };
}

// ---------------------------------------------------------------------------
// List  (call directly - not routed through uploadCore)
// ---------------------------------------------------------------------------

/**
 * List all files in a project, optionally scoped to a sub-folder.
 *
 * @param projectKey - A key from MEDIAHOST_CONFIG.projects
 *                     ("images" | "videos" | "documents")
 * @param folder     - Optional sub-folder to scope the listing (e.g. "profile-photos")
 *
 * @example
 * const all    = await mediaHostList("images");
 * const scoped = await mediaHostList("images", "profile-photos");
 */
export async function mediaHostList(
  projectKey: string,
  folder?: string
): Promise<MediaHostListSuccess> {
  const { name, token } = resolveByKey(projectKey);

  const response = await fetch(buildUrl(name, folder).toString(), {
    method: "GET",
    headers: authHeaders(token),
  });

  return parseResponse<MediaHostListSuccess>(response, "list");
}

// ---------------------------------------------------------------------------
// Delete  (called by deleteFile.ts)
// ---------------------------------------------------------------------------

/**
 * Delete a file from the media host by its public URL.
 *
 * Pass the `url` (or `absolutePath`) from a previous UploadResult directly -
 * project name, folder, and filename are all parsed from the URL automatically.
 *
 * URL structure produced by the PHP service:
 *   https://media.kumarinfotech.com/media/{projectName}/{...folder}/{filename}
 *   e.g. https://media.kumarinfotech.com/media/inviteflow/profile-photos/file.jpg
 *
 * IMPORTANT: the second path segment is the project *name* as configured in
 * the PHP server's projects.json ("inviteflow"), NOT the
 * TypeScript config key ("images" etc.). resolveByName() handles this correctly
 * by scanning MEDIAHOST_CONFIG.projects for a matching name.
 *
 * @example
 * const result = await uploadImage(file, "profile-photos");
 * // later, when replacing or removing:
 * await mediaHostDelete(result.url);
 */
export async function mediaHostDelete(fileUrl: string): Promise<void> {
  const parsed = new URL(fileUrl);
  const pathParts = parsed.pathname
    .replace(/^\//, "")  // strip leading slash
    .split("/")
    .filter(Boolean);

  // Path structure:  /media/{projectName}/{...folder?}/{filename}
  //
  //   pathParts[0]       = "media"                  (PHP service's storage root dir)
  //   pathParts[1]       = projectName              e.g. "inviteflow"
  //   pathParts[2..n-1]  = folder segments          e.g. ["profile-photos"] or [] (may be absent)
  //   pathParts[n]       = filename                 e.g. "photo_1700000000_ab12cd34.jpg"
  //
  // Minimum valid path: /media/{projectName}/{filename}  →  3 parts
  if (pathParts.length < 3) {
    throw new Error(
      `[mediaHostProvider] Cannot parse project/filename from URL: "${fileUrl}". ` +
      `Expected format: https://media.kumarinfotech.com/media/{project}/{filename}`
    );
  }

  const projectName = pathParts[1];                     // "inviteflow"
  const filename = pathParts[pathParts.length - 1];  // "photo_1700000000_ab12cd34.jpg"
  const folderParts = pathParts.slice(2, -1);           // [] or ["profile-photos"] or ["2024","jan"]
  const folder = folderParts.length > 0 ? folderParts.join("/") : undefined;

  // Must use resolveByName here - the URL contains the project *name*, not
  // the config key. Using resolveByKey would throw because "inviteflow"
  // is not a key in MEDIAHOST_CONFIG.projects.
  const { name, token } = resolveByName(projectName);

  const url = buildUrl(name, folder);
  url.searchParams.set("filename", filename);

  const response = await fetch(url.toString(), {
    method: "DELETE",
    headers: authHeaders(token),
  });

  await parseResponse<MediaHostDeleteSuccess>(response, "delete");
}
