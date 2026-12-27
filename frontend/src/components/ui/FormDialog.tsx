import { useLayoutEffect, useRef, type ReactNode } from 'react'

interface FormDialogProps {
  label: string
  onClose: () => void
  children: ReactNode
}

const focusable = 'button, input, select, textarea, a[href], [tabindex]'

export function FormDialog({ label, onClose, children }: FormDialogProps) {
  const ref = useRef<HTMLDialogElement>(null)

  useLayoutEffect(() => {
    const dialog = ref.current
    if (!dialog) return

    const previousFocus = document.activeElement
    dialog.showModal()
    dialog.querySelector<HTMLElement>('[data-dialog-autofocus]')?.focus()

    return () => {
      dialog.close()
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus()
    }
  }, [])

  return (
    <dialog
      ref={ref}
      className="modal-layer form-dialog"
      aria-label={label}
      onCancel={(event) => { event.preventDefault(); onClose() }}
      onClick={(event) => { if (event.target === event.currentTarget) onClose() }}
      onKeyDown={(event) => {
        if (event.key !== 'Tab') return
        const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(focusable))
          .filter((element) => element.tabIndex >= 0 && !element.matches(':disabled') && element.getClientRects().length > 0)
        const first = controls[0]
        const last = controls.at(-1)
        if (!first || !last) return
        if (event.shiftKey ? document.activeElement === first : document.activeElement === last) {
          event.preventDefault()
          const target = event.shiftKey ? last : first
          target.focus()
        }
      }}
    >
      {children}
    </dialog>
  )
}
