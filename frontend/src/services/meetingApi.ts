import type { Meeting, MeetingDraft } from '../types/meeting'
import { apiRequest } from './apiClient'

export const meetingApi = {
  create(projectId: string, payload: MeetingDraft) {
    return apiRequest<Meeting>(`/api/projects/${projectId}/meetings`, {
      method: 'POST', body: JSON.stringify(payload),
    })
  },
  /** Sửa meeting: chỉ cần gửi các trường muốn đổi. */
  update(projectId: string, meetingId: string, payload: Partial<MeetingDraft>) {
    return apiRequest<Meeting>(`/api/projects/${projectId}/meetings/${meetingId}`, {
      method: 'PATCH', body: JSON.stringify(payload),
    })
  },
  /** Hủy meeting (xóa mềm); thành viên tham dự sẽ nhận thông báo. */
  cancel(projectId: string, meetingId: string) {
    return apiRequest<void>(`/api/projects/${projectId}/meetings/${meetingId}`, { method: 'DELETE' })
  },
  list(projectId: string) {
    return apiRequest<Meeting[]>(`/api/projects/${projectId}/meetings`)
  },
}
