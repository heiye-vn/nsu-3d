import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'
import {
  addBench,
  addCurtainWallBlock,
  addEntranceCanopy,
  addLampPost,
  addSignBoard,
  computeSignTextureSize,
  createSignTexture,
} from '../src/builders/architectural'
import {
  addChuanxiPavilion,
  addChuanxiRoof,
  addCorridorBay,
  addStoneSteps,
} from '../src/builders/chuanxi'
import { createBuildContext } from '../src/core/build-context'
import { LANDMARK_IDS, parseCampusGeoJSON } from '../src/core/campus-schema'
import {
  createTerrainSampler,
  decodeTerrainPng,
  type TerrainEdit,
  type TerrainMeta,
} from '../src/core/terrain'
import {
  compassYawBetween,
  computeLandmarkPlacement,
  localToWorldXZ,
} from '../src/landmarks/types'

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

function assertValidBatchedGroup(group: THREE.Group): {
  meshes: number
  vertices: number
  triangles: number
  box: THREE.Box3
} {
  let meshes = 0
  let vertices = 0
  let triangles = 0
  const box = new THREE.Box3()

  group.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return
    meshes++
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
    vertices += pos.count
    const idx = obj.geometry.getIndex()
    triangles += idx ? idx.count / 3 : pos.count / 3
    obj.geometry.computeBoundingBox()
    if (obj.geometry.boundingBox) {
      box.union(obj.geometry.boundingBox)
    }
  })

  expect(meshes).toBeGreaterThan(0)
  expect(vertices).toBeGreaterThan(0)
  expect(triangles).toBeGreaterThan(0)
  return { meshes, vertices, triangles, box }
}

describe('computeLandmarkPlacement & coordinate helpers', () => {
  it('computes finite valid placements for all 11 landmarks with +Z facing landingPoint', async () => {
    const { data, terrain } = await loadRealCampus()

    for (const id of LANDMARK_IDS) {
      const p = computeLandmarkPlacement({ id, data, terrain })
      expect(p.id).toBe(id)
      expect(Number.isFinite(p.center.x)).toBe(true)
      expect(Number.isFinite(p.center.z)).toBe(true)
      expect(Number.isFinite(p.width)).toBe(true)
      expect(Number.isFinite(p.depth)).toBe(true)
      expect(p.width).toBeGreaterThan(0)
      expect(p.depth).toBeGreaterThan(0)
      expect(Number.isFinite(p.yaw)).toBe(true)
      expect(Number.isFinite(p.baseY)).toBe(true)
      expect(Number.isFinite(p.minGroundY)).toBe(true)
      expect(p.minGroundY).toBeLessThanOrEqual(p.baseY + 1e-6)
      expect(Number.isFinite(p.floors)).toBe(true)
      expect(Number.isFinite(p.height)).toBe(true)

      if (id === 'track') {
        expect(p.polygon?.id).toBe('plaza-track')
        expect(p.building).toBeUndefined()
      } else if (id === 'plaza') {
        expect(p.polygon?.id).toBe('plaza-central')
        expect(p.building).toBeUndefined()
      } else {
        expect(p.building).toBeDefined()
        expect(p.polygon).toBeDefined()
        expect(p.floors).toBeGreaterThan(0)
        expect(p.height).toBeGreaterThan(0)
      }

      // local +Z must point toward anchor.landingPoint
      const front = localToWorldXZ(p, 0, 1)
      const fwdX = front.x - p.center.x
      const fwdZ = front.z - p.center.z
      const toLandX = p.anchor.landingPoint.x - p.center.x
      const toLandZ = p.anchor.landingPoint.z - p.center.z
      expect(fwdX * toLandX + fwdZ * toLandZ).toBeGreaterThan(0)
    }
  })

  it('computes localToWorldXZ and compassYawBetween consistently across cardinal directions', () => {
    expect(compassYawBetween({ x: 0, z: 0 }, { x: 0, z: -10 })).toBeCloseTo(0, 6)
    expect(compassYawBetween({ x: 0, z: 0 }, { x: 10, z: 0 })).toBeCloseTo(Math.PI / 2, 6)
    expect(Math.abs(compassYawBetween({ x: 0, z: 0 }, { x: 0, z: 10 }))).toBeCloseTo(Math.PI, 6)
    expect(compassYawBetween({ x: 0, z: 0 }, { x: -10, z: 0 })).toBeCloseTo(-Math.PI / 2, 6)

    const placement = {
      id: 'gate' as const,
      anchor: {
        id: 'gate' as const,
        name: 'gate',
        aliases: [],
        tier: 'hero' as const,
        center: { x: 10, z: 20 },
        landingPoint: { x: 20, z: 20 },
        landingYaw: -Math.PI / 2,
      },
      center: { x: 10, z: 20 },
      width: 18,
      depth: 8,
      yaw: Math.PI / 2,
      baseY: 0,
      minGroundY: 0,
      floors: 1,
      height: 3.6,
    }
    const front = localToWorldXZ(placement, 0, 5)
    expect(front.x).toBeCloseTo(15, 5)
    expect(front.z).toBeCloseTo(20, 5)
    const right = localToWorldXZ(placement, 5, 0)
    expect(right.x).toBeCloseTo(10, 5)
    expect(right.z).toBeCloseTo(15, 5)
  })
})

