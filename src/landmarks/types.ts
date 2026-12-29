import type * as THREE from 'three'
import { getFloorHeight } from '../builders/building.ts'
import type { BuildContext } from '../core/build-context.ts'
import type {
  BuildingFeature,
  CampusData,
  LandmarkAnchor,
  LandmarkId,
  PolygonFeature,
} from '../core/campus-schema.ts'
import type { Collider } from '../core/collision.ts'
import type { Point2D } from '../core/geo.ts'
import type { TerrainSampler } from '../core/terrain.ts'

export interface Viewpoint {
  id: string
  label: string
  mode: 'aerial' | 'walk'
  target: Point2D
  /**
   * 指南针朝向角（弧度）：0 = 正北（-Z），顺时针为正。
   * 水平前向向量为 (Math.sin(yaw), -Math.cos(yaw))。
   */
  yaw: number
  pitch: number
  radius: number
}

export interface LandmarkCard {
  title: string
  subtitle: string
  tier: 'hero' | 'medium'
  intro: string
  highlights: string[]
  photo?: string
}

export interface LandmarkPlacement {
  id: LandmarkId
  anchor: LandmarkAnchor
  building?: BuildingFeature
  polygon?: PolygonFeature
  center: Point2D
  width: number
  depth: number
  /**
   * Three.js 右手系 rotation.y（绕 +Y 逆时针为正）。
   * 局部 +Z 朝向正门/锚点落地侧（与 anchor.landingPoint - center 点积为正），局部 +X 沿正面宽度。
   */
  yaw: number
  baseY: number
  minGroundY: number
  floors: number
  height: number
}

export interface LandmarkBuildInput {
  /** 局部构建上下文（原点在 placement.center，yaw 为 placement.yaw）；碰撞体请统一通过 colliders(placement) 返回，避免重复注册。 */
  ctx: BuildContext
  placement: LandmarkPlacement
  terrain: TerrainSampler
  quality: 'high' | 'low'
  /** 收集传给 ctx.mesh() 的临时 BufferGeometry，由 buildCampus 在 ctx.finish() 之后统一 dispose()。 */
  disposables: THREE.BufferGeometry[]
}

export interface Landmark {
  readonly id: LandmarkId
  build(input: LandmarkBuildInput): void
  colliders(placement: LandmarkPlacement): Collider[]
  card: LandmarkCard
  viewpoints(placement: LandmarkPlacement): Viewpoint[]
}

const PLAZA_ID_BY_LANDMARK: Partial<Record<LandmarkId, string>> = {
  track: 'plaza-track',
  plaza: 'plaza-central',
}

/**
 * 将地标局部平面坐标 (lx, lz) 转换为世界坐标（与 BuildContext / Three.js rotation.y 一致）。
 */
export function localToWorldXZ(placement: LandmarkPlacement, lx: number, lz: number): Point2D {
  const cosY = Math.cos(placement.yaw)
  const sinY = Math.sin(placement.yaw)
  return {
    x: placement.center.x + lx * cosY + lz * sinY,
    z: placement.center.z - lx * sinY + lz * cosY,
  }
}

/**
 * 计算从 from 望向 to 的指南针朝向角（0 = 北 -Z，俯视顺时针为正）。
 */
export function compassYawBetween(from: Point2D, to: Point2D): number {
  return Math.atan2(to.x - from.x, -(to.z - from.z))
}

function findPrincipalAxis(ring: Point2D[]): Point2D {
  let bestLenSq = -1
  let ux = 1
  let uz = 0
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]
    const b = ring[(i + 1) % ring.length]
    const dx = b.x - a.x
    const dz = b.z - a.z
    const lenSq = dx * dx + dz * dz
    if (lenSq > bestLenSq) {
      bestLenSq = lenSq
      const len = Math.sqrt(lenSq)
      ux = dx / len
      uz = dz / len
    }
  }
  return { x: ux, z: uz }
}

