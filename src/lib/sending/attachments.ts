// lib/sending/attachments.ts — files that ride along on every email in a campaign.
//
// Storage goes through utils/upload, so the same Attachment row works on local
// disk (VPS), S3 or mediahost. Reading one back has to cope with both shapes:
// the local provider gives a filesystem path, the remote ones give a URL.
//
// Upload happens before the campaign exists (the create form stores the file as
// soon as it is chosen), so a row starts with campaignId = null and is linked
// when the campaign is saved. Linking checks the uploader, so one person cannot
// attach a file someone else uploaded.

import fs from 'node:fs'
import path from 'node:path'
import { prisma } from '@/lib/prisma'
import { UserError } from '@/lib/users'
import { ACTIVE_PROVIDER, FILE_RULES, deleteFile, uploadDocument } from '@/utils/upload'

/** Attachments are sent on every single email, so the total is what matters. */
export const MAX_ATTACHMENTS_PER_CAMPAIGN = 5
export const MAX_ATTACHMENT_BYTES_TOTAL = FILE_RULES.limits.document

export interface AttachmentView {
  id: string
  name: string
  size: number
  mimeType: string
}

export async function storeAttachment(actorId: string, file: File): Promise<AttachmentView> {
  if (file.size === 0) throw new UserError(400, 'That file is empty.')

  const buffer = Buffer.from(await file.arrayBuffer())
  let stored
  try {
    stored = await uploadDocument(
      {
        originalFilename: file.name,
        // The browser's type is unreliable; uploadFileCore validates against
        // FILE_RULES, which is the check that matters.
        mimetype: file.type || 'application/octet-stream',
        size: buffer.length,
        buffer,
      },
      'attachment'
    )
  } catch (err) {
    throw new UserError(400, err instanceof Error ? err.message : 'Upload failed')
  }

  const row = await prisma.attachment.create({
    data: {
      name: file.name.slice(0, 255),
      storageUrl: stored.url,
      storagePath: stored.absolutePath,
      size: stored.size,
      mimeType: stored.mimetype,
      provider: stored.provider,
      uploadedById: actorId,
    },
    select: { id: true, name: true, size: true, mimeType: true },
  })
  return row
}

/**
 * Attach previously uploaded files to a campaign, and detach any that are no
 * longer listed. Only unlinked files uploaded by this user can be claimed.
 */
export async function syncCampaignAttachments(actorId: string, campaignId: string, attachmentIds: string[]): Promise<void> {
  const wanted = [...new Set(attachmentIds)]

  if (wanted.length > MAX_ATTACHMENTS_PER_CAMPAIGN) {
    throw new UserError(400, `At most ${MAX_ATTACHMENTS_PER_CAMPAIGN} attachments per campaign.`)
  }

  const claimable = await prisma.attachment.findMany({
    where: { id: { in: wanted }, OR: [{ campaignId }, { campaignId: null, uploadedById: actorId }] },
    select: { id: true, size: true, name: true },
  })
  if (claimable.length !== wanted.length) {
    throw new UserError(400, 'One of those attachments is no longer available — remove it and upload the file again.')
  }

  const total = claimable.reduce((sum, a) => sum + a.size, 0)
  if (total > MAX_ATTACHMENT_BYTES_TOTAL) {
    throw new UserError(
      400,
      `Attachments total ${(total / 1024 / 1024).toFixed(1)} MB. Every recipient gets all of them, so the limit is ${(MAX_ATTACHMENT_BYTES_TOTAL / 1024 / 1024).toFixed(0)} MB per campaign.`
    )
  }

  await prisma.$transaction([
    prisma.attachment.updateMany({ where: { campaignId, id: { notIn: wanted.length > 0 ? wanted : [''] } }, data: { campaignId: null } }),
    ...(wanted.length > 0
      ? [prisma.attachment.updateMany({ where: { id: { in: wanted } }, data: { campaignId } })]
      : []),
  ])
}

export async function deleteAttachment(actorId: string, id: string): Promise<void> {
  const row = await prisma.attachment.findUnique({ where: { id }, select: { id: true, storageUrl: true, uploadedById: true, campaignId: true } })
  if (!row) throw new UserError(404, 'Attachment not found')
  if (row.campaignId === null && row.uploadedById !== actorId) throw new UserError(403, 'That file was uploaded by someone else.')

  await prisma.attachment.delete({ where: { id } })
  // A leftover file is untidy; a failed delete must not fail the request.
  await deleteFile(row.storageUrl).catch((err) => console.warn('[attachments] storage delete failed:', err))
}

export interface LoadedAttachment {
  filename: string
  content: Buffer
  contentType: string
}

/**
 * Read a campaign's attachments into memory once per dispatch chunk, not once
 * per email: the same bytes go to every recipient in the chunk.
 */
export async function loadCampaignAttachments(campaignId: string): Promise<LoadedAttachment[]> {
  const rows = await prisma.attachment.findMany({
    where: { campaignId },
    select: { name: true, storageUrl: true, storagePath: true, mimeType: true },
    orderBy: { createdAt: 'asc' },
  })

  const out: LoadedAttachment[] = []
  for (const row of rows) {
    out.push({ filename: row.name, content: await readStored(row), contentType: row.mimeType })
  }
  return out
}

async function readStored(row: { name: string; storageUrl: string; storagePath: string }): Promise<Buffer> {
  if (/^https?:\/\//i.test(row.storageUrl)) {
    const res = await fetch(row.storageUrl)
    if (!res.ok) throw new Error(`attachment "${row.name}" could not be fetched (${res.status})`)
    return Buffer.from(await res.arrayBuffer())
  }

  // Local provider: storagePath is absolute, but it is read back through the
  // upload root so a tampered row cannot make the sender read /etc/passwd.
  const root = path.join(process.cwd(), 'public', 'uploads')
  const abs = path.resolve(row.storagePath)
  if (!abs.startsWith(root + path.sep)) throw new Error(`attachment "${row.name}" has an invalid stored path`)
  if (!fs.existsSync(abs)) {
    throw new Error(`attachment "${row.name}" is no longer on disk (storage provider: ${ACTIVE_PROVIDER})`)
  }
  return fs.promises.readFile(abs)
}
