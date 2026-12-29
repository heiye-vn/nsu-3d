import earcut from 'earcut'
import * as THREE from 'three'
import type { CampusData, PolygonFeature, RoadFeature } from '../core/campus-schema.ts'
import { createBuildContext } from '../core/build-context.ts'
import type { CollisionWorld } from '../core/collision.ts'
import type { Point2D } from '../core/geo.ts'
import type { TerrainSampler } from '../core/terrain.ts'

const DUPLICATE_EPS = 1e-4
const NORMAL_SAMPLE_EPS = 1.0

// 分层高程偏移（米）+ polygonOffset，彻底避免与地形及要素之间 Z-fighting
const GREEN_Y_BIAS = 0.04
const WATER_Y_BIAS = 0.06
const PLAZA_Y_BIAS = 0.09
const INFIELD_GREEN_Y_BIAS = 0.12
const ROAD_Y_BIAS = 0.15

const WATER_COLLIDER_PAD_BELOW = 2.0
const WATER_COLLIDER_PAD_ABOVE = 4.0

const BANK_SAMPLE_STEP = 5.0
const BANK_INNER_OFFSET = 0.22
const BANK_OUTER_TOP_OFFSET = 0.62
const BANK_OUTER_BOT_OFFSET = 0.7
const BANK_HEIGHT_ABOVE_WATER = 0.24
const BANK_INNER_DEPTH = 0.55
const BANK_OUTER_DEPTH = 0.45
const BANK_MAX_MITER = 2.0

interface DrapeOptions {
  yBias: number
  maxEdge: number
  maxDepth: number
  elevErrorTol: number
}

