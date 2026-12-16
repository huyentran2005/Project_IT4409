import { useMemo, useState } from 'react'
import type { ProjectSummary, Task } from '../types/task'
import { Icon } from '../components/ui/Icon'
import { SelectDropdown } from '../components/ui/SelectDropdown'
import { sortByRecentAccess } from '../utils/recentProjects'

type SortKey = 'recent' | 'deadline' | 'progress-desc' | 'progress-asc' | 'tasks-desc' | 'tasks-asc'

const sortOptions: { value: SortKey; label: string }[] = [
  { value: 'recent', label: 'Truy cập gần nhất' },
  { value: 'deadline', label: 'Deadline gần nhất' },
  { value: 'progress-desc', label: 'Tiến độ: cao đến thấp' },
  { value: 'progress-asc', label: 'Tiến độ: thấp đến cao' },
  { value: 'tasks-desc', label: 'Số công việc: nhiều đến ít' },
  { value: 'tasks-asc', label: 'Số công việc: ít đến nhiều' },
]

interface ProjectCardData {
  project: ProjectSummary
  total: number
  done: number
  progress: number
  nextDeadline: string | null
}

const formatDate = (value: string) => new Intl.DateTimeFormat('vi-VN').format(new Date(value))

function buildCard(project: ProjectSummary, tasks: Task[]): ProjectCardData {
  const projectTasks = tasks.filter((task) => task.projectId === project.id)
  const total = project.totalTasks ?? projectTasks.length
  const done = project.doneTasks ?? projectTasks.filter((task) => task.status === 'done').length
  const progress = total > 0 ? Math.round((done / total) * 100) : project.progress
  // Deadline gần nhất = ngày kết thúc sớm nhất trong các công việc chưa hoàn thành (kể cả đã quá hạn).
  const openDates = projectTasks.filter((task) => task.status !== 'done' && task.endDate).map((task) => task.endDate).sort()
  return { project, total, done, progress, nextDeadline: openDates[0] ?? null }
}

interface AllProjectsPageProps {
  projects: ProjectSummary[]
  allTasks: Task[]
  recentProjectIds: string[]
  onOpenProject: (projectId: string) => void
  onCreateProject: () => void
}

export function AllProjectsPage({ projects, allTasks, recentProjectIds, onOpenProject, onCreateProject }: AllProjectsPageProps) {
  const [sortKey, setSortKey] = useState<SortKey>('recent')

  const cards = useMemo(() => {
    const items = sortByRecentAccess(projects, recentProjectIds).map((project) => buildCard(project, allTasks))
    // Array.sort ổn định: các dự án bằng nhau giữ thứ tự "truy cập gần nhất" ở trên.
    switch (sortKey) {
      case 'deadline':
        return items.sort((a, b) => {
          if (a.nextDeadline === b.nextDeadline) return 0
          if (!a.nextDeadline) return 1
          if (!b.nextDeadline) return -1
          return a.nextDeadline < b.nextDeadline ? -1 : 1
        })
      case 'progress-desc': return items.sort((a, b) => b.progress - a.progress)
      case 'progress-asc': return items.sort((a, b) => a.progress - b.progress)
      case 'tasks-desc': return items.sort((a, b) => b.total - a.total)
      case 'tasks-asc': return items.sort((a, b) => a.total - b.total)
      default: return items
    }
  }, [projects, allTasks, recentProjectIds, sortKey])

  const today = new Date()
  today.setHours(0, 0, 0, 0)

  return (
    <main className="all-projects-page">
      <header className="all-projects-heading">
        <div><h1>Tất cả dự án</h1><p>{projects.length} dự án bạn đang tham gia.</p></div>
        <div className="all-projects-tools">
          <label className="all-projects-sort"><span>Sắp xếp</span><SelectDropdown value={sortKey} onChange={(value) => setSortKey(value as SortKey)} ariaLabel="Sắp xếp dự án" options={sortOptions} /></label>
          <button className="primary-button all-projects-create" type="button" onClick={onCreateProject}><Icon name="plus" size={16} />Tạo dự án</button>
        </div>
      </header>

      {cards.length === 0 ? (
        <div className="all-projects-empty"><p>Bạn chưa tham gia dự án nào.</p><button className="primary-button" type="button" onClick={onCreateProject}>Tạo dự án đầu tiên</button></div>
      ) : (
        <div className="all-projects-grid">
          {cards.map(({ project, total, done, progress, nextDeadline }) => {
            const overdue = nextDeadline !== null && new Date(`${nextDeadline}T23:59:59`) < new Date()
            return (
              <button className="all-projects-card" type="button" onClick={() => onOpenProject(project.id)} key={project.id}>
                <span className="all-projects-card__top">
                  <span className="all-projects-card__icon" style={{ background: project.color }} aria-hidden="true"><Icon name="folder" size={22} /></span>
                  <span className="all-projects-card__title"><strong title={project.name}>{project.name}</strong><small><code className="project-key-badge">{project.key}</code></small></span>
                </span>
                <span className="all-projects-card__meta">{total} công việc · {done} hoàn thành</span>
                <span className="all-projects-card__progress">
                  <span className="all-projects-card__bar" role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100} aria-label={`Tiến độ ${project.name}`}><i style={{ width: `${progress}%` }} /></span>
                  <b>{progress}%</b>
                </span>
                <span className={`all-projects-card__deadline ${overdue ? 'is-overdue' : ''}`}>
                  <Icon name="calendar" size={14} />
                  {nextDeadline ? `Deadline gần nhất: ${formatDate(nextDeadline)}${overdue ? ' (quá hạn)' : ''}` : 'Không có deadline đang mở'}
                </span>
              </button>
            )
          })}
        </div>
      )}
    </main>
  )
}
