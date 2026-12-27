const pagePaths = {
  'Tổng quan': '/',
  'Tất cả dự án': '/projects',
  'Công việc của tôi': '/my-tasks',
  Timesheet: '/timesheets',
  'Hồ sơ': '/profile',
  'Hướng dẫn sử dụng': '/guide',
} as const

export type PageSection = keyof typeof pagePaths
export type ProjectView = 'board' | 'list' | 'calendar' | 'progress' | 'activity' | 'evaluation'

export interface ProjectLocation {
  taskId?: string
  view?: ProjectView
  meetingId?: string
  date?: string
  meetingCancelled?: boolean
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const views: readonly ProjectView[] = ['board', 'list', 'calendar', 'progress', 'activity', 'evaluation']

function readId(value: string | null): string | undefined {
  return value && uuidPattern.test(value) ? value.toLowerCase() : undefined
}

function readDate(value: string | null): string | undefined {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined
  const parsed = new Date(`${value}T00:00:00Z`)
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value ? value : undefined
}

export function pagePath(section: PageSection): string {
  return pagePaths[section]
}

export function projectPath(projectId: string, location: ProjectLocation = {}): string {
  const params = new URLSearchParams()
  if (location.view && location.view !== 'board') params.set('view', location.view)
  if (location.taskId) params.set('taskId', location.taskId)
  if (location.view === 'calendar') {
    if (location.date) params.set('date', location.date)
    if (location.meetingId) params.set('meetingId', location.meetingId)
    if (location.meetingCancelled) params.set('meetingCancelled', '1')
  }
  const query = params.toString()
  return `/projects/${encodeURIComponent(projectId)}${query ? `?${query}` : ''}`
}

export function readAppRoute(location: string):
  | { section: 'Dự án'; projectId: string; options: ProjectLocation }
  | { section: PageSection; projectId: null; options?: undefined } {
  const [pathname, query] = location.split('?')
  const path = pathname.replace(/\/$/, '') || '/'
  const params = new URLSearchParams(query)
  const taskId = readId(params.get('taskId'))
  const projectId = readId(/^\/projects\/([^/]+)$/.exec(path)?.[1] ?? null)
    ?? (path === '/' && taskId ? readId(params.get('projectId')) : undefined)
  if (projectId) {
    const view = views.find((option) => option === params.get('view')) ?? 'board'
    const options: ProjectLocation = { taskId, view }
    if (view === 'calendar') {
      options.date = readDate(params.get('date'))
      options.meetingId = readId(params.get('meetingId'))
      options.meetingCancelled = params.get('meetingCancelled') === '1'
    }
    return { section: 'Dự án', projectId, options }
  }

  const section = (Object.keys(pagePaths) as PageSection[]).find((key) => pagePaths[key] === path)
  return { section: section ?? (path.startsWith('/projects/') ? 'Tất cả dự án' : 'Tổng quan'), projectId: null }
}

export function getPathname(): string {
  return window.location.pathname
}

export function getAppLocation(): string {
  return getPathname() + window.location.search
}

export function subscribeToLocation(listener: () => void): () => void {
  window.addEventListener('popstate', listener)
  window.addEventListener('taskflow:navigate', listener)
  return () => {
    window.removeEventListener('popstate', listener)
    window.removeEventListener('taskflow:navigate', listener)
  }
}

export function navigateTo(location: string, replace = false): void {
  if (replace) {
    window.history.replaceState(null, '', location)
  } else {
    if (getAppLocation() === location) return
    window.history.pushState({ previousLocation: getAppLocation() }, '', location)
  }
  window.dispatchEvent(new Event('taskflow:navigate'))
}
