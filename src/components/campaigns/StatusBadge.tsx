import { CAMPAIGN_STATUS_CLASSES, CAMPAIGN_STATUS_LABELS, type CampaignStatusValue } from '@/lib/validation/campaigns'

/** Shared by the list, the detail header and the live view, so one status never
 *  looks different depending on where it is shown. */
export function StatusBadge({ status, className = '' }: { status: CampaignStatusValue; className?: string }) {
  return (
    <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${CAMPAIGN_STATUS_CLASSES[status]} ${className}`}>
      {CAMPAIGN_STATUS_LABELS[status]}
    </span>
  )
}
