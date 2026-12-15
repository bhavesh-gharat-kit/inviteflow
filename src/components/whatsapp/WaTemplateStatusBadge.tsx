import {
  WA_TEMPLATE_STATUS_CLASSES,
  WA_TEMPLATE_STATUS_LABELS,
  type WaTemplateStatusValue,
} from '@/lib/validation/whatsapp'

/** Shared by the list and the editor, so one status never looks different. */
export function WaTemplateStatusBadge({ status, className = '' }: { status: WaTemplateStatusValue; className?: string }) {
  return (
    <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${WA_TEMPLATE_STATUS_CLASSES[status]} ${className}`}>
      {WA_TEMPLATE_STATUS_LABELS[status]}
    </span>
  )
}
