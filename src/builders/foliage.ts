import * as THREE from 'three'
import type { CampusData, PolygonFeature, RoadFeature } from '../core/campus-schema.ts'
import type { CollisionWorld } from '../core/collision.ts'
import type { Point2D } from '../core/geo.ts'
import type { TerrainSampler } from '../core/terrain.ts'

export interface FoliageResult {
  group: THREE.Group
  treeCount: number
  drawCalls: number
}

type TreeSpecies = 'camphor' | 'ginkgo'

interface TreePlacement {
  x: number
  y: number
  z: number
  species: TreeSpecies
  scaleH: number
  scaleR: number
  yaw: number
  crownColor: number
  trunkColor: number
}

const FOLIAGE_SEED = 20261229
const TERRAIN_MARGIN_M = 8.0
const BUILDING_CLEARANCE_M = 1.8
const ROAD_EXTRA_CLEARANCE_M = 1.1
const WATER_CLEARANCE_M = 1.0
const PLAZA_CLEARANCE_M = 0.8
const LANDMARK_CLEARANCE_M = 3.2
const MAX_TREE_SLOPE = 0.65
const MIN_TREE_SPACING_M = 5.8
const GREEN_GRID_STEP_M = 12.5
const MAX_TREES_PER_GREEN = 20
const HERO_ROAD_TREE_STEP_M = 14.0
const ROAD_TREE_STEP_M = 20.0
const PLAZA_RING_STEP_M = 13.5
const TARGET_HIGH_MAX_TREES = 270

const CAMPHOR_CROWN_PALETTE = [0x355c33, 0x3e6b3c, 0x477743, 0x3b6640, 0x4f7f47] as const
const CAMPHOR_TRUNK_PALETTE = [0x58493b, 0x615141, 0x4f4135] as const

const GINKGO_CROWN_PALETTE = [0xc6b43d, 0xd4be46, 0xb5ab42, 0x9fae44, 0xdcc44f] as const
const GINKGO_TRUNK_PALETTE = [0x6b6052, 0x746858, 0x5f5549] as const

const EXCLUDED_GREENS = new Set<string>(['green-track-infield'])
const SKIP_ROADS = new Set<string>(['road-lake-corridor-walk'])
const GINKGO_AVENUES = new Set<string>(['road-gate-axis', 'osm-road-495968319'])
const BORDERED_PLAZAS = new Set<string>([
  'plaza-central',
  'plaza-gate-apron',
  'plaza-gym-apron',
  'osm-plaza-1125226655',
])

/** 确定性伪随机生成器（mulberry32），保证跨刷新与跨环境树阵完全一致。 */
function createRng(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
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

function signedAreaXZ(ring: Point2D[]): number {
  let sum = 0
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]
    const b = ring[(i + 1) % ring.length]
    sum += a.x * b.z - b.x * a.z
  }
  return sum * 0.5
}

function distToSegment(px: number, pz: number, a: Point2D, b: Point2D): number {
  const dx = b.x - a.x
  const dz = b.z - a.z
  const lenSq = dx * dx + dz * dz
  let t = lenSq > 1e-12 ? ((px - a.x) * dx + (pz - a.z) * dz) / lenSq : 0
  if (t < 0) t = 0
  else if (t > 1) t = 1
  return Math.hypot(px - (a.x + dx * t), pz - (a.z + dz * t))
}

function minDistToPolygonEdge(x: number, z: number, ring: Point2D[]): number {
  let best = Infinity
  for (let i = 0; i < ring.length; i++) {
    const d = distToSegment(x, z, ring[i], ring[(i + 1) % ring.length])
    if (d < best) best = d
  }
  return best
}

function polygonBounds(ring: Point2D[]): { minX: number; maxX: number; minZ: number; maxZ: number } {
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
  return { minX, maxX, minZ, maxZ }
}

