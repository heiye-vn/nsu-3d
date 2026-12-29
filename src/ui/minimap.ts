import type { CampusData, LandmarkAnchor } from '../core/campus-schema.ts'
import type { Point2D } from '../core/geo.ts'
import type { NavPose } from '../core/navigation.ts'

export interface SearchItem {
  id: string
  name: string
  aliases: string[]
  center: Point2D
  isLandmark: boolean
}

export interface MinimapHandle {
  open(): void
  close(): void
  toggle(): void
  isOpen(): boolean
  updatePlayer(pose: NavPose): void
}

export interface LabelRect {
  left: number
  top: number
  right: number
  bottom: number
}

export interface MinimapLabelCandidate {
  id: string
  text: string
  sx: number
  sy: number
  priority: number
  order: number
  width: number
}

export interface PlacedMinimapLabel {
  id: string
  text: string
  x: number
  y: number
  baseline: 'bottom' | 'top'
  isActive: boolean
  rect: LabelRect
}

const LABEL_FONT_HEIGHT_PX = 12
const LABEL_PAD_X = 3
const LABEL_PAD_Y = 2
const LABEL_OFFSET_ABOVE_PX = 7
const LABEL_OFFSET_BELOW_PX = 9

function rectsOverlap(a: LabelRect, b: LabelRect): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top
}

/**
 * 对小地图地标标签执行屏幕空间 AABB 碰撞避让（优先级：高亮 > hero > medium）。
 * 默认置于圆点上方，若碰撞则尝试圆点下方回退，仍碰撞则跳过标签但保留圆点。
 */
export function layoutMinimapLabels(candidates: MinimapLabelCandidate[]): PlacedMinimapLabel[] {
  const sorted = [...candidates].sort((a, b) => {
    if (a.priority !== b.priority) return a.priority - b.priority
    return a.order - b.order
  })

  const placed: PlacedMinimapLabel[] = []
  for (const c of sorted) {
    const halfW = c.width * 0.5 + LABEL_PAD_X
    const aboveRect: LabelRect = {
      left: c.sx - halfW,
      right: c.sx + halfW,
      top: c.sy - LABEL_OFFSET_ABOVE_PX - LABEL_FONT_HEIGHT_PX - LABEL_PAD_Y,
      bottom: c.sy - LABEL_OFFSET_ABOVE_PX + LABEL_PAD_Y,
    }
    if (!placed.some((p) => rectsOverlap(aboveRect, p.rect))) {
      placed.push({
        id: c.id,
        text: c.text,
        x: c.sx,
        y: c.sy - LABEL_OFFSET_ABOVE_PX,
        baseline: 'bottom',
        isActive: c.priority === 0,
        rect: aboveRect,
      })
      continue
    }

    const belowRect: LabelRect = {
      left: c.sx - halfW,
      right: c.sx + halfW,
      top: c.sy + LABEL_OFFSET_BELOW_PX - LABEL_PAD_Y,
      bottom: c.sy + LABEL_OFFSET_BELOW_PX + LABEL_FONT_HEIGHT_PX + LABEL_PAD_Y,
    }
    if (!placed.some((p) => rectsOverlap(belowRect, p.rect))) {
      placed.push({
        id: c.id,
        text: c.text,
        x: c.sx,
        y: c.sy + LABEL_OFFSET_BELOW_PX,
        baseline: 'top',
        isActive: c.priority === 0,
        rect: belowRect,
      })
    }
  }

  return placed
}

const MAX_ZOOM = 8
const MIN_ZOOM = 0.5
const HIT_RADIUS_PX = 18
const DRAG_THRESHOLD_PX = 5

/**
 * 计算查询词与单个条目的匹配等级（数值越小越优先，null 表示未命中）。
 */
