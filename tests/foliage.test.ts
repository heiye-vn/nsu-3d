import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'
import { buildCampus } from '../src/builders/campus'
import { buildCampusFoliage } from '../src/builders/foliage'
import { parseCampusGeoJSON } from '../src/core/campus-schema'
import { CollisionWorld } from '../src/core/collision'
import type { Point2D } from '../src/core/geo'
import {
  createTerrainSampler,
  decodeTerrainPng,
  type TerrainEdit,
  type TerrainMeta,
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

function collectTrunkCenters(group: THREE.Group): Point2D[] {
  const centers: Point2D[] = []
  const mat = new THREE.Matrix4()
  const pos = new THREE.Vector3()
  group.traverse((obj) => {
    if (!(obj instanceof THREE.InstancedMesh)) return
    if (!obj.name.includes('trunk')) return
    for (let i = 0; i < obj.count; i++) {
      obj.getMatrixAt(i, mat)
      pos.setFromMatrixPosition(mat)
      centers.push({ x: pos.x, z: pos.z })
    }
  })
  return centers
}

describe('buildCampusFoliage', () => {
  it('uses InstancedMesh with <= 6 drawCalls and produces deterministic lush high vs leaner low density', async () => {
    const { data, terrain } = await loadRealCampus()
    const collision = new CollisionWorld(16)

    const highA = buildCampusFoliage({ data, terrain, collision, quality: 'high' })
    const highB = buildCampusFoliage({ data, terrain, collision, quality: 'high' })
    const low = buildCampusFoliage({ data, terrain, collision, quality: 'low' })

    expect(highA.drawCalls).toBeGreaterThanOrEqual(2)
    expect(highA.drawCalls).toBeLessThanOrEqual(6)
    expect(low.drawCalls).toBeGreaterThanOrEqual(2)
    expect(low.drawCalls).toBeLessThanOrEqual(6)

    const instancedHigh: THREE.InstancedMesh[] = []
    highA.group.traverse((obj) => {
      if (obj instanceof THREE.InstancedMesh) instancedHigh.push(obj)
    })
    expect(instancedHigh.length).toBe(highA.drawCalls)

    // 高画质 180–280 棵量级，低画质约 45%–55% 且严格少于高画质
    expect(highA.treeCount).toBeGreaterThanOrEqual(160)
    expect(highA.treeCount).toBeLessThanOrEqual(320)
    expect(low.treeCount).toBeLessThan(highA.treeCount)
    const ratio = low.treeCount / highA.treeCount
    expect(ratio).toBeGreaterThanOrEqual(0.4)
    expect(ratio).toBeLessThanOrEqual(0.6)

    // 固定随机种子保证完全可复现
    expect(highA.treeCount).toBe(highB.treeCount)
    const trunksA = collectTrunkCenters(highA.group)
    const trunksB = collectTrunkCenters(highB.group)
    expect(trunksA.length).toBe(highA.treeCount)
    expect(trunksB.length).toBe(highB.treeCount)
    for (let i = 0; i < trunksA.length; i++) {
      expect(trunksA[i].x).toBeCloseTo(trunksB[i].x, 6)
      expect(trunksA[i].z).toBeCloseTo(trunksB[i].z, 6)
    }

    // 所有树冠实例均配置了非空 instanceColor
    for (const mesh of instancedHigh) {
      if (mesh.name.includes('crown')) {
        expect(mesh.instanceColor).not.toBeNull()
        expect(mesh.instanceColor!.count).toBe(mesh.count)
      }
    }
  })

  it('keeps every tree trunk clear of buildings, roads, waters, track infield, and all 11 landmark landingPoints', async () => {
    const { data, terrain } = await loadRealCampus()
    const collision = new CollisionWorld(16)
    const result = buildCampusFoliage({ data, terrain, collision, quality: 'high' })
    const trunks = collectTrunkCenters(result.group)
    expect(trunks.length).toBe(result.treeCount)

    const infield = data.greens.find((g) => g.id === 'green-track-infield')
    const trackPlaza = data.plazas.find((p) => p.id === 'plaza-track')
    expect(infield).toBeDefined()
    expect(trackPlaza).toBeDefined()

    for (let i = 0; i < trunks.length; i++) {
      const { x, z } = trunks[i]
      expect(terrain.inBounds(x, z), `树 #${i} 越出地形边界`).toBe(true)

      // 远离所有建筑轮廓 >= 1.8 m
      for (const b of data.buildings) {
        expect(
          pointInPolygon(x, z, b.ring),
          `树 #${i} (${x.toFixed(2)}, ${z.toFixed(2)}) 落入建筑 ${b.id}`,
        ).toBe(false)
        expect(
          minDistToPolygonEdge(x, z, b.ring),
          `树 #${i} 距离建筑 ${b.id} 过近`,
        ).toBeGreaterThanOrEqual(1.8)
      }

      // 远离所有道路中心线 >= width/2 + 1.1 m
      for (const r of data.roads) {
        const minClear = r.width * 0.5 + 1.1
        for (let s = 0; s < r.points.length - 1; s++) {
          const d = distToSegment(x, z, r.points[s], r.points[s + 1])
          expect(d, `树 #${i} 距离道路 ${r.id} 过近 (${d.toFixed(2)} < ${minClear.toFixed(2)})`).toBeGreaterThanOrEqual(minClear)
        }
      }

      // 远离所有水体 >= 1.0 m
      for (const w of data.waters) {
        expect(
          pointInPolygon(x, z, w.ring),
          `树 #${i} 落入水体 ${w.id}`,
        ).toBe(false)
        expect(
          minDistToPolygonEdge(x, z, w.ring),
          `树 #${i} 距离水体 ${w.id} 过近`,
        ).toBeGreaterThanOrEqual(1.0)
      }

      // 严禁落入任何广场（并保留 >= 0.8 m 外缘净距）以及足球场草坪
      for (const p of data.plazas) {
        expect(pointInPolygon(x, z, p.ring), `树 #${i} 落入广场 ${p.id}`).toBe(false)
        expect(
          minDistToPolygonEdge(x, z, p.ring),
          `树 #${i} 距离广场 ${p.id} 过近`,
        ).toBeGreaterThanOrEqual(0.8)
      }
      expect(pointInPolygon(x, z, infield!.ring), `树 #${i} 落入足球场草坪`).toBe(false)
      expect(pointInPolygon(x, z, trackPlaza!.ring), `树 #${i} 落入田径运动场`).toBe(false)

      // 远离全部 11 个地标落地锚点 >= 3.0 m
      for (const lm of data.landmarks) {
        const d = Math.hypot(x - lm.landingPoint.x, z - lm.landingPoint.z)
        expect(d, `树 #${i} 侵入地标 ${lm.id} 落点 3m 安全区 (${d.toFixed(2)}m)`).toBeGreaterThanOrEqual(3.0)
      }
    }
  })

  it('wires foliageGroup and treeCount into buildCampus while keeping drawCalls < 30 and creating stone shoreline rim on high quality', async () => {
    const { data, terrain } = await loadRealCampus()
    const collision = new CollisionWorld(16)
    const built = buildCampus({ data, terrain, collision, quality: 'high' })

    expect(built.foliageGroup).toBeInstanceOf(THREE.Group)
    expect(built.stats.treeCount).toBeGreaterThanOrEqual(160)
    expect(built.stats.drawCalls).toBeLessThan(30)

    const banks = built.groundGroup.children.find(
      (c): c is THREE.Mesh => c instanceof THREE.Mesh && c.name === 'ground-water-banks',
    )
    expect(banks).toBeDefined()

    const collisionLow = new CollisionWorld(16)
    const builtLow = buildCampus({ data, terrain, collision: collisionLow, quality: 'low' })
    expect(builtLow.stats.treeCount).toBeLessThan(built.stats.treeCount)
    const lowBanks = builtLow.groundGroup.children.find((c) => c.name === 'ground-water-banks')
    expect(lowBanks).toBeUndefined()

    const instancedCount = built.foliageGroup.children.filter(
      (c) => c instanceof THREE.InstancedMesh,
    ).length
    expect(instancedCount).toBe(4)

    const instancedDisposeSpy = vi.spyOn(THREE.InstancedMesh.prototype, 'dispose')
    try {
      expect(() => built.dispose()).not.toThrow()
      expect(instancedDisposeSpy).toHaveBeenCalledTimes(instancedCount)
      // 幂等再次调用不应重复释放
      expect(() => built.dispose()).not.toThrow()
      expect(instancedDisposeSpy).toHaveBeenCalledTimes(instancedCount)
    } finally {
      instancedDisposeSpy.mockRestore()
    }
    expect(() => builtLow.dispose()).not.toThrow()
  })

  it('keeps camphor crown lobes watertight without cracked edges on non-indexed icosahedra', async () => {
    const { data, terrain } = await loadRealCampus()
    const collision = new CollisionWorld(16)
    const result = buildCampusFoliage({ data, terrain, collision, quality: 'high' })
    const camphorCrown = result.group.children.find(
      (c): c is THREE.InstancedMesh => c instanceof THREE.InstancedMesh && c.name === 'foliage-camphor-crown',
    )
    expect(camphorCrown).toBeDefined()

    const pos = camphorCrown!.geometry.getAttribute('position')
    expect(pos.count % 3).toBe(0)
    const keyOf = (idx: number) =>
      `${Math.round(pos.getX(idx) * 1e4)},${Math.round(pos.getY(idx) * 1e4)},${Math.round(pos.getZ(idx) * 1e4)}`
    const directedEdges = new Map<string, number>()
    for (let i = 0; i < pos.count; i += 3) {
      const k = [keyOf(i), keyOf(i + 1), keyOf(i + 2)]
      for (let e = 0; e < 3; e++) {
        const edge = `${k[e]}->${k[(e + 1) % 3]}`
        directedEdges.set(edge, (directedEdges.get(edge) ?? 0) + 1)
      }
    }

    let unmatchedEdges = 0
    for (const [edge, count] of directedEdges.entries()) {
      const [a, b] = edge.split('->')
      const revCount = directedEdges.get(`${b}->${a}`) ?? 0
      if (revCount !== count) unmatchedEdges++
    }
    expect(unmatchedEdges).toBe(0)
  })
})