/** 合并多个纯几何（position + normal）为单个非索引 BufferGeometry，并立即释放源几何。 */
function mergeSimpleGeometries(sources: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const normalized: THREE.BufferGeometry[] = []
  let totalVerts = 0
  for (let i = 0; i < sources.length; i++) {
    const src = sources[i]
    const g = src.index ? src.toNonIndexed() : src
    if (!g.getAttribute('normal')) {
      g.computeVertexNormals()
    }
    const pos = g.getAttribute('position')
    totalVerts += pos.count
    normalized.push(g)
    if (g !== src) {
      src.dispose()
    }
  }

  const positions = new Float32Array(totalVerts * 3)
  const normals = new Float32Array(totalVerts * 3)
  let offset = 0
  for (let i = 0; i < normalized.length; i++) {
    const g = normalized[i]
    const pos = g.getAttribute('position')
    const norm = g.getAttribute('normal')
    for (let v = 0; v < pos.count; v++) {
      const dst = (offset + v) * 3
      positions[dst] = pos.getX(v)
      positions[dst + 1] = pos.getY(v)
      positions[dst + 2] = pos.getZ(v)
      normals[dst] = norm.getX(v)
      normals[dst + 1] = norm.getY(v)
      normals[dst + 2] = norm.getZ(v)
    }
    offset += pos.count
    g.dispose()
  }

  const merged = new THREE.BufferGeometry()
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3))
  return merged
}

function createCamphorTrunkGeometry(quality: 'high' | 'low'): THREE.BufferGeometry {
  const segs = quality === 'high' ? 7 : 5
  const trunk = new THREE.CylinderGeometry(0.18, 0.34, 4.1, segs, 1)
  // 根部略微下埋 0.35 m，避免缓坡处树干悬空
  trunk.translate(0, 1.7, 0)
  const flare = new THREE.CylinderGeometry(0.32, 0.46, 0.75, segs, 1)
  flare.translate(0, 0.0, 0)
  return mergeSimpleGeometries([trunk, flare])
}

function createCamphorCrownGeometry(quality: 'high' | 'low'): THREE.BufferGeometry {
  const detail = quality === 'high' ? 1 : 0
  const rng = createRng(10007)
  const lobes: { x: number; y: number; z: number; rx: number; ry: number; rz: number }[] = [
    { x: 0, y: 5.5, z: 0, rx: 2.55, ry: 2.05, rz: 2.45 },
    { x: 1.45, y: 4.85, z: 0.65, rx: 1.75, ry: 1.45, rz: 1.65 },
    { x: -1.35, y: 4.95, z: -0.75, rx: 1.85, ry: 1.5, rz: 1.75 },
    { x: 0.25, y: 4.9, z: -1.45, rx: 1.65, ry: 1.38, rz: 1.55 },
  ]
  const parts: THREE.BufferGeometry[] = []
  const count = quality === 'high' ? lobes.length : 3
  for (let i = 0; i < count; i++) {
    const lobe = lobes[i]
    const g = new THREE.IcosahedronGeometry(1, detail)
    const pos = g.getAttribute('position')
    // IcosahedronGeometry 为非索引网格，按量化原始坐标缓存抖动系数以保证共点三角面严格闭合
    const jitterByCorner = new Map<string, number>()
    for (let v = 0; v < pos.count; v++) {
      const vx = pos.getX(v)
      const vy = pos.getY(v)
      const vz = pos.getZ(v)
      const key = `${Math.round(vx * 1e4)},${Math.round(vy * 1e4)},${Math.round(vz * 1e4)}`
      let jitter = jitterByCorner.get(key)
      if (jitter === undefined) {
        jitter = 0.92 + rng() * 0.16
        jitterByCorner.set(key, jitter)
      }
      pos.setXYZ(
        v,
        vx * lobe.rx * jitter + lobe.x,
        vy * lobe.ry * jitter + lobe.y,
        vz * lobe.rz * jitter + lobe.z,
      )
    }
    g.computeVertexNormals()
    parts.push(g)
  }
  return mergeSimpleGeometries(parts)
}

