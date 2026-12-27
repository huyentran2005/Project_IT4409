import { useMemo, useState } from 'react'
import type { ProjectSummary, Task } from '../types/task'
import { Icon } from '../components/ui/Icon'
import { ProjectArchiveButton } from '../components/projects/ProjectArchiveButton'
import { SelectDropdown } from '../components/ui/SelectDropdown'
import { sortByRecentAccess } from '../utils/recentProjects'
import { getLocale, t } from '../utils/i18n'

type ProjectStage = 'backlog' | 'development' | 'done' | 'archived'
type StatusFilter = 'all' | ProjectStage

const statusOptions: { value: StatusFilter; label: string }[] = [
  { value: 'all', label: 'Mọi trạng thái' },
  { value: 'backlog', label: 'Chờ thực hiện' },
  { value: 'development', label: 'Đang chạy' },
  { value: 'done', label: 'Hoàn thành' },
  { value: 'archived', label: 'Đã đóng' },
]

const groupMeta: { stage: ProjectStage; title: string; badge: string; icon: string }[] = [
  { stage: 'backlog', title: 'Chờ thực hiện', badge: 'Chờ thực hiện', icon: 'inbox' },
  { stage: 'development', title: 'Đang phát triển', badge: 'Đang chạy', icon: 'play' },
  { stage: 'done', title: 'Hoàn thành', badge: 'Hoàn thành', icon: 'check' },
  { stage: 'archived', title: 'Đã đóng', badge: 'Đã đóng', icon: 'lock' },
]

interface ProjectCardData {
  project: ProjectSummary
  stage: ProjectStage
  startDate: string | null
  endDate: string | null
}

const formatDate = (value: string) => {
  const date = new Date(`${value.slice(0, 10)}T00:00:00`)
  if (Number.isNaN(date.getTime())) return value
  return new Intl.DateTimeFormat(getLocale(), { day: 'numeric', month: 'numeric', year: 'numeric' }).format(date)
}

function getProjectInitials(name: string, key: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean)
  if (words.length >= 2) {
    return `${words[0][0]}${words[1][0]}`.toUpperCase()
  }
  const clean = (words[0] ?? key).trim()
  return clean.slice(0, 2).toUpperCase()
}

function buildCard(project: ProjectSummary, tasks: Task[]): ProjectCardData {
  const projectTasks = tasks.filter((task) => task.projectId === project.id)
  const total = project.totalTasks ?? projectTasks.length
  const done = project.doneTasks ?? projectTasks.filter((task) => task.status === 'done').length
  const hasActive = projectTasks.some((task) => task.status === 'in-progress' || task.status === 'review')

  let stage: ProjectStage = 'backlog'
  if (project.isArchived) {
    stage = 'archived'
  } else if (total > 0 && done >= total) {
    stage = 'done'
  } else if (hasActive || (done > 0 && done < total)) {
    stage = 'development'
  }

  const starts = projectTasks.map((task) => task.startDate?.slice(0, 10)).filter((d): d is string => Boolean(d)).sort()
  const ends = projectTasks.map((task) => task.endDate?.slice(0, 10)).filter((d): d is string => Boolean(d)).sort()

  return {
    project,
    stage,
    startDate: starts[0] ?? null,
    endDate: ends[ends.length - 1] ?? null,
  }
}

interface AllProjectsPageProps {
  projects: ProjectSummary[]
  allTasks: Task[]
  recentProjectIds: string[]
  pinnedProjectIds: string[]
  onTogglePin: (projectId: string) => void
  onOpenProject: (projectId: string) => void
  onCreateProject: () => void
  onArchive: (projectId: string, isArchived: boolean) => Promise<void>
}

