import { decode } from 'fast-png'
import * as THREE from 'three'
import type { Point2D } from './geo.ts'

export interface TerrainMeta {
  width: number
  height: number
  minX: number
  maxX: number
  minZ: number
  maxZ: number
  minElev: number
  maxElev: number
  campusOriginElev: number
}

export interface TerrainEdit {
  kind: 'pad' | 'plaza' | 'road-smooth' | 'ramp'
  id: string
  polygon?: Point2D[]
  line?: Point2D[]
  width?: number
  elevation?: number
  blendMeters: number
  startElev?: number
  endElev?: number
}

export interface TerrainSampler {
  meta: TerrainMeta
  inBounds(x: number, z: number): boolean
  clampToBounds(x: number, z: number, margin?: number): Point2D
  heightAt(x: number, z: number): number
  slopeAt(x: number, z: number): number
}

const DEFAULT_PAD_BLEND_M = 4
const DEFAULT_ROAD_WIDTH_M = 6
const SPATIAL_CELL_M = 32
const RING_CLOSE_EPS = 1e-6
const ROAD_SAMPLE_STEP_M = 2
const ROAD_SMOOTH_SIGMA_M = 12
const SLOPE_EPS_M = 1

interface CompiledPolygonFeature {
  type: 'polygon'
  id: string
  ring: Point2D[]
  elevation: number
  blendMeters: number
  minX: number
  maxX: number
  minZ: number
  maxZ: number
  expandMinX: number
  expandMaxX: number
  expandMinZ: number
  expandMaxZ: number
}

interface CompiledLineFeature {
  type: 'line'
  id: string
  points: Point2D[]
  cumLen: number[]
  totalLen: number
  halfWidth: number
  blendMeters: number
  profileS: number[]
  profileH: number[]
  expandMinX: number
  expandMaxX: number
  expandMinZ: number
  expandMaxZ: number
}

type CompiledEdit = CompiledPolygonFeature | CompiledLineFeature

function clampFinite(value: number, lo: number, hi: number): number {
  if (Number.isNaN(value)) return (lo + hi) * 0.5
  if (value <= lo) return lo
  if (value >= hi) return hi
  return value
}

function smoothstep01(t: number): number {
  const c = t <= 0 ? 0 : t >= 1 ? 1 : t
  return c * c * (3 - 2 * c)
}

function normalizeOpenRing(ring: Point2D[]): Point2D[] {
  const cleaned: Point2D[] = []
  for (const pt of ring) {
    if (!Number.isFinite(pt.x) || !Number.isFinite(pt.z)) continue
    const prev = cleaned[cleaned.length - 1]
    if (!prev || Math.hypot(pt.x - prev.x, pt.z - prev.z) > RING_CLOSE_EPS) {
      cleaned.push({ x: pt.x, z: pt.z })
    }
  }
  if (cleaned.length > 1) {
    const first = cleaned[0]
    const last = cleaned[cleaned.length - 1]
    if (Math.hypot(first.x - last.x, first.z - last.z) <= RING_CLOSE_EPS) {
      cleaned.pop()
    }
  }
  return cleaned
}

function computePolygonCentroid(ring: Point2D[]): Point2D {
  let areaSum = 0
  let cx = 0
  let cz = 0
  const n = ring.length
  for (let i = 0; i < n; i++) {
    const p = ring[i]
    const q = ring[(i + 1) % n]
    const cross = p.x * q.z - q.x * p.z
    areaSum += cross
    cx += (p.x + q.x) * cross
    cz += (p.z + q.z) * cross
  }
  const area = areaSum * 0.5
  if (Math.abs(area) < 1e-4) {
    let sx = 0
    let sz = 0
    for (const p of ring) {
      sx += p.x
      sz += p.z
    }
    return { x: sx / n, z: sz / n }
  }
  const factor = 1 / (6 * area)
  return { x: cx * factor, z: cz * factor }
}

/**
 * 射线法判断点是否在任意简单多边形（含 L/U 形凹多边形）内部。
 */
function pointInPolygon(x: number, z: number, ring: Point2D[]): boolean {
  let inside = false
  const n = ring.length
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = ring[i].x
    const zi = ring[i].z
    const xj = ring[j].x
    const zj = ring[j].z
    const crosses = (zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi
    if (crosses) inside = !inside
  }
  return inside
}