function createGinkgoTrunkGeometry(quality: 'high' | 'low'): THREE.BufferGeometry {
  const segs = quality === 'high' ? 7 : 5
  const trunk = new THREE.CylinderGeometry(0.14, 0.28, 5.2, segs, 1)
  trunk.translate(0, 2.25, 0)
  return mergeSimpleGeometries([trunk])
}

function createGinkgoCrownGeometry(quality: 'high' | 'low'): THREE.BufferGeometry {
  const segs = quality === 'high' ? 8 : 6
  const tiers: { y: number; rBot: number; rTop: number; h: number; yaw: number }[] = [
    { y: 4.85, rBot: 2.15, rTop: 0.95, h: 2.35, yaw: 0.1 },
    { y: 6.45, rBot: 1.68, rTop: 0.62, h: 2.25, yaw: 0.45 },
    { y: 7.95, rBot: 1.12, rTop: 0.12, h: 1.85, yaw: 0.9 },
  ]
  const parts: THREE.BufferGeometry[] = []
  for (let i = 0; i < tiers.length; i++) {
    const t = tiers[i]
    const cone = new THREE.CylinderGeometry(t.rTop, t.rBot, t.h, segs, 1)
    cone.rotateY(t.yaw)
    cone.translate(0, t.y, 0)
    parts.push(cone)
  }
  return mergeSimpleGeometries(parts)
}

function pickGreenSpecies(green: PolygonFeature, rng: () => number): TreeSpecies {
  if (green.id === 'green-north-west' || green.name.includes('银杏')) {
    return rng() < 0.82 ? 'ginkgo' : 'camphor'
  }
  if (green.id === 'green-north-east' || green.name.includes('香樟')) {
    return rng() < 0.82 ? 'camphor' : 'ginkgo'
  }
  if (green.id === 'green-lake-west-garden' || green.id === 'green-lake-east-garden') {
    return rng() < 0.38 ? 'ginkgo' : 'camphor'
  }
  return rng() < 0.25 ? 'ginkgo' : 'camphor'
}

function isPlacementSafe(
  x: number,
  z: number,
  data: CampusData,
  terrain: TerrainSampler,
  placed: TreePlacement[],
  minSpacingSq: number,
): boolean {
  const bounds = terrain.meta
  if (
    x < bounds.minX + TERRAIN_MARGIN_M ||
    x > bounds.maxX - TERRAIN_MARGIN_M ||
    z < bounds.minZ + TERRAIN_MARGIN_M ||
    z > bounds.maxZ - TERRAIN_MARGIN_M
  ) {
    return false
  }
  if (terrain.slopeAt(x, z) > MAX_TREE_SLOPE) {
    return false
  }

  for (let i = 0; i < data.landmarks.length; i++) {
    const lp = data.landmarks[i].landingPoint
    const dx = x - lp.x
    const dz = z - lp.z
    if (dx * dx + dz * dz < LANDMARK_CLEARANCE_M * LANDMARK_CLEARANCE_M) {
      return false
    }
  }

  for (let i = 0; i < data.buildings.length; i++) {
    const ring = data.buildings[i].ring
    if (pointInPolygon(x, z, ring) || minDistToPolygonEdge(x, z, ring) < BUILDING_CLEARANCE_M) {
      return false
    }
  }

  for (let i = 0; i < data.waters.length; i++) {
    const ring = data.waters[i].ring
    if (pointInPolygon(x, z, ring) || minDistToPolygonEdge(x, z, ring) < WATER_CLEARANCE_M) {
      return false
    }
  }

  for (let i = 0; i < data.plazas.length; i++) {
    const plaza = data.plazas[i]
    if (
      pointInPolygon(x, z, plaza.ring) ||
      minDistToPolygonEdge(x, z, plaza.ring) < PLAZA_CLEARANCE_M
    ) {
      return false
    }
  }

  for (let i = 0; i < data.greens.length; i++) {
    const g = data.greens[i]
    if (EXCLUDED_GREENS.has(g.id) && pointInPolygon(x, z, g.ring)) {
      return false
    }
  }

  for (let i = 0; i < data.roads.length; i++) {
    const r = data.roads[i]
    const minClear = r.width * 0.5 + ROAD_EXTRA_CLEARANCE_M
    for (let s = 0; s < r.points.length - 1; s++) {
      if (distToSegment(x, z, r.points[s], r.points[s + 1]) < minClear) {
        return false
      }
    }
  }

  for (let i = 0; i < placed.length; i++) {
    const dx = x - placed[i].x
    const dz = z - placed[i].z
    if (dx * dx + dz * dz < minSpacingSq) {
      return false
    }
  }

  return true
}

