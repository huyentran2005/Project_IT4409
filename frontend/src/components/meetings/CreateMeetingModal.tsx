import { t } from '../../utils/i18n'
import { useId, useRef, useState } from 'react'
import type { Meeting, MeetingDraft } from '../../types/meeting'
import type { ProjectSummary } from '../../types/task'
import { DEFAULT_PROJECT_TIME_ZONE, projectDateTime } from '../../utils/date'
import { Avatar } from '../ui/Avatar'
import { Icon } from '../ui/Icon'
import { SelectDropdown } from '../ui/SelectDropdown'
import { FormDialog } from '../ui/FormDialog'

const roomLocation = 'Phòng họp'
const locations = ['Google Meet', 'Microsoft Teams', roomLocation]

function timeInputValue(minutes: number): string {
  const hours = String(Math.floor(minutes / 60)).padStart(2, '0')
  return `${hours}:${String(minutes % 60).padStart(2, '0')}`
}

function defaultMeetingSchedule(timeZone: string) {
  const now = projectDateTime(timeZone)
  let date = now.date
  const duration = 30
  let start = now.minutes
  // A meeting uses one date, so move a slot crossing midnight to the next day.
  if (start + duration >= 24 * 60) {
    const nextDay = new Date(`${date}T00:00:00Z`)
    nextDay.setUTCDate(nextDay.getUTCDate() + 1)
    date = nextDay.toISOString().slice(0, 10)
    start = 0
  }
  return { date, startTime: timeInputValue(start), endTime: timeInputValue(start + duration) }
}

