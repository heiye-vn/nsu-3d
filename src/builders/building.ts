import * as THREE from 'three'
import type {
  BuildingFeature,
  BuildingStyle,
  HeightSource,
  RoofType,
} from '../core/campus-schema.ts'
import type { BuildContext } from '../core/build-context.ts'
import type { Point2D } from '../core/geo.ts'
import type { TerrainSampler } from '../core/terrain.ts'

/** 建筑墙体向地形最低点以下延伸的基础埋深（米），避免坡地悬空。 */
export const FOUNDATION_DEPTH = 1.5

const DUPLICATE_EPS = 1e-6
const PARAPET_HEIGHT = 0.75
const PARAPET_THICKNESS = 0.35
const FLAT_CAP_THICKNESS = 0.14
const RECT_FILL_RATIO_THRESHOLD = 0.95

interface StylePalette {
  wallHex: number
  windowHex: number
  trimHex: number
  bayWidth: number
  windowWidthRatio: number
  windowHeightRatio: number
  windowBottomRatio: number
  panes: number
}

const STYLE_PALETTES: Record<BuildingStyle, StylePalette> = {
  academic: {
    wallHex: 0xe6e0d4,
    windowHex: 0x526575,
    trimHex: 0xc9c0b0,
    bayWidth: 3.6,
    windowWidthRatio: 0.62,
    windowHeightRatio: 0.5,
    windowBottomRatio: 0.28,
    panes: 2,
  },
  dorm: {
    wallHex: 0xeae0d1,
    windowHex: 0x5c6f7e,
    trimHex: 0xd0c2ad,
    bayWidth: 3.2,
    windowWidthRatio: 0.56,
    windowHeightRatio: 0.48,
    windowBottomRatio: 0.3,
    panes: 2,
  },
  chuanxi: {
    wallHex: 0xded9ce,
    windowHex: 0x4b555f,
    trimHex: 0x5a4a3f,
    bayWidth: 3.8,
    windowWidthRatio: 0.58,
    windowHeightRatio: 0.5,
    windowBottomRatio: 0.26,
    panes: 3,
  },
  modern: {
    wallHex: 0xd7dde2,
    windowHex: 0x536d82,
    trimHex: 0xb6c0c9,
    bayWidth: 4.2,
    windowWidthRatio: 0.84,
    windowHeightRatio: 0.54,
    windowBottomRatio: 0.26,
    panes: 3,
  },
  sports: {
    wallHex: 0xd5d9dc,
    windowHex: 0x62788a,
    trimHex: 0xb5bcc2,
    bayWidth: 6.0,
    windowWidthRatio: 0.78,
    windowHeightRatio: 0.34,
    windowBottomRatio: 0.52,
    panes: 4,
  },
}

const ROOF_COLORS: Record<RoofType, number> = {
  flat: 0xb6b2aa,
  gable: 0x695a50,
  'chuanxi-hip': 0x3f474f,
}

export interface BuildingMaterialRegistry {
  wallMaterials: Map<string, THREE.MeshStandardMaterial>
  auditMaterials: Map<string, THREE.MeshStandardMaterial>
  roofMaterials: Map<RoofType, THREE.MeshStandardMaterial>
  wallMetaByMaterial: Map<
    THREE.Material,
    { style: BuildingStyle; heightSource: HeightSource; auditMat: THREE.MeshStandardMaterial }
  >
  roofMetaByMaterial: Map<THREE.Material, RoofType>
}

/**
 * 按建筑风格返回标准层高（米）：默认 3.6，宿舍 3.1，体育馆/大厅 5.5。
 */
export function getFloorHeight(style: BuildingStyle): number {
  if (style === 'dorm') return 3.1
  if (style === 'sports') return 5.5
  return 3.6
}

function hexToCss(hex: number): string {
  return `#${hex.toString(16).padStart(6, '0')}`
}

