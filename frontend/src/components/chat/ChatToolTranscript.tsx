import { useEffect, useRef, useState } from 'react'
import type { ChatToolChoice, ChatToolReply } from '../../services/projectChatApi'
import { t } from '../../utils/i18n'
import { Avatar } from '../ui/Avatar'
import type { useProjectChatTools } from './useProjectChatTools'

interface ChatToolTranscriptProps {
  tools: ReturnType<typeof useProjectChatTools>
  onCommand: (text: string) => void
  onOpenTask: (taskId: string) => void
}

function ToolChoices({ reply, busy, onAnswer }: {
  reply: ChatToolReply
  busy: boolean
  onAnswer: (value: string | string[], label: string) => void
}) {
  const [filter, setFilter] = useState('')
  const [selected, setSelected] = useState<string[]>([])
  const [dateTime, setDateTime] = useState(reply.default ?? '')
  const multi = reply.input_type === 'multi'
  const dateOrTime = reply.input_type === 'date' || reply.input_type === 'time'
  const query = filter.trim().toLocaleLowerCase()
  const options = reply.options.filter((option) => `${option.label} ${option.detail}`.toLocaleLowerCase().includes(query))
  const toggle = (option: ChatToolChoice) => {
    if (!multi) {
      onAnswer(option.value, t(option.label))
      return
    }
    setSelected((items) => items.includes(option.value)
      ? items.filter((id) => id !== option.value)
      : [...items, option.value])
  }

  return (
    <div className="project-chat__tool-controls">
      {(multi || reply.options.length > 6) && (
        <input type="search" value={filter} onChange={(event) => setFilter(event.target.value)}
          placeholder={t(multi ? 'Tìm theo tên hoặc email...' : 'Tìm trong danh sách')}
          aria-label={t(multi ? 'Tìm người thực hiện' : 'Tìm trong danh sách')} />
      )}
      {reply.options.length > 0 && <div className="project-chat__tool-options">
        {options.map((option) => (
          <button type="button" className="secondary-button" key={option.value} disabled={busy}
            aria-pressed={multi ? selected.includes(option.value) : undefined} onClick={() => toggle(option)}>
            <span className="project-chat__tool-person">
              {option.member && <Avatar user={option.member} size={25} />}
              <span>{t(option.label)}{option.detail && <small>{option.detail}</small>}</span>
            </span>
          </button>
        ))}
        {!options.length && <small>{t('Không tìm thấy mục phù hợp.')}</small>}
      </div>}
      {multi && <button type="button" className="primary-button" disabled={busy} onClick={() => onAnswer(
        selected, reply.options.filter((option) => selected.includes(option.value)).map((option) => option.label).join(', ') || t('Chưa giao'),
      )}>{selected.length ? t('Tiếp tục ({0})', selected.length) : t('Chưa giao')}</button>}
      {dateOrTime && <div className="project-chat__tool-actions">
        <input type={reply.input_type} value={dateTime} aria-label={t(reply.message)}
          onChange={(event) => setDateTime(event.target.value)} />
        <button type="button" className="secondary-button" disabled={!dateTime || busy}
          onClick={() => onAnswer(dateTime, dateTime)}>{t('Tiếp tục')}</button>
      </div>}
      {!multi && !dateOrTime && reply.default !== null && (
        <button type="button" className="secondary-button" disabled={busy} onClick={() => onAnswer(
          reply.default ?? '', t(reply.options.find((option) => option.value === reply.default)?.label ?? 'Bỏ qua'),
        )}>{t(reply.default ? 'Dùng mặc định' : 'Bỏ qua')}</button>
      )}
    </div>
  )
}

export function ChatToolTranscript({ tools, onCommand, onOpenTask }: ChatToolTranscriptProps) {
  const end = useRef<HTMLDivElement>(null)
  const { turns, draft, busy } = tools
  useEffect(() => {
    end.current?.scrollIntoView({ behavior: 'smooth' })
  }, [turns, busy])

  return (
    <div className="project-chat__messages" aria-live="polite">
      {turns.length === 0 && (
        <div className="project-chat__welcome">
          <strong>{t('Trợ lý dự án')}</strong>
          <p>{t('Gõ /help để xem lệnh hoặc /chat để hỏi tài liệu.')}</p>
          <div className="project-chat__tool-actions">
            {['/help', '/my-task', '/chat'].map((command) => (
              <button key={command} type="button" className="secondary-button" disabled={busy}
                onClick={() => onCommand(command)}>{command}</button>
            ))}
          </div>
        </div>
      )}
      {turns.map(({ id, text, reply }, index) => {
        const active = Boolean(draft && index === turns.length - 1)
        const commandList = reply?.options.every((item) => item.value.startsWith('/'))
        return (
          <div className="project-chat__tool-turn" key={id}>
            <article className="project-chat__message project-chat__message--user"><div className="project-chat__bubble">{text}</div></article>
            <article className="project-chat__message">
              <div className="project-chat__bubble project-chat__tool-reply">
                <strong>{t(reply?.message ?? 'Đã hủy thao tác.')}</strong>
                {reply?.error && <p role="alert">{t(reply.error)}</p>}
                {reply?.stats && (
                  <div className="project-chat__tool-stats">
                    <span>{t('{0} còn lại', reply.stats.open)}</span>
                    <span>{t('{0} quá hạn', reply.stats.overdue)}</span>
                    <span>{t('{0} đến hạn trong 7 ngày', reply.stats.dueSoon)}</span>
                  </div>
                )}
                {reply?.details.length ? <dl className="project-chat__tool-details">
                  {reply.details.map((item) => (
                    <div key={item.value}>
                      <dt>{t(item.label)}</dt>
                      <dd>{t(item.detail)}</dd>
                      {active && reply.kind === 'confirm' && draft && Object.hasOwn(draft.answers, item.value) && (
                        <button type="button" className="secondary-button" disabled={busy}
                          onClick={() => void tools.edit(item.value)}>{t('Sửa')}</button>
                      )}
                    </div>
                  ))}
                </dl> : null}
                {reply?.kind === 'result' && reply.options.length > 0 && (
                  <div className={`project-chat__tool-options${commandList ? ' project-chat__command-list' : ''}`}>
                    {reply.options.map((item) => item.value.startsWith('/') || item.task_id ? (
                      <button type="button" className="secondary-button" key={item.value} disabled={busy}
                        onClick={() => item.task_id ? onOpenTask(item.task_id) : onCommand(item.value)}>
                        <span>{item.label}</span>{item.detail && <small>{t(item.detail)}</small>}
                      </button>
                    ) : <span key={item.value}>{item.label}</span>)}
                  </div>
                )}
                {active && reply?.kind === 'ask' && <ToolChoices reply={reply} busy={busy}
                  onAnswer={(value, label) => void tools.answer(value, label)} />}
                {active && reply?.kind === 'confirm' && <div className="project-chat__tool-actions">
                  <button type="button" className="primary-button" disabled={busy} onClick={() => void tools.confirm()}>{t('Xác nhận')}</button>
                  <button type="button" className="secondary-button" disabled={busy} onClick={() => tools.cancel()}>{t('Hủy')}</button>
                </div>}
                {active && reply?.kind === 'ask' && <button type="button" className="secondary-button project-chat__tool-cancel"
                  disabled={busy} onClick={() => tools.cancel()}>{t('Hủy')}</button>}
              </div>
            </article>
          </div>
        )
      })}
      {busy && <div className="project-chat__typing"><i /><i /><i />{t('Đang xử lý...')}</div>}
      <div ref={end} />
    </div>
  )
}
