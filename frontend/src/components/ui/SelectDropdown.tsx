import { t } from '../../utils/i18n'
import { useEffect, useRef, useState } from 'react'

export interface SelectOption {
  value: string
  label: string
  disabled?: boolean
}

interface SelectDropdownProps {
  value: string
  options: SelectOption[]
  onChange: (value: string) => void
  className?: string
  disabled?: boolean
  ariaLabel?: string
  placeholder?: string
}

export function SelectDropdown({ value, options, onChange, className = '', disabled = false, ariaLabel, placeholder }: SelectDropdownProps) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const selected = options.find((option) => option.value === value)

  useEffect(() => {
    const close = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [])

  const choose = (option: SelectOption) => {
    if (option.disabled) return
    onChange(option.value)
    setOpen(false)
  }

  return (
    <div ref={root} className={`select-dropdown ${open ? 'is-open' : ''} ${className}`.trim()}>
      <button type="button" className="select-dropdown__trigger" aria-haspopup="listbox" aria-expanded={open} aria-label={ariaLabel} disabled={disabled} onClick={() => setOpen((current) => !current)} onKeyDown={(event) => { if (event.key === 'Escape') setOpen(false); if (event.key === 'ArrowDown') { event.preventDefault(); setOpen(true) } }}>
        <span>{selected?.label ?? placeholder ?? t("Chọn một mục")}</span><span className="select-dropdown__chevron" aria-hidden="true" />
      </button>
      {open && <div className="select-dropdown__menu" role="listbox" aria-label={ariaLabel}>{options.map((option) => <button type="button" role="option" aria-selected={option.value === value} className={option.value === value ? 'is-selected' : ''} disabled={option.disabled} key={option.value} onClick={() => choose(option)}><span>{option.label}</span>{option.value === value && <span className="select-dropdown__check" aria-hidden="true">✓</span>}</button>)}</div>}
    </div>
  )
}
