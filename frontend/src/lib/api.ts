import type { McpToolName } from './types'

let requestId = 0

export function configuredApiUrl(): string {
  return import.meta.env.VITE_API_BASE_URL?.trim().replace(/\/+$/, '') ?? ''
}

export async function apiRequest<T>(
  baseUrl: string,
  path: string,
  token?: string,
  init: RequestInit = {},
): Promise<T> {
  const headers = new Headers(init.headers)
  if (token) headers.set('Authorization', `Bearer ${token}`)
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json')

  const response = await fetch(`${baseUrl.replace(/\/+$/, '')}${path}`, { ...init, headers })
  const payload: unknown = await response.json().catch(() => null)
  if (!response.ok) {
    const message =
      typeof payload === 'object' && payload !== null && 'message' in payload
        ? String(payload.message)
        : typeof payload === 'object' && payload !== null && 'detail' in payload
          ? String(payload.detail)
          : `Request failed (${response.status})`
    throw new Error(message)
  }
  return payload as T
}

export async function callMcp<T>(
  baseUrl: string,
  token: string,
  name: McpToolName,
  args: Record<string, unknown> = {},
): Promise<T> {
  const response = await fetch(`${baseUrl.replace(/\/+$/, '')}/mcp`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json, text/event-stream',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: ++requestId,
      method: 'tools/call',
      params: { name, arguments: args },
    }),
  })

  const raw = await response.text()
  const dataLines = raw
    .split(/\r?\n/)
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice(5).trim())
  let message: Record<string, unknown>
  try {
    message = JSON.parse(dataLines.length ? dataLines.join('\n') : raw) as Record<string, unknown>
  } catch {
    throw new Error(`MCP returned an unreadable response (${response.status})`)
  }
  if (!response.ok) {
    const payload = message.error as { message?: string } | undefined
    throw new Error(payload?.message ?? `MCP request failed (${response.status})`)
  }
  if (message.error) {
    const error = message.error as { message?: string }
    throw new Error(error.message ?? 'MCP request failed')
  }

  const result = message.result as
    | { isError?: boolean; content?: { text?: string }[]; structuredContent?: T }
    | undefined
  if (!result) throw new Error('MCP response did not contain a result')
  if (result.isError) throw new Error(result.content?.map((part) => part.text).filter(Boolean).join('\n') ?? 'Tool failed')
  if (result.structuredContent === undefined) throw new Error('MCP tool returned no structured result')
  return result.structuredContent
}
