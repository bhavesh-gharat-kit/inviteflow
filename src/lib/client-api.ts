// lib/client-api.ts — fetch helper for client components.

import toast from 'react-hot-toast'

/** JSON request; on a non-2xx it toasts the server's message and throws. */
export async function api<T = unknown>(url: string, method: string, body?: unknown, opts: { quiet?: boolean } = {}): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const data = (await res.json().catch(() => ({}))) as T & { error?: string }
  if (!res.ok) {
    const message = data.error ?? 'Something went wrong'
    if (!opts.quiet) toast.error(message)
    throw new Error(message)
  }
  return data
}