function scoreMatch(item: SearchItem, normalizedQuery: string): number | null {
  const nameNorm = item.name.trim().toLowerCase()
  if (nameNorm === normalizedQuery) return 0

  let bestAliasTier: number | null = null
  for (let i = 0; i < item.aliases.length; i++) {
    const aliasNorm = item.aliases[i].trim().toLowerCase()
    if (!aliasNorm) continue
    if (aliasNorm === normalizedQuery) {
      bestAliasTier = 1
      break
    }
    if (aliasNorm.startsWith(normalizedQuery) && (bestAliasTier === null || bestAliasTier > 3)) {
      bestAliasTier = 3
    } else if (aliasNorm.includes(normalizedQuery) && bestAliasTier === null) {
      bestAliasTier = 5
    }
  }

  if (bestAliasTier === 1) return 1
  if (nameNorm.startsWith(normalizedQuery)) return 2
  if (bestAliasTier === 3) return 3
  if (nameNorm.includes(normalizedQuery)) return 4
  return bestAliasTier
}

/**
 * 按名称与别名检索校园地点；空查询返回地标优先的完整列表，
 * 同匹配等级下地标始终排在普通楼栋之前。
 */
export function searchCampus(items: SearchItem[], query: string): SearchItem[] {
  const q = query.trim().toLowerCase()
  if (q.length === 0) {
    return items
      .map((item, idx) => ({ item, idx }))
      .sort((a, b) => {
        if (a.item.isLandmark !== b.item.isLandmark) {
          return a.item.isLandmark ? -1 : 1
        }
        return a.idx - b.idx
      })
      .map((entry) => entry.item)
  }

  const ranked: Array<{ item: SearchItem; tier: number; idx: number }> = []
  for (let i = 0; i < items.length; i++) {
    const item = items[i]
    const tier = scoreMatch(item, q)
    if (tier !== null) {
      ranked.push({ item, tier, idx: i })
    }
  }

  ranked.sort((a, b) => {
    if (a.tier !== b.tier) return a.tier - b.tier
    if (a.item.isLandmark !== b.item.isLandmark) {
      return a.item.isLandmark ? -1 : 1
    }
    return a.idx - b.idx
  })
  return ranked.map((entry) => entry.item)
}

function buildSearchItems(data: CampusData): SearchItem[] {
  const landmarkExtras = new Map<string, string[]>()
  for (const b of data.buildings) {
    if (!b.landmark) continue
    const extra = landmarkExtras.get(b.landmark) ?? []
    extra.push(b.name, ...b.aliases)
    landmarkExtras.set(b.landmark, extra)
  }

  const items: SearchItem[] = data.landmarks.map((lm) => {
    const seen = new Set<string>([lm.name.trim().toLowerCase()])
    const aliases: string[] = []
    const candidates = [...lm.aliases, ...(landmarkExtras.get(lm.id) ?? [])]
    for (const raw of candidates) {
      const trimmed = raw.trim()
      const key = trimmed.toLowerCase()
      if (!trimmed || seen.has(key)) continue
      seen.add(key)
      aliases.push(trimmed)
    }
    return {
      id: lm.id,
      name: lm.name,
      aliases,
      center: lm.center,
      isLandmark: true,
    }
  })

  for (const b of data.buildings) {
    if (b.landmark) continue
    items.push({
      id: b.id,
      name: b.name,
      aliases: [...b.aliases],
      center: b.center,
      isLandmark: false,
    })
  }
  return items
}

interface CampusBounds {
  minX: number
  maxX: number
  minZ: number
  maxZ: number
  cx: number
  cz: number
  spanX: number
  spanZ: number
}

function computeCampusBounds(data: CampusData): CampusBounds {
  let minX = Infinity
  let maxX = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity

  const include = (p: Point2D): void => {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.z)) return
    if (p.x < minX) minX = p.x
    if (p.x > maxX) maxX = p.x
    if (p.z < minZ) minZ = p.z
    if (p.z > maxZ) maxZ = p.z
  }

  for (const b of data.buildings) b.ring.forEach(include)
  for (const g of data.greens) g.ring.forEach(include)
  for (const p of data.plazas) p.ring.forEach(include)
  for (const w of data.waters) w.ring.forEach(include)
  for (const r of data.roads) r.points.forEach(include)
  for (const lm of data.landmarks) {
    include(lm.center)
    include(lm.landingPoint)
  }

  if (!Number.isFinite(minX)) {
    return { minX: -250, maxX: 250, minZ: -250, maxZ: 250, cx: 0, cz: 0, spanX: 500, spanZ: 500 }
  }

  const pad = 28
  minX -= pad
  maxX += pad
  minZ -= pad
  maxZ += pad
  const spanX = Math.max(40, maxX - minX)
  const spanZ = Math.max(40, maxZ - minZ)
  return {
    minX,
    maxX,
    minZ,
    maxZ,
    cx: (minX + maxX) * 0.5,
    cz: (minZ + maxZ) * 0.5,
    spanX,
    spanZ,
  }
}