export function AllProjectsPage({ projects, allTasks, recentProjectIds, pinnedProjectIds, onTogglePin, onOpenProject, onCreateProject, onArchive }: AllProjectsPageProps) {
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')

  const cards = useMemo(() => {
    const ordered = sortByRecentAccess(projects, recentProjectIds)
    const built = ordered.map((project) => buildCard(project, allTasks))
    const keyword = search.trim().toLowerCase()

    return built
      .filter((item) => {
        if (statusFilter !== 'all' && item.stage !== statusFilter) return false
        if (keyword) {
          const hay = `${item.project.name} ${item.project.key} ${item.project.description}`.toLowerCase()
          if (!hay.includes(keyword)) return false
        }
        return true
      })
      .sort((a, b) => Number(pinnedProjectIds.includes(b.project.id)) - Number(pinnedProjectIds.includes(a.project.id)))
  }, [projects, allTasks, recentProjectIds, pinnedProjectIds, search, statusFilter])

  const groups = useMemo(
    () => groupMeta
      .map((meta) => ({ ...meta, items: cards.filter((item) => item.stage === meta.stage) }))
      .filter((group) => group.items.length > 0),
    [cards],
  )

  const hasFilters = Boolean(search.trim() || statusFilter !== 'all')

  return (
    <main className="all-projects-page">
      <header className="all-projects-heading">
        <div>
          <h1>{t("Dự án")}</h1>
          <p>{t("Quản lý toàn bộ dự án bạn tạo và tham gia.")}</p>
        </div>
        <button className="primary-button all-projects-create" type="button" onClick={onCreateProject}>
          <Icon name="plus" size={16} />
          {t("Tạo dự án mới")}
        </button>
      </header>

      <section className="all-projects-filters" aria-label={t("Bộ lọc dự án")}>
        <label className="all-projects-search">
          <Icon name="search" size={16} />
          <input
            type="text"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t("Tìm theo tên dự án")}
          />
        </label>
        <SelectDropdown
          className="all-projects-status-select"
          value={statusFilter}
          onChange={(value) => setStatusFilter(value as StatusFilter)}
          ariaLabel={t("Trạng thái dự án")}
          options={statusOptions.map(({ value, label }) => ({ value, label: t(label) }))}
        />
        {hasFilters && (
          <button
            type="button"
            className="all-projects-clear"
            onClick={() => { setSearch(''); setStatusFilter('all') }}
          >
            {t("Xóa lọc")}
          </button>
        )}
      </section>

      {projects.length === 0 ? (
        <div className="all-projects-empty">
          <p>{t("Bạn chưa tham gia dự án nào.")}</p>
          <button className="primary-button" type="button" onClick={onCreateProject}>
            {t("Tạo dự án đầu tiên")}
          </button>
        </div>
      ) : groups.length === 0 ? (
        <div className="all-projects-empty">
          <p>{t("Không tìm thấy dự án nào phù hợp với bộ lọc.")}</p>
          <button
            className="secondary-button"
            type="button"
            onClick={() => { setSearch(''); setStatusFilter('all') }}
          >
            {t("Xóa bộ lọc")}
          </button>
        </div>
      ) : (
        <div className="project-groups">
          {groups.map((group) => (
            <section className="project-group" key={group.stage} aria-label={t(group.title)}>
              <header className="project-group__header">
                <h2>{t(group.title)}</h2>
                <span className="project-group__count">{group.items.length}</span>
                <i className="project-group__line" aria-hidden="true" />
              </header>

              <div className="all-projects-grid">
                {group.items.map(({ project, stage, startDate, endDate }) => {
                  const isPinned = pinnedProjectIds.includes(project.id)
                  const initials = getProjectInitials(project.name, project.key)
                  const dateRange = startDate && endDate
                    ? `${formatDate(startDate)} → ${formatDate(endDate)}`
                    : startDate
                      ? formatDate(startDate)
                      : t("Chưa có lịch")

                  return (
                    <article key={project.id} className="all-projects-card">
                      <div className="all-projects-card__top">
                        <span
                          className="all-projects-card__avatar"
                          style={{
                            '--project-accent': project.color,
                          } as React.CSSProperties}
                          aria-hidden="true"
                        >
                          {initials}
                        </span>
                        <button type="button" className="all-projects-card__title" onClick={() => onOpenProject(project.id)}>
                          <strong title={`${project.name} (${project.key})`}>{project.name}</strong>
                        </button>
                        <span className={`project-status-pill project-status-pill--${stage}`}>
                          <Icon name={group.icon} size={12} />
                          {t(group.badge)}
                        </span>
                      </div>

                      <p className="all-projects-card__desc">
                        {project.description?.trim() || t("Chưa có mô tả.")}
                      </p>

                      <div className="all-projects-card__footer">
                        <div className="all-projects-card__footer-meta">
                          <span className="all-projects-card__meta-item">
                            <Icon name="calendar" size={14} />
                            <span>{dateRange}</span>
                          </span>
                          <span className="all-projects-card__meta-item">
                            <Icon name="users" size={14} />
                            <span>{project.members.length} {t("thành viên")}</span>
                          </span>
                        </div>
                        <ProjectArchiveButton project={project} onChange={onArchive} />
                        <button
                          type="button"
                          className={`all-projects-card__pin${isPinned ? ' is-pinned' : ''}`}
                          aria-label={isPinned ? t("Bỏ ghim dự án") : t("Ghim dự án")}
                          aria-pressed={isPinned}
                          title={isPinned ? t("Bỏ ghim khỏi thanh bên") : t("Ghim lên thanh bên")}
                          onClick={() => onTogglePin(project.id)}
                        >
                          <Icon name="pin" size={15} />
                        </button>
                      </div>
                    </article>
                  )
                })}
              </div>
            </section>
          ))}
        </div>
      )}
    </main>
  )
}
