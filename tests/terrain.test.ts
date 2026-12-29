import { readFile } from 'node:fs/promises'
import path from 'node:path'
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { buildGround } from '../src/builders/ground'
import { parseCampusGeoJSON } from '../src/core/campus-schema'
import { CollisionWorld } from '../src/core/collision'
import type { Point2D } from '../src/core/geo'
import {
  buildTerrainGroup,
  createTerrainSampler,
  decodeTerrainPng,
  type TerrainEdit,
  type TerrainMeta,
} from '../src/core/terrain'

function makeSlopedGrid(
  width: number,
  height: number,
  meta: TerrainMeta,
  fn: (x: number, z: number) => number,
): Uint16Array {
  const grid = new Uint16Array(width * height)
  const span = meta.maxElev - meta.minElev
  for (let row = 0; row < height; row++) {
    const z = meta.minZ + (row / (height - 1)) * (meta.maxZ - meta.minZ)
    for (let col = 0; col < width; col++) {
      const x = meta.minX + (col / (width - 1)) * (meta.maxX - meta.minX)
      const elev = fn(x, z)
      const norm = span === 0 ? 0 : Math.min(1, Math.max(0, (elev - meta.minElev) / span))
      grid[row * width + col] = Math.round(norm * 65535)
    }
  }
  return grid
}