function createFacadeTexture(
  style: BuildingStyle,
  quality: 'high' | 'low',
): THREE.CanvasTexture | null {
  // Node / Vitest 等无 DOM 环境优雅降级为纯色材质
  if (typeof document === 'undefined') {
    return null
  }
  const palette = STYLE_PALETTES[style]
  const size = quality === 'high' ? 256 : 128
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    return null
  }

  // 墙面底色 + 轻微水平质感层线
  ctx.fillStyle = hexToCss(palette.wallHex)
  ctx.fillRect(0, 0, size, size)

  const floorHeight = getFloorHeight(style)

  // 层间腰线 / 檐口细带
  ctx.fillStyle = hexToCss(palette.trimHex)
  const bandH = Math.max(2, Math.round(size * 0.06))
  ctx.fillRect(0, 0, size, bandH)
  ctx.fillRect(0, size - Math.max(2, Math.round(size * 0.04)), size, Math.max(2, Math.round(size * 0.04)))

  // 窗洞位置（Canvas Y 轴向下，对应 UV V 轴向上需翻转）
  const winW = size * palette.windowWidthRatio
  const winH = size * palette.windowHeightRatio
  const winX = (size - winW) * 0.5
  const winY = size * (1 - palette.windowBottomRatio - palette.windowHeightRatio)

  // 浅框底阴影
  ctx.fillStyle = 'rgba(28, 34, 40, 0.24)'
  ctx.fillRect(winX - 2, winY - 2, winW + 4, winH + 4)

  // 玻璃主体渐变
  const grad = ctx.createLinearGradient(winX, winY, winX, winY + winH)
  grad.addColorStop(0, hexToCss(palette.windowHex))
  grad.addColorStop(1, 'rgba(38, 48, 58, 0.92)')
  ctx.fillStyle = grad
  ctx.fillRect(winX, winY, winW, winH)

  // 简约斜向反光与窗棂
  ctx.fillStyle = 'rgba(255, 255, 255, 0.14)'
  ctx.fillRect(winX + 2, winY + 2, winW * 0.28, winH - 4)

  ctx.fillStyle = hexToCss(palette.trimHex)
  const mullionW = Math.max(1, Math.round(size * 0.015))
  for (let i = 1; i < palette.panes; i++) {
    const mx = winX + (winW * i) / palette.panes - mullionW * 0.5
    ctx.fillRect(mx, winY, mullionW, winH)
  }

  // 宿舍阳台横杆暗示
  if (style === 'dorm') {
    const railY = winY + winH + Math.max(2, Math.round(size * 0.04))
    ctx.fillStyle = 'rgba(90, 96, 102, 0.55)'
    ctx.fillRect(winX - 4, railY, winW + 8, Math.max(2, Math.round(size * 0.02)))
  }

  const texture = new THREE.CanvasTexture(canvas)
  texture.wrapS = THREE.RepeatWrapping
  texture.wrapT = THREE.RepeatWrapping
  texture.colorSpace = THREE.SRGBColorSpace
  // 匹配 BuildContext.extrude 的米制侧面 UV：(周长米, 高度米)
  texture.repeat.set(1 / palette.bayWidth, 1 / floorHeight)
  texture.offset.set(0, -FOUNDATION_DEPTH / floorHeight)
  texture.anisotropy = quality === 'high' ? 4 : 1
  return texture
}

/**
 * 创建按 `(style, heightSource)` 分桶的建筑墙体、审核高亮与屋顶材质集合。
 */
export function createBuildingMaterials(quality: 'high' | 'low'): BuildingMaterialRegistry {
  const wallMaterials = new Map<string, THREE.MeshStandardMaterial>()
  const auditMaterials = new Map<string, THREE.MeshStandardMaterial>()
  const roofMaterials = new Map<RoofType, THREE.MeshStandardMaterial>()
  const wallMetaByMaterial = new Map<
    THREE.Material,
    { style: BuildingStyle; heightSource: HeightSource; auditMat: THREE.MeshStandardMaterial }
  >()
  const roofMetaByMaterial = new Map<THREE.Material, RoofType>()

  const styles: BuildingStyle[] = ['academic', 'dorm', 'chuanxi', 'modern', 'sports']
  const sources: HeightSource[] = ['estimated', 'confirmed']

  for (const style of styles) {
    const palette = STYLE_PALETTES[style]
    const texture = createFacadeTexture(style, quality)
    const auditMat = new THREE.MeshStandardMaterial({
      color: 0xf5b041,
      emissive: 0xc26d00,
      emissiveIntensity: 0.35,
      roughness: 0.65,
      metalness: 0.05,
    })
    auditMaterials.set(style, auditMat)

    for (const heightSource of sources) {
      const key = `${style}:${heightSource}`
      const matParams: THREE.MeshStandardMaterialParameters = {
        color: texture ? 0xffffff : palette.wallHex,
        roughness: style === 'modern' ? 0.62 : 0.82,
        metalness: style === 'modern' ? 0.12 : 0.04,
      }
      if (texture) {
        matParams.map = texture
      }
      const mat = new THREE.MeshStandardMaterial(matParams)
      wallMaterials.set(key, mat)
      wallMetaByMaterial.set(mat, { style, heightSource, auditMat })
    }
  }

  const roofTypes: RoofType[] = ['flat', 'gable', 'chuanxi-hip']
  for (const roofType of roofTypes) {
    const mat = new THREE.MeshStandardMaterial({
      color: ROOF_COLORS[roofType],
      roughness: roofType === 'chuanxi-hip' ? 0.72 : 0.86,
      metalness: roofType === 'chuanxi-hip' ? 0.1 : 0.04,
    })
    roofMaterials.set(roofType, mat)
    roofMetaByMaterial.set(mat, roofType)
  }

  return {
    wallMaterials,
    auditMaterials,
    roofMaterials,
    wallMetaByMaterial,
    roofMetaByMaterial,
  }
}

