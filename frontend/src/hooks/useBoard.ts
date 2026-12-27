import { t } from '../utils/i18n'
import { getAccessToken } from '../services/tokenStore'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { projectApi } from '../services/projectApi'
import { ApiError } from '../services/apiClient'
import { connectRealtime } from '../services/realtime'
import { taskApi } from '../services/taskApi'
import { getTaskAssignees, type BoardData, type BoardFilter, type CreateProjectInput, type CreateTaskInput, type ProjectSummary, type Task, type TaskComment, type TaskPropertiesUpdate, type TaskStatus, type TimesheetEntry, type TimesheetInput, type UserSummary } from '../types/task'
import { getStoredUser } from '../utils/session'
import { DEFAULT_PROJECT_TIME_ZONE } from '../utils/date'

const emptyBoard: BoardData = {
  project: {
    id: 'p-01',
    isOwner: false,
    isArchived: false,
    canManageTasks: false,
    timezone: DEFAULT_PROJECT_TIME_ZONE,
    key: '',
    name: 'Đang tải...',
    description: '',
    color: '#64748b',
    progress: 0,
    members: [],
  },
  columns: [
    { id: 'backlog', title: 'Cần làm', accent: '#64748b', tasks: [] },
    { id: 'in-progress', title: 'Đang làm', accent: '#2563eb', tasks: [] },
    { id: 'review', title: 'Đang duyệt', accent: '#d97706', tasks: [] },
    { id: 'done', title: 'Hoàn thành', accent: '#0f9f8f', tasks: [] },
  ],
}

function getActiveUser(): UserSummary {
  return getStoredUser()
}

type ProjectLoadFailure = { id: string; reason: 'forbidden' | 'missing' | 'unavailable' }

function projectFailureReason(error: unknown): ProjectLoadFailure['reason'] {
  if (error instanceof ApiError && error.status === 403) return 'forbidden'
  if (error instanceof ApiError && error.status === 404) return 'missing'
  return 'unavailable'
}