function sanitizeOpenRing(ring: Point2D[]): Point2D[] {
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

function computeTerrainNormal(
  terrain: TerrainSampler,
  x: number,
  z: number,
): [number, number, number] {
  const hL = terrain.heightAt(x - NORMAL_SAMPLE_EPS, z)
  const hR = terrain.heightAt(x + NORMAL_SAMPLE_EPS, z)
  const hU = terrain.heightAt(x, z - NORMAL_SAMPLE_EPS)
  const hD = terrain.heightAt(x, z + NORMAL_SAMPLE_EPS)
  const dhdx = (hR - hL) / (2 * NORMAL_SAMPLE_EPS)
  const dhdz = (hD - hU) / (2 * NORMAL_SAMPLE_EPS)
  const nx = -dhdx
  const ny = 1
  const nz = -dhdz
  const len = Math.hypot(nx, ny, nz) || 1
  return [nx / len, ny / len, nz / len]
}

function pushUpwardTriangle(
  positions: number[],
  normals: number[],
  uvs: number[],
  terrain: TerrainSampler,
  yBias: number,
  a: Point2D,
  b: Point2D,
  c: Point2D,
  minX: number,
  minZ: number,
  uvScale: number,
): void {
  // 在 +Y 朝上的 XZ 平面，(b - a) × (c - a) 的 Y 分量 > 0 时朝上
  const crossY = (b.z - a.z) * (c.x - a.x) - (b.x - a.x) * (c.z - a.z)
  const p1 = crossY >= 0 ? b : c
  const p2 = crossY >= 0 ? c : b
  const pts = [a, p1, p2]
  for (let i = 0; i < 3; i++) {
    const p = pts[i]
    const y = terrain.heightAt(p.x, p.z) + yBias
    const n = computeTerrainNormal(terrain, p.x, p.z)
    positions.push(p.x, y, p.z)
    normals.push(n[0], n[1], n[2])
    uvs.push((p.x - minX) * uvScale, (p.z - minZ) * uvScale)
  }
}

function subdivideAndEmit(
  positions: number[],
  normals: number[],
  uvs: number[],
  terrain: TerrainSampler,
  opts: DrapeOptions,
  a: Point2D,
  b: Point2D,
  c: Point2D,
  depth: number,
  minX: number,
  minZ: number,
  uvScale: number,
): void {
  if (depth < opts.maxDepth) {
    const abLen = Math.hypot(b.x - a.x, b.z - a.z)
    const bcLen = Math.hypot(c.x - b.x, c.z - b.z)
    const caLen = Math.hypot(a.x - c.x, a.z - c.z)
    const maxLen = Math.max(abLen, bcLen, caLen)

    if (maxLen > opts.maxEdge) {
      const mAB = { x: (a.x + b.x) * 0.5, z: (a.z + b.z) * 0.5 }
      const mBC = { x: (b.x + c.x) * 0.5, z: (b.z + c.z) * 0.5 }
      const mCA = { x: (c.x + a.x) * 0.5, z: (c.z + a.z) * 0.5 }
      const ya = terrain.heightAt(a.x, a.z)
      const yb = terrain.heightAt(b.x, b.z)
      const yc = terrain.heightAt(c.x, c.z)
      const errAB = Math.abs(terrain.heightAt(mAB.x, mAB.z) - (ya + yb) * 0.5)
      const errBC = Math.abs(terrain.heightAt(mBC.x, mBC.z) - (yb + yc) * 0.5)
      const errCA = Math.abs(terrain.heightAt(mCA.x, mCA.z) - (yc + ya) * 0.5)
      const maxErr = Math.max(errAB, errBC, errCA)

      // 仅当三角形跨越起伏地形或尺寸过大时继续细分，兼顾平坝低面数与坡地贴合
      if (maxErr > opts.elevErrorTol || maxLen > opts.maxEdge * 2.5) {
        const nextDepth = depth + 1
        subdivideAndEmit(positions, normals, uvs, terrain, opts, a, mAB, mCA, nextDepth, minX, minZ, uvScale)
        subdivideAndEmit(positions, normals, uvs, terrain, opts, mAB, b, mBC, nextDepth, minX, minZ, uvScale)
        subdivideAndEmit(positions, normals, uvs, terrain, opts, mCA, mBC, c, nextDepth, minX, minZ, uvScale)
        subdivideAndEmit(positions, normals, uvs, terrain, opts, mAB, mBC, mCA, nextDepth, minX, minZ, uvScale)
        return
      }
    }
  }

  pushUpwardTriangle(positions, normals, uvs, terrain, opts.yBias, a, b, c, minX, minZ, uvScale)
}

function buildDrapedPolygonGeometry(
  ring: Point2D[],
  terrain: TerrainSampler,
  opts: DrapeOptions,
  uvScale = 0.05,
): THREE.BufferGeometry | null {
  const clean = sanitizeOpenRing(ring)
  if (clean.length < 3) return null

  let minX = Infinity
  let minZ = Infinity
  const flat: number[] = new Array(clean.length * 2)
  for (let i = 0; i < clean.length; i++) {
    const p = clean[i]
    if (p.x < minX) minX = p.x
    if (p.z < minZ) minZ = p.z
    flat[i * 2] = p.x
    flat[i * 2 + 1] = p.z
  }

  const tris = earcut(flat, null, 2)
  if (tris.length === 0) return null

  const positions: number[] = []
  const normals: number[] = []
  const uvs: number[] = []
  for (let i = 0; i < tris.length; i += 3) {
    subdivideAndEmit(
      positions,
      normals,
      uvs,
      terrain,
      opts,
      clean[tris[i]],
      clean[tris[i + 1]],
      clean[tris[i + 2]],
      0,
      minX,
      minZ,
      uvScale,
    )
  }

  const geom = new THREE.BufferGeometry()
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3))
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  return geom
}

function resamplePolyline(points: Point2D[], maxStep: number): Point2D[] {
  const cleaned: Point2D[] = []
  for (let i = 0; i < points.length; i++) {
    const p = points[i]
    if (!Number.isFinite(p.x) || !Number.isFinite(p.z)) continue
    const prev = cleaned[cleaned.length - 1]
    if (!prev || Math.hypot(p.x - prev.x, p.z - prev.z) > DUPLICATE_EPS) {
      cleaned.push({ x: p.x, z: p.z })
    }
  }
  if (cleaned.length < 2) return cleaned

  const out: Point2D[] = [cleaned[0]]
  for (let i = 1; i < cleaned.length; i++) {
    const a = cleaned[i - 1]
    const b = cleaned[i]
    const len = Math.hypot(b.x - a.x, b.z - a.z)
    const segs = Math.max(1, Math.ceil(len / maxStep))
    for (let s = 1; s <= segs; s++) {
      const t = s / segs
      out.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t })
    }
  }
  return out
}

