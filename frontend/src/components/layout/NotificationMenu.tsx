import { getLocale, t } from '../../utils/i18n'
import { useCallback, useEffect, useRef, useState } from 'react'
import { notificationApi, type AppNotification, type NotificationPage } from '../../services/notificationApi'
import { Icon } from '../ui/Icon'

export function NotificationMenu({ version, onOpenTask }: { version: number; onOpenTask: (notification: AppNotification) => Promise<void> }) {
  const [open, setOpen] = useState(false)
  const [page, setPage] = useState(0)
  const [result, setResult] = useState<{ page: number; data: NotificationPage } | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const requestId = useRef(0)
  const acting = useRef(false)
  const mounted = useRef(false)
  const menu = useRef<HTMLDivElement>(null)
  const current = result?.page === page ? result.data : null
  const unread = result?.data.unreadCount ?? 0

  const load = useCallback(() => {
    if (acting.current) return
    const id = ++requestId.current
    return notificationApi.list(page * 20).then((data) => {
      if (mounted.current && id === requestId.current) {
        setResult({ page, data })
        setError('')
      }
    }).catch(() => {
      if (mounted.current && id === requestId.current) setError(t("Không tải được thông báo. Vui lòng thử lại."))
    })
  }, [page])

  useEffect(() => {
    mounted.current = true
    void load()
    const refresh = () => { if (!document.hidden) void load() }
    const timer = window.setInterval(refresh, 30000)
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      mounted.current = false
      requestId.current += 1
      window.clearInterval(timer)
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [load, version])

  useEffect(() => {
    if (!open) return
    const closeOutside = (event: PointerEvent) => {
      if (!menu.current?.contains(event.target as Node)) setOpen(false)
    }
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false) }
    document.addEventListener('pointerdown', closeOutside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', closeOutside)
      document.removeEventListener('keydown', escape)
    }
  }, [open])

  const act = async (notification?: AppNotification) => {
    if (acting.current) return
    acting.current = true
    requestId.current += 1
    setBusy(true)
    setError('')
    setNotice('')
    try {
      if (notification) {
        if (!notification.readAt) await notificationApi.read(notification.id)
        if (notification.taskDeleted) setNotice(t("Công việc này đã bị xóa. Thông báo đã được đánh dấu đã đọc."))
        else if (notification.projectId && (notification.taskId || notification.type.startsWith('meeting_'))) {
          await onOpenTask(notification)
          if (mounted.current) setOpen(false)
        }
      } else await notificationApi.readAll()
    } catch (reason) {
      if (mounted.current) setError(reason instanceof Error ? reason.message : t("Không thể xử lý thông báo."))
    } finally {
      acting.current = false
      if (mounted.current) {
        setBusy(false)
        const id = ++requestId.current
        try {
          const data = await notificationApi.list(page * 20)
          if (mounted.current && id === requestId.current) setResult({ page, data })
        } catch { /* Giữ lỗi thao tác; lần tải tiếp theo sẽ thử lại. */ }
      }
    }
  }

  const clearAll = async () => {
    if (acting.current) return
    acting.current = true
    requestId.current += 1
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await notificationApi.clearAll()
      if (mounted.current) {
        setPage(0)
        setResult({ page: 0, data: { items: [], unreadCount: 0, hasMore: false } })
      }
    } catch (reason) {
      if (mounted.current) setError(reason instanceof Error ? reason.message : t("Không thể xóa thông báo."))
    } finally {
      acting.current = false
      if (mounted.current) setBusy(false)
    }
  }

  const hasAnyNotifications = Boolean(current?.items.length || page > 0 || unread > 0)

  return <div className="notification-menu" ref={menu}>
    <button className="icon-button notification-button" aria-label={unread ? t("Thông báo, {0} chưa đọc", unread) : t("Thông báo")} aria-expanded={open} aria-controls="notification-panel" onClick={() => {
      setOpen((value) => !value)
      if (!open) { setNotice(''); void load() }
    }}><Icon name="bell" />{unread > 0 && <span className="notification-count">{unread > 99 ? '99+' : unread}</span>}</button>
    {open && <section className="notification-popover notification-panel" id="notification-panel" aria-label={t("Thông báo")}>
      <header><strong>{t("Thông báo")} {unread > 0 && t("({0} chưa đọc)", unread)}</strong><button aria-label={t("Đóng thông báo")} onClick={() => setOpen(false)}><Icon name="close" size={14} /></button></header>
      <div className="notification-tools">
        <button className="notification-clear" disabled={busy || !hasAnyNotifications} onClick={() => void clearAll()}>{t("Xóa hết thông báo")}</button>
        <button disabled={busy || unread === 0} onClick={() => void act()}>{t("Đọc tất cả")}</button>
      </div>
      {error && <div className="notification-feedback" role="alert">{error}</div>}
      {notice && <div className="notification-feedback" role="status">{notice}</div>}
      {!current && !error && <div className="view-empty" role="status">{t("Đang tải thông báo...")}</div>}
      {current && <>
        <div className="notification-items" aria-busy={busy}>
          {current.items.map((item) => <button key={item.id} className={`notification-item${item.readAt ? '' : ' unread'}`} disabled={busy} onClick={() => void act(item)}>
            <i aria-hidden="true" />
            <span>
              <strong>{item.title}</strong>
              <span className="notification-task">{[item.taskKey, item.taskTitle].filter(Boolean).join(' · ')}</span>
              <small>
                {item.projectName} · {new Intl.DateTimeFormat(getLocale(), { dateStyle: 'short', timeStyle: 'short' }).format(new Date(item.createdAt))}
                {!item.readAt && t(" · Chưa đọc")}
                {item.taskId && item.projectId && !item.taskDeleted && <em className="notification-refer"> · {t("Mở task")} →</em>}
              </small>
            </span>
          </button>)}
          {!current.items.length && !error && <div className="view-empty">{page ? t("Không còn thông báo ở trang này.") : t("Chưa có thông báo.")}</div>}
        </div>
        {(page > 0 || current.hasMore) && <div className="notification-pagination">
          <button disabled={busy || page === 0} onClick={() => setPage((value) => value - 1)}>{t("Trước")}</button>
          <span>{t("Trang {0}", page + 1)}</span>
          <button disabled={busy || !current.hasMore} onClick={() => setPage((value) => value + 1)}>{t("Sau")}</button>
        </div>}
      </>}
    </section>}
  </div>
}
