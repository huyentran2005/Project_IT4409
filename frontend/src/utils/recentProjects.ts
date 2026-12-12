import { useMemo, useSyncExternalStore } from 'react'
import type { ProjectSummary } from '../types/task'
import { getStoredUser } from './session'

export const RECENT_PROJECT_LIMIT = 4
const MAX_STORED = 30
const listeners = new Set<() => void>()

// Lịch sử truy cập lưu theo từng tài khoản trên trình duyệt này.
const storageKey = () => `taskflow-recent-projects:${getStoredUser().id || 'guest'}`

const readRaw = () => {
  try {
    return localStorage.getItem(storageKey()) ?? ''
  } catch {
    return ''
  }
}

const parse = (raw: string): string[] => {
  try {
    const value = JSON.parse(raw || '[]') as unknown
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : []
  } catch {
    return []
  }
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  window.addEventListener('storage', listener)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', listener)
  }
}

export function recordProjectAccess(projectId: string) {
  const current = parse(readRaw())
  if (current[0] === projectId) return
  const next = [projectId, ...current.filter((id) => id !== projectId)].slice(0, MAX_STORED)
  try {
    localStorage.setItem(storageKey(), JSON.stringify(next))
  } catch {
    // Không lưu được (chế độ riêng tư, hết dung lượng): bỏ qua, danh sách vẫn hiển thị theo thứ tự mặc định.
  }
  listeners.forEach((listener) => listener())
}

/** Danh sách id dự án, mới truy cập nhất đứng đầu. */
export function useRecentProjectIds(): string[] {
  const raw = useSyncExternalStore(subscribe, readRaw, () => '')
  return useMemo(() => parse(raw), [raw])
}

/** Sắp xếp toàn bộ dự án: dự án truy cập gần nhất trước, dự án chưa từng mở giữ thứ tự gốc. */
export function sortByRecentAccess(projects: ProjectSummary[], recentIds: string[]): ProjectSummary[] {
  const rank = new Map(recentIds.map((id, index) => [id, index]))
  return projects
    .map((project, index) => ({ project, index }))
    .sort((a, b) => (rank.get(a.project.id) ?? Infinity) - (rank.get(b.project.id) ?? Infinity) || a.index - b.index)
    .map((item) => item.project)
}

export function pickRecentProjects(projects: ProjectSummary[], recentIds: string[], limit = RECENT_PROJECT_LIMIT): ProjectSummary[] {
  return sortByRecentAccess(projects, recentIds).slice(0, limit)
}
