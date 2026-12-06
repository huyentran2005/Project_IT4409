import { getLocale, getWeekdayLabels, t } from '../utils/i18n'
import { useEffect, useState } from 'react'
import { taskApi } from '../services/taskApi'
import { getTaskAssignees, type BoardData, type ProjectSummary, type Task, type TimesheetEntry } from '../types/task'
import { Icon } from '../components/ui/Icon'
import { getStoredUser } from '../utils/session'

const dateKey = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
const formatMinutes = (minutes: number) => `${Math.floor(minutes / 60)}h ${minutes % 60}m`

export function MyTasksPage({ board, projects, allTasks, timesheetVersion = 0, onOpenTask }: { board: BoardData; projects: ProjectSummary[]; allTasks: Task[]; timesheetVersion?: number; onOpenTask: (task: Task) => void }) {
  const activeUserId = getStoredUser().id
  const now = new Date()
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const weekEnd = new Date(today); weekEnd.setDate(today.getDate() + 7); weekEnd.setHours(23, 59, 59, 999)
  const weekStart = new Date(today); weekStart.setDate(today.getDate() - ((today.getDay() + 6) % 7)); weekStart.setHours(0, 0, 0, 0)
  const last14Days = Array.from({ length: 14 }, (_, index) => { const date = new Date(today); date.setDate(today.getDate() - (13 - index)); return date })
  const sourceTasks = allTasks.length > 0 ? allTasks : board.columns.flatMap((column) => column.tasks)
  const tasks = sourceTasks.filter((task) => getTaskAssignees(task).some((member) => member.id === activeUserId))
  const openTasks = tasks.filter((task) => task.status !== 'done')
  const overdue = openTasks.filter((task) => new Date(`${task.endDate}T23:59:59`) < now)
  const dueThisWeek = openTasks.filter((task) => new Date(`${task.endDate}T23:59:59`) >= today && new Date(`${task.endDate}T23:59:59`) <= weekEnd)
  const inProgress = tasks.filter((task) => task.status === 'in-progress')
  const completed = tasks.filter((task) => task.status === 'done' && task.completedAt && new Date(task.completedAt) >= last14Days[0])
  const todayTasks = tasks.filter((task) => task.endDate === dateKey(today))
  // Giờ làm của tôi trong tuần: lấy từ API timesheet (Board không còn mang theo từng bản ghi)
  const [weekEntries, setWeekEntries] = useState<TimesheetEntry[]>([])
  const weekFrom = dateKey(weekStart)
  const weekTo = dateKey(weekEnd)
  useEffect(() => {
    taskApi.listMyTimesheets({ dateFrom: weekFrom, dateTo: weekTo, limit: 500 })
      .then((result) => setWeekEntries(result.entries))
      .catch(() => setWeekEntries([]))
  }, [weekFrom, weekTo, timesheetVersion])
  const timesheets = weekEntries.filter((entry) => new Date(entry.startTime) >= weekStart && new Date(entry.startTime) <= weekEnd)
  const loggedMinutes = timesheets.reduce((sum, item) => sum + item.minutes, 0)
  const weekdays = getWeekdayLabels()
  const dailyMinutes = weekdays.map((_, index) => timesheets.filter((item) => ((new Date(item.startTime).getDay() + 6) % 7) === index).reduce((sum, item) => sum + item.minutes, 0))
  const maxMinutes = Math.max(...dailyMinutes, 1)
  const dailyCompleted = last14Days.map((date) => completed.filter((task) => task.completedAt && dateKey(new Date(task.completedAt)) === dateKey(date)).length)
  const maxCompleted = Math.max(...dailyCompleted, 1)

  const projectBreakdown = projects.map((project) => {
    const count = openTasks.filter((task) => task.projectId === project.id).length
    const percent = openTasks.length > 0 ? Math.round((count / openTasks.length) * 100) : 0
    return { id: project.id, name: project.name, color: project.color, count, percent }
  }).filter((item) => item.count > 0 || projects.length <= 3)

  return (
    <main className="dashboard-page my-work-page">
      <header className="dashboard-heading"><div><h1>{t("Công việc của tôi")}</h1><p>{t("Theo dõi deadline, tiến độ và thời gian làm việc cá nhân trên tất cả dự án.")}</p></div></header>

      <section className="work-stats">
        <article className="work-stat work-stat--danger"><i><Icon name="flag" size={20} /></i><small>{overdue.length}</small><strong>{overdue.length}</strong><span>{t("Quá hạn")}</span><p>{t("cần xử lý ngay")}</p></article>
        <article><i><Icon name="calendar" size={20} /></i><small>—</small><strong>{dueThisWeek.length}</strong><span>{t("Đến hạn tuần này")}</span><p>{t("trong 7 ngày tới")}</p></article>
        <article><i><Icon name="chart" size={20} /></i><small>▲ {inProgress.length}</small><strong>{inProgress.length}</strong><span>{t("Đang làm")}</span><p>In Progress</p></article>
        <article><i><Icon name="check" size={20} /></i><small>—</small><strong>{completed.length}</strong><span>{t("Hoàn thành")}</span><p>{t("trong 14 ngày qua")}</p></article>
      </section>

      <section className="work-grid">
        <article className="dashboard-panel today-panel"><header><h2>{t("Công việc hôm nay (")}{todayTasks.length})</h2></header>{todayTasks.length ? todayTasks.map((task) => <button className="dashboard-task-row" onClick={() => onOpenTask(task)} key={task.id}><span><strong>{task.title}</strong><small>{task.key}{task.projectName ? ` · ${task.projectName}` : ''}</small></span><i className={`status-pill status-pill--${task.status}`}>{task.status}</i></button>) : <div className="empty-dashboard">{t("Hôm nay bạn không có task nào đến hạn.")}</div>}</article>
        <article className="dashboard-panel project-donut-panel">
          <header><h2>{t("Task theo dự án")}</h2></header>
          <div className="donut-content">
            <div className="donut" style={{ '--donut-value': `${openTasks.length ? 360 : 0}deg` } as React.CSSProperties}>
              <span><strong>{openTasks.length}</strong><small>{t("task mở")}</small></span>
            </div>
            <div>
              {projectBreakdown.map((item) => (
                <p key={item.id}><i style={{ background: item.color }} />{item.name}<strong>{item.percent}% ({item.count})</strong></p>
              ))}
              <small>{openTasks.length} {t("task đang mở trên")} {projects.length} {t("dự án.")}</small>
            </div>
          </div>
        </article>
        <article className="dashboard-panel timesheet-chart"><header><h2>{t("Timesheet tuần này")}</h2></header><div className="chart-total"><strong>{formatMinutes(loggedMinutes)}</strong><span>{t("tuần này")}</span></div><div className="bar-chart">{dailyMinutes.map((minutes, index) => <div className="chart-bar" data-tooltip={`${weekdays[index]}: ${formatMinutes(minutes)}`} key={weekdays[index]}><span style={{ height: `${Math.max(minutes / maxMinutes * 100, 2)}%` }} /><small>{weekdays[index]}</small></div>)}</div></article>
        <article className="dashboard-panel completion-chart"><header><h2>{t("Hoàn thành 14 ngày qua")}</h2></header><div className="chart-total"><strong>{completed.length}</strong><span>{t("task hoàn thành")}</span></div><div className="completion-bars">{dailyCompleted.map((count, index) => <div className="completion-bar chart-bar" data-tooltip={`${new Intl.DateTimeFormat(getLocale()).format(last14Days[index])}: ${count} task`} key={dateKey(last14Days[index])}><span style={{ height: `${Math.max(count / maxCompleted * 100, 3)}%` }} /><small>{index % 3 === 1 || index === 13 ? `${last14Days[index].getDate()}/${last14Days[index].getMonth() + 1}` : ''}</small></div>)}</div></article>
        <article className="dashboard-panel activity-panel"><header><h2>{t("Hoạt động gần đây")}</h2></header>{timesheets.slice(0, 4).map((entry) => <div className="activity-row" key={entry.id}><i><Icon name="check" size={15} /></i><span><strong>{entry.note}</strong><small>{entry.user.name} · {new Intl.DateTimeFormat(getLocale()).format(new Date(entry.startTime))}</small></span><b>{Math.floor(entry.minutes / 60)}h {entry.minutes % 60}m</b></div>)}</article>
      </section>
    </main>
  )
}