function sanitizeRing(ring: Point2D[]): Point2D[] {
  const out: Point2D[] = []
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i]
    if (!Number.isFinite(p.x) || !Number.isFinite(p.z)) continue
    const prev = out[out.length - 1]
    if (!prev || Math.hypot(p.x - prev.x, p.z - prev.z) > DUPLICATE_EPS) {
      out.push({ x: p.x, z: p.z })
    }
  }
  while (
    out.length > 1 &&
    Math.hypot(out[out.length - 1].x - out[0].x, out[out.length - 1].z - out[0].z) <= DUPLICATE_EPS
  ) {
    out.pop()
  }
  return out
}

function signedAreaXZ(ring: Point2D[]): number {
  let sum = 0
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]
    const b = ring[(i + 1) % ring.length]
    sum += a.x * b.z - b.x * a.z
  }
  return sum * 0.5
}

interface OrientedFrame {
  originX: number
  originZ: number
  ux: number
  uz: number
  vx: number
  vz: number
  minU: number
  maxU: number
  minV: number
  maxV: number
  fillRatio: number
}

function computeOrientedFrame(ring: Point2D[]): OrientedFrame | null {
  if (ring.length < 3) return null
  let bestLenSq = -1
  let bestUx = 1
  let bestUz = 0
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]
    const b = ring[(i + 1) % ring.length]
    const dx = b.x - a.x
    const dz = b.z - a.z
    const lenSq = dx * dx + dz * dz
    if (lenSq > bestLenSq) {
      bestLenSq = lenSq
      const len = Math.sqrt(lenSq)
      bestUx = dx / len
      bestUz = dz / len
    }
  }
  if (bestLenSq <= 1e-8) return null

  // 右手系 XZ 平面垂直单位向量（(u) × (v) 朝 -Y，满足标准局部矩形映射）
  const vx = -bestUz
  const vz = bestUx
  const originX = ring[0].x
  const originZ = ring[0].z

  let minU = Infinity
  let maxU = -Infinity
  let minV = Infinity
  let maxV = -Infinity
  for (let i = 0; i < ring.length; i++) {
    const dx = ring[i].x - originX
    const dz = ring[i].z - originZ
    const u = dx * bestUx + dz * bestUz
    const v = dx * vx + dz * vz
    if (u < minU) minU = u
    if (u > maxU) maxU = u
    if (v < minV) minV = v
    if (v > maxV) maxV = v
  }
  const obbArea = Math.max(1e-6, (maxU - minU) * (maxV - minV))
  const polyArea = Math.abs(signedAreaXZ(ring))
  return {
    originX,
    originZ,
    ux: bestUx,
    uz: bestUz,
    vx,
    vz,
    minU,
    maxU,
    minV,
    maxV,
    fillRatio: polyArea / obbArea,
  }
}

function clamp(value: number, lo: number, hi: number): number {
  return value < lo ? lo : value > hi ? hi : value
}