function distToSegmentSq(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
): { distSq: number; t: number } {
  const dx = bx - ax
  const dz = bz - az
  const lenSq = dx * dx + dz * dz
  if (lenSq <= 1e-12) {
    const ex = px - ax
    const ez = pz - az
    return { distSq: ex * ex + ez * ez, t: 0 }
  }
  const rawT = ((px - ax) * dx + (pz - az) * dz) / lenSq
  const t = rawT <= 0 ? 0 : rawT >= 1 ? 1 : rawT
  const projX = ax + t * dx
  const projZ = az + t * dz
  const ex = px - projX
  const ez = pz - projZ
  return { distSq: ex * ex + ez * ez, t }
}

function minDistanceToPolygonEdge(x: number, z: number, ring: Point2D[]): number {
  let bestSq = Number.POSITIVE_INFINITY
  const n = ring.length
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const res = distToSegmentSq(x, z, ring[j].x, ring[j].z, ring[i].x, ring[i].z)
    if (res.distSq < bestSq) bestSq = res.distSq
  }
  return Math.sqrt(bestSq)
}

function evalPolygonInfluence(
  x: number,
  z: number,
  poly: CompiledPolygonFeature,
): { weight: number; elevation: number } {
  if (x < poly.expandMinX || x > poly.expandMaxX || z < poly.expandMinZ || z > poly.expandMaxZ) {
    return { weight: 0, elevation: poly.elevation }
  }
  if (
    x >= poly.minX &&
    x <= poly.maxX &&
    z >= poly.minZ &&
    z <= poly.maxZ &&
    pointInPolygon(x, z, poly.ring)
  ) {
    return { weight: 1, elevation: poly.elevation }
  }
  if (poly.blendMeters <= 0) {
    return { weight: 0, elevation: poly.elevation }
  }
  const dist = minDistanceToPolygonEdge(x, z, poly.ring)
  if (dist === 0) return { weight: 1, elevation: poly.elevation }
  if (dist >= poly.blendMeters) return { weight: 0, elevation: poly.elevation }
  const w = 1 - smoothstep01(dist / poly.blendMeters)
  return { weight: w, elevation: poly.elevation }
}

function interpolateProfile(profileS: number[], profileH: number[], s: number): number {
  const n = profileS.length
  if (n === 0) return 0
  if (n === 1 || s <= profileS[0]) return profileH[0]
  if (s >= profileS[n - 1]) return profileH[n - 1]
  let lo = 0
  let hi = n - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (profileS[mid] <= s) lo = mid
    else hi = mid
  }
  const span = profileS[hi] - profileS[lo]
  const t = span <= 1e-9 ? 0 : (s - profileS[lo]) / span
  return profileH[lo] + (profileH[hi] - profileH[lo]) * t
}

function evalLineInfluence(
  x: number,
  z: number,
  line: CompiledLineFeature,
): { weight: number; elevation: number } {
  if (x < line.expandMinX || x > line.expandMaxX || z < line.expandMinZ || z > line.expandMaxZ) {
    return { weight: 0, elevation: 0 }
  }
  let bestSq = Number.POSITIVE_INFINITY
  let bestS = 0
  for (let i = 0; i < line.points.length - 1; i++) {
    const a = line.points[i]
    const b = line.points[i + 1]
    const segLen = line.cumLen[i + 1] - line.cumLen[i]
    const res = distToSegmentSq(x, z, a.x, a.z, b.x, b.z)
    if (res.distSq < bestSq) {
      bestSq = res.distSq
      bestS = line.cumLen[i] + res.t * segLen
    }
  }
  const dist = Math.sqrt(bestSq)
  if (dist <= line.halfWidth) {
    return { weight: 1, elevation: interpolateProfile(line.profileS, line.profileH, bestS) }
  }
  const outer = dist - line.halfWidth
  if (line.blendMeters <= 0 || outer >= line.blendMeters) {
    return { weight: 0, elevation: 0 }
  }
  const w = 1 - smoothstep01(outer / line.blendMeters)
  return { weight: w, elevation: interpolateProfile(line.profileS, line.profileH, bestS) }
}

