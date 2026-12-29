export interface JoystickVector {
  forward: number
  right: number
}

export interface VirtualJoystickHandle {
  setVisible(v: boolean): void
  dispose(): void
}

const BASE_SIZE_PX = 112
const KNOB_SIZE_PX = 46
const MAX_RADIUS_PX = 42
const DEADZONE = 0.08

function clampUnit(value: number): number {
  if (value <= -1) return -1
  if (value >= 1) return 1
  return value === 0 ? 0 : value
}

/**
 * 创建基于 Pointer Events 的触控虚拟摇杆（默认隐藏，由上层在步行态且触控/小屏时显示）。
 * 输出归一化向量 `{ forward, right }`，各分量位于 `[-1, 1]`，松手/取消/隐藏立即归零。
 */
export function createVirtualJoystick(
  container: HTMLElement,
  onMove: (vec: JoystickVector) => void,
): VirtualJoystickHandle {
  const root = document.createElement('div')
  root.setAttribute('role', 'application')
  root.setAttribute('aria-label', '移动虚拟摇杆')
  root.hidden = true
  root.setAttribute('aria-hidden', 'true')
  root.style.position = 'fixed'
  root.style.left = 'max(20px, env(safe-area-inset-left, 0px))'
  root.style.bottom = 'max(24px, env(safe-area-inset-bottom, 0px))'
  root.style.width = `${BASE_SIZE_PX}px`
  root.style.height = `${BASE_SIZE_PX}px`
  root.style.borderRadius = '999px'
  root.style.display = 'none'
  root.style.alignItems = 'center'
  root.style.justifyContent = 'center'
  root.style.touchAction = 'none'
  root.style.userSelect = 'none'
  root.style.zIndex = '20'
  root.style.background = 'rgba(18, 28, 26, 0.42)'
  root.style.border = '1px solid rgba(244, 241, 234, 0.24)'
  root.style.backdropFilter = 'blur(10px)'

  const knob = document.createElement('div')
  knob.style.width = `${KNOB_SIZE_PX}px`
  knob.style.height = `${KNOB_SIZE_PX}px`
  knob.style.borderRadius = '999px'
  knob.style.pointerEvents = 'none'
  knob.style.background = 'rgba(244, 241, 234, 0.72)'
  knob.style.boxShadow = '0 4px 12px rgba(0, 0, 0, 0.28)'
  knob.style.transform = 'translate3d(0, 0, 0)'
  root.appendChild(knob)
  container.appendChild(root)

  let activePointerId: number | null = null
  let disposed = false

  function emitZero(): void {
    knob.style.transform = 'translate3d(0, 0, 0)'
    onMove({ forward: 0, right: 0 })
  }

  function releaseCaptureSafely(pointerId: number): void {
    if (typeof root.releasePointerCapture !== 'function') return
    try {
      root.releasePointerCapture(pointerId)
    } catch {
      // 指针可能已由浏览器释放
    }
  }

  function resetPointer(shouldEmit: boolean): void {
    if (activePointerId !== null) {
      const id = activePointerId
      activePointerId = null
      releaseCaptureSafely(id)
    }
    if (shouldEmit) {
      emitZero()
    } else {
      knob.style.transform = 'translate3d(0, 0, 0)'
    }
  }

  function updateFromClientPoint(clientX: number, clientY: number): void {
    const rect = root.getBoundingClientRect()
    const centerX = rect.left + rect.width * 0.5
    const centerY = rect.top + rect.height * 0.5
    const dx = clientX - centerX
    const dy = clientY - centerY
    const dist = Math.hypot(dx, dy)

    if (dist < 1e-6) {
      emitZero()
      return
    }

    const clampedDist = Math.min(dist, MAX_RADIUS_PX)
    const ux = dx / dist
    const uy = dy / dist
    knob.style.transform = `translate3d(${(ux * clampedDist).toFixed(1)}px, ${(uy * clampedDist).toFixed(1)}px, 0)`

    const norm = Math.min(1, dist / MAX_RADIUS_PX)
    if (norm <= DEADZONE) {
      onMove({ forward: 0, right: 0 })
      return
    }

    const scaled = (norm - DEADZONE) / (1 - DEADZONE)
    onMove({
      forward: clampUnit(-uy * scaled),
      right: clampUnit(ux * scaled),
    })
  }

  function handlePointerDown(ev: PointerEvent): void {
    if (disposed || root.hidden || activePointerId !== null) return
    ev.preventDefault()
    activePointerId = ev.pointerId
    if (typeof root.setPointerCapture === 'function') {
      try {
        root.setPointerCapture(ev.pointerId)
      } catch {
        // 兼容未支持或模拟指针事件环境
      }
    }
    updateFromClientPoint(ev.clientX, ev.clientY)
  }

  function handlePointerMove(ev: PointerEvent): void {
    if (disposed || ev.pointerId !== activePointerId) return
    updateFromClientPoint(ev.clientX, ev.clientY)
  }

  function handlePointerEnd(ev: PointerEvent): void {
    if (ev.pointerId !== activePointerId) return
    resetPointer(true)
  }

  root.addEventListener('pointerdown', handlePointerDown)
  root.addEventListener('pointermove', handlePointerMove)
  root.addEventListener('pointerup', handlePointerEnd)
  root.addEventListener('pointercancel', handlePointerEnd)
  root.addEventListener('lostpointercapture', handlePointerEnd)

  return {
    setVisible(v: boolean): void {
      if (disposed) return
      const wasVisible = !root.hidden
      const visible = Boolean(v)
      root.hidden = !visible
      root.setAttribute('aria-hidden', visible ? 'false' : 'true')
      root.style.display = visible ? 'flex' : 'none'
      if (!visible && (wasVisible || activePointerId !== null)) {
        resetPointer(true)
      }
    },
    dispose(): void {
      if (disposed) return
      disposed = true
      resetPointer(activePointerId !== null)
      root.removeEventListener('pointerdown', handlePointerDown)
      root.removeEventListener('pointermove', handlePointerMove)
      root.removeEventListener('pointerup', handlePointerEnd)
      root.removeEventListener('pointercancel', handlePointerEnd)
      root.removeEventListener('lostpointercapture', handlePointerEnd)
      root.remove()
    },
  }
}