/**
 * 基于校园 GeoJSON 与地形采样器计算地标局部坐标系（OBB 尺寸、朝向与高程基准）。
 */
export function computeLandmarkPlacement(opts: {
  id: LandmarkId
  data: CampusData
  terrain: TerrainSampler
}): LandmarkPlacement {
  const { id, data, terrain } = opts
  const anchor = data.landmarks.find((l) => l.id === id)
  if (!anchor) {
    throw new Error(`未找到地标锚点: ${id}`)
  }

  const building = data.buildings.find((b) => b.landmark === id)
  const plazaId = PLAZA_ID_BY_LANDMARK[id]
  const polygon: PolygonFeature | undefined =
    building ??
    (plazaId ? data.plazas.find((p) => p.id === plazaId) : undefined) ??
    data.plazas.find((p) => p.name === anchor.name)

  const center: Point2D = polygon
    ? { x: polygon.center.x, z: polygon.center.z }
    : { x: anchor.center.x, z: anchor.center.z }

  const baseY = terrain.heightAt(center.x, center.z)
  let minGroundY = baseY
  if (polygon) {
    for (let i = 0; i < polygon.ring.length; i++) {
      const pt = polygon.ring[i]
      const h = terrain.heightAt(pt.x, pt.z)
      if (h < minGroundY) minGroundY = h
    }
  }

  const toLandX = anchor.landingPoint.x - center.x
  const toLandZ = anchor.landingPoint.z - center.z
  const toLandLen = Math.hypot(toLandX, toLandZ)
  // 若落地与中心重合，回退为与指南针视线相反（正面朝向观者）的方向
  const refX = toLandLen > 1e-6 ? toLandX / toLandLen : -Math.sin(anchor.landingYaw)
  const refZ = toLandLen > 1e-6 ? toLandZ / toLandLen : Math.cos(anchor.landingYaw)

  let yaw = Math.atan2(refX, refZ)
  let width = 10
  let depth = 10

  if (polygon && polygon.ring.length >= 3) {
    const u = findPrincipalAxis(polygon.ring)
    const v = { x: -u.z, z: u.x }
    const candidates: Point2D[] = [
      u,
      { x: -u.x, z: -u.z },
      v,
      { x: -v.x, z: -v.z },
    ]
    let bestFwd = candidates[0]
    let bestDot = -Infinity
    for (let i = 0; i < candidates.length; i++) {
      const c = candidates[i]
      const dot = c.x * refX + c.z * refZ
      if (dot > bestDot) {
        bestDot = dot
        bestFwd = c
      }
    }

    // Three.js rotation.y 将局部 +Z (0,0,1) 映到 (sin(yaw), 0, cos(yaw))
    yaw = Math.atan2(bestFwd.x, bestFwd.z)
    const cosY = Math.cos(yaw)
    const sinY = Math.sin(yaw)

    // 局部 +X = (cosY, -sinY), 局部 +Z = (sinY, cosY)
    let minLX = Infinity
    let maxLX = -Infinity
    let minLZ = Infinity
    let maxLZ = -Infinity
    for (let i = 0; i < polygon.ring.length; i++) {
      const dx = polygon.ring[i].x - center.x
      const dz = polygon.ring[i].z - center.z
      const lx = dx * cosY - dz * sinY
      const lz = dx * sinY + dz * cosY
      if (lx < minLX) minLX = lx
      if (lx > maxLX) maxLX = lx
      if (lz < minLZ) minLZ = lz
      if (lz > maxLZ) maxLZ = lz
    }
    width = Math.max(1, maxLX - minLX)
    depth = Math.max(1, maxLZ - minLZ)
  }

  const floors = building ? building.floors : 0
  const height = building ? building.floors * getFloorHeight(building.style) : 0

  return {
    id,
    anchor,
    building,
    polygon,
    center,
    width,
    depth,
    yaw,
    baseY,
    minGroundY,
    floors,
    height,
  }
}
