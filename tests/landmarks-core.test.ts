import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { buildCampus } from '../src/builders/campus'
import { createBuildContext } from '../src/core/build-context'
import { parseCampusGeoJSON, type CampusData } from '../src/core/campus-schema'
import { CollisionWorld } from '../src/core/collision'
import { PLAYER_RADIUS } from '../src/core/navigation'
import {
  createTerrainSampler,
  decodeTerrainPng,
  type TerrainEdit,
  type TerrainMeta,
  type TerrainSampler,
} from '../src/core/terrain'
import { gateLandmark } from '../src/landmarks/gate'
import { libraryLandmark } from '../src/landmarks/library'
import { teachingLandmark } from '../src/landmarks/teaching'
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

function buildOneLandmark(
  lm: Landmark,
  data: CampusData,
  terrain: TerrainSampler,
): {
  group: THREE.Group
  placement: LandmarkPlacement
  collision: CollisionWorld
  localBox: THREE.Box3
  meshCount: number
} {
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

describe('core landmarks contract (gate, library, teaching)', () => {
  const coreLandmarks: Landmark[] = [gateLandmark, libraryLandmark, teachingLandmark]

  it('satisfies Landmark interface with Chinese card copy, >= 2 finite viewpoints above terrain, and no forbidden refs', async () => {
    const { data, terrain } = await loadRealCampus()

    for (const lm of coreLandmarks) {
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

    for (const file of ['gate.ts', 'library.ts', 'teaching.ts']) {
      const src = readFileSync(resolve(process.cwd(), 'src/landmarks', file), 'utf8')
      expect(src).not.toContain('refs/')
      expect(src).not.toMatch(/\benum\b/)
    }
  })

  it('builds gateLandmark with open central passage (>= 7m), flanking colliders only, and deep slope-safe foundation', async () => {
    const { data, terrain } = await loadRealCampus()
    const { placement, collision, localBox, meshCount } = buildOneLandmark(
      gateLandmark,
      data,
      terrain,
    )

    expect(meshCount).toBeLessThanOrEqual(4)
    expect(localBox.min.y).toBeLessThanOrEqual(placement.minGroundY - 1.5 + 1e-4)
    expect(localBox.max.y - placement.baseY).toBeGreaterThanOrEqual(8.0)

    const colliders = gateLandmark.colliders(placement)
    expect(colliders.length).toBeGreaterThanOrEqual(2)
    expect(colliders.every((c) => c.kind === 'obb')).toBe(true)

    // 左右门柱/岗亭区域必须注册阻挡
    for (const lx of [-6.8, 6.8]) {
      const pierWorld = localToWorldXZ(placement, lx, 0)
      expect(
        collision.isBlocked(pierWorld.x, pierWorld.z, PLAYER_RADIUS, placement.baseY),
        `gate pier at lx=${lx} should block`,
      ).toBe(true)
    }

    // 中央通道净宽至少 7m（lx in [-3.5, +3.5] 全程无阻挡）
    for (let lz = -16; lz <= 19; lz += 1) {
      for (const lx of [-3.5, -2.0, 0, 2.0, 3.5]) {
        const pt = localToWorldXZ(placement, lx, lz)
        const gy = terrain.heightAt(pt.x, pt.z)
        expect(
          collision.isBlocked(pt.x, pt.z, PLAYER_RADIUS, gy),
          `gate central passage blocked at lx=${lx}, lz=${lz}`,
        ).toBe(false)
      }
    }

    // 真实步行沿中轴从门外北侧穿过大门直达 landingPoint
    let cur = localToWorldXZ(placement, 0, -14)
    const goal = placement.anchor.landingPoint
    for (let step = 0; step < 120; step++) {
      const dx = goal.x - cur.x
      const dz = goal.z - cur.z
      const dist = Math.hypot(dx, dz)
      if (dist < 0.3) break
      const stepLen = Math.min(0.4, dist)
      const next = { x: cur.x + (dx / dist) * stepLen, z: cur.z + (dz / dist) * stepLen }
      const gy = terrain.heightAt(cur.x, cur.z)
      const res = collision.resolveMove(cur, next, PLAYER_RADIUS, gy)
      expect(res.blocked, `step ${step} unexpectedly blocked`).toBe(false)
      cur = { x: res.x, z: res.z }
    }
    expect(Math.hypot(cur.x - goal.x, cur.z - goal.z)).toBeLessThan(0.5)

    // 尺度贴合 18x8 GeoJSON 轮廓（包含门楼翼墙与挑檐）
    const spanX = localBox.max.x - localBox.min.x
    const spanZ = localBox.max.z - localBox.min.z
    expect(spanX).toBeGreaterThanOrEqual(placement.width)
    expect(spanX).toBeLessThanOrEqual(placement.width + 14)
    expect(spanZ).toBeGreaterThanOrEqual(placement.depth * 0.7)
    expect(spanZ).toBeLessThanOrEqual(placement.depth + 8)
  })

  it('builds libraryLandmark matching A11 footprint with unblocked landingPoint and east walkway', async () => {
    const { data, terrain } = await loadRealCampus()
    const { placement, collision, localBox, meshCount } = buildOneLandmark(
      libraryLandmark,
      data,
      terrain,
    )

    expect(meshCount).toBeLessThanOrEqual(4)
    expect(localBox.min.y).toBeLessThanOrEqual(placement.minGroundY - 1.5 + 1e-4)
    // 5 层主体 + 屋顶玻璃采光天窗
    expect(localBox.max.y - placement.baseY).toBeGreaterThanOrEqual(20)
    expect(localBox.max.y - placement.baseY).toBeLessThanOrEqual(30)

    const lp = placement.anchor.landingPoint
    expect(
      collision.isBlocked(lp.x, lp.z, PLAYER_RADIUS, terrain.heightAt(lp.x, lp.z)),
    ).toBe(false)

    // 主体中心必须有碰撞体，东侧步道 road-library-east-walk 必须畅通
    expect(
      collision.isBlocked(placement.center.x, placement.center.z, PLAYER_RADIUS, placement.baseY),
    ).toBe(true)
    const eastWalk = localToWorldXZ(placement, 35, 4)
    expect(
      collision.isBlocked(eastWalk.x, eastWalk.z, PLAYER_RADIUS, terrain.heightAt(eastWalk.x, eastWalk.z)),
    ).toBe(false)

    const spanX = localBox.max.x - localBox.min.x
    const spanZ = localBox.max.z - localBox.min.z
    expect(spanX).toBeGreaterThanOrEqual(placement.width * 0.9)
    expect(spanX).toBeLessThanOrEqual(placement.width + 10)
    expect(spanZ).toBeGreaterThanOrEqual(placement.depth * 0.9)
    expect(spanZ).toBeLessThanOrEqual(placement.depth + 14)
  })

  it('builds teachingLandmark matching A1 footprint with clock tower height and unblocked landingPoint', async () => {
    const { data, terrain } = await loadRealCampus()
    const { placement, collision, localBox, meshCount } = buildOneLandmark(
      teachingLandmark,
      data,
      terrain,
    )

    expect(meshCount).toBeLessThanOrEqual(4)
    expect(localBox.min.y).toBeLessThanOrEqual(placement.minGroundY - 1.5 + 1e-4)
    // 5 层教学楼主体 + 标志性屋顶钟楼
    expect(localBox.max.y - placement.baseY).toBeGreaterThanOrEqual(27)
    expect(localBox.max.y - placement.baseY).toBeLessThanOrEqual(38)

    const lp = placement.anchor.landingPoint
    expect(
      collision.isBlocked(lp.x, lp.z, PLAYER_RADIUS, terrain.heightAt(lp.x, lp.z)),
    ).toBe(false)
    expect(
      collision.isBlocked(placement.center.x, placement.center.z, PLAYER_RADIUS, placement.baseY),
    ).toBe(true)

    const spanX = localBox.max.x - localBox.min.x
    const spanZ = localBox.max.z - localBox.min.z
    expect(spanX).toBeGreaterThanOrEqual(placement.width * 0.9)
    expect(spanX).toBeLessThanOrEqual(placement.width + 10)
    expect(spanZ).toBeGreaterThanOrEqual(placement.depth * 0.9)
    expect(spanZ).toBeLessThanOrEqual(placement.depth + 14)
  })

  it('seats teachingLandmark canopy columns solidly on the entrance platform with seamless steps and clear wave spacing', async () => {
    const { data, terrain } = await loadRealCampus()
    const placement = computeLandmarkPlacement({ id: 'teaching', data, terrain })
    const rawCtx = createBuildContext({
      name: 'landmark-teaching-audit',
      origin: { x: placement.center.x, y: 0, z: placement.center.z },
      yaw: placement.yaw,
    })

    const boxes: Array<{ x: number; y: number; z: number; w: number; h: number; d: number; material: number | THREE.Material }> = []
    const meshes: Array<{ geom: THREE.BufferGeometry; y: number; z: number; material: number | THREE.Material }> = []
    const spyCtx = {
      ...rawCtx,
      box: (opts: Parameters<typeof rawCtx.box>[0]) => {
        boxes.push(opts)
        return rawCtx.box(opts)
      },
      mesh: (
        geom: THREE.BufferGeometry,
        material: number | THREE.Material,
        pose?: { x?: number; y?: number; z?: number; yaw?: number },
      ) => {
        meshes.push({ geom, y: pose?.y ?? 0, z: pose?.z ?? 0, material })
        return rawCtx.mesh(geom, material, pose)
      },
    }

    const disposables: THREE.BufferGeometry[] = []
    teachingLandmark.build({ ctx: spyCtx, placement, terrain, quality: 'high', disposables })
    rawCtx.finish()

    const plinthTopY = placement.baseY + 0.9
    // 入口平台（顶标高 = plinthTopY，宽度 16.4 m，位于 z > 19）
    const platform = boxes.find(
      (b) =>
        Math.abs(b.w - 16.4) < 0.05 &&
        Math.abs(b.y + b.h * 0.5 - plinthTopY) < 0.02 &&
        b.z > 19,
    )
    expect(platform, 'expected solid entrance platform box').toBeDefined()
    const platMinX = platform!.x - platform!.w * 0.5
    const platMaxX = platform!.x + platform!.w * 0.5
    const platMinZ = platform!.z - platform!.d * 0.5
    const platMaxZ = platform!.z + platform!.d * 0.5
    const platTopY = platform!.y + platform!.h * 0.5

    // 雨棚两根支撑柱底座（0.46 x 0.46 x 0.24，位于 z > 21）
    const columnPads = boxes.filter(
      (b) =>
        Math.abs(b.w - 0.46) < 0.02 &&
        Math.abs(b.d - 0.46) < 0.02 &&
        Math.abs(b.h - 0.24) < 0.02 &&
        b.z > 21,
    )
    expect(columnPads).toHaveLength(2)
    for (const pad of columnPads) {
      expect(pad.x - pad.w * 0.5).toBeGreaterThanOrEqual(platMinX)
      expect(pad.x + pad.w * 0.5).toBeLessThanOrEqual(platMaxX)
      expect(pad.z - pad.d * 0.5).toBeGreaterThanOrEqual(platMinZ)
      expect(pad.z + pad.d * 0.5).toBeLessThanOrEqual(platMaxZ)
      expect(Math.abs(pad.y - pad.h * 0.5 - platTopY)).toBeLessThanOrEqual(0.02)
    }

    // 迎宾大台阶顶阶与平台前缘无缝衔接
    const topStep = boxes.find(
      (b) =>
        Math.abs(b.w - 14.4) < 0.05 &&
        Math.abs(b.y + b.h * 0.5 - plinthTopY) < 0.02,
    )
    expect(topStep, 'expected top stair tread at platform elevation').toBeDefined()
    const topStepBackZ = topStep!.z - topStep!.d * 0.5
    expect(Math.abs(topStepBackZ - platMaxZ)).toBeLessThanOrEqual(0.05)

    // 波纹腰线波谷严格高于雨棚顶面，波峰低于 “IT” 底边
    const canopySlab = boxes.find((b) => Math.abs(b.w - 13.8) < 0.05 && b.z > 20)
    expect(canopySlab, 'expected entrance canopy slab').toBeDefined()
    const canopyTopY = canopySlab!.y + canopySlab!.h * 0.5 + 0.08 // 计入略高的雨棚包边
    const waveMeshes = meshes.filter((m) => m.material === 0x155d94 || m.material === 0x3498c4)
    expect(waveMeshes).toHaveLength(2)
    for (const w of waveMeshes) {
      w.geom.computeBoundingBox()
      const bb = w.geom.boundingBox!
      expect(w.y + bb.min.y).toBeGreaterThan(canopyTopY)
      expect(w.y + bb.max.y).toBeLessThan(plinthTopY + 5.65)
    }

    for (const g of disposables) g.dispose()
  })

  it('integrates all 3 core landmarks cleanly into buildCampus without blocking landings or exceeding draw-call budget', async () => {
    const { data, terrain } = await loadRealCampus()
    const collision = new CollisionWorld()
    const built = buildCampus({
      data,
      terrain,
      collision,
      quality: 'high',
      landmarks: coreLandmarks,
    })

    try {
      expect(built.stats.landmarkCount).toBe(3)
      expect(built.stats.buildingCount).toBe(data.buildings.length - 3)
      expect(built.landmarkPlacements.size).toBe(3)
      expect(built.viewpointMap.size).toBe(3)

      for (const lm of coreLandmarks) {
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

      // gate 中轴在完整校园碰撞世界中依然畅通
      const gatePlacement = built.landmarkPlacements.get('gate')!
      for (let lz = -10; lz <= 18; lz += 2) {
        const pt = localToWorldXZ(gatePlacement, 0, lz)
        expect(
          collision.isBlocked(pt.x, pt.z, PLAYER_RADIUS, terrain.heightAt(pt.x, pt.z)),
          `gate axis blocked in full campus at lz=${lz}`,
        ).toBe(false)
      }
    } finally {
      built.dispose()
    }
  })
})
