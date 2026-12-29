import type { Point2D } from './geo.ts'
import { SpatialGrid } from './spatial.ts'

/** 行人碰撞高度（米），与 Three.js 第一人称相机视高配套。 */
export const PLAYER_HEIGHT = 1.7

const DEFAULT_CELL_SIZE = 16
const DUPLICATE_EPS = 1e-6
const SKIN_EPS = 1e-4
const SOLVE_ITERATIONS = 4

/**
 * 碰撞体定义。
 * - `obb.yaw` 遵循 Three.js 右手系 `rotation.y` 约定（+Y 朝上，俯视逆时针为正）。
 * - `polygon` 支持任意凹凸多边形（闭环或开环均可），`isWater: true` 表示水面禁入区。
 */
export type Collider =
  | {
      kind: 'obb'
      id: string
      x: number
      z: number
      halfW: number
      halfD: number
      yaw: number
      minY: number
      maxY: number
    }
  | {
      kind: 'polygon'
      id: string
      ring: Point2D[]
      minY: number
      maxY: number
      isWater?: boolean
    }

interface CompiledObb {
  kind: 'obb'
  id: string
  x: number
  z: number
  halfW: number
  halfD: number
  cosY: number
  sinY: number
  minY: number
  maxY: number
}

interface CompiledPolygon {
  kind: 'polygon'
  id: string
  ring: Point2D[]
  outNormals: Point2D[]
  minY: number
  maxY: number
  isWater: boolean
}

type CompiledCollider = CompiledObb | CompiledPolygon

interface ContactHit {
  nx: number
  nz: number
  penetration: number
}

function overlapsY(minY: number, maxY: number, feetY: number): boolean {
  return feetY < maxY && feetY + PLAYER_HEIGHT > minY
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

function computeSignedAreaXZ(ring: Point2D[]): number {
  let sum = 0
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]
    const b = ring[(i + 1) % ring.length]
    sum += a.x * b.z - b.x * a.z
  }
  return sum * 0.5
}

function computeOutwardNormals(ring: Point2D[], signedArea: number): Point2D[] {
  // 在 +Y 朝上的 XZ 平面，俯视 CCW（signedArea < 0）时边 (dx, dz) 的外法线为 (-dz, dx)。
  const sign = signedArea < 0 ? 1 : -1
  const normals: Point2D[] = []
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]
    const b = ring[(i + 1) % ring.length]
    const dx = b.x - a.x
    const dz = b.z - a.z
    const len = Math.hypot(dx, dz)
    if (len > 1e-12) {
      normals.push({ x: (-dz * sign) / len, z: (dx * sign) / len })
    } else {
      normals.push({ x: 0, z: 0 })
    }
  }
  return normals
}

function pointInPolygon(x: number, z: number, ring: Point2D[]): boolean {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i].x
    const zi = ring[i].z
    const xj = ring[j].x
    const zj = ring[j].z
    const intersects = zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi
    if (intersects) inside = !inside
  }
  return inside
}

function closestPointOnSegment(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
): { x: number; z: number; distSq: number } {
  const abx = bx - ax
  const abz = bz - az
  const lenSq = abx * abx + abz * abz
  let t = 0
  if (lenSq > 1e-12) {
    t = ((px - ax) * abx + (pz - az) * abz) / lenSq
    if (t < 0) t = 0
    else if (t > 1) t = 1
  }
  const cx = ax + abx * t
  const cz = az + abz * t
  const dx = px - cx
  const dz = pz - cz
  return { x: cx, z: cz, distSq: dx * dx + dz * dz }
}

function testObb(obb: CompiledObb, x: number, z: number, radius: number): ContactHit | null {
  const dx = x - obb.x
  const dz = z - obb.z
  // 世界到局部（绕 Y 轴逆旋转 -yaw）
  const lx = dx * obb.cosY - dz * obb.sinY
  const lz = dx * obb.sinY + dz * obb.cosY

  const inside = Math.abs(lx) <= obb.halfW && Math.abs(lz) <= obb.halfD
  let nlx = 0
  let nlz = 0
  let penetration = 0

  if (inside) {
    const penX = obb.halfW - Math.abs(lx)
    const penZ = obb.halfD - Math.abs(lz)
    if (penX <= penZ) {
      nlx = lx >= 0 ? 1 : -1
      penetration = penX + radius
    } else {
      nlz = lz >= 0 ? 1 : -1
      penetration = penZ + radius
    }
  } else {
    const cx = Math.max(-obb.halfW, Math.min(obb.halfW, lx))
    const cz = Math.max(-obb.halfD, Math.min(obb.halfD, lz))
    const ex = lx - cx
    const ez = lz - cz
    const distSq = ex * ex + ez * ez
    if (distSq >= radius * radius) return null
    const dist = Math.sqrt(distSq)
    if (dist > 1e-9) {
      nlx = ex / dist
      nlz = ez / dist
      penetration = radius - dist
    } else {
      nlx = 1
      penetration = radius
    }
  }

  // 局部法线旋回世界（绕 Y 轴旋转 +yaw）
  return {
    nx: nlx * obb.cosY + nlz * obb.sinY,
    nz: -nlx * obb.sinY + nlz * obb.cosY,
    penetration,
  }
}