function makePlacement(
  x: number,
  z: number,
  species: TreeSpecies,
  terrain: TerrainSampler,
  rng: () => number,
): TreePlacement {
  const crownPalette = species === 'ginkgo' ? GINKGO_CROWN_PALETTE : CAMPHOR_CROWN_PALETTE
  const trunkPalette = species === 'ginkgo' ? GINKGO_TRUNK_PALETTE : CAMPHOR_TRUNK_PALETTE
  const scaleH = species === 'ginkgo' ? 0.9 + rng() * 0.36 : 0.86 + rng() * 0.42
  const scaleR = 0.84 + rng() * 0.34
  return {
    x,
    y: terrain.heightAt(x, z),
    z,
    species,
    scaleH,
    scaleR,
    yaw: rng() * Math.PI * 2,
    crownColor: crownPalette[Math.floor(rng() * crownPalette.length)],
    trunkColor: trunkPalette[Math.floor(rng() * trunkPalette.length)],
  }
}

function placeRoadVerges(
  road: RoadFeature,
  roadIndex: number,
  step: number,
  isGinkgoAvenue: boolean,
  rng: () => number,
  tryPlace: (x: number, z: number, species: TreeSpecies) => boolean,
): void {
  const offset = road.width * 0.5 + 2.4
  for (let s = 0; s < road.points.length - 1; s++) {
    const a = road.points[s]
    const b = road.points[s + 1]
    const dx = b.x - a.x
    const dz = b.z - a.z
    const len = Math.hypot(dx, dz)
    if (len < step * 0.65) continue
    const nx = -dz / len
    const nz = dx / len
    const count = Math.max(1, Math.floor(len / step))
    for (let k = 0; k < count; k++) {
      const t = (k + 0.5) / count
      const bx = a.x + dx * t
      const bz = a.z + dz * t
      const species: TreeSpecies = isGinkgoAvenue
        ? 'ginkgo'
        : (roadIndex + k) % 3 === 0
          ? 'ginkgo'
          : 'camphor'
      const jitterA = (rng() - 0.5) * 0.8
      const jitterB = (rng() - 0.5) * 0.8
      tryPlace(bx + nx * (offset + jitterA), bz + nz * (offset + jitterB), species)
      tryPlace(bx - nx * (offset + jitterB), bz - nz * (offset + jitterA), species)
    }
  }
}

