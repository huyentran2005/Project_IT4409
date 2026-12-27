import type { AppNotification } from '../services/notificationApi'
import type { ActivityLog, ActivityLogChange } from '../types/project'
import { getLocale, t } from './i18n'

// These phrases are persisted by the API. Translate the system text at display
// time so older entries still work and names, titles and notes stay intact.
const taskNotificationActions = {
  'đã tạo công việc': 'created a task',
  'đã cập nhật công việc': 'updated a task',
  'đã đổi trạng thái công việc': 'changed the task status',
  'đã xóa công việc': 'deleted a task',
  'đã thêm bình luận': 'added a comment',
  'đã ghi giờ làm việc': 'logged time',
  'đã giao công việc cho bạn': 'assigned you a task',
  'đã chọn bạn làm người duyệt': 'assigned you as reviewer',
  'đã bỏ phân công của bạn khỏi công việc': 'unassigned you from the task',
  'đã thay đổi người duyệt công việc': 'changed the task reviewer',
  'đã nhắc đến bạn trong bình luận': 'mentioned you in a comment',
}

const meetingNotificationActions = {
  'đã hủy meeting': 'cancelled the meeting',
  'đã đổi lịch meeting': 'rescheduled the meeting',
  'đã đổi link tham gia meeting': 'changed the join link for the meeting',
  'đã đổi địa điểm hoặc link meeting': 'changed the address or link for the meeting',
  'đã đổi địa điểm meeting': 'changed the location of the meeting',
  'đã cập nhật meeting': 'updated the meeting',
}

export function notificationTitle({ title, type, taskKey }: AppNotification): string {
  if (getLocale() !== 'en-US') return title
  if (type === 'task_deadline_soon') return title.replace(/^Sắp hết hạn lúc 23:59(?= · )/, 'Due soon at 11:59 PM')

  if (type.startsWith('task_') && taskKey) {
    for (const [source, translated] of Object.entries(taskNotificationActions)) {
      const suffix = ` ${source} · ${taskKey}`
      if (title.endsWith(suffix)) return `${title.slice(0, -suffix.length)} ${translated} · ${taskKey}`
    }
  }

  if (type.startsWith('meeting_')) {
    for (const [source, translated] of Object.entries(meetingNotificationActions)) {
      const marker = ` ${source} “`
      const start = title.indexOf(marker)
      if (start === -1) continue
      const details = title.slice(start + marker.length).replace(/” \(lịch\/link\/địa điểm\)$/, '” (schedule/link/location)')
      return `${title.slice(0, start)} ${translated} “${details}`
    }
  }
  return title
}

const activityPrefixes = {
  'Đã tạo công việc ': 'created task ',
  'Đã xóa công việc ': 'deleted task ',
  'Đã cập nhật người duyệt cho công việc ': 'updated the reviewer for task ',
  'Đã cập nhật thuộc tính công việc ': 'updated the details of task ',
  'Đã thêm bình luận vào ': 'commented on ',
  'Đã cập nhật bản ghi timesheet thành ': 'updated the time entry to ',
  'Đã xóa bản ghi timesheet ': 'deleted a time entry of ',
  'đã cập nhật công việc · ': 'updated task · ',
  'đã ghi nhận thời gian làm việc · ': 'logged time · ',
  'đã thêm bình luận · ': 'added a comment · ',
  'đã tạo meeting · ': 'scheduled a meeting · ',
  'đã cập nhật meeting · ': 'updated the meeting · ',
  'đã hủy meeting · ': 'cancelled the meeting · ',
  'đã tải lên tài liệu · ': 'uploaded a document · ',
  'đã xóa tài liệu · ': 'deleted a document · ',
}

const taskStatuses: Record<string, string> = {
  backlog: 'Backlog',
  'in-progress': 'In progress',
  review: 'In review',
  done: 'Done',
}

export function activityDescription({ description }: ActivityLog): string {
  if (getLocale() !== 'en-US') return description
  const moved = description.match(/^đã chuyển trạng thái từ (\S+) sang (\S+)( · .+)$/s)
  if (moved) {
    const [, before, after, task] = moved
    return `changed status from ${taskStatuses[before] ?? t(before)} to ${taskStatuses[after] ?? t(after)}${task}`
  }
  const movedTask = description.match(/^Đã chuyển công việc (\S+) sang trạng thái (.+)$/s)
  if (movedTask) return `moved task ${movedTask[1]} to ${t(movedTask[2])}`
  const logged = description.match(/^Đã ghi nhận (.+) vào (\S+)$/s)
  if (logged) return `logged ${logged[1]} on ${logged[2]}`
  for (const [prefix, translated] of Object.entries(activityPrefixes)) {
    if (description.startsWith(prefix)) return translated + description.slice(prefix.length)
  }
  return description
}

export function activityValue(field: ActivityLogChange['field'], value: string | null): string {
  if (value === null) return t("Chưa có")
  return ['type', 'status', 'priority'].includes(field) ? t(value) : value
}
