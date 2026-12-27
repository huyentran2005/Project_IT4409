import { getLocale, t } from '../../utils/i18n'
import { activityDescription, activityValue } from '../../utils/activityText'
import { useEffect, useMemo, useState } from 'react'
import type { ActivityLog } from '../../types/project'
import { projectApi } from '../../services/projectApi'
import { Icon } from '../ui/Icon'
import { SelectDropdown } from '../ui/SelectDropdown'

const actionLabels: Record<ActivityLog['action'], string> = {
  created: 'Tạo mới', updated: 'Cập nhật', deleted: 'Xóa', logged_time: 'Ghi giờ', meeting_created: 'Meeting',
}

const emptyLogs: ActivityLog[] = []

interface LogResult {
  key: string
  logs: ActivityLog[]
  error: string
}

const relativeTime = (date: string) => {
  const minutes = Math.max(0, Math.floor((Date.now() - new Date(date).getTime()) / 60000))
  if (minutes < 60) return t("{0} phút trước", minutes)
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return t("{0} giờ trước", hours)
  return new Intl.DateTimeFormat(getLocale()).format(new Date(date))
}

export function SystemLogView({ projectId }: { projectId: string }) {
  const [action, setAction] = useState('all')
  const [entity, setEntity] = useState('all')
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState<LogResult | null>(null)
  const requestKey = `${projectId}:${attempt}`
  const loading = result?.key !== requestKey
  const error = loading ? '' : result.error
  const activityLogs = loading ? emptyLogs : result.logs

  useEffect(() => {
    let cancelled = false
    projectApi.getActivityLogs(projectId)
      .then((logs) => {
        if (!cancelled) setResult({ key: requestKey, logs, error: '' })
      })
      .catch(() => {
        if (!cancelled) setResult({ key: requestKey, logs: [], error: t("Không tải được nhật ký. Vui lòng thử lại.") })
      })
    return () => { cancelled = true }
  }, [projectId, requestKey])

  const logs = useMemo(() => activityLogs.filter((log) => (
    (action === 'all' || log.action === action)
    && (entity === 'all' || log.entityType === entity)
    && (!fromDate || new Date(log.createdAt) >= new Date(`${fromDate}T00:00:00`))
    && (!toDate || new Date(log.createdAt) <= new Date(`${toDate}T23:59:59`))
  )), [action, activityLogs, entity, fromDate, toDate])

  return (
    <section className="system-log-view">
      <header><div><h2>{t("Nhật ký thay đổi")}</h2><p>{t("Các hoạt động đã được ghi nhận trong dự án — ai làm gì và khi nào.")}</p></div><button className="secondary-button" type="button" disabled={loading} onClick={() => setAttempt((value) => value + 1)}>{t("Làm mới nhật ký")}</button></header>
      <div className="log-filters">
        <SelectDropdown value={action} onChange={setAction} ariaLabel={t("Lọc theo hành động")} options={[['all', t("Mọi hành động")], ['created', t("Tạo mới")], ['updated', t("Cập nhật")], ['logged_time', t("Ghi giờ")], ['meeting_created', 'Meeting'], ['deleted', t("Xóa")]].map(([value, label]) => ({ value, label }))} />
        <SelectDropdown value={entity} onChange={setEntity} ariaLabel={t("Lọc theo đối tượng")} options={[['all', t("Mọi đối tượng")], ['task', t("Công việc")], ['timesheet', 'Timesheet'], ['meeting', 'Meeting'], ['document', t("Tài liệu")], ['member', t("Thành viên")]].map(([value, label]) => ({ value, label }))} />
        <label>{t("Từ ngày")}<input type="date" value={fromDate} onChange={(event) => setFromDate(event.target.value)} /></label><label>{t("Đến ngày")}<input type="date" value={toDate} onChange={(event) => setToDate(event.target.value)} /></label>{!loading && !error && <strong>{logs.length} {t("hoạt động")}</strong>}
      </div>
      <h3>{t("GẦN ĐÂY")}</h3>
      <div className="log-list" aria-busy={loading}>
        {loading && <div className="view-empty" role="status">{t("Đang tải nhật ký...")}</div>}
        {error && <div className="view-empty" role="alert"><p>{error}</p><button className="primary-button" type="button" onClick={() => setAttempt((value) => value + 1)}>{t("Thử lại")}</button></div>}
        {!loading && !error && <>{logs.map((log) => (
          <article className="log-entry" key={log.id}>
            <span className={`log-action log-action--${log.action}`}><Icon name={log.action === 'created' || log.action === 'logged_time' ? 'plus' : log.action === 'meeting_created' ? 'video' : 'check'} size={17} /></span>
            <span className="log-avatar">{log.actorInitials}</span>
            <div className="log-entry-content">
              <p><strong>{log.actor}</strong> {activityDescription(log)}</p>
              <small>{relativeTime(log.createdAt)} · {log.changeCount} {t("trường được ghi nhận")}</small>
              {!!log.changeDetails?.length && <dl className="log-changes">
                {log.changeDetails.map((change) => <div className="log-change" key={change.field}>
                  <dt>{t(change.label)}</dt>
                  <dd>
                    {change.hasPreviousValue ? <>
                      <div className="log-change-value"><span className="log-change-caption">{getLocale() === 'en-US' ? 'Before' : 'Trước'}</span><span>{activityValue(change.field, change.oldValue)}</span></div>
                      <span className="log-change-arrow" aria-label={t("thay đổi thành")}>→</span>
                      <div className="log-change-value"><span className="log-change-caption">{getLocale() === 'en-US' ? 'After' : 'Sau'}</span><span>{activityValue(change.field, change.newValue)}</span></div>
                    </> : <div className="log-change-value"><span>{activityValue(change.field, change.newValue)}</span></div>}
                  </dd>
                </div>)}
              </dl>}
              {log.action === 'updated' && !log.changeDetails?.length && <small>{t("Nhật ký này chưa lưu chi tiết thay đổi.")}</small>}
            </div>
            <i>{t(actionLabels[log.action])}</i>
          </article>
        ))}{!logs.length && <div className="view-empty">{activityLogs.length ? t("Không có hoạt động phù hợp với bộ lọc.") : t("Dự án chưa có hoạt động được ghi nhận.")}</div>}</>}
      </div>
    </section>
  )
}
