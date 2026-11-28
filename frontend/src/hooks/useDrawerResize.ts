import { useEffect, useRef, useState } from 'react'

const MIN_WIDTH = 360
const MAX_WIDTH = 760

export function useDrawerResize(initialWidth: number) {
  const [width, setWidth] = useState(initialWidth)
  const resizing = useRef(false)

  useEffect(() => {
    const handleMove = (event: PointerEvent) => {
      if (!resizing.current) return
      const maxWidth = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, window.innerWidth - 24))
      setWidth(Math.min(maxWidth, Math.max(MIN_WIDTH, window.innerWidth - event.clientX)))
    }
    const stopResize = () => { resizing.current = false; document.body.style.userSelect = '' }
    window.addEventListener('pointermove', handleMove)
    window.addEventListener('pointerup', stopResize)
    return () => {
      window.removeEventListener('pointermove', handleMove)
      window.removeEventListener('pointerup', stopResize)
      document.body.style.userSelect = ''
    }
  }, [])

  const startResize = (event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault()
    resizing.current = true
    document.body.style.userSelect = 'none'
  }

  return { width, startResize }
}
