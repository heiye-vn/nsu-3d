import * as THREE from 'three'
import campusGeoJsonRaw from '../data/campus.geojson?raw'
import terrainEditsJson from '../data/terrain-edits.json'
import terrainMetaJson from '../data/terrain-meta.json'
import terrainPngUrl from '../data/terrain.png'
import { buildCampus } from './builders/campus.ts'
import type { QualityTier } from './core/budget.ts'
import { parseCampusGeoJSON, type LandmarkId } from './core/campus-schema.ts'
import { CollisionWorld } from './core/collision.ts'
import { createDevSatelliteOverlay } from './core/dev-overlay.ts'
import { Navigator, PLAYER_RADIUS, type NavMode } from './core/navigation.ts'
import { createSceneRig } from './core/scene.ts'
import {
  buildTerrainGroup,
  createTerrainSampler,
  decodeTerrainPng,
  type TerrainEdit,
  type TerrainMeta,
} from './core/terrain.ts'
import { ALL_LANDMARKS, getLandmarkById } from './landmarks/index.ts'
import './style.css'
import { mountHud } from './ui/hud.ts'
import { createVirtualJoystick, type JoystickVector } from './ui/joystick.ts'
import { mountLandmarkCard } from './ui/landmark-card.ts'
import { mountMinimap } from './ui/minimap.ts'
import { mountPins, type PinItem } from './ui/pins.ts'

const ROTATE_SENS_RAD_PER_PX = 0.0055
const PINCH_ZOOM_SCALE = 0.0035
const WHEEL_ZOOM_SCALE = 0.0011
const PAN_SCALE_PER_RADIUS = 0.0014

/**
 * 加载二进制地形资源：
 * - 单文件构建下 Vite 将 PNG 内联为 data URL，直接解码 base64 以兼容 file:// 与严格 WebView；
 * - 在线构建下通过 fetch 读取静态资源。
 */
async function loadBinaryAsset(url: string): Promise<ArrayBuffer> {
  if (url.startsWith('data:')) {
    const commaIdx = url.indexOf(',')
    if (commaIdx === -1) {
      throw new Error('内联地形数据格式无效')
    }
    const base64 = url.slice(commaIdx + 1)
    const binary = atob(base64)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i)
    }
    return bytes.buffer
  }

  const res = await fetch(url)
  if (!res.ok) {
    throw new Error(`加载地形高程失败（HTTP ${res.status}）`)
  }
  return res.arrayBuffer()
}

function showErrorFallback(message: string): void {
  const existing = document.querySelector('.error-fallback')
  if (existing) return

  const card = document.createElement('div')
  card.className = 'error-fallback'
  card.setAttribute('role', 'alert')

  const title = document.createElement('h1')
  title.className = 'error-fallback__title'
  title.textContent = '三维校园暂时无法启动'

  const desc = document.createElement('p')
  desc.className = 'error-fallback__desc'
  desc.textContent = message

  const tip = document.createElement('p')
  tip.className = 'error-fallback__tip'
  tip.textContent = '请尝试更新浏览器或开启硬件加速后刷新页面。'

  card.append(title, desc, tip)
  document.body.appendChild(card)
}

function isTextInputFocused(target: EventTarget | null): boolean {
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
    return true
  }
  return target instanceof HTMLElement && target.isContentEditable
}

const TEXTURE_KEYS = [
  'map',
  'normalMap',
  'roughnessMap',
  'metalnessMap',
  'emissiveMap',
  'aoMap',
  'alphaMap',
  'bumpMap',
] as const

function disposeObjectTree(root: THREE.Object3D): void {
  const geometries = new Set<THREE.BufferGeometry>()
  const materials = new Set<THREE.Material>()
  const textures = new Set<THREE.Texture>()

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return
    if (obj instanceof THREE.InstancedMesh) {
      obj.dispose()
    }
    geometries.add(obj.geometry)
    const matList = Array.isArray(obj.material) ? obj.material : [obj.material]
    for (let i = 0; i < matList.length; i++) {
      const mat = matList[i]
      materials.add(mat)
      const rec = mat as unknown as Record<string, unknown>
      for (let k = 0; k < TEXTURE_KEYS.length; k++) {
        const tex = rec[TEXTURE_KEYS[k]]
        if (tex instanceof THREE.Texture) {
          textures.add(tex)
        }
      }
    }
  })

  for (const tex of textures) tex.dispose()
  for (const mat of materials) mat.dispose()
  for (const geom of geometries) geom.dispose()
}

