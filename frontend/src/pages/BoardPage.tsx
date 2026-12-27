import { getLocale, t } from '../utils/i18n'
import { useEffect, useState } from 'react'
import type { BoardData, BoardFilter, Task, TaskStatus, UserSummary } from '../types/task'
import type { Meeting, MeetingDraft } from '../types/meeting'
import type { ProjectDocument } from '../types/project'
import { meetingApi } from '../services/meetingApi'
import { projectApi } from '../services/projectApi'
import type { ProjectLocation, ProjectView } from '../utils/navigation'
import { BoardColumn } from '../components/board/BoardColumn'
import { CreateMeetingModal } from '../components/meetings/CreateMeetingModal'
import { ProjectArchiveButton } from '../components/projects/ProjectArchiveButton'
import { ProjectSettingsDrawer } from '../components/projects/ProjectSettingsDrawer'
import { CalendarView } from '../components/views/CalendarView'
import { ProgressView } from '../components/views/ProgressView'
import { TaskListView } from '../components/views/TaskListView'
import { SystemLogView } from '../components/views/SystemLogView'
import { MemberEvaluationView } from '../components/views/MemberEvaluationView'
import { Avatar } from '../components/ui/Avatar'
import { Icon } from '../components/ui/Icon'
import { ProjectChatWidget } from '../components/chat/ProjectChatWidget'

interface BoardPageProps {
  projectLocation?: ProjectLocation
  onViewChange: (view: ProjectView, options?: ProjectLocation) => void
  chatSettingsVersion: number
  connectionVersion: number
  meetingVersion: number
  documentVersion: number
  memberVersion: number
  board: BoardData
  columns: BoardData['columns']
  filter: BoardFilter
  onFilter: (filter: BoardFilter) => void
  onOpenTask: (task: Task) => void
  onMoveTask: (taskId: string, status: TaskStatus) => void
  onDeleteTask: (taskId: string) => void
  onArchive: (projectId: string, isArchived: boolean) => Promise<void>
  onCreate: (status?: TaskStatus) => void
  onMembersChange: (members: UserSummary[]) => void
  onTasksChanged: (projectId: string) => void
}

const filters: { id: BoardFilter; label: string }[] = [
  { id: 'all', label: 'Tất cả' }, { id: 'mine', label: 'Của tôi' },
  { id: 'priority', label: 'Ưu tiên cao' }, { id: 'due-soon', label: 'Sắp đến hạn' },
]

function formatMeetingDate(date: string): string {
  return new Intl.DateTimeFormat(getLocale()).format(new Date(`${date}T00:00:00`))
}