function compilePolygon(
  id: string,
  rawRing: Point2D[],
  blendMeters: number,
  sampleBase: (x: number, z: number) => number,
  fixedElevation?: number,
): CompiledPolygonFeature | null {
  const ring = normalizeOpenRing(rawRing)
  if (ring.length < 3) return null
  let minX = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let minZ = Number.POSITIVE_INFINITY
  let maxZ = Number.NEGATIVE_INFINITY
  for (const pt of ring) {
    if (pt.x < minX) minX = pt.x
    if (pt.x > maxX) maxX = pt.x
    if (pt.z < minZ) minZ = pt.z
    if (pt.z > maxZ) maxZ = pt.z
  }
  const safeBlend = Math.max(0, Number.isFinite(blendMeters) ? blendMeters : 0)
  const centroid = computePolygonCentroid(ring)
  const elevation =
    fixedElevation !== undefined && Number.isFinite(fixedElevation)
      ? fixedElevation
      : sampleBase(centroid.x, centroid.z)
  return {
    type: 'polygon',
    id,
    ring,
    elevation,
    blendMeters: safeBlend,
    minX,
    maxX,
    minZ,
    maxZ,
    expandMinX: minX - safeBlend,
    expandMaxX: maxX + safeBlend,
    expandMinZ: minZ - safeBlend,
    expandMaxZ: maxZ + safeBlend,
  }
}

function compileLine(
  edit: TerrainEdit,
  sampleBase: (x: number, z: number) => number,
): CompiledLineFeature | null {
  if (!edit.line || edit.line.length < 2) return null
  const points: Point2D[] = []
  for (const pt of edit.line) {
    if (!Number.isFinite(pt.x) || !Number.isFinite(pt.z)) continue
    const prev = points[points.length - 1]
    if (!prev || Math.hypot(pt.x - prev.x, pt.z - prev.z) > RING_CLOSE_EPS) {
      points.push({ x: pt.x, z: pt.z })
    }
  }
  if (points.length < 2) return null

  const cumLen: number[] = [0]
  let minX = points[0].x
  let maxX = points[0].x
  let minZ = points[0].z
  let maxZ = points[0].z
  for (let i = 1; i < points.length; i++) {
    const p = points[i]
    const prev = points[i - 1]
    cumLen.push(cumLen[i - 1] + Math.hypot(p.x - prev.x, p.z - prev.z))
    if (p.x < minX) minX = p.x
    if (p.x > maxX) maxX = p.x
    if (p.z < minZ) minZ = p.z
    if (p.z > maxZ) maxZ = p.z
  }
  const totalLen = cumLen[cumLen.length - 1]
  if (totalLen <= RING_CLOSE_EPS) return null

  const width = edit.width !== undefined && Number.isFinite(edit.width) && edit.width > 0
    ? edit.width
    : DEFAULT_ROAD_WIDTH_M
  const halfWidth = width * 0.5
  const blendMeters = Math.max(0, Number.isFinite(edit.blendMeters) ? edit.blendMeters : 0)

  let profileS: number[]
  let profileH: number[]
  if (edit.kind === 'ramp') {
    const startH =
      edit.startElev !== undefined && Number.isFinite(edit.startElev)
        ? edit.startElev
        : sampleBase(points[0].x, points[0].z)
    const endH =
      edit.endElev !== undefined && Number.isFinite(edit.endElev)
        ? edit.endElev
        : sampleBase(points[points.length - 1].x, points[points.length - 1].z)
    profileS = [0, totalLen]
    profileH = [startH, endH]
  } else {
    // road-smooth：沿中心线等距重采样后做高斯平滑，保留起终点自然衔接
    const steps = Math.max(2, Math.ceil(totalLen / ROAD_SAMPLE_STEP_M))
    profileS = new Array<number>(steps + 1)
    const rawH = new Array<number>(steps + 1)
    let segIdx = 0
    for (let k = 0; k <= steps; k++) {
      const s = (k / steps) * totalLen
      profileS[k] = s
      while (segIdx < points.length - 2 && cumLen[segIdx + 1] < s) segIdx++
      const segSpan = cumLen[segIdx + 1] - cumLen[segIdx]
      const t = segSpan <= 1e-9 ? 0 : (s - cumLen[segIdx]) / segSpan
      const px = points[segIdx].x + (points[segIdx + 1].x - points[segIdx].x) * t
      const pz = points[segIdx].z + (points[segIdx + 1].z - points[segIdx].z) * t
      rawH[k] = sampleBase(px, pz)
    }

    profileH = new Array<number>(steps + 1)
    const stepLen = totalLen / steps
    const radius = Math.max(1, Math.ceil((ROAD_SMOOTH_SIGMA_M * 2) / Math.max(stepLen, 0.5)))
    const invTwoSigmaSq = 1 / (2 * ROAD_SMOOTH_SIGMA_M * ROAD_SMOOTH_SIGMA_M)
    for (let k = 0; k <= steps; k++) {
      let wSum = 0
      let hSum = 0
      const jMin = Math.max(0, k - radius)
      const jMax = Math.min(steps, k + radius)
      for (let j = jMin; j <= jMax; j++) {
        const ds = profileS[j] - profileS[k]
        const w = Math.exp(-(ds * ds) * invTwoSigmaSq)
        wSum += w
        hSum += rawH[j] * w
      }
      profileH[k] = wSum > 0 ? hSum / wSum : rawH[k]
    }
  }

  const expand = halfWidth + blendMeters
  return {
    type: 'line',
    id: edit.id,
    points,
    cumLen,
    totalLen,
    halfWidth,
    blendMeters,
    profileS,
    profileH,
    expandMinX: minX - expand,
    expandMaxX: maxX + expand,
    expandMinZ: minZ - expand,
    expandMaxZ: maxZ + expand,
  }
}

