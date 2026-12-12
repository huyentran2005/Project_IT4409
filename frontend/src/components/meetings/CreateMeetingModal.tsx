import { t } from '../../utils/i18n'
import { useState } from 'react'
import type { Meeting, MeetingDraft } from '../../types/meeting'
import type { ProjectSummary } from '../../types/task'
import { Avatar } from '../ui/Avatar'
import { Icon } from '../ui/Icon'
import { SelectDropdown } from '../ui/SelectDropdown'

const baseLocations = ['Google Meet', 'Microsoft Teams', 'Phòng họp A', 'Phòng họp B']

/** Form dùng chung: không truyền `editing` = tạo mới; truyền `editing` = sửa meeting đó (lịch, link, địa điểm...). */
export function CreateMeetingModal({ project, editing, onClose, onCreate, onCancelMeeting }: { project: ProjectSummary; editing?: Meeting; onClose: () => void; onCreate: (meeting: MeetingDraft) => Promise<void> | void; onCancelMeeting?: () => Promise<void> | void }) {
  const isEditing = Boolean(editing)
  const [meeting, setMeeting] = useState<MeetingDraft>(() => editing
    ? { title: editing.title, date: editing.date, startTime: editing.startTime, endTime: editing.endTime, location: editing.location, meetingUrl: editing.meetingUrl, description: editing.description }
    : { title: '', date: '2026-10-17', startTime: '09:00', endTime: '09:30', location: 'Google Meet', meetingUrl: '', description: '' })
  const locations = baseLocations.includes(meeting.location) ? baseLocations : [meeting.location, ...baseLocations]
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [confirmingCancel, setConfirmingCancel] = useState(false)
  const update = (field: keyof MeetingDraft, value: string) => setMeeting((current) => ({ ...current, [field]: value }))
  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!meeting.title.trim() || !meeting.meetingUrl.trim() || meeting.endTime <= meeting.startTime) return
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
    <div className="modal-layer" role="dialog" aria-modal="true" aria-label={t("Tạo meeting")}>
      <button className="modal-scrim" onClick={onClose} aria-label={t("Đóng")} />
      <form className="create-modal meeting-modal" onSubmit={submit}>
        <div className="create-modal__header"><div><span>{project.name.toUpperCase()}</span><h2>{t("Tạo meeting mới")}</h2></div><button type="button" className="icon-button" onClick={onClose}><Icon name="close" /></button></div>
        <label>{t("Tiêu đề")}<input autoFocus required value={meeting.title} onChange={(event) => update('title', event.target.value)} placeholder={t("Ví dụ: Sprint planning tuần 4")} /></label>
        <div className="create-modal__fields"><label>{t("Ngày họp")}<input type="date" required value={meeting.date} onChange={(event) => update('date', event.target.value)} /></label><label>{t("Địa điểm")}<SelectDropdown value={meeting.location} onChange={(value) => update('location', value)} ariaLabel={t("Địa điểm")} options={locations.map((value) => ({ value, label: t(value) }))} /></label></div>
        <div className="create-modal__fields"><label>{t("Bắt đầu")}<input type="time" required value={meeting.startTime} onChange={(event) => update('startTime', event.target.value)} /></label><label>{t("Kết thúc")}<input type="time" required min={meeting.startTime} value={meeting.endTime} onChange={(event) => update('endTime', event.target.value)} /></label></div>
        <label className="meeting-description">Link tham gia<input type="url" required value={meeting.meetingUrl} onChange={(event) => update('meetingUrl', event.target.value)} placeholder="https://meet.google.com/abc-defg-hij" /></label>
        <label className="meeting-description">{t("Nội dung")}<textarea value={meeting.description} onChange={(event) => update('description', event.target.value)} placeholder={t("Mục tiêu và nội dung chính của cuộc họp")} /></label>
        <div className="meeting-attendees"><span>{t("Người tham gia")}</span><div>{project.members.map((member) => <Avatar user={member} size={30} key={member.id} />)}<small>{project.members.length} {t("thành viên")}</small></div></div>
        {error && <p className="auth-error" role="alert">{error}</p>}
        {isEditing && onCancelMeeting && confirmingCancel && <div className="meeting-cancel-confirm" role="alertdialog"><p>Hủy meeting này? Meeting sẽ biến khỏi lịch và thành viên tham dự nhận thông báo.</p><div><button type="button" className="secondary-button" disabled={submitting} onClick={() => setConfirmingCancel(false)}>Giữ lại</button><button type="button" className="danger-button" disabled={submitting} onClick={() => void cancelMeeting()}>{submitting ? 'Đang hủy...' : 'Xác nhận hủy meeting'}</button></div></div>}
        <div className="create-modal__actions">{isEditing && onCancelMeeting && !confirmingCancel && <button type="button" className="danger-button meeting-cancel-button" onClick={() => setConfirmingCancel(true)}><Icon name="trash" size={15} />Hủy meeting</button>}<button type="button" className="secondary-button" onClick={onClose}>{isEditing ? 'Đóng' : 'Hủy'}</button><button className="primary-button" type="submit" disabled={submitting}><Icon name="video" size={16} />{submitting ? (isEditing ? 'Đang lưu...' : 'Đang tạo...') : (isEditing ? 'Lưu thay đổi' : 'Tạo meeting')}</button></div>
      </form>
    </div>
  )
}
