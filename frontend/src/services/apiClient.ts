import { t } from '../utils/i18n'
import type { AuthResponse } from './authApi'
import { expireSession, getAccessToken, setAccessToken } from './tokenStore'

export const API_BASE_URL = import.meta.env.VITE_API_URL ?? 'http://localhost:8000'

export class ApiError extends Error {
  status: number

  constructor(status: number, message: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

export async function readErrorMessage(response: Response): Promise<string> {
  try {
    const body = await response.json()
    const detail = body?.detail
    if (typeof detail === 'string') return t(detail)
    // FastAPI 422: detail là mảng lỗi validate
    if (Array.isArray(detail) && detail.length) {
      return detail.map((item: { msg?: string }) => (item.msg ?? '').replace(/^Value error, /, '')).filter(Boolean).join('. ')
    }
  } catch {
    // body không phải JSON
  }
  return t("Yêu cầu thất bại ({0})", response.status)
}

export function authHeaders(): Record<string, string> {
  const token = getAccessToken()
  return token ? { Authorization: `Bearer ${token}` } : {}
}

export async function apiRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers)
  if (!headers.has('Content-Type')) headers.set('Content-Type', 'application/json')

  const accessToken = getAccessToken()
  if (accessToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${accessToken}`)
  }

  let response = await fetch(`${API_BASE_URL}${path}`, {
    ...options,
    headers,
    credentials: 'include',
  })

  if (response.status === 401 && !['/api/auth/login', '/api/auth/register', '/api/auth/refresh', '/api/auth/logout', '/api/auth/forgot-password', '/api/auth/reset-password'].includes(path)) {
    const currentToken = getAccessToken()
    const token = currentToken && currentToken !== accessToken
      ? currentToken
      : (await refreshBrowserSession()).accessToken
    headers.set('Authorization', `Bearer ${token}`)
    response = await fetch(`${API_BASE_URL}${path}`, { ...options, headers, credentials: 'include' })
  }

  if (!response.ok) {
    throw new ApiError(response.status, await readErrorMessage(response))
  }

  if (response.status === 204) return undefined as T
  return response.json() as Promise<T>
}

// Share a refresh request across startup effects and concurrent API requests.
let refreshPromise: Promise<AuthResponse> | null = null
export function refreshBrowserSession(): Promise<AuthResponse> {
  if (!refreshPromise) {
    const refresh = async () => {
      const response = await fetch(`${API_BASE_URL}/api/auth/refresh`, {
        method: 'POST', credentials: 'include',
      })
      if (!response.ok) {
        if ([401, 403].includes(response.status)) expireSession()
        throw new ApiError(response.status, await readErrorMessage(response))
      }
      const session = await response.json() as AuthResponse
      setAccessToken(session.accessToken)
      return session
    }
    // Cookies are shared between tabs. Hold the lock until Set-Cookie and the
    // response body are processed so the next tab sends the rotated cookie.
    const request = typeof navigator !== 'undefined' && navigator.locks
      ? navigator.locks.request('taskflow-refresh', refresh)
      : refresh()
    refreshPromise = request.finally(() => { refreshPromise = null })
  }
  return refreshPromise
}
