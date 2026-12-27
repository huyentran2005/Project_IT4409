import { getLocale, t } from '../../utils/i18n'
import { useEffect, useRef, useState } from 'react'
import { getTaskAssignees, type Task, type TaskPriority, type TaskPropertiesUpdate, type TaskStatus, type TimesheetEntry, type TimesheetInput, type UserSummary } from '../../types/task'
import { Avatar } from '../ui/Avatar'
import { Icon } from '../ui/Icon'
import { SelectDropdown } from '../ui/SelectDropdown'
import { DeleteConfirmDialog } from '../ui/DeleteConfirmDialog'
import { ReviewerPicker } from './ReviewerPicker'
import { AssigneePicker } from './AssigneePicker'
import { getStoredUser } from '../../utils/session'
import { useDrawerResize } from '../../hooks/useDrawerResize'
import { localDateKey } from '../../utils/date'
import { escapeRegExp, normalizeText } from '../../utils/text'

const statusOptions: { id: TaskStatus; label: string }[] = [
  { id: 'backlog', label: 'Cần làm' },
  { id: 'in-progress', label: 'Đang làm' },
  { id: 'review', label: 'Đang duyệt' },
  { id: 'done', label: 'Hoàn thành' },
]

const formatDate = (date: string) => new Intl.DateTimeFormat(getLocale()).format(new Date(date))
const formatTime = (date: string) => new Intl.DateTimeFormat(getLocale(), { hour: '2-digit', minute: '2-digit' }).format(new Date(date))
function toLocalDateTime(value: string): string {
  const date = new Date(value)
  const time = [date.getHours(), date.getMinutes(), date.getSeconds()].map((part) => String(part).padStart(2, '0')).join(':')
  return `${localDateKey(date)}T${time}`
}

const formatDuration = (minutes: number) => `${Math.floor(minutes / 60)}h ${minutes % 60}m`

interface TaskDrawerProps {
  readOnly: boolean
  canManageTask: boolean
  task: Task
  members: UserSummary[]
  reviewRequested: boolean
  overdueReasonRequired: boolean
  onClose: () => void
  onMove: (status: TaskStatus) => Promise<boolean>
  onReviewerChange: (reviewer: UserSummary) => Promise<boolean>
  onUpdateProperties: (properties: TaskPropertiesUpdate) => Promise<boolean>
  onDelete: () => Promise<boolean>
  onLogTime: (input: TimesheetInput) => Promise<boolean>
  onEditTime: (entryId: string, input: TimesheetInput) => Promise<boolean>
  onDeleteTime: (entryId: string) => Promise<boolean>
  onAddComment: (body: string, mentionIds: string[]) => Promise<boolean>
  onDeleteComment: (commentId: string) => Promise<boolean>
}