/** Form dùng chung: không truyền `editing` = tạo mới; truyền `editing` = sửa meeting đó (lịch, link, địa điểm...). */
export function CreateMeetingModal({ project, editing, onClose, onCreate, onCancelMeeting }: { project: ProjectSummary; editing?: Meeting; onClose: () => void; onCreate: (meeting: MeetingDraft) => Promise<void> | void; onCancelMeeting?: () => Promise<void> | void }) {
  const isEditing = Boolean(editing)
  const timeZone = project.timezone || DEFAULT_PROJECT_TIME_ZONE
  const [meeting, setMeeting] = useState<MeetingDraft>(() => editing
    ? { title: editing.title, date: editing.date, startTime: editing.startTime, endTime: editing.endTime, location: editing.location, meetingUrl: editing.meetingUrl, description: editing.description }
    : { ...defaultMeetingSchedule(timeZone), title: '', location: 'Google Meet', meetingUrl: '', description: '' })
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [confirmingCancel, setConfirmingCancel] = useState(false)
  const [validateTime, setValidateTime] = useState(false)
  const timeErrorId = useId()
  const endTimeRef = useRef<HTMLInputElement>(null)
  const invalidTime = Boolean(meeting.startTime && meeting.endTime && meeting.endTime <= meeting.startTime)
  const showTimeError = validateTime && invalidTime
  const update = (field: keyof MeetingDraft, value: string) => setMeeting((current) => ({ ...current, [field]: value }))
  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (invalidTime) {
      setValidateTime(true)
      endTimeRef.current?.focus()
      return
    }
    if (!meeting.title.trim() || !meeting.meetingUrl.trim()) return
    setError('')
    setSubmitting(true)
    try {
      await onCreate(meeting)
      onClose()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : isEditing ? 'Không thể lưu thay đổi. Vui lòng thử lại.' : 'Không thể tạo meeting. Vui lòng thử lại.')
    } finally {
      setSubmitting(false)
    }
  }

  const cancelMeeting = async () => {
    if (!onCancelMeeting) return
    setError('')
    setSubmitting(true)
    try {
      await onCancelMeeting()
      onClose()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Không thể hủy meeting. Vui lòng thử lại.')
      setSubmitting(false)
    }
  }

  return (
    <FormDialog label={isEditing ? t("Chỉnh sửa cuộc họp") : t("Tạo meeting")} onClose={onClose}>
      <form className="create-modal meeting-modal" onSubmit={submit}>
        <div className="create-modal__header"><div><span>{project.name.toUpperCase()}</span><h2>{isEditing ? t("Chỉnh sửa cuộc họp") : t("Tạo meeting mới")}</h2></div><button type="button" className="icon-button" onClick={onClose} aria-label={t("Đóng")}><Icon name="close" /></button></div>
        <label>{t("Tiêu đề")}<input data-dialog-autofocus required value={meeting.title} onChange={(event) => update('title', event.target.value)} placeholder={t("Ví dụ: Sprint planning tuần 4")} /></label>
        <div className="create-modal__fields"><label>{t("Ngày họp")}<input type="date" required value={meeting.date} onChange={(event) => update('date', event.target.value)} /></label><label>{t("Địa điểm")}<SelectDropdown value={meeting.location} onChange={(value) => update('location', value)} ariaLabel={t("Địa điểm")} placeholder={t(meeting.location)} options={locations.map((value) => ({ value, label: t(value) }))} /></label></div>
        <div className="create-modal__fields">
          <label>{t("Bắt đầu")}<input type="time" required value={meeting.startTime} onChange={(event) => update('startTime', event.target.value)} /></label>
          <div>
            <label>{t("Kết thúc")}<input ref={endTimeRef} type="time" required value={meeting.endTime} aria-invalid={showTimeError} aria-describedby={showTimeError ? timeErrorId : undefined} onChange={(event) => update('endTime', event.target.value)} onBlur={() => setValidateTime(true)} /></label>
            {showTimeError && <p id={timeErrorId} className="auth-error meeting-time-error" role="alert">{t("Giờ kết thúc phải sau giờ bắt đầu.")}</p>}
          </div>
        </div>
        <label className="meeting-description">
          {t("Địa điểm hoặc Link")}
          <input
            type={meeting.location === roomLocation ? 'text' : 'url'}
            required
            maxLength={2000}
            value={meeting.meetingUrl}
            onChange={(event) => update('meetingUrl', event.target.value)}
            placeholder={meeting.location === roomLocation ? t("Ví dụ: Tầng 3, tòa nhà A") : 'https://meet.google.com/abc-defg-hij'}
          />
        </label>
        <label className="meeting-description">{t("Nội dung")}<textarea value={meeting.description} onChange={(event) => update('description', event.target.value)} placeholder={t("Mục tiêu và nội dung chính của cuộc họp")} /></label>
        <div className="meeting-attendees"><span>{t("Người tham gia")}</span><div>{project.members.map((member) => <Avatar user={member} size={30} key={member.id} />)}<small>{project.members.length} {t("thành viên")}</small></div></div>
        {error && <p className="auth-error" role="alert">{t(error)}</p>}
        {isEditing && onCancelMeeting && confirmingCancel && (
          <div className="meeting-cancel-confirm" role="alertdialog">
            <p>{t("Hủy meeting này? Meeting sẽ biến khỏi lịch và thành viên tham dự nhận thông báo.")}</p>
            <div>
              <button type="button" className="secondary-button" disabled={submitting} onClick={() => setConfirmingCancel(false)}>{t("Giữ lại")}</button>
              <button type="button" className="danger-button" disabled={submitting} onClick={() => void cancelMeeting()}>{submitting ? t("Đang hủy...") : t("Xác nhận hủy meeting")}</button>
            </div>
          </div>
        )}
        <div className="create-modal__actions">
          {isEditing && onCancelMeeting && !confirmingCancel && <button type="button" className="danger-button meeting-cancel-button" onClick={() => setConfirmingCancel(true)}><Icon name="trash" size={15} />{t("Hủy meeting")}</button>}
          <button type="button" className="secondary-button" onClick={onClose}>{isEditing ? t("Đóng") : t("Hủy")}</button>
          <button className="primary-button" type="submit" disabled={submitting}>
            <Icon name="video" size={16} />
            {submitting ? (isEditing ? t("Đang lưu...") : t("Đang tạo...")) : (isEditing ? t("Lưu thay đổi") : t("Tạo meeting"))}
          </button>
        </div>
      </form>
    </FormDialog>
  )
}
