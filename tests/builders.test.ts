import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'
import { buildCampus } from '../src/builders/campus'
import { buildBuilding, createBuildingMaterials, getFloorHeight, FOUNDATION_DEPTH } from '../src/builders/building'
import { createBuildContext } from '../src/core/build-context'
import { parseCampusGeoJSON, type CampusData } from '../src/core/campus-schema'
import { CollisionWorld, type Collider } from '../src/core/collision'
import { createDevSatelliteOverlay } from '../src/core/dev-overlay'
import type { Landmark } from '../src/landmarks/types'
import {
  createTerrainSampler,
  decodeTerrainPng,
  type TerrainEdit,
  type TerrainMeta,
  type TerrainSampler,
} from '../src/core/terrain'

const DATA_DIR = resolve(process.cwd(), 'data')

async function loadRealCampus() {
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

function createFlatTerrain(elev = 0): TerrainSampler {
  const meta: TerrainMeta = {
    width: 4,
    height: 4,
    minX: -500,
    maxX: 500,
    minZ: -500,
    maxZ: 500,
    minElev: elev,
    maxElev: elev,
    campusOriginElev: 0,
  }
  return {
    meta,
    inBounds: (x, z) => x >= -500 && x <= 500 && z >= -500 && z <= 500,
    clampToBounds: (x, z, margin = 0) => ({
      x: Math.max(-500 + margin, Math.min(500 - margin, x)),
      z: Math.max(-500 + margin, Math.min(500 - margin, z)),
    }),
    heightAt: () => elev,
    slopeAt: () => 0,
  }
}

function createSlopedTerrain(slopeX: number): TerrainSampler {
  const meta: TerrainMeta = {
    width: 4,
    height: 4,
    minX: -500,
    maxX: 500,
    minZ: -500,
    maxZ: 500,
    minElev: -50,
    maxElev: 50,
    campusOriginElev: 0,
  }
  return {
    meta,
    inBounds: (x, z) => x >= -500 && x <= 500 && z >= -500 && z <= 500,
    clampToBounds: (x, z, margin = 0) => ({
      x: Math.max(-500 + margin, Math.min(500 - margin, x)),
      z: Math.max(-500 + margin, Math.min(500 - margin, z)),
    }),
    heightAt: (x) => x * slopeX,
    slopeAt: () => Math.abs(slopeX),
  }
}

function countTrianglesAndMeshes(group: THREE.Group): { meshes: number; triangles: number } {
  let meshes = 0
  let triangles = 0
  group.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return
    meshes++
    const idx = obj.geometry.getIndex()
    const pos = obj.geometry.getAttribute('position')
    if (idx) triangles += idx.count / 3
    else if (pos) triangles += pos.count / 3
  })
  return { meshes, triangles }
}

function assertFiniteMeshes(group: THREE.Group) {
  group.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return
    const pos = obj.geometry.getAttribute('position')
    const norm = obj.geometry.getAttribute('normal')
    expect(pos.count).toBeGreaterThan(0)
    expect(norm.count).toBe(pos.count)
    for (let i = 0; i < pos.array.length; i++) {
      expect(Number.isFinite(pos.array[i])).toBe(true)
    }
    for (let i = 0; i < norm.array.length; i++) {
      expect(Number.isFinite(norm.array[i])).toBe(true)
    }
  })
}

function findInteriorPoint(ring: { x: number; z: number }[]): { x: number; z: number } {
  const inside = (x: number, z: number) => {
    let hit = false
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const xi = ring[i].x
      const zi = ring[i].z
      const xj = ring[j].x
      const zj = ring[j].z
      if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) {
        hit = !hit
      }
    }
    return hit
  }
  let minX = Infinity
  let maxX = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity
  for (const p of ring) {
    if (p.x < minX) minX = p.x
    if (p.x > maxX) maxX = p.x
    if (p.z < minZ) minZ = p.z
    if (p.z > maxZ) maxZ = p.z
  }
  for (let i = 1; i < 10; i++) {
    for (let j = 1; j < 10; j++) {
      const x = minX + ((maxX - minX) * i) / 10
      const z = minZ + ((maxZ - minZ) * j) / 10
      if (inside(x, z)) return { x, z }
    }
  }
  throw new Error('未找到多边形内部点')
}

