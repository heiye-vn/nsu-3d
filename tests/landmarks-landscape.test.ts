import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { buildCampus } from '../src/builders/campus'
import { createBuildContext } from '../src/core/build-context'
import { parseCampusGeoJSON, type CampusData } from '../src/core/campus-schema'
import { CollisionWorld } from '../src/core/collision'
import type { Point2D } from '../src/core/geo'
import { PLAYER_RADIUS } from '../src/core/navigation'
import {
  createTerrainSampler,
  decodeTerrainPng,
  type TerrainEdit,
  type TerrainMeta,
  type TerrainSampler,
} from '../src/core/terrain'
import { lakeCorridorLandmark } from '../src/landmarks/lake-corridor'
import { plazaLandmark } from '../src/landmarks/plaza'
import { sovoLandmark } from '../src/landmarks/sovo'
import {
  computeLandmarkPlacement,
  localToWorldXZ,
  type Landmark,
  type LandmarkPlacement,
} from '../src/landmarks/types'

const DATA_DIR = resolve(process.cwd(), 'data')
const CHINESE_RE = /[\u4e00-\u9fa5]/

async function loadRealCampus(): Promise<{ data: CampusData; terrain: TerrainSampler }> {
  const rawGeo = JSON.parse(readFileSync(resolve(DATA_DIR, 'campus.geojson'), 'utf8'))
  const data = parseCampusGeoJSON(rawGeo)
  const meta = JSON.parse(readFileSync(resolve(DATA_DIR, 'terrain-meta.json'), 'utf8')) as TerrainMeta
  const edits = JSON.parse(readFileSync(resolve(DATA_DIR, 'terrain-edits.json'), 'utf8')) as TerrainEdit[]
  const pngBuf = readFileSync(resolve(DATA_DIR, 'terrain.png'))
  const grid = await decodeTerrainPng(
    pngBuf.buffer.slice(pngBuf.byteOffset, pngBuf.byteOffset + pngBuf.byteLength),
  )
  const terrain = createTerrainSampler(
    grid,
    meta,
    edits,
    data.buildings.map((b) => b.ring),
  )
  return { data, terrain }
}

function buildOneLandmark(opts: {
  lm: Landmark
  data: CampusData
  terrain: TerrainSampler
}): {
  group: THREE.Group
  placement: LandmarkPlacement
  collision: CollisionWorld
  localBox: THREE.Box3
  meshCount: number
} {
  const { lm, data, terrain } = opts
  const placement = computeLandmarkPlacement({ id: lm.id, data, terrain })
  const ctx = createBuildContext({
    name: `landmark-${lm.id}`,
    origin: { x: placement.center.x, y: 0, z: placement.center.z },
    yaw: placement.yaw,
  })
  const disposables: THREE.BufferGeometry[] = []
  lm.build({ ctx, placement, terrain, quality: 'high', disposables })
  const group = ctx.finish()
  for (const geom of disposables) geom.dispose()

  const localBox = new THREE.Box3()
  let meshCount = 0
  group.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return
    meshCount++
    const pos = obj.geometry.getAttribute('position')
    const norm = obj.geometry.getAttribute('normal')
    expect(pos).toBeDefined()
    expect(norm).toBeDefined()
    expect(pos.count).toBeGreaterThan(0)
    expect(norm.count).toBe(pos.count)
    for (let i = 0; i < pos.array.length; i++) {
      expect(Number.isFinite(pos.array[i])).toBe(true)
    }
    for (let i = 0; i < norm.array.length; i++) {
      expect(Number.isFinite(norm.array[i])).toBe(true)
    }
    obj.geometry.computeBoundingBox()
    if (obj.geometry.boundingBox) {
      localBox.union(obj.geometry.boundingBox)
    }
  })

  const collision = new CollisionWorld()
  for (const c of lm.colliders(placement)) {
    collision.add(c)
  }

  return { group, placement, collision, localBox, meshCount }
}

function pointInPolygonXZ(pt: Point2D, ring: Point2D[]): boolean {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i].x
    const zi = ring[i].z
    const xj = ring[j].x
    const zj = ring[j].z
    const hit = zi > pt.z !== zj > pt.z && pt.x < ((xj - xi) * (pt.z - zi)) / (zj - zi) + xi
    if (hit) inside = !inside
  }
  return inside
}

