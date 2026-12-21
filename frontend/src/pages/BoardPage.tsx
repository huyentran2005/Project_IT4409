import { getLocale, t } from '../utils/i18n'
import { useEffect, useState } from 'react'
import type { BoardData, BoardFilter, Task, TaskStatus, UserSummary } from '../types/task'
import type { Meeting, MeetingDraft } from '../types/meeting'
import type { ProjectDocument } from '../types/project'
import { meetingApi } from '../services/meetingApi'
import { projectApi } from '../services/projectApi'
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
  chatSettingsVersion: number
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

type ProjectView = 'board' | 'list' | 'calendar' | 'progress' | 'activity' | 'evaluation'

export function BoardPage({ board, onArchive, columns, filter, onFilter, onOpenTask, onMoveTask, onDeleteTask, onCreate, onMembersChange, chatSettingsVersion, onTasksChanged }: BoardPageProps) {
  const readOnly = board.project.isArchived
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [meetingOpen, setMeetingOpen] = useState(false)
  const [editingMeeting, setEditingMeeting] = useState<Meeting | null>(null)
  const [meetingNotice, setMeetingNotice] = useState('')
  const [activeView, setActiveView] = useState<ProjectView>('board')
  const [meetings, setMeetings] = useState<Meeting[]>([])
  const [meetingVersion, setMeetingVersion] = useState(0)
  const [documents, setDocuments] = useState<ProjectDocument[]>([])
  const [filtersOpen, setFiltersOpen] = useState(false)
  const total = board.columns.reduce((sum, column) => sum + column.tasks.length, 0)
  const done = board.columns.find((column) => column.id === 'done')?.tasks.length ?? 0
  const visibleTasks = columns.flatMap((column) => column.tasks)
  useEffect(() => {
    let active = true
    meetingApi.list(board.project.id)
      .then((items) => { if (active) setMeetings(items) })
      .catch(() => { if (active) setMeetings([]) })
    return () => { active = false }
  }, [board.project.id, meetingVersion])
  useEffect(() => {
    if (!readOnly) projectApi.getDocuments(board.project.id).then(setDocuments).catch(() => setDocuments([]))
  }, [board.project.id, readOnly])
  useEffect(() => {
    if (!documents.some((document) => document.processingStatus === 'queued' || document.processingStatus === 'processing')) return
    const timer = window.setInterval(() => {
      projectApi.getDocuments(board.project.id).then(setDocuments).catch(() => undefined)
    }, 2000)
    return () => window.clearInterval(timer)
  }, [board.project.id, documents])
  const deleteDocument = async (document: ProjectDocument) => {
    await projectApi.deleteDocument(board.project.id, document.id)
    setDocuments((current) => current.filter((item) => item.id !== document.id))
  }
  const uploadDocument = async (file: File) => {
    const created = await projectApi.uploadDocument(board.project.id, file)
    setDocuments((current) => [created, ...current.filter((item) => item.id !== created.id)])
  }
  const createMeeting = async (draft: MeetingDraft) => {
    const meeting = await meetingApi.create(board.project.id, draft)
    setMeetings((current) => [...current, meeting])
    setMeetingNotice(t("Đã tạo “{0}” lúc {1}, ngày {2}", meeting.title, meeting.startTime, new Intl.DateTimeFormat(getLocale()).format(new Date(meeting.date))))
    setActiveView('calendar')
  }
  const updateMeeting = async (draft: MeetingDraft) => {
    if (!editingMeeting) return
    const updated = await meetingApi.update(board.project.id, editingMeeting.id, draft)
    setMeetings((current) => current.map((item) => (item.id === updated.id ? updated : item)))
    setMeetingNotice(`Đã lưu thay đổi “${updated.title}” — ${updated.startTime}-${updated.endTime}, ngày ${new Intl.DateTimeFormat('vi-VN').format(new Date(updated.date))}`)
  }
  const cancelMeeting = async () => {
    if (!editingMeeting) return
    await meetingApi.cancel(board.project.id, editingMeeting.id)
    setMeetings((current) => current.filter((item) => item.id !== editingMeeting.id))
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
        <div className="view-tabs__main"><button className={activeView === 'board' ? 'active' : ''} onClick={() => setActiveView('board')}><Icon name="grid" size={17} />{t("Bảng")}</button><button className={activeView === 'list' ? 'active' : ''} onClick={() => setActiveView('list')}><Icon name="list" size={17} />{t("Danh sách")}</button><button className={activeView === 'calendar' ? 'active' : ''} onClick={() => setActiveView('calendar')}><Icon name="calendar" size={17} />{t("Lịch")}</button><button className={activeView === 'progress' ? 'active' : ''} onClick={() => setActiveView('progress')}><Icon name="chart" size={17} />{t("Tiến độ")}</button>{!readOnly && <button className="meeting-tab" onClick={() => setMeetingOpen(true)}><Icon name="video" size={17} />{t("Tạo meeting")}</button>}<button className={activeView === 'activity' ? 'active' : ''} onClick={() => setActiveView('activity')}><Icon name="list" size={17} />{t("Nhật ký hệ thống")}</button><button className={activeView === 'evaluation' ? 'active' : ''} onClick={() => setActiveView('evaluation')}><Icon name="chart" size={17} />{t("Đánh giá")}</button></div>
        {!readOnly && <button className="project-settings-button" onClick={() => setSettingsOpen(true)}><Icon name="settings" size={17} />{t("Cấu hình dự án")}</button>}
      </section>

      {meetingNotice && <div className="meeting-notice"><Icon name="check" size={16} /><span>{meetingNotice}</span><button onClick={() => setMeetingNotice('')} aria-label={t("Đóng thông báo")}><Icon name="close" size={14} /></button></div>}

      {activeView !== 'activity' && activeView !== 'evaluation' && <section className="board-toolbar">
        <div className="filter-tabs">{filters.map((item) => <button className={filter === item.id ? 'active' : ''} onClick={() => onFilter(item.id)} key={item.id}>{t(item.label)}</button>)}</div>
        <div className="board-stats"><span><strong>{total}</strong> {t("công việc")}</span><span><strong>{done}</strong> {t("hoàn thành")}</span><div className="filter-menu"><button className={`filter-button ${filtersOpen ? 'active' : ''}`} onClick={() => setFiltersOpen((value) => !value)}><Icon name="filter" size={16} />{t("Bộ lọc")}</button>{filtersOpen && <div className="filter-popover"><strong>{t("Lọc công việc")}</strong>{filters.map((item) => <button className={filter === item.id ? 'active' : ''} onClick={() => { onFilter(item.id); setFiltersOpen(false) }} key={item.id}>{t(item.label)}<span>{filter === item.id ? '✓' : ''}</span></button>)}</div>}</div></div>
      </section>}

      <div className={`project-view${['board', 'list', 'calendar'].includes(activeView) ? ' project-view--scroll' : ''}`}
        tabIndex={['board', 'list', 'calendar'].includes(activeView) ? 0 : undefined}
        role="region" aria-label={t('Nội dung dự án')}>
      {activeView === 'board' ? <section className="board" aria-label={t("Bảng Kanban")}>{columns.map((column) => <BoardColumn readOnly={readOnly} column={column} onOpenTask={onOpenTask} onMoveTask={onMoveTask} onDeleteTask={onDeleteTask} onQuickAdd={(status) => onCreate(status)} key={column.id} />)}</section>
        : activeView === 'list' ? <TaskListView tasks={visibleTasks} onOpenTask={onOpenTask} />
          : activeView === 'calendar' ? <CalendarView tasks={visibleTasks} meetings={meetings} onOpenTask={onOpenTask} onEditMeeting={readOnly ? undefined : setEditingMeeting} />
            : activeView === 'progress' ? <ProgressView columns={columns} tasks={visibleTasks} />
              : activeView === 'activity' ? <SystemLogView key={`activity-${board.project.id}`} projectId={board.project.id} />
                : activeView === 'evaluation' ? <MemberEvaluationView key={`evaluation-${board.project.id}`} projectId={board.project.id} />
                  : null}
      </div>
      {!readOnly && <>
        {settingsOpen && <ProjectSettingsDrawer project={board.project} documents={documents} onMembersChange={onMembersChange} onUpload={uploadDocument} onDownload={(document) => projectApi.downloadDocument(board.project.id, document)} onDelete={deleteDocument} onClose={() => setSettingsOpen(false)} />}
        {meetingOpen && <CreateMeetingModal project={board.project} onClose={() => setMeetingOpen(false)} onCreate={createMeeting} />}
        {editingMeeting && <CreateMeetingModal key={editingMeeting.id} project={board.project} editing={editingMeeting} onClose={() => setEditingMeeting(null)} onCreate={updateMeeting} onCancelMeeting={cancelMeeting} />}
        <ProjectChatWidget key={board.project.id} projectId={board.project.id} projectName={board.project.name} settingsVersion={chatSettingsVersion}
          onOpenTask={onOpenTask} onToolChanged={(kind) => {
            if (kind === 'task') onTasksChanged(board.project.id)
            else setMeetingVersion((version) => version + 1)
          }} />
      </>}
    </main>
  )
}
