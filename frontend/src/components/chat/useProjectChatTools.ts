import { useRef, useState } from 'react'
import { projectChatApi, type ChatToolReply, type ChatToolRequest } from '../../services/projectChatApi'
import { t } from '../../utils/i18n'

export interface ToolTurn {
  id: number
  text: string
  reply?: ChatToolReply
}

export function useProjectChatTools(projectId: string, onChanged: (kind: 'task' | 'meeting') => void) {
  const [turns, setTurns] = useState<ToolTurn[]>([])
  const [draft, setDraft] = useState<ChatToolRequest | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const inFlight = useRef(false)
  const sequence = useRef(0)
  const latest = turns.at(-1)
  const prompt = draft ? latest?.reply : undefined

  const run = async (request: ChatToolRequest, text: string) => {
    if (inFlight.current) return
    inFlight.current = true
    setBusy(true)
    setError('')
    try {
      const reply = await projectChatApi.runTool(projectId, request)
      const turn = { id: ++sequence.current, text, reply }
      setTurns((current) => [...current, turn])
      setDraft(reply.kind === 'result' ? null : { ...request, confirmed: false })
      if (reply.changed) onChanged(reply.changed)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('Không thể thực hiện lệnh.'))
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }

  const start = (command: string, argument: string) => {
    const argumentField = command === '/add-member' ? 'email'
      : ['/create-task', '/create-meeting'].includes(command) ? 'title' : null
    return run({
      command, argument: argumentField ? '' : argument,
      answers: argumentField && argument ? { [argumentField]: argument } : {},
    }, [command, argument].filter(Boolean).join(' '))
  }

  const answer = (value: string | string[], label: string) => {
    const field = prompt?.field
    if (!draft || !field) return
    return run({ ...draft, answers: { ...draft.answers, [field]: value } }, label)
  }

  const answerText = (text: string) => {
    if (!prompt || prompt.kind === 'confirm') {
      setError(t(prompt ? 'Hãy xác nhận hoặc sửa thông tin.' : 'Gõ /help để xem lệnh hoặc /chat để hỏi tài liệu.'))
      return
    }
    if (prompt.input_type === 'multi' || prompt.input_type === 'single') {
      const values = prompt.input_type === 'multi' ? text.split(',').map((value) => value.trim()).filter(Boolean) : [text]
      const selected = values.map((value) => {
        const query = value.toLocaleLowerCase()
        const matches = prompt.options.filter((option) => [option.value, option.label, t(option.label), option.detail].some(
          (part) => part.toLocaleLowerCase() === query || part.toLocaleLowerCase().startsWith(query + ' ·'),
        ))
        return matches.length === 1 ? matches[0] : undefined
      })
      if (!selected.length || selected.some((option) => !option)) {
        setError(t('Hãy chọn một mục trong danh sách.'))
        return
      }
      const ids = [...new Set(selected.flatMap((option) => option ? [option.value] : []))]
      return answer(prompt.input_type === 'multi' ? ids : ids[0], text)
    }
    return answer(text, text)
  }

  const confirm = () => {
    if (draft && prompt?.kind === 'confirm') {
      return run({ ...draft, confirmed: true }, t('Xác nhận'))
    }
  }

  const edit = (field: string) => {
    if (!draft || !Object.hasOwn(draft.answers, field)) return
    const answers = { ...draft.answers }
    delete answers[field]
    return run({ ...draft, answers }, t('Sửa thông tin'))
  }

  const cancel = (showMessage = true) => {
    setDraft(null)
    setError('')
    if (showMessage) {
      const turn = { id: ++sequence.current, text: '/cancel' }
      setTurns((current) => [...current, turn])
    }
  }

  return { turns, draft, prompt, busy, error, start, answer, answerText, confirm, edit, cancel }
}