function sampleRoadCorridorPoints(opts: {
  roadPoints: Point2D[]
  clipRing: Point2D[]
  halfClearance: number
  stepMeters: number
}): Point2D[] {
  const { roadPoints, clipRing, halfClearance, stepMeters } = opts
  const samples: Point2D[] = []
  for (let i = 0; i < roadPoints.length - 1; i++) {
    const a = roadPoints[i]
    const b = roadPoints[i + 1]
    const dx = b.x - a.x
    const dz = b.z - a.z
    const len = Math.hypot(dx, dz)
    if (len < 1e-6) continue
    const ux = dx / len
    const uz = dz / len
    const nx = -uz
    const nz = ux
    const steps = Math.max(1, Math.ceil(len / stepMeters))
    for (let s = 0; s <= steps; s++) {
      const t = s / steps
      const cx = a.x + dx * t
      const cz = a.z + dz * t
      for (const lat of [-halfClearance, 0, halfClearance]) {
        const pt = { x: cx + nx * lat, z: cz + nz * lat }
        if (pointInPolygonXZ(pt, clipRing)) {
          samples.push(pt)
        }
      }
    }
  }
  return samples
}

describe('innovation and landscape landmarks contract (sovo, lake-corridor, plaza)', () => {
  const landmarks: Landmark[] = [sovoLandmark, lakeCorridorLandmark, plazaLandmark]

  it('satisfies Landmark interface with Chinese card copy, >= 2 finite viewpoints above terrain, and no forbidden refs', async () => {
    const { data, terrain } = await loadRealCampus()

    for (const lm of landmarks) {
      expect(lm.card.title.trim().length).toBeGreaterThan(0)
      expect(CHINESE_RE.test(lm.card.title)).toBe(true)
      expect(lm.card.subtitle.trim().length).toBeGreaterThan(0)
      expect(CHINESE_RE.test(lm.card.subtitle)).toBe(true)
      expect(lm.card.tier).toBe('hero')
      expect(lm.card.intro.trim().length).toBeGreaterThan(10)
      expect(CHINESE_RE.test(lm.card.intro)).toBe(true)
      expect(lm.card.highlights.length).toBeGreaterThanOrEqual(2)
      for (const h of lm.card.highlights) {
        expect(h.trim().length).toBeGreaterThan(0)
        expect(CHINESE_RE.test(h)).toBe(true)
      }

      const placement = computeLandmarkPlacement({ id: lm.id, data, terrain })
      const vps = lm.viewpoints(placement)
      expect(vps.length).toBeGreaterThanOrEqual(2)
      const ids = new Set<string>()
      for (const vp of vps) {
        expect(ids.has(vp.id)).toBe(false)
        ids.add(vp.id)
        expect(vp.label.trim().length).toBeGreaterThan(0)
        expect(vp.mode === 'aerial' || vp.mode === 'walk').toBe(true)
        expect(Number.isFinite(vp.target.x)).toBe(true)
        expect(Number.isFinite(vp.target.z)).toBe(true)
        expect(Number.isFinite(vp.yaw)).toBe(true)
        expect(Number.isFinite(vp.pitch)).toBe(true)
        expect(Number.isFinite(vp.radius)).toBe(true)
        expect(vp.radius).toBeGreaterThanOrEqual(0)

        if (vp.mode === 'aerial') {
          expect(vp.pitch).toBeLessThan(0)
          expect(vp.radius).toBeGreaterThan(10)
          const horiz = Math.cos(vp.pitch) * vp.radius
          const camX = vp.target.x - Math.sin(vp.yaw) * horiz
          const camZ = vp.target.z + Math.cos(vp.yaw) * horiz
          const camY = terrain.heightAt(vp.target.x, vp.target.z) - Math.sin(vp.pitch) * vp.radius
          expect(camY).toBeGreaterThan(terrain.heightAt(camX, camZ) + 2)
        } else {
          expect(vp.radius).toBe(0)
        }
      }
    }

    for (const file of ['sovo.ts', 'lake-corridor.ts', 'plaza.ts']) {
      const src = readFileSync(resolve(process.cwd(), 'src/landmarks', file), 'utf8')
      expect(src).not.toContain('refs/')
      expect(src).not.toMatch(/\benum\b/)
    }
  })

  it('builds sovoLandmark matching 4-story footprint with grounded canopy columns and clear landingPoint/road', async () => {
    const { data, terrain } = await loadRealCampus()
    const { placement, collision, localBox, meshCount } = buildOneLandmark({
      lm: sovoLandmark,
      data,
      terrain,
    })

    expect(meshCount).toBeGreaterThan(0)
    expect(meshCount).toBeLessThanOrEqual(4)
    expect(localBox.min.y).toBeLessThanOrEqual(placement.minGroundY - 1.5 + 1e-4)
    // 4 层双创中心 + 屋顶天窗/SOVO 立体标识
    expect(localBox.max.y - placement.baseY).toBeGreaterThanOrEqual(16)
    expect(localBox.max.y - placement.baseY).toBeLessThanOrEqual(24)

    expect(
      collision.isBlocked(placement.center.x, placement.center.z, PLAYER_RADIUS, placement.baseY),
    ).toBe(true)

    const lp = placement.anchor.landingPoint
    expect(
      collision.isBlocked(lp.x, lp.z, PLAYER_RADIUS, terrain.heightAt(lp.x, lp.z)),
    ).toBe(false)

    // 东侧道路 osm-road-1125226673 在 SOVO 附近畅通
    const road = data.roads.find((r) => r.id === 'osm-road-1125226673')!
    expect(road).toBeDefined()
    for (let i = 0; i < road.points.length - 1; i++) {
      const a = road.points[i]
      const b = road.points[i + 1]
      for (let s = 0; s <= 10; s++) {
        const t = s / 10
        const px = a.x + (b.x - a.x) * t
        const pz = a.z + (b.z - a.z) * t
        if (Math.hypot(px - placement.center.x, pz - placement.center.z) > 85) continue
        expect(
          collision.isBlocked(px, pz, PLAYER_RADIUS, terrain.heightAt(px, pz)),
          `osm-road-1125226673 blocked at (${px.toFixed(1)}, ${pz.toFixed(1)})`,
        ).toBe(false)
      }
    }

    // 尺度贴合 b-sovo 轮廓（含入口雨棚与台阶）
    const spanX = localBox.max.x - localBox.min.x
    const spanZ = localBox.max.z - localBox.min.z
    expect(spanX).toBeGreaterThanOrEqual(placement.width * 0.9)
    expect(spanX).toBeLessThanOrEqual(placement.width + 8)
    expect(spanZ).toBeGreaterThanOrEqual(placement.depth * 0.9)
    expect(spanZ).toBeLessThanOrEqual(placement.depth + 16)

    // 审计雨棚立柱底座实心落在入口平台之上
    const rawCtx = createBuildContext({
      name: 'landmark-sovo-audit',
      origin: { x: placement.center.x, y: 0, z: placement.center.z },
      yaw: placement.yaw,
    })
    const boxes: Array<{ x: number; y: number; z: number; w: number; h: number; d: number }> = []
    const spyCtx = {
      ...rawCtx,
      box: (opts: Parameters<typeof rawCtx.box>[0]) => {
        boxes.push(opts)
        return rawCtx.box(opts)
      },
    }
    const disposables: THREE.BufferGeometry[] = []
    sovoLandmark.build({ ctx: spyCtx, placement, terrain, quality: 'high', disposables })
    rawCtx.finish()
    for (const g of disposables) g.dispose()

    const plinthTopY = placement.baseY + 0.85
    const platform = boxes.find(
      (b) => Math.abs(b.w - 18.8) < 0.1 && Math.abs(b.y + b.h * 0.5 - plinthTopY) < 0.03 && b.z > 34,
    )
    expect(platform, 'expected SOVO entrance terrace platform').toBeDefined()
    const pads = boxes.filter(
      (b) => Math.abs(b.w - 0.46) < 0.02 && Math.abs(b.d - 0.46) < 0.02 && Math.abs(b.h - 0.24) < 0.02 && b.z > 35,
    )
    expect(pads).toHaveLength(2)
    for (const pad of pads) {
      expect(pad.x - pad.w * 0.5).toBeGreaterThanOrEqual(platform!.x - platform!.w * 0.5)
      expect(pad.x + pad.w * 0.5).toBeLessThanOrEqual(platform!.x + platform!.w * 0.5)
      expect(pad.z - pad.d * 0.5).toBeGreaterThanOrEqual(platform!.z - platform!.d * 0.5)
      expect(pad.z + pad.d * 0.5).toBeLessThanOrEqual(platform!.z + platform!.d * 0.5)
      expect(Math.abs(pad.y - pad.h * 0.5 - plinthTopY)).toBeLessThanOrEqual(0.03)
    }

    // 审计入口两侧长椅实心石座深嵌真实坡面（两端与中心零悬空），且椅腿紧贴石座顶面
    for (const sx of [-1, 1] as const) {
      const benchX = sx * 12.4
      const benchZ = 39.2
      const benchLen = 2.4
      const benchPad = boxes.find(
        (b) =>
          Math.abs(b.x - benchX) < 0.05 &&
          Math.abs(b.z - benchZ) < 0.05 &&
          Math.abs(b.w - (benchLen + 0.36)) < 0.05 &&
          Math.abs(b.d - 0.96) < 0.05,
      )
      expect(benchPad, `expected grounded stone plinth under SOVO bench sx=${sx}`).toBeDefined()
      const padBotY = benchPad!.y - benchPad!.h * 0.5
      const padTopY = benchPad!.y + benchPad!.h * 0.5

      const padHalfW = benchPad!.w * 0.5
      const padHalfD = benchPad!.d * 0.5
      for (const pt of [
        { lx: benchX, lz: benchZ },
        { lx: benchX - benchLen * 0.5, lz: benchZ },
        { lx: benchX + benchLen * 0.5, lz: benchZ },
        { lx: benchX - padHalfW, lz: benchZ - padHalfD },
        { lx: benchX + padHalfW, lz: benchZ - padHalfD },
        { lx: benchX - padHalfW, lz: benchZ + padHalfD },
        { lx: benchX + padHalfW, lz: benchZ + padHalfD },
      ]) {
        const w = localToWorldXZ(placement, pt.lx, pt.lz)
        const gy = terrain.heightAt(w.x, w.z)
        expect(padBotY).toBeLessThanOrEqual(gy - 0.5 + 1e-4)
        expect(padTopY).toBeGreaterThanOrEqual(gy)
      }

      const benchLegs = boxes.filter(
        (b) =>
          Math.abs(b.z - benchZ) < 0.05 &&
          Math.abs(b.w - 0.1) < 0.01 &&
          Math.abs(b.h - 0.44) < 0.01 &&
          Math.abs(b.x - benchX) <= benchLen * 0.5,
      )
      expect(benchLegs).toHaveLength(2)
      for (const leg of benchLegs) {
        expect(Math.abs(leg.y - leg.h * 0.5 - padTopY)).toBeLessThanOrEqual(0.01)
      }
    }
  })

  it('builds lakeCorridorLandmark keeping plaza-lake-promenade walkway and landingPoint completely unobstructed', async () => {
    const { data, terrain } = await loadRealCampus()
    const { placement, collision, localBox, meshCount } = buildOneLandmark({
      lm: lakeCorridorLandmark,
      data,
      terrain,
    })

    expect(meshCount).toBeGreaterThan(0)
    expect(meshCount).toBeLessThanOrEqual(4)
    expect(localBox.min.y).toBeLessThanOrEqual(placement.minGroundY - 1.5 + 1e-4)
    expect(localBox.max.y - placement.baseY).toBeGreaterThanOrEqual(7.5)

    // 两侧廊身与观景亭实心部位有准确碰撞体
    for (const pt of [
      localToWorldXZ(placement, -20, 0),
      localToWorldXZ(placement, 10, 0),
      localToWorldXZ(placement, 28.5, 0),
    ]) {
      expect(
        collision.isBlocked(pt.x, pt.z, PLAYER_RADIUS, placement.baseY),
        `corridor/pavilion solid point (${pt.x.toFixed(1)}, ${pt.z.toFixed(1)}) should block`,
      ).toBe(true)
    }

    // 中央开敞轴线（gapBays）可通行，便于游客穿廊而过
    const portalCenter = localToWorldXZ(placement, -6, 0)
    expect(
      collision.isBlocked(portalCenter.x, portalCenter.z, PLAYER_RADIUS, placement.baseY),
    ).toBe(false)

    // landingPoint 与 road-lake-corridor-walk 全段净宽（半宽 2.5m）畅通无阻
    const lp = placement.anchor.landingPoint
    expect(
      collision.isBlocked(lp.x, lp.z, PLAYER_RADIUS, terrain.heightAt(lp.x, lp.z)),
    ).toBe(false)

    const promenade = data.plazas.find((p) => p.id === 'plaza-lake-promenade')!
    const walkRoad = data.roads.find((r) => r.id === 'road-lake-corridor-walk')!
    const samples = sampleRoadCorridorPoints({
      roadPoints: walkRoad.points,
      clipRing: promenade.ring,
      halfClearance: 2.0,
      stepMeters: 1.5,
    })
    expect(samples.length).toBeGreaterThan(20)
    for (const pt of samples) {
      expect(
        collision.isBlocked(pt.x, pt.z, PLAYER_RADIUS, terrain.heightAt(pt.x, pt.z)),
        `road-lake-corridor-walk blocked at (${pt.x.toFixed(2)}, ${pt.z.toFixed(2)})`,
      ).toBe(false)
    }
  })

  it('builds plazaLandmark as an open civic plaza without blocking landingPoint or cross-plaza road axes', async () => {
    const { data, terrain } = await loadRealCampus()
    const { placement, collision, localBox, meshCount } = buildOneLandmark({
      lm: plazaLandmark,
      data,
      terrain,
    })

    expect(meshCount).toBeGreaterThan(0)
    expect(meshCount).toBeLessThanOrEqual(4)
    expect(localBox.min.y).toBeLessThanOrEqual(placement.minGroundY - 1.5 + 1e-4)
    // 中央几何雕塑应形成醒目但克制的广场视觉中心
    expect(localBox.max.y - placement.baseY).toBeGreaterThanOrEqual(6.5)
    expect(localBox.max.y - placement.baseY).toBeLessThanOrEqual(12.0)

    const lp = placement.anchor.landingPoint
    expect(
      collision.isBlocked(lp.x, lp.z, PLAYER_RADIUS, terrain.heightAt(lp.x, lp.z)),
    ).toBe(false)

    // 中央雕塑底座与对称抬升石砌树池均应准确阻挡
    const sculptureCenter = localToWorldXZ(placement, 0, -13.2)
    expect(
      collision.isBlocked(sculptureCenter.x, sculptureCenter.z, PLAYER_RADIUS, placement.baseY),
    ).toBe(true)

    for (const planter of [
      { lx: -14.5, lz: -13.2 },
      { lx: 14.5, lz: -13.2 },
      { lx: -28.5, lz: -13.2 },
      { lx: 28.5, lz: -13.2 },
      { lx: -18.0, lz: 16.8 },
      { lx: 18.0, lz: 17.5 },
    ]) {
      const pw = localToWorldXZ(placement, planter.lx, planter.lz)
      expect(
        collision.isBlocked(pw.x, pw.z, PLAYER_RADIUS, placement.baseY),
        `planter at local (${planter.lx}, ${planter.lz}) should block`,
      ).toBe(true)
    }

    // 贯穿 plaza-central 的主轴道路（road-gate-axis，宽 10m）与图书馆东侧步道（road-library-east-walk，宽 5m）完全畅通
    const centralPlaza = data.plazas.find((p) => p.id === 'plaza-central')!
    const gateAxis = data.roads.find((r) => r.id === 'road-gate-axis')!
    const libWalk = data.roads.find((r) => r.id === 'road-library-east-walk')!

    const axisSamples = sampleRoadCorridorPoints({
      roadPoints: gateAxis.points,
      clipRing: centralPlaza.ring,
      halfClearance: 4.0,
      stepMeters: 1.5,
    })
    expect(axisSamples.length).toBeGreaterThan(20)
    for (const pt of axisSamples) {
      expect(
        collision.isBlocked(pt.x, pt.z, PLAYER_RADIUS, terrain.heightAt(pt.x, pt.z)),
        `road-gate-axis blocked inside plaza-central at (${pt.x.toFixed(2)}, ${pt.z.toFixed(2)})`,
      ).toBe(false)
    }

    const libWalkSamples = sampleRoadCorridorPoints({
      roadPoints: libWalk.points,
      clipRing: centralPlaza.ring,
      halfClearance: 1.8,
      stepMeters: 1.5,
    })
    expect(libWalkSamples.length).toBeGreaterThan(10)
    for (const pt of libWalkSamples) {
      expect(
        collision.isBlocked(pt.x, pt.z, PLAYER_RADIUS, terrain.heightAt(pt.x, pt.z)),
        `road-library-east-walk blocked inside plaza-central at (${pt.x.toFixed(2)}, ${pt.z.toFixed(2)})`,
      ).toBe(false)
    }

    // 装饰铺装板顶面高程严格介于 ground-plazas (+0.09) 与 ground-roads (+0.15) 之间，避免 Z-fighting 与覆盖道路
    const rawCtx = createBuildContext({
      name: 'landmark-plaza-audit',
      origin: { x: placement.center.x, y: 0, z: placement.center.z },
      yaw: placement.yaw,
    })
    const boxes: Array<{ y: number; h: number; w: number; d: number }> = []
    const spyCtx = {
      ...rawCtx,
      box: (opts: Parameters<typeof rawCtx.box>[0]) => {
        boxes.push(opts)
        return rawCtx.box(opts)
      },
    }
    const disposables: THREE.BufferGeometry[] = []
    plazaLandmark.build({ ctx: spyCtx, placement, terrain, quality: 'high', disposables })
    rawCtx.finish()
    for (const g of disposables) g.dispose()

    const largeSlabs = boxes.filter((b) => Math.max(b.w, b.d) >= 12 && b.h < 1.0)
    expect(largeSlabs.length).toBeGreaterThan(0)
    for (const slab of largeSlabs) {
      const topY = slab.y + slab.h * 0.5
      expect(topY).toBeGreaterThan(placement.baseY + 0.095)
      expect(topY).toBeLessThan(placement.baseY + 0.148)
    }
  })

  it('integrates all 3 landscape landmarks into buildCampus within draw-call budget and with walkable paths', async () => {
    const { data, terrain } = await loadRealCampus()
    const collision = new CollisionWorld()
    const built = buildCampus({
      data,
      terrain,
      collision,
      quality: 'high',
      landmarks,
    })

    try {
      expect(built.stats.landmarkCount).toBe(3)
      // sovo 与 lake-corridor 替代白模建筑，plaza 属于开放广场地标
      expect(built.stats.buildingCount).toBe(data.buildings.length - 2)
      expect(built.landmarkPlacements.size).toBe(3)
      expect(built.viewpointMap.size).toBe(3)

      for (const lm of landmarks) {
        const group = built.landmarksGroup.getObjectByName(`landmark-${lm.id}`)
        expect(group).toBeDefined()
        let lmMeshes = 0
        group?.traverse((obj) => {
          if (obj instanceof THREE.Mesh) lmMeshes++
        })
        expect(lmMeshes).toBeGreaterThan(0)
        expect(lmMeshes).toBeLessThanOrEqual(4)

        const placement = built.landmarkPlacements.get(lm.id)!
        const lp = placement.anchor.landingPoint
        expect(
          collision.isBlocked(lp.x, lp.z, PLAYER_RADIUS, terrain.heightAt(lp.x, lp.z)),
          `${lm.id} landingPoint blocked in full campus`,
        ).toBe(false)
      }

      // 完整校园碰撞世界中沿 road-lake-corridor-walk 从西向东横穿观景平台
      const lcPlacement = built.landmarkPlacements.get('lake-corridor')!
      let cur = localToWorldXZ(lcPlacement, -38, 13)
      const lcGoal = localToWorldXZ(lcPlacement, 38, 13)
      for (let step = 0; step < 260; step++) {
        const dx = lcGoal.x - cur.x
        const dz = lcGoal.z - cur.z
        const dist = Math.hypot(dx, dz)
        if (dist < 0.4) break
        const move = Math.min(0.4, dist)
        const next = { x: cur.x + (dx / dist) * move, z: cur.z + (dz / dist) * move }
        const res = collision.resolveMove(cur, next, PLAYER_RADIUS, terrain.heightAt(cur.x, cur.z))
        expect(res.blocked, `lake promenade walk blocked at step ${step}`).toBe(false)
        cur = { x: res.x, z: res.z }
      }
      expect(Math.hypot(cur.x - lcGoal.x, cur.z - lcGoal.z)).toBeLessThan(0.5)

      // 完整校园碰撞世界中沿 road-gate-axis 横穿银杏中央广场
      const plazaPlacement = built.landmarkPlacements.get('plaza')!
      let pCur = localToWorldXZ(plazaPlacement, -36, 3)
      const pGoal = localToWorldXZ(plazaPlacement, 36, 5)
      for (let step = 0; step < 260; step++) {
        const dx = pGoal.x - pCur.x
        const dz = pGoal.z - pCur.z
        const dist = Math.hypot(dx, dz)
        if (dist < 0.4) break
        const move = Math.min(0.4, dist)
        const next = { x: pCur.x + (dx / dist) * move, z: pCur.z + (dz / dist) * move }
        const res = collision.resolveMove(pCur, next, PLAYER_RADIUS, terrain.heightAt(pCur.x, pCur.z))
        expect(res.blocked, `plaza main axis walk blocked at step ${step}`).toBe(false)
        pCur = { x: res.x, z: res.z }
      }
      expect(Math.hypot(pCur.x - pGoal.x, pCur.z - pGoal.z)).toBeLessThan(0.5)
    } finally {
      built.dispose()
    }
  })
})
