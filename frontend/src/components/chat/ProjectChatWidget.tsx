import { getLocale, t } from '../../utils/i18n'
import { useEffect, useRef, useState } from 'react'
import { projectChatApi, type ProjectChatMessage, type ProjectChatQuota, type ProjectChatSessionSummary } from '../../services/projectChatApi'
import { Icon } from '../ui/Icon'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { projectApi } from '../../services/projectApi'
import { taskApi } from '../../services/taskApi'
import { ApiError } from '../../services/apiClient'
import { readChatbotKey } from '../../utils/preferences'
import type { ProjectDocument } from '../../types/project'
import type { Task } from '../../types/task'
import { ChatToolTranscript } from './ChatToolTranscript'
import { useProjectChatTools } from './useProjectChatTools'

interface ProjectChatWidgetProps {
  settingsVersion: number
  projectId: string
  projectName: string
  onToolChanged: (kind: 'task' | 'meeting') => void
  onOpenTask: (task: Task) => void
}

const formatSessionDate = (value: string) => new Intl.DateTimeFormat(getLocale(), {
  day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
}).format(new Date(value))

const formatAnswer = (content: string) => content
  .replace(/\\?\$\\+rightarrow\\?\$/g, '→')
  .replace(/\\?\$\\+leftarrow\\?\$/g, '←')
  .replace(/\\?\$\\+leftrightarrow\\?\$/g, '↔')
  .replace(/\\+rightarrow/g, '→')
  .replace(/\\+leftarrow/g, '←')
  .replace(/\\+leftrightarrow/g, '↔')
  .replace(/\s*\[\d+\](?=\s*(?:$|\n))/g, '')

const isRateLimitError = (cause: unknown) => {
  const message = cause instanceof Error ? cause.message : String(cause ?? '')
  return (cause instanceof ApiError && cause.status === 429) || /429|too many requests|rate limit/i.test(message)
}

const getChatErrorMessage = (cause: unknown, fallback: string) => {
  const message = cause instanceof Error ? cause.message : String(cause ?? '')
  if (isRateLimitError(cause)) {
    return t("Nhà cung cấp chatbot đang giới hạn lượt sử dụng. Vui lòng thử lại sau hoặc kiểm tra API key.")
  }
  return message || fallback
}

const formatQuotaPercent = (quota: ProjectChatQuota) => {
  if (quota.limit === null || quota.limit === undefined || quota.limit <= 0) return '0% / ∞'
  const used = Math.min(100, Math.max(0, ((quota.usage ?? 0) / quota.limit) * 100))
  const remaining = Math.min(100, Math.max(0, ((quota.limitRemaining ?? 0) / quota.limit) * 100))
  return `${used.toFixed(1)}% / ${remaining.toFixed(1)}%`
}

