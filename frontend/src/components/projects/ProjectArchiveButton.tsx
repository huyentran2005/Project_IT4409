import { useState } from 'react'
import type { ProjectSummary } from '../../types/task'
import { t } from '../../utils/i18n'
import { Icon } from '../ui/Icon'

interface ProjectArchiveButtonProps {
  project: ProjectSummary
  onChange: (projectId: string, isArchived: boolean) => Promise<void>
}

export function ProjectArchiveButton({ project, onChange }: ProjectArchiveButtonProps) {
  const [saving, setSaving] = useState(false)
  if (!project.isOwner) return null
  const label = project.isArchived ? t('Mở lại dự án') : t('Đóng dự án')

  async function toggle() {
    const prompt = project.isArchived
      ? t('Mở lại dự án “{0}” để các thành viên tiếp tục làm việc?', project.name)
      : t('Đóng dự án “{0}”? Mọi người, kể cả bạn, sẽ chỉ có thể xem cho đến khi bạn mở lại dự án.', project.name)
    if (!window.confirm(prompt)) return
    setSaving(true)
    try {
      await onChange(project.id, !project.isArchived)
    } catch (error) {
      window.alert(error instanceof Error ? error.message : t('Không thể cập nhật trạng thái dự án.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <button type="button" className="project-archive-button" disabled={saving}
      aria-label={`${label} ${project.name}`}
      onClick={toggle}>
      <Icon name={project.isArchived ? 'play' : 'lock'} size={14} />
      {saving ? t('Đang lưu...') : label}
    </button>
  )
}
