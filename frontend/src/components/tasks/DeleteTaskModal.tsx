import { t } from '../../utils/i18n'
import type { Task } from '../../types/task'
import { DeleteConfirmDialog } from '../ui/DeleteConfirmDialog'

interface DeleteTaskModalProps {
  task: Task
  onClose: () => void
  onConfirm: () => Promise<void>
}

export function DeleteTaskModal({ task, onClose, onConfirm }: DeleteTaskModalProps) {
  return (
    <DeleteConfirmDialog
      title={t("Xóa công việc này?")}
      description={<>{t("Bạn có chắc chắn muốn xóa công việc")} <strong>“{task.title}”</strong> ({task.key}{t(") không? Hành động này không thể hoàn tác.")}</>}
      confirmLabel={t("Xóa công việc")}
      errorMessage={t("Không thể xóa công việc.")}
      onClose={onClose}
      onConfirm={onConfirm}
    />
  )
}
