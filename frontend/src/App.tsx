import { t } from './utils/i18n'
import { useState, useEffect, useEffectEvent, useCallback, useSyncExternalStore } from 'react'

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
import { ApiError } from './services/apiClient'
import { expireSession, onSessionExpired, setAccessToken } from './services/tokenStore'
import { taskApi } from './services/taskApi'
import type { AppNotification } from './services/notificationApi'
import { AccountSettings } from './components/layout/AccountSettings'
import { readLanguage, readTheme, saveChatbotKey, type Language, type Theme } from './utils/preferences'
import { getAppLocation, getPathname, navigateTo, pagePath, projectPath, readAppRoute, subscribeToLocation, type PageSection, type ProjectLocation, type ProjectView } from './utils/navigation'
import { getTaskAssignees, type Task, type TaskPropertiesUpdate, type TaskStatus, type TimesheetInput, type UserSummary } from './types/task'

function App() {
  const location = useSyncExternalStore(subscribeToLocation, getAppLocation)
  const { section: activeSection, projectId: routeProjectId, options: projectOptions } = readAppRoute(location)
  const selectedTaskId = projectOptions?.taskId
  const [callbackInvitation] = useState(() => window.location.pathname === '/auth/callback'
    ? localStorage.getItem('taskflow-pending-invitation') : null)
  const [authenticated, setAuthenticated] = useState(false)
  const [restoringSession, setRestoringSession] = useState(true)
  const [invitationAuthMode, setInvitationAuthMode] = useState<AuthMode | null>(null)
  const { board, projects, allTasks, columns, query, setQuery, filter, setFilter, loading, projectFailure, retryProjectLoad, createProject, setProjectArchived, moveTask, addTask, deleteTask, updateProjectMembers, logTime, editTimesheet, removeTimesheet, addComment, removeComment, updateReviewer, updateProperties, notificationVersion, connectionVersion, meetingVersion, documentVersion, memberVersion, taskDetailVersions, remoteTimesheetVersion, refreshProject, resetBoard } = useBoard(routeProjectId, authenticated)
  const [taskResult, setTaskResult] = useState<{ taskId: string; projectId: string; task?: Task; error?: string } | null>(null)
  const [taskLoadAttempt, setTaskLoadAttempt] = useState(0)
  const routeProjectAvailable = routeProjectId !== null && board.project.id === routeProjectId
  const currentTaskResult = !loading && routeProjectAvailable && taskResult?.taskId === selectedTaskId && taskResult?.projectId === routeProjectId
    ? taskResult : null
  const selectedTaskDetails = currentTaskResult?.task
  const selectedTaskFromBoard = selectedTaskDetails && board.columns.flatMap((column) => column.tasks).find((task) => task.id === selectedTaskId)
  const selectedTask = selectedTaskFromBoard && selectedTaskDetails
    ? { ...selectedTaskFromBoard, commentItems: selectedTaskDetails.commentItems, comments: selectedTaskDetails.comments, timesheets: selectedTaskDetails.timesheets, loggedMinutes: selectedTaskDetails.loggedMinutes }
    : selectedTaskDetails
  const [deletingTask, setDeletingTask] = useState<Task | null>(null)
  const [pendingTaskMove, setPendingTaskMove] = useState<{ taskId: string; status: TaskStatus } | null>(null)
  const [creating, setCreating] = useState(false)
  const [creatingStatus, setCreatingStatus] = useState<TaskStatus>('backlog')
  const [creatingProject, setCreatingProject] = useState(false)
  const [loggingTime, setLoggingTime] = useState(false)
  const taskProject = selectedTask?.projectId && selectedTask.projectId !== board.project.id
    ? projects.find((item) => item.id === selectedTask.projectId)
    : board.project
  const timeEntryProjects = projects.filter((project) => !project.isArchived && project.canManageTasks)
  if ((!board.project.id || board.project.isArchived || board.project.canManageTasks === false) && creating) setCreating(false)
  if (taskProject?.isArchived && pendingTaskMove) setPendingTaskMove(null)
  if (deletingTask && !projects.some((project) => project.id === deletingTask.projectId && !project.isArchived)) setDeletingTask(null)
  const [localTimesheetVersion, setTimesheetVersion] = useState(0)
  const timesheetVersion = localTimesheetVersion + remoteTimesheetVersion
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [sidebarHidden, setSidebarHidden] = useState(() => localStorage.getItem('taskflow-sidebar-hidden') === 'true')
  const [theme, setTheme] = useState(readTheme)
  const [language, setLanguage] = useState(readLanguage)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [chatSettingsVersion, setChatSettingsVersion] = useState(0)
  const routeFailure = projectFailure?.id === routeProjectId ? projectFailure.reason : 'missing'
  const resetNavigationView = (section: PageSection | 'Dự án') => {
    setTaskResult(null)
    setPendingTaskMove(null)
    setCreating(false)
    setCreatingProject(false)
    setDeletingTask(null)
    setLoggingTime(false)
    setSettingsOpen(false)
    setSidebarOpen(false)
    setQuery('')
    setFilter(section === 'Công việc của tôi' ? 'mine' : 'all')
  }

  const restoreNavigationView = useEffectEvent(() => resetNavigationView(readAppRoute(getAppLocation()).section))
  useEffect(() => {
    const restoreView = () => restoreNavigationView()
    window.addEventListener('popstate', restoreView)
    return () => window.removeEventListener('popstate', restoreView)
  }, [])

  const openPage = (section: PageSection) => {
    const path = pagePath(section)
    if (path !== location) resetNavigationView(section)
    else setSidebarOpen(false)
    navigateTo(path)
  }

  const openProject = (id: string, options?: ProjectLocation) => {
    const path = projectPath(id, options)
    if (path !== location) resetNavigationView('Dự án')
    else setSidebarOpen(false)
    navigateTo(path)
  }
  const changeProjectView = (view: ProjectView, options?: ProjectLocation) => {
    if (routeProjectId) navigateTo(projectPath(routeProjectId, { ...options, view }))
  }
  const closeSelectedTask = () => {
    if (!routeProjectId) return
    setPendingTaskMove(null)
    setTaskResult(null)
    const destination = projectPath(routeProjectId, { ...projectOptions, taskId: undefined })
    if (window.history.state?.previousLocation === destination) window.history.back()
    else navigateTo(destination, true)
  }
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
    if (!loading && routeProjectAvailable && projects.some((project) => project.id === routeProjectId)) recordProjectAccess(routeProjectId)
  }, [loading, routeProjectAvailable, routeProjectId, projects])
  useEffect(() => onSessionExpired(() => {
    resetBoard()
    setAuthenticated(false)
    setRestoringSession(false)
    setTaskResult(null)
    setDeletingTask(null)
    setPendingTaskMove(null)
    setCreating(false)
    setCreatingProject(false)
    setLoggingTime(false)
  }), [resetBoard])

  // Liên kết email: /reset-password#token=...  (token nằm sau dấu # nên không gửi tới server/log).
  const [resetToken, setResetToken] = useState<string | null>(() =>
    window.location.pathname === '/reset-password' ? new URLSearchParams(window.location.hash.slice(1)).get('token') : null)
  useEffect(() => {
    if (getPathname() === '/reset-password') navigateTo('/', true)
  }, [])
  const invitationMatch = location.split('?')[0].match(/^\/invitations\/([^/]+)$/)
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

  const selectedTaskVersion = selectedTaskId ? taskDetailVersions[selectedTaskId] ?? 0 : 0
  useEffect(() => {
    if (!authenticated || loading || !routeProjectAvailable || !routeProjectId || !selectedTaskId) return
    const controller = new AbortController()
    const request = { taskId: selectedTaskId, projectId: routeProjectId }
    taskApi.getTask(selectedTaskId, controller.signal)
      .then((task) => {
        if (controller.signal.aborted) return
        setTaskResult(task.projectId === routeProjectId
          ? { ...request, task }
          : { ...request, error: "Không tìm thấy công việc trong dự án này." })
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        const status = error instanceof ApiError ? error.status : null
        const message = status === 403 ? "Bạn không có quyền xem công việc này."
          : status === 404 ? "Không tìm thấy công việc hoặc công việc đã bị xóa."
            : "Chưa tải được công việc. Vui lòng thử lại."
        setTaskResult({ ...request, error: message })
      })
    return () => controller.abort()
  }, [authenticated, loading, routeProjectAvailable, routeProjectId, selectedTaskId, selectedTaskVersion, connectionVersion, taskLoadAttempt])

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
    const isAuthCallback = getPathname() === '/auth/callback'
    // Scrub obsolete callback URLs without reading or accepting their credentials.
    if (isAuthCallback || params.has('token') || params.has('refresh_token') || error) {
      const returnRoute = readAppRoute(isAuthCallback ? sessionStorage.getItem('taskflow-auth-return') ?? '/' : getAppLocation())
      const destination = returnRoute.projectId !== null ? projectPath(returnRoute.projectId, returnRoute.options) : pagePath(returnRoute.section)
      navigateTo(callbackInvitation ? `/invitations/${encodeURIComponent(callbackInvitation)}` : destination, true)
    } else if (getPathname() === '/') {
      const legacyRoute = readAppRoute(getAppLocation())
      if (legacyRoute.projectId) navigateTo(projectPath(legacyRoute.projectId, legacyRoute.options), true)
    }
    if (isAuthCallback) {
      sessionStorage.removeItem('taskflow-auth-return')
      localStorage.removeItem('taskflow-pending-invitation')
    }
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
  }, [callbackInvitation])

  const authenticateWithSso = (provider: SsoProvider) => {
    if (invitationToken) {
      localStorage.setItem('taskflow-pending-invitation', invitationToken)
    }
    sessionStorage.setItem('taskflow-auth-return', location)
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
      alert(t("Chưa thu hồi được phiên trên máy chủ. Vui lòng thử đăng xuất lại."))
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
      openTask(task)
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
    if (notification.type.startsWith('meeting_')) {
      openProject(notification.projectId, {
        view: 'calendar', date: notification.meetingDate ?? undefined,
        meetingId: notification.meetingId ?? undefined, meetingCancelled: notification.type === 'meeting_cancelled',
      })
      return
    }
    openProject(notification.projectId, { taskId: notification.taskId ?? undefined })
  }
  const openTask = (task: Task) => {
    if (!task.projectId) return
    openProject(task.projectId, { ...(routeProjectId === task.projectId ? projectOptions : undefined), taskId: task.id })
  }

  const logSelectedTime = async (input: TimesheetInput): Promise<boolean> => {
    if (!selectedTask) return false
    const taskId = selectedTask.id
    try {
      await logTime(taskId, input)
      setTimesheetVersion((value) => value + 1)
      return true
    } catch (error) { alert(error instanceof Error ? error.message : t("Không thể ghi giờ.")); return false }
  }
  const editSelectedTime = async (entryId: string, input: TimesheetInput): Promise<boolean> => {
    if (!selectedTask) return false
    await editTimesheet(selectedTask.id, entryId, input)
    setTimesheetVersion((value) => value + 1)
    return true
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
      closeSelectedTask()
    }
    setDeletingTask(null)
  }

  if (restoringSession) return <div className="loading-state">{t("Đang khôi phục phiên đăng nhập...")}</div>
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
      <AppSidebar open={sidebarOpen} activeSection={activeSection} activeProjectId={board.project.id} projects={projects} pinnedProjectIds={pinnedProjectIds} onTogglePin={togglePinProject} onNavigate={openPage} onSelectProject={openProject} onToggleHidden={() => setDesktopSidebarHidden(true)} onClose={() => setSidebarOpen(false)} />
      <div className="app__content">
        <TopBar notificationVersion={notificationVersion} projectName={activeSection === 'Hồ sơ' ? t("Hồ sơ cá nhân") : (board.project.id ? board.project.name : t(board.project.name))} showProjectActions={routeProjectAvailable && !loading} onOpenProjects={() => openPage('Tất cả dự án')} query={query} onQueryChange={setQuery} projectIds={new Set(projects.map((project) => project.id))} onOpenTask={openTask} onCreate={!board.project.id || board.project.isArchived || board.project.canManageTasks === false ? undefined : () => { setCreatingStatus('backlog'); setCreating(true) }} onMenu={() => { if (window.matchMedia('(max-width: 900px)').matches) setSidebarOpen(true); else setDesktopSidebarHidden(false) }} onToggleTheme={() => changeTheme(theme === 'dark' ? 'light' : 'dark')} onProfile={() => openPage('Hồ sơ')} onSettings={() => setSettingsOpen(true)} onLogout={logout} onOpenNotification={openNotification} />
        {loading && activeSection !== 'Hướng dẫn sử dụng' && <div className="loading-state">{t("Đang tải dữ liệu...")}</div>}
        {activeSection === 'Hướng dẫn sử dụng' && <UserGuidePage />}
        {!loading && activeSection === 'Tổng quan' && <OverviewPage board={board} projects={projects} recentProjectIds={recentProjectIds} allTasks={allTasks} timesheetVersion={timesheetVersion} onOpenProject={openProject} onOpenAllProjects={() => openPage('Tất cả dự án')} onOpenMyTasks={() => openPage('Công việc của tôi')} onOpenTask={openTask} />}
        {!loading && activeSection === 'Tất cả dự án' && <AllProjectsPage onArchive={setProjectArchived} projects={projects} allTasks={allTasks} recentProjectIds={recentProjectIds} pinnedProjectIds={pinnedProjectIds} onTogglePin={togglePinProject} onOpenProject={openProject} onCreateProject={() => setCreatingProject(true)} />}
        {!loading && routeProjectId && !routeProjectAvailable && (
          <main className="all-projects-page">
            <div className="all-projects-empty">
              <p role="alert">{routeFailure === 'forbidden'
                ? t("Bạn không có quyền truy cập dự án này.")
                : routeFailure === 'missing'
                  ? t("Không tìm thấy dự án này.")
                  : t("Chưa tải được dự án. Vui lòng thử lại.")}</p>
              <div className="project-error-actions">
                <button type="button" className={routeFailure === 'unavailable' ? 'secondary-button' : 'primary-button'} onClick={() => openPage('Tất cả dự án')}>{t("Về tất cả dự án")}</button>
                {routeFailure === 'unavailable' && <button type="button" className="primary-button" onClick={retryProjectLoad}>{t("Thử lại")}</button>}
              </div>
            </div>
          </main>
        )}
        {!loading && activeSection === 'Công việc của tôi' && <MyTasksPage board={board} projects={projects} allTasks={allTasks} timesheetVersion={timesheetVersion} onOpenTask={openTask} />}
        {!loading && routeProjectAvailable && selectedTaskId && !selectedTask && (
          <section className="project-task-link-status">
            {currentTaskResult?.error ? <>
              <p role="alert">{t(currentTaskResult.error)}</p>
              <div className="project-error-actions">
                <button type="button" className="secondary-button" onClick={closeSelectedTask}>{t("Về dự án")}</button>
                <button type="button" className="primary-button" onClick={() => { setTaskResult(null); setTaskLoadAttempt((attempt) => attempt + 1) }}>{t("Thử lại")}</button>
              </div>
            </> : <p role="status">{t("Đang tải công việc…")}</p>}
          </section>
        )}
        {!loading && routeProjectAvailable && <BoardPage key={board.project.id + board.project.isArchived} projectLocation={projectOptions} onViewChange={changeProjectView} onArchive={setProjectArchived} board={board} columns={columns} filter={filter} onFilter={setFilter} onOpenTask={openTask} onMoveTask={moveBoardTask} onDeleteTask={requestDeleteTask} onCreate={(status = 'backlog') => { setCreatingStatus(status); setCreating(true) }} onMembersChange={updateProjectMembers} chatSettingsVersion={chatSettingsVersion} connectionVersion={connectionVersion} meetingVersion={meetingVersion} documentVersion={documentVersion} memberVersion={memberVersion} onTasksChanged={refreshProject} />}
        {!loading && activeSection === 'Timesheet' && <TimesheetPage version={timesheetVersion} projects={projects} onAdd={() => setLoggingTime(true)} />}
        {!loading && activeSection === 'Hồ sơ' && <ProfilePage />}
      </div>
      {selectedTask && <TaskDrawer key={selectedTask.id + taskProject?.isArchived} task={selectedTask} readOnly={taskProject?.isArchived ?? true} canManageTask={taskProject?.canManageTasks !== false} members={taskProject?.members ?? []} reviewRequested={pendingTaskMove?.taskId === selectedTask.id && pendingTaskMove.status === 'review' && !selectedTask.reviewer} overdueReasonRequired={pendingTaskMove?.taskId === selectedTask.id && isTaskOverdue(selectedTask) && !selectedTask.overdueReason?.trim()} onClose={closeSelectedTask} onMove={moveSelectedTask} onReviewerChange={changeReviewer} onUpdateProperties={changeProperties} onDelete={() => { setDeletingTask(selectedTask); return Promise.resolve(true) }} onLogTime={logSelectedTime} onEditTime={editSelectedTime} onDeleteTime={deleteSelectedTime} onAddComment={commentOnSelectedTask} onDeleteComment={deleteSelectedComment} />}
      {deletingTask && <DeleteTaskModal task={deletingTask} onClose={() => setDeletingTask(null)} onConfirm={confirmDeleteTask} />}
      {creating && <CreateTaskModal projectName={board.project.name} members={board.project.members} initialStatus={creatingStatus} onClose={() => setCreating(false)} onCreate={addTask} />}
      {creatingProject && <CreateProjectModal projects={projects} onClose={() => setCreatingProject(false)} onCreate={async (input) => { const project = await createProject(input); openProject(project.id) }} />}
      {loggingTime && <LogTimeDrawer projects={timeEntryProjects} tasks={allTasks} defaultProjectId={selectedTask?.projectId ?? board.project.id} defaultTaskId={selectedTask?.id} onClose={() => setLoggingTime(false)} onSubmit={logTimeForTask} />}
      {settingsOpen && <AccountSettings language={language} theme={theme} onClose={() => setSettingsOpen(false)} onSave={saveSettings} />}
    </div>
  )
}

export default App
