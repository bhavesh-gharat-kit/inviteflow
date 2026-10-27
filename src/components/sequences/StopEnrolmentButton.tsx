'use client'

import { useRouter } from 'next/navigation'
import toast from 'react-hot-toast'
import { api } from '@/lib/client-api'

export function StopEnrolmentButton({ sequenceId, enrolmentId }: { sequenceId: string; enrolmentId: string }) {
  const router = useRouter()
  return (
    <button
      type="button"
      className="text-xs font-medium text-slate-500 hover:text-red-600"
      onClick={async () => {
        try {
          await api(`/api/sequences/${sequenceId}/enrolments/${enrolmentId}/stop`, 'POST')
          toast.success('Stopped')
          router.refresh()
        } catch {
          /* toasted */
        }
      }}
    >
      Stop
    </button>
  )
}