function buildDrapedRoadGeometry(
  road: RoadFeature,
  terrain: TerrainSampler,
  sampleStep: number,
): THREE.BufferGeometry | null {
  const pts = resamplePolyline(road.points, sampleStep)
  if (pts.length < 2) return null

  const halfW = Math.max(0.5, road.width * 0.5)
  const leftPts: Point2D[] = new Array(pts.length)
  const rightPts: Point2D[] = new Array(pts.length)
  const cumLen: number[] = new Array(pts.length)
  cumLen[0] = 0

  for (let i = 1; i < pts.length; i++) {
    cumLen[i] = cumLen[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z)
  }

  for (let i = 0; i < pts.length; i++) {
    const prev = pts[Math.max(0, i - 1)]
    const next = pts[Math.min(pts.length - 1, i + 1)]
    let tx = next.x - prev.x
    let tz = next.z - prev.z
    const tLen = Math.hypot(tx, tz)
    if (tLen <= 1e-6) {
      tx = 1
      tz = 0
    } else {
      tx /= tLen
      tz /= tLen
    }
    let nx = -tz
    let nz = tx
    let scale = halfW

    if (i > 0 && i < pts.length - 1) {
      const sx = pts[i + 1].x - pts[i].x
      const sz = pts[i + 1].z - pts[i].z
      const sLen = Math.hypot(sx, sz)
      if (sLen > 1e-6) {
        const snx = -sz / sLen
        const snz = sx / sLen
        // 限制转角斜接长度，避免急弯或环岛节点产生尖刺
        const dot = Math.max(0.45, Math.abs(nx * snx + nz * snz))
        scale = Math.min(halfW * 2, halfW / dot)
      }
    }

    leftPts[i] = { x: pts[i].x - nx * scale, z: pts[i].z - nz * scale }
    rightPts[i] = { x: pts[i].x + nx * scale, z: pts[i].z + nz * scale }
  }

  const positions: number[] = []
  const normals: number[] = []
  const uvs: number[] = []
  const invW = 1 / Math.max(1, road.width)

  for (let i = 0; i < pts.length - 1; i++) {
    const l0 = leftPts[i]
    const r0 = rightPts[i]
    const l1 = leftPts[i + 1]
    const r1 = rightPts[i + 1]
    const u0 = cumLen[i] * invW
    const u1 = cumLen[i + 1] * invW

    const emitTri = (
      pA: Point2D,
      uvA: [number, number],
      pB: Point2D,
      uvB: [number, number],
      pC: Point2D,
      uvC: [number, number],
    ) => {
      const crossY = (pB.z - pA.z) * (pC.x - pA.x) - (pB.x - pA.x) * (pC.z - pA.z)
      const verts: [Point2D, [number, number]][] =
        crossY >= 0
          ? [
              [pA, uvA],
              [pB, uvB],
              [pC, uvC],
            ]
          : [
              [pA, uvA],
              [pC, uvC],
              [pB, uvB],
            ]
      for (let k = 0; k < 3; k++) {
        const [p, uv] = verts[k]
        const y = terrain.heightAt(p.x, p.z) + ROAD_Y_BIAS
        const n = computeTerrainNormal(terrain, p.x, p.z)
        positions.push(p.x, y, p.z)
        normals.push(n[0], n[1], n[2])
        uvs.push(uv[0], uv[1])
      }
    }

    emitTri(l0, [u0, 0], r0, [u0, 1], r1, [u1, 1])
    emitTri(l0, [u0, 0], r1, [u1, 1], l1, [u1, 0])
  }

  const geom = new THREE.BufferGeometry()
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3))
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  return geom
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