describe('terrain sampler', () => {
  const meta: TerrainMeta = {
    width: 33,
    height: 33,
    minX: -160,
    maxX: 160,
    minZ: -160,
    maxZ: 160,
    minElev: 680,
    maxElev: 760,
    campusOriginElev: 720,
  }

  it('bilinearly interpolates smoothly between grid samples (0.5 m step diff < 0.5 m)', () => {
    const grid = makeSlopedGrid(meta.width, meta.height, meta, (x, z) => {
      return 720 + 0.08 * x + 0.05 * z + 6 * Math.sin(x * 0.03) * Math.cos(z * 0.03)
    })
    const sampler = createTerrainSampler(grid, meta, [], [])

    // 中心点相对高程应接近 0
    expect(Math.abs(sampler.heightAt(0, 0))).toBeLessThan(0.05)

    // 任意相邻 0.5 m 采样点高差严格小于 0.5 m
    let prev = sampler.heightAt(-40, -25)
    for (let step = 1; step <= 160; step++) {
      const x = -40 + step * 0.5
      const h = sampler.heightAt(x, -25)
      expect(Number.isFinite(h)).toBe(true)
      expect(Math.abs(h - prev)).toBeLessThan(0.5)
      prev = h
    }

    // 坡度应为正且与解析梯度量级接近 (sqrt(0.08^2 + 0.05^2) ~ 0.094)
    const slope = sampler.slopeAt(12, 18)
    expect(Number.isFinite(slope)).toBe(true)
    expect(slope).toBeGreaterThan(0.01)
  })

  it('flattens convex building pads to exact centroid elevation and blends smoothly outside', () => {
    // 明显倾斜的自然坡面：从西向东抬升 0.2 m/m
    const grid = makeSlopedGrid(meta.width, meta.height, meta, (x, z) => 720 + 0.2 * x + 0.05 * z)
    const rawSampler = createTerrainSampler(grid, meta, [], [])

    const pad: Point2D[] = [
      { x: -20, z: -15 },
      { x: 20, z: -15 },
      { x: 20, z: 15 },
      { x: -20, z: 15 },
    ]
    const sampler = createTerrainSampler(grid, meta, [], [pad])

    const centerH = sampler.heightAt(0, 0)
    const samplePoints: Point2D[] = [
      { x: -19.5, z: -14.5 },
      { x: -10, z: 0 },
      { x: 0, z: 14.5 },
      { x: 19.5, z: -5 },
      { x: 19.5, z: 14.5 },
    ]
    for (const pt of samplePoints) {
      expect(Math.abs(sampler.heightAt(pt.x, pt.z) - centerH)).toBeLessThan(1e-4)
    }

    // 压平后内部坡度应接近 0
    expect(sampler.slopeAt(0, 0)).toBeLessThan(1e-3)

    // 边缘 blendMeters 外侧过渡区应介于平台高与自然坡面高之间
    const naturalEast = rawSampler.heightAt(22, 0)
    const blendedEast = sampler.heightAt(22, 0)
    expect(blendedEast).toBeGreaterThan(centerH)
    expect(blendedEast).toBeLessThan(naturalEast)

    // 远离平台后恢复自然坡面
    expect(Math.abs(sampler.heightAt(50, 0) - rawSampler.heightAt(50, 0))).toBeLessThan(1e-4)
  })

  it('handles concave L/U-shaped building pads without flattening the exterior notch', () => {
    const grid = makeSlopedGrid(meta.width, meta.height, meta, (x, z) => 720 + 0.25 * x + 0.1 * z)
    const rawSampler = createTerrainSampler(grid, meta, [], [])

    // U 形凹多边形：开口朝北（z = -20），内庭凹槽 x ∈ [-10, 10], z ∈ [-20, 5]
    const uPad: Point2D[] = [
      { x: -30, z: -20 },
      { x: -10, z: -20 },
      { x: -10, z: 5 },
      { x: 10, z: 5 },
      { x: 10, z: -20 },
      { x: 30, z: -20 },
      { x: 30, z: 25 },
      { x: -30, z: 25 },
    ]
    const sampler = createTerrainSampler(grid, meta, [], [uPad])

    // U 形实体内部不同翅翼上的点必须处于完全相同的平台高程（误差 < 1e-4）
    const leftWing = sampler.heightAt(-20, -10)
    const rightWing = sampler.heightAt(20, -10)
    const bottomBar = sampler.heightAt(0, 15)
    expect(Math.abs(leftWing - rightWing)).toBeLessThan(1e-4)
    expect(Math.abs(leftWing - bottomBar)).toBeLessThan(1e-4)

    // 凹槽开口中央（距三面墙均 > blendMeters）不应被压平到翅翼高度，应保持自然坡面
    const notchPoint = { x: 0, z: -12 }
    const notchH = sampler.heightAt(notchPoint.x, notchPoint.z)
    const rawNotchH = rawSampler.heightAt(notchPoint.x, notchPoint.z)
    expect(Math.abs(notchH - rawNotchH)).toBeLessThan(0.25)
  })

  it('applies plaza, road-smooth, and ramp edits accurately', () => {
    const grid = makeSlopedGrid(meta.width, meta.height, meta, (x, z) => 720 + 0.15 * x + 0.05 * z)

    const edits: TerrainEdit[] = [
      {
        kind: 'plaza',
        id: 'test-plaza',
        polygon: [
          { x: -20, z: -60 },
          { x: 20, z: -60 },
          { x: 20, z: -30 },
          { x: -20, z: -30 },
        ],
        elevation: 2.5,
        blendMeters: 6,
      },
      {
        kind: 'ramp',
        id: 'test-ramp',
        line: [
          { x: -20, z: 50 },
          { x: 20, z: 50 },
        ],
        width: 8,
        startElev: 0,
        endElev: 4,
        blendMeters: 4,
      },
      {
        kind: 'road-smooth',
        id: 'test-road',
        line: [
          { x: -80, z: 90 },
          { x: 80, z: 90 },
        ],
        width: 6,
        blendMeters: 5,
      },
    ]

    const sampler = createTerrainSampler(grid, meta, edits, [])

    // 广场内部严格等于固定标高 2.5
    expect(Math.abs(sampler.heightAt(0, -45) - 2.5)).toBeLessThan(1e-4)
    expect(Math.abs(sampler.heightAt(-18, -58) - 2.5)).toBeLessThan(1e-4)

    // 坡道沿线线性抬升 0 -> 4
    expect(Math.abs(sampler.heightAt(-20, 50) - 0)).toBeLessThan(1e-4)
    expect(Math.abs(sampler.heightAt(0, 50) - 2)).toBeLessThan(1e-4)
    expect(Math.abs(sampler.heightAt(20, 50) - 4)).toBeLessThan(1e-4)

    // 道路平滑中心线有限且连续
    const roadMid = sampler.heightAt(0, 90)
    expect(Number.isFinite(roadMid)).toBe(true)
    expect(Math.abs(sampler.heightAt(0.5, 90) - roadMid)).toBeLessThan(0.5)
  })

  it('handles out-of-bounds and non-finite coordinates safely without NaN', () => {
    const grid = makeSlopedGrid(meta.width, meta.height, meta, (x, z) => 720 + 0.1 * x - 0.05 * z)
    const sampler = createTerrainSampler(grid, meta, [], [])

    expect(sampler.inBounds(0, 0)).toBe(true)
    expect(sampler.inBounds(meta.maxX, meta.minZ)).toBe(true)
    expect(sampler.inBounds(99999, -99999)).toBe(false)
    expect(sampler.inBounds(NaN, 0)).toBe(false)

    const farH = sampler.heightAt(99999, -99999)
    const cornerH = sampler.heightAt(meta.maxX, meta.minZ)
    expect(Number.isNaN(farH)).toBe(false)
    expect(Number.isFinite(farH)).toBe(true)
    expect(farH).toBeCloseTo(cornerH, 6)

    expect(Number.isFinite(sampler.heightAt(NaN, Infinity))).toBe(true)
    expect(Number.isFinite(sampler.slopeAt(99999, -99999))).toBe(true)

    const clamped = sampler.clampToBounds(99999, -99999, 10)
    expect(clamped.x).toBe(meta.maxX - 10)
    expect(clamped.z).toBe(meta.minZ + 10)
    expect(sampler.inBounds(clamped.x, clamped.z)).toBe(true)

    const clampedNan = sampler.clampToBounds(NaN, Infinity, 5)
    expect(sampler.inBounds(clampedNan.x, clampedNan.z)).toBe(true)
  })

  it('builds a dual-LOD terrain THREE.Group for high and low quality', () => {
    const largeMeta: TerrainMeta = {
      width: 65,
      height: 65,
      minX: -3000,
      maxX: 3000,
      minZ: -3000,
      maxZ: 3000,
      minElev: 650,
      maxElev: 1200,
      campusOriginElev: 720,
    }
    const grid = makeSlopedGrid(largeMeta.width, largeMeta.height, largeMeta, (x, z) => {
      const mountain = Math.max(0, (-x - 800) / 2200)
      return 720 + 400 * mountain * mountain + 60 * Math.sin(z * 0.002)
    })
    const sampler = createTerrainSampler(grid, largeMeta, [], [])

    const highGroup = buildTerrainGroup(sampler, 'high')
    const lowGroup = buildTerrainGroup(sampler, 'low')

    expect(highGroup).toBeInstanceOf(THREE.Group)
    const highMeshes = highGroup.children.filter((c): c is THREE.Mesh => c instanceof THREE.Mesh)
    const lowMeshes = lowGroup.children.filter((c): c is THREE.Mesh => c instanceof THREE.Mesh)
    expect(highMeshes.length).toBeGreaterThanOrEqual(2)
    expect(lowMeshes.length).toBeGreaterThanOrEqual(2)

    const countTris = (meshes: THREE.Mesh[]) =>
      meshes.reduce((sum, mesh) => {
        const index = mesh.geometry.getIndex()
        const pos = mesh.geometry.getAttribute('position')
        return sum + (index ? index.count / 3 : pos.count / 3)
      }, 0)

    expect(countTris(highMeshes)).toBeGreaterThan(countTris(lowMeshes))
    for (const mesh of highMeshes) {
      expect(mesh.geometry.getAttribute('color')).toBeDefined()
      expect(mesh.geometry.getAttribute('normal')).toBeDefined()
    }
  })

  it('decodes real data/terrain.png and data/terrain-meta.json within Dujiangyan/Qingcheng elevation range', async () => {
    const root = process.cwd()
    const pngBuf = await readFile(path.join(root, 'data/terrain.png'))
    const metaRaw = await readFile(path.join(root, 'data/terrain-meta.json'), 'utf8')
    const editsRaw = await readFile(path.join(root, 'data/terrain-edits.json'), 'utf8')

    // 控制包体体积 < 200 KB
    expect(pngBuf.byteLength).toBeLessThan(200 * 1024)

    const metaData = JSON.parse(metaRaw) as TerrainMeta
    const editsData = JSON.parse(editsRaw) as TerrainEdit[]
    const arrayBuffer = pngBuf.buffer.slice(pngBuf.byteOffset, pngBuf.byteOffset + pngBuf.byteLength)
    const heightGrid = await decodeTerrainPng(arrayBuffer)

    expect(heightGrid).toBeInstanceOf(Uint16Array)
    expect(heightGrid.length).toBe(metaData.width * metaData.height)

    // 成都东软学院（都江堰青城山麓）海拔合理区间：600 m ~ 950 m
    expect(metaData.campusOriginElev).toBeGreaterThanOrEqual(600)
    expect(metaData.campusOriginElev).toBeLessThanOrEqual(950)
    expect(metaData.maxElev).toBeGreaterThan(metaData.minElev)

    // 覆盖校园 ±700 m 与远景青城山 ±3000 m
    expect(metaData.minX).toBeLessThanOrEqual(-3000)
    expect(metaData.maxX).toBeGreaterThanOrEqual(3000)
    expect(metaData.minZ).toBeLessThanOrEqual(-3000)
    expect(metaData.maxZ).toBeGreaterThanOrEqual(3000)

    const sampler = createTerrainSampler(heightGrid, metaData, editsData, [])
    const originLocalY = sampler.heightAt(0, 0)
    expect(Number.isFinite(originLocalY)).toBe(true)
    expect(Math.abs(originLocalY)).toBeLessThan(1.5)

    // 远景青城山方向应显著高于校园中心
    expect(metaData.maxElev - metaData.campusOriginElev).toBeGreaterThan(50)
  })

  it('keeps building pad boundaries continuous when sharing an edge with a plaza or entering a road skirt', () => {
    // 自然斜坡，同时在建筑南侧共边设置高差显著的广场，北侧设置过渡带侵入建筑基底的道路
    const grid = makeSlopedGrid(meta.width, meta.height, meta, (x, z) => 720 + 0.1 * x + 0.15 * z)
    const pad: Point2D[] = [
      { x: -15, z: -10 },
      { x: 15, z: -10 },
      { x: 15, z: 0 },
      { x: -15, z: 0 },
    ]
    const edits: TerrainEdit[] = [
      {
        kind: 'road-smooth',
        id: 'adj-road',
        line: [
          { x: -40, z: -15 },
          { x: 40, z: -15 },
        ],
        width: 6,
        blendMeters: 8, // 过渡带覆盖到 z = -4，深入建筑基底内部
      },
      {
        kind: 'plaza',
        id: 'shared-edge-plaza',
        polygon: [
          { x: -20, z: 0 }, // 与建筑南边 z = 0 共边
          { x: 20, z: 0 },
          { x: 20, z: 25 },
          { x: -20, z: 25 },
        ],
        elevation: 3.0, // 明显高于建筑质心自然高度
        blendMeters: 6,
      },
    ]

    const sampler = createTerrainSampler(grid, meta, edits, [pad])

    // 建筑基底内部任意点必须严格平坦（不受道路过渡带或广场共边影响）
    const padH = sampler.heightAt(0, -5)
    expect(Math.abs(sampler.heightAt(-14.9, -9.9) - padH)).toBeLessThan(1e-4)
    expect(Math.abs(sampler.heightAt(14.9, -0.1) - padH)).toBeLessThan(1e-4)
    expect(Math.abs(sampler.heightAt(0, 0) - padH)).toBeLessThan(1e-4)

    // 跨过南侧共边（z = 0）与北侧道路过渡带边（z = -10）1 cm 时必须连续无垂直台阶
    expect(Math.abs(sampler.heightAt(0, 0.01) - padH)).toBeLessThan(0.01)
    expect(Math.abs(sampler.heightAt(0, -10.01) - padH)).toBeLessThan(0.01)
    expect(Math.abs(sampler.heightAt(15.01, -5) - padH)).toBeLessThan(0.01)
    expect(Math.abs(sampler.heightAt(-15.01, -5) - padH)).toBeLessThan(0.01)

    // 远离过渡带后广场仍保持目标标高 3.0
    expect(Math.abs(sampler.heightAt(0, 15) - 3.0)).toBeLessThan(1e-4)
  })

  it('keeps real campus buildings (b-gate, b-lake-corridor) and plaza-central flat and boundary-continuous', async () => {
    const root = process.cwd()
    const [pngBuf, metaRaw, editsRaw, campusRaw] = await Promise.all([
      readFile(path.join(root, 'data/terrain.png')),
      readFile(path.join(root, 'data/terrain-meta.json'), 'utf8'),
      readFile(path.join(root, 'data/terrain-edits.json'), 'utf8'),
      readFile(path.join(root, 'data/campus.geojson'), 'utf8'),
    ])
    const metaData = JSON.parse(metaRaw) as TerrainMeta
    const editsData = JSON.parse(editsRaw) as TerrainEdit[]
    const campus = parseCampusGeoJSON(JSON.parse(campusRaw))
    const arrayBuffer = pngBuf.buffer.slice(pngBuf.byteOffset, pngBuf.byteOffset + pngBuf.byteLength)
    const heightGrid = await decodeTerrainPng(arrayBuffer)
    const buildingPads = campus.buildings.map((b) => b.ring)
    const sampler = createTerrainSampler(heightGrid, metaData, editsData, buildingPads)

    // 1. plaza-central 内部（含原 road-gate-axis 横穿中心轴线）必须严格平坦，无斜坡沟槽
    const plazaCentralH = sampler.heightAt(-74.09, -155.28)
    const plazaSamples: Point2D[] = [
      { x: -66.0, z: -150.0 },
      { x: -78.0, z: -140.0 },
      { x: -58.0, z: -180.0 },
      { x: -85.0, z: -125.0 },
      { x: -70.0, z: -175.0 },
    ]
    for (const pt of plazaSamples) {
      expect(Math.abs(sampler.heightAt(pt.x, pt.z) - plazaCentralH)).toBeLessThan(1e-4)
    }

    // 2. plaza-gate-apron 内部未与建筑重叠区域也应严格平坦
    const gateApronH = sampler.heightAt(-54.06, -268.51)
    for (const pt of [
      { x: -62.0, z: -265.0 },
      { x: -45.0, z: -268.0 },
      { x: -55.0, z: -274.0 },
    ]) {
      expect(Math.abs(sampler.heightAt(pt.x, pt.z) - gateApronH)).toBeLessThan(1e-4)
    }

    // 3. b-gate 内部平坦且跨越四条边（含与 plaza-gate-apron 交界、邻近 osm-road-495968319）无台阶跳变
    const bGate = campus.buildings.find((b) => b.id === 'b-gate')
    expect(bGate).toBeDefined()
    const gateH = sampler.heightAt(bGate!.center.x, bGate!.center.z)
    const gateRing = bGate!.ring
    for (let i = 0; i < gateRing.length; i++) {
      const a = gateRing[i]
      const b = gateRing[(i + 1) % gateRing.length]
      const mx = (a.x + b.x) * 0.5
      const mz = (a.z + b.z) * 0.5
      const dx = b.x - a.x
      const dz = b.z - a.z
      const len = Math.hypot(dx, dz)
      const nx = -dz / len
      const nz = dx / len
      // 边中点向内外各探测 1 cm，检查高差连续无垂直台阶
      const hIn = sampler.heightAt(mx - nx * 0.01, mz - nz * 0.01)
      const hOut = sampler.heightAt(mx + nx * 0.01, mz + nz * 0.01)
      expect(Math.abs(sampler.heightAt(mx, mz) - gateH)).toBeLessThan(1e-4)
      expect(Math.abs(hOut - hIn)).toBeLessThan(0.01)
    }

    // 4. b-lake-corridor 位于 plaza-lake-promenade 内，应自然继承广场标高并无缝衔接
    const bLake = campus.buildings.find((b) => b.id === 'b-lake-corridor')
    expect(bLake).toBeDefined()
    const lakeCorridorH = sampler.heightAt(bLake!.center.x, bLake!.center.z)
    const promenadeOutsideH = sampler.heightAt(-110, 18)
    expect(Math.abs(lakeCorridorH - promenadeOutsideH)).toBeLessThan(1e-4)
  })

  it('flattens North and South lake basins below plaza-lake-promenade with vertex elevation spread < 0.15 m', async () => {
    const root = process.cwd()
    const [pngBuf, metaRaw, editsRaw, campusRaw] = await Promise.all([
      readFile(path.join(root, 'data/terrain.png')),
      readFile(path.join(root, 'data/terrain-meta.json'), 'utf8'),
      readFile(path.join(root, 'data/terrain-edits.json'), 'utf8'),
      readFile(path.join(root, 'data/campus.geojson'), 'utf8'),
    ])
    const metaData = JSON.parse(metaRaw) as TerrainMeta
    const editsData = JSON.parse(editsRaw) as TerrainEdit[]
    const campus = parseCampusGeoJSON(JSON.parse(campusRaw))
    const arrayBuffer = pngBuf.buffer.slice(pngBuf.byteOffset, pngBuf.byteOffset + pngBuf.byteLength)
    const heightGrid = await decodeTerrainPng(arrayBuffer)
    const sampler = createTerrainSampler(
      heightGrid,
      metaData,
      editsData,
      campus.buildings.map((b) => b.ring),
    )

    const pointInPoly = (x: number, z: number, ring: Point2D[]): boolean => {
      let inside = false
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const xi = ring[i].x
        const zi = ring[i].z
        const xj = ring[j].x
        const zj = ring[j].z
        if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) {
          inside = !inside
        }
      }
      return inside
    }

    const prom = campus.plazas.find((p) => p.id === 'plaza-lake-promenade')
    expect(prom).toBeDefined()
    const promY = sampler.heightAt(prom!.center.x, prom!.center.z)

    for (const waterId of ['osm-water-1214072214', 'osm-water-1214072213']) {
      const water = campus.waters.find((w) => w.id === waterId)
      expect(water).toBeDefined()
      let minX = Infinity
      let maxX = -Infinity
      let minZ = Infinity
      let maxZ = -Infinity
      const ys: number[] = []
      for (const p of water!.ring) {
        if (p.x < minX) minX = p.x
        if (p.x > maxX) maxX = p.x
        if (p.z < minZ) minZ = p.z
        if (p.z > maxZ) maxZ = p.z
        ys.push(sampler.heightAt(p.x, p.z))
      }
      for (let x = minX; x <= maxX; x += 3) {
        for (let z = minZ; z <= maxZ; z += 3) {
          if (pointInPoly(x, z, water!.ring)) {
            ys.push(sampler.heightAt(x, z))
          }
        }
      }
      const minY = Math.min(...ys)
      const maxY = Math.max(...ys)
      const spread = maxY - minY
      expect(spread, `${waterId} 湖盆波幅应 < 0.15 m（实际 ${spread.toFixed(4)} m）`).toBeLessThan(0.15)
      // 湖面应低于湖心观景平台，保证观景平台与连廊干燥不淹水
      expect(maxY, `${waterId} 湖面应低于 plaza-lake-promenade`).toBeLessThan(promY - 0.15)

      // 湖岸外扩过渡带（覆盖 blendMeters 至邻近广场/道路）相邻 1 m 采样平滑无陡坎突跳
      let area = 0
      for (let i = 0; i < water!.ring.length; i++) {
        const a = water!.ring[i]
        const b = water!.ring[(i + 1) % water!.ring.length]
        area += a.x * b.z - b.x * a.z
      }
      const outSign = area < 0 ? 1 : -1
      let maxShoreStep = 0
      for (let i = 0; i < water!.ring.length; i++) {
        const a = water!.ring[i]
        const b = water!.ring[(i + 1) % water!.ring.length]
        const dx = b.x - a.x
        const dz = b.z - a.z
        const len = Math.hypot(dx, dz) || 1
        const nx = (-dz * outSign) / len
        const nz = (dx * outSign) / len
        const mx = (a.x + b.x) * 0.5
        const mz = (a.z + b.z) * 0.5
        let prevY = sampler.heightAt(mx, mz)
        for (let step = 1; step <= 12; step++) {
          const y = sampler.heightAt(mx + nx * step, mz + nz * step)
          maxShoreStep = Math.max(maxShoreStep, Math.abs(y - prevY))
          prevY = y
        }
      }
      expect(
        maxShoreStep,
        `${waterId} 湖岸过渡带 1 m 最大步进高差过大 (${maxShoreStep.toFixed(4)} m)`,
      ).toBeLessThan(0.6)
    }

    // 验证实际构建的 ground-waters 网格两处湖面顶点各自保持近似水平（波幅 < 0.15 m）
    const ground = buildGround({
      data: campus,
      terrain: sampler,
      collision: new CollisionWorld(16),
      quality: 'high',
    })
    const waterMesh = ground.children.find(
      (c): c is THREE.Mesh => c instanceof THREE.Mesh && c.name === 'ground-waters',
    )
    expect(waterMesh).toBeDefined()
    const pos = waterMesh!.geometry.getAttribute('position')
    const northYs: number[] = []
    const southYs: number[] = []
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i)
      const z = pos.getZ(i)
      if (z < 0) northYs.push(y)
      else southYs.push(y)
    }
    expect(northYs.length).toBeGreaterThan(0)
    expect(southYs.length).toBeGreaterThan(0)
    expect(Math.max(...northYs) - Math.min(...northYs)).toBeLessThan(0.15)
    expect(Math.max(...southYs) - Math.min(...southYs)).toBeLessThan(0.15)
    expect(Math.max(...northYs)).toBeLessThan(promY)
    expect(Math.max(...southYs)).toBeLessThan(promY)
  })
})