function formatPinTitle(title: string): string {
  const compact = title.replace(/（.*?）/g, '').trim()
  return compact.length > 0 ? compact : title
}

const _pinBox = new THREE.Box3()

function computePinWorldPos(
  campus: ReturnType<typeof buildCampus>,
  id: LandmarkId,
  out: THREE.Vector3,
): void {
  const placement = campus.landmarkPlacements.get(id)
  if (!placement) {
    out.set(0, 12, 0)
    return
  }
  const group = campus.landmarksGroup.getObjectByName(`landmark-${id}`)
  if (group) {
    _pinBox.setFromObject(group)
    if (!_pinBox.isEmpty() && Number.isFinite(_pinBox.max.y)) {
      const heightOffset = Math.max(8, Math.min(36, _pinBox.max.y - placement.baseY + 3.5))
      out.set(placement.center.x, placement.baseY + heightOffset, placement.center.z)
      return
    }
  }
  out.set(
    placement.center.x,
    placement.baseY + Math.max(12, placement.height + 5),
    placement.center.z,
  )
}

function computeShadowSpan(mode: NavMode, radius: number): number {
  if (mode === 'walk') return 140
  return Math.min(900, Math.max(260, radius * 2.4))
}

function setContextLostBanner(visible: boolean): void {
  let banner = document.querySelector<HTMLElement>('.context-lost-banner')
  if (!visible) {
    if (banner) banner.hidden = true
    return
  }
  if (!banner) {
    banner = document.createElement('div')
    banner.className = 'context-lost-banner'
    banner.setAttribute('role', 'status')
    banner.setAttribute('aria-live', 'polite')
    banner.textContent = '渲染上下文暂时丢失，正在尝试自动恢复…'
    document.body.appendChild(banner)
  }
  banner.hidden = false
}