export function BoardPage({ board, projectLocation, onViewChange, onArchive, columns, filter, onFilter, onOpenTask, onMoveTask, onDeleteTask, onCreate, onMembersChange, chatSettingsVersion, connectionVersion, meetingVersion, documentVersion, memberVersion, onTasksChanged }: BoardPageProps) {
  const readOnly = board.project.isArchived
  const canManageTasks = !readOnly && board.project.canManageTasks !== false
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [meetingOpen, setMeetingOpen] = useState(false)
  const [editingMeeting, setEditingMeeting] = useState<Meeting | null>(null)
  const [meetingNotice, setMeetingNotice] = useState('')
  const activeView = projectLocation?.view ?? 'board'
  const [meetings, setMeetings] = useState<Meeting[]>([])
  const [localMeetingVersion, setLocalMeetingVersion] = useState(0)
  const [localDocumentVersion, setLocalDocumentVersion] = useState(0)
  const [documents, setDocuments] = useState<ProjectDocument[]>([])
  const focusedMeeting = meetings.find((meeting) => meeting.id === projectLocation?.meetingId)
  const calendarDate = focusedMeeting?.date ?? projectLocation?.date
  const [filtersOpen, setFiltersOpen] = useState(false)
  const total = board.columns.reduce((sum, column) => sum + column.tasks.length, 0)
  const done = board.columns.find((column) => column.id === 'done')?.tasks.length ?? 0
  const visibleTasks = columns.flatMap((column) => column.tasks)
  useEffect(() => {
    if (activeView !== 'calendar') return
    let active = true
    meetingApi.list(board.project.id)
      .then((items) => { if (active) setMeetings(items) })
      .catch(() => undefined)
    return () => { active = false }
  }, [activeView, board.project.id, connectionVersion, meetingVersion, localMeetingVersion])
  useEffect(() => {
    if (readOnly || !settingsOpen) return
    let active = true
    projectApi.getDocuments(board.project.id)
      .then((items) => { if (active) setDocuments(items) })
      .catch(() => undefined)
    return () => { active = false }
  }, [board.project.id, readOnly, settingsOpen, connectionVersion, documentVersion, localDocumentVersion])
  const deleteDocument = async (document: ProjectDocument) => {
    await projectApi.deleteDocument(board.project.id, document.id)
    setDocuments((current) => current.filter((item) => item.id !== document.id))
    setLocalDocumentVersion((version) => version + 1)
  }
  const uploadDocument = async (file: File) => {
    const created = await projectApi.uploadDocument(board.project.id, file)
    setDocuments((current) => [created, ...current.filter((item) => item.id !== created.id)])
    setLocalDocumentVersion((version) => version + 1)
  }
  const reprocessDocument = async (document: ProjectDocument) => {
    await projectApi.reprocessDocument(board.project.id, document.id)
    setLocalDocumentVersion((version) => version + 1)
  }
  const createMeeting = async (draft: MeetingDraft) => {
    const meeting = await meetingApi.create(board.project.id, draft)
    setMeetings((current) => [...current.filter((item) => item.id !== meeting.id), meeting])
    setLocalMeetingVersion((version) => version + 1)
    setMeetingNotice(t("Đã tạo “{0}” lúc {1}, ngày {2}", meeting.title, meeting.startTime, formatMeetingDate(meeting.date)))
    onViewChange('calendar', { date: meeting.date, meetingId: meeting.id })
  }
  const updateMeeting = async (draft: MeetingDraft) => {
    if (!editingMeeting) return
    const updated = await meetingApi.update(board.project.id, editingMeeting.id, draft)
    setMeetings((current) => current.map((item) => (item.id === updated.id ? updated : item)))
    setLocalMeetingVersion((version) => version + 1)
    setMeetingNotice(t("Đã lưu thay đổi “{0}” ({1}), ngày {2}", updated.title, `${updated.startTime}–${updated.endTime}`, formatMeetingDate(updated.date)))
  }
  const cancelMeeting = async () => {
    if (!editingMeeting) return
    await meetingApi.cancel(board.project.id, editingMeeting.id)
    setMeetings((current) => current.filter((item) => item.id !== editingMeeting.id))
    setLocalMeetingVersion((version) => version + 1)
    setMeetingNotice(`Đã hủy meeting “${editingMeeting.title}”`)
  }
  return (
    <main className="page">
      <section className="project-hero">
        <div className="project-identity">
          <span className="project-icon" style={{ background: board.project.color }} aria-hidden="true"><Icon name="folder" size={22} /></span>
          <div>
            <div className="eyebrow">{t("DỰ ÁN PHẦN MỀM")}</div>
            <div className="project-identity__title">
              <h1>{board.project.name}</h1>
              <code className="project-key-badge">{board.project.key}</code>
            </div>
            <p>{board.project.description}</p>
          </div>
        </div>
        <div className="project-summary">
          {readOnly ? <span className="project-closed" role="status"><Icon name="lock" size={15} />{t("Dự án đã đóng · Chỉ xem")}</span> : <>
            <div className="member-stack" onClick={() => setSettingsOpen(true)}>{board.project.members.slice(0, 4).map((member) => <Avatar user={member} size={32} key={member.id} />)}{board.project.members.length > 4 && <button>+{board.project.members.length - 4}</button>}</div>
            <button className="secondary-button" onClick={() => setSettingsOpen(true)}><Icon name="users" size={16} />{t("Mời thành viên")}</button>
          </>}
          <ProjectArchiveButton project={board.project} onChange={onArchive} />
          <div className="progress-ring" style={{ '--progress': `${board.project.progress * 3.6}deg` } as React.CSSProperties}><span>{board.project.progress}%</span></div>
        </div>
      </section>

      <section className="view-tabs">
        <div className="view-tabs__main"><button className={activeView === 'board' ? 'active' : ''} onClick={() => onViewChange('board')}><Icon name="grid" size={17} />{t("Bảng")}</button><button className={activeView === 'list' ? 'active' : ''} onClick={() => onViewChange('list')}><Icon name="list" size={17} />{t("Danh sách")}</button><button className={activeView === 'calendar' ? 'active' : ''} onClick={() => onViewChange('calendar')}><Icon name="calendar" size={17} />{t("Lịch")}</button><button className={activeView === 'progress' ? 'active' : ''} onClick={() => onViewChange('progress')}><Icon name="chart" size={17} />{t("Tiến độ")}</button>{canManageTasks && <button className="meeting-tab" onClick={() => setMeetingOpen(true)}><Icon name="video" size={17} />{t("Tạo meeting")}</button>}<button className={activeView === 'activity' ? 'active' : ''} onClick={() => onViewChange('activity')}><Icon name="list" size={17} />{t("Nhật ký hệ thống")}</button><button className={activeView === 'evaluation' ? 'active' : ''} onClick={() => onViewChange('evaluation')}><Icon name="chart" size={17} />{t("Đánh giá")}</button></div>
        {!readOnly && <button className="project-settings-button" onClick={() => setSettingsOpen(true)}><Icon name="settings" size={17} />{t("Cấu hình dự án")}</button>}
      </section>

      {activeView === 'calendar' && projectLocation?.meetingCancelled && (
        <p className="meeting-notice" role="status">{t("Cuộc họp này đã bị hủy.")}</p>
      )}
      {meetingNotice && <div className="meeting-notice"><Icon name="check" size={16} /><span>{meetingNotice}</span><button onClick={() => setMeetingNotice('')} aria-label={t("Đóng thông báo")}><Icon name="close" size={14} /></button></div>}

      {activeView !== 'activity' && activeView !== 'evaluation' && <section className="board-toolbar">
        <div className="filter-tabs">{filters.map((item) => <button className={filter === item.id ? 'active' : ''} onClick={() => onFilter(item.id)} key={item.id}>{t(item.label)}</button>)}</div>
        <div className="board-stats"><span><strong>{total}</strong> {t("công việc")}</span><span><strong>{done}</strong> {t("hoàn thành")}</span><div className="filter-menu"><button className={`filter-button ${filtersOpen ? 'active' : ''}`} onClick={() => setFiltersOpen((value) => !value)}><Icon name="filter" size={16} />{t("Bộ lọc")}</button>{filtersOpen && <div className="filter-popover"><strong>{t("Lọc công việc")}</strong>{filters.map((item) => <button className={filter === item.id ? 'active' : ''} onClick={() => { onFilter(item.id); setFiltersOpen(false) }} key={item.id}>{t(item.label)}<span>{filter === item.id ? '✓' : ''}</span></button>)}</div>}</div></div>
      </section>}

      <div className={`project-view${['board', 'list', 'calendar'].includes(activeView) ? ' project-view--scroll' : ''}`}
        tabIndex={['board', 'list', 'calendar'].includes(activeView) ? 0 : undefined}
        role="region" aria-label={t('Nội dung dự án')}>
      {activeView === 'board' ? <section className="board" aria-label={t("Bảng Kanban")}>{columns.map((column) => <BoardColumn readOnly={!canManageTasks} column={column} onOpenTask={onOpenTask} onMoveTask={onMoveTask} onDeleteTask={onDeleteTask} onQuickAdd={(status) => onCreate(status)} key={column.id} />)}</section>
        : activeView === 'list' ? <TaskListView tasks={visibleTasks} onOpenTask={onOpenTask} />
          : activeView === 'calendar' ? <CalendarView key={`${projectLocation?.meetingId ?? ''}:${calendarDate ?? ''}`} tasks={visibleTasks} meetings={meetings} timeZone={board.project.timezone} focusedDate={calendarDate} focusedMeetingId={projectLocation?.meetingId} onOpenTask={onOpenTask} onEditMeeting={canManageTasks ? setEditingMeeting : undefined} />
            : activeView === 'progress' ? <ProgressView columns={columns} tasks={visibleTasks} />
              : activeView === 'activity' ? <SystemLogView key={`activity-${board.project.id}`} projectId={board.project.id} />
                : activeView === 'evaluation' ? <MemberEvaluationView key={`evaluation-${board.project.id}`} projectId={board.project.id} />
                  : null}
      </div>
      {!readOnly && <>
        {settingsOpen && <ProjectSettingsDrawer project={board.project} documents={documents} revision={connectionVersion + memberVersion} onMembersChange={onMembersChange} onUpload={uploadDocument} onDownload={(document) => projectApi.downloadDocument(board.project.id, document)} onDelete={deleteDocument} onReprocess={reprocessDocument} onClose={() => setSettingsOpen(false)} />}
        {canManageTasks && meetingOpen && <CreateMeetingModal project={board.project} onClose={() => setMeetingOpen(false)} onCreate={createMeeting} />}
        {canManageTasks && editingMeeting && <CreateMeetingModal key={editingMeeting.id} project={board.project} editing={editingMeeting} onClose={() => setEditingMeeting(null)} onCreate={updateMeeting} onCancelMeeting={cancelMeeting} />}
        <ProjectChatWidget key={board.project.id} projectId={board.project.id} projectName={board.project.name} settingsVersion={chatSettingsVersion}
          onOpenTask={onOpenTask} onToolChanged={(kind) => {
            if (kind === 'task') onTasksChanged(board.project.id)
            else setLocalMeetingVersion((version) => version + 1)
          }} />
      </>}
    </main>
  )
}
