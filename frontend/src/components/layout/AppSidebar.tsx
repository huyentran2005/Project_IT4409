import { useState } from 'react'
import { Icon } from '../ui/Icon'
import type { ProjectSummary } from '../../types/task'
import { pickRecentProjects, RECENT_PROJECT_LIMIT } from '../../utils/recentProjects'

const navigation = [
  { icon: 'grid', label: 'Tổng quan' },
  { icon: 'check', label: 'Công việc của tôi' },
  { icon: 'clock', label: 'Timesheet' },
]

interface AppSidebarProps {
  open: boolean
  activeSection: string
  activeProjectId: string
  projects: ProjectSummary[]
  recentProjectIds: string[]
  onNavigate: (label: string) => void
  onSelectProject: (projectId: string) => void
  onCreateProject: () => void
  onToggleHidden: () => void
  onClose: () => void
}

export function AppSidebar({ open, activeSection, activeProjectId, projects, recentProjectIds, onNavigate, onSelectProject, onCreateProject, onToggleHidden, onClose }: AppSidebarProps) {
  const [showAll, setShowAll] = useState(false)
  const visibleProjects = showAll ? projects : pickRecentProjects(projects, recentProjectIds)
  return (
    <>
      <aside className={`sidebar ${open ? 'sidebar--open' : ''}`}>
        <div className="brand">
          <span className="brand__mark"><span /><span /><span /></span>
          <span className="brand__name">TaskFlow</span>
          <button className="sidebar-toggle" onClick={onToggleHidden} aria-label="Ẩn thanh bên" title="Ẩn thanh bên"><Icon name="chevron" size={17} /></button>
        </div>

        <nav className="sidebar__nav" aria-label="Điều hướng chính">
          <div className="nav-group">
            {navigation.map((link) => (
              <button className={`nav-item ${activeSection === link.label ? 'nav-item--active' : ''}`} onClick={() => onNavigate(link.label)} key={link.label}>
                <Icon name={link.icon} size={19} />
                <span>{link.label}</span>
              </button>
            ))}
          </div>

          <div className="nav-section">
            <div className="nav-section__heading">
              <span>Dự án</span>
              <button onClick={onCreateProject} aria-label="Tạo dự án"><Icon name="plus" size={16} /></button>
            </div>
            {visibleProjects.map((project) => (
              <button className={`project-link ${activeSection === 'Dự án' && activeProjectId === project.id ? 'project-link--active' : ''}`} onClick={() => { onSelectProject(project.id); onNavigate('Dự án') }} key={project.id}>
                <span className="project-dot" style={{ background: project.color }} />
                <span>{project.name}</span>
              </button>
            ))}
            {projects.length > RECENT_PROJECT_LIMIT && (
              <button className="project-link project-link--more" onClick={() => setShowAll((value) => !value)} aria-expanded={showAll}>
                <span className="project-more-icon"><Icon name="chevron" size={14} /></span>
                <span>{showAll ? 'Thu gọn' : `Xem tất cả (${projects.length})`}</span>
              </button>
            )}
          </div>
        </nav>

        <div className="sidebar__footer">
          <div className="help-card">
            <span className="help-card__icon">?</span>
            <div><strong>Cần trợ giúp?</strong><small>Xem hướng dẫn sử dụng</small></div>
            <Icon name="chevron" size={15} />
          </div>
        </div>
      </aside>
      {open && <button className="sidebar-scrim" aria-label="Đóng menu" onClick={onClose} />}
    </>
  )
}
