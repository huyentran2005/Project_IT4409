import { useEffect, useMemo, useRef, useState } from 'react'
import { t } from '../../utils/i18n'
import type { PageSection } from '../../utils/navigation'
import { Icon } from '../ui/Icon'
import type { ProjectSummary } from '../../types/task'

function getProjectInitials(name: string, key: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean)
  if (words.length >= 2) return `${words[0][0]}${words[1][0]}`.toUpperCase()
  return (words[0] ?? key).trim().slice(0, 2).toUpperCase()
}

interface AppSidebarProps {
  open: boolean
  activeSection: string
  activeProjectId: string
  projects: ProjectSummary[]
  pinnedProjectIds: string[]
  onTogglePin: (projectId: string) => void
  onNavigate: (label: PageSection) => void
  onSelectProject: (projectId: string) => void
  onToggleHidden: () => void
  onClose: () => void
}

export function AppSidebar({ open, activeSection, activeProjectId, projects, pinnedProjectIds, onTogglePin, onNavigate, onSelectProject, onToggleHidden, onClose }: AppSidebarProps) {
  const [projectsExpanded, setProjectsExpanded] = useState(true)
  const [pinMenuOpen, setPinMenuOpen] = useState(false)
  const [pinQuery, setPinQuery] = useState('')
  const [popoverPos, setPopoverPos] = useState<{ top: number; left: number }>({ top: 180, left: 256 })
  const pinTriggerRef = useRef<HTMLButtonElement>(null)
  const pinPopoverRef = useRef<HTMLDivElement>(null)
  const pinInputRef = useRef<HTMLInputElement>(null)

  const pinnedProjects = useMemo(
    () => pinnedProjectIds
      .map((id) => projects.find((project) => project.id === id))
      .filter((project): project is ProjectSummary => Boolean(project)),
    [pinnedProjectIds, projects],
  )

  const filteredProjects = useMemo(() => {
    const keyword = pinQuery.trim().toLowerCase()
    if (!keyword) return projects
    return projects.filter((project) =>
      `${project.name} ${project.key}`.toLowerCase().includes(keyword),
    )
  }, [projects, pinQuery])

  const openPinMenu = () => {
    if (pinMenuOpen) {
      setPinMenuOpen(false)
      return
    }
    const trigger = pinTriggerRef.current
    if (trigger) {
      const rect = trigger.getBoundingClientRect()
      const popoverWidth = 286
      const popoverMaxHeight = 320
      const fitsRight = rect.right + 12 + popoverWidth <= window.innerWidth
      const left = fitsRight ? rect.right + 12 : Math.max(12, window.innerWidth - popoverWidth - 12)
      const top = Math.max(12, Math.min(rect.top - 4, window.innerHeight - popoverMaxHeight - 12))
      setPopoverPos({ top, left })
    }
    setPinQuery('')
    setPinMenuOpen(true)
  }

  useEffect(() => {
    if (!pinMenuOpen) return
    const timer = window.setTimeout(() => pinInputRef.current?.focus(), 0)
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node
      if (pinPopoverRef.current?.contains(target) || pinTriggerRef.current?.contains(target)) return
      setPinMenuOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPinMenuOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [pinMenuOpen])

  const isProjectsActive = activeSection === 'Tất cả dự án'
    || (activeSection === 'Dự án' && !pinnedProjectIds.includes(activeProjectId))

  const handleOpenProjects = () => {
    setProjectsExpanded(true)
    onNavigate('Tất cả dự án')
  }

  return (
    <>
      <aside className={`sidebar ${open ? 'sidebar--open' : ''}`}>
        <div className="brand">
          <span className="brand__mark"><span /><span /><span /></span>
          <span className="brand__name">TaskFlow</span>
          <button className="sidebar-toggle" onClick={onToggleHidden} aria-label={t("Ẩn thanh bên")} title={t("Ẩn thanh bên")}><Icon name="chevron" size={17} /></button>
        </div>

        <nav className="sidebar__nav" aria-label={t("Điều hướng chính")}>
          <div className="nav-group">
            <button
              className={`nav-item ${activeSection === 'Tổng quan' ? 'nav-item--active' : ''}`}
              onClick={() => onNavigate('Tổng quan')}
            >
              <Icon name="grid" size={19} />
              <span>{t("Tổng quan")}</span>
            </button>

            <button
              className={`nav-item ${activeSection === 'Công việc của tôi' ? 'nav-item--active' : ''}`}
              onClick={() => onNavigate('Công việc của tôi')}
            >
              <Icon name="check" size={19} />
              <span>{t("Công việc của tôi")}</span>
            </button>

            <div className="nav-projects">
              <div className={`nav-item nav-item--split ${isProjectsActive ? 'nav-item--active' : ''}`}>
                <button
                  type="button"
                  className="nav-item__main"
                  onClick={handleOpenProjects}
                >
                  <Icon name="folder" size={19} />
                  <span>{t("Dự án")}</span>
                </button>
                <button
                  type="button"
                  className={`nav-item__chevron${projectsExpanded ? ' is-open' : ''}`}
                  onClick={() => {
                    setProjectsExpanded((value) => {
                      if (value) setPinMenuOpen(false)
                      return !value
                    })
                  }}
                  aria-label={projectsExpanded ? t("Thu gọn danh sách dự án") : t("Mở rộng danh sách dự án")}
                  aria-expanded={projectsExpanded}
                >
                  <Icon name="chevron" size={15} />
                </button>
              </div>

              {projectsExpanded && (
                <div className="nav-projects__tree">
                  {pinnedProjects.map((project) => {
                    const active = activeSection === 'Dự án' && activeProjectId === project.id
                    return (
                      <button
                        type="button"
                        key={project.id}
                        className={`nav-project-pin-item${active ? ' is-active' : ''}`}
                        onClick={() => { setPinMenuOpen(false); onSelectProject(project.id) }}
                      >
                        <span
                          className="nav-project-mini-avatar"
                          style={{ '--project-accent': project.color } as React.CSSProperties}
                          aria-hidden="true"
                        >
                          {getProjectInitials(project.name, project.key)}
                        </span>
                        <span className="nav-project-pin-item__name" title={project.name}>{project.name}</span>
                      </button>
                    )
                  })}

                  <button
                    ref={pinTriggerRef}
                    type="button"
                    className={`nav-pin-trigger${pinMenuOpen ? ' is-open' : ''}`}
                    onClick={openPinMenu}
                    aria-expanded={pinMenuOpen}
                    aria-haspopup="dialog"
                  >
                    <Icon name="plus" size={14} />
                    <span>{t("Ghim dự án")}</span>
                  </button>
                </div>
              )}
            </div>

            <button
              className={`nav-item ${activeSection === 'Timesheet' ? 'nav-item--active' : ''}`}
              onClick={() => onNavigate('Timesheet')}
            >
              <Icon name="clock" size={19} />
              <span>{t("Timesheet")}</span>
            </button>
          </div>
        </nav>

        <div className="sidebar__footer">
          <button className="help-card" type="button"
            aria-current={activeSection === 'Hướng dẫn sử dụng' ? 'page' : undefined}
            onClick={() => onNavigate('Hướng dẫn sử dụng')}>
            <span className="help-card__icon" aria-hidden="true">?</span>
            <span className="help-card__copy"><strong>{t("Cần trợ giúp?")}</strong><small>{t("Xem hướng dẫn sử dụng")}</small></span>
            <Icon name="chevron" size={15} />
          </button>
        </div>
      </aside>

      {pinMenuOpen && (
        <div
          ref={pinPopoverRef}
          className="pin-project-popover"
          role="dialog"
          aria-label={t("Ghim dự án")}
          style={{ top: popoverPos.top, left: popoverPos.left }}
        >
          <label className="pin-project-popover__search">
            <Icon name="search" size={15} />
            <input
              ref={pinInputRef}
              type="text"
              value={pinQuery}
              onChange={(event) => setPinQuery(event.target.value)}
              placeholder={t("Tìm dự án theo tên hoặc mã...")}
            />
          </label>
          <div className="pin-project-popover__caption">{t("Chọn để ghim / bỏ ghim")}</div>
          <div className="pin-project-popover__list">
            {filteredProjects.map((project) => {
              const pinned = pinnedProjectIds.includes(project.id)
              return (
                <button
                  type="button"
                  key={project.id}
                  className={`pin-project-popover__item${pinned ? ' is-pinned' : ''}`}
                  onClick={() => onTogglePin(project.id)}
                >
                  <span
                    className="nav-project-mini-avatar"
                    style={{ '--project-accent': project.color } as React.CSSProperties}
                    aria-hidden="true"
                  >
                    {getProjectInitials(project.name, project.key)}
                  </span>
                  <span className="pin-project-popover__name">{project.name}</span>
                  <span className="pin-project-popover__key">{project.key}</span>
                  {pinned && <Icon name="check" size={14} className="pin-project-popover__check" />}
                </button>
              )
            })}
            {filteredProjects.length === 0 && (
              <div className="pin-project-popover__empty">{t("Không tìm thấy dự án phù hợp.")}</div>
            )}
          </div>
        </div>
      )}

      {open && <button className="sidebar-scrim" aria-label={t("Đóng menu")} onClick={onClose} />}
    </>
  )
}
