import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { buildCampus } from '../src/builders/campus'
import { createBuildContext } from '../src/core/build-context'
import {
  LANDMARK_IDS,
  parseCampusGeoJSON,
  type CampusData,
} from '../src/core/campus-schema'
import { CollisionWorld } from '../src/core/collision'
import { PLAYER_RADIUS } from '../src/core/navigation'
import {
  createTerrainSampler,
  decodeTerrainPng,
  type TerrainEdit,
  type TerrainMeta,
  type TerrainSampler,
} from '../src/core/terrain'
import { activityCenterLandmark } from '../src/landmarks/activity-center'
import { canteenLandmark } from '../src/landmarks/canteen'
import { dormLandmark } from '../src/landmarks/dorm'
import { gymLandmark } from '../src/landmarks/gym'
import { ALL_LANDMARKS, getLandmarkById } from '../src/landmarks/index'
import { trackLandmark } from '../src/landmarks/track'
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

type CapturedBox = {
  x: number
  y: number
  z: number
  w: number
  h: number
  d: number
  material: number | THREE.Material
}

function captureLandmarkBoxes(opts: {
  lm: Landmark
  data: CampusData
  terrain: TerrainSampler
}): { placement: LandmarkPlacement; boxes: CapturedBox[] } {
  const { lm, data, terrain } = opts
  const placement = computeLandmarkPlacement({ id: lm.id, data, terrain })
  const rawCtx = createBuildContext({
    name: `landmark-${lm.id}-audit`,
    origin: { x: placement.center.x, y: 0, z: placement.center.z },
    yaw: placement.yaw,
  })
  const boxes: CapturedBox[] = []
  const spyCtx = {
    ...rawCtx,
    box: (boxOpts: Parameters<typeof rawCtx.box>[0]) => {
      boxes.push({
        x: boxOpts.x,
        y: boxOpts.y,
        z: boxOpts.z,
        w: boxOpts.w,
        h: boxOpts.h,
        d: boxOpts.d,
        material: boxOpts.material,
      })
      return rawCtx.box(boxOpts)
    },
  }
  const disposables: THREE.BufferGeometry[] = []
  lm.build({ ctx: spyCtx, placement, terrain, quality: 'high', disposables })
  rawCtx.finish()
  for (const g of disposables) g.dispose()
  return { placement, boxes }
}

