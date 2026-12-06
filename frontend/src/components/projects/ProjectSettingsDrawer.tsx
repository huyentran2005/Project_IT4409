import { getLocale, t } from '../../utils/i18n'
import { useEffect, useRef, useState } from 'react'
import type { ProjectSummary, UserSummary } from '../../types/task'
import type { ProjectDocument, ProjectInvitation, ProjectMember, ProjectRole, RolePermission } from '../../types/project'
import { Avatar } from '../ui/Avatar'
import { Icon } from '../ui/Icon'
import { SelectDropdown } from '../ui/SelectDropdown'
import { ApiError } from '../../services/apiClient'
import { projectApi } from '../../services/projectApi'

type SettingsTab = 'members' | 'roles' | 'documents'

const tabs: { id: SettingsTab; label: string; icon: string }[] = [
  { id: 'members', label: 'Thành viên', icon: 'users' },
  { id: 'roles', label: 'Vai trò & phân quyền', icon: 'shield' },
  { id: 'documents', label: 'Tài liệu', icon: 'file' },
]

const roleLabels: Record<ProjectRole, string> = {
  owner: 'Chủ dự án', manager: 'Quản lý', member: 'Thành viên', viewer: 'Chỉ xem',
}
const projectRoles: ProjectRole[] = ['owner', 'manager', 'member', 'viewer']
const permissionIcons: Record<string, string> = {
  'project.manage': 'settings',
  'member.manage': 'users',
  'task.manage': 'check',
  'document.manage': 'file',
  'project.view': 'eye',
}

const clonePermissions = (permissions: RolePermission[]) => permissions.map((permission) => ({
  ...permission,
  roles: [...permission.roles],
}))

const memberToUserSummary = (member: ProjectMember): UserSummary => ({
  id: member.id,
  name: member.name,
  email: member.email,
  avatarUrl: member.avatarUrl ?? undefined,
  initials: member.initials,
  color: member.color,
})

interface ProjectSettingsDrawerProps {
  project: ProjectSummary
  documents: ProjectDocument[]
  onMembersChange: (members: UserSummary[]) => void
  onUpload: (file: File) => Promise<void>
  onDownload?: (document: ProjectDocument) => Promise<void>
  onDelete?: (document: ProjectDocument) => Promise<void>
  onClose: () => void
}

