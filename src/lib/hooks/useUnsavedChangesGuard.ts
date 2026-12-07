'use client'

import { useEffect } from 'react'

const MESSAGE = 'You have unsaved changes. Leave this page and discard them?'

/**
 * Warns before unsaved edits are lost.
 *
 * - Closing the tab, reloading or typing a new URL: the browser's own
 *   "Leave site?" prompt (beforeunload).
 * - Clicking any in-app link (sidebar, breadcrumbs, user menu): a confirm()
 *   before the navigation. The listener runs in the capture phase on document,
 *   so it sees the click before next/link does and can cancel it outright.
 *
 * Programmatic navigation (router.push after a successful save) is not
 * intercepted, so callers don't need to clear `dirty` first.
 */
export function useUnsavedChangesGuard(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return

    function onBeforeUnload(e: BeforeUnloadEvent) {
      e.preventDefault()
      e.returnValue = ''
    }

    function onClick(e: MouseEvent) {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
      const link = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null
      if (!link || link.target === '_blank' || link.hasAttribute('download')) return

      const url = new URL(link.href, window.location.href)
      if (url.origin !== window.location.origin) return
      // Same page, different hash: nothing is lost.
      if (url.pathname === window.location.pathname && url.search === window.location.search) return

      if (!window.confirm(MESSAGE)) {
        e.preventDefault()
        e.stopPropagation()
      }
    }

    window.addEventListener('beforeunload', onBeforeUnload)
    document.addEventListener('click', onClick, true)
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload)
      document.removeEventListener('click', onClick, true)
    }
  }, [dirty])
}
