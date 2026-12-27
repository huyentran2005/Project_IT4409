import { t } from './utils/i18n'
import { useState, useEffect, useCallback, useRef } from 'react'

import './styles/index.css'
import { AppSidebar } from './components/layout/AppSidebar'
import { TopBar } from './components/layout/TopBar'
import { CreateTaskModal } from './components/tasks/CreateTaskModal'
import { DeleteTaskModal } from './components/tasks/DeleteTaskModal'
import { TaskDrawer } from './components/tasks/TaskDrawer'
import { CreateProjectModal } from './components/projects/CreateProjectModal'
import { useBoard } from './hooks/useBoard'
import { BoardPage } from './pages/BoardPage'
import { AuthPage, type AuthMode } from './pages/AuthPage'
import { MyTasksPage } from './pages/MyTasksPage'
import { OverviewPage } from './pages/OverviewPage'
import { ProfilePage } from './pages/ProfilePage'
import { TimesheetPage } from './pages/TimesheetPage'
import { UserGuidePage } from './pages/UserGuidePage'
import { LogTimeDrawer } from './components/timesheet/LogTimeDrawer'
import { InvitationPage } from './pages/InvitationPage'
import { AllProjectsPage } from './pages/AllProjectsPage'
import { recordProjectAccess, useRecentProjectIds } from './utils/recentProjects'
import { authApi, type LoginPayload, type RegisterPayload, type SsoProvider } from './services/authApi'
import { expireSession, onSessionExpired, setAccessToken } from './services/tokenStore'
import { taskApi } from './services/taskApi'
import type { AppNotification } from './services/notificationApi'
import { AccountSettings } from './components/layout/AccountSettings'
import { readLanguage, readTheme, saveChatbotKey, type Language, type Theme } from './utils/preferences'
import { getTaskAssignees, type Task, type TaskPropertiesUpdate, type TaskStatus, type TimesheetInput, type UserSummary } from './types/task'

