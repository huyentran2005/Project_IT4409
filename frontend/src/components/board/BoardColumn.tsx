import { t } from '../../utils/i18n'
import type { BoardColumn as BoardColumnType, Task, TaskStatus } from '../../types/task'
import { Icon } from '../ui/Icon'
import { TaskCard } from './TaskCard'

interface BoardColumnProps {
  readOnly: boolean
  column: BoardColumnType
  onOpenTask: (task: Task) => void
  onMoveTask: (taskId: string, status: TaskStatus) => void
  onDeleteTask: (taskId: string) => void
  onQuickAdd: (status: TaskStatus) => void
}

export function BoardColumn({ column, readOnly, onOpenTask, onMoveTask, onDeleteTask, onQuickAdd }: BoardColumnProps) {
  return (
    <section className="board-column" onDragOver={readOnly ? undefined : (event) => event.preventDefault()} onDrop={readOnly ? undefined : (event) => onMoveTask(event.dataTransfer.getData('text/task-id'), column.id)}>
      <header className="column-header">
        <div><span className="column-dot" style={{ background: column.accent }} /><h2>{t(column.title)}</h2><span className="column-count">{column.tasks.length}</span></div>
        <div>{column.limit && <span className="column-limit">{t("Tối đa")} {column.limit}</span>}</div>
      </header>
      <div className="column-tasks">
        {column.tasks.map((task) => <TaskCard task={task} readOnly={readOnly} onOpen={onOpenTask} onDelete={onDeleteTask} key={task.id} />)}
        {!readOnly && column.tasks.length === 0 && <div className="empty-column">{t("Thả công việc vào đây")}</div>}
      </div>
      {!readOnly && <button className="quick-add" onClick={() => onQuickAdd(column.id)}><Icon name="plus" size={16} />{t("Thêm công việc")}</button>}
    </section>
  )
}