function resampleClosedRing(ring: Point2D[], maxStep: number): Point2D[] {
  const out: Point2D[] = []
  const n = ring.length
  for (let i = 0; i < n; i++) {
    const a = ring[i]
    const b = ring[(i + 1) % n]
    const len = Math.hypot(b.x - a.x, b.z - a.z)
    const segs = Math.max(1, Math.ceil(len / maxStep))
    for (let s = 0; s < segs; s++) {
      const t = s / segs
      out.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t })
    }
  }
  return out
}

function buildWaterBankGeometry(
  ring: Point2D[],
  terrain: TerrainSampler,
): THREE.BufferGeometry | null {
  const clean = sanitizeOpenRing(ring)
  if (clean.length < 3) return null

  const area = signedAreaXZ(clean)
  if (Math.abs(area) < 1e-4) return null
  // 在 +Y 朝上的 XZ 平面，俯视 CCW（area < 0）时边 (dx, dz) 外法线为 (-dz, dx)
  const outSign = area < 0 ? 1 : -1

  const pts = resampleClosedRing(clean, BANK_SAMPLE_STEP)
  const n = pts.length
  if (n < 3) return null

  const miterX: number[] = new Array(n)
  const miterZ: number[] = new Array(n)
  for (let i = 0; i < n; i++) {
    const prev = pts[(i - 1 + n) % n]
    const cur = pts[i]
    const next = pts[(i + 1) % n]

    const e0x = cur.x - prev.x
    const e0z = cur.z - prev.z
    const l0 = Math.hypot(e0x, e0z) || 1
    const n0x = (-e0z * outSign) / l0
    const n0z = (e0x * outSign) / l0

    const e1x = next.x - cur.x
    const e1z = next.z - cur.z
    const l1 = Math.hypot(e1x, e1z) || 1
    const n1x = (-e1z * outSign) / l1
    const n1z = (e1x * outSign) / l1

    let bx = n0x + n1x
    let bz = n0z + n1z
    const bLen = Math.hypot(bx, bz)
    if (bLen < 1e-4) {
      miterX[i] = n1x
      miterZ[i] = n1z
    } else {
      bx /= bLen
      bz /= bLen
      const denom = bx * n1x + bz * n1z
      const scale = denom > 1e-3 ? Math.min(BANK_MAX_MITER, 1 / denom) : 1
      miterX[i] = bx * scale
      miterZ[i] = bz * scale
    }
  }

  type Vec3 = [number, number, number]
  const stations: [Vec3, Vec3, Vec3, Vec3][] = new Array(n)
  for (let i = 0; i < n; i++) {
    const p = pts[i]
    const mx = miterX[i]
    const mz = miterZ[i]
    const waterY = terrain.heightAt(p.x, p.z) + WATER_Y_BIAS

    const ix = p.x - mx * BANK_INNER_OFFSET
    const iz = p.z - mz * BANK_INNER_OFFSET
    const otx = p.x + mx * BANK_OUTER_TOP_OFFSET
    const otz = p.z + mz * BANK_OUTER_TOP_OFFSET
    const obx = p.x + mx * BANK_OUTER_BOT_OFFSET
    const obz = p.z + mz * BANK_OUTER_BOT_OFFSET

    const shoreTopY = terrain.heightAt(otx, otz)
    const shoreBotY = terrain.heightAt(obx, obz)
    const copingTopY = waterY + BANK_HEIGHT_ABOVE_WATER

    stations[i] = [
      [ix, waterY - BANK_INNER_DEPTH, iz],
      [ix, copingTopY, iz],
      [otx, Math.max(copingTopY, shoreTopY + 0.06), otz],
      [obx, Math.min(waterY - 0.25, shoreBotY - BANK_OUTER_DEPTH), obz],
    ]
  }

  const positions: number[] = []
  const normals: number[] = []
  const uvs: number[] = []

  const pushTri = (a: Vec3, b: Vec3, c: Vec3, uvA: [number, number], uvB: [number, number], uvC: [number, number]) => {
    const ux = b[0] - a[0]
    const uy = b[1] - a[1]
    const uz = b[2] - a[2]
    const vx = c[0] - a[0]
    const vy = c[1] - a[1]
    const vz = c[2] - a[2]
    let nx = uy * vz - uz * vy
    let ny = uz * vx - ux * vz
    let nz = ux * vy - uy * vx
    const len = Math.hypot(nx, ny, nz) || 1
    nx /= len
    ny /= len
    nz /= len
    positions.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2])
    normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz)
    uvs.push(uvA[0], uvA[1], uvB[0], uvB[1], uvC[0], uvC[1])
  }

  const pushQuad = (a0: Vec3, a1: Vec3, b1: Vec3, b0: Vec3, u0: number, u1: number, vLen: number) => {
    if (outSign > 0) {
      pushTri(a0, b1, b0, [u0, 0], [u1, vLen], [u1, 0])
      pushTri(a0, a1, b1, [u0, 0], [u0, vLen], [u1, vLen])
    } else {
      pushTri(a0, b0, b1, [u0, 0], [u1, 0], [u1, vLen])
      pushTri(a0, b1, a1, [u0, 0], [u1, vLen], [u0, vLen])
    }
  }

  let perimeter = 0
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n
    const segLen = Math.hypot(pts[j].x - pts[i].x, pts[j].z - pts[i].z)
    const u0 = perimeter * 0.25
    const u1 = (perimeter + segLen) * 0.25
    perimeter += segLen

    const s0 = stations[i]
    const s1 = stations[j]
    // 0->1 内立面（朝水）、1->2 青石压顶（朝上）、2->3 外护坡裙边（朝岸外）
    pushQuad(s0[0], s0[1], s1[1], s1[0], u0, u1, 0.35)
    pushQuad(s0[1], s0[2], s1[2], s1[1], u0, u1, 0.45)
    pushQuad(s0[2], s0[3], s1[3], s1[2], u0, u1, 0.4)
  }

  const geom = new THREE.BufferGeometry()
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3))
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  return geom
}