async function boot(): Promise<void> {
  const canvas = document.querySelector<HTMLCanvasElement>('#scene')
  if (!canvas) {
    throw new Error('未找到 #scene 画布元素')
  }

  let rig: ReturnType<typeof createSceneRig>
  try {
    rig = createSceneRig(canvas, 'high', {
      onContextLost: () => setContextLostBanner(true),
      onContextRestored: () => setContextLostBanner(false),
    })
  } catch (error) {
    const msg = error instanceof Error ? error.message : '当前设备无法创建 WebGL2 渲染上下文。'
    showErrorFallback(msg)
    return
  }

  let campusData: ReturnType<typeof parseCampusGeoJSON>
  let terrain: ReturnType<typeof createTerrainSampler>
  let collision: CollisionWorld
  let terrainGroup: THREE.Group
  let campus: ReturnType<typeof buildCampus>
  try {
    campusData = parseCampusGeoJSON(JSON.parse(campusGeoJsonRaw))
    const terrainBuffer = await loadBinaryAsset(terrainPngUrl)
    const heightGrid = await decodeTerrainPng(terrainBuffer)
    const buildingPads = campusData.buildings.map((b) => b.ring)
    terrain = createTerrainSampler(
      heightGrid,
      terrainMetaJson as TerrainMeta,
      terrainEditsJson as TerrainEdit[],
      buildingPads,
    )

    collision = new CollisionWorld()
    terrainGroup = buildTerrainGroup(terrain, rig.budget.quality)
    rig.scene.add(terrainGroup)

    campus = buildCampus({
      data: campusData,
      terrain,
      collision,
      quality: rig.budget.quality,
      landmarks: ALL_LANDMARKS,
    })
    rig.scene.add(campus.root)
  } catch (error) {
    rig.dispose()
    throw error
  }

  let currentBuiltQuality: QualityTier = rig.budget.quality
  let auditModeEnabled = false

  const devOverlay = import.meta.env.DEV ? createDevSatelliteOverlay(rig.scene, terrain) : null

  // 双击落地射线目标包含可步行地面、普通建筑与精建地标，仅首命中属于可步行地面时才触发步行
  const walkableGroundSet = new Set<THREE.Object3D>()
  const dblclickRaycastTargets: THREE.Object3D[] = []
  const rebuildRaycastTargets = (): void => {
    walkableGroundSet.clear()
    dblclickRaycastTargets.length = 0
    terrainGroup.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        walkableGroundSet.add(obj)
        dblclickRaycastTargets.push(obj)
      }
    })
    campus.groundGroup.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        dblclickRaycastTargets.push(obj)
        if (obj.name !== 'ground-waters') {
          walkableGroundSet.add(obj)
        }
      }
    })
    campus.buildingsGroup.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        dblclickRaycastTargets.push(obj)
      }
    })
    campus.landmarksGroup.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        dblclickRaycastTargets.push(obj)
      }
    })
  }
  rebuildRaycastTargets()

  const pinItems: PinItem[] = ALL_LANDMARKS.map((lm) => {
    const worldPos = new THREE.Vector3()
    computePinWorldPos(campus, lm.id, worldPos)
    return {
      id: lm.id,
      title: formatPinTitle(lm.card.title),
      tier: lm.card.tier,
      worldPos,
    }
  })

  let movingThisFrame = false
  let lastMode: NavMode = 'aerial'
  let aerialPinsOn = true
  let walkPinsOn = false
  let drawerOpen = false
  let minimapRef: ReturnType<typeof mountMinimap> | null = null
  let pinsRef: ReturnType<typeof mountPins> | null = null
  let landmarkCardRef: ReturnType<typeof mountLandmarkCard> | null = null
  let joystickVisible = false
  let joystickVec: JoystickVector = { forward: 0, right: 0 }

  const coarsePointerMq =
    typeof window.matchMedia === 'function'
      ? window.matchMedia('(pointer: coarse)')
      : ({ matches: false, addEventListener: () => {} } as unknown as MediaQueryList)

  const pressedKeys = new Set<string>()
  let navigatorRef: Navigator | null = null

  const syncCombinedInput = (): void => {
    if (!navigatorRef) return
    let keyForward = 0
    let keyRight = 0
    if (pressedKeys.has('KeyW') || pressedKeys.has('ArrowUp')) keyForward += 1
    if (pressedKeys.has('KeyS') || pressedKeys.has('ArrowDown')) keyForward -= 1
    if (pressedKeys.has('KeyD') || pressedKeys.has('ArrowRight')) keyRight += 1
    if (pressedKeys.has('KeyA') || pressedKeys.has('ArrowLeft')) keyRight -= 1

    const forward = Math.max(-1, Math.min(1, keyForward + joystickVec.forward))
    const right = Math.max(-1, Math.min(1, keyRight + joystickVec.right))
    const sprint = pressedKeys.has('ShiftLeft') || pressedKeys.has('ShiftRight')
    navigatorRef.setInput({ forward, right, sprint })
  }

  const joystick = createVirtualJoystick(document.body, (vec) => {
    joystickVec = vec
    syncCombinedInput()
  })

  const updateJoystickVisibility = (): void => {
    if (!navigatorRef) return
    const shouldShow =
      navigatorRef.mode === 'walk' && (coarsePointerMq.matches || window.innerWidth < 900)
    if (shouldShow !== joystickVisible) {
      joystickVisible = shouldShow
      joystick.setVisible(shouldShow)
      document.body.classList.toggle('has-joystick', shouldShow)
    }
  }

  const getPinsEnabledForMode = (): boolean => {
    if (!navigatorRef) return true
    return navigatorRef.mode === 'walk' ? walkPinsOn : aerialPinsOn
  }

  const syncPinsVisibility = (): void => {
    const enabled = getPinsEnabledForMode()
    const minimapOpen = minimapRef?.isOpen() ?? false
    pinsRef?.setVisible(enabled && !minimapOpen && !drawerOpen)
    window.dispatchEvent(new CustomEvent<boolean>('nsu:pins-change', { detail: enabled }))
  }

  const togglePins = (): void => {
    if (!navigatorRef) return
    if (navigatorRef.mode === 'walk') {
      walkPinsOn = !walkPinsOn
    } else {
      aerialPinsOn = !aerialPinsOn
    }
    syncPinsVisibility()
  }

  const navigator = new Navigator({
    camera: rig.camera,
    terrain,
    collision,
    landmarks: campusData.landmarks,
    onChange(pose) {
      movingThisFrame = true
      minimapRef?.updatePlayer(pose)
      if (pose.mode !== lastMode) {
        lastMode = pose.mode
        updateJoystickVisibility()
        syncPinsVisibility()
        window.dispatchEvent(new CustomEvent<NavMode>('nsu:nav-mode', { detail: pose.mode }))
      }
    },
  })
  navigatorRef = navigator
  lastMode = navigator.mode

  const walkToLandmark = (id: LandmarkId): void => {
    navigator.flyToLandmark(id, true)
    if (window.innerWidth <= 640) {
      landmarkCardRef?.hide()
    }
  }

  const openLandmark = (id: LandmarkId): void => {
    const lm = getLandmarkById(id)
    if (!lm) {
      navigator.flyToLandmark(id, false)
      return
    }
    const vps = campus.viewpointMap.get(id) ?? []
    pinsRef?.setActive(id)
    if (vps.length > 0) {
      navigator.flyToViewpoint(vps[0])
      landmarkCardRef?.show(id, lm.card, vps, vps[0].id)
    } else {
      navigator.flyToLandmark(id, false)
      landmarkCardRef?.show(id, lm.card, [])
    }
  }

  const resetToOverview = (): void => {
    landmarkCardRef?.hide()
    pinsRef?.setActive(null)
    navigator.applyUrlParams('')
  }

  const pins = mountPins({
    container: document.body,
    items: pinItems,
    onSelect(id) {
      openLandmark(id)
    },
  })
  pinsRef = pins

  const landmarkCard = mountLandmarkCard({
    container: document.body,
    onSelectViewpoint(vp) {
      navigator.flyToViewpoint(vp)
      if (vp.mode === 'walk' && window.innerWidth <= 640) {
        landmarkCard.hide()
      }
    },
    onWalkHere(id) {
      walkToLandmark(id)
    },
    onClose() {
      pins.setActive(null)
    },
  })
  landmarkCardRef = landmarkCard

  const minimap = mountMinimap({
    container: document.body,
    data: campusData,
    onSelectPoint(x, z, walk) {
      navigator.flyToPoint(x, z, walk)
    },
    onSelectLandmark(id, walk) {
      const lm = getLandmarkById(id as LandmarkId)
      if (walk) {
        if (lm) walkToLandmark(lm.id)
        else navigator.flyToLandmark(id, true)
        return
      }
      if (lm) {
        openLandmark(lm.id)
      } else {
        navigator.flyToLandmark(id, false)
      }
    },
    onOpenChange(open) {
      syncPinsVisibility()
      window.dispatchEvent(new CustomEvent<boolean>('nsu:minimap-open', { detail: open }))
    },
  })
  minimapRef = minimap

  navigator.applyUrlParams(window.location.search)
  minimap.updatePlayer(navigator.pose)
  updateJoystickVisibility()
  syncPinsVisibility()

  const shadowCenter = new THREE.Vector3()
  const syncShadow = (force: boolean): void => {
    const pose = navigator.pose
    shadowCenter.set(pose.x, terrain.heightAt(pose.x, pose.z), pose.z)
    rig.updateShadowIfNeeded(shadowCenter, computeShadowSpan(pose.mode, pose.radius), force)
  }

  const rebuildForQuality = (nextQuality: QualityTier): void => {
    if (nextQuality === currentBuiltQuality) return
    currentBuiltQuality = nextQuality

    const oldTerrainGroup = terrainGroup
    const oldCampus = campus

    const nextCollision = new CollisionWorld()
    const nextTerrainGroup = buildTerrainGroup(terrain, nextQuality)
    const nextCampus = buildCampus({
      data: campusData,
      terrain,
      collision: nextCollision,
      quality: nextQuality,
      landmarks: ALL_LANDMARKS,
    })
    if (auditModeEnabled) {
      nextCampus.setAuditMode(true)
    }

    rig.scene.remove(oldTerrainGroup)
    rig.scene.remove(oldCampus.root)
    rig.scene.add(nextTerrainGroup)
    rig.scene.add(nextCampus.root)

    terrainGroup = nextTerrainGroup
    campus = nextCampus
    collision = nextCollision
    navigator.setCollision(nextCollision)
    rebuildRaycastTargets()

    for (let i = 0; i < pinItems.length; i++) {
      computePinWorldPos(campus, pinItems[i].id, pinItems[i].worldPos)
    }

    oldCampus.dispose()
    disposeObjectTree(oldTerrainGroup)
    syncShadow(true)
  }

  mountHud({
    navigator,
    budget: rig.budget,
    campus,
    devOverlay,
    minimap,
    landmarks: campusData.landmarks,
    initialPinsVisible: getPinsEnabledForMode(),
    onTogglePins: togglePins,
    onSelectLandmark: openLandmark,
    onWalkLandmark: walkToLandmark,
    onResetView: resetToOverview,
    onQualityChange: rebuildForQuality,
    onDrawerOpenChange(open) {
      drawerOpen = open
      syncPinsVisibility()
    },
    onSetAuditMode(enabled) {
      auditModeEnabled = enabled
      campus.setAuditMode(enabled)
    },
  })

  // 键盘事件处理：输入框聚焦时忽略快捷键（Esc 仍可关闭弹窗/抽屉）
  const clearKeys = (): void => {
    if (pressedKeys.size === 0) return
    pressedKeys.clear()
    syncCombinedInput()
  }

  window.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') {
      if (minimap.isOpen()) {
        minimap.close()
      } else if (drawerOpen) {
        window.dispatchEvent(new CustomEvent('nsu:escape'))
      } else if (landmarkCard.isOpen()) {
        landmarkCard.hide()
      }
      return
    }
    if (isTextInputFocused(ev.target)) return

    if (ev.code === 'KeyM' && !ev.ctrlKey && !ev.metaKey && !ev.altKey) {
      ev.preventDefault()
      minimap.toggle()
      return
    }
    if (minimap.isOpen()) return
    if (ev.code === 'KeyL' && !ev.ctrlKey && !ev.metaKey && !ev.altKey) {
      ev.preventDefault()
      togglePins()
      return
    }
    if (ev.code === 'KeyF' && !ev.ctrlKey && !ev.metaKey && !ev.altKey) {
      ev.preventDefault()
      const next: NavMode = navigator.mode === 'walk' ? 'aerial' : 'walk'
      navigator.setMode(next)
      return
    }
    if (ev.code === 'KeyR' && !ev.ctrlKey && !ev.metaKey && !ev.altKey) {
      ev.preventDefault()
      resetToOverview()
      return
    }

    if (
      ev.code === 'KeyW' ||
      ev.code === 'KeyA' ||
      ev.code === 'KeyS' ||
      ev.code === 'KeyD' ||
      ev.code === 'ArrowUp' ||
      ev.code === 'ArrowDown' ||
      ev.code === 'ArrowLeft' ||
      ev.code === 'ArrowRight' ||
      ev.code === 'ShiftLeft' ||
      ev.code === 'ShiftRight'
    ) {
      if (ev.code.startsWith('Arrow')) ev.preventDefault()
      pressedKeys.add(ev.code)
      syncCombinedInput()
    }
  })

  window.addEventListener('keyup', (ev) => {
    if (pressedKeys.delete(ev.code)) {
      syncCombinedInput()
    }
  })
  window.addEventListener('blur', clearKeys)
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) clearKeys()
  })

  // 画布指针、触控缩放与双击落地
  const activePointers = new Map<number, { x: number; y: number; button: number }>()
  let lastPinchDist: number | null = null

  const getPinchDistance = (): number | null => {
    if (activePointers.size !== 2) return null
    const pts = [...activePointers.values()]
    return Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y)
  }

  canvas.addEventListener('contextmenu', (ev) => {
    ev.preventDefault()
  })

  canvas.addEventListener('pointerdown', (ev) => {
    activePointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY, button: ev.button })
    if (activePointers.size === 2) {
      lastPinchDist = getPinchDistance()
    }
    if (typeof canvas.setPointerCapture === 'function') {
      try {
        canvas.setPointerCapture(ev.pointerId)
      } catch {
        // 忽略合成指针异常
      }
    }
  })

  canvas.addEventListener('pointermove', (ev) => {
    const prev = activePointers.get(ev.pointerId)
    if (!prev) return
    const dx = ev.clientX - prev.x
    const dy = ev.clientY - prev.y
    prev.x = ev.clientX
    prev.y = ev.clientY

    if (activePointers.size === 2) {
      const dist = getPinchDistance()
      if (dist !== null && lastPinchDist !== null && navigator.mode === 'aerial') {
        const deltaDist = dist - lastPinchDist
        const pinchScale = Math.max(40, navigator.pose.radius) * PINCH_ZOOM_SCALE
        navigator.zoom(-deltaDist * pinchScale)
      }
      lastPinchDist = dist
      return
    }

    if (activePointers.size !== 1) return

    // 右键或中键拖拽：俯瞰态平移；左键或单指拖拽：旋转视角
    if ((prev.button === 2 || prev.button === 1) && navigator.mode === 'aerial') {
      const yaw = navigator.pose.yaw
      const panScale = Math.max(40, navigator.pose.radius) * PAN_SCALE_PER_RADIUS
      const sinY = Math.sin(yaw)
      const cosY = Math.cos(yaw)
      const moveX = (-dx * cosY + dy * sinY) * panScale
      const moveZ = (-dx * sinY - dy * cosY) * panScale
      navigator.pan(moveX, moveZ)
      return
    }

    const dYaw =
      navigator.mode === 'walk' ? -dx * ROTATE_SENS_RAD_PER_PX : dx * ROTATE_SENS_RAD_PER_PX
    const dPitch =
      navigator.mode === 'walk' ? dy * ROTATE_SENS_RAD_PER_PX : -dy * ROTATE_SENS_RAD_PER_PX
    navigator.rotate(dYaw, dPitch)
  })

  const releasePointer = (ev: PointerEvent): void => {
    activePointers.delete(ev.pointerId)
    if (activePointers.size < 2) {
      lastPinchDist = null
    }
    if (typeof canvas.releasePointerCapture === 'function') {
      try {
        canvas.releasePointerCapture(ev.pointerId)
      } catch {
        // 忽略已释放指针
      }
    }
  }
  canvas.addEventListener('pointerup', releasePointer)
  canvas.addEventListener('pointercancel', releasePointer)
  canvas.addEventListener('lostpointercapture', releasePointer)

  canvas.addEventListener(
    'wheel',
    (ev) => {
      ev.preventDefault()
      if (navigator.mode !== 'aerial') return
      const scale = Math.max(40, navigator.pose.radius) * WHEEL_ZOOM_SCALE
      navigator.zoom(ev.deltaY * scale)
    },
    { passive: false },
  )

  const raycaster = new THREE.Raycaster()
  const ndc = new THREE.Vector2()
  canvas.addEventListener('dblclick', (ev) => {
    const rect = canvas.getBoundingClientRect()
    ndc.x = ((ev.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1
    ndc.y = -((ev.clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1
    raycaster.setFromCamera(ndc, rig.camera)
    const hits = raycaster.intersectObjects(dblclickRaycastTargets, false)
    if (hits.length === 0) return

    const hit = hits[0]
    if (!walkableGroundSet.has(hit.object)) return
    const pt = hit.point
    const feetY = terrain.heightAt(pt.x, pt.z)
    if (collision.isBlocked(pt.x, pt.z, PLAYER_RADIUS, feetY)) return
    navigator.flyToPoint(pt.x, pt.z, true)
  })

  window.addEventListener('resize', updateJoystickVisibility)
  coarsePointerMq.addEventListener?.('change', updateJoystickVisibility)

  // 首帧渲染前强制更新一次太阳阴影贴图
  const syncPinsFrame = (): void => {
    const w = Math.max(1, canvas.clientWidth || window.innerWidth || 1280)
    const h = Math.max(1, canvas.clientHeight || window.innerHeight || 720)
    pins.update(rig.camera, w, h)
  }

  syncShadow(true)
  rig.renderer.render(rig.scene, rig.camera)
  syncPinsFrame()
  canvas.dataset.ready = 'true'

  let lastFrameMs = performance.now()
  let rafId = 0

  const animate = (nowMs: number): void => {
    rafId = requestAnimationFrame(animate)
    const dt = Math.min(0.1, Math.max(0, (nowMs - lastFrameMs) / 1000))
    lastFrameMs = nowMs

    navigator.tick(dt)
    syncShadow(false)
    rig.budget.recordFrame(nowMs, movingThisFrame || activePointers.size > 0)
    movingThisFrame = false
    rig.renderer.render(rig.scene, rig.camera)
    syncPinsFrame()
  }
  rafId = requestAnimationFrame(animate)

  window.addEventListener('beforeunload', () => {
    cancelAnimationFrame(rafId)
    window.removeEventListener('resize', updateJoystickVisibility)
    coarsePointerMq.removeEventListener?.('change', updateJoystickVisibility)
    pins.dispose()
    landmarkCard.dispose()
    joystick.dispose()
    campus.dispose()
    disposeObjectTree(terrainGroup)
    devOverlay?.dispose()
    rig.dispose()
  })
}

boot().catch((error: unknown) => {
  const msg = error instanceof Error ? error.message : String(error)
  showErrorFallback(msg)
})