function App() {
  const [isAuthCallback] = useState(() => window.location.pathname === '/auth/callback')
  const [callbackInvitation] = useState(() => window.location.pathname === '/auth/callback'
    ? localStorage.getItem('taskflow-pending-invitation') : null)
  const [authenticated, setAuthenticated] = useState(false)
  const [restoringSession, setRestoringSession] = useState(true)
  const [invitationAuthMode, setInvitationAuthMode] = useState<AuthMode | null>(null)
  const taskEventHandler = useRef<(taskId: string, kind: 'comment' | 'timesheet') => void>(() => {})
  const { board, projects, allTasks, columns, query, setQuery, filter, setFilter, loading, selectProject, loadProject, createProject, setProjectArchived, moveTask, addTask, deleteTask, updateProjectMembers, logTime, removeTimesheet, addComment, removeComment, updateReviewer, updateProperties, notificationVersion, refreshProject, resetBoard } = useBoard('p-01', authenticated, (taskId, kind) => taskEventHandler.current(taskId, kind))
  const [searchResults, setSearchResults] = useState<Task[]>([])
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null)
  const [selectedTaskDetails, setSelectedTaskDetails] = useState<Task | null>(null)
  if (selectedTaskDetails && selectedTaskDetails.id !== selectedTaskId) {
    setSelectedTaskDetails(null)
  }
  const selectedTaskFromBoard = selectedTaskId
    ? board.columns.flatMap((column) => column.tasks).find((task) => task.id === selectedTaskId)
      ?? allTasks.find((task) => task.id === selectedTaskId && task.projectId !== board.project.id)
    : undefined
  const selectedTask = selectedTaskFromBoard && selectedTaskDetails?.id === selectedTaskFromBoard.id
    ? { ...selectedTaskFromBoard, commentItems: selectedTaskDetails.commentItems, comments: selectedTaskDetails.comments, timesheets: selectedTaskDetails.timesheets }
    : selectedTaskFromBoard
  const [deletingTask, setDeletingTask] = useState<Task | null>(null)
  const [pendingTaskMove, setPendingTaskMove] = useState<{ taskId: string; status: TaskStatus } | null>(null)
  const [creating, setCreating] = useState(false)
  const [creatingStatus, setCreatingStatus] = useState<TaskStatus>('backlog')
  const [creatingProject, setCreatingProject] = useState(false)
  const [loggingTime, setLoggingTime] = useState(false)
  const taskProject = selectedTask?.projectId && selectedTask.projectId !== board.project.id
    ? projects.find((item) => item.id === selectedTask.projectId)
    : board.project
  const writableProjects = projects.filter((project) => !project.isArchived)
  if (board.project.isArchived && creating) setCreating(false)
  if (taskProject?.isArchived && pendingTaskMove) setPendingTaskMove(null)
  if (deletingTask && !writableProjects.some((project) => project.id === deletingTask.projectId)) setDeletingTask(null)
  const [timesheetVersion, setTimesheetVersion] = useState(0)
  // Websocket: bình luận/timesheet đổi thì tải lại chi tiết công việc đang mở và danh sách timesheet, không cần reload trang.
  taskEventHandler.current = (taskId, kind) => {
    if (kind === 'timesheet') setTimesheetVersion((value) => value + 1)
    if (taskId !== selectedTaskId) return
    taskApi.getTask(taskId)
      .then((details) => setSelectedTaskDetails((current) => current && current.id !== details.id ? current : details))
      .catch(() => undefined)
  }
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [sidebarHidden, setSidebarHidden] = useState(() => localStorage.getItem('taskflow-sidebar-hidden') === 'true')
  const [theme, setTheme] = useState(readTheme)
  const [language, setLanguage] = useState(readLanguage)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [chatSettingsVersion, setChatSettingsVersion] = useState(0)
  const [activeSection, setActiveSection] = useState('Tổng quan')
  const [pinnedProjectIds, setPinnedProjectIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem('taskflow-pinned-projects')
      const parsed = raw ? JSON.parse(raw) : []
      return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : []
    } catch {
      return []
    }
  })
  const togglePinProject = (projectId: string) => {
    setPinnedProjectIds((current) => {
      const next = current.includes(projectId)
        ? current.filter((id) => id !== projectId)
        : [projectId, ...current]
      localStorage.setItem('taskflow-pinned-projects', JSON.stringify(next))
      return next
    })
  }
  const recentProjectIds = useRecentProjectIds()
  useEffect(() => {
    // Ghi nhận dự án đang mở để sắp xếp "truy cập gần nhất" (bỏ qua dự án mặc định chưa tải xong).
    if (!loading && activeSection === 'Dự án' && projects.some((project) => project.id === board.project.id)) recordProjectAccess(board.project.id)
  }, [loading, activeSection, board.project.id, projects])
  useEffect(() => onSessionExpired(() => {
    resetBoard()
    setAuthenticated(false)
    setRestoringSession(false)
    setSelectedTaskId(null)
    setSelectedTaskDetails(null)
    setDeletingTask(null)
    setPendingTaskMove(null)
    setCreating(false)
    setCreatingProject(false)
    setLoggingTime(false)
    setSearchResults([])
  }), [resetBoard])

  // Liên kết email: /reset-password#token=...  (token nằm sau dấu # nên không gửi tới server/log).
  const [resetToken, setResetToken] = useState<string | null>(() =>
    window.location.pathname === '/reset-password' ? new URLSearchParams(window.location.hash.slice(1)).get('token') : null)
  useEffect(() => {
    if (window.location.pathname === '/reset-password') window.history.replaceState({}, '', '/')
  }, [])
  const invitationMatch = window.location.pathname.match(/^\/invitations\/([^/]+)$/)
  const invitationToken = invitationMatch ? decodeURIComponent(invitationMatch[1]) : null

  useEffect(() => {
    document.documentElement.lang = language
    document.documentElement.dataset.theme = theme
  }, [language, theme])

  const changeTheme = (value: Theme) => {
    localStorage.setItem('taskflow-theme', value)
    setTheme(value)
  }

  const saveSettings = (nextLanguage: Language, nextTheme: Theme, apiKey: string) => {
    localStorage.setItem('taskflow-language', nextLanguage)
    setLanguage(nextLanguage)
    changeTheme(nextTheme)
    saveChatbotKey(apiKey)
    setChatSettingsVersion((version) => version + 1)
    setSettingsOpen(false)
  }

  useEffect(() => {
    if (!selectedTaskId) return
    let active = true
    taskApi.getTask(selectedTaskId)
      .then((details) => { if (active) setSelectedTaskDetails(details) })
      .catch(() => undefined)
    return () => { active = false }
  }, [selectedTaskId])

  const isTaskOverdue = (task: Task) => {
    const reference = task.completedAt ? new Date(task.completedAt) : new Date()
    return reference > new Date(`${task.endDate}T23:59:59`)
  }
  const getTaskProperties = (task: Task): TaskPropertiesUpdate => ({
    description: task.description,
    priority: task.priority,
    assigneeIds: getTaskAssignees(task).map((member) => member.id),
    startDate: task.startDate,
    endDate: task.endDate,
    overdueReason: task.overdueReason ?? '',
    acceptanceResult: task.acceptanceResult ?? '',
  })

  const setDesktopSidebarHidden = (hidden: boolean) => {
    localStorage.setItem('taskflow-sidebar-hidden', String(hidden))
    setSidebarHidden(hidden)
  }

  const finishAuthentication = () => {
    setInvitationAuthMode(null)
    setAuthenticated(true)
  }

  const authenticate = async (data: { mode: 'login' | 'register'; name?: string; email: string; phone?: string; password: string }) => {
    const response = data.mode === 'login'
      ? await authApi.login({ email: data.email, password: data.password } satisfies LoginPayload)
      : await authApi.register({ name: data.name ?? '', email: data.email, phone: data.phone ?? '', password: data.password } satisfies RegisterPayload)
    setAccessToken(response.accessToken)
    localStorage.setItem('taskflow-current-user', JSON.stringify(response.user))
    finishAuthentication()
  }

  useEffect(() => {
    let active = true
    const params = new URLSearchParams(window.location.search)
    const error = params.get('error')
    // Scrub obsolete callback URLs without reading or accepting their credentials.
    if (isAuthCallback || params.has('token') || params.has('refresh_token') || error) {
      window.history.replaceState({}, '', callbackInvitation ? `/invitations/${encodeURIComponent(callbackInvitation)}` : '/')
    }
    if (isAuthCallback) localStorage.removeItem('taskflow-pending-invitation')
    if (error) alert(t("Đăng nhập thất bại: {0}", error))

    authApi.restoreSession()
      .then((response) => {
        if (!active) return
        localStorage.setItem('taskflow-current-user', JSON.stringify(response.user))
        setAuthenticated(true)
      })
      .catch(() => {
        if (active) {
          localStorage.removeItem('taskflow-current-user')
          setAuthenticated(false)
        }
      })
      .finally(() => { if (active) setRestoringSession(false) })
    return () => { active = false }
  }, [isAuthCallback, callbackInvitation])

  const authenticateWithSso = (provider: SsoProvider) => {
    if (invitationToken) {
      localStorage.setItem('taskflow-pending-invitation', invitationToken)
    }
    window.location.assign(authApi.getSsoUrl(provider))
  }


  const endSession = useCallback(async () => {
    await authApi.logout()
    resetBoard()
    setAccessToken(null)
    saveChatbotKey('')
    setSettingsOpen(false)
    localStorage.removeItem('taskflow-current-user')
    setAuthenticated(false)
  }, [resetBoard, setSettingsOpen])

  const logout = async () => {
    try {
      await endSession()
    } catch {
      alert('Chưa thu hồi được phiên trên máy chủ. Vui lòng thử đăng xuất lại.')
    }
  }

  const chooseInvitationAuth = useCallback(async (mode: AuthMode) => {
    if (authenticated) await endSession()
    setInvitationAuthMode(mode)
  }, [authenticated, endSession])

  const saveSelectedTask = async (save: () => Promise<Task>) => {
    try {
      await save()
      return true
    } catch (error) {
      alert(error instanceof Error ? error.message : t("Không thể lưu công việc. Vui lòng thử lại."))
      return false
    }
  }
  const moveSelectedTask = async (status: TaskStatus) => {
    if (!selectedTask || selectedTask.status === status) return false
    const needsReviewer = status === 'review' && !selectedTask.reviewer
    const needsOverdueReason = isTaskOverdue(selectedTask) && !selectedTask.overdueReason?.trim()
    if (needsReviewer || needsOverdueReason) {
      setPendingTaskMove({ taskId: selectedTask.id, status })
      return false
    }
    const saved = await saveSelectedTask(() => moveTask(selectedTask.id, status))
    if (saved) setPendingTaskMove(null)
    return saved
  }
  const moveBoardTask = async (taskId: string, status: TaskStatus) => {
    const task = board.columns.flatMap((column) => column.tasks).find((item) => item.id === taskId)
    if (!task || task.status === status) return
    const needsReviewer = status === 'review' && !task.reviewer
    const needsOverdueReason = isTaskOverdue(task) && !task.overdueReason?.trim()
    if (needsReviewer || needsOverdueReason) {
      setSelectedTaskId(task.id)
      setPendingTaskMove({ taskId: task.id, status })
      return
    }
    await saveSelectedTask(() => moveTask(taskId, status))
  }
  const changeReviewer = async (reviewer: UserSummary) => {
    if (!selectedTask) return false
    const pendingMove = pendingTaskMove?.taskId === selectedTask.id ? pendingTaskMove : null
    const stillNeedsOverdueReason = isTaskOverdue(selectedTask) && !selectedTask.overdueReason?.trim()
    const canFinishMove = pendingMove && !stillNeedsOverdueReason
    const saved = await saveSelectedTask(() => canFinishMove
      ? moveTask(selectedTask.id, pendingMove.status, reviewer, getTaskProperties(selectedTask))
      : updateReviewer(selectedTask.id, reviewer))
    if (saved && canFinishMove) setPendingTaskMove(null)
    return saved
  }
  const changeProperties = async (properties: TaskPropertiesUpdate) => {
    if (!selectedTask) return false
    const normalizedProperties = {
      ...properties,
      description: properties.description.trim(),
      overdueReason: properties.overdueReason.trim(),
      acceptanceResult: properties.acceptanceResult.trim(),
    }
    const pendingMove = pendingTaskMove?.taskId === selectedTask.id ? pendingTaskMove : null
    const canFinishMove = pendingMove
      && (!isTaskOverdue(selectedTask) || Boolean(normalizedProperties.overdueReason))
      && (pendingMove.status !== 'review' || Boolean(selectedTask.reviewer))
    const saved = await saveSelectedTask(() => canFinishMove
      ? moveTask(selectedTask.id, pendingMove.status, selectedTask.reviewer, normalizedProperties)
      : updateProperties(selectedTask.id, normalizedProperties))
    if (saved && canFinishMove) setPendingTaskMove(null)
    return saved
  }
  const openNotification = async (notification: AppNotification) => {
    if (!notification.projectId) return
    if (!notification.taskId) {
      // Thông báo meeting: mở dự án (tab Lịch có meeting)
      await loadProject(notification.projectId)
      setQuery('')
      setFilter('all')
      setActiveSection('Dự án')
      return
    }
    await taskApi.getTask(notification.taskId)
    const nextBoard = await loadProject(notification.projectId)
    const task = nextBoard.columns.flatMap((column) => column.tasks).find((item) => item.id === notification.taskId)
    if (!task) throw new Error(t("Công việc không còn tồn tại hoặc bạn không có quyền truy cập."))
    setQuery('')
    setFilter('all')
    setActiveSection('Dự án')
    setPendingTaskMove(null)
    setSelectedTaskId(task.id)
  }
  const openTask = (task: Task) => {
    if (task.projectId && task.projectId !== board.project.id) {
      selectProject(task.projectId)
    }
    setPendingTaskMove(null)
    setSelectedTaskId(task.id)
  }
  const searchTasks = useCallback(async (value: string) => {
    if (!value.trim()) {
      setSearchResults([])
      return
    }
    try {
      setSearchResults(await taskApi.getAllTasks(value))
    } catch {
      setSearchResults([])
    }
  }, [])

  const logSelectedTime = async (input: TimesheetInput): Promise<boolean> => {
    if (!selectedTask) return false
    const taskId = selectedTask.id
    try {
      await logTime(taskId, input)
      setTimesheetVersion((value) => value + 1)
      return true
    } catch (error) { alert(error instanceof Error ? error.message : t("Không thể ghi giờ.")); return false }
  }
  const deleteSelectedTime = async (entryId: string): Promise<boolean> => {
    if (!selectedTask) return false
    const taskId = selectedTask.id
    try {
      await removeTimesheet(taskId, entryId)
      setTimesheetVersion((value) => value + 1)
      return true
    } catch (error) { alert(error instanceof Error ? error.message : t("Không thể xóa bản ghi.")); return false }
  }
  const commentOnSelectedTask = async (body: string, mentionIds: string[] = []): Promise<boolean> => {
    if (!selectedTask) return false
    const taskId = selectedTask.id
    try {
      await addComment(taskId, body, mentionIds)
      return true
    } catch (error) { alert(error instanceof Error ? error.message : t("Không thể gửi bình luận.")); return false }
  }
  const deleteSelectedComment = async (commentId: string): Promise<boolean> => {
    if (!selectedTask) return false
    const taskId = selectedTask.id
    try {
      await removeComment(taskId, commentId)
      return true
    } catch (error) { alert(error instanceof Error ? error.message : t("Không thể xóa bình luận.")); return false }
  }
  const logTimeForTask = async (taskId: string, input: TimesheetInput) => {
    await logTime(taskId, input)
    setTimesheetVersion((value) => value + 1)
  }
  const requestDeleteTask = (taskId: string) => {
    const target = board.columns.flatMap((column) => column.tasks).find((task) => task.id === taskId)
      ?? allTasks.find((task) => task.id === taskId)
    if (target) setDeletingTask(target)
  }
  const confirmDeleteTask = () => {
    if (!deletingTask) return
    deleteTask(deletingTask.id)
    if (selectedTask?.id === deletingTask.id) {
      setPendingTaskMove(null)
      setSelectedTaskId(null)
    }
    setDeletingTask(null)
  }

  if (restoringSession) return <div className="loading-state">Đang khôi phục phiên đăng nhập...</div>
  if (!resetToken && invitationToken && (authenticated || !invitationAuthMode)) return (
    <InvitationPage key={`${invitationToken}:${authenticated}`} token={invitationToken}
      authenticated={authenticated} onChooseAuth={chooseInvitationAuth} />
  )
  if (resetToken || !authenticated) return (
    <AuthPage initialMode={invitationAuthMode ?? 'login'} resetToken={resetToken}
      onResetDone={() => { expireSession(); setResetToken(null) }} onResetCancel={() => setResetToken(null)}
      onAuthenticate={authenticate} onSso={authenticateWithSso} fromInvitation={Boolean(invitationToken)} />
  )

  return (
    <div className={`app${theme === 'dark' ? ' app--dark' : ''}${sidebarHidden ? ' app--sidebar-hidden' : ''}`}>
      <AppSidebar open={sidebarOpen} activeSection={activeSection} activeProjectId={board.project.id} projects={projects} pinnedProjectIds={pinnedProjectIds} onTogglePin={togglePinProject} onNavigate={(section) => { setActiveSection(section); setFilter(section === 'Công việc của tôi' ? 'mine' : 'all'); setSidebarOpen(false) }} onSelectProject={selectProject} onToggleHidden={() => setDesktopSidebarHidden(true)} onClose={() => setSidebarOpen(false)} />
      <div className="app__content">
        <TopBar notificationVersion={notificationVersion} projectName={activeSection === 'Hồ sơ' ? t("Hồ sơ cá nhân") : (board.project.id ? board.project.name : t(board.project.name))} showProjectActions={activeSection === 'Dự án'} onOpenProjects={() => setActiveSection('Tất cả dự án')} query={query} onQueryChange={setQuery} tasks={query.trim() ? searchResults : allTasks} onSearch={searchTasks} onOpenTask={openTask} onCreate={board.project.isArchived ? undefined : () => { setCreatingStatus('backlog'); setCreating(true) }} onMenu={() => { if (window.matchMedia('(max-width: 900px)').matches) setSidebarOpen(true); else setDesktopSidebarHidden(false) }} onToggleTheme={() => changeTheme(theme === 'dark' ? 'light' : 'dark')} onProfile={() => setActiveSection('Hồ sơ')} onSettings={() => setSettingsOpen(true)} onLogout={logout} onOpenNotification={openNotification} />
        {loading && activeSection !== 'Hướng dẫn sử dụng' && <div className="loading-state">{t("Đang tải dữ liệu...")}</div>}
        {activeSection === 'Hướng dẫn sử dụng' && <UserGuidePage />}
        {!loading && activeSection === 'Tổng quan' && <OverviewPage board={board} projects={projects} recentProjectIds={recentProjectIds} allTasks={allTasks} timesheetVersion={timesheetVersion} onSelectProject={selectProject} onOpenProject={() => setActiveSection('Dự án')} onOpenAllProjects={() => setActiveSection('Tất cả dự án')} onOpenMyTasks={() => setActiveSection('Công việc của tôi')} onOpenTask={openTask} />}
        {!loading && activeSection === 'Tất cả dự án' && <AllProjectsPage onArchive={setProjectArchived} projects={projects} allTasks={allTasks} recentProjectIds={recentProjectIds} pinnedProjectIds={pinnedProjectIds} onTogglePin={togglePinProject} onOpenProject={(projectId) => { selectProject(projectId); setActiveSection('Dự án') }} onCreateProject={() => setCreatingProject(true)} />}
        {!loading && activeSection === 'Công việc của tôi' && <MyTasksPage board={board} projects={projects} allTasks={allTasks} timesheetVersion={timesheetVersion} onOpenTask={openTask} />}
        {!loading && activeSection === 'Dự án' && <BoardPage key={board.project.id + board.project.isArchived} onArchive={setProjectArchived} board={board} columns={columns} filter={filter} onFilter={setFilter} onOpenTask={openTask} onMoveTask={moveBoardTask} onDeleteTask={requestDeleteTask} onCreate={(status = 'backlog') => { setCreatingStatus(status); setCreating(true) }} onMembersChange={updateProjectMembers} chatSettingsVersion={chatSettingsVersion} onTasksChanged={refreshProject} />}
        {!loading && activeSection === 'Timesheet' && <TimesheetPage version={timesheetVersion} projects={projects} onAdd={() => setLoggingTime(true)} />}
        {!loading && activeSection === 'Hồ sơ' && <ProfilePage />}
      </div>
      {selectedTask && <TaskDrawer key={selectedTask.id + taskProject?.isArchived} task={selectedTask} readOnly={taskProject?.isArchived ?? true} members={taskProject?.members ?? []} reviewRequested={pendingTaskMove?.taskId === selectedTask.id && pendingTaskMove.status === 'review' && !selectedTask.reviewer} overdueReasonRequired={pendingTaskMove?.taskId === selectedTask.id && isTaskOverdue(selectedTask) && !selectedTask.overdueReason?.trim()} onClose={() => { setSelectedTaskId(null); setPendingTaskMove(null) }} onMove={moveSelectedTask} onReviewerChange={changeReviewer} onUpdateProperties={changeProperties} onDelete={() => { setDeletingTask(selectedTask); return Promise.resolve(true) }} onLogTime={logSelectedTime} onDeleteTime={deleteSelectedTime} onAddComment={commentOnSelectedTask} onDeleteComment={deleteSelectedComment} />}
      {deletingTask && <DeleteTaskModal task={deletingTask} onClose={() => setDeletingTask(null)} onConfirm={confirmDeleteTask} />}
      {creating && <CreateTaskModal projectName={board.project.name} members={board.project.members} initialStatus={creatingStatus} onClose={() => setCreating(false)} onCreate={addTask} />}
      {creatingProject && <CreateProjectModal onClose={() => setCreatingProject(false)} onCreate={async (input) => { await createProject(input); setActiveSection('Dự án') }} />}
      {loggingTime && <LogTimeDrawer projects={writableProjects} tasks={allTasks} defaultProjectId={selectedTask?.projectId ?? board.project.id} defaultTaskId={selectedTask?.id} onClose={() => setLoggingTime(false)} onSubmit={logTimeForTask} />}
      {settingsOpen && <AccountSettings language={language} theme={theme} onClose={() => setSettingsOpen(false)} onSave={saveSettings} />}
    </div>
  )
}

export default App