describe('chuanxi architectural builders', () => {
  it('builds addChuanxiRoof into a single batched vertexColors mesh with sweeping eaves', () => {
    const ctx = createBuildContext({ name: 'test-roof' })
    addChuanxiRoof(ctx, {
      baseY: 4,
      width: 18,
      depth: 8,
      height: 3.2,
      eave: 1.4,
      upturn: 0.7,
    })
    const group = ctx.finish()
    const stats = assertValidBatchedGroup(group)
    expect(stats.meshes).toBe(1)
    expect(stats.box.min.y).toBeLessThan(4.1)
    expect(stats.box.max.y).toBeGreaterThan(7.2)
    expect(stats.box.max.x - stats.box.min.x).toBeGreaterThan(20)
    expect(stats.box.max.z - stats.box.min.z).toBeGreaterThan(10)
  })

  it('keeps flying-eave rafters flush against the upturned soffit curve at corners', () => {
    const rawCtx = createBuildContext({ name: 'rafter-flush' })
    const meshes: THREE.BufferGeometry[] = []
    const wrappedCtx = {
      ...rawCtx,
      mesh: (...args: Parameters<typeof rawCtx.mesh>) => {
        meshes.push(args[0])
        return rawCtx.mesh(...args)
      },
    }

    const width = 18
    const depth = 8
    const eave = 1.4
    const upturn = 0.9
    addChuanxiRoof(wrappedCtx, {
      baseY: 0,
      width,
      depth,
      eave,
      upturn,
    })

    // addChuanxiRoof 注册顺序：tileGeom, soffitGeom, ridgeGeom
    const soffitGeom = meshes[1]
    expect(soffitGeom).toBeDefined()
    const pos = soffitGeom.getAttribute('position')
    const hL = width * 0.5 + eave
    const hS = depth * 0.5 + eave
    const rafterX = hL - 0.35
    const expectedCornerY = upturn * Math.pow(rafterX / hL, 2.8)

    // 检查最外角椽条外端（|x| 接近 hL - 0.35，z 接近 +hS - 0.04）的高度与封底木檐贴合
    const tipYs: number[] = []
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i)
      const vy = pos.getY(i)
      const vz = pos.getZ(i)
      if (Math.abs(vx - rafterX) <= 0.08 && Math.abs(vz - (hS - 0.04)) <= 0.08) {
        tipYs.push(vy)
      }
    }
    expect(tipYs.length).toBeGreaterThan(0)
    const maxTipY = Math.max(...tipYs)
    const minTipY = Math.min(...tipYs)
    expect(Math.abs(maxTipY - (expectedCornerY + 0.01))).toBeLessThanOrEqual(0.03)
    expect(expectedCornerY - minTipY).toBeLessThanOrEqual(0.15)
    rawCtx.finish()
  })

  it('builds addCorridorBay, addChuanxiPavilion (4 & 8 sides), and addStoneSteps cleanly', () => {
    const corridorCtx = createBuildContext({ name: 'test-corridor' })
    addCorridorBay(corridorCtx, {
      baseY: 1,
      length: 16,
      width: 4.5,
      eaveHeight: 3.2,
      roofHeight: 1.8,
      bays: 4,
      gapBays: [1],
    })
    const corridorStats = assertValidBatchedGroup(corridorCtx.finish())
    expect(corridorStats.meshes).toBe(1)
    expect(corridorStats.box.min.y).toBeLessThan(1)
    expect(corridorStats.box.max.y).toBeGreaterThan(5.8)

    for (const sides of [4, 8] as const) {
      const pavCtx = createBuildContext({ name: `test-pav-${sides}` })
      addChuanxiPavilion(pavCtx, {
        baseY: 0,
        radius: 4.2,
        sides,
        doubleEave: sides === 8,
      })
      const pavStats = assertValidBatchedGroup(pavCtx.finish())
      expect(pavStats.meshes).toBe(1)
      expect(pavStats.box.max.y).toBeGreaterThan(5)
    }

    const stepsCtx = createBuildContext({ name: 'test-steps' })
    addStoneSteps(stepsCtx, {
      baseY: 0,
      width: 6,
      rise: 1.6,
      run: 4,
      steps: 8,
    })
    const stepsStats = assertValidBatchedGroup(stepsCtx.finish())
    expect(stepsStats.meshes).toBe(1)
    expect(stepsStats.box.max.y).toBeGreaterThanOrEqual(1.6)
  })

  it('does not dispose temporary geometries passed to ctx.mesh before finish()', () => {
    const rawCtx = createBuildContext({ name: 'chuanxi-defer' })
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

    addChuanxiRoof(wrappedCtx, { baseY: 3, width: 12, depth: 6, disposables })
    addChuanxiPavilion(wrappedCtx, { baseY: 0, radius: 4, sides: 8, doubleEave: true, disposables })

    expect(registered.length).toBeGreaterThan(0)
    expect(disposedBeforeFinish.length).toBe(0)
    rawCtx.finish()
    expect(disposedBeforeFinish.length).toBe(0)

    spy.mockRestore()
    for (const g of disposables) g.dispose()
  })
})