function generateHighPlacements(data: CampusData, terrain: TerrainSampler): TreePlacement[] {
  const rng = createRng(FOLIAGE_SEED)
  const placed: TreePlacement[] = []
  const minSpacingSq = MIN_TREE_SPACING_M * MIN_TREE_SPACING_M

  const tryPlace = (x: number, z: number, species: TreeSpecies): boolean => {
    if (placed.length >= TARGET_HIGH_MAX_TREES) return false
    if (!isPlacementSafe(x, z, data, terrain, placed, minSpacingSq)) return false
    placed.push(makePlacement(x, z, species, terrain, rng))
    return true
  }

  // 1. 优先布置迎宾银杏大道与银杏中央广场外缘，奠定校园中轴视觉骨架
  for (let i = 0; i < data.roads.length; i++) {
    const road = data.roads[i]
    if (!GINKGO_AVENUES.has(road.id)) continue
    placeRoadVerges(road, i, HERO_ROAD_TREE_STEP_M, true, rng, tryPlace)
  }

  for (let i = 0; i < data.plazas.length; i++) {
    const plaza = data.plazas[i]
    if (plaza.id !== 'plaza-central' && plaza.id !== 'plaza-gate-apron') continue
    const area = signedAreaXZ(plaza.ring)
    const outSign = area < 0 ? 1 : -1
    const ring = plaza.ring
    for (let e = 0; e < ring.length; e++) {
      const a = ring[e]
      const b = ring[(e + 1) % ring.length]
      const dx = b.x - a.x
      const dz = b.z - a.z
      const len = Math.hypot(dx, dz)
      if (len < PLAZA_RING_STEP_M * 0.6) continue
      const nx = (-dz * outSign) / len
      const nz = (dx * outSign) / len
      const count = Math.max(1, Math.floor(len / PLAZA_RING_STEP_M))
      for (let k = 0; k < count; k++) {
        const t = (k + 0.5) / count
        const offset = 2.8 + rng() * 0.8
        const px = a.x + dx * t + nx * offset
        const pz = a.z + dz * t + nz * offset
        const species: TreeSpecies =
          plaza.id === 'plaza-central' ? 'ginkgo' : rng() < 0.5 ? 'ginkgo' : 'camphor'
        tryPlace(px, pz, species)
      }
    }
  }

  // 2. 校园绿地与湖畔花园林冠填充（单块限额防止大绿带抢占全部预算，严格跳过足球场草坪）
  for (let i = 0; i < data.greens.length; i++) {
    const green = data.greens[i]
    if (EXCLUDED_GREENS.has(green.id)) continue
    const bb = polygonBounds(green.ring)
    let addedInGreen = 0
    for (let z = bb.minZ + 3; z <= bb.maxZ - 3 && addedInGreen < MAX_TREES_PER_GREEN; z += GREEN_GRID_STEP_M) {
      for (let x = bb.minX + 3; x <= bb.maxX - 3 && addedInGreen < MAX_TREES_PER_GREEN; x += GREEN_GRID_STEP_M) {
        const jx = x + (rng() - 0.5) * 4.8
        const jz = z + (rng() - 0.5) * 4.8
        if (!pointInPolygon(jx, jz, green.ring)) continue
        if (tryPlace(jx, jz, pickGreenSpecies(green, rng))) {
          addedInGreen++
        }
      }
    }
  }

  // 3. 其余广场外缘与主干道两侧行道树补齐剩余名额
  for (let i = 0; i < data.plazas.length; i++) {
    const plaza = data.plazas[i]
    if (!BORDERED_PLAZAS.has(plaza.id) || plaza.id === 'plaza-central' || plaza.id === 'plaza-gate-apron') continue
    const area = signedAreaXZ(plaza.ring)
    const outSign = area < 0 ? 1 : -1
    const ring = plaza.ring
    for (let e = 0; e < ring.length; e++) {
      const a = ring[e]
      const b = ring[(e + 1) % ring.length]
      const dx = b.x - a.x
      const dz = b.z - a.z
      const len = Math.hypot(dx, dz)
      if (len < PLAZA_RING_STEP_M * 0.6) continue
      const nx = (-dz * outSign) / len
      const nz = (dx * outSign) / len
      const count = Math.max(1, Math.floor(len / PLAZA_RING_STEP_M))
      for (let k = 0; k < count; k++) {
        const t = (k + 0.5) / count
        const offset = 2.8 + rng() * 0.8
        tryPlace(a.x + dx * t + nx * offset, a.z + dz * t + nz * offset, rng() < 0.3 ? 'ginkgo' : 'camphor')
      }
    }
  }

  for (let i = 0; i < data.roads.length; i++) {
    const road = data.roads[i]
    if (SKIP_ROADS.has(road.id) || GINKGO_AVENUES.has(road.id)) continue
    placeRoadVerges(road, i, ROAD_TREE_STEP_M, false, rng, tryPlace)
  }

  return placed
}