function tracePolygon(
  ctx: CanvasRenderingContext2D,
  ring: Point2D[],
  toScreenX: (x: number) => number,
  toScreenY: (z: number) => number,
): void {
  if (ring.length < 3) return
  ctx.beginPath()
  ctx.moveTo(toScreenX(ring[0].x), toScreenY(ring[0].z))
  for (let i = 1; i < ring.length; i++) {
    ctx.lineTo(toScreenX(ring[i].x), toScreenY(ring[i].z))
  }
  ctx.closePath()
}

function createIconSvg(pathNodes: Array<Record<string, string>>): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('width', '16')
  svg.setAttribute('height', '16')
  svg.setAttribute('fill', 'none')
  svg.setAttribute('stroke', 'currentColor')
  svg.setAttribute('stroke-width', '2')
  svg.setAttribute('stroke-linecap', 'round')
  svg.setAttribute('stroke-linejoin', 'round')
  svg.setAttribute('aria-hidden', 'true')
  for (const attrs of pathNodes) {
    const el = document.createElementNS(ns, attrs.tag)
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'tag') continue
      el.setAttribute(k, v)
    }
    svg.appendChild(el)
  }
  return svg
}

/**
 * 挂载基于 GeoJSON 实时投影的 2D Canvas 小地图与楼名搜索弹窗。
 */