describe('modern architectural builders', () => {
  it('safely returns null from createSignTexture in Node without DOM', () => {
    const tex = createSignTexture({
      text: '成都东软学院',
      subtext: 'CHENGDU NEUSOFT UNIVERSITY',
      bgColor: '#1f3b5c',
      fgColor: '#ffffff',
      accentColor: '#d4a652',
    })
    expect(tex).toBeNull()
  })

  it('scales sign texture pixel dimensions to match signboard aspect ratio', () => {
    const cases = [
      { w: 10, h: 1.5 },
      { w: 2, h: 2 },
      { w: 1.5, h: 6 },
    ]
    for (const c of cases) {
      const size = computeSignTextureSize(c.w, c.h)
      expect(size.width).toBeGreaterThanOrEqual(128)
      expect(size.width).toBeLessThanOrEqual(1024)
      expect(size.height).toBeGreaterThanOrEqual(128)
      expect(size.height).toBeLessThanOrEqual(1024)
      const expectedAspect = c.w / c.h
      const actualAspect = size.width / size.height
      expect(Math.abs(actualAspect - expectedAspect) / expectedAspect).toBeLessThan(0.02)
    }

    const createdSizes: { width: number; height: number }[] = []
    const fakeCtx2d = {
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      textAlign: 'center',
      textBaseline: 'middle',
      font: '',
      globalAlpha: 1,
      fillRect: () => {},
      strokeRect: () => {},
      fillText: () => {},
    }
    vi.stubGlobal('document', {
      createElement: () => {
        const canvas = {
          width: 0,
          height: 0,
          getContext: () => {
            createdSizes.push({ width: canvas.width, height: canvas.height })
            return fakeCtx2d
          },
        }
        return canvas
      },
    })

    try {
      const ctx = createBuildContext({ name: 'test-sign-aspect' })
      addSignBoard(ctx, { y: 4, width: 10, height: 1.5, text: '成都东软学院' })
      addSignBoard(ctx, { y: 4, width: 2, height: 2, text: '校训' })
      ctx.finish()

      expect(createdSizes.length).toBe(2)
      const wideRatio = createdSizes[0].width / createdSizes[0].height
      expect(Math.abs(wideRatio - 10 / 1.5) / (10 / 1.5)).toBeLessThan(0.02)
      expect(createdSizes[1].width).toBe(createdSizes[1].height)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('builds curtain wall, signboard, entrance canopy, lamp post, and bench into valid batched mesh', () => {
    const ctx = createBuildContext({ name: 'test-arch' })
    addCurtainWallBlock(ctx, {
      x: 0,
      z: 0,
      baseY: 0,
      width: 24,
      depth: 16,
      height: 18,
      floors: 5,
    })
    addSignBoard(ctx, {
      x: 0,
      y: 6,
      z: 8.4,
      width: 8,
      height: 1.8,
      text: '华天图书馆',
      subtext: 'HUATIAN LIBRARY',
      bgColor: '#1e3a5f',
      fgColor: '#f5f0e6',
    })
    addEntranceCanopy(ctx, {
      x: 0,
      y: 4.5,
      z: 10.5,
      width: 10,
      depth: 5,
      withColumns: true,
      columnHeight: 4.5,
    })
    addLampPost(ctx, { x: -6, z: 12, baseY: 0, style: 'chuanxi' })
    addLampPost(ctx, { x: 6, z: 12, baseY: 0, style: 'modern' })
    addBench(ctx, { x: -4, z: 14, baseY: 0, withBackrest: true })

    const stats = assertValidBatchedGroup(ctx.finish())
    expect(stats.meshes).toBe(1)
    expect(stats.box.max.y).toBeGreaterThan(18)
  })
})