function buildSpeciesMeshes(
  namePrefix: string,
  items: TreePlacement[],
  trunkGeo: THREE.BufferGeometry,
  crownGeo: THREE.BufferGeometry,
  quality: 'high' | 'low',
): THREE.InstancedMesh[] {
  if (items.length === 0) {
    trunkGeo.dispose()
    crownGeo.dispose()
    return []
  }

  const trunkMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.94,
    metalness: 0.0,
  })
  const crownMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.86,
    metalness: 0.0,
  })

  const trunkMesh = new THREE.InstancedMesh(trunkGeo, trunkMat, items.length)
  trunkMesh.name = `${namePrefix}-trunk`
  trunkMesh.castShadow = quality === 'high'
  trunkMesh.receiveShadow = true

  const crownMesh = new THREE.InstancedMesh(crownGeo, crownMat, items.length)
  crownMesh.name = `${namePrefix}-crown`
  crownMesh.castShadow = quality === 'high'
  crownMesh.receiveShadow = true

  const dummy = new THREE.Object3D()
  const color = new THREE.Color()

  for (let i = 0; i < items.length; i++) {
    const t = items[i]
    dummy.position.set(t.x, t.y, t.z)
    dummy.rotation.set(0, t.yaw, 0)
    dummy.scale.set(t.scaleR, t.scaleH, t.scaleR)
    dummy.updateMatrix()
    trunkMesh.setMatrixAt(i, dummy.matrix)
    crownMesh.setMatrixAt(i, dummy.matrix)

    color.setHex(t.trunkColor)
    trunkMesh.setColorAt(i, color)
    color.setHex(t.crownColor)
    crownMesh.setColorAt(i, color)
  }

  trunkMesh.instanceMatrix.needsUpdate = true
  crownMesh.instanceMatrix.needsUpdate = true
  if (trunkMesh.instanceColor) trunkMesh.instanceColor.needsUpdate = true
  if (crownMesh.instanceColor) crownMesh.instanceColor.needsUpdate = true
  trunkMesh.computeBoundingSphere()
  crownMesh.computeBoundingSphere()

  return [trunkMesh, crownMesh]
}

/**
 * 构建基于 InstancedMesh 的确定性校园林荫树阵（香樟常绿乔木 + 银杏树）。
 * 严格避开建筑轮廓、道路带、水体、广场及 11 个地标落地锚点，且不注册阻挡碰撞体以保证路网畅通。
 */
export function buildCampusFoliage(opts: {
  data: CampusData
  terrain: TerrainSampler
  collision: CollisionWorld
  quality: 'high' | 'low'
}): FoliageResult {
  const { data, terrain, quality } = opts
  const group = new THREE.Group()
  group.name = 'foliage'

  const highList = generateHighPlacements(data, terrain)
  // 低画质稳定抽取约一半树位，兼顾移动端性能与林荫骨架分布
  const placements =
    quality === 'high' ? highList : highList.filter((_item, idx) => idx % 2 === 0)

  const camphors: TreePlacement[] = []
  const ginkgos: TreePlacement[] = []
  for (let i = 0; i < placements.length; i++) {
    if (placements[i].species === 'ginkgo') ginkgos.push(placements[i])
    else camphors.push(placements[i])
  }

  const meshes: THREE.InstancedMesh[] = [
    ...buildSpeciesMeshes(
      'foliage-camphor',
      camphors,
      createCamphorTrunkGeometry(quality),
      createCamphorCrownGeometry(quality),
      quality,
    ),
    ...buildSpeciesMeshes(
      'foliage-ginkgo',
      ginkgos,
      createGinkgoTrunkGeometry(quality),
      createGinkgoCrownGeometry(quality),
      quality,
    ),
  ]

  for (let i = 0; i < meshes.length; i++) {
    group.add(meshes[i])
  }

  return {
    group,
    treeCount: placements.length,
    drawCalls: meshes.length,
  }
}