interface SpatialIndex<T> {
  minX: number
  maxX: number
  minZ: number
  maxZ: number
  buckets: Map<number, number[]>
  items: T[]
  query(x: number, z: number, out: number[]): void
}

function buildSpatialIndex<T extends { expandMinX: number; expandMaxX: number; expandMinZ: number; expandMaxZ: number }>(
  items: T[],
): SpatialIndex<T> | null {
  if (items.length === 0) return null
  let minX = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let minZ = Number.POSITIVE_INFINITY
  let maxZ = Number.NEGATIVE_INFINITY
  const buckets = new Map<number, number[]>()

  const hashCell = (cx: number, cz: number) => (cx + 32768) * 65536 + (cz + 32768)

  for (let idx = 0; idx < items.length; idx++) {
    const it = items[idx]
    if (it.expandMinX < minX) minX = it.expandMinX
    if (it.expandMaxX > maxX) maxX = it.expandMaxX
    if (it.expandMinZ < minZ) minZ = it.expandMinZ
    if (it.expandMaxZ > maxZ) maxZ = it.expandMaxZ

    const cx0 = Math.floor(it.expandMinX / SPATIAL_CELL_M)
    const cx1 = Math.floor(it.expandMaxX / SPATIAL_CELL_M)
    const cz0 = Math.floor(it.expandMinZ / SPATIAL_CELL_M)
    const cz1 = Math.floor(it.expandMaxZ / SPATIAL_CELL_M)
    for (let cz = cz0; cz <= cz1; cz++) {
      for (let cx = cx0; cx <= cx1; cx++) {
        const key = hashCell(cx, cz)
        let list = buckets.get(key)
        if (!list) {
          list = []
          buckets.set(key, list)
        }
        list.push(idx)
      }
    }
  }

  return {
    minX,
    maxX,
    minZ,
    maxZ,
    buckets,
    items,
    query(x: number, z: number, out: number[]) {
      out.length = 0
      if (x < minX || x > maxX || z < minZ || z > maxZ) return
      const key = hashCell(Math.floor(x / SPATIAL_CELL_M), Math.floor(z / SPATIAL_CELL_M))
      const list = buckets.get(key)
      if (!list) return
      for (let i = 0; i < list.length; i++) out.push(list[i])
    },
  }
}

/**
 * 解码 16 位灰度地形 PNG（Browser 与 Node 通用，无损保留 16 位精度）。
 */
export async function decodeTerrainPng(buffer: ArrayBuffer): Promise<Uint16Array> {
  const decoded = decode(new Uint8Array(buffer))
  if (decoded.depth !== 16 || decoded.channels !== 1 || !(decoded.data instanceof Uint16Array)) {
    throw new Error(
      `地形 PNG 必须为 16 位单通道灰度图（当前 depth=${decoded.depth}, channels=${decoded.channels}）`,
    )
  }
  return decoded.data
}