function testPolygon(
  poly: CompiledPolygon,
  x: number,
  z: number,
  radius: number,
): ContactHit | null {
  const ring = poly.ring
  const inside = pointInPolygon(x, z, ring)

  let bestDistSq = Infinity
  let bestCx = ring[0].x
  let bestCz = ring[0].z
  let bestEdge = 0

  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]
    const b = ring[(i + 1) % ring.length]
    const cp = closestPointOnSegment(x, z, a.x, a.z, b.x, b.z)
    if (cp.distSq < bestDistSq) {
      bestDistSq = cp.distSq
      bestCx = cp.x
      bestCz = cp.z
      bestEdge = i
    }
  }

  if (!inside && bestDistSq >= radius * radius) {
    return null
  }

  const dist = Math.sqrt(bestDistSq)
  let nx = 0
  let nz = 0

  if (dist > 1e-9) {
    if (inside) {
      nx = (bestCx - x) / dist
      nz = (bestCz - z) / dist
    } else {
      nx = (x - bestCx) / dist
      nz = (z - bestCz) / dist
    }
  } else {
    const fallback = poly.outNormals[bestEdge]
    nx = fallback.x
    nz = fallback.z
    if (nx === 0 && nz === 0) {
      nx = 1
    }
  }

  return {
    nx,
    nz,
    penetration: inside ? radius + dist : radius - dist,
  }
}

function testCollider(
  collider: CompiledCollider,
  x: number,
  z: number,
  radius: number,
): ContactHit | null {
  if (collider.kind === 'obb') {
    return testObb(collider, x, z, radius)
  }
  return testPolygon(collider, x, z, radius)
}

function findDeepestHit(
  candidates: CompiledCollider[],
  x: number,
  z: number,
  radius: number,
): ContactHit | null {
  let deepest: ContactHit | null = null
  for (let i = 0; i < candidates.length; i++) {
    const hit = testCollider(candidates[i], x, z, radius)
    if (!hit) continue
    if (!deepest || hit.penetration > deepest.penetration) {
      deepest = hit
    }
  }
  return deepest
}

/**
 * 基于空间哈希网格的 2.5D 碰撞世界，支持 OBB、任意凹凸多边形及水面阻挡。
 */
export class CollisionWorld {
  private readonly grid: SpatialGrid<CompiledCollider>

  constructor(cellSize = DEFAULT_CELL_SIZE) {
    this.grid = new SpatialGrid<CompiledCollider>(cellSize)
  }

