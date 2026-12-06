import { apiRequest } from './apiClient'
import { readChatbotKey, readLanguage } from '../utils/preferences'
import type { UserSummary } from '../types/task'

function chatHeaders(): Headers {
  const headers = new Headers()
  const apiKey = readChatbotKey()
  if (apiKey) headers.set('X-Chatbot-API-Key', apiKey)
  headers.set('Accept-Language', readLanguage())
  return headers
}

export interface ProjectChatSource {
  file: string
  page: number | null
  headings?: string[] | null
  score?: number
}

export interface ProjectChatMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  sources: ProjectChatSource[]
  createdAt: string
}

export interface ProjectChatSessionSummary {
  id: string
  title: string
  createdAt: string
  updatedAt: string
}

export interface ProjectChatQuota {
  available: boolean
  provider: 'gemini' | 'openrouter' | null
  model: string | null
  usage?: number | null
  limit?: number | null
  limitRemaining?: number | null
  limitReset?: string | null
  message?: string
}

export interface ChatToolChoice {
  value: string
  label: string
  detail: string
  task_id: string | null
  member: UserSummary | null
}

export interface ChatToolReply {
  kind: 'ask' | 'confirm' | 'result'
  message: string
  field: string | null
  input_type: 'text' | 'date' | 'time' | 'single' | 'multi'
  default: string | null
  options: ChatToolChoice[]
  details: ChatToolChoice[]
  error: string | null
  stats: { open: number; overdue: number; dueSoon: number } | null
  changed: 'task' | 'meeting' | null
}

export interface ChatToolRequest {
  command: string
  argument: string
  answers: Record<string, string | string[]>
  confirmed?: boolean
}

interface AskResponse {
  sessionId: string
  answer: string
  sources: ProjectChatSource[]
  sub_questions: string[]
  messages: ProjectChatMessage[]
}

export const projectChatApi = {
  runTool(projectId: string, tool: ChatToolRequest) {
    return apiRequest<ChatToolReply>(`/api/projects/${projectId}/chatbot/tools`, {
      method: 'POST',
      body: JSON.stringify(tool),
    })
  },
  quota(projectId: string) {
    return apiRequest<ProjectChatQuota>(`/api/projects/${projectId}/chatbot/quota`, { headers: chatHeaders(), cache: 'no-store' })
  },
  listHistory(projectId: string) {
    return apiRequest<ProjectChatSessionSummary[]>(`/api/projects/${projectId}/chatbot/history`)
  },
  getHistory(projectId: string, sessionId: string) {
    return apiRequest<{ id: string; title: string; messages: ProjectChatMessage[] }>(
      `/api/projects/${projectId}/chatbot/history/${sessionId}`,
    )
  },
  ask(projectId: string, question: string, sessionId?: string, documentIds: string[] = []) {
    return apiRequest<AskResponse>(`/api/projects/${projectId}/chatbot/ask`, {
      method: 'POST',
      headers: chatHeaders(),
      body: JSON.stringify({ question, session_id: sessionId, document_ids: documentIds }),
    })
  },
  reset(projectId: string) {
    return apiRequest<{ deletedSessions: number }>(`/api/projects/${projectId}/chatbot/history`, {
      method: 'DELETE',
    })
  },
}