export function TaskDrawer({ readOnly, canManageTask, task, members, reviewRequested, overdueReasonRequired, onClose, onMove, onReviewerChange, onUpdateProperties, onDelete, onLogTime, onEditTime, onDeleteTime, onAddComment, onDeleteComment }: TaskDrawerProps) {
  const canEdit = !readOnly && canManageTask
  const currentUser = getStoredUser()
  const { width, startResize } = useDrawerResize(490)

  useEffect(() => {
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = previousOverflow }
  }, [])
  const [saving, setSaving] = useState(false)
  const savingRef = useRef(false)
  const saveAction = async (action: () => Promise<boolean>) => {
    if (savingRef.current) return false
    savingRef.current = true
    setSaving(true)
    try { return await action() }
    finally { savingRef.current = false; setSaving(false) }
  }
  const [activeTab, setActiveTab] = useState<'timesheet' | 'comments'>('timesheet')
  const [menuOpen, setMenuOpen] = useState(false)
  const [logging, setLogging] = useState(false)
  const [editingEntryId, setEditingEntryId] = useState<string | null>(null)
  const [startTime, setStartTime] = useState('')
  const [endTime, setEndTime] = useState('')
  const [note, setNote] = useState('')
  const [commentBody, setCommentBody] = useState('')
  const [overtime, setOvertime] = useState(false)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState('')
  const [pendingDeletion, setPendingDeletion] = useState<{ kind: 'time' | 'comment'; id: string } | null>(null)
  // @nhắc tên: gõ @ để mở danh sách thành viên, lọc không phân biệt dấu/hoa thường
  const [mention, setMention] = useState<{ start: number; query: string } | null>(null)
  const [mentionIndex, setMentionIndex] = useState(0)
  const commentRef = useRef<HTMLTextAreaElement>(null)
  const mentionCandidates = mention
    ? members.filter((member) => member.id !== currentUser.id && normalizeText(`${member.name} ${member.email}`).includes(normalizeText(mention.query.trim()))).slice(0, 6)
    : []
  const onCommentChange = (value: string, caret: number) => {
    setCommentBody(value)
    const before = value.slice(0, caret)
    const at = before.lastIndexOf('@')
    const query = at >= 0 ? before.slice(at + 1) : ''
    if (at >= 0 && (at === 0 || /\s/.test(before[at - 1])) && query.length <= 30 && !/[@\n]/.test(query)) {
      setMention({ start: at, query })
      setMentionIndex(0)
    } else setMention(null)
  }
  const pickMention = (member: UserSummary) => {
    const caret = commentRef.current?.selectionStart ?? commentBody.length
    if (!mention) return
    const inserted = `@${member.name} `
    setCommentBody(commentBody.slice(0, mention.start) + inserted + commentBody.slice(caret))
    setMention(null)
    const position = mention.start + inserted.length
    window.requestAnimationFrame(() => { commentRef.current?.focus(); commentRef.current?.setSelectionRange(position, position) })
  }
  const onCommentKey = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (!mention || !mentionCandidates.length) return
    if (event.key === 'ArrowDown') { event.preventDefault(); setMentionIndex((value) => (value + 1) % mentionCandidates.length) }
    else if (event.key === 'ArrowUp') { event.preventDefault(); setMentionIndex((value) => (value - 1 + mentionCandidates.length) % mentionCandidates.length) }
    else if (event.key === 'Enter' || event.key === 'Tab') { event.preventDefault(); pickMention(mentionCandidates[mentionIndex]) }
    else if (event.key === 'Escape') setMention(null)
  }
  const renderCommentBody = (body: string) => {
    const names = members.map((member) => member.name).filter(Boolean).sort((a, b) => b.length - a.length)
    if (!names.length) return body
    const pattern = new RegExp(`(@(?:${names.map(escapeRegExp).join('|')}))`, 'g')
    return body.split(pattern).map((part, index) => index % 2 === 1 ? <span className="mention" key={index}>{part}</span> : part)
  }
  const [draft, setDraft] = useState<Partial<TaskPropertiesUpdate>>({})
  const changeField = <K extends keyof TaskPropertiesUpdate>(field: K, value: TaskPropertiesUpdate[K]) =>
    setDraft((current) => ({ ...current, [field]: value }))
  const description = draft.description ?? task.description
  const priority = draft.priority ?? task.priority
  const assigneeIds = draft.assigneeIds ?? getTaskAssignees(task).map((member) => member.id)
  const startDate = draft.startDate ?? task.startDate
  const taskEndDate = draft.endDate ?? task.endDate
  const overdueReason = draft.overdueReason ?? task.overdueReason ?? ''
  const acceptanceResult = draft.acceptanceResult ?? task.acceptanceResult ?? ''
  const totalMinutes = task.loggedMinutes
  const overdueReference = task.completedAt ? new Date(task.completedAt) : new Date()
  const isOverdue = overdueReference > new Date(`${taskEndDate}T23:59:59`)
  const originalAssigneeIds = getTaskAssignees(task).map((member) => member.id)
  const propertiesChanged = description !== task.description
    || priority !== task.priority
    || assigneeIds.join(',') !== originalAssigneeIds.join(',')
    || startDate !== task.startDate
    || taskEndDate !== task.endDate
    || overdueReason !== (task.overdueReason ?? '')
    || acceptanceResult !== (task.acceptanceResult ?? '')
  const propertiesValid = Boolean(description.trim() && startDate && taskEndDate && taskEndDate >= startDate)

  const saveProperties = async () => {
    const properties = {
      description: description.trim(), priority, assigneeIds, startDate, endDate: taskEndDate,
      overdueReason: overdueReason.trim(), acceptanceResult: acceptanceResult.trim(),
    }
    if (!properties.description || !properties.startDate || properties.endDate < properties.startDate) return
    if (!await saveAction(() => onUpdateProperties(properties))) return
    setDraft({})
  }
  const deleteTask = () => {
    setMenuOpen(false)
    void saveAction(onDelete)
  }

  const runAction = async (action: () => Promise<boolean>) => {
    setActionError('')
    setBusy(true)
    try {
      if (!await action()) setActionError(t("Không thể lưu thay đổi. Vui lòng thử lại."))
    } catch (reason) {
      setActionError(reason instanceof Error ? reason.message : t("Thao tác thất bại. Vui lòng thử lại."))
    } finally {
      setBusy(false)
    }
  }

  const clearTimeDraft = () => {
    setEditingEntryId(null)
    setStartTime('')
    setEndTime('')
    setNote('')
    setOvertime(false)
    setLogging(false)
  }

  const editEntry = (entry: TimesheetEntry) => {
    setEditingEntryId(entry.id)
    setStartTime(toLocalDateTime(entry.startTime))
    setEndTime(toLocalDateTime(entry.endTime))
    setNote(entry.note)
    setOvertime(Boolean(entry.isOvertime))
    setLogging(true)
  }

  const submitTime = async (event: React.FormEvent) => {
    event.preventDefault()
    const start = new Date(startTime)
    const end = new Date(endTime)
    const minutes = Math.floor((end.getTime() - start.getTime()) / 60000)
    if (!canEdit || !Number.isFinite(minutes) || minutes <= 0 || !note.trim()) return
    void runAction(async () => {
      const input = { startTime: start.toISOString(), endTime: end.toISOString(), note: note.trim(), isOvertime: overtime }
      const saved = editingEntryId ? await onEditTime(editingEntryId, input) : await onLogTime(input)
      if (!saved) return false
      clearTimeDraft()
      return true
    })
  }

  const submitComment = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!commentBody.trim()) return
    void runAction(async () => {
      const mentionIds = members.filter((member) => member.id !== currentUser.id && commentBody.includes(`@${member.name}`)).map((member) => member.id)
      if (!await onAddComment(commentBody.trim(), mentionIds)) return false
      setCommentBody('')
      return true
    })
  }

  const removeEntry = (entryId: string) => {
    setPendingDeletion({ kind: 'time', id: entryId })
  }
  const removeComment = (commentId: string) => {
    setPendingDeletion({ kind: 'comment', id: commentId })
  }
  const deletingTime = pendingDeletion?.kind === 'time'
  const deleteError = deletingTime ? t("Không thể xóa bản ghi.") : t("Không thể xóa bình luận.")

  return (
    <>
      <button className="drawer-scrim" onClick={onClose} aria-label={t("Đóng chi tiết")} />
      <aside className="task-drawer" style={{ width: `min(${width}px, 92vw)`, '--drawer-width': `min(${width}px, 92vw)` } as React.CSSProperties} aria-label={t("Chi tiết công việc")} onPointerDown={(event) => { const edge = event.currentTarget.getBoundingClientRect().left; if (event.pointerType === 'mouse' && window.matchMedia('(min-width: 901px)').matches && event.clientX - edge <= 28) startResize(event) }}>
        <div className="drawer-resize-handle" onPointerDown={startResize} role="separator" aria-label={t("Kéo để thay đổi chiều rộng sidebar")} />
        <div className="drawer-header"><span>{task.key}</span><div className="drawer-actions">{canEdit && <div className="drawer-menu"><button className="icon-button" onClick={() => setMenuOpen((value) => !value)} aria-label={t("Tùy chọn công việc")} aria-expanded={menuOpen}><Icon name="more" /></button>{menuOpen && <div className="task-card__menu"><button onClick={deleteTask}><Icon name="trash" size={15} />{t("Xóa công việc")}</button></div>}</div>}<button className="icon-button" onClick={onClose} aria-label={t("Đóng")}><Icon name="close" /></button></div></div>
        <fieldset className="drawer-content" disabled={saving} style={{ border: 0, margin: 0, minWidth: 0 }}>
          {saving && <p role="status">{t("Đang lưu...")}</p>}
          <span className={`task-type task-type--${task.type}`}>{task.type.toUpperCase()}</span>
          <h2>{task.title}</h2>
          {readOnly && <p className="project-closed"><Icon name="lock" size={15} />{t("Dự án đã đóng · Chỉ xem")}</p>}
          <fieldset className="detail-grid" disabled={!canEdit} style={{ border: 0, padding: 0, marginInline: 0, minWidth: 0 }}>
            <span>{t("Mô tả")}</span><textarea className="task-property-input" required value={description} onChange={(event) => changeField('description', event.target.value)} placeholder={t("Nhập mô tả công việc...")} />
            <span>{t("Trạng thái")}</span><SelectDropdown value={task.status} onChange={(value) => void saveAction(() => onMove(value as TaskStatus))} ariaLabel={t("Trạng thái công việc")} options={statusOptions.map((status) => ({ value: status.id, label: t(status.label) }))} />
            <span>{t("Người thực hiện")}</span><AssigneePicker members={members} selectedIds={assigneeIds} onChange={(ids) => changeField('assigneeIds', ids)} />
            {(task.status === 'review' || reviewRequested || task.reviewer) && <><span>{t("Người duyệt")}</span><ReviewerPicker members={members} reviewer={task.reviewer} required={reviewRequested || task.status === 'review'} onChange={(reviewer) => { void saveAction(() => onReviewerChange(reviewer)) }} /></>}
            <span>{t("Ưu tiên")}</span><SelectDropdown value={priority} onChange={(value) => changeField('priority', value as TaskPriority)} ariaLabel={t("Mức độ ưu tiên")} options={[['urgent', t("Khẩn cấp")], ['high', t('Cao')], ['medium', t("Trung bình")], ['low', t("Thấp")]].map(([value, label]) => ({ value, label }))} />
            <span>{t("Thời gian đã log")}</span><strong>{formatDuration(totalMinutes)}</strong>
            <span>{t("Ngày bắt đầu")}</span><input className="task-property-date" type="date" required value={startDate} max={taskEndDate} onChange={(event) => changeField('startDate', event.target.value)} /><span>{t("Ngày kết thúc")}</span><input className="task-property-date" type="date" required value={taskEndDate} min={startDate} onChange={(event) => changeField('endDate', event.target.value)} />
            {isOverdue && <><span className="detail-label--overdue">{t("Lý do quá hạn")}</span><div className="overdue-reason-field"><textarea className="task-property-input task-property-input--overdue" required={overdueReasonRequired} aria-invalid={overdueReasonRequired && !overdueReason.trim()} value={overdueReason} onChange={(event) => changeField('overdueReason', event.target.value)} placeholder={t("Nhập nguyên nhân công việc hoàn thành trễ...")} />{overdueReasonRequired && !overdueReason.trim() && <small>{t("Bắt buộc nhập lý do trước khi chuyển trạng thái.")}</small>}</div></>}
            <span>{t("Kết quả nghiệm thu")}</span><textarea className="task-property-input" value={acceptanceResult} onChange={(event) => changeField('acceptanceResult', event.target.value)} placeholder={t("Nhập kết quả bàn giao hoặc nhận xét nghiệm thu...")} />
            {canEdit && <><span /><div className="task-property-actions"><button className="secondary-button" type="button" disabled={!propertiesChanged || !propertiesValid || (overdueReasonRequired && !overdueReason.trim())} onClick={saveProperties}>{overdueReasonRequired ? t("Lưu lý do và chuyển trạng thái") : t("Lưu thay đổi")}</button></div></>}
          </fieldset>

          <nav className="task-detail-tabs"><button className={activeTab === 'timesheet' ? 'active' : ''} onClick={() => setActiveTab('timesheet')}>Timesheet <span>{task.timesheets.length}</span></button><button className={activeTab === 'comments' ? 'active' : ''} onClick={() => setActiveTab('comments')}>{t("Bình luận")} <span>{task.commentItems.length}</span></button></nav>

          {activeTab === 'timesheet' && <section className="timesheet-section">
            <div className="timesheet-toolbar"><div><Icon name="calendar" size={16} /><span>{t("Đã log")}</span><strong>{formatDuration(totalMinutes)}</strong></div>{canEdit && <button className="primary-button" onClick={() => { if (logging) clearTimeDraft(); else setLogging(true) }}><Icon name="plus" size={16} />{t("Ghi nhận giờ")}</button>}</div>
            {canEdit && logging && <form className="time-log-form" onSubmit={submitTime}><label>{t("Bắt đầu")}<input type="datetime-local" step={1} required value={startTime} onChange={(event) => setStartTime(event.target.value)} /></label><label>{t("Kết thúc")}<input type="datetime-local" step={1} required min={startTime} value={endTime} onChange={(event) => setEndTime(event.target.value)} /></label><label className="time-note">{t("Nội dung")}<input required value={note} onChange={(event) => setNote(event.target.value)} placeholder={t("Bạn đã làm gì?")} /></label><label className="time-overtime"><input type="checkbox" checked={overtime} onChange={(event) => setOvertime(event.target.checked)} />{t("Giờ OT (ngoài giờ hành chính / cuối tuần)")}</label><button className="primary-button" type="submit" disabled={busy}>{busy ? t("Đang lưu...") : editingEntryId ? t("Lưu thay đổi") : t("Lưu thời gian")}</button></form>}
            {actionError && <p className="auth-error" role="alert">{actionError}</p>}
            {task.timesheets.length ? <div className="timesheet-list">{task.timesheets.map((entry) => <div className="timesheet-entry" key={entry.id}><Avatar user={entry.user} size={28} /><div><strong>{entry.note || t("Không có ghi chú")}{entry.isOvertime && <em className="ot-badge">OT</em>}</strong><span>{entry.user.name} · {formatDate(entry.startTime)}</span></div><time>{formatTime(entry.startTime)}–{formatTime(entry.endTime)}<strong>{formatDuration(entry.minutes)}</strong></time>{!readOnly && entry.user.id === currentUser.id && <div className="time-entry-actions">{canEdit && <button type="button" className="icon-button" onClick={() => editEntry(entry)} aria-label={t("Sửa bản ghi thời gian")} disabled={busy}><Icon name="edit" size={15} /></button>}<button type="button" className="icon-button entry-delete" onClick={() => removeEntry(entry.id)} aria-label={t("Xóa bản ghi")} disabled={busy}><Icon name="trash" size={15} /></button></div>}</div>)}</div> : <div className="empty-timesheet">{t("Chưa có thời gian làm việc được ghi nhận.")}</div>}
          </section>}

          {activeTab === 'comments' && <section className="comment-section">
            {!readOnly && <form className="comment-form" onSubmit={submitComment}><Avatar user={currentUser} size={31} /><div className="comment-input">{mention && mentionCandidates.length > 0 && <ul className="mention-popover" role="listbox" aria-label={t("Nhắc đến thành viên")}>{mentionCandidates.map((member, index) => <li key={member.id} role="option" aria-selected={index === mentionIndex} className={index === mentionIndex ? 'active' : ''} onPointerDown={(event) => { event.preventDefault(); pickMention(member) }} onMouseEnter={() => setMentionIndex(index)}><Avatar user={member} size={22} /><span>{member.name}</span><small>{member.email}</small></li>)}</ul>}<textarea ref={commentRef} value={commentBody} onChange={(event) => onCommentChange(event.target.value, event.target.selectionStart)} onKeyDown={onCommentKey} placeholder={t("Viết bình luận... gõ @ để nhắc đến thành viên")} /></div><button className="primary-button" type="submit" disabled={!commentBody.trim() || busy}>{t("Gửi")}</button></form>}
            {actionError && <p className="auth-error" role="alert">{actionError}</p>}
            <div className="comment-list">{task.commentItems.map((comment) => <article key={comment.id}><Avatar user={comment.author} size={32} /><div><header><strong>{comment.author.name}</strong><time>{formatDate(comment.createdAt)} · {formatTime(comment.createdAt)}</time></header><p>{renderCommentBody(comment.body)}</p></div>{!readOnly && comment.author.id === currentUser.id && <button type="button" className="icon-button entry-delete" onClick={() => removeComment(comment.id)} aria-label={t("Xóa bình luận")} disabled={busy}><Icon name="trash" size={15} /></button>}</article>)}{!task.commentItems.length && <div className="empty-timesheet">{t("Chưa có bình luận nào.")}</div>}</div>
          </section>}
        </fieldset>
      </aside>
      {pendingDeletion && (
        <DeleteConfirmDialog
          title={deletingTime ? t("Xóa bản ghi thời gian này?") : t("Xóa bình luận này?")}
          description={t("Hành động này không thể hoàn tác.")}
          confirmLabel={deletingTime ? t("Xóa bản ghi") : t("Xóa bình luận")}
          errorMessage={deleteError}
          onClose={() => setPendingDeletion(null)}
          onConfirm={async () => {
            const remove = deletingTime ? onDeleteTime : onDeleteComment
            if (!await remove(pendingDeletion.id)) throw new Error(deleteError)
          }}
        />
      )}
    </>
  )
}