function pushTriOutward(
  positions: number[],
  normals: number[],
  uvs: number[],
  a: [number, number, number],
  b: [number, number, number],
  c: [number, number, number],
  expectedOut: [number, number, number],
  uvA: [number, number],
  uvB: [number, number],
  uvC: [number, number],
): void {
  const abx = b[0] - a[0]
  const aby = b[1] - a[1]
  const abz = b[2] - a[2]
  const acx = c[0] - a[0]
  const acy = c[1] - a[1]
  const acz = c[2] - a[2]
  let nx = aby * acz - abz * acy
  let ny = abz * acx - abx * acz
  let nz = abx * acy - aby * acx
  const dot = nx * expectedOut[0] + ny * expectedOut[1] + nz * expectedOut[2]

  let p1 = b
  let p2 = c
  let t1 = uvB
  let t2 = uvC
  if (dot < 0) {
    nx = -nx
    ny = -ny
    nz = -nz
    p1 = c
    p2 = b
    t1 = uvC
    t2 = uvB
  }
  const len = Math.hypot(nx, ny, nz) || 1
  nx /= len
  ny /= len
  nz /= len

  positions.push(a[0], a[1], a[2], p1[0], p1[1], p1[2], p2[0], p2[1], p2[2])
  normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz)
  uvs.push(uvA[0], uvA[1], t1[0], t1[1], t2[0], t2[1])
}

function pushQuadOutward(
  positions: number[],
  normals: number[],
  uvs: number[],
  a: [number, number, number],
  b: [number, number, number],
  c: [number, number, number],
  d: [number, number, number],
  expectedOut: [number, number, number],
): void {
  pushTriOutward(positions, normals, uvs, a, b, c, expectedOut, [0, 0], [1, 0], [1, 1])
  pushTriOutward(positions, normals, uvs, a, c, d, expectedOut, [0, 0], [1, 1], [0, 1])
}

function toWorldPoint(
  frame: OrientedFrame,
  u: number,
  y: number,
  v: number,
): [number, number, number] {
  return [
    frame.originX + u * frame.ux + v * frame.vx,
    y,
    frame.originZ + u * frame.uz + v * frame.vz,
  ]
}

function addFlatRoof(
  ctx: BuildContext,
  ccwRing: Point2D[],
  topY: number,
  roofMat: THREE.MeshStandardMaterial,
): void {
  ctx.extrude({
    ring: ccwRing,
    baseY: topY,
    height: FLAT_CAP_THICKNESS,
    material: roofMat,
  })
  const parapetCenterY = topY + FLAT_CAP_THICKNESS + PARAPET_HEIGHT * 0.5
  for (let i = 0; i < ccwRing.length; i++) {
    const a = ccwRing[i]
    const b = ccwRing[(i + 1) % ccwRing.length]
    const dx = b.x - a.x
    const dz = b.z - a.z
    const len = Math.hypot(dx, dz)
    if (len <= 0.2) continue
    // CCW（signedAreaXZ < 0）边向量 (dx, dz) 的内法线为 (dz/len, -dx/len)
    const inX = dz / len
    const inZ = -dx / len
    const mx = (a.x + b.x) * 0.5 + inX * (PARAPET_THICKNESS * 0.5)
    const mz = (a.z + b.z) * 0.5 + inZ * (PARAPET_THICKNESS * 0.5)
    // box 局部 +X 轴旋转 yaw 后指向 (cos(yaw), -sin(yaw))
    const yaw = Math.atan2(-dz, dx)
    ctx.box({
      x: mx,
      y: parapetCenterY,
      z: mz,
      w: len,
      h: PARAPET_HEIGHT,
      d: PARAPET_THICKNESS,
      yaw,
      material: roofMat,
    })
  }
}

function isConvexRing(ring: Point2D[]): boolean {
  const n = ring.length
  if (n < 3) return false
  let sign = 0
  for (let i = 0; i < n; i++) {
    const a = ring[i]
    const b = ring[(i + 1) % n]
    const c = ring[(i + 2) % n]
    const abx = b.x - a.x
    const abz = b.z - a.z
    const bcx = c.x - b.x
    const bcz = c.z - b.z
    const cross = abx * bcz - abz * bcx
    const scale = Math.hypot(abx, abz) * Math.hypot(bcx, bcz)
    const eps = Math.max(1e-9, scale * 1e-6)
    if (Math.abs(cross) <= eps) continue
    const currSign = cross > 0 ? 1 : -1
    if (sign === 0) {
      sign = currSign
    } else if (sign !== currSign) {
      return false
    }
  }
  return sign !== 0
}

