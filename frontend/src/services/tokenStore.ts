// Access tokens live only for the lifetime of this page. Refresh tokens are HttpOnly cookies.
let accessToken: string | null = null

export const getAccessToken = () => accessToken
export const setAccessToken = (token: string | null) => { accessToken = token }

// Remove credentials persisted by earlier versions; never migrate them into the new session.
localStorage.removeItem('taskflow-token')
localStorage.removeItem('taskflow-refresh-token')
localStorage.removeItem('taskflow-authenticated')

const sessionExpiredListeners = new Set<() => void>()

export function onSessionExpired(listener: () => void): () => void {
  sessionExpiredListeners.add(listener)
  return () => { sessionExpiredListeners.delete(listener) }
}

export function expireSession(): void {
  accessToken = null
  localStorage.removeItem('taskflow-current-user')
  for (const listener of sessionExpiredListeners) listener()
}