export function ProjectSettingsDrawer({ project, documents, onMembersChange, onUpload, onDownload, onDelete, onClose }: ProjectSettingsDrawerProps) {
  const [activeTab, setActiveTab] = useState<SettingsTab>('members')
  const [inviteOpen, setInviteOpen] = useState(false)
  const [inviteEmail, setInviteEmail] = useState('')
  const [inviteRole, setInviteRole] = useState<ProjectRole>('member')
  const [inviteSending, setInviteSending] = useState(false)
  const [inviteResult, setInviteResult] = useState<{ kind: 'success' | 'error'; message: string } | null>(null)
  const [members, setMembers] = useState<ProjectMember[]>([])
  const [invitations, setInvitations] = useState<ProjectInvitation[]>([])
  const [rolePermissions, setRolePermissions] = useState<RolePermission[]>([])
  const [savedRolePermissions, setSavedRolePermissions] = useState<RolePermission[]>([])
  const [loadingSettings, setLoadingSettings] = useState(true)
  const [permissionsDirty, setPermissionsDirty] = useState(false)
  const [permissionsSaved, setPermissionsSaved] = useState(false)
  const [permissionError, setPermissionError] = useState<string | null>(null)
  const [savingPermissions, setSavingPermissions] = useState(false)
  const [changingMemberId, setChangingMemberId] = useState<string | null>(null)
  const [removingMemberId, setRemovingMemberId] = useState<string | null>(null)
  const [cancellingInvitationId, setCancellingInvitationId] = useState<string | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const [uploadingCount, setUploadingCount] = useState(0)
  const [retryingDocumentId, setRetryingDocumentId] = useState<string | null>(null)
  const [documentError, setDocumentError] = useState('')
  const currentUserId = (() => {
    try { return JSON.parse(localStorage.getItem('taskflow-current-user') ?? 'null')?.id as string | undefined } catch { return undefined }
  })()
  const currentRole = currentUserId ? members.find((member) => member.id === currentUserId)?.role.code : undefined
  const hasPermission = (permissionKey: string) => {
    if (!currentRole) return false
    return rolePermissions.some((permission) => permission.key === permissionKey && permission.roles.includes(currentRole))
  }
  const canManageMembers = hasPermission('member.manage')
  const canManageProject = hasPermission('project.manage')
  const canManageDocuments = hasPermission('document.manage')

  useEffect(() => {
    let active = true

    Promise.all([
      projectApi.getMembers(project.id),
      projectApi.getRolePermissions(project.id),
    ])
      .then(([members, permissions]) => {
        if (!active) return
        setMembers(members)
        onMembersChange(members.map(memberToUserSummary))
        setRolePermissions(clonePermissions(permissions))
        setSavedRolePermissions(clonePermissions(permissions))
        setPermissionError(null)
      })
      .catch((error) => {
        if (!active) return
        setPermissionError(error instanceof ApiError ? error.message : t("Không thể tải dữ liệu phân quyền"))
      })
      .finally(() => {
        if (active) setLoadingSettings(false)
      })

    return () => { active = false }
  }, [project.id, onMembersChange])

  useEffect(() => {
    if (!canManageMembers) return
    let active = true
    projectApi.getInvitations(project.id)
      .then((items) => {
        if (active) setInvitations(items)
      })
      .catch((error) => {
        if (active) setPermissionError(error instanceof ApiError ? error.message : t("Không thể tải danh sách lời mời"))
      })
    return () => { active = false }
  }, [canManageMembers, project.id])

  const invite = async (event: React.FormEvent) => {
    event.preventDefault()
    const email = inviteEmail.trim().toLowerCase()
    if (!email || members.some((member) => member.email.toLowerCase() === email)) return
    setInviteSending(true)
    setInviteResult(null)
    try {
      const invitation = await projectApi.inviteMember(project.id, email, inviteRole)
      setInvitations((current) => [invitation, ...current.filter((item) => item.id !== invitation.id)])
      setInviteEmail('')
      setInviteResult({ kind: 'success', message: t("Đã gửi lời mời tới {0}", email) })
    } catch (error) {
      setInviteResult({ kind: 'error', message: error instanceof ApiError ? error.message : t("Không thể gửi lời mời") })
    } finally {
      setInviteSending(false)
    }
  }

  const upload = async (files?: File[]) => {
    if (!files?.length) return
    setDocumentError('')
    setUploadingCount((count) => count + files.length)
    await Promise.all(files.map(async (file) => {
      try {
        await onUpload(file)
      } catch (reason) {
        const message = reason instanceof Error ? reason.message : t("Không thể tải tệp lên.")
        setDocumentError((current) => [current, `${file.name}: ${message}`].filter(Boolean).join(' · '))
      } finally {
        setUploadingCount((count) => Math.max(0, count - 1))
      }
    }))
  }
  const download = async (document: ProjectDocument) => {
    setDocumentError('')
    try { await onDownload?.(document) } catch (reason) { setDocumentError(reason instanceof Error ? reason.message : t("Không thể tải tệp xuống.")) }
  }
  const [deletingDocumentId, setDeletingDocumentId] = useState<string | null>(null)
  const removeDocument = async (document: ProjectDocument) => {
    if (!window.confirm(t("Xóa tài liệu “{0}”? Tệp sẽ bị xóa khỏi kho lưu trữ và chatbot không còn dùng tài liệu này.", document.name))) return
    setDocumentError('')
    setDeletingDocumentId(document.id)
    try { await onDelete?.(document) } catch (reason) {
      setDocumentError(`${document.name}: ${reason instanceof Error ? reason.message : t("Không thể xóa tài liệu.")}`)
    } finally { setDeletingDocumentId(null) }
  }
  const retryProcessing = async (document: ProjectDocument) => {
    setDocumentError('')
    setRetryingDocumentId(document.id)
    try {
      await projectApi.reprocessDocument(project.id, document.id)
    } catch (reason) {
      setDocumentError(`${document.name}: ${reason instanceof Error ? reason.message : t("Không thể đưa tệp vào hàng đợi.")}`)
    } finally {
      setRetryingDocumentId(null)
    }
  }

  const changeMemberRole = async (memberId: string, role: ProjectRole) => {
    if (!canManageMembers) return
    const previousRole = members.find((member) => member.id === memberId)?.role.code
    if (!previousRole) return
    setChangingMemberId(memberId)
    setPermissionError(null)
    setMembers((current) => current.map((member) => member.id === memberId
      ? { ...member, role: { ...member.role, code: role, name: roleLabels[role] } }
      : member))
    try {
      await projectApi.updateMemberRole(project.id, memberId, role)
    } catch (error) {
      setMembers((current) => current.map((member) => member.id === memberId
        ? { ...member, role: { ...member.role, code: previousRole, name: roleLabels[previousRole] } }
        : member))
      setPermissionError(error instanceof ApiError ? error.message : t("Không thể thay đổi vai trò"))
    } finally {
      setChangingMemberId(null)
    }
  }

  const removeMember = async (memberId: string) => {
    if (!canManageMembers) return
    setRemovingMemberId(memberId)
    setPermissionError(null)
    try {
      await projectApi.removeMember(project.id, memberId)
      const nextMembers = members.filter((member) => member.id !== memberId)
      setMembers(nextMembers)
      onMembersChange(nextMembers.map(memberToUserSummary))
    } catch (error) {
      setPermissionError(error instanceof ApiError ? error.message : t("Không thể xóa thành viên"))
    } finally {
      setRemovingMemberId(null)
    }
  }

  const cancelInvitation = async (invitationId: string) => {
    if (!canManageMembers) return
    setCancellingInvitationId(invitationId)
    setPermissionError(null)
    try {
      await projectApi.cancelInvitation(project.id, invitationId)
      setInvitations((current) => current.filter((item) => item.id !== invitationId))
    } catch (error) {
      setPermissionError(error instanceof ApiError ? error.message : t("Không thể hủy lời mời"))
    } finally {
      setCancellingInvitationId(null)
    }
  }

  const togglePermission = (permissionKey: string, role: ProjectRole) => {
    if (!canManageProject || role === 'owner' || permissionKey === 'project.view') return
    setRolePermissions((current) => current.map((permission) => permission.key === permissionKey
      ? { ...permission, roles: permission.roles.includes(role) ? permission.roles.filter((item) => item !== role) : [...permission.roles, role] }
      : permission))
    setPermissionsDirty(true)
    setPermissionsSaved(false)
  }

  const savePermissions = async () => {
    if (!canManageProject) return
    setSavingPermissions(true)
    setPermissionError(null)
    try {
      const saved = await projectApi.updateRolePermissions(project.id, rolePermissions)
      setRolePermissions(clonePermissions(saved))
      setSavedRolePermissions(clonePermissions(saved))
      setPermissionsDirty(false)
      setPermissionsSaved(true)
    } catch (error) {
      setPermissionError(error instanceof ApiError ? error.message : t("Không thể lưu cấu hình phân quyền"))
    } finally {
      setSavingPermissions(false)
    }
  }

  const resetPermissions = () => {
    if (!canManageProject) return
    setRolePermissions(clonePermissions(savedRolePermissions))
    setPermissionsDirty(false)
    setPermissionsSaved(false)
  }

  return (
    <>
      <button className="drawer-scrim" onClick={onClose} aria-label={t("Đóng cấu hình dự án")} />
      <aside className="project-settings" aria-label={t("Cấu hình dự án")}>
        <header className="settings-header">
          <div><span className="settings-icon"><Icon name="settings" size={18} /></span><div><strong>{t("Cấu hình dự án")}</strong><small>{project.name}</small></div></div>
          <button className="icon-button" onClick={onClose} aria-label={t("Đóng")}><Icon name="close" /></button>
        </header>

        <nav className="settings-tabs">
          {tabs.map((tab) => <button className={activeTab === tab.id ? 'active' : ''} onClick={() => setActiveTab(tab.id)} key={tab.id}><Icon name={tab.icon} size={16} />{t(tab.label)}</button>)}
        </nav>

        <div className="settings-content">
          {activeTab === 'members' && (
            <section>
              <div className="settings-section-title"><div><h2>{t("Danh sách thành viên")}</h2><p>{members.length} {t("người đang tham gia dự án")}</p></div><button className="primary-button" disabled={!canManageMembers} title={canManageMembers ? t("Mời thành viên") : t("Bạn không có quyền quản lý thành viên")} onClick={() => { setInviteResult(null); setInviteOpen(true) }}><Icon name="plus" size={15} />{t("Mời thành viên")}</button></div>
              {permissionError && <div className="invitation-result invitation-result--error">{permissionError}</div>}
              <div className="member-list">
                {loadingSettings && <div className="settings-empty">{t("Đang tải thành viên...")}</div>}
                {!loadingSettings && members.length === 0 && <div className="settings-empty">{t("Chưa có thành viên nào.")}</div>}
                {members.map((member) => {
                  const role = member.role.code
                  const locked = !canManageMembers || changingMemberId === member.id || removingMemberId === member.id || role === 'owner' || member.id === currentUserId
                  return <div className="member-row" key={member.id}><Avatar user={memberToUserSummary(member)} size={36} /><div><strong>{member.name}</strong><span>{member.email}</span></div><SelectDropdown className={`role-badge role-badge--${role}`} value={role} disabled={locked} onChange={(value) => void changeMemberRole(member.id, value as ProjectRole)} ariaLabel={t("Vai trò của {0}", member.name)} options={(Object.keys(roleLabels) as ProjectRole[]).map((value) => ({ value, label: t(roleLabels[value]), disabled: value === 'owner' || (currentRole !== 'owner' && value === 'manager') }))} /><button className="member-remove-button" disabled={locked} title={locked ? t("Không thể xóa thành viên này") : t("Xóa {0} khỏi dự án", member.name)} onClick={() => void removeMember(member.id)} aria-label={t("Xóa {0} khỏi dự án", member.name)}><Icon name="trash" size={15} /></button></div>
                })}
              </div>
              {canManageMembers && (
                <div className="pending-invitations">
                  <div className="pending-invitations__title"><div><h3>{t("Lời mời đang chờ")}</h3><p>{invitations.filter((item) => item.status === 'pending').length} {t("lời mời chưa được chấp nhận")}</p></div></div>
                  <div className="invitation-list">
                    {invitations.filter((item) => item.status === 'pending').length === 0 && <div className="settings-empty">{t("Không có lời mời đang chờ.")}</div>}
                    {invitations.filter((item) => item.status === 'pending').map((invitation) => <div className="pending-invitation-row" key={invitation.id}><span className="pending-invitation-row__icon"><Icon name="mail" size={17} /></span><div><strong>{invitation.email}</strong><span>{t(roleLabels[invitation.roleCode])} {t("· hết hạn")} {new Intl.DateTimeFormat(getLocale()).format(new Date(invitation.expiresAt))}</span></div><button disabled={cancellingInvitationId === invitation.id} onClick={() => void cancelInvitation(invitation.id)}>{cancellingInvitationId === invitation.id ? t("Đang hủy...") : t("Hủy lời mời")}</button></div>)}
                  </div>
                </div>
              )}
            </section>
          )}

          {activeTab === 'roles' && (
            <section>
              <div className="settings-section-title"><div><h2>{t("Vai trò và phân quyền")}</h2><p>{canManageProject ? t("Nhấn vào từng ô để bật hoặc tắt quyền của vai trò") : t("Bạn chỉ có quyền xem cấu hình phân quyền")}</p></div><div className="permission-actions"><button className="secondary-button" disabled={!canManageProject || !permissionsDirty || savingPermissions} title={canManageProject ? t("Hoàn tác các thay đổi chưa lưu") : t("Bạn không có quyền quản lý dự án")} onClick={resetPermissions}>{t("Hoàn tác")}</button><button className="primary-button" disabled={!canManageProject || !permissionsDirty || savingPermissions} title={canManageProject ? t("Lưu cấu hình phân quyền") : t("Bạn không có quyền quản lý dự án")} onClick={() => void savePermissions()}>{savingPermissions ? t("Đang lưu...") : t("Lưu thay đổi")}</button></div></div>
              {permissionsSaved && <div className="permission-saved"><Icon name="check" size={15} />{t("Đã lưu cấu hình phân quyền của dự án.")}</div>}
              {permissionError && <div className="invitation-result invitation-result--error">{permissionError}</div>}
              <div className="permission-table">
                <div className="permission-head"><span>{t("Quyền truy cập")}</span>{projectRoles.map((role) => <span className={`permission-role permission-role--${role}`} key={role}>{t(roleLabels[role])}</span>)}</div>
                {loadingSettings && <div className="settings-empty">{t("Đang tải cấu hình phân quyền...")}</div>}
                {rolePermissions.map((permission) => <div className="permission-row" key={permission.key}><div className="permission-name"><span className="permission-name__icon"><Icon name={permissionIcons[permission.key] ?? 'shield'} size={16} /></span><span><strong>{t(permission.label)}</strong><small>{t(permission.description)}</small></span></div>{projectRoles.map((role) => { const allowed = permission.roles.includes(role); const locked = !canManageProject || role === 'owner' || permission.key === 'project.view'; return <button className={`permission-toggle permission-toggle--${role} ${allowed ? 'allowed' : ''}`} disabled={locked} data-role-label={t(roleLabels[role])} aria-pressed={allowed} aria-label={t("{0} quyền {1} cho {2}", allowed ? t('Tắt') : t('Bật'), t(permission.label), t(roleLabels[role]))} onClick={() => togglePermission(permission.key, role)} key={role}><span>{allowed ? '✓' : ''}</span></button> })}</div>)}
              </div>
            </section>
          )}

          {activeTab === 'documents' && (
            <section>
              <div className="settings-section-title"><div><h2>{t("Tài liệu dự án")}</h2><p>{t("Tài liệu dùng chung cho các thành viên")}</p></div><button className="primary-button" disabled={!canManageDocuments} title={canManageDocuments ? t("Tải tài liệu lên") : t("Bạn không có quyền quản lý tài liệu")} onClick={() => fileInput.current?.click()}><Icon name="upload" size={15} />{uploadingCount > 0 ? t("Đang tải {0} tệp...", uploadingCount) : t("Tải lên")}</button><input ref={fileInput} type="file" multiple hidden onChange={(event) => { const files = Array.from(event.target.files ?? []); event.target.value = ''; void upload(files) }} /></div>
              {documentError && <p className="auth-error" role="alert">{documentError}</p>}
              <div className="document-list">
               {documents.map((document) => {
                 const processingLabels = { uploaded: t("Đã tải lên"), queued: t("Đang chờ xử lý"), processing: t("Đang xử lý"), completed: t("Đã xử lý"), failed: t("Xử lý lỗi"), unsupported: t("Chưa hỗ trợ xử lý") }
                 return <div className="document-row" key={document.id}><span className="document-icon"><Icon name="file" size={18} /></span><div><strong>{document.name}</strong><span>{document.type} · {document.size} · {document.updatedBy} · {processingLabels[document.processingStatus]}{document.processingError && <> · {document.processingError}</>}{document.processingStatus === 'failed' && canManageDocuments && <> · <button type="button" disabled={retryingDocumentId === document.id} onClick={() => void retryProcessing(document)}>{retryingDocumentId === document.id ? t("Đang gửi lại...") : t("Thử xử lý lại")}</button></>}{onDownload && <> · <button type="button" onClick={() => void download(document)}>{t("Tải xuống")}</button></>}{onDelete && canManageDocuments && <> · <button type="button" className="document-delete" disabled={deletingDocumentId === document.id} onClick={() => void removeDocument(document)}>{deletingDocumentId === document.id ? t("Đang xóa...") : t("Xóa")}</button></>}</span></div><time>{new Intl.DateTimeFormat(getLocale()).format(new Date(document.updatedAt))}</time></div>
               }
               )}
              </div>
            </section>
          )}
        </div>
      </aside>

      {inviteOpen && (
        <div className="modal-layer" role="dialog" aria-modal="true" aria-label={t("Mời thành viên")}>
          <button className="modal-scrim" disabled={inviteSending} onClick={() => setInviteOpen(false)} aria-label={t("Đóng")} />
          <form className="create-modal invite-member-modal" onSubmit={(event) => void invite(event)}>
            <div className="create-modal__header">
              <div><span>{project.key}</span><h2>{t("Mời thành viên")}</h2></div>
              <button type="button" className="icon-button" disabled={inviteSending} onClick={() => setInviteOpen(false)} aria-label={t("Đóng")}><Icon name="close" /></button>
            </div>

            {inviteResult?.kind === 'success' ? (
              <div className="invite-member-success">
                <span><Icon name="check" size={22} /></span>
                <strong>{t("Đã gửi lời mời")}</strong>
                <p>{inviteResult.message}{t(". Người nhận cần đăng nhập đúng email để chấp nhận.")}</p>
              </div>
            ) : (
              <>
                <p className="invite-member-modal__intro">{t("Gửi lời mời tham gia")} <strong>{project.name}</strong> {t('qua email.')}</p>
                <label>{t("Email người nhận")}<input autoFocus required type="email" value={inviteEmail} onChange={(event) => setInviteEmail(event.target.value)} placeholder="email@company.com" /></label>
                <label className="invite-member-role">{t("Vai trò")}<SelectDropdown value={inviteRole} onChange={(value) => setInviteRole(value as ProjectRole)} ariaLabel={t("Vai trò thành viên mới")} options={[...(currentRole === 'owner' ? [{ value: 'manager', label: t("Quản lý") }] : []), { value: 'member', label: t("Thành viên") }, { value: 'viewer', label: t("Chỉ xem") }]} /></label>
                {inviteResult?.kind === 'error' && <div className="invitation-result invitation-result--error">{inviteResult.message}</div>}
              </>
            )}

            <div className="create-modal__actions">
              {inviteResult?.kind === 'success' ? (
                <button className="primary-button" type="button" onClick={() => setInviteOpen(false)}>{t("Đóng")}</button>
              ) : (
                <><button type="button" className="secondary-button" disabled={inviteSending} onClick={() => setInviteOpen(false)}>{t("Hủy")}</button><button className="primary-button" disabled={inviteSending} type="submit"><Icon name="mail" size={16} />{inviteSending ? t("Đang gửi...") : t("Gửi lời mời")}</button></>
              )}
            </div>
          </form>
        </div>
      )}
    </>
  )
}