function addGableRoof(
  ctx: BuildContext,
  ccwRing: Point2D[],
  topY: number,
  roofMat: THREE.MeshStandardMaterial,
  disposables?: THREE.BufferGeometry[],
): void {
  const frame = computeOrientedFrame(ccwRing)
  if (!frame || !isConvexRing(ccwRing) || frame.fillRatio < RECT_FILL_RATIO_THRESHOLD) {
    // 凹多边形或非矩形轮廓退化为沿轮廓挤出的坡檐顶盖，确保不封死中庭
    ctx.extrude({
      ring: ccwRing,
      baseY: topY,
      height: 0.45,
      material: roofMat,
    })
    return
  }

  const spanV = frame.maxV - frame.minV
  const overhang = 0.55
  const u0 = frame.minU - overhang
  const u1 = frame.maxU + overhang
  const v0 = frame.minV - overhang
  const v1 = frame.maxV + overhang
  const vMid = (frame.minV + frame.maxV) * 0.5
  const eaveY = topY
  const ridgeY = eaveY + clamp(spanV * 0.28, 1.4, 4.2)

  const p00 = toWorldPoint(frame, u0, eaveY, v0)
  const p10 = toWorldPoint(frame, u1, eaveY, v0)
  const p11 = toWorldPoint(frame, u1, eaveY, v1)
  const p01 = toWorldPoint(frame, u0, eaveY, v1)
  const r0 = toWorldPoint(frame, u0, ridgeY, vMid)
  const r1 = toWorldPoint(frame, u1, ridgeY, vMid)

  const positions: number[] = []
  const normals: number[] = []
  const uvs: number[] = []

  // 两侧坡面 + 两端山墙 + 底面封檐
  pushQuadOutward(positions, normals, uvs, p00, p10, r1, r0, [-frame.vx, 1, -frame.vz])
  pushQuadOutward(positions, normals, uvs, p11, p01, r0, r1, [frame.vx, 1, frame.vz])
  pushTriOutward(positions, normals, uvs, p01, p00, r0, [-frame.ux, 0, -frame.uz], [0, 0], [1, 0], [0.5, 1])
  pushTriOutward(positions, normals, uvs, p10, p11, r1, [frame.ux, 0, frame.uz], [0, 0], [1, 0], [0.5, 1])
  pushQuadOutward(positions, normals, uvs, p00, p01, p11, p10, [0, -1, 0])

  const geom = new THREE.BufferGeometry()
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3))
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  ctx.mesh(geom, roofMat)
  disposables?.push(geom)
}