function isGreenInsidePlaza(green: PolygonFeature, plazas: PolygonFeature[]): boolean {
  for (let i = 0; i < plazas.length; i++) {
    if (pointInPolygon(green.center.x, green.center.z, plazas[i].ring)) {
      return true
    }
  }
  return false
}

/**
 * 构建贴地地表层（绿地、广场、道路与水体），静态合批为 5 个 draw call 并向 collision 注册水域禁入区。
 */
export function buildGround(opts: {
  data: CampusData
  terrain: TerrainSampler
  collision: CollisionWorld
  quality: 'high' | 'low'
}): THREE.Group {
  const { data, terrain, collision, quality } = opts
  const ctx = createBuildContext({ name: 'ground', collision })

  const polyCfg =
    quality === 'high'
      ? { maxEdge: 8, maxDepth: 4, elevErrorTol: 0.02 }
      : { maxEdge: 18, maxDepth: 3, elevErrorTol: 0.06 }
  const roadStep = quality === 'high' ? 5 : 10

  const greenMat = new THREE.MeshStandardMaterial({
    color: 0x6f9663,
    roughness: 0.94,
    metalness: 0,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  })
  const waterMat =
    quality === 'high'
      ? new THREE.MeshStandardMaterial({
          color: 0x326e7f,
          roughness: 0.09,
          metalness: 0.45,
          envMapIntensity: 1.35,
          transparent: true,
          opacity: 0.86,
          polygonOffset: true,
          polygonOffsetFactor: -2,
          polygonOffsetUnits: -2,
        })
      : new THREE.MeshStandardMaterial({
          color: 0x3e7487,
          roughness: 0.34,
          metalness: 0.14,
          transparent: false,
          polygonOffset: true,
          polygonOffsetFactor: -2,
          polygonOffsetUnits: -2,
        })
  const waterBankMat =
    quality === 'high'
      ? new THREE.MeshStandardMaterial({
          color: 0x7b8184,
          roughness: 0.88,
          metalness: 0.05,
        })
      : null
  const plazaMat = new THREE.MeshStandardMaterial({
    color: 0xcbc6bc,
    roughness: 0.88,
    metalness: 0.02,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  })
  const infieldGreenMat = new THREE.MeshStandardMaterial({
    color: 0x6f9663,
    roughness: 0.94,
    metalness: 0,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  })
  const roadMat = new THREE.MeshStandardMaterial({
    color: 0x6a6e73,
    roughness: 0.84,
    metalness: 0.04,
    polygonOffset: true,
    polygonOffsetFactor: -5,
    polygonOffsetUnits: -5,
  })

  const layerNames = new Map<THREE.Material, string>([
    [greenMat, 'ground-greens'],
    [waterMat, 'ground-waters'],
    [plazaMat, 'ground-plazas'],
    [infieldGreenMat, 'ground-greens-infield'],
    [roadMat, 'ground-roads'],
  ])
  if (waterBankMat) {
    layerNames.set(waterBankMat, 'ground-water-banks')
  }

  const tempGeometries: THREE.BufferGeometry[] = []

  for (let i = 0; i < data.greens.length; i++) {
    const green = data.greens[i]
    const isInfield = isGreenInsidePlaza(green, data.plazas)
    const yBias = isInfield ? INFIELD_GREEN_Y_BIAS : GREEN_Y_BIAS
    const mat = isInfield ? infieldGreenMat : greenMat
    const geom = buildDrapedPolygonGeometry(green.ring, terrain, { ...polyCfg, yBias })
    if (geom) {
      ctx.mesh(geom, mat)
      tempGeometries.push(geom)
    }
  }

  for (let i = 0; i < data.plazas.length; i++) {
    const plaza = data.plazas[i]
    const geom = buildDrapedPolygonGeometry(plaza.ring, terrain, { ...polyCfg, yBias: PLAZA_Y_BIAS })
    if (geom) {
      ctx.mesh(geom, plazaMat)
      tempGeometries.push(geom)
    }
  }

  for (let i = 0; i < data.waters.length; i++) {
    const water = data.waters[i]
    const geom = buildDrapedPolygonGeometry(water.ring, terrain, { ...polyCfg, yBias: WATER_Y_BIAS })
    if (geom) {
      ctx.mesh(geom, waterMat)
      tempGeometries.push(geom)
    }

    if (waterBankMat) {
      const bankGeom = buildWaterBankGeometry(water.ring, terrain)
      if (bankGeom) {
        ctx.mesh(bankGeom, waterBankMat)
        tempGeometries.push(bankGeom)
      }
    }

    let minY = terrain.heightAt(water.center.x, water.center.z)
    let maxY = minY
    for (let k = 0; k < water.ring.length; k++) {
      const y = terrain.heightAt(water.ring[k].x, water.ring[k].z)
      if (y < minY) minY = y
      if (y > maxY) maxY = y
    }
    ctx.addCollider({
      kind: 'polygon',
      id: water.id,
      ring: water.ring,
      minY: minY - WATER_COLLIDER_PAD_BELOW,
      maxY: maxY + WATER_COLLIDER_PAD_ABOVE,
      isWater: true,
    })
  }

  for (let i = 0; i < data.roads.length; i++) {
    const geom = buildDrapedRoadGeometry(data.roads[i], terrain, roadStep)
    if (geom) {
      ctx.mesh(geom, roadMat)
      tempGeometries.push(geom)
    }
  }

  const group = ctx.finish()
  for (let i = 0; i < tempGeometries.length; i++) {
    tempGeometries[i].dispose()
  }
  for (const child of group.children) {
    if (!(child instanceof THREE.Mesh)) continue
    const mat = child.material as THREE.Material
    const layerName = layerNames.get(mat)
    if (layerName) {
      child.name = layerName
    }
    child.receiveShadow = true
    child.castShadow = false
  }
  return group
}
