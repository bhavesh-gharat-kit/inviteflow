'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import toast from 'react-hot-toast'
import { Loader2, RefreshCw } from 'lucide-react'
import { api } from '@/lib/client-api'

interface SyncReport {
  fetched: number
  created: number
  updated: number
  vanished: number
  remapped: string[]
}

/**
 * Pull every template from Meta.
 *
 * Worth a prominent button rather than a background job: Meta owns template
 * status, an approval arrives without warning, and a campaign cannot be
 * launched on a template this app still believes is pending.
 */
export function SyncTemplatesButton() {
  const router = useRouter()
  const [busy, setBusy] = useState(false)

  async function onSync() {
    setBusy(true)
    try {
      const report = await api<SyncReport>('/api/wa/templates/sync', 'POST', {}, { quiet: true })
      const bits = [`${report.fetched} at Meta`]
      if (report.created > 0) bits.push(`${report.created} new`)
      if (report.updated > 0) bits.push(`${report.updated} updated`)
      if (report.vanished > 0) bits.push(`${report.vanished} no longer there`)
      toast.success(`Synced: ${bits.join(', ')}`)

      // A resized paramMap means a template became unusable until somebody
      // says what the new placeholder means — worth its own message.
      if (report.remapped.length > 0) {
        toast(
          `The placeholder count changed at Meta for ${report.remapped.join(', ')}. Check the parameter mapping before sending.`,
          { duration: 8000, icon: '⚠️' }
        )
      }
      router.refresh()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not sync with Meta')
    } finally {
      setBusy(false)
    }
  }

  return (
    <button type="button" onClick={onSync} disabled={busy} className="btn-secondary shrink-0">
      {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
      {busy ? 'Syncing…' : 'Sync with Meta'}
    </button>
  )
}