function addChuanxiHipRoof(
  ctx: BuildContext,
  ccwRing: Point2D[],
  topY: number,
  roofMat: THREE.MeshStandardMaterial,
  disposables?: THREE.BufferGeometry[],
): void {
  const frame = computeOrientedFrame(ccwRing)
  if (!frame || !isConvexRing(ccwRing) || frame.fillRatio < RECT_FILL_RATIO_THRESHOLD) {
    // 凹多边形或非矩形轮廓保持中庭完全镂空，沿轮廓生成檐口占位
    ctx.extrude({
      ring: ccwRing,
      baseY: topY,
      height: 0.45,
      material: roofMat,
    })
    return
  }

  const spanU = frame.maxU - frame.minU
  const spanV = frame.maxV - frame.minV
  const eave = 1.25
  const u0 = frame.minU - eave
  const u1 = frame.maxU + eave
  const v0 = frame.minV - eave
  const v1 = frame.maxV + eave
  const vMid = (frame.minV + frame.maxV) * 0.5
  const ridgeInset = Math.min(spanU * 0.28, spanV * 0.42)
  const ru0 = frame.minU + ridgeInset
  const ru1 = Math.max(ru0, frame.maxU - ridgeInset)

  const eaveBaseY = topY
  const eaveTopY = topY + 0.24
  const ridgeY = eaveTopY + clamp(spanV * 0.34, 2.2, 5.2)

  // 挑檐底板
  const b00 = toWorldPoint(frame, u0, eaveBaseY, v0)
  const b10 = toWorldPoint(frame, u1, eaveBaseY, v0)
  const b11 = toWorldPoint(frame, u1, eaveBaseY, v1)
  const b01 = toWorldPoint(frame, u0, eaveBaseY, v1)

  const e00 = toWorldPoint(frame, u0, eaveTopY, v0)
  const e10 = toWorldPoint(frame, u1, eaveTopY, v0)
  const e11 = toWorldPoint(frame, u1, eaveTopY, v1)
  const e01 = toWorldPoint(frame, u0, eaveTopY, v1)

  const r0 = toWorldPoint(frame, ru0, ridgeY, vMid)
  const r1 = toWorldPoint(frame, ru1, ridgeY, vMid)

  const positions: number[] = []
  const normals: number[] = []
  const uvs: number[] = []

  // 四坡屋面（前后梯形坡 + 左右三角坡）
  pushQuadOutward(positions, normals, uvs, e00, e10, r1, r0, [-frame.vx, 1, -frame.vz])
  pushQuadOutward(positions, normals, uvs, e11, e01, r0, r1, [frame.vx, 1, frame.vz])
  pushTriOutward(positions, normals, uvs, e01, e00, r0, [-frame.ux, 0.7, -frame.uz], [0, 0], [1, 0], [0.5, 1])
  pushTriOutward(positions, normals, uvs, e10, e11, r1, [frame.ux, 0.7, frame.uz], [0, 0], [1, 0], [0.5, 1])

  // 挑檐裙边与封底
  pushQuadOutward(positions, normals, uvs, b00, b10, e10, e00, [-frame.vx, 0, -frame.vz])
  pushQuadOutward(positions, normals, uvs, b10, b11, e11, e10, [frame.ux, 0, frame.uz])
  pushQuadOutward(positions, normals, uvs, b11, b01, e01, e11, [frame.vx, 0, frame.vz])
  pushQuadOutward(positions, normals, uvs, b01, b00, e00, e01, [-frame.ux, 0, -frame.uz])
  pushQuadOutward(positions, normals, uvs, b00, b01, b11, b10, [0, -1, 0])

  const geom = new THREE.BufferGeometry()
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3))
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  ctx.mesh(geom, roofMat)
  disposables?.push(geom)

  // 正脊压条强化川西歇山轮廓
  const ridgeLen = ru1 - ru0
  if (ridgeLen > 0.5) {
    const ridgeCenter = toWorldPoint(frame, (ru0 + ru1) * 0.5, ridgeY + 0.16, vMid)
    const yaw = Math.atan2(-frame.uz, frame.ux)
    ctx.box({
      x: ridgeCenter[0],
      y: ridgeCenter[1],
      z: ridgeCenter[2],
      w: ridgeLen + 0.6,
      h: 0.34,
      d: 0.42,
      yaw,
      material: roofMat,
    })
  }
}

/**
 * 向共享 BuildContext 添加单栋参数化白模建筑（墙体 + 屋顶 + 原始轮廓碰撞体）。
 */
export function buildBuilding(opts: {
  building: BuildingFeature
  terrain: TerrainSampler
  ctx: BuildContext
  materials: BuildingMaterialRegistry
  disposables?: THREE.BufferGeometry[]
}): void {
  const { building, terrain, ctx, materials, disposables } = opts
  const ccwRing = sanitizeRing(building.ring)
  if (ccwRing.length < 3) return
  if (signedAreaXZ(ccwRing) > 0) {
    ccwRing.reverse()
  }

  let minGroundY = terrain.heightAt(building.center.x, building.center.z)
  let maxGroundY = minGroundY
  for (let i = 0; i < ccwRing.length; i++) {
    const y = terrain.heightAt(ccwRing[i].x, ccwRing[i].z)
    if (y < minGroundY) minGroundY = y
    if (y > maxGroundY) maxGroundY = y
  }

  const floorHeight = getFloorHeight(building.style)
  const wallHeight = building.floors * floorHeight
  const bottomY = minGroundY - FOUNDATION_DEPTH
  const topY = maxGroundY + wallHeight
  const extrudeHeight = topY - bottomY

  const wallKey = `${building.style}:${building.heightSource}`
  const wallMat = materials.wallMaterials.get(wallKey)
  const roofMat = materials.roofMaterials.get(building.roof)
  if (!wallMat || !roofMat) return

  ctx.extrude({
    ring: ccwRing,
    baseY: bottomY,
    height: extrudeHeight,
    material: wallMat,
  })

  if (building.roof === 'flat') {
    addFlatRoof(ctx, ccwRing, topY, roofMat)
  } else if (building.roof === 'gable') {
    addGableRoof(ctx, ccwRing, topY, roofMat, disposables)
  } else {
    addChuanxiHipRoof(ctx, ccwRing, topY, roofMat, disposables)
  }

  ctx.addCollider({
    kind: 'polygon',
    id: building.id,
    ring: ccwRing,
    minY: bottomY,
    maxY: topY,
  })
}
