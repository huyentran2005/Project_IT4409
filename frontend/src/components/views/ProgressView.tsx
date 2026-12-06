import { t } from '../../utils/i18n'
import { getTaskAssignees, type BoardColumn, type Task } from '../../types/task'
import { Avatar } from '../ui/Avatar'

export function ProgressView({ columns, tasks }: { columns: BoardColumn[]; tasks: Task[] }) {
  const total = tasks.length
  const done = tasks.filter((task) => task.status === 'done').length
  const completion = total ? Math.round(done / total * 100) : 0
  const loggedMinutes = tasks.reduce((sum, task) => sum + task.loggedMinutes, 0)
  const averageLoggedMinutes = total ? Math.round(loggedMinutes / total) : 0
  const loggedByUser = new Map<string, number>()
  for (const task of tasks) for (const [userId, minutes] of Object.entries(task.loggedByUser)) loggedByUser.set(userId, (loggedByUser.get(userId) ?? 0) + minutes)
  const assignees = Array.from(new Map(tasks.flatMap(getTaskAssignees).map((member) => [member.id, member])).values())

  return (
    <section className="progress-view" aria-label={t("Tiến độ dự án")}>
      <div className="progress-kpis"><article><span>{t("Hoàn thành")}</span><strong>{completion}%</strong><small>{done}/{total} {t("công việc")}</small></article><article><span>{t("Thời gian đã log")}</span><strong>{Math.floor(loggedMinutes / 60)}h {loggedMinutes % 60}m</strong><small>{t("Tổng từ timesheet")}</small></article><article><span>{t("Trung bình mỗi công việc")}</span><strong>{Math.floor(averageLoggedMinutes / 60)}h {averageLoggedMinutes % 60}m</strong><small>{t("Dựa trên")} {total} {t("công việc")}</small></article></div>
      <div className="progress-panels">
        <article className="progress-panel"><header><h2>{t("Tiến độ theo trạng thái")}</h2><span>{total} {t("công việc")}</span></header><div className="status-progress-list">{columns.map((column) => { const value = total ? Math.round(column.tasks.length / total * 100) : 0; return <div key={column.id}><div><span><i style={{ background: column.accent }} />{t(column.title)}</span><strong>{column.tasks.length} <small>({value}%)</small></strong></div><div className="status-progress"><span style={{ width: `${value}%`, background: column.accent }} /></div></div> })}</div></article>
        <article className="progress-panel"><header><h2>{t("Khối lượng thành viên")}</h2><span>{assignees.length} {t("người")}</span></header><div className="workload-list">{assignees.map((user) => { const count = tasks.filter((task) => getTaskAssignees(task).some((member) => member.id === user.id)).length; return <div key={user.id}><Avatar user={user} size={31} /><span><strong>{user.name}</strong><small>{count} {t("công việc được giao ·")} {Math.floor((loggedByUser.get(user.id) ?? 0) / 60)}h {(loggedByUser.get(user.id) ?? 0) % 60}{t("m đã log")}</small></span><div><i style={{ width: `${Math.min(count / Math.max(total, 1) * 200, 100)}%` }} /></div></div> })}</div></article>
      </div>
    </section>
  )
}
