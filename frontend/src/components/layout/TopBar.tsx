import { t } from '../../utils/i18n'
import { useEffect, useRef, useState } from 'react'
import { Avatar } from '../ui/Avatar'
import { Icon } from '../ui/Icon'
import { getStoredUser } from '../../utils/session'
import { NotificationMenu } from './NotificationMenu'
import type { AppNotification } from '../../services/notificationApi'
import { taskApi } from '../../services/taskApi'
import type { Task } from '../../types/task'

interface TopBarProps {
  notificationVersion: number
  projectName: string
  showProjectActions?: boolean
  onOpenProjects?: () => void
  query: string
  onQueryChange: (value: string) => void
  projectIds: ReadonlySet<string>
  onOpenTask: (task: Task) => void
  onCreate?: () => void
  onMenu: () => void
  onToggleTheme: () => void
  onProfile: () => void
  onSettings: () => void
  onLogout: () => void
  onOpenNotification: (notification: AppNotification) => Promise<void>
}

const highlightMatch = (value: string, query: string) => {
  if (!query.trim()) return value
  const matcher = new RegExp(`(${query.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'ig')
  return value.split(matcher).map((part, index) => index % 2 === 1 ? <mark key={`${part}-${index}`}>{part}</mark> : part)
}

export function TopBar({ notificationVersion, projectName, showProjectActions = true, onOpenProjects, query, onQueryChange, projectIds, onOpenTask, onCreate, onMenu, onToggleTheme, onProfile, onSettings, onLogout, onOpenNotification }: TopBarProps) {
  const [accountOpen, setAccountOpen] = useState(false)
  const accountMenuRef = useRef<HTMLDivElement>(null)
  const [searchFocused, setSearchFocused] = useState(false)
  const [searchResult, setSearchResult] = useState<{ query: string; tasks: Task[]; failed?: boolean } | null>(null)
  const [activeResult, setActiveResult] = useState(0)
  const displayUser = getStoredUser()
  useEffect(() => {
    if (!accountOpen) return
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !accountMenuRef.current?.contains(event.target)) setAccountOpen(false)
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setAccountOpen(false)
    }
    document.addEventListener('pointerdown', closeOutside, true)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeOutside, true)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [accountOpen])
  const searchQuery = query.trim()
  const dropdownOpen = searchFocused && searchQuery.length > 0
  useEffect(() => {
    if (!dropdownOpen) return
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      taskApi.getAllTasks(searchQuery, controller.signal)
        .then((tasks) => {
          if (!controller.signal.aborted) setSearchResult({ query: searchQuery, tasks })
        })
        .catch(() => {
          if (!controller.signal.aborted) setSearchResult({ query: searchQuery, tasks: [], failed: true })
        })
    }, 400)
    return () => { window.clearTimeout(timer); controller.abort() }
  }, [dropdownOpen, searchQuery])
  const currentSearch = searchResult?.query === searchQuery ? searchResult : null
  const results = currentSearch?.tasks.filter((task) => task.projectId && projectIds.has(task.projectId)).slice(0, 10) ?? []
  const chooseTask = (task: Task) => {
    onQueryChange('')
    setSearchFocused(false)
    onOpenTask(task)
  }
  const handleSearchKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (!dropdownOpen) return
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActiveResult((index) => Math.min(index + 1, Math.max(results.length - 1, 0)))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActiveResult((index) => Math.max(index - 1, 0))
    } else if (event.key === 'Enter' && results[activeResult]) {
      event.preventDefault()
      chooseTask(results[activeResult])
    } else if (event.key === 'Escape') {
      setSearchFocused(false)
    }
  }
  return (
    <header className="topbar">
      <button className="icon-button menu-button" onClick={onMenu} aria-label={t("Mở menu")}><Icon name="list" /></button>
      <div className="topbar__crumb">{showProjectActions && <>{onOpenProjects ? <button type="button" className="topbar__crumb-link" onClick={onOpenProjects} title={t("Quay lại danh sách tất cả dự án")}>{t("Dự án")}</button> : <span>{t("Dự án")}</span>}<Icon name="chevron" size={13} /><strong>{projectName}</strong></>}</div>
      <div className="global-search-wrap" onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setSearchFocused(false)
      }}>
      <label className="global-search">
        <Icon name="search" size={18} />
        <input value={query} onFocus={() => setSearchFocused(true)} onChange={(event) => { if (event.target.value.trim() !== searchQuery) setSearchResult(null); onQueryChange(event.target.value); setActiveResult(0) }} onKeyDown={handleSearchKeyDown} placeholder={t("Tìm mã hoặc tên task...")} role="combobox" aria-expanded={dropdownOpen} aria-controls="task-search-results" />
        <kbd>⌘ K</kbd>
      </label>
      {dropdownOpen && <div className="task-search-results" id="task-search-results" role="listbox">
        {results.length ? results.map((task, index) => <button key={task.id} className={index === activeResult ? 'active' : ''} role="option" aria-selected={index === activeResult} onMouseDown={(event) => event.preventDefault()} onClick={() => chooseTask(task)}>
          <span className="task-search-result__main"><strong>{highlightMatch(task.key, query)}</strong><span>{highlightMatch(task.title, query)}</span></span>
          <span className="task-search-result__meta"><span>{task.projectName ?? t("Dự án")}</span><span>{task.status === 'done' ? t("Hoàn thành") : task.status === 'in-progress' ? t("Đang làm") : task.status === 'review' ? t("Đang duyệt") : t("Cần làm")}</span></span>
        </button>) : <p className="task-search-empty" role="status">{!currentSearch ? t("Đang tìm…") : currentSearch.failed ? t("Không thể tìm công việc lúc này.") : t("Không tìm thấy task")}</p>}
      </div>}
      </div>
      <div className="topbar__actions">
        <button className="icon-button" onClick={onToggleTheme} aria-label={t("Đổi giao diện")}><Icon name="sun" /></button>
        <NotificationMenu version={notificationVersion} key={displayUser.id} onOpenTask={onOpenNotification} />
        {showProjectActions && onCreate && <button className="create-button" onClick={onCreate}><Icon name="plus" size={17} />{t("Tạo công việc")}</button>}
        <div className="account-menu" ref={accountMenuRef}><button className="account-trigger" aria-expanded={accountOpen} onClick={() => setAccountOpen((value) => !value)}><Avatar user={displayUser} size={34} /><span>{displayUser.name}</span><Icon name="chevron" size={14} /></button>{accountOpen && <div className="account-popover">
          <header><Avatar user={displayUser} size={45} /><div><strong>{displayUser.name}</strong><small>{displayUser.email}</small><i>{t("THÀNH VIÊN")}</i></div></header>
          <nav><button onClick={() => { setAccountOpen(false); onProfile() }}><Icon name="user" size={18} />{t("Hồ sơ cá nhân")}<Icon name="chevron" size={14} /></button><button onClick={() => { setAccountOpen(false); onSettings() }}><Icon name="settings" size={18} />{t("Cài đặt")}<Icon name="chevron" size={14} /></button><button className="account-logout" onClick={onLogout}><Icon name="logout" size={18} />{t("Đăng xuất")}</button></nav>
        </div>}</div>
      </div>
    </header>
  )
}