export function mountMinimap(opts: {
  container: HTMLElement
  data: CampusData
  onSelectPoint: (x: number, z: number, walk: boolean) => void
  onSelectLandmark: (id: string, walk?: boolean) => void
  onOpenChange?: (open: boolean) => void
}): MinimapHandle {
  const { container, data, onSelectPoint, onSelectLandmark, onOpenChange } = opts
  const searchItems = buildSearchItems(data)
  const bounds = computeCampusBounds(data)

  let isOpen = false
  let zoom = 1
  let panX = bounds.cx
  let panZ = bounds.cz
  let playerPose: NavPose | null = null
  let currentResults: SearchItem[] = searchCampus(searchItems, '')
  let highlightedId: string | null = null
  let canvasCssWidth = 1
  let canvasCssHeight = 1
  let fitScale = 1

  const overlay = document.createElement('div')
  overlay.className = 'minimap-overlay'
  overlay.hidden = true
  overlay.setAttribute('role', 'dialog')
  overlay.setAttribute('aria-modal', 'true')
  overlay.setAttribute('aria-label', '校园地图与楼名搜索')

  const panel = document.createElement('div')
  panel.className = 'minimap-panel'

  const header = document.createElement('div')
  header.className = 'minimap-header'

  const titleWrap = document.createElement('div')
  titleWrap.className = 'minimap-title-wrap'

  const titleEl = document.createElement('h2')
  titleEl.className = 'minimap-title'
  titleEl.textContent = '校园地图 · 搜索地点'

  const hintEl = document.createElement('p')
  hintEl.className = 'minimap-hint'
  hintEl.textContent = '拖拽平移 · 滚轮缩放 · 单击跳转 · Shift+单击直接步行'
  titleWrap.append(titleEl, hintEl)

  const closeBtn = document.createElement('button')
  closeBtn.type = 'button'
  closeBtn.className = 'minimap-close-btn'
  closeBtn.setAttribute('aria-label', '关闭地图')
  closeBtn.title = '关闭 (Esc)'
  closeBtn.appendChild(
    createIconSvg([
      { tag: 'path', d: 'M18 6 6 18' },
      { tag: 'path', d: 'm6 6 12 12' },
    ]),
  )

  header.append(titleWrap, closeBtn)

  const body = document.createElement('div')
  body.className = 'minimap-body'

  const canvasWrap = document.createElement('div')
  canvasWrap.className = 'minimap-canvas-wrap'

  const canvas = document.createElement('canvas')
  canvas.className = 'minimap-canvas'
  canvas.setAttribute('aria-label', '校园平面投影地图')

  const mapControls = document.createElement('div')
  mapControls.className = 'minimap-zoom-controls'

  const zoomInBtn = document.createElement('button')
  zoomInBtn.type = 'button'
  zoomInBtn.className = 'minimap-ctrl-btn'
  zoomInBtn.setAttribute('aria-label', '放大地图')
  zoomInBtn.title = '放大'
  zoomInBtn.textContent = '+'

  const zoomOutBtn = document.createElement('button')
  zoomOutBtn.type = 'button'
  zoomOutBtn.className = 'minimap-ctrl-btn'
  zoomOutBtn.setAttribute('aria-label', '缩小地图')
  zoomOutBtn.title = '缩小'
  zoomOutBtn.textContent = '−'

  const resetViewBtn = document.createElement('button')
  resetViewBtn.type = 'button'
  resetViewBtn.className = 'minimap-ctrl-btn minimap-ctrl-btn--text'
  resetViewBtn.setAttribute('aria-label', '复位地图视角')
  resetViewBtn.textContent = '复位'

  mapControls.append(zoomInBtn, zoomOutBtn, resetViewBtn)

  const compassBadge = document.createElement('div')
  compassBadge.className = 'minimap-compass'
  compassBadge.setAttribute('aria-hidden', 'true')
  compassBadge.textContent = 'N ↑'

  canvasWrap.append(canvas, compassBadge, mapControls)

  const sidebar = document.createElement('aside')
  sidebar.className = 'minimap-sidebar'

  const searchWrap = document.createElement('div')
  searchWrap.className = 'minimap-search-wrap'

  const searchIcon = createIconSvg([
    { tag: 'circle', cx: '11', cy: '11', r: '8' },
    { tag: 'path', d: 'm21 21-4.3-4.3' },
  ])
  searchIcon.classList.add('minimap-search-icon')

  const searchInput = document.createElement('input')
  searchInput.type = 'search'
  searchInput.className = 'minimap-search-input'
  searchInput.placeholder = '搜索楼名或简称（如：华天、SOVO、食堂）'
  searchInput.setAttribute('aria-label', '搜索校园建筑或地标')
  searchInput.autocomplete = 'off'
  searchInput.spellcheck = false

  searchWrap.append(searchIcon, searchInput)

  const statusText = document.createElement('div')
  statusText.className = 'minimap-status'

  const resultsList = document.createElement('ul')
  resultsList.className = 'minimap-results'
  resultsList.setAttribute('role', 'listbox')
  resultsList.setAttribute('aria-label', '搜索结果')

  sidebar.append(searchWrap, statusText, resultsList)
  body.append(canvasWrap, sidebar)
  panel.append(header, body)
  overlay.appendChild(panel)
  container.appendChild(overlay)

  const ctx = canvas.getContext('2d')

  const getScale = (): number => fitScale * zoom
  const toScreenX = (worldX: number): number => canvasCssWidth * 0.5 + (worldX - panX) * getScale()
  const toScreenY = (worldZ: number): number => canvasCssHeight * 0.5 + (worldZ - panZ) * getScale()
  const toWorldX = (screenX: number): number => panX + (screenX - canvasCssWidth * 0.5) / getScale()
  const toWorldZ = (screenY: number): number => panZ + (screenY - canvasCssHeight * 0.5) / getScale()

  function syncCanvasSize(): void {
    const rect = canvasWrap.getBoundingClientRect()
    canvasCssWidth = Math.max(1, rect.width)
    canvasCssHeight = Math.max(1, rect.height)
    const dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1))
    canvas.width = Math.round(canvasCssWidth * dpr)
    canvas.height = Math.round(canvasCssHeight * dpr)
    if (ctx) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }
    fitScale = Math.min(canvasCssWidth / bounds.spanX, canvasCssHeight / bounds.spanZ) * 0.92
  }

  function clampPan(): void {
    const halfX = bounds.spanX * 0.65
    const halfZ = bounds.spanZ * 0.65
    panX = Math.max(bounds.cx - halfX, Math.min(bounds.cx + halfX, panX))
    panZ = Math.max(bounds.cz - halfZ, Math.min(bounds.cz + halfZ, panZ))
  }

  function draw(): void {
    if (!ctx || !isOpen) return
    const w = canvasCssWidth
    const h = canvasCssHeight
    const scale = getScale()

    ctx.clearRect(0, 0, w, h)
    ctx.fillStyle = '#14201e'
    ctx.fillRect(0, 0, w, h)

    // 柔和米制底格
    const gridStepM = zoom >= 2.2 ? 50 : 100
    const leftM = Math.floor(toWorldX(0) / gridStepM) * gridStepM
    const rightM = Math.ceil(toWorldX(w) / gridStepM) * gridStepM
    const topM = Math.floor(toWorldZ(0) / gridStepM) * gridStepM
    const bottomM = Math.ceil(toWorldZ(h) / gridStepM) * gridStepM
    ctx.strokeStyle = 'rgba(244, 241, 234, 0.055)'
    ctx.lineWidth = 1
    ctx.beginPath()
    for (let x = leftM; x <= rightM; x += gridStepM) {
      const sx = toScreenX(x)
      ctx.moveTo(sx, 0)
      ctx.lineTo(sx, h)
    }
    for (let z = topM; z <= bottomM; z += gridStepM) {
      const sy = toScreenY(z)
      ctx.moveTo(0, sy)
      ctx.lineTo(w, sy)
    }
    ctx.stroke()

    // 绿地
    ctx.fillStyle = 'rgba(92, 138, 96, 0.42)'
    for (const green of data.greens) {
      tracePolygon(ctx, green.ring, toScreenX, toScreenY)
      ctx.fill()
    }

    // 广场
    ctx.fillStyle = 'rgba(196, 190, 174, 0.34)'
    for (const plaza of data.plazas) {
      tracePolygon(ctx, plaza.ring, toScreenX, toScreenY)
      ctx.fill()
    }

    // 水体
    ctx.fillStyle = 'rgba(67, 138, 171, 0.72)'
    ctx.strokeStyle = 'rgba(130, 197, 224, 0.55)'
    ctx.lineWidth = 1
    for (const water of data.waters) {
      tracePolygon(ctx, water.ring, toScreenX, toScreenY)
      ctx.fill()
      ctx.stroke()
    }

    // 道路
    ctx.strokeStyle = 'rgba(218, 219, 214, 0.58)'
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    for (const road of data.roads) {
      if (road.points.length < 2) continue
      ctx.lineWidth = Math.max(1.4, road.width * scale)
      ctx.beginPath()
      ctx.moveTo(toScreenX(road.points[0].x), toScreenY(road.points[0].z))
      for (let i = 1; i < road.points.length; i++) {
        ctx.lineTo(toScreenX(road.points[i].x), toScreenY(road.points[i].z))
      }
      ctx.stroke()
    }

    // 建筑多边形
    for (const b of data.buildings) {
      const isActive = highlightedId !== null && (b.id === highlightedId || b.landmark === highlightedId)
      tracePolygon(ctx, b.ring, toScreenX, toScreenY)
      if (isActive) {
        ctx.fillStyle = 'rgba(233, 184, 107, 0.85)'
        ctx.strokeStyle = '#fff3d4'
        ctx.lineWidth = 1.6
      } else if (b.landmark) {
        ctx.fillStyle = 'rgba(111, 209, 176, 0.62)'
        ctx.strokeStyle = 'rgba(220, 248, 237, 0.75)'
        ctx.lineWidth = 1
      } else {
        ctx.fillStyle = 'rgba(155, 168, 164, 0.58)'
        ctx.strokeStyle = 'rgba(232, 236, 234, 0.35)'
        ctx.lineWidth = 0.8
      }
      ctx.fill()
      ctx.stroke()
    }

    // 地标锚点与标签（圆点全部保留，标签按优先级做 AABB 碰撞避让）
    const visibleLandmarks: Array<{
      lm: LandmarkAnchor
      sx: number
      sy: number
      isActive: boolean
      priority: number
      order: number
    }> = []
    for (let i = 0; i < data.landmarks.length; i++) {
      const lm = data.landmarks[i]
      const sx = toScreenX(lm.center.x)
      const sy = toScreenY(lm.center.z)
      if (sx < -60 || sx > w + 60 || sy < -40 || sy > h + 40) continue
      const isActive = highlightedId === lm.id
      const priority = isActive ? 0 : lm.tier === 'hero' ? 1 : 2
      visibleLandmarks.push({ lm, sx, sy, isActive, priority, order: i })
    }

    // 先按低到高优先级画圆点，保证高亮/hero 圆点在最上层
    const dotsByPriority = [...visibleLandmarks].sort((a, b) => {
      if (a.priority !== b.priority) return b.priority - a.priority
      return a.order - b.order
    })
    for (const item of dotsByPriority) {
      ctx.beginPath()
      ctx.arc(item.sx, item.sy, item.isActive ? 6 : item.lm.tier === 'hero' ? 4.5 : 3.5, 0, Math.PI * 2)
      ctx.fillStyle = item.isActive ? '#f5c56c' : item.lm.tier === 'hero' ? '#6fd1b0' : '#b7d4c9'
      ctx.fill()
      ctx.lineWidth = 1.5
      ctx.strokeStyle = '#101917'
      ctx.stroke()
    }

    ctx.font = '600 11px -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif'
    ctx.textAlign = 'center'
    const labelCandidates: MinimapLabelCandidate[] = []
    for (const item of visibleLandmarks) {
      if (zoom >= 0.85 || item.lm.tier === 'hero' || item.isActive) {
        const shortName = item.lm.name.length > 9 ? item.lm.name.replace(/（.*?）/g, '') : item.lm.name
        labelCandidates.push({
          id: item.lm.id,
          text: shortName,
          sx: item.sx,
          sy: item.sy,
          priority: item.priority,
          order: item.order,
          width: ctx.measureText(shortName).width,
        })
      }
    }

    const placedLabels = layoutMinimapLabels(labelCandidates)
    for (const label of placedLabels) {
      ctx.textBaseline = label.baseline
      ctx.lineWidth = 3
      ctx.strokeStyle = 'rgba(16, 25, 23, 0.9)'
      ctx.strokeText(label.text, label.x, label.y)
      ctx.fillStyle = label.isActive ? '#ffe4ad' : '#f4f1ea'
      ctx.fillText(label.text, label.x, label.y)
    }

    // 玩家当前位置与朝向扇形（yaw = 0 朝正北 -Z，顺时针为正）
    if (playerPose) {
      const px = toScreenX(playerPose.x)
      const py = toScreenY(playerPose.z)
      const dirAngle = Math.atan2(-Math.cos(playerPose.yaw), Math.sin(playerPose.yaw))
      const coneLen = 28
      const halfFov = 0.45

      const grad = ctx.createRadialGradient(px, py, 2, px, py, coneLen)
      grad.addColorStop(0, 'rgba(255, 198, 102, 0.65)')
      grad.addColorStop(1, 'rgba(255, 198, 102, 0)')
      ctx.beginPath()
      ctx.moveTo(px, py)
      ctx.arc(px, py, coneLen, dirAngle - halfFov, dirAngle + halfFov)
      ctx.closePath()
      ctx.fillStyle = grad
      ctx.fill()

      ctx.beginPath()
      ctx.arc(px, py, 5.5, 0, Math.PI * 2)
      ctx.fillStyle = '#ffcb6b'
      ctx.fill()
      ctx.lineWidth = 2
      ctx.strokeStyle = '#101917'
      ctx.stroke()
    }
  }

  function selectItem(item: SearchItem, walk: boolean): void {
    if (item.isLandmark) {
      onSelectLandmark(item.id, walk)
    } else {
      onSelectPoint(item.center.x, item.center.z, walk)
    }
    close()
  }

  function renderResults(): void {
    resultsList.textContent = ''
    const hasQuery = searchInput.value.trim().length > 0

    if (currentResults.length === 0) {
      highlightedId = null
      statusText.textContent = '未找到匹配地点'
      const emptyLi = document.createElement('li')
      emptyLi.className = 'minimap-empty'
      emptyLi.textContent = '未找到匹配地点，试试“华天”“SOVO”“食堂”'
      resultsList.appendChild(emptyLi)
      draw()
      return
    }

    highlightedId = hasQuery ? currentResults[0].id : null
    statusText.textContent = hasQuery
      ? `找到 ${currentResults.length} 个匹配地点（回车跳转首项）`
      : `全部 ${currentResults.length} 个地点（地标优先）`

    for (let i = 0; i < currentResults.length; i++) {
      const item = currentResults[i]
      const li = document.createElement('li')
      li.className = 'minimap-result-li'
      li.setAttribute('role', 'option')

      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = 'minimap-result-btn'
      if (i === 0 && hasQuery) {
        btn.classList.add('is-top-hit')
      }

      const row = document.createElement('div')
      row.className = 'minimap-result-row'

      const badge = document.createElement('span')
      badge.className = item.isLandmark ? 'minimap-tag is-landmark' : 'minimap-tag'
      badge.textContent = item.isLandmark ? '地标' : '建筑'

      const nameSpan = document.createElement('span')
      nameSpan.className = 'minimap-result-name'
      nameSpan.textContent = item.name

      row.append(badge, nameSpan)
      btn.appendChild(row)

      if (item.aliases.length > 0) {
        const sub = document.createElement('div')
        sub.className = 'minimap-result-aliases'
        sub.textContent = item.aliases.slice(0, 3).join(' · ')
        btn.appendChild(sub)
      }

      btn.addEventListener('mouseenter', () => {
        highlightedId = item.id
        draw()
      })
      btn.addEventListener('click', (ev) => {
        selectItem(item, ev.shiftKey)
      })

      li.appendChild(btn)
      resultsList.appendChild(li)
    }

    draw()
  }

  function findNearestLandmark(worldX: number, worldZ: number): LandmarkAnchor | null {
    const scale = getScale()
    let best: LandmarkAnchor | null = null
    let bestDistPx = HIT_RADIUS_PX
    for (const lm of data.landmarks) {
      const dx = (lm.center.x - worldX) * scale
      const dz = (lm.center.z - worldZ) * scale
      const distPx = Math.hypot(dx, dz)
      if (distPx <= bestDistPx) {
        bestDistPx = distPx
        best = lm
      }
    }
    return best
  }

  function updateSearch(): void {
    currentResults = searchCampus(searchItems, searchInput.value)
    renderResults()
  }

  function adjustZoom(factor: number, focusCssX?: number, focusCssY?: number): void {
    const fx = focusCssX ?? canvasCssWidth * 0.5
    const fy = focusCssY ?? canvasCssHeight * 0.5
    const worldBeforeX = toWorldX(fx)
    const worldBeforeZ = toWorldZ(fy)

    zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom * factor))
    const nextScale = getScale()
    panX = worldBeforeX - (fx - canvasCssWidth * 0.5) / nextScale
    panZ = worldBeforeZ - (fy - canvasCssHeight * 0.5) / nextScale
    clampPan()
    draw()
  }

  function resetView(): void {
    zoom = 1
    panX = bounds.cx
    panZ = bounds.cz
    draw()
  }

  // 地图拖拽平移与单击跳转
  let dragPointerId: number | null = null
  let dragStartX = 0
  let dragStartY = 0
  let panStartX = 0
  let panStartZ = 0
  let didDrag = false

  canvas.addEventListener('pointerdown', (ev) => {
    if (ev.button !== 0 || dragPointerId !== null) return
    dragPointerId = ev.pointerId
    dragStartX = ev.clientX
    dragStartY = ev.clientY
    panStartX = panX
    panStartZ = panZ
    didDrag = false
    if (typeof canvas.setPointerCapture === 'function') {
      try {
        canvas.setPointerCapture(ev.pointerId)
      } catch {
        // 忽略合成指针事件异常
      }
    }
  })

  canvas.addEventListener('pointermove', (ev) => {
    if (ev.pointerId !== dragPointerId) return
    const dx = ev.clientX - dragStartX
    const dy = ev.clientY - dragStartY
    if (!didDrag && Math.hypot(dx, dy) > DRAG_THRESHOLD_PX) {
      didDrag = true
    }
    if (!didDrag) return
    const scale = getScale()
    panX = panStartX - dx / scale
    panZ = panStartZ - dy / scale
    clampPan()
    draw()
  })

  function finishCanvasPointer(ev: PointerEvent, allowClick: boolean): void {
    if (ev.pointerId !== dragPointerId) return
    const id = dragPointerId
    dragPointerId = null
    if (typeof canvas.releasePointerCapture === 'function') {
      try {
        canvas.releasePointerCapture(id)
      } catch {
        // 忽略已释放指针
      }
    }
    if (!allowClick || didDrag) return
    const rect = canvas.getBoundingClientRect()
    const sx = ev.clientX - rect.left
    const sy = ev.clientY - rect.top
    const wx = toWorldX(sx)
    const wz = toWorldZ(sy)
    const nearest = findNearestLandmark(wx, wz)
    if (nearest) {
      onSelectLandmark(nearest.id, ev.shiftKey)
    } else {
      onSelectPoint(wx, wz, ev.shiftKey)
    }
    close()
  }

  canvas.addEventListener('pointerup', (ev) => finishCanvasPointer(ev, true))
  canvas.addEventListener('pointercancel', (ev) => finishCanvasPointer(ev, false))
  canvas.addEventListener('lostpointercapture', (ev) => finishCanvasPointer(ev, false))

  canvas.addEventListener(
    'wheel',
    (ev) => {
      ev.preventDefault()
      const rect = canvas.getBoundingClientRect()
      const factor = ev.deltaY < 0 ? 1.18 : 1 / 1.18
      adjustZoom(factor, ev.clientX - rect.left, ev.clientY - rect.top)
    },
    { passive: false },
  )

  zoomInBtn.addEventListener('click', () => adjustZoom(1.3))
  zoomOutBtn.addEventListener('click', () => adjustZoom(1 / 1.3))
  resetViewBtn.addEventListener('click', resetView)

  searchInput.addEventListener('input', updateSearch)
  searchInput.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') {
      ev.preventDefault()
      if (currentResults.length === 0) {
        statusText.textContent = '未找到匹配地点'
        return
      }
      selectItem(currentResults[0], ev.shiftKey)
    }
  })

  closeBtn.addEventListener('click', close)
  overlay.addEventListener('click', (ev) => {
    if (ev.target === overlay) close()
  })

  const resizeObserver =
    typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(() => {
          if (!isOpen) return
          syncCanvasSize()
          draw()
        })
      : null
  resizeObserver?.observe(canvasWrap)

  function open(): void {
    if (isOpen) return
    isOpen = true
    overlay.hidden = false
    onOpenChange?.(true)
    syncCanvasSize()
    updateSearch()
    requestAnimationFrame(() => {
      if (isOpen) {
        syncCanvasSize()
        draw()
        searchInput.focus({ preventScroll: true })
        searchInput.select()
      }
    })
  }

  function close(): void {
    if (!isOpen) return
    isOpen = false
    overlay.hidden = true
    dragPointerId = null
    onOpenChange?.(false)
  }

  function toggle(): void {
    if (isOpen) close()
    else open()
  }

  function updatePlayer(pose: NavPose): void {
    playerPose = pose
    if (isOpen) {
      draw()
    }
  }

  return { open, close, toggle, isOpen: () => isOpen, updatePlayer }
}