describe('buildCampus (real data)', () => {
  it('batches all campus buildings and ground layers with drawCalls < 30 and registers colliders', async () => {
    const { data, terrain } = await loadRealCampus()
    const collision = new CollisionWorld(16)
    const recorded: Collider[] = []
    const addSpy = vi.spyOn(collision, 'add').mockImplementation((c) => {
      recorded.push(c)
      return CollisionWorld.prototype.add.call(collision, c)
    })

    const built = buildCampus({ data, terrain, collision, quality: 'high' })

    expect(built.stats.buildingCount).toBe(data.buildings.length)
    expect(built.stats.estimatedCount).toBe(
      data.buildings.filter((b) => b.heightSource === 'estimated').length,
    )
    expect(built.stats.drawCalls).toBeLessThan(data.buildings.length)
    expect(built.stats.drawCalls).toBeLessThan(30)

    const actualCounts = countTrianglesAndMeshes(built.root)
    expect(actualCounts.meshes).toBe(built.stats.drawCalls)
    assertFiniteMeshes(built.root)

    // 每栋楼都在 collision 注册了多边形碰撞体，且质心位置处于阻挡态（若质心落入楼内）
    const registeredBuildingIds = new Set(
      recorded.filter((c) => c.kind === 'polygon' && !c.isWater).map((c) => c.id),
    )
    for (const b of data.buildings) {
      expect(registeredBuildingIds.has(b.id)).toBe(true)
      const baseY = terrain.heightAt(b.center.x, b.center.z)
      expect(collision.isBlocked(b.center.x, b.center.z, 0.35, baseY + 1)).toBe(true)
    }

    // 每个水体都在 collision 注册了 isWater: true 多边形碰撞体，并阻止行人入水（湖泊呈凹 C 形，需取真实内部点）
    const waterColliders = recorded.filter((c) => c.kind === 'polygon' && c.isWater === true)
    expect(waterColliders.length).toBe(data.waters.length)
    for (const w of data.waters) {
      const wc = waterColliders.find((c) => c.id === w.id)
      expect(wc).toBeDefined()
      const interior = findInteriorPoint(w.ring)
      const waterY = terrain.heightAt(interior.x, interior.z)
      expect(collision.isBlocked(interior.x, interior.z, 0.35, waterY)).toBe(true)
      const shoreYs = w.ring.map((p) => terrain.heightAt(p.x, p.z))
      expect(wc!.minY).toBeLessThanOrEqual(Math.min(...shoreYs))
      expect(wc!.maxY).toBeGreaterThanOrEqual(Math.max(...shoreYs))
    }

    // 低画质版本同样可正常构建，面数不高于高画质，且水体降级为非透明基础材质
    const collisionLow = new CollisionWorld(16)
    const builtLow = buildCampus({ data, terrain, collision: collisionLow, quality: 'low' })
    const lowCounts = countTrianglesAndMeshes(builtLow.root)
    expect(lowCounts.triangles).toBeLessThanOrEqual(actualCounts.triangles)
    const lowWater = builtLow.groundGroup.children.find(
      (c): c is THREE.Mesh => c instanceof THREE.Mesh && c.name.includes('water'),
    )
    expect(lowWater).toBeDefined()
    expect((lowWater!.material as THREE.MeshStandardMaterial).transparent).toBe(false)

    addSpy.mockRestore()
  })

  it('keeps green-track-infield above plaza-track so infield turf is not buried', async () => {
    const { data, terrain } = await loadRealCampus()
    const collision = new CollisionWorld(16)
    const built = buildCampus({ data, terrain, collision, quality: 'high' })

    const infield = data.greens.find((g) => g.id === 'green-track-infield')
    expect(infield).toBeDefined()
    const raycaster = new THREE.Raycaster(
      new THREE.Vector3(infield!.center.x, 100, infield!.center.z),
      new THREE.Vector3(0, -1, 0),
    )
    const hits = raycaster.intersectObjects(built.groundGroup.children, true)
    expect(hits.length).toBeGreaterThanOrEqual(2)
    expect(hits[0].object.name).toBe('ground-greens-infield')
    expect(hits[1].object.name).toBe('ground-plazas')

    const findMat = (name: string) => {
      const mesh = built.groundGroup.children.find(
        (c): c is THREE.Mesh => c instanceof THREE.Mesh && c.name === name,
      )
      expect(mesh).toBeDefined()
      return mesh!.material as THREE.MeshStandardMaterial
    }
    const greenMat = findMat('ground-greens')
    const waterMat = findMat('ground-waters')
    const plazaMat = findMat('ground-plazas')
    const infieldMat = findMat('ground-greens-infield')
    const roadMat = findMat('ground-roads')

    // polygonOffset 顺序严格对齐 yBias：green < water < plaza < infield-green < road
    expect(greenMat.polygonOffsetFactor).toBeGreaterThan(waterMat.polygonOffsetFactor)
    expect(waterMat.polygonOffsetFactor).toBeGreaterThan(plazaMat.polygonOffsetFactor)
    expect(plazaMat.polygonOffsetFactor).toBeGreaterThan(infieldMat.polygonOffsetFactor)
    expect(infieldMat.polygonOffsetFactor).toBeGreaterThan(roadMat.polygonOffsetFactor)
    expect(greenMat.polygonOffsetUnits).toBeGreaterThan(waterMat.polygonOffsetUnits)
    expect(waterMat.polygonOffsetUnits).toBeGreaterThan(plazaMat.polygonOffsetUnits)
    expect(plazaMat.polygonOffsetUnits).toBeGreaterThan(infieldMat.polygonOffsetUnits)
    expect(infieldMat.polygonOffsetUnits).toBeGreaterThan(roadMat.polygonOffsetUnits)
  })
})

