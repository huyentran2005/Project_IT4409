import { getWeekdayLabels, t } from '../../utils/i18n'
import { useEffect, useRef, useState } from 'react'
import type { Task } from '../../types/task'
import type { Meeting } from '../../types/meeting'
import { Icon } from '../ui/Icon'
import { DEFAULT_PROJECT_TIME_ZONE, localDateKey, projectDateTime } from '../../utils/date'

function meetingLink(value: string) {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : undefined
  } catch {
    return undefined
  }
}

interface CalendarViewProps {
  tasks: Task[]
  meetings: Meeting[]
  timeZone: string
  focusedDate?: string
  focusedMeetingId?: string
  onOpenTask: (task: Task) => void
  onEditMeeting?: (meeting: Meeting) => void
}

export function CalendarView({ tasks, meetings, timeZone, focusedDate, focusedMeetingId, onOpenTask, onEditMeeting }: CalendarViewProps) {
  const today = new Date(`${projectDateTime(timeZone || DEFAULT_PROJECT_TIME_ZONE).date}T00:00:00`)
  const [visibleMonth, setVisibleMonth] = useState(() => {
    const initial = focusedDate ? new Date(`${focusedDate}T00:00:00`) : today
    return new Date(initial.getFullYear(), initial.getMonth(), 1)
  })
  const focusedDay = useRef<HTMLDivElement>(null)
  useEffect(() => {
    focusedDay.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [focusedDate, focusedMeetingId])
  const year = visibleMonth.getFullYear()
  const month = visibleMonth.getMonth()
  const daysInMonth = new Date(year, month + 1, 0).getDate()
  const mondayOffset = (new Date(year, month, 1).getDay() + 6) % 7
  const cells = Array.from({ length: Math.ceil((mondayOffset + daysInMonth) / 7) * 7 }, (_, index) => {
    const day = index - mondayOffset + 1
    return day > 0 && day <= daysInMonth ? day : null
  })
  const tasksForDay = (day: number) => tasks.filter((task) => {
    const end = new Date(`${task.endDate}T00:00:00`)
    return end.getFullYear() === year && end.getMonth() === month && end.getDate() === day
  })
  const meetingsForDay = (day: number) => meetings.filter((meeting) => {
    const date = new Date(`${meeting.date}T00:00:00`)
    return date.getFullYear() === year && date.getMonth() === month && date.getDate() === day
  })
  const changeMonth = (offset: number) => {
    setVisibleMonth((current) => new Date(current.getFullYear(), current.getMonth() + offset, 1))
  }
  const goToToday = () => setVisibleMonth(new Date(today.getFullYear(), today.getMonth(), 1))
  const isToday = (day: number) => (
    day === today.getDate()
    && month === today.getMonth()
    && year === today.getFullYear()
  )

  return (
    <section className="calendar-view" aria-label={t("Lịch công việc")}>
      <header>
        <div className="calendar-heading">
          <div><h2>{t("Tháng")} {month + 1}, {year}</h2><p>{t("Deadline công việc và lịch meeting của dự án")}</p></div>
          <div className="calendar-navigation">
            <button className="calendar-navigation__previous" type="button" onClick={() => changeMonth(-1)} aria-label={t("Tháng trước")}><Icon name="chevron" size={16} /></button>
            <button className="calendar-navigation__today" type="button" onClick={goToToday}>{t("Hôm nay")}</button>
            <button type="button" onClick={() => changeMonth(1)} aria-label={t("Tháng sau")}><Icon name="chevron" size={16} /></button>
          </div>
        </div>
        <div className="calendar-legends"><div className="calendar-legend"><span /><small>Deadline</small></div><div className="calendar-legend calendar-legend--meeting"><span /><small>Meeting</small></div></div>
      </header>
      <div className="calendar-grid">
        {getWeekdayLabels().map((day) => <strong className="calendar-weekday" key={day}>{day}</strong>)}
        {cells.map((day, index) => {
          const date = day ? localDateKey(new Date(year, month, day)) : undefined
          const focused = Boolean(date && date === focusedDate)
          return (
            <div key={index} ref={focused ? focusedDay : undefined} className={`calendar-day${day && isToday(day) ? ' calendar-day--today' : ''}${focused ? ' calendar-day--focused' : ''}`}>
              {day && <>
                <time dateTime={date}>{day}</time>
                {meetingsForDay(day).map((meeting) => {
                  const href = meetingLink(meeting.meetingUrl)
                  const className = `calendar-meeting${meeting.id === focusedMeetingId ? ' calendar-meeting--focused' : ''}`
                  const content = <><Icon name="video" size={11} /><span>{meeting.startTime}</span>{meeting.title}</>
                  return (
                    <div className="calendar-meeting-row" key={meeting.id}>
                      {href
                        ? <a className={className} href={href} target="_blank" rel="noreferrer" title={t("Mở {0}", t(meeting.location))}>{content}</a>
                        : <div className={className} title={meeting.meetingUrl}>{content} · {meeting.meetingUrl}</div>}
                      {onEditMeeting && <button type="button" className="calendar-meeting-edit" onClick={() => onEditMeeting(meeting)} aria-label={t("Sửa meeting {0}", meeting.title)} title={t("Sửa meeting")}><Icon name="edit" size={11} /></button>}
                    </div>
                  )
                })}
                {tasksForDay(day).slice(0, 3).map((task) => <button className={`calendar-task calendar-task--${task.status}`} onClick={() => onOpenTask(task)} key={task.id}><span>{task.key}</span>{task.title}</button>)}
              </>}
            </div>
          )
        })}
      </div>
    </section>
  )
}