export function useBoard(projectId: string | null, authenticated = true) {
  const [board, setBoard] = useState<BoardData>(emptyBoard)
  const [projects, setProjects] = useState<ProjectSummary[]>([])
  const [allTasks, setAllTasks] = useState<Task[]>([])
  const archiveRevision = useRef(0)
  const refreshActiveBoard = useRef<(id?: string) => void>(() => {})
  const reloadProjects = useRef<() => void>(() => {})
  const [notificationVersion, setNotificationVersion] = useState(0)
  const [connectionVersion, setConnectionVersion] = useState(0)
  const [meetingVersion, setMeetingVersion] = useState(0)
  const [documentVersion, setDocumentVersion] = useState(0)
  const [memberVersion, setMemberVersion] = useState(0)
  const [taskDetailVersions, setTaskDetailVersions] = useState<Record<string, number>>({})
  const [remoteTimesheetVersion, setRemoteTimesheetVersion] = useState(0)
  const invalidateTaskDetails = useCallback((taskId: string) => {
    setTaskDetailVersions((versions) => ({ ...versions, [taskId]: (versions[taskId] ?? 0) + 1 }))
  }, [])
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<BoardFilter>('all')
  const [loadedRequest, setLoadedRequest] = useState<string | null>(null)
  const [projectFailure, setProjectFailure] = useState<ProjectLoadFailure | null>(null)
  const [loadAttempt, setLoadAttempt] = useState(0)
  const loadedOnce = useRef(false)
  const loading = projectId ? loadedRequest !== projectId : loadedRequest === null

  const retryProjectLoad = () => {
    setLoadedRequest(null)
    setLoadAttempt((attempt) => attempt + 1)
  }

  useEffect(() => {
    if (!authenticated || !getAccessToken()) return
    let active = true
    let projectRequest = 0

    // Reconcile inactive projects too if an archive event was missed while offline.
    async function refreshProjects() {
      const request = ++projectRequest
      const revision = archiveRevision.current
      const latest = await projectApi.listProjects().catch(() => null)
      if (!active || !latest || request !== projectRequest) return
      if (revision !== archiveRevision.current) {
        void refreshProjects()
        return
      }
      const projectIds = new Set(latest.map((project) => project.id))
      setProjects(latest)
      setAllTasks((items) => items.filter((task) => !task.projectId || projectIds.has(task.projectId)))
    }
    reloadProjects.current = refreshProjects
    void refreshProjects()
    window.addEventListener('focus', refreshProjects)

    taskApi.getAllTasks()
      .then((tasks) => { if (active) setAllTasks(tasks) })
      .catch(() => {})

    return () => {
      active = false
      reloadProjects.current = () => {}
      window.removeEventListener('focus', refreshProjects)
    }
  }, [authenticated])

  useEffect(() => {
    if (!authenticated || !getAccessToken() || (!projectId && loadedOnce.current)) return
    let active = true
    const requestedId = projectId ?? 'p-01'

    taskApi.getBoard(requestedId)
      .then((nextBoard) => {
        if (!active) return
        setProjectFailure(null)
        const columns = nextBoard.columns.length > 0
          ? nextBoard.columns
          : emptyBoard.columns.map((column) => ({ ...column, tasks: [] }))
        const loadedBoard = { ...nextBoard, columns }
        setBoard(loadedBoard)
        setProjects((current) => [
          loadedBoard.project,
          ...current.filter((item) => item.id !== loadedBoard.project.id),
        ])
        const projectTasks = columns.flatMap((column) => column.tasks)
        setAllTasks((items) => [...items.filter((item) => item.projectId !== loadedBoard.project.id), ...projectTasks])
      })
      .catch((error: unknown) => {
        if (!active) return
        const reason = projectFailureReason(error)
        if (projectId) setProjectFailure({ id: projectId, reason })
        if (projectId && reason !== 'unavailable') {
          archiveRevision.current++
          setProjects((items) => items.filter((item) => item.id !== projectId))
          setAllTasks((items) => items.filter((item) => item.projectId !== projectId))
        }
        setBoard({
          ...emptyBoard,
          project: { ...emptyBoard.project, id: '', name: 'Chưa có dự án' },
        })
      })
      .finally(() => {
        if (!active) return
        loadedOnce.current = true
        setLoadedRequest(requestedId)
      })

    return () => {
      active = false
    }
  }, [projectId, authenticated, loadAttempt])

  const withCalculatedProgress = (nextBoard: BoardData): BoardData => {
    const total = nextBoard.columns.reduce((sum, col) => sum + col.tasks.length, 0)
    const done = nextBoard.columns.find((col) => col.id === 'done')?.tasks.length ?? 0
    const progress = total > 0 ? Math.round((done / total) * 100) : 0
    const updatedProject: ProjectSummary = {
      ...nextBoard.project,
      progress,
      totalTasks: total,
      doneTasks: done,
    }
    setProjects((current) => current.map((p) => p.id === updatedProject.id ? updatedProject : p))
    return {
      ...nextBoard,
      project: updatedProject,
    }
  }

  const updateTask = useCallback((taskId: string, updater: (task: Task) => Task) => {
    setAllTasks((items) => items.map((task) => task.id === taskId ? updater(task) : task))
    setBoard((current) => ({ ...current, columns: current.columns.map((column) => ({ ...column, tasks: column.tasks.map((task) => task.id === taskId ? updater(task) : task) })) }))
  }, [])

  const applyArchive = useCallback((id: string, isArchived: boolean) => {
    archiveRevision.current++
    setProjects((items) => items.map((item) => item.id === id ? { ...item, isArchived } : item))
    setBoard((current) => current.project.id === id
      ? { ...current, project: { ...current.project, isArchived } }
      : current)
    refreshActiveBoard.current(id)
  }, [])

  const setProjectArchived = async (id: string, isArchived: boolean) => {
    const saved = await projectApi.setArchived(id, isArchived)
    applyArchive(id, saved.isArchived)
  }

  const activeProject = board.project.id === 'p-01' ? null : board.project.id || null
  const clearProjectAccess = useCallback((id: string, reason: 'forbidden' | 'missing') => {
    archiveRevision.current++
    setProjects((items) => items.filter((item) => item.id !== id))
    setAllTasks((items) => items.filter((item) => item.projectId !== id))
    setBoard((current) => current.project.id === id
      ? { ...emptyBoard, project: { ...emptyBoard.project, id: '', name: 'Chưa có dự án' } }
      : current)
    setProjectFailure((current) => current && current.id !== id ? current : { id, reason })
  }, [])
  useEffect(() => {
    if (!authenticated) return
    let active = true
    let fetching = false
    let dirty = false
    let retry: number | undefined

    async function refreshBoard() {
      if (!activeProject || !active) return
      dirty = true
      if (fetching) return
      fetching = true
      window.clearTimeout(retry)
      try {
        while (dirty && active) {
          dirty = false
          const latest = await taskApi.getBoard(activeProject)
          if (!active || dirty) continue
          setBoard((current) => current.project.id === activeProject ? latest : current)
          setProjects((items) => items.map((item) => item.id === activeProject ? latest.project : item))
          const projectTasks = latest.columns.flatMap((column) => column.tasks)
          setAllTasks((items) => [...items.filter((item) => item.projectId !== activeProject), ...projectTasks])
        }
      } catch (error) {
        if (error instanceof ApiError && [403, 404].includes(error.status)) {
          if (active) clearProjectAccess(activeProject, error.status === 403 ? 'forbidden' : 'missing')
          return
        }
        if (error instanceof ApiError && error.status === 401) return
        if (active) retry = window.setTimeout(refreshBoard, 5000)
      } finally {
        fetching = false
      }
    }

    refreshActiveBoard.current = (id) => { if (id === activeProject) void refreshBoard() }
    function refreshActiveViews() {
      setConnectionVersion((version) => version + 1)
      void refreshBoard()
    }
    window.addEventListener('focus', refreshActiveViews)
    const disconnect = connectRealtime(activeProject, (event) => {
      if (event.type === 'project.archive') {
        applyArchive(event.projectId, event.isArchived)
        return
      }
      if (event.type === 'ready' || event.type === 'notifications.changed') {
        setNotificationVersion((value) => value + 1)
        if (event.type === 'ready') {
          reloadProjects.current()
          refreshActiveViews()
        }
        return
      }
      if (event.type === 'project.access.revoked') {
        if (event.projectId === activeProject) active = false
        clearProjectAccess(event.projectId, 'forbidden')
        reloadProjects.current()
        return
      }
      if (event.type === 'project.access.changed') {
        archiveRevision.current++
        reloadProjects.current()
        return
      }
      if (event.projectId !== activeProject) return
      if (event.type === 'meetings.changed') {
        setMeetingVersion((version) => version + 1)
      } else if (event.type === 'documents.changed') {
        setDocumentVersion((version) => version + 1)
      } else if (event.type === 'members.changed') {
        setMemberVersion((version) => version + 1)
        void refreshBoard()
      } else if (event.type === 'timesheet.changed') {
        setRemoteTimesheetVersion((version) => version + 1)
        invalidateTaskDetails(event.taskId)
        void refreshBoard()
      } else if (event.type === 'board.changed') {
        invalidateTaskDetails(event.taskId)
        void refreshBoard()
      } else if (event.type === 'comment.added' || event.type === 'comment.deleted') {
        invalidateTaskDetails(event.taskId)
        void refreshBoard()
      }
    })
    return () => {
      active = false
      window.clearTimeout(retry)
      refreshActiveBoard.current = () => {}
      window.removeEventListener('focus', refreshActiveViews)
      disconnect()
    }
  }, [activeProject, authenticated, applyArchive, clearProjectAccess, invalidateTaskDetails])
  const moveTask = (taskId: string, nextStatus: TaskStatus, reviewer?: UserSummary, properties?: TaskPropertiesUpdate) => {
    const original = board.columns.flatMap((column) => column.tasks).find((task) => task.id === taskId)
    setBoard((current) => {
      const moved = current.columns.flatMap((column) => column.tasks).find((item) => item.id === taskId)
      if (!moved || moved.status === nextStatus) return current
      const assignees = properties
        ? current.project.members.filter((member) => properties.assigneeIds.includes(member.id))
        : moved.assignees
      const completedAt = nextStatus === 'done'
        ? (moved.completedAt ?? new Date().toISOString())
        : undefined
      const updatedTask: Task = {
        ...moved,
        status: nextStatus,
        completedAt,
        ...(reviewer ? { reviewer } : {}),
        ...(properties ? {
          description: properties.description,
          priority: properties.priority,
          assignees,
          startDate: properties.startDate,
          endDate: properties.endDate,
          overdueReason: properties.overdueReason || undefined,
          acceptanceResult: properties.acceptanceResult || undefined,
        } : {}),
      }
      setAllTasks((items) => items.map((item) => item.id === taskId ? updatedTask : item))
      return withCalculatedProgress({
        ...current,
        columns: current.columns.map((column) => ({
          ...column,
          tasks: column.id === nextStatus
            ? [...column.tasks, updatedTask]
            : column.tasks.filter((item) => item.id !== taskId),
        })),
      })
    })
    return taskApi.moveTask(taskId, nextStatus, 0, reviewer?.id, properties)
      .then((saved) => {
        setBoard((current) => current.project.id !== saved.projectId ? current : withCalculatedProgress({
          ...current,
          columns: current.columns.map((column) => ({
            ...column,
            tasks: column.id === saved.status
              ? [saved, ...column.tasks.filter((task) => task.id !== taskId)]
              : column.tasks.filter((task) => task.id !== taskId),
          })),
        }))
        setAllTasks((items) => items.map((task) => task.id === taskId ? saved : task))
        return saved
      })
      .catch((err) => {
        if (original) {
          const restore = (task: Task) => ({
            ...original, comments: task.comments, commentItems: task.commentItems, timesheets: task.timesheets,
          })
          setAllTasks((items) => items.map((item) => item.id === original.id && item.status === nextStatus ? restore(item) : item))
          setBoard((current) => {
            const moved = current.columns.flatMap((column) => column.tasks).find((task) => task.id === taskId)
            if (current.project.id !== board.project.id || moved?.status !== nextStatus) return current
            return withCalculatedProgress({
              ...current,
              columns: current.columns.map((column) => ({
                ...column, tasks: column.id === original.status
                  ? [...column.tasks, restore(moved)]
                  : column.tasks.filter((item) => item.id !== taskId),
              })),
            })
          })
        }
        throw err
      })
      .finally(() => refreshActiveBoard.current(board.project.id))
  }

  const resetBoard = useCallback(() => {
    setBoard(emptyBoard)
    setProjects([])
    setAllTasks([])
    setNotificationVersion(0)
    setTaskDetailVersions({})
    setRemoteTimesheetVersion(0)
    setProjectFailure(null)
    loadedOnce.current = false
    setLoadedRequest(null)
  }, [])

  const createProject = async (input: CreateProjectInput) => {
    const project: ProjectSummary = await projectApi.createProject(input)
    archiveRevision.current++
    setProjects((current) => [...current.filter((item) => item.id !== project.id), project])
    return project
  }

  const addTask = async (input: CreateTaskInput) => {
    const created = await taskApi.createTask(board.project.id, { ...input, status: input.status ?? 'backlog' })
    setAllTasks((items) => items.some((item) => item.id === created.id) ? items : [created, ...items])
    setBoard((current) => {
      if (current.project.id !== created.projectId || current.columns.some((col) => col.tasks.some((item) => item.id === created.id))) return current
      return withCalculatedProgress({
        ...current,
        columns: current.columns.map((column) => column.id === created.status ? { ...column, tasks: [created, ...column.tasks] } : column),
      })
    })
  }

  const deleteTask = async (taskId: string) => {
    try {
      await taskApi.deleteTask(taskId)
    } catch (err) {
      alert(err instanceof Error ? err.message : t("Không thể xóa công việc."))
      return false
    }
    setAllTasks((items) => items.filter((task) => task.id !== taskId))
    setBoard((current) => withCalculatedProgress({
      ...current,
      columns: current.columns.map((column) => ({
        ...column,
        tasks: column.tasks.filter((task) => task.id !== taskId),
      })),
    }))
    return true
  }

  const updateProjectMembers = useCallback((members: UserSummary[]) => {
    setBoard((current) => ({
      ...current,
      project: { ...current.project, members },
    }))
  }, [])

  const refreshTaskAfterMutation = (taskId: string) => {
    invalidateTaskDetails(taskId)
    refreshActiveBoard.current(activeProject ?? undefined)
  }
  const logTime = async (taskId: string, input: TimesheetInput): Promise<TimesheetEntry> => {
    const entry = await taskApi.logTime(taskId, input)
    refreshTaskAfterMutation(taskId)
    return entry
  }
  const editTimesheet = async (taskId: string, entryId: string, input: TimesheetInput) => {
    await taskApi.updateTimesheet(entryId, input)
    refreshTaskAfterMutation(taskId)
  }
  const removeTimesheet = async (taskId: string, entryId: string) => {
    await taskApi.deleteTimesheet(entryId)
    refreshTaskAfterMutation(taskId)
  }
  const addComment = async (taskId: string, body: string, mentionIds: string[] = []): Promise<TaskComment> => {
    const comment = await taskApi.addComment(taskId, body, mentionIds)
    refreshTaskAfterMutation(taskId)
    return comment
  }
  const removeComment = async (taskId: string, commentId: string) => {
    await taskApi.deleteComment(commentId)
    refreshTaskAfterMutation(taskId)
  }
  const updateReviewer = async (taskId: string, reviewer: UserSummary) => {
    const saved = await taskApi.setReviewer(taskId, reviewer.id)
    updateTask(taskId, (task) => ({ ...saved, comments: task.comments, commentItems: task.commentItems, timesheets: task.timesheets }))
    refreshActiveBoard.current(saved.projectId)
    return saved
  }
  const updateProperties = async (taskId: string, properties: TaskPropertiesUpdate) => {
    const saved = await taskApi.updateProperties(taskId, properties)
    updateTask(taskId, (task) => ({ ...saved, comments: task.comments, commentItems: task.commentItems, timesheets: task.timesheets }))
    refreshActiveBoard.current(saved.projectId)
    return saved
  }
  const activeUserId = getActiveUser().id
  const filteredColumns = useMemo(() => {
    const dueSoonLimit = new Date()
    dueSoonLimit.setDate(dueSoonLimit.getDate() + 7)
    return board.columns.map((column) => ({
      ...column,
      tasks: column.tasks.filter((item) => {
        const matchesQuery = `${item.key} ${item.title} ${item.description} ${getTaskAssignees(item).map((member) => member.name).join(' ')}`.toLowerCase().includes(query.toLowerCase())
        const matchesFilter = filter === 'all'
          || (filter === 'mine' && getTaskAssignees(item).some((member) => member.id === activeUserId))
          || (filter === 'priority' && ['urgent', 'high'].includes(item.priority))
          || (filter === 'due-soon' && item.status !== 'done' && new Date(`${item.endDate}T23:59:59`) <= dueSoonLimit)
        return matchesQuery && matchesFilter
      }),
    }))
  }, [activeUserId, board.columns, filter, query])

  const refreshProject = (projectId: string) => refreshActiveBoard.current(projectId)

  return { board, projects, allTasks, columns: filteredColumns, query, setQuery, filter, setFilter, loading, projectFailure, retryProjectLoad, refreshProject, resetBoard, createProject, setProjectArchived, moveTask, addTask, deleteTask, updateProjectMembers, logTime, editTimesheet, removeTimesheet, addComment, removeComment, updateReviewer, updateProperties, notificationVersion, connectionVersion, meetingVersion, documentVersion, memberVersion, taskDetailVersions, remoteTimesheetVersion }
}