describe('buildCampus (synthetic scenarios)', () => {
  it('keeps concave U-shaped building courtyard walkable and open under roof', () => {
    const terrain = createFlatTerrain(0)
    const collision = new CollisionWorld(8)
    const uRing = [
      { x: -10, z: -10 },
      { x: -4, z: -10 },
      { x: -4, z: 2 },
      { x: 4, z: 2 },
      { x: 4, z: -10 },
      { x: 10, z: -10 },
      { x: 10, z: 10 },
      { x: -10, z: 10 },
    ]
    const data: CampusData = {
      origin: { lat: 30.89104, lon: 103.59456 },
      buildings: [
        {
          id: 'b-u-shape',
          name: '凹形教学楼',
          aliases: [],
          ring: uRing,
          center: { x: 0, z: 4 },
          floors: 4,
          heightSource: 'confirmed',
          style: 'chuanxi',
          roof: 'chuanxi-hip',
        },
      ],
      roads: [],
      waters: [],
      plazas: [],
      greens: [],
      landmarks: [],
    }

    const built = buildCampus({ data, terrain, collision, quality: 'high' })
    expect(built.stats.buildingCount).toBe(1)
    expect(built.stats.estimatedCount).toBe(0)

    // 左翼、右翼、南侧连廊应被阻挡
    expect(collision.isBlocked(-7, -4, 0.35, 1)).toBe(true)
    expect(collision.isBlocked(7, -4, 0.35, 1)).toBe(true)
    expect(collision.isBlocked(0, 6, 0.35, 1)).toBe(true)
    // 中庭缺口（0, -4）必须可通行
    expect(collision.isBlocked(0, -4, 0.35, 1)).toBe(false)

    // 屋顶不可封死中庭（垂直向下射线在 (0, -4) 不应命中建筑网格）
    const raycaster = new THREE.Raycaster(
      new THREE.Vector3(0, 50, -4),
      new THREE.Vector3(0, -1, 0),
    )
    const hits = raycaster.intersectObjects(built.buildingsGroup.children, true)
    expect(hits.length).toBe(0)
  })

  it('toggles audit highlight only on estimated buildings and restores exact original materials', () => {
    const terrain = createFlatTerrain(0)
    const collision = new CollisionWorld(16)
    const rect = (cx: number, cz: number) => [
      { x: cx - 5, z: cz - 5 },
      { x: cx + 5, z: cz - 5 },
      { x: cx + 5, z: cz + 5 },
      { x: cx - 5, z: cz + 5 },
    ]
    const data: CampusData = {
      origin: { lat: 30.89104, lon: 103.59456 },
      buildings: [
        {
          id: 'b-est',
          name: '估算楼',
          aliases: [],
          ring: rect(-20, 0),
          center: { x: -20, z: 0 },
          floors: 5,
          heightSource: 'estimated',
          style: 'academic',
          roof: 'flat',
        },
        {
          id: 'b-conf',
          name: '核实楼',
          aliases: [],
          ring: rect(20, 0),
          center: { x: 20, z: 0 },
          floors: 5,
          heightSource: 'confirmed',
          style: 'academic',
          roof: 'flat',
        },
      ],
      roads: [],
      waters: [],
      plazas: [],
      greens: [],
      landmarks: [],
    }

    const built = buildCampus({ data, terrain, collision, quality: 'high' })
    expect(built.stats.estimatedCount).toBe(1)

    const estMesh = built.buildingsGroup.children.find(
      (c): c is THREE.Mesh =>
        c instanceof THREE.Mesh && c.userData.heightSource === 'estimated',
    )
    const confMesh = built.buildingsGroup.children.find(
      (c): c is THREE.Mesh =>
        c instanceof THREE.Mesh && c.userData.heightSource === 'confirmed',
    )
    expect(estMesh).toBeDefined()
    expect(confMesh).toBeDefined()

    const origEstMat = estMesh!.material as THREE.MeshStandardMaterial
    const origConfMat = confMesh!.material as THREE.MeshStandardMaterial

    built.setAuditMode(true)
    const auditEstMat = estMesh!.material as THREE.MeshStandardMaterial
    expect(auditEstMat).not.toBe(origEstMat)
    expect(auditEstMat.emissiveIntensity).toBeGreaterThan(0)
    expect(confMesh!.material).toBe(origConfMat)

    built.setAuditMode(false)
    expect(estMesh!.material).toBe(origEstMat)
    expect(confMesh!.material).toBe(origConfMat)
  })

  it('applies per-style floor heights and sinks foundations 1.5m below lowest sloped footprint corner', () => {
    expect(getFloorHeight('academic')).toBeCloseTo(3.6, 5)
    expect(getFloorHeight('chuanxi')).toBeCloseTo(3.6, 5)
    expect(getFloorHeight('modern')).toBeCloseTo(3.6, 5)
    expect(getFloorHeight('dorm')).toBeCloseTo(3.1, 5)
    expect(getFloorHeight('sports')).toBeCloseTo(5.5, 5)
    expect(FOUNDATION_DEPTH).toBeCloseTo(1.5, 5)

    // 坡度 0.2：x=-10 处 y=-2，x=10 处 y=+2，基座底应到 -2 - 1.5 = -3.5
    const terrain = createSlopedTerrain(0.2)
    const collision = new CollisionWorld(16)
    const data: CampusData = {
      origin: { lat: 30.89104, lon: 103.59456 },
      buildings: [
        {
          id: 'b-dorm-slope',
          name: '坡地宿舍',
          aliases: [],
          ring: [
            { x: -10, z: -5 },
            { x: 10, z: -5 },
            { x: 10, z: 5 },
            { x: -10, z: 5 },
          ],
          center: { x: 0, z: 0 },
          floors: 6,
          heightSource: 'confirmed',
          style: 'dorm',
          roof: 'gable',
        },
      ],
      roads: [],
      waters: [],
      plazas: [],
      greens: [],
      landmarks: [],
    }

    const built = buildCampus({ data, terrain, collision, quality: 'high' })
    const wallMesh = built.buildingsGroup.children.find(
      (c): c is THREE.Mesh => c instanceof THREE.Mesh && c.userData.heightSource === 'confirmed',
    )
    const roofMesh = built.buildingsGroup.children.find(
      (c): c is THREE.Mesh => c instanceof THREE.Mesh && c.userData.roof === 'gable',
    )
    expect(wallMesh).toBeDefined()
    expect(roofMesh).toBeDefined()
    wallMesh!.geometry.computeBoundingBox()
    roofMesh!.geometry.computeBoundingBox()
    expect(wallMesh!.geometry.boundingBox!.min.y).toBeCloseTo(-2 - FOUNDATION_DEPTH, 4)
    // 6 层宿舍（每层 3.1 m）墙高 = 18.6 m，顶部相对最高角基准 = 2 + 18.6 = 20.6
    const expectedTopY = 2 + 6 * 3.1
    expect(wallMesh!.geometry.boundingBox!.max.y).toBeCloseTo(expectedTopY, 4)
    // 双坡屋顶底面紧贴墙顶，禁止出现悬空缝隙
    expect(roofMesh!.geometry.boundingBox!.min.y).toBeCloseTo(expectedTopY, 4)
  })

  it('does not bridge narrow-notch concave footprints (fillRatio ≈ 0.85) with gable or chuanxi-hip roofs', () => {
    const terrain = createFlatTerrain(0)
    const narrowNotchU = [
      { x: -10, z: -10 },
      { x: -3, z: -10 },
      { x: -3, z: 0 },
      { x: 3, z: 0 },
      { x: 3, z: -10 },
      { x: 10, z: -10 },
      { x: 10, z: 10 },
      { x: -10, z: 10 },
    ]
    for (const roof of ['gable', 'chuanxi-hip'] as const) {
      const collision = new CollisionWorld(8)
      const data: CampusData = {
        origin: { lat: 30.89104, lon: 103.59456 },
        buildings: [
          {
            id: `b-narrow-${roof}`,
            name: '窄缺口凹楼',
            aliases: [],
            ring: narrowNotchU,
            center: { x: 0, z: 5 },
            floors: 3,
            heightSource: 'confirmed',
            style: roof === 'chuanxi-hip' ? 'chuanxi' : 'academic',
            roof,
          },
        ],
        roads: [],
        waters: [],
        plazas: [],
        greens: [],
        landmarks: [],
      }

      const built = buildCampus({ data, terrain, collision, quality: 'high' })
      expect(collision.isBlocked(0, -5, 0.35, 1)).toBe(false)
      const raycaster = new THREE.Raycaster(
        new THREE.Vector3(0, 50, -5),
        new THREE.Vector3(0, -1, 0),
      )
      expect(raycaster.intersectObjects(built.buildingsGroup.children, true).length).toBe(0)
    }
  })

  it('defers disposing temporary BufferGeometries until after ctx.finish()', () => {
    const terrain = createFlatTerrain(0)
    const rawCtx = createBuildContext({ name: 'defer-check' })
    const registered: THREE.BufferGeometry[] = []
    const disposedBeforeFinish: THREE.BufferGeometry[] = []
    const disposables: THREE.BufferGeometry[] = []

    const spy = vi.spyOn(THREE.BufferGeometry.prototype, 'dispose').mockImplementation(function (
      this: THREE.BufferGeometry,
    ) {
      if (registered.includes(this)) {
        disposedBeforeFinish.push(this)
      }
      return THREE.EventDispatcher.prototype.dispatchEvent.call(this, { type: 'dispose' })
    })

    const wrappedCtx = {
      ...rawCtx,
      mesh: (...args: Parameters<typeof rawCtx.mesh>) => {
        registered.push(args[0])
        return rawCtx.mesh(...args)
      },
    }

    const materials = createBuildingMaterials('high')
    buildBuilding({
      building: {
        id: 'b-hip-dispose',
        name: '歇山楼',
        aliases: [],
        ring: [
          { x: -10, z: -6 },
          { x: 10, z: -6 },
          { x: 10, z: 6 },
          { x: -10, z: 6 },
        ],
        center: { x: 0, z: 0 },
        floors: 3,
        heightSource: 'confirmed',
        style: 'chuanxi',
        roof: 'chuanxi-hip',
      },
      terrain,
      ctx: wrappedCtx,
      materials,
      disposables,
    })

    expect(registered.length).toBeGreaterThan(0)
    expect(disposedBeforeFinish.length).toBe(0)
    expect(disposables.length).toBe(registered.length)

    rawCtx.finish()
    expect(disposedBeforeFinish.length).toBe(0)

    spy.mockRestore()
    for (const g of disposables) {
      g.dispose()
    }
  })
})