/**
 * 创建地形采样器：基于双线性 DEM 高度场 + 空间哈希索引的精确凹多边形压平与编辑叠加。
 * 保证任意建筑基底多边形（含 L/U 形）内部高度绝对平坦且 O(1) 均摊查询，越界安全钳位不返回 NaN。
 */
export function createTerrainSampler(
  heightGrid: Uint16Array,
  meta: TerrainMeta,
  edits: TerrainEdit[],
  buildingPads: Point2D[][],
): TerrainSampler {
  const { width, height, minX, maxX, minZ, maxZ, minElev, maxElev, campusOriginElev } = meta
  if (width < 2 || height < 2 || heightGrid.length !== width * height) {
    throw new Error(
      `地形高度场尺寸不匹配：期望 ${width}x${height}=${width * height}，实际 ${heightGrid.length}`,
    )
  }
  const spanX = maxX - minX
  const spanZ = maxZ - minZ
  if (spanX <= 0 || spanZ <= 0) {
    throw new Error(`无效的地形边界：X=[${minX}, ${maxX}], Z=[${minZ}, ${maxZ}]`)
  }

  // 预解码为局部米制 Float32Array（campusOriginElev -> 0）
  const elevSpan = maxElev - minElev
  const baseGrid = new Float32Array(heightGrid.length)
  for (let i = 0; i < heightGrid.length; i++) {
    const asl = minElev + (elevSpan === 0 ? 0 : (heightGrid[i] / 65535) * elevSpan)
    baseGrid[i] = asl - campusOriginElev
  }

  const invSpanX = (width - 1) / spanX
  const invSpanZ = (height - 1) / spanZ

  const sampleBase = (x: number, z: number): number => {
    const cx = clampFinite(x, minX, maxX)
    const cz = clampFinite(z, minZ, maxZ)
    const gx = (cx - minX) * invSpanX
    const gz = (cz - minZ) * invSpanZ
    const col0 = Math.min(width - 2, Math.max(0, Math.floor(gx)))
    const row0 = Math.min(height - 2, Math.max(0, Math.floor(gz)))
    const tx = gx - col0
    const tz = gz - row0
    const idx00 = row0 * width + col0
    const h00 = baseGrid[idx00]
    const h10 = baseGrid[idx00 + 1]
    const h01 = baseGrid[idx00 + width]
    const h11 = baseGrid[idx00 + width + 1]
    const top = h00 + (h10 - h00) * tx
    const bot = h01 + (h11 - h01) * tx
    return top + (bot - top) * tz
  }

  const compiledEdits: CompiledEdit[] = []
  for (const edit of edits) {
    if (edit.kind === 'pad' || edit.kind === 'plaza') {
      if (!edit.polygon) continue
      const poly = compilePolygon(edit.id, edit.polygon, edit.blendMeters, sampleBase, edit.elevation)
      if (poly) compiledEdits.push(poly)
    } else if (edit.kind === 'road-smooth' || edit.kind === 'ramp') {
      const line = compileLine(edit, sampleBase)
      if (line) compiledEdits.push(line)
    }
  }

  const editIndex = buildSpatialIndex(compiledEdits)
  const candidateEditIds: number[] = []

  const sampleEdited = (cx: number, cz: number): number => {
    let h = sampleBase(cx, cz)
    if (!editIndex) return h
    editIndex.query(cx, cz, candidateEditIds)
    // 保持编辑项按原始声明顺序叠加
    if (candidateEditIds.length > 1) candidateEditIds.sort((a, b) => a - b)
    for (let i = 0; i < candidateEditIds.length; i++) {
      const edit = editIndex.items[candidateEditIds[i]]
      const res =
        edit.type === 'polygon'
          ? evalPolygonInfluence(cx, cz, edit)
          : evalLineInfluence(cx, cz, edit)
      if (res.weight === 1) {
        h = res.elevation
      } else if (res.weight > 0) {
        h = h + (res.elevation - h) * res.weight
      }
    }
    return h
  }

  // 在 edits（广场与道路）修正后的地形上采样建筑基底质心高程，
  // 既保证建筑位于广场内时自然继承平台标高，也避免与邻近编辑项过渡带交界出现垂直台阶。
  const compiledPads: CompiledPolygonFeature[] = []
  for (let i = 0; i < buildingPads.length; i++) {
    const pad = compilePolygon(`building-pad-${i}`, buildingPads[i], DEFAULT_PAD_BLEND_M, sampleEdited)
    if (pad) compiledPads.push(pad)
  }

  const padIndex = buildSpatialIndex(compiledPads)
  const candidatePadIds: number[] = []

  const inBounds = (x: number, z: number): boolean =>
    Number.isFinite(x) && Number.isFinite(z) && x >= minX && x <= maxX && z >= minZ && z <= maxZ

  const clampToBounds = (x: number, z: number, margin = 0): Point2D => {
    const safeMargin = Number.isFinite(margin) && margin > 0 ? margin : 0
    const mx = Math.min(safeMargin, spanX * 0.5)
    const mz = Math.min(safeMargin, spanZ * 0.5)
    return {
      x: clampFinite(x, minX + mx, maxX - mx),
      z: clampFinite(z, minZ + mz, maxZ - mz),
    }
  }

  const heightAt = (x: number, z: number): number => {
    const cx = clampFinite(x, minX, maxX)
    const cz = clampFinite(z, minZ, maxZ)
    const editedH = sampleEdited(cx, cz)
    if (!padIndex) return editedH

    padIndex.query(cx, cz, candidatePadIds)
    let lockedElev = editedH
    let padLocked = false
    let sumS = 0
    let sumSH = 0
    for (let i = 0; i < candidatePadIds.length; i++) {
      const pad = padIndex.items[candidatePadIds[i]]
      const res = evalPolygonInfluence(cx, cz, pad)
      if (res.weight === 1) {
        padLocked = true
        lockedElev = res.elevation
      } else if (res.weight > 0) {
        // w/(1-w) 权重保证多平台过渡带重叠时各自边界依然连续无跳变
        const s = res.weight / (1 - res.weight)
        sumS += s
        sumSH += s * res.elevation
      }
    }
    if (padLocked) return lockedElev
    if (sumS > 0) return (editedH + sumSH) / (1 + sumS)
    return editedH
  }

  const slopeAt = (x: number, z: number): number => {
    const cx = clampFinite(x, minX, maxX)
    const cz = clampFinite(z, minZ, maxZ)
    const xL = Math.max(minX, cx - SLOPE_EPS_M)
    const xR = Math.min(maxX, cx + SLOPE_EPS_M)
    const zU = Math.max(minZ, cz - SLOPE_EPS_M)
    const zD = Math.min(maxZ, cz + SLOPE_EPS_M)
    const dx = xR - xL
    const dz = zD - zU
    const dhdx = dx > 1e-6 ? (heightAt(xR, cz) - heightAt(xL, cz)) / dx : 0
    const dhdz = dz > 1e-6 ? (heightAt(cx, zD) - heightAt(cx, zU)) / dz : 0
    return Math.hypot(dhdx, dhdz)
  }

  return {
    meta,
    inBounds,
    clampToBounds,
    heightAt,
    slopeAt,
  }
}

