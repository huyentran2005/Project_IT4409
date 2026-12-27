import { t } from '../../utils/i18n'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { ProjectSummary, Task, TimesheetInput } from '../../types/task'
import { localDateKey } from '../../utils/date'
import { normalizeText } from '../../utils/text'
import { Icon } from '../ui/Icon'
import { SelectDropdown } from '../ui/SelectDropdown'
import { useDrawerResize } from '../../hooks/useDrawerResize'

interface LogTimeDrawerProps {
  projects: ProjectSummary[]
  /** Công việc của mọi dự án; được lọc theo dự án đang chọn. */
  tasks: Task[]
  defaultProjectId?: string
  defaultTaskId?: string
  onClose: () => void
  onSubmit: (taskId: string, input: TimesheetInput) => Promise<void>
}

/** Form "Thêm bản ghi timesheet": chọn dự án → chọn công việc (gõ để lọc, không phân biệt dấu/hoa thường) → ngày, giờ, OT, ghi chú. */
export function LogTimeDrawer({ projects, tasks, defaultProjectId, defaultTaskId, onClose, onSubmit }: LogTimeDrawerProps) {
  const { width, startResize } = useDrawerResize(560)
  const defaultTask = tasks.find((task) => task.id === defaultTaskId && projects.some((project) => project.id === task.projectId))
  const [projectId, setProjectId] = useState(defaultTask?.projectId ?? (defaultProjectId && projects.some((item) => item.id === defaultProjectId) ? defaultProjectId : ''))
  const [taskId, setTaskId] = useState(defaultTask?.id ?? '')
  const [taskQuery, setTaskQuery] = useState(defaultTask ? `${defaultTask.key} · ${defaultTask.title}` : '')
  const [listOpen, setListOpen] = useState(false)
  const [highlight, setHighlight] = useState(0)
  const [date, setDate] = useState(localDateKey)
  const [hours, setHours] = useState('')
  const [overtime, setOvertime] = useState(false)
  const [note, setNote] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const combo = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = previousOverflow }
  }, [])

  const projectOpen = projects.some((project) => project.id === projectId)
  const projectTasks = useMemo(() => projectOpen ? tasks.filter((task) => task.projectId === projectId) : [], [tasks, projectId, projectOpen])
  const selectedTask = projectTasks.find((task) => task.id === taskId)
  const matches = useMemo(() => {
    // Đã chọn xong thì hiện đủ danh sách; đang gõ thì lọc theo chữ nhập
    const needle = selectedTask && taskQuery === `${selectedTask.key} · ${selectedTask.title}` ? '' : normalizeText(taskQuery.trim())
    if (!needle) return projectTasks
    return projectTasks.filter((task) => normalizeText(`${task.key} ${task.title}`).includes(needle))
  }, [projectTasks, taskQuery, selectedTask])

  useEffect(() => {
    const closeOutside = (event: PointerEvent) => { if (!combo.current?.contains(event.target as Node)) setListOpen(false) }
    document.addEventListener('pointerdown', closeOutside)
    return () => document.removeEventListener('pointerdown', closeOutside)
  }, [])

  const changeProject = (next: string) => {
    setProjectId(next)
    setTaskId('')
    setTaskQuery('')
    setListOpen(false)
  }
  const chooseTask = (task: Task) => {
    setTaskId(task.id)
    setTaskQuery(`${task.key} · ${task.title}`)
    setListOpen(false)
  }
  const onTaskKey = (event: React.KeyboardEvent) => {
    if (event.key === 'ArrowDown') { event.preventDefault(); setListOpen(true); setHighlight((value) => Math.min(value + 1, matches.length - 1)) }
    else if (event.key === 'ArrowUp') { event.preventDefault(); setHighlight((value) => Math.max(value - 1, 0)) }
    else if (event.key === 'Enter' && listOpen && matches[highlight]) { event.preventDefault(); chooseTask(matches[highlight]) }
    else if (event.key === 'Escape') setListOpen(false)
  }

  const hoursValue = Number(hours.replace(',', '.'))
  const valid = Boolean(selectedTask && date && hours && hoursValue > 0 && hoursValue <= 24)

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!valid) return
    setError('')
    setSubmitting(true)
    try {
      await onSubmit(taskId, { date, hours: hoursValue, isOvertime: overtime, note: note.trim() })
      onClose()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("Không thể ghi nhận giờ làm. Vui lòng thử lại."))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <>
      <button className="drawer-scrim" onClick={onClose} aria-label={t("Đóng")} />
      <aside className="timelog-drawer" style={{ width: `min(${width}px, 100vw)`, '--drawer-width': `min(${width}px, 100vw)` } as React.CSSProperties} aria-label={t("Thêm bản ghi timesheet")} onPointerDown={(event) => { const edge = event.currentTarget.getBoundingClientRect().left; if (event.clientX - edge <= 28) startResize(event) }}>
        <div className="drawer-resize-handle" onPointerDown={startResize} role="separator" aria-label={t("Kéo để thay đổi chiều rộng sidebar")} />
        <header className="timelog-drawer__header"><button className="icon-button" onClick={onClose} aria-label={t("Đóng")}><Icon name="close" /></button><h2>{t("Thêm bản ghi timesheet")}</h2></header>
        <form className="timelog-form" onSubmit={submit}>
          <label>{t("Dự án")} <b>*</b>
            <SelectDropdown value={projectOpen ? projectId : ''} onChange={changeProject} ariaLabel={t("Chọn dự án")} placeholder={t("— Chọn dự án —")} options={[{ value: '', label: t("— Chọn dự án —") }, ...projects.map((project) => ({ value: project.id, label: project.name }))]} />
          </label>
          <div className="timelog-field">
            <span className="timelog-label">{t("Ghi giờ cho công việc")} <b>*</b></span>
            <div className="task-combobox" ref={combo}>
              <input
                value={projectOpen ? taskQuery : ''}
                disabled={!projectOpen}
                placeholder={projectOpen ? t("Gõ để tìm công việc…") : t("Chọn dự án trước")}
                onChange={(event) => { setTaskQuery(event.target.value); setTaskId(''); setListOpen(true); setHighlight(0) }}
                onFocus={() => setListOpen(true)}
                onKeyDown={onTaskKey}
                role="combobox"
                aria-expanded={listOpen && projectOpen}
                aria-controls="timelog-task-list"
                aria-autocomplete="list"
              />
              <i className="task-combobox__caret" aria-hidden />
              {listOpen && projectOpen && (
                <ul id="timelog-task-list" role="listbox">
                  {matches.map((task, index) => (
                    <li key={task.id} role="option" aria-selected={task.id === taskId} className={index === highlight ? 'active' : ''}
                      onPointerDown={(event) => { event.preventDefault(); chooseTask(task) }} onMouseEnter={() => setHighlight(index)}>
                      <strong>{task.key}</strong> · {task.title}
                    </li>
                  ))}
                  {!matches.length && <li className="empty">{projectTasks.length ? t("Không có công việc nào khớp.") : t("Dự án chưa có công việc nào để ghi giờ.")}</li>}
                </ul>
              )}
            </div>
          </div>
          <div className="timelog-form__row">
            <label>{t("Ngày")} <b>*</b><input type="date" value={date} onChange={(event) => setDate(event.target.value)} required /></label>
            <label>{t("Số giờ")} <b>*</b><input type="number" inputMode="decimal" step="0.25" min="0.25" max="24" value={hours} onChange={(event) => setHours(event.target.value)} placeholder="VD: 1.5" required /></label>
          </div>
          <label className="timelog-ot"><input type="checkbox" checked={overtime} onChange={(event) => setOvertime(event.target.checked)} /><span><strong>{t("Giờ OT")}</strong><small>{t("Làm ngoài giờ hành chính hoặc cuối tuần. Giờ OT không tính vào cảnh báo quá 8h/ngày.")}</small></span></label>
          <label>{t("Ghi chú")}<textarea value={note} onChange={(event) => setNote(event.target.value)} maxLength={2000} placeholder="VD: Debug callback, review PR…" /></label>
          {projectId && !projectOpen
            ? <p className="auth-error" role="alert">{t("Bạn không còn quyền ghi giờ trong dự án đã chọn.")}</p>
            : error && <p className="auth-error" role="alert">{error}</p>}
          <footer className="timelog-form__actions"><button type="button" className="text-button" onClick={onClose}>{t("Hủy")}</button><button className="primary-button" type="submit" disabled={!valid || submitting}>{submitting ? t("Đang ghi...") : t("Ghi nhận")}</button></footer>
        </form>
      </aside>
    </>
  )
}
