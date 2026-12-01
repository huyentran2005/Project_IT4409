import type { UserSummary } from '../../types/task'

const avatarPalette = ['#5B5CE2', '#0F9F8F', '#D97706', '#C24173', '#2563EB', '#7C3AED', '#16816F', '#B45309', '#DB2777', '#475569']

function colorForUser(user: UserSummary) {
  let hash = 0
  for (const character of user.id) hash = (hash * 31 + character.charCodeAt(0)) | 0
  return avatarPalette[Math.abs(hash) % avatarPalette.length]
}

export function Avatar({ user, size = 30 }: { user: UserSummary; size?: number }) {
  return (
    <span className="avatar" title={`${user.name} · ${user.email}`} style={{ width: size, height: size, background: colorForUser(user) }}>
      {user.initials}
    </span>
  )
}
