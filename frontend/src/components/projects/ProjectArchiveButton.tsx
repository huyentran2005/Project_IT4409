import { useState } from 'react'
import { createPortal } from 'react-dom'
import type { ProjectSummary } from '../../types/task'
import { t } from '../../utils/i18n'
import { FormDialog } from '../ui/FormDialog'
import { Icon } from '../ui/Icon'

interface ProjectArchiveButtonProps {
  project: ProjectSummary
  onChange: (projectId: string, isArchived: boolean) => Promise<void>
}

export function ProjectArchiveButton({ project, onChange }: ProjectArchiveButtonProps) {
  const [targetArchived, setTargetArchived] = useState<boolean | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  if (!project.isOwner) return null
  const label = project.isArchived ? t('Mở lại dự án') : t('Đóng dự án')
  const actionLabel = targetArchived ? t('Đóng dự án') : t('Mở lại dự án')
  const actionIcon = targetArchived ? 'lock' : 'play'

  function requestChange() {
    setError('')
    setTargetArchived(!project.isArchived)
  }

  function closeDialog() {
    if (!saving) setTargetArchived(null)
  }

  async function confirmChange(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saving || targetArchived === null) return
    if (targetArchived === project.isArchived) {
      setTargetArchived(null)
      return
    }
    setError('')
    setSaving(true)
    try {
      await onChange(project.id, targetArchived)
      setTargetArchived(null)
    } catch (error) {
      setError(error instanceof Error ? error.message : t('Không thể cập nhật trạng thái dự án.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <button type="button" className="project-archive-button" disabled={saving}
        aria-label={`${label} ${project.name}`} aria-haspopup="dialog"
        onClick={requestChange}>
        <Icon name={project.isArchived ? 'play' : 'lock'} size={14} />
        {label}
      </button>
      {targetArchived !== null && createPortal(
        <FormDialog label={actionLabel} onClose={closeDialog}>
          <form className="create-modal project-archive-modal" onSubmit={confirmChange} aria-busy={saving}>
            <div className="create-modal__header">
              <h2>{actionLabel}</h2>
              <button type="button" className="icon-button" onClick={closeDialog} disabled={saving} aria-label={t('Đóng')}><Icon name="close" /></button>
            </div>
            <p className="project-archive-modal__body">{targetArchived
              ? t('Đóng dự án “{0}”? Mọi người, kể cả bạn, sẽ chỉ có thể xem cho đến khi bạn mở lại dự án.', project.name)
              : t('Mở lại dự án “{0}” để các thành viên tiếp tục làm việc?', project.name)}</p>
            {error && <p className="auth-error" role="alert">{error}</p>}
            <div className="create-modal__actions">
              <button type="button" className="secondary-button" disabled={saving} onClick={closeDialog} data-dialog-autofocus>{t('Hủy')}</button>
              <button type="submit" className={targetArchived ? 'danger-button' : 'primary-button'} disabled={saving}>
                <Icon name={actionIcon} size={14} />{saving ? t('Đang lưu...') : actionLabel}
              </button>
            </div>
          </form>
        </FormDialog>,
        document.body,
      )}
    </>
  )
}
