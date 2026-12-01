import { getAccessToken } from './tokenStore'
import type { TaskComment } from '../types/task'
import { API_BASE_URL } from './apiClient'

export type RealtimeEvent =
  | { type: 'ready' }
  | { type: 'notifications.changed' }
  | { type: 'board.changed'; projectId: string; taskId: string }
  | { type: 'comment.added'; projectId: string; taskId: string; comment: TaskComment }
  | { type: 'comment.deleted'; projectId: string; taskId: string; commentId: string }

export function connectRealtime(projectId: string | null, receive: (event: RealtimeEvent) => void) {
  const url = new URL(API_BASE_URL.replace(/\/$/, '') + '/api/ws', location.href)
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  let stopped = false
  let socket: WebSocket | undefined
  let retry: number | undefined
  let delay = 500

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
      if (event.type === 'ready') delay = 500
      receive(event)
    }
    ws.onclose = ({ code }) => {
      if (stopped || code === 4401) return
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
