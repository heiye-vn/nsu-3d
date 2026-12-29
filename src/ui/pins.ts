import * as THREE from 'three'
import type { LandmarkId } from '../core/campus-schema.ts'

export interface PinItem {
  id: LandmarkId
  title: string
  tier: 'hero' | 'medium'
  worldPos: THREE.Vector3
}

export interface PinProjection {
  visible: boolean
  x: number
  y: number
  distance: number
}

export interface PinsHandle {
  update(camera: THREE.Camera, width: number, height: number): void
  setVisible(v: boolean): void
  setActive(id: LandmarkId | null): void
  dispose(): void
}

const _camSpace = new THREE.Vector3()
const _ndc = new THREE.Vector3()

/**
 * 将三维世界坐标投影到屏幕像素坐标。
 * 严格校验相机前向深度（剔除相机背后与共面点）、NDC 深度区间 `[-1, 1]` 与屏幕边界，
 * 避免背后点经透视反转后错误投影到屏幕内。
 */
export function projectPinToScreen(
  worldPos: THREE.Vector3,
  camera: THREE.Camera,
  width: number,
  height: number,
): PinProjection {
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0 ||
    !Number.isFinite(worldPos.x) ||
    !Number.isFinite(worldPos.y) ||
    !Number.isFinite(worldPos.z)
  ) {
    return { visible: false, x: 0, y: 0, distance: 0 }
  }

  camera.updateMatrixWorld()
  _camSpace.copy(worldPos).applyMatrix4(camera.matrixWorldInverse)
  const distance = _camSpace.length()
  // Three.js 相机局部前向为 -Z，前方点的相机空间 z 必须严格小于 0
  const forwardDepth = -_camSpace.z
  if (!Number.isFinite(forwardDepth) || forwardDepth <= 0) {
    return { visible: false, x: 0, y: 0, distance: Number.isFinite(distance) ? distance : 0 }
  }

  _ndc.copy(_camSpace).applyMatrix4(camera.projectionMatrix)
  if (
    !Number.isFinite(_ndc.x) ||
    !Number.isFinite(_ndc.y) ||
    !Number.isFinite(_ndc.z) ||
    _ndc.z < -1 ||
    _ndc.z > 1
  ) {
    return { visible: false, x: 0, y: 0, distance }
  }

  const x = (_ndc.x * 0.5 + 0.5) * width
  const y = (-_ndc.y * 0.5 + 0.5) * height
  const inBounds = x >= 0 && x <= width && y >= 0 && y <= height
  return { visible: inBounds, x, y, distance }
}

/**
 * 挂载 3D 地标屏幕空间图钉浮层（高对比度青城深青毛玻璃胶囊，零 innerHTML）。
 */
export function mountPins(opts: {
  container: HTMLElement
  items: PinItem[]
  onSelect: (id: LandmarkId) => void
}): PinsHandle {
  const { container, items, onSelect } = opts

  const layer = document.createElement('div')
  layer.className = 'pin-layer'
  layer.setAttribute('aria-label', '校园地标图钉')

  let visible = true
  let activeId: LandmarkId | null = null
  let disposed = false

  const entries: Array<{
    item: PinItem
    button: HTMLButtonElement
    onClick: (ev: MouseEvent) => void
  }> = []

  for (let i = 0; i < items.length; i++) {
    const item = items[i]
    const button = document.createElement('button')
    button.type = 'button'
    button.className = item.tier === 'hero' ? 'campus-pin is-hero' : 'campus-pin is-medium'
    button.setAttribute('data-landmark-id', item.id)
    button.setAttribute('aria-pressed', 'false')
    button.title = `查看 ${item.title}`
    button.hidden = true

    const dot = document.createElement('span')
    dot.className = 'campus-pin__dot'
    dot.setAttribute('aria-hidden', 'true')

    const label = document.createElement('span')
    label.className = 'campus-pin__label'
    label.textContent = item.title

    button.append(dot, label)

    const onClick = (ev: MouseEvent): void => {
      ev.stopPropagation()
      if (disposed || !visible) return
      onSelect(item.id)
    }
    button.addEventListener('click', onClick)
    layer.appendChild(button)
    entries.push({ item, button, onClick })
  }

  container.appendChild(layer)

  return {
    update(camera: THREE.Camera, width: number, height: number): void {
      if (disposed) return
      if (!visible) {
        layer.hidden = true
        return
      }
      layer.hidden = false
      for (let i = 0; i < entries.length; i++) {
        const entry = entries[i]
        const proj = projectPinToScreen(entry.item.worldPos, camera, width, height)
        if (!proj.visible) {
          entry.button.hidden = true
          continue
        }
        entry.button.hidden = false
        entry.button.style.transform = `translate3d(${proj.x.toFixed(1)}px, ${proj.y.toFixed(1)}px, 0) translate(-50%, -100%)`
        const isActive = activeId === entry.item.id
        entry.button.style.zIndex = isActive
          ? '10050'
          : String(Math.max(1, 10000 - Math.round(proj.distance)))
      }
    },
    setVisible(v: boolean): void {
      if (disposed) return
      visible = Boolean(v)
      layer.hidden = !visible
      layer.setAttribute('aria-hidden', visible ? 'false' : 'true')
    },
    setActive(id: LandmarkId | null): void {
      if (disposed) return
      activeId = id
      for (let i = 0; i < entries.length; i++) {
        const entry = entries[i]
        const isActive = id !== null && entry.item.id === id
        entry.button.classList.toggle('is-active', isActive)
        entry.button.setAttribute('aria-pressed', isActive ? 'true' : 'false')
      }
    },
    dispose(): void {
      if (disposed) return
      disposed = true
      for (let i = 0; i < entries.length; i++) {
        entries[i].button.removeEventListener('click', entries[i].onClick)
      }
      entries.length = 0
      layer.remove()
    },
  }
}
