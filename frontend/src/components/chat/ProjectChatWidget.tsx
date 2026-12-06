import { getLocale, t } from '../../utils/i18n'
import { useEffect, useRef, useState } from 'react'
import { projectChatApi, type ProjectChatMessage, type ProjectChatQuota, type ProjectChatSessionSummary } from '../../services/projectChatApi'
import { Icon } from '../ui/Icon'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { projectApi } from '../../services/projectApi'
import { ApiError } from '../../services/apiClient'
import { readChatbotKey } from '../../utils/preferences'
import type { ProjectDocument } from '../../types/project'

interface ProjectChatWidgetProps {
  settingsVersion: number
  projectId: string
  projectName: string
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

export function ProjectChatWidget({ projectId, projectName, settingsVersion }: ProjectChatWidgetProps) {
  const [open, setOpen] = useState(false)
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
  const hasApiKey = Boolean(readChatbotKey())
  const quota = quotaResult?.version === settingsVersion ? quotaResult.value : null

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
    if (!open) return
    let cancelled = false
    projectApi.getDocuments(projectId)
      .then((items) => { if (!cancelled) setDocuments(items) })
      .catch(() => { if (!cancelled) setDocuments([]) })
    return () => { cancelled = true }
  }, [open, projectId])

  useEffect(() => {
    if (!open || !hasApiKey) return
    let cancelled = false
    projectChatApi.quota(projectId)
      .then((value) => { if (!cancelled) setQuotaResult({ version: settingsVersion, value }) })
      .catch(() => { if (!cancelled) setQuotaResult(null) })
    return () => { cancelled = true }
  }, [open, projectId, settingsVersion, hasApiKey])

  useEffect(() => {
    if (!open) return
    let cancelled = false
    setLoadingHistory(true)
    projectChatApi.listHistory(projectId)
      .then(async (items) => {
        if (cancelled) return
        setSessions(items)
        const preferredId = selectedSessionIdRef.current
        const selectedId = preferredId && items.some((item) => item.id === preferredId)
          ? preferredId
          : items[0]?.id ?? null
        setSessionId(selectedId)
        if (selectedId) {
          const history = await projectChatApi.getHistory(projectId, selectedId)
          if (!cancelled) setMessages(history.messages)
        } else if (!cancelled) {
          setMessages([])
        }
      })
      .catch((cause: unknown) => {
        if (!cancelled) setError(cause instanceof Error ? cause.message : t("Không tải được lịch sử chat."))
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
    setSessionId(null)
    setMessages([])
    setShowHistory(false)
    setError('')
  }

  const resetHistory = async () => {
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

  const sendQuestion = async () => {
    const text = question.trim()
    if (!text || sending || !hasApiKey) return
    setQuestion('')
    setError('')
    setSending(true)
    setMessages((current) => [...current, {
      id: `pending-${Date.now()}`,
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
        ...current.filter((message) => !message.id.startsWith('pending-')),
        ...result.messages,
      ])
      const history = await projectChatApi.listHistory(projectId)
      setSessions(history)
    } catch (cause) {
      setRateLimited(isRateLimitError(cause))
      setError(getChatErrorMessage(cause, t("Chưa gửi được câu hỏi. Vui lòng thử lại.")))
    } finally {
      setSending(false)
    }
  }

  return (
    <div className="project-chat">
      {open && (
        <section className="project-chat__panel" aria-label={t("Chat tài liệu {0}", projectName)}>
          <header className="project-chat__header">
            <div className="project-chat__identity">
              <span className="project-chat__avatar">AI</span>
              <span><strong>{t("Trợ lý dự án")}</strong><small>{quota?.model ? `${projectName} · ${quota.model}` : projectName}</small></span>
            </div>
            <div className="project-chat__actions">
              <button type="button" title={t("Lịch sử chat")} aria-label={t("Mở lịch sử chat")} onClick={() => setShowHistory((value) => !value)}><Icon name="calendar-clock" size={17} /></button>
              <button type="button" title={t("Cuộc trò chuyện mới")} aria-label={t("Bắt đầu chat mới")} onClick={startNewChat}><Icon name="plus" size={18} /></button>
              <button type="button" className="project-chat__reset" title={t("Xóa toàn bộ lịch sử của bạn trong dự án này")} aria-label={t("Reset và xóa lịch sử chat")} onClick={() => void resetHistory()} disabled={loadingHistory || sending}><Icon name="trash" size={15} /><span>Reset</span></button>
              <button type="button" title={t("Thu gọn chat")} aria-label={t("Đóng cửa sổ chat")} onClick={() => setOpen(false)}><Icon name="close" size={16} /></button>
            </div>
          </header>
          {showHistory ? (
            <>
              <div className="project-chat__scope">{t("Câu trả lời chỉ dựa trên tài liệu của dự án này")}</div>
              {rateLimited
                ? <div className="project-chat__quota project-chat__quota--limited">{t("Quota: đang bị giới hạn request")}</div>
                : quota?.available && <div className="project-chat__quota">{t("Quota: đã dùng / còn")} {formatQuotaPercent(quota)} · reset {quota.limitReset ?? t("chưa đặt")}</div>}
              <div className="project-chat__document-scope">
                <span>{t("Phạm vi tài liệu")}</span>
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
              </div>
              <div className="project-chat__history">
                <div className="project-chat__history-title"><strong>{t("Lịch sử trò chuyện")}</strong><span>{sessions.length}</span></div>
                {sessions.length === 0 && <p className="project-chat__empty">{t("Chưa có cuộc trò chuyện nào.")}</p>}
                {sessions.map((session) => (
                  <button className={`project-chat__history-item ${session.id === sessionId ? 'active' : ''}`} key={session.id} onClick={() => void selectSession(session)}>
                    <span>{session.title}</span><time>{formatSessionDate(session.updatedAt)}</time>
                  </button>
                ))}
                <button type="button" className="project-chat__new" onClick={startNewChat}><Icon name="plus" size={15} />{t("Cuộc trò chuyện mới")}</button>
              </div>
            </>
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

          {!hasApiKey && <p className="project-chat__error" role="status">{t('Hãy nhập API key Gemini hoặc OpenRouter trong Cài đặt để dùng chatbot.')}</p>}
          {error && hasApiKey && <p className="project-chat__error" role="alert">{error}</p>}
          <form className="project-chat__composer" onSubmit={(event) => { event.preventDefault(); void sendQuestion() }}>
            <textarea
              value={question}
              onChange={(event) => setQuestion(event.target.value)}
              onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void sendQuestion() } }}
              placeholder={t("Nhập câu hỏi về tài liệu...")}
              aria-label={t("Câu hỏi về tài liệu dự án")}
              rows={1}
              disabled={sending || !hasApiKey}
            />
            <button type="submit" aria-label={t("Gửi câu hỏi")} disabled={!question.trim() || sending || !hasApiKey}><Icon name="send" size={18} /></button>
          </form>
          <footer className="project-chat__footer">{t("Enter để gửi · Shift + Enter để xuống dòng")}</footer>
        </section>
      )}
      <button
        type="button"
        className={`project-chat__launcher ${open ? 'is-open' : ''}`}
        aria-label={open ? t("Đóng chatbot dự án") : t("Mở chatbot dự án")}
        onClick={() => setOpen((value) => !value)}
      >
        <Icon name={open ? 'close' : 'comment'} size={23} />
      </button>
    </div>
  )
}