function writeTerrainVertexColor(
  elev: number,
  slope: number,
  out: THREE.Color,
  tmpRock: THREE.Color,
): void {
  // 按相对海拔与坡度着色，凸显川西平坝校园与青城山青翠远景层次
  if (elev < 15) {
    const t = smoothstep01((elev + 10) / 25)
    out.setRGB(
      0.41 + (0.36 - 0.41) * t,
      0.49 + (0.45 - 0.49) * t,
      0.34 + (0.30 - 0.34) * t,
    )
  } else if (elev < 110) {
    const t = smoothstep01((elev - 15) / 95)
    out.setRGB(
      0.36 + (0.21 - 0.36) * t,
      0.45 + (0.35 - 0.45) * t,
      0.30 + (0.23 - 0.30) * t,
    )
  } else {
    const t = smoothstep01((elev - 110) / 260)
    out.setRGB(
      0.21 + (0.23 - 0.21) * t,
      0.35 + (0.34 - 0.35) * t,
      0.23 + (0.31 - 0.23) * t,
    )
  }
  if (slope > 0.38) {
    const rockT = smoothstep01((slope - 0.38) / 0.55) * 0.65
    tmpRock.setRGB(0.40, 0.42, 0.39)
    out.lerp(tmpRock, rockT)
  }
}

