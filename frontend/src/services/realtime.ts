import { getAccessToken } from './tokenStore'
import type { TaskComment } from '../types/task'
import { API_BASE_URL, ApiError, refreshBrowserSession } from './apiClient'

export type RealtimeEvent =
  | { type: 'ready' }
  | { type: 'notifications.changed' }
  | { type: 'project.archive'; projectId: string; isArchived: boolean }
  | { type: 'board.changed'; projectId: string; taskId: string }
  | { type: 'timesheet.changed'; projectId: string; taskId: string }
  | { type: 'meetings.changed' | 'documents.changed' | 'members.changed'; projectId: string }
  | { type: 'project.access.changed' | 'project.access.revoked'; projectId: string }
  | { type: 'comment.added'; projectId: string; taskId: string; comment: TaskComment }
  | { type: 'comment.deleted'; projectId: string; taskId: string; commentId: string }

export function connectRealtime(projectId: string | null, receive: (event: RealtimeEvent) => void) {
  const url = new URL(API_BASE_URL.replace(/\/$/, '') + '/api/ws', location.href)
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  let stopped = false
  let socket: WebSocket | undefined
  let retry: number | undefined
  let delay = 500
  let recovered = false

  function connect() {
    const token = getAccessToken()
    if (stopped || !token) return
    const ws = new WebSocket(url)
    socket = ws
    ws.onopen = () => {
      if (!stopped) ws.send(JSON.stringify({ token, projectId }))
    }
    ws.onmessage = ({ data }) => {
      if (stopped) return
      const event: RealtimeEvent = JSON.parse(data)
      if (event.type === 'ready') { delay = 500; recovered = false }
      receive(event)
    }
    ws.onclose = async ({ code }) => {
      if (stopped) return
      if (code === 4401) {
        // Avoid an endless refresh loop if a fresh token is also rejected.
        if (recovered) return
        try {
          if (!getAccessToken() || getAccessToken() === token) await refreshBrowserSession()
          if (stopped) return
          recovered = true
          connect()
          return
        } catch (error) {
          if (error instanceof ApiError && [401, 403].includes(error.status)) return
          // Network/server failures are transient; retry with backoff.
        }
      }
      if (stopped) return
      retry = window.setTimeout(connect, delay)
      delay = Math.min(15000, delay * 2)
    }
  }

  connect()
  return () => {
    stopped = true
    window.clearTimeout(retry)
    socket?.close()
  }
}