export function ProjectChatWidget({ projectId, projectName, settingsVersion, onToolChanged, onOpenTask }: ProjectChatWidgetProps) {
  const [open, setOpen] = useState(false)
  const chatRef = useRef<HTMLDivElement>(null)
  const [documentMode, setDocumentMode] = useState(false)
  const [showHistory, setShowHistory] = useState(false)
  const [sessions, setSessions] = useState<ProjectChatSessionSummary[]>([])
  const [quotaResult, setQuotaResult] = useState<{ version: number; value: ProjectChatQuota } | null>(null)
  const [rateLimited, setRateLimited] = useState(false)
  const [sessionId, setSessionId] = useState<string | null>(null)
  const [messages, setMessages] = useState<ProjectChatMessage[]>([])
  const [question, setQuestion] = useState('')
  const [documents, setDocuments] = useState<ProjectDocument[]>([])
  const [selectedDocumentIds, setSelectedDocumentIds] = useState<string[]>([])
  const [sending, setSending] = useState(false)
  const [loadingHistory, setLoadingHistory] = useState(false)
  const [error, setError] = useState('')
  const messagesEndRef = useRef<HTMLDivElement>(null)
  const selectedSessionIdRef = useRef<string | null>(null)
  const historyRevision = useRef(0)
  const documentRequest = useRef(false)
  const hasApiKey = Boolean(readChatbotKey())
  const quota = quotaResult?.version === settingsVersion ? quotaResult.value : null
  const tools = useProjectChatTools(projectId, onToolChanged)
  const busy = tools.busy || sending

  useEffect(() => {
    if (!open) return
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !chatRef.current?.contains(event.target)) setOpen(false)
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', closeOutside, true)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeOutside, true)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [open])

  useEffect(() => {
    selectedSessionIdRef.current = sessionId
  }, [sessionId])

  useEffect(() => {
    setSessions([])
    setSessionId(null)
    setMessages([])
    setShowHistory(false)
    setDocuments([])
    setSelectedDocumentIds([])
    setQuotaResult(null)
    setRateLimited(false)
  }, [projectId])

  useEffect(() => {
    if (!open || !documentMode) return
    let cancelled = false
    projectApi.getDocuments(projectId)
      .then((items) => { if (!cancelled) setDocuments(items) })
      .catch(() => { if (!cancelled) setDocuments([]) })
    return () => { cancelled = true }
  }, [open, projectId, documentMode])

  useEffect(() => {
    if (!open || !documentMode || !hasApiKey) return
    let cancelled = false
    projectChatApi.quota(projectId)
      .then((value) => { if (!cancelled) setQuotaResult({ version: settingsVersion, value }) })
      .catch(() => { if (!cancelled) setQuotaResult(null) })
    return () => { cancelled = true }
  }, [open, projectId, settingsVersion, hasApiKey, documentMode])

  useEffect(() => {
    if (!open) return
    let cancelled = false
    const revision = historyRevision.current
    const isCurrent = () => !cancelled && revision === historyRevision.current
    setLoadingHistory(true)
    projectChatApi.listHistory(projectId)
      .then(async (items) => {
        if (!isCurrent()) return
        setSessions(items)
        const preferredId = selectedSessionIdRef.current
        const selectedId = preferredId && items.some((item) => item.id === preferredId)
          ? preferredId
          : items[0]?.id ?? null
        setSessionId(selectedId)
        if (selectedId) {
          const history = await projectChatApi.getHistory(projectId, selectedId)
          if (isCurrent()) setMessages(history.messages)
        } else if (isCurrent()) {
          setMessages([])
        }
      })
      .catch((cause: unknown) => {
        if (isCurrent()) setError(cause instanceof Error ? cause.message : t("Không tải được lịch sử chat."))
      })
      .finally(() => {
        if (!cancelled) setLoadingHistory(false)
      })
    return () => { cancelled = true }
  }, [open, projectId])

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages, sending])

  const selectSession = async (session: ProjectChatSessionSummary) => {
    historyRevision.current += 1
    setLoadingHistory(true)
    setError('')
    try {
      const history = await projectChatApi.getHistory(projectId, session.id)
      setSessionId(session.id)
      setMessages(history.messages)
      setShowHistory(false)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("Không mở được cuộc trò chuyện."))
    } finally {
      setLoadingHistory(false)
    }
  }

  const startNewChat = () => {
    historyRevision.current += 1
    setSessionId(null)
    setMessages([])
    setShowHistory(false)
    setError('')
  }

  const resetHistory = async () => {
    historyRevision.current += 1
    setLoadingHistory(true)
    setError('')
    try {
      await projectChatApi.reset(projectId)
      setSessions([])
      setSessionId(null)
      setMessages([])
      setShowHistory(false)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("Không xóa được lịch sử chat."))
    } finally {
      setLoadingHistory(false)
    }
  }

  const sendQuestion = async (text: string) => {
    if (!text || documentRequest.current || !hasApiKey) return
    historyRevision.current += 1
    documentRequest.current = true
    setError('')
    setSending(true)
    const pendingId = `pending-${Date.now()}`
    setMessages((current) => [...current, {
      id: pendingId,
      role: 'user',
      content: text,
      sources: [],
      createdAt: new Date().toISOString(),
    }])
    try {
      const result = await projectChatApi.ask(projectId, text, sessionId ?? undefined, selectedDocumentIds)
      setRateLimited(false)
      setSessionId(result.sessionId)
      setMessages((current) => [
        ...current.filter((message) => message.id !== pendingId),
        ...result.messages,
      ])
      projectChatApi.listHistory(projectId).then(setSessions).catch(() => undefined)
    } catch (cause) {
      setMessages((current) => current.filter((message) => message.id !== pendingId))
      setQuestion((current) => current || text)
      setRateLimited(isRateLimitError(cause))
      setError(getChatErrorMessage(cause, t("Chưa gửi được câu hỏi. Vui lòng thử lại.")))
    } finally {
      documentRequest.current = false
      setSending(false)
    }
  }

  const submitInput = (value: string) => {
    const text = value.trim()
    if (!text || busy) return
    if (text.startsWith('/')) {
      const [name] = text.split(/\s+/, 1)
      const command = name.toLowerCase() === '/' ? '/help' : name.toLowerCase()
      const argument = text.slice(name.length).trim()
      if (command === '/cancel') {
        tools.cancel()
        setDocumentMode(false)
        setShowHistory(false)
        setQuestion('')
        setError('')
        return
      }
      if (command === '/chat') {
        if (tools.draft) tools.cancel(false)
        setDocumentMode(true)
        setShowHistory(false)
        setQuestion(hasApiKey ? '' : argument)
        if (hasApiKey && argument) void sendQuestion(argument)
        return
      }
      setDocumentMode(false)
      setShowHistory(false)
      setQuestion('')
      setError('')
      void tools.start(command, argument)
      return
    }

    if (documentMode) {
      if (hasApiKey) {
        setShowHistory(false)
        setQuestion('')
        void sendQuestion(text)
      }
      return
    }

    void tools.answerText(text)
    if (tools.prompt?.kind === 'ask') setQuestion('')
  }

  const openToolTask = async (taskId: string) => {
    try {
      const task = await taskApi.getTask(taskId)
      onOpenTask(task)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('Không thể mở công việc.'))
    }
  }

  return (
    <div className="project-chat" ref={chatRef}>
      {open && (
        <section className="project-chat__panel" aria-label={t("Trợ lý dự án")}>
          <header className="project-chat__header">
            <div className="project-chat__identity">
              <span className="project-chat__avatar">AI</span>
              <span><strong>{t("Trợ lý dự án")}</strong><small>{documentMode && quota?.model ? `${projectName} · ${quota.model}` : projectName}</small></span>
            </div>
            <div className="project-chat__actions">
              {documentMode && <><button type="button" title={t("Lịch sử chat")} aria-label={t("Mở lịch sử chat")} onClick={() => setShowHistory((value) => !value)}><Icon name="calendar-clock" size={17} /></button>
              <button type="button" title={t("Cuộc trò chuyện mới")} aria-label={t("Bắt đầu chat mới")} onClick={startNewChat}><Icon name="plus" size={18} /></button>
              <button type="button" className="project-chat__reset" title={t("Xóa toàn bộ lịch sử của bạn trong dự án này")} aria-label={t("Reset và xóa lịch sử chat")} onClick={() => void resetHistory()} disabled={loadingHistory || sending}><Icon name="trash" size={15} /><span>Reset</span></button></>}
              <button type="button" title={t("Thu gọn chat")} aria-label={t("Đóng cửa sổ chat")} onClick={() => setOpen(false)}><Icon name="close" size={16} /></button>
            </div>
          </header>
          <div className="project-chat__mode">
            <button type="button" aria-pressed={!documentMode} disabled={busy}
              onClick={() => { setDocumentMode(false); setShowHistory(false); setQuestion(''); setError('') }}>{t('Lệnh dự án')}</button>
            <button type="button" aria-pressed={documentMode} disabled={busy} onClick={() => submitInput('/chat')}>{t('Hỏi tài liệu')}</button>
          </div>
          {documentMode && (
            <>
              <div className="project-chat__scope">{t("Câu trả lời chỉ dựa trên tài liệu của dự án này")}</div>
              {rateLimited
                ? <div className="project-chat__quota project-chat__quota--limited">{t("Quota: đang bị giới hạn request")}</div>
                : quota?.available && <div className="project-chat__quota">{t("Quota: đã dùng / còn")} {formatQuotaPercent(quota)} · reset {quota.limitReset ?? t("chưa đặt")}</div>}
              <details className="project-chat__document-scope">
                <summary>{t("Phạm vi tài liệu")} · {selectedDocumentIds.length ? t("Đang giới hạn {0} tài liệu", selectedDocumentIds.length) : t("Hỏi tất cả tài liệu")}</summary>
                <div className="project-chat__document-list" role="group" aria-label={t("Chọn tài liệu để hỏi")}>
                  {documents.filter((document) => document.processingStatus === 'completed').map((document) => (
                    <label className={`project-chat__document-option ${selectedDocumentIds.includes(document.id) ? 'is-selected' : ''}`} key={document.id}>
                      <input
                        type="checkbox"
                        checked={selectedDocumentIds.includes(document.id)}
                        onChange={(event) => setSelectedDocumentIds((current) => event.target.checked
                          ? [...current, document.id]
                          : current.filter((id) => id !== document.id))}
                        disabled={sending}
                      />
                      <span title={document.name}>{document.name}</span>
                    </label>
                  ))}
                  {documents.every((document) => document.processingStatus !== 'completed') && <small>{t("Chưa có tài liệu nào xử lý xong.")}</small>}
                </div>
                <small>{selectedDocumentIds.length ? t("Đang giới hạn {0} tài liệu", selectedDocumentIds.length) : t("Không chọn: tìm trong tất cả tài liệu đã xử lý")}</small>
                {selectedDocumentIds.length > 0 && <button type="button" className="project-chat__all-documents" onClick={() => setSelectedDocumentIds([])} disabled={sending}>{t("Hỏi tất cả tài liệu")}</button>}
              </details>
            </>
          )}
          {!documentMode ? <ChatToolTranscript tools={tools} onCommand={submitInput} onOpenTask={(taskId) => void openToolTask(taskId)} />
            : showHistory ? (
              <div className="project-chat__history">
                <div className="project-chat__history-title"><strong>{t("Lịch sử trò chuyện")}</strong><span>{sessions.length}</span></div>
                {sessions.length === 0 && <p className="project-chat__empty">{t("Chưa có cuộc trò chuyện nào.")}</p>}
                {sessions.map((session) => (
                  <button type="button" className={`project-chat__history-item ${session.id === sessionId ? 'active' : ''}`} disabled={sending} key={session.id} onClick={() => void selectSession(session)}>
                    <span>{session.title}</span><time>{formatSessionDate(session.updatedAt)}</time>
                  </button>
                ))}
                <button type="button" className="project-chat__new" disabled={sending} onClick={startNewChat}><Icon name="plus" size={15} />{t("Cuộc trò chuyện mới")}</button>
              </div>
          ) : (
            <div className="project-chat__messages" aria-live="polite">
              {messages.length === 0 && (
                <div className="project-chat__welcome">
                  <span className="project-chat__welcome-mark"><Icon name="comment" size={19} /></span>
                  <strong>{t("Xin chào!")}</strong>
                  <p>{t("Hãy hỏi về nội dung trong tài liệu của")} {projectName}.</p>
                  <small>{t("Chỉ thành viên có quyền xem dự án mới dùng được chatbot này.")}</small>
                </div>
              )}
              {loadingHistory && <p className="project-chat__loading">{t("Đang tải lịch sử...")}</p>}
              {messages.map((message) => (
                <article className={`project-chat__message project-chat__message--${message.role}`} key={message.id}>
                  <div className={`project-chat__bubble${message.role === 'assistant' ? ' project-chat__bubble--markdown' : ''}`}>
                    {message.role === 'assistant'
                      ? <ReactMarkdown remarkPlugins={[remarkGfm]}>{formatAnswer(message.content)}</ReactMarkdown>
                      : message.content}
                  </div>
                  {message.role === 'assistant' && message.sources.length > 0 && (
                    <div className="project-chat__sources">
                      <small>{t("Nguồn trong dự án")}</small>
                      {message.sources.map((source, index) => <span key={`${source.file}-${source.page}-${index}`}>{source.file}{source.page ? t(' · trang {0}', source.page) : ''}</span>)}
                    </div>
                  )}
                </article>
              ))}
              {sending && <div className="project-chat__typing"><i /><i /><i />{t("Đang tìm trong tài liệu...")}</div>}
              <div ref={messagesEndRef} />
            </div>
          )}

          {documentMode && !hasApiKey && <p className="project-chat__error" role="status">{t('Hãy nhập API key Gemini hoặc OpenRouter trong Cài đặt để dùng chatbot.')}</p>}
          {(documentMode ? error : tools.error || error) && <p className="project-chat__error" role="alert">{documentMode ? error : tools.error || error}</p>}
          <form className="project-chat__composer" onSubmit={(event) => { event.preventDefault(); submitInput(question) }}>
            <textarea
              value={question}
              onChange={(event) => setQuestion(event.target.value)}
              onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); submitInput(question) } }}
              placeholder={t(documentMode ? 'Nhập câu hỏi về tài liệu...' : tools.draft ? 'Nhập câu trả lời...' : 'Gõ /help để xem lệnh...')}
              aria-label={t(documentMode ? 'Câu hỏi về tài liệu dự án' : 'Lệnh hoặc câu trả lời')}
              rows={1}
              disabled={busy}
            />
            <button type="submit" aria-label={t("Gửi")} disabled={!question.trim() || busy || (documentMode && !hasApiKey && !question.trimStart().startsWith('/'))}><Icon name="send" size={18} /></button>
          </form>
          <footer className="project-chat__footer">{t("Enter để gửi · Shift + Enter để xuống dòng")}</footer>
        </section>
      )}
      <button
        type="button"
        className={`project-chat__launcher ${open ? 'is-open' : ''}`}
        aria-expanded={open}
        aria-label={open ? t("Đóng chatbot dự án") : t("Mở chatbot dự án")}
        onClick={() => setOpen((value) => !value)}
      >
        <Icon name={open ? 'close' : 'comment'} size={23} />
      </button>
    </div>
  )
}
