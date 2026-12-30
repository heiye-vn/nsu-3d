import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseCampusGeoJSON } from '../src/core/campus-schema'
import { createBuildContext, type BoxOptions } from '../src/core/build-context'
import {
  createTerrainSampler,
  decodeTerrainPng,
  type TerrainEdit,
  type TerrainMeta,
} from '../src/core/terrain'
import { ALL_LANDMARKS } from '../src/landmarks/index'
import { computeLandmarkPlacement } from '../src/landmarks/types'

interface TrackedBox {
  x0: number
  x1: number
  y0: number
  y1: number
  z0: number
  z1: number
  matKey: string
}

const DATA_DIR = resolve(process.cwd(), 'data')
const COPLANAR_EPS_M = 0.004
const MIN_OVERLAP_AREA_M2 = 1.0

describe('全校 11 地标防共面 Z-fighting 回归检查', () => {
  it('任意地标不同材质盒体之间不得存在面积 >= 1.0 m² 的共面重叠（TOP / FRONT / BACK / LEFT / RIGHT）', async () => {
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

    const violations: string[] = []

    for (const lm of ALL_LANDMARKS) {
      const placement = computeLandmarkPlacement({ id: lm.id, data, terrain })
      const ctx = createBuildContext({
        name: `coplanar-${lm.id}`,
        origin: { x: placement.center.x, y: 0, z: placement.center.z },
        yaw: placement.yaw,
      })

      const boxes: TrackedBox[] = []
      const origBox = ctx.box.bind(ctx)
      const wrappedCtx = Object.create(ctx) as typeof ctx
      wrappedCtx.box = (o: BoxOptions) => {
        if (!o.yaw || Math.abs(o.yaw) < 1e-4) {
          boxes.push({
            x0: o.x - o.w * 0.5,
            x1: o.x + o.w * 0.5,
            y0: o.y - o.h * 0.5,
            y1: o.y + o.h * 0.5,
            z0: o.z - o.d * 0.5,
            z1: o.z + o.d * 0.5,
            matKey: typeof o.material === 'number' ? `0x${o.material.toString(16)}` : o.material.uuid,
          })
        }
        return origBox(o)
      }

      const disposables: import('three').BufferGeometry[] = []
      lm.build({ ctx: wrappedCtx, placement, terrain, quality: 'high', disposables })
      ctx.finish()
      for (const g of disposables) g.dispose()

      for (let i = 0; i < boxes.length; i++) {
        const a = boxes[i]
        for (let j = i + 1; j < boxes.length; j++) {
          const b = boxes[j]
          if (a.matKey === b.matKey) continue

          if (Math.abs(a.y1 - b.y1) < COPLANAR_EPS_M) {
            const ox = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)
            const oz = Math.min(a.z1, b.z1) - Math.max(a.z0, b.z0)
            if (ox > 0.1 && oz > 0.1 && ox * oz >= MIN_OVERLAP_AREA_M2) {
              violations.push(
                `${lm.id} TOP y=${a.y1.toFixed(3)} area=${(ox * oz).toFixed(1)}m² (${a.matKey} vs ${b.matKey})`,
              )
            }
          }

          for (const [key, face] of [
            ['z1', 'FRONT'],
            ['z0', 'BACK'],
          ] as const) {
            if (Math.abs(a[key] - b[key]) < COPLANAR_EPS_M) {
              const ox = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)
              const oy = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0)
              if (ox > 0.1 && oy > 0.1 && ox * oy >= MIN_OVERLAP_AREA_M2) {
                violations.push(
                  `${lm.id} ${face} z=${a[key].toFixed(3)} area=${(ox * oy).toFixed(1)}m² (${a.matKey} vs ${b.matKey})`,
                )
              }
            }
          }

          for (const [key, face] of [
            ['x1', 'RIGHT'],
            ['x0', 'LEFT'],
          ] as const) {
            if (Math.abs(a[key] - b[key]) < COPLANAR_EPS_M) {
              const oz = Math.min(a.z1, b.z1) - Math.max(a.z0, b.z0)
              const oy = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0)
              if (oz > 0.1 && oy > 0.1 && oz * oy >= MIN_OVERLAP_AREA_M2) {
                violations.push(
                  `${lm.id} ${face} x=${a[key].toFixed(3)} area=${(oz * oy).toFixed(1)}m² (${a.matKey} vs ${b.matKey})`,
                )
              }
            }
          }
        }
      }
    }

    expect(violations, `发现共面 Z-fighting 冲突:\n${violations.join('\n')}`).toEqual([])
  })
})