  add(collider: Collider): void {
    const minY = Math.min(collider.minY, collider.maxY)
    const maxY = Math.max(collider.minY, collider.maxY)
    if (collider.kind === 'obb') {
      const halfW = Math.max(0, collider.halfW)
      const halfD = Math.max(0, collider.halfD)
      const cosY = Math.cos(collider.yaw)
      const sinY = Math.sin(collider.yaw)
      const compiled: CompiledObb = {
        kind: 'obb',
        id: collider.id,
        x: collider.x,
        z: collider.z,
        halfW,
        halfD,
        cosY,
        sinY,
        minY,
        maxY,
      }
      const extX = Math.abs(halfW * cosY) + Math.abs(halfD * sinY)
      const extZ = Math.abs(halfW * sinY) + Math.abs(halfD * cosY)
      this.grid.insert(
        compiled,
        collider.x - extX,
        collider.z - extZ,
        collider.x + extX,
        collider.z + extZ,
      )
      return
    }

    const ring = sanitizeRing(collider.ring)
    if (ring.length < 3) return
    const signedArea = computeSignedAreaXZ(ring)
    if (Math.abs(signedArea) < 1e-9) return

    let minX = Infinity
    let maxX = -Infinity
    let minZ = Infinity
    let maxZ = -Infinity
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i]
      if (p.x < minX) minX = p.x
      if (p.x > maxX) maxX = p.x
      if (p.z < minZ) minZ = p.z
      if (p.z > maxZ) maxZ = p.z
    }

    const compiled: CompiledPolygon = {
      kind: 'polygon',
      id: collider.id,
      ring,
      outNormals: computeOutwardNormals(ring, signedArea),
      minY,
      maxY,
      isWater: collider.isWater === true,
    }
    this.grid.insert(compiled, minX, minZ, maxX, maxZ)
  }

  private queryActive(x: number, z: number, radius: number, feetY: number): CompiledCollider[] {
    const raw = this.grid.query(x, z, radius)
    const active: CompiledCollider[] = []
    for (let i = 0; i < raw.length; i++) {
      const c = raw[i]
      if (overlapsY(c.minY, c.maxY, feetY)) {
        active.push(c)
      }
    }
    return active
  }

  isBlocked(x: number, z: number, radius: number, feetY: number): boolean {
    const r = Math.max(0, radius)
    const candidates = this.queryActive(x, z, r, feetY)
    for (let i = 0; i < candidates.length; i++) {
      if (testCollider(candidates[i], x, z, r) !== null) {
        return true
      }
    }
    return false
  }

  resolveMove(
    from: Point2D,
    to: Point2D,
    radius: number,
    feetY: number,
  ): { x: number; z: number; blocked: boolean } {
    if (
      !Number.isFinite(from.x) ||
      !Number.isFinite(from.z) ||
      !Number.isFinite(to.x) ||
      !Number.isFinite(to.z)
    ) {
      return { x: from.x, z: from.z, blocked: false }
    }

    const r = Math.max(0, radius)
    const totalDx = to.x - from.x
    const totalDz = to.z - from.z
    const totalDist = Math.hypot(totalDx, totalDz)
    if (totalDist < 1e-9) {
      return { x: from.x, z: from.z, blocked: false }
    }

    // 拆分步长防止穿过薄墙，并支持任意角度墙面的切向滑动投影
    const maxStep = Math.max(0.1, r * 0.5)
    const steps = Math.max(1, Math.ceil(totalDist / maxStep))
    const stepX = totalDx / steps
    const stepZ = totalDz / steps
    const stepLen = Math.hypot(stepX, stepZ)
    const maxSafePush = stepLen + r + 0.1

    let cx = from.x
    let cz = from.z
    let blocked = false

    for (let s = 0; s < steps; s++) {
      const targetX = cx + stepX
      const targetZ = cz + stepZ
      const candidates = this.queryActive(
        (cx + targetX) * 0.5,
        (cz + targetZ) * 0.5,
        stepLen * 0.5 + r + 0.05,
        feetY,
      )
      if (candidates.length === 0) {
        cx = targetX
        cz = targetZ
        continue
      }

      let nx = targetX
      let nz = targetZ
      let stepHit = false
      let unsafeDepth = false

      for (let iter = 0; iter < SOLVE_ITERATIONS; iter++) {
        const hit = findDeepestHit(candidates, nx, nz, r)
        if (!hit) break
        stepHit = true
        blocked = true
        if (hit.penetration > maxSafePush) {
          unsafeDepth = true
          break
        }
        const push = hit.penetration + SKIN_EPS
        nx += hit.nx * push
        nz += hit.nz * push
      }

      if (unsafeDepth) {
        // 起点已深陷碰撞体内部时阻止瞬移弹出
        continue
      }

      if (stepHit && findDeepestHit(candidates, nx, nz, r) !== null) {
        // 多墙夹角未完全收敛时退化为沿主接触法线的纯切向滑动，否则驻留原地
        const firstHit = findDeepestHit(candidates, targetX, targetZ, r)
        if (firstHit) {
          const dot = stepX * firstHit.nx + stepZ * firstHit.nz
          if (dot < 0) {
            const tx = cx + (stepX - firstHit.nx * dot)
            const tz = cz + (stepZ - firstHit.nz * dot)
            if (findDeepestHit(candidates, tx, tz, r) === null) {
              nx = tx
              nz = tz
            } else {
              nx = cx
              nz = cz
            }
          } else {
            nx = cx
            nz = cz
          }
        } else {
          nx = cx
          nz = cz
        }
      }

      cx = nx
      cz = nz
    }

    return { x: cx, z: cz, blocked }
  }
}