describe('campus landmarks (dorm, canteen, track, gym, activity-center) and ALL_LANDMARKS registry', () => {
  const newLandmarks: Landmark[] = [
    dormLandmark,
    canteenLandmark,
    trackLandmark,
    gymLandmark,
    activityCenterLandmark,
  ]

  it('registers all 11 LANDMARK_IDS uniquely with 9 hero and 2 medium tiers', () => {
    expect(ALL_LANDMARKS).toHaveLength(LANDMARK_IDS.length)
    expect(ALL_LANDMARKS).toHaveLength(11)

    const seen = new Set<string>()
    let heroCount = 0
    let mediumCount = 0
    for (const lm of ALL_LANDMARKS) {
      expect(seen.has(lm.id)).toBe(false)
      seen.add(lm.id)
      expect(getLandmarkById(lm.id)).toBe(lm)
      if (lm.card.tier === 'hero') heroCount++
      if (lm.card.tier === 'medium') mediumCount++
    }

    for (const id of LANDMARK_IDS) {
      expect(seen.has(id)).toBe(true)
      expect(getLandmarkById(id)?.id).toBe(id)
    }

    expect(heroCount).toBe(9)
    expect(mediumCount).toBe(2)
    expect(gymLandmark.card.tier).toBe('medium')
    expect(activityCenterLandmark.card.tier).toBe('medium')
  })

  it('satisfies Landmark interface, Chinese copy, viewpoints above terrain, and coding rules', async () => {
    const { data, terrain } = await loadRealCampus()

    for (const lm of newLandmarks) {
      expect(lm.card.title.trim().length).toBeGreaterThan(0)
      expect(CHINESE_RE.test(lm.card.title)).toBe(true)
      expect(lm.card.subtitle.trim().length).toBeGreaterThan(0)
      expect(CHINESE_RE.test(lm.card.subtitle)).toBe(true)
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

    for (const file of ['dorm.ts', 'canteen.ts', 'track.ts', 'gym.ts', 'activity-center.ts', 'index.ts']) {
      const src = readFileSync(resolve(process.cwd(), 'src/landmarks', file), 'utf8')
      expect(src).not.toContain('refs/')
      expect(src).not.toMatch(/\benum\b/)
      expect(src).not.toContain('addCollider(')
    }
  })

  it('builds dormLandmark with grounded base, 6-story height, and grounded bike shelter/benches', async () => {
    const { data, terrain } = await loadRealCampus()
    const { placement, collision, localBox, meshCount } = buildOneLandmark({
      lm: dormLandmark,
      data,
      terrain,
    })

    expect(meshCount).toBeGreaterThan(0)
    expect(meshCount).toBeLessThanOrEqual(4)
    expect(localBox.min.y).toBeLessThanOrEqual(placement.minGroundY - 1.5 + 1e-4)
    expect(localBox.max.y - placement.baseY).toBeGreaterThanOrEqual(20)
    expect(localBox.max.y - placement.baseY).toBeLessThanOrEqual(28)
    expect(collision.isBlocked(placement.center.x, placement.center.z, PLAYER_RADIUS, placement.baseY)).toBe(true)

    const lp = placement.anchor.landingPoint
    expect(collision.isBlocked(lp.x, lp.z, PLAYER_RADIUS, terrain.heightAt(lp.x, lp.z))).toBe(false)

    // 邻近道路 osm-road-1125226670 / 1125226671 畅通
    for (const rid of ['osm-road-1125226670', 'osm-road-1125226671']) {
      const road = data.roads.find((r) => r.id === rid)!
      for (let i = 0; i < road.points.length - 1; i++) {
        const a = road.points[i]
        const b = road.points[i + 1]
        for (let s = 0; s <= 12; s++) {
          const t = s / 12
          const px = a.x + (b.x - a.x) * t
          const pz = a.z + (b.z - a.z) * t
          if (Math.hypot(px - placement.center.x, pz - placement.center.z) > 65) continue
          expect(
            collision.isBlocked(px, pz, PLAYER_RADIUS, terrain.heightAt(px, pz)),
            `${rid} blocked at (${px.toFixed(1)}, ${pz.toFixed(1)})`,
          ).toBe(false)
        }
      }
    }

    // 审计自行车棚实心石台垫块完整覆盖坡面四角（零悬空）
    const rawCtx = createBuildContext({
      name: 'landmark-dorm-audit',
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
    dormLandmark.build({ ctx: spyCtx, placement, terrain, quality: 'high', disposables })
    rawCtx.finish()
    for (const g of disposables) g.dispose()

    const shedPad = boxes.find((b) => Math.abs(b.x - -18.6) < 0.1 && Math.abs(b.z - 13.0) < 0.1 && b.d >= 15)
    expect(shedPad, 'expected grounded stone pad under dorm bike shelter').toBeDefined()
    const padBot = shedPad!.y - shedPad!.h * 0.5
    const padTop = shedPad!.y + shedPad!.h * 0.5
    for (const sx of [-1, 1] as const) {
      for (const sz of [-1, 1] as const) {
        const w = localToWorldXZ(placement, shedPad!.x + sx * shedPad!.w * 0.5, shedPad!.z + sz * shedPad!.d * 0.5)
        const gy = terrain.heightAt(w.x, w.z)
        expect(padBot).toBeLessThanOrEqual(gy - 0.5 + 1e-4)
        expect(padTop).toBeGreaterThanOrEqual(gy)
      }
    }
  })

  it('builds canteenLandmark as 3-story Chuanxi dining hall clear of landingPoint and front road', async () => {
    const { data, terrain } = await loadRealCampus()
    const { placement, collision, localBox, meshCount } = buildOneLandmark({
      lm: canteenLandmark,
      data,
      terrain,
    })

    expect(meshCount).toBeGreaterThan(0)
    expect(meshCount).toBeLessThanOrEqual(4)
    expect(localBox.min.y).toBeLessThanOrEqual(placement.minGroundY - 1.5 + 1e-4)
    expect(localBox.max.y - placement.baseY).toBeGreaterThanOrEqual(14)
    expect(localBox.max.y - placement.baseY).toBeLessThanOrEqual(21)
    expect(collision.isBlocked(placement.center.x, placement.center.z, PLAYER_RADIUS, placement.baseY)).toBe(true)

    const lp = placement.anchor.landingPoint
    expect(collision.isBlocked(lp.x, lp.z, PLAYER_RADIUS, terrain.heightAt(lp.x, lp.z))).toBe(false)

    const road = data.roads.find((r) => r.id === 'osm-road-1125226670')!
    for (let i = 0; i < road.points.length - 1; i++) {
      const a = road.points[i]
      const b = road.points[i + 1]
      for (let s = 0; s <= 12; s++) {
        const t = s / 12
        const px = a.x + (b.x - a.x) * t
        const pz = a.z + (b.z - a.z) * t
        if (Math.hypot(px - placement.center.x, pz - placement.center.z) > 65) continue
        expect(collision.isBlocked(px, pz, PLAYER_RADIUS, terrain.heightAt(px, pz))).toBe(false)
      }
    }
  })

  it('builds trackLandmark with elevated layers, open entrances, walkable infield, and grounded grandstands', async () => {
    const { data, terrain } = await loadRealCampus()
    const { placement, collision, localBox, meshCount } = buildOneLandmark({
      lm: trackLandmark,
      data,
      terrain,
    })

    expect(meshCount).toBeGreaterThan(0)
    expect(meshCount).toBeLessThanOrEqual(4)
    expect(localBox.min.y).toBeLessThanOrEqual(placement.minGroundY - 1.5 + 1e-4)
    // 四角高杆球场灯柱高度 >= 17 m
    expect(localBox.max.y - placement.baseY).toBeGreaterThanOrEqual(17)

    // 跑道中心、足球场与西侧主入口通道均保持开放可走入
    const lp = placement.anchor.landingPoint
    expect(collision.isBlocked(lp.x, lp.z, PLAYER_RADIUS, terrain.heightAt(lp.x, lp.z))).toBe(false)
    expect(collision.isBlocked(placement.center.x, placement.center.z, PLAYER_RADIUS, placement.baseY)).toBe(false)

    for (const pt of [
      localToWorldXZ(placement, 0, 0),
      localToWorldXZ(placement, 0, 38),
      localToWorldXZ(placement, 0, 48),
      localToWorldXZ(placement, 0, 56),
      localToWorldXZ(placement, 40, 0),
      localToWorldXZ(placement, -40, 0),
    ]) {
      expect(
        collision.isBlocked(pt.x, pt.z, PLAYER_RADIUS, placement.baseY),
        `track walkable point (${pt.x.toFixed(1)}, ${pt.z.toFixed(1)}) should be open`,
      ).toBe(false)
    }

    // 两侧观众看台与四角高杆灯柱基座应准确碰撞阻挡
    for (const solid of [
      { lx: -20, lz: 49.5 },
      { lx: 20, lz: 49.5 },
      { lx: -58, lz: -40 },
      { lx: 58, lz: -40 },
      { lx: -58, lz: 40 },
      { lx: 58, lz: 40 },
    ]) {
      const w = localToWorldXZ(placement, solid.lx, solid.lz)
      expect(
        collision.isBlocked(w.x, w.z, PLAYER_RADIUS, placement.baseY),
        `track solid (${solid.lx}, ${solid.lz}) should block`,
      ).toBe(true)
    }

    // 从 landingPoint 直线步进可无阻挡走入跑道与足球场中央
    let cur = { x: lp.x, z: lp.z }
    const goal = { x: placement.center.x, z: placement.center.z }
    for (let step = 0; step < 260; step++) {
      const dx = goal.x - cur.x
      const dz = goal.z - cur.z
      const dist = Math.hypot(dx, dz)
      if (dist < 0.4) break
      const move = Math.min(0.4, dist)
      const next = { x: cur.x + (dx / dist) * move, z: cur.z + (dz / dist) * move }
      const res = collision.resolveMove(cur, next, PLAYER_RADIUS, terrain.heightAt(cur.x, cur.z))
      expect(res.blocked, `track walk-in blocked at step ${step}`).toBe(false)
      cur = { x: res.x, z: res.z }
    }
    expect(Math.hypot(cur.x - goal.x, cur.z - goal.z)).toBeLessThan(0.5)
  })

  it('builds gymLandmark and activityCenterLandmark as medium-tier grounded landmarks with clear landingPoints', async () => {
    const { data, terrain } = await loadRealCampus()

    const gym = buildOneLandmark({ lm: gymLandmark, data, terrain })
    expect(gym.meshCount).toBeGreaterThan(0)
    expect(gym.meshCount).toBeLessThanOrEqual(4)
    expect(gym.localBox.min.y).toBeLessThanOrEqual(gym.placement.minGroundY - 1.5 + 1e-4)
    expect(gym.localBox.max.y - gym.placement.baseY).toBeGreaterThanOrEqual(14)
    expect(
      gym.collision.isBlocked(gym.placement.center.x, gym.placement.center.z, PLAYER_RADIUS, gym.placement.baseY),
    ).toBe(true)
    expect(
      gym.collision.isBlocked(
        gym.placement.anchor.landingPoint.x,
        gym.placement.anchor.landingPoint.z,
        PLAYER_RADIUS,
        terrain.heightAt(gym.placement.anchor.landingPoint.x, gym.placement.anchor.landingPoint.z),
      ),
    ).toBe(false)

    const ac = buildOneLandmark({ lm: activityCenterLandmark, data, terrain })
    expect(ac.meshCount).toBeGreaterThan(0)
    expect(ac.meshCount).toBeLessThanOrEqual(4)
    expect(ac.localBox.min.y).toBeLessThanOrEqual(ac.placement.minGroundY - 1.5 + 1e-4)
    expect(ac.localBox.max.y - ac.placement.baseY).toBeGreaterThanOrEqual(14)
    expect(
      ac.collision.isBlocked(ac.placement.center.x, ac.placement.center.z, PLAYER_RADIUS, ac.placement.baseY),
    ).toBe(true)
    expect(
      ac.collision.isBlocked(
        ac.placement.anchor.landingPoint.x,
        ac.placement.anchor.landingPoint.z,
        PLAYER_RADIUS,
        terrain.heightAt(ac.placement.anchor.landingPoint.x, ac.placement.anchor.landingPoint.z),
      ),
    ).toBe(false)
  })

  it('builds complete 11-landmark campus with drawCalls <= 80 and all 11 landingPoints unblocked', async () => {
    const { data, terrain } = await loadRealCampus()
    const collision = new CollisionWorld()
    const built = buildCampus({
      data,
      terrain,
      collision,
      quality: 'high',
      landmarks: ALL_LANDMARKS,
    })

    try {
      expect(built.stats.landmarkCount).toBe(11)
      expect(built.stats.drawCalls).toBeLessThanOrEqual(80)
      // 9 个建筑类地标替代白模建筑，plaza 与 track 为场地类地标
      expect(built.stats.buildingCount).toBe(data.buildings.length - 9)
      expect(built.landmarkPlacements.size).toBe(11)
      expect(built.viewpointMap.size).toBe(11)

      for (const lm of ALL_LANDMARKS) {
        const group = built.landmarksGroup.getObjectByName(`landmark-${lm.id}`)
        expect(group, `missing landmark-${lm.id} group`).toBeDefined()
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
          `${lm.id} landingPoint blocked in full 11-landmark campus`,
        ).toBe(false)
      }
    } finally {
      built.dispose()
    }
  })

  it('keeps canopies, bike racks, fins, signboards, warmGlow bands, and goal rear frames flush without gaps or piercing', async () => {
    const { data, terrain } = await loadRealCampus()

    // 1. activity-center: 悬挑雨棚后缘嵌入柱廊圈梁与幕墙（<= 31.5），牌匾紧坐雨棚顶面
    const ac = captureLandmarkBoxes({ lm: activityCenterLandmark, data, terrain })
    const acUpperBaseY = ac.placement.baseY + 0.68 + 3.9
    const acCanopySlab = ac.boxes.find(
      (b) => Math.abs(b.w - 18.8) < 0.05 && Math.abs(b.d - 4.4) < 0.05 && Math.abs(b.y - (acUpperBaseY + 0.18)) < 0.05,
    )
    expect(acCanopySlab, 'expected activity-center canopy slab').toBeDefined()
    expect(acCanopySlab!.z - acCanopySlab!.d * 0.5).toBeLessThanOrEqual(31.5)
    const acCanopyTop = acUpperBaseY + 0.36
    const acSignFrame = ac.boxes.find(
      (b) => Math.abs(b.w - 9.38) < 0.05 && Math.abs(b.h - 1.66) < 0.05,
    )
    expect(acSignFrame, 'expected activity-center signboard frame').toBeDefined()
    expect(Math.abs(acSignFrame!.y - acSignFrame!.h * 0.5 - acCanopyTop)).toBeLessThanOrEqual(0.01)
    expect(Math.abs(acSignFrame!.z - (acCanopySlab!.z + acCanopySlab!.d * 0.5))).toBeLessThanOrEqual(0.05)

    // 2. dorm: 9 根单车卡槽横杆每根两端均配落地钢支腿，牌匾背板贴合/嵌入主墙面（z <= 30.0）
    const dorm = captureLandmarkBoxes({ lm: dormLandmark, data, terrain })
    const shedPad = dorm.boxes.find((b) => Math.abs(b.x - -18.6) < 0.1 && Math.abs(b.z - 13.0) < 0.1 && b.d >= 15)
    expect(shedPad).toBeDefined()
    const shedPadTopY = shedPad!.y + shedPad!.h * 0.5
    const rackRails = dorm.boxes.filter(
      (b) => Math.abs(b.x - -18.6) < 0.05 && Math.abs(b.w - 2.2) < 0.05 && Math.abs(b.d - 0.08) < 0.02 && Math.abs(b.h - 0.08) < 0.02,
    )
    expect(rackRails).toHaveLength(9)
    for (const rail of rackRails) {
      for (const sx of [-1, 1] as const) {
        const legX = rail.x + sx * 1.06
        const leg = dorm.boxes.find(
          (b) =>
            Math.abs(b.x - legX) < 0.05 &&
            Math.abs(b.z - rail.z) < 0.02 &&
            Math.abs(b.w - 0.08) < 0.02 &&
            Math.abs(b.d - 0.08) < 0.02 &&
            b.h > 0.4,
        )
        expect(leg, `expected grounded bike rack leg at z=${rail.z.toFixed(1)}, sx=${sx}`).toBeDefined()
        expect(Math.abs(leg!.y - leg!.h * 0.5 - shedPadTopY)).toBeLessThanOrEqual(0.01)
        expect(leg!.y + leg!.h * 0.5).toBeGreaterThanOrEqual(rail.y - rail.h * 0.5)
      }
    }
    const dormSignFrame = dorm.boxes.find(
      (b) => Math.abs(b.w - 7.38) < 0.05 && Math.abs(b.h - 1.46) < 0.05,
    )
    expect(dormSignFrame, 'expected dorm signboard frame').toBeDefined()
    expect(dormSignFrame!.z - dormSignFrame!.d * 0.5).toBeLessThanOrEqual(30.0)

    // 3. gym: 正立面玻璃正门范围内无竖向百叶立柱劈穿，牌匾紧坐雨棚顶面
    const gym = captureLandmarkBoxes({ lm: gymLandmark, data, terrain })
    const gymPlinthTopY = gym.placement.baseY + 2.35
    const piercingFins = gym.boxes.filter(
      (b) =>
        b.material === 0x8e9aa6 &&
        Math.abs(b.w - 0.42) < 0.05 &&
        Math.abs(b.d - 0.76) < 0.05 &&
        b.z > 35.0 &&
        Math.abs(b.x) <= 6.3 &&
        b.y - b.h * 0.5 < gymPlinthTopY + 4.1,
    )
    expect(piercingFins).toHaveLength(0)
    const gymCanopyTop = gymPlinthTopY + 4.44 + 0.18
    const gymSignFrame = gym.boxes.find(
      (b) => Math.abs(b.w - 6.98) < 0.05 && Math.abs(b.h - 1.56) < 0.05,
    )
    expect(gymSignFrame, 'expected gym signboard frame').toBeDefined()
    expect(Math.abs(gymSignFrame!.y - gymSignFrame!.h * 0.5 - gymCanopyTop)).toBeLessThanOrEqual(0.01)

    // 4. canteen: 牌匾紧坐雨棚顶面，首层暖光灯带不凸出幕墙竖梃外缘 24.78，门扇暖光不凸出门框 25.10
    const canteen = captureLandmarkBoxes({ lm: canteenLandmark, data, terrain })
    const canteenPlinthTopY = canteen.placement.baseY + 0.72
    const canteenCanopyTop = canteenPlinthTopY + 4.34 + 0.17
    const canteenSignFrame = canteen.boxes.find(
      (b) => Math.abs(b.w - 7.98) < 0.05 && Math.abs(b.h - 1.62) < 0.05,
    )
    expect(canteenSignFrame, 'expected canteen signboard frame').toBeDefined()
    expect(Math.abs(canteenSignFrame!.y - canteenSignFrame!.h * 0.5 - canteenCanopyTop)).toBeLessThanOrEqual(0.01)
    const sideGlows = canteen.boxes.filter((b) => b.material === 0xd7a866 && Math.abs(b.w - 10.6) < 0.1)
    expect(sideGlows).toHaveLength(2)
    for (const glow of sideGlows) {
      expect(glow.z + glow.d * 0.5).toBeLessThanOrEqual(24.78)
      expect(glow.z - glow.d * 0.5).toBeGreaterThanOrEqual(24.63 - 1e-4)
    }
    const doorGlow = canteen.boxes.find((b) => b.material === 0xd7a866 && Math.abs(b.w - 10.2) < 0.1)
    expect(doorGlow).toBeDefined()
    expect(doorGlow!.z + doorGlow!.d * 0.5).toBeLessThanOrEqual(25.1)

    // 5. track: 两座球门后立柱与后顶横撑均与顶侧撑严密相接（无断口）
    const track = captureLandmarkBoxes({ lm: trackLandmark, data, terrain })
    for (const backX of [-48, 48]) {
      const rearPosts = track.boxes.filter(
        (b) => Math.abs(b.x - backX) < 0.05 && Math.abs(b.w - 0.1) < 0.01 && Math.abs(b.d - 0.1) < 0.01 && b.h > 2.0,
      )
      expect(rearPosts).toHaveLength(2)
      const topSideBars = track.boxes.filter(
        (b) => Math.abs(b.d - 0.1) < 0.01 && Math.abs(b.w - 2.0) < 0.05 && Math.abs(b.x - (backX > 0 ? 47 : -47)) < 0.05,
      )
      expect(topSideBars).toHaveLength(2)
      const rearTopBar = track.boxes.find(
        (b) => Math.abs(b.x - backX) < 0.05 && Math.abs(b.d - 7.32) < 0.05 && b.y > track.placement.baseY + 2.0,
      )
      expect(rearTopBar, `expected track rear top crossbar at x=${backX}`).toBeDefined()
      const sideBottom = topSideBars[0].y - topSideBars[0].h * 0.5
      const sideTop = topSideBars[0].y + topSideBars[0].h * 0.5
      for (const post of rearPosts) {
        expect(post.y + post.h * 0.5).toBeGreaterThanOrEqual(sideBottom)
        expect(post.y + post.h * 0.5).toBeLessThanOrEqual(sideTop + 0.01)
      }
      expect(Math.abs(rearTopBar!.y - topSideBars[0].y)).toBeLessThanOrEqual(0.005)
      expect(Math.abs(rearTopBar!.h - topSideBars[0].h)).toBeLessThanOrEqual(0.005)
    }
  })
})