describe('buildCampus landmark takeover', () => {
  it('skips white-box building for taken-over landmark, attaches custom mesh & colliders, and records metadata', async () => {
    const { data, terrain } = await loadRealCampus()
    const targetBuilding = data.buildings.find((b) => b.landmark === 'library')
    expect(targetBuilding).toBeDefined()

    const collision = new CollisionWorld(16)
    const recorded: Collider[] = []
    const addSpy = vi.spyOn(collision, 'add').mockImplementation((c) => {
      recorded.push(c)
      return CollisionWorld.prototype.add.call(collision, c)
    })

    const lifecycleEvents: string[] = []
    const mockLandmark: Landmark = {
      id: 'library',
      card: {
        title: '华天图书馆（精建测试）',
        subtitle: '测试地标',
        tier: 'hero',
        intro: '测试用精建地标。',
        highlights: ['自定义合批网格'],
      },
      build({ ctx, placement, disposables }) {
        const tempGeom = new THREE.BoxGeometry(20, 24, 14)
        const origClone = tempGeom.clone.bind(tempGeom)
        tempGeom.clone = () => {
          lifecycleEvents.push('clone')
          return origClone()
        }
        const origDispose = tempGeom.dispose.bind(tempGeom)
        tempGeom.dispose = () => {
          lifecycleEvents.push('dispose')
          return origDispose()
        }
        ctx.mesh(tempGeom, 0x336699, { x: 0, y: placement.baseY + 12, z: 0 })
        disposables.push(tempGeom)
      },
      colliders(placement) {
        return [
          {
            kind: 'obb',
            id: 'landmark-library-mock',
            x: placement.center.x,
            z: placement.center.z,
            halfW: 10,
            halfD: 7,
            yaw: placement.yaw,
            minY: placement.baseY - 1,
            maxY: placement.baseY + 24,
          },
        ]
      },
      viewpoints(placement) {
        return [
          {
            id: 'library-front',
            label: '正门视角',
            mode: 'aerial',
            target: placement.center,
            yaw: 0,
            pitch: 0.3,
            radius: 60,
          },
        ]
      },
    }

    const built = buildCampus({
      data,
      terrain,
      collision,
      quality: 'high',
      landmarks: [mockLandmark],
    })

    expect(built.stats.landmarkCount).toBe(1)
    expect(lifecycleEvents).toEqual(['clone', 'dispose'])
    expect(built.stats.buildingCount).toBe(data.buildings.length - 1)
    expect(built.stats.estimatedCount).toBe(
      data.buildings.filter((b) => b.landmark !== 'library' && b.heightSource === 'estimated')
        .length,
    )

    // 白模建筑碰撞体不应包含被接管的 b-library
    const ids = new Set(recorded.map((c) => c.id))
    expect(ids.has(targetBuilding!.id)).toBe(false)
    expect(ids.has('landmark-library-mock')).toBe(true)

    // 自定义精建网格挂载在 landmarksGroup
    expect(built.landmarksGroup.children.length).toBe(1)
    const lmGroup = built.landmarksGroup.children[0]
    expect(lmGroup.name).toBe('landmark-library')
    expect(built.landmarkPlacements.get('library')).toBeDefined()
    expect(built.viewpointMap.get('library')?.[0].id).toBe('library-front')

    // 碰撞体在图书馆中心生效
    const placement = built.landmarkPlacements.get('library')!
    expect(collision.isBlocked(placement.center.x, placement.center.z, 0.35, placement.baseY + 1)).toBe(true)

    // drawCalls 包含 ground + buildings + landmarksGroup 里的实际 Mesh
    const actualCounts = countTrianglesAndMeshes(built.root)
    expect(built.stats.drawCalls).toBe(actualCounts.meshes)

    // dispose 可幂等调用
    expect(() => built.dispose()).not.toThrow()
    expect(() => built.dispose()).not.toThrow()

    addSpy.mockRestore()
  })
})

describe('createDevSatelliteOverlay', () => {
  it('silently tolerates missing overlay files and supports visibility/opacity/dispose', () => {
    const scene = new THREE.Scene()
    const terrain = createFlatTerrain(0)
    const overlay = createDevSatelliteOverlay(scene, terrain)
    if (overlay === null) {
      expect(overlay).toBeNull()
      return
    }
    expect(() => overlay.setVisible(false)).not.toThrow()
    expect(() => overlay.setOpacity(0.35)).not.toThrow()
    expect(() => overlay.dispose()).not.toThrow()
  })
})