function buildGridMesh(
  sampler: TerrainSampler,
  minX: number,
  maxX: number,
  minZ: number,
  maxZ: number,
  segmentsX: number,
  segmentsZ: number,
  name: string,
  cutInnerHalf?: number,
): THREE.Mesh {
  const cols = segmentsX + 1
  const rows = segmentsZ + 1
  const vertexCount = cols * rows
  const positions = new Float32Array(vertexCount * 3)
  const colors = new Float32Array(vertexCount * 3)
  const uvs = new Float32Array(vertexCount * 2)
  const tmpColor = new THREE.Color()
  const tmpRock = new THREE.Color()

  const spanX = maxX - minX
  const spanZ = maxZ - minZ
  const insideFlags = cutInnerHalf !== undefined ? new Uint8Array(vertexCount) : null

  for (let row = 0; row < rows; row++) {
    const v = row / segmentsZ
    const z = minZ + v * spanZ
    for (let col = 0; col < cols; col++) {
      const u = col / segmentsX
      const x = minX + u * spanX
      const idx = row * cols + col
      let y = sampler.heightAt(x, z)
      const slope = sampler.slopeAt(x, z)

      if (cutInnerHalf !== undefined) {
        const maxAbs = Math.max(Math.abs(x), Math.abs(z))
        if (insideFlags && maxAbs < cutInnerHalf - 40) insideFlags[idx] = 1
        // 交界重叠带外环略微下沉，消除接缝与 Z-fighting
        if (maxAbs < cutInnerHalf + 25) {
          const dip = 0.45 * (1 - smoothstep01((maxAbs - (cutInnerHalf - 30)) / 55))
          y -= dip
        }
      }

      positions[idx * 3] = x
      positions[idx * 3 + 1] = y
      positions[idx * 3 + 2] = z

      uvs[idx * 2] = u
      uvs[idx * 2 + 1] = v

      writeTerrainVertexColor(y, slope, tmpColor, tmpRock)
      tmpColor.convertSRGBToLinear()
      colors[idx * 3] = tmpColor.r
      colors[idx * 3 + 1] = tmpColor.g
      colors[idx * 3 + 2] = tmpColor.b
    }
  }

  const indices: number[] = []
  for (let row = 0; row < segmentsZ; row++) {
    for (let col = 0; col < segmentsX; col++) {
      const a = row * cols + col
      const b = a + 1
      const c = a + cols
      const d = c + 1
      if (insideFlags && insideFlags[a] && insideFlags[b] && insideFlags[c] && insideFlags[d]) {
        continue
      }
      // CCW 法线朝 +Y（右手系 x=东, z=南）
      indices.push(a, c, b)
      indices.push(b, c, d)
    }
  }

  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()

  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.92,
    metalness: 0,
  })
  const mesh = new THREE.Mesh(geometry, material)
  mesh.name = name
  mesh.receiveShadow = true
  mesh.castShadow = false
  return mesh
}

/**
 * 构建双层 LOD 地形组：近景校园高密网格 + 远景青城山低面数山体环带。
 */
export function buildTerrainGroup(
  sampler: TerrainSampler,
  quality: 'high' | 'low',
): THREE.Group {
  const { minX, maxX, minZ, maxZ } = sampler.meta
  const group = new THREE.Group()
  group.name = 'terrain'

  const coreHalf = Math.min(650, Math.abs(minX), Math.abs(maxX), Math.abs(minZ), Math.abs(maxZ))
  const coreSegs = quality === 'high' ? 160 : 96
  const outerSegs = quality === 'high' ? 128 : 80

  const coreMesh = buildGridMesh(
    sampler,
    -coreHalf,
    coreHalf,
    -coreHalf,
    coreHalf,
    coreSegs,
    coreSegs,
    'terrain-core',
  )
  group.add(coreMesh)

  const outerExtendsBeyondCore =
    minX < -coreHalf - 1 || maxX > coreHalf + 1 || minZ < -coreHalf - 1 || maxZ > coreHalf + 1
  if (outerExtendsBeyondCore) {
    const outerMesh = buildGridMesh(
      sampler,
      minX,
      maxX,
      minZ,
      maxZ,
      outerSegs,
      outerSegs,
      'terrain-outer',
      coreHalf,
    )
    group.add(outerMesh)
  }

  return group
}
