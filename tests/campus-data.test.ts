import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  LANDMARK_IDS,
  parseCampusGeoJSON,
  validateCampusGeoJSON,
} from '../src/core/campus-schema'
import { distanceMeters, type Point2D } from '../src/core/geo'

const CAMPUS_GEOJSON_PATH = path.resolve(process.cwd(), 'data/campus.geojson')

function pointInRing(p: Point2D, ring: Point2D[]): boolean {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]
    const b = ring[j]
    const intersects =
      a.z > p.z !== b.z > p.z && p.x < ((b.x - a.x) * (p.z - a.z)) / (b.z - a.z) + a.x
    if (intersects) inside = !inside
  }
  return inside
}

function pointToSegmentDist(p: Point2D, a: Point2D, b: Point2D): number {
  const dx = b.x - a.x
  const dz = b.z - a.z
  const lenSq = dx * dx + dz * dz
  if (lenSq === 0) return distanceMeters(p, a)
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / lenSq))
  return distanceMeters(p, { x: a.x + t * dx, z: a.z + t * dz })
}

function makeBaseCollection(features: unknown[]) {
  return {
    type: 'FeatureCollection',
    properties: {
      origin: { lat: 30.89104, lon: 103.59456 },
    },
    features,
  }
}

function makeBuildingFeature(overrides: Record<string, unknown> = {}) {
  return {
    type: 'Feature',
    properties: {
      id: 'b-1',
      kind: 'building',
      name: '测试教学楼',
      aliases: [],
      floors: 4,
      heightSource: 'estimated',
      style: 'academic',
      roof: 'flat',
      ...(overrides.properties as Record<string, unknown> | undefined),
    },
    geometry: overrides.geometry ?? {
      type: 'Polygon',
      coordinates: [
        [
          [103.5945, 30.891],
          [103.5948, 30.891],
          [103.5948, 30.8913],
          [103.5945, 30.8913],
          [103.5945, 30.891],
        ],
      ],
    },
  }
}

describe('validateCampusGeoJSON', () => {
  it('accepts a valid building feature collection', () => {
    const result = validateCampusGeoJSON(makeBaseCollection([makeBuildingFeature()]))
    expect(result.ok).toBe(true)
    expect(result.errors).toEqual([])
  })

  it('rejects unclosed polygon', () => {
    const fc = makeBaseCollection([
      makeBuildingFeature({
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [103.5945, 30.891],
              [103.5948, 30.891],
              [103.5948, 30.8913],
              [103.5945, 30.8913],
            ],
          ],
        },
      }),
    ])
    const result = validateCampusGeoJSON(fc)
    expect(result.ok).toBe(false)
    expect(result.errors.some((e) => e.includes('未闭合'))).toBe(true)
  })

  it('rejects self-intersecting polygon (bowtie)', () => {
    const fc = makeBaseCollection([
      makeBuildingFeature({
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [103.5945, 30.891],
              [103.5948, 30.8913],
              [103.5948, 30.891],
              [103.5945, 30.8913],
              [103.5945, 30.891],
            ],
          ],
        },
      }),
    ])
    const result = validateCampusGeoJSON(fc)
    expect(result.ok).toBe(false)
    expect(result.errors.some((e) => e.includes('自相交'))).toBe(true)
  })

  it('rejects duplicate ids', () => {
    const fc = makeBaseCollection([
      makeBuildingFeature({ properties: { id: 'dup-id' } }),
      makeBuildingFeature({ properties: { id: 'dup-id', name: '另一栋楼' } }),
    ])
    const result = validateCampusGeoJSON(fc)
    expect(result.ok).toBe(false)
    expect(result.errors.some((e) => e.includes('重复'))).toBe(true)
  })

  it('rejects missing heightSource', () => {
    const feature = makeBuildingFeature()
    delete (feature.properties as Record<string, unknown>).heightSource
    const result = validateCampusGeoJSON(makeBaseCollection([feature]))
    expect(result.ok).toBe(false)
    expect(result.errors.some((e) => e.includes('heightSource'))).toBe(true)
  })

  it('rejects non-positive floors', () => {
    const result = validateCampusGeoJSON(
      makeBaseCollection([makeBuildingFeature({ properties: { floors: 0 } })]),
    )
    expect(result.ok).toBe(false)
    expect(result.errors.some((e) => e.includes('floors'))).toBe(true)
  })

  it('parses valid GeoJSON into metric CampusData', () => {
    const fc = makeBaseCollection([
      makeBuildingFeature({ properties: { id: 'b-metric', floors: 5 } }),
      {
        type: 'Feature',
        properties: {
          id: 'r-1',
          kind: 'road',
          name: '主干道',
          width: 8,
        },
        geometry: {
          type: 'LineString',
          coordinates: [
            [103.59456, 30.89104],
            [103.59556, 30.89104],
          ],
        },
      },
      {
        type: 'Feature',
        properties: {
          id: 'gate',
          kind: 'landmark-anchor',
          name: '东软大门',
          aliases: ['校门'],
          tier: 'hero',
          landingPoint: [103.59456, 30.89104],
          landingYaw: 0,
        },
        geometry: {
          type: 'Point',
          coordinates: [103.59456, 30.89104],
        },
      },
    ])
    const data = parseCampusGeoJSON(fc)
    expect(data.buildings).toHaveLength(1)
    expect(data.buildings[0].floors).toBe(5)
    expect(data.roads).toHaveLength(1)
    expect(data.roads[0].points[0].x).toBeCloseTo(0, 6)
    expect(data.roads[0].points[1].x).toBeGreaterThan(90)
    expect(data.landmarks).toHaveLength(1)
    expect(data.landmarks[0].landingPoint.x).toBeCloseTo(0, 6)
  })

  it('deduplicates consecutive duplicate polygon vertices consistently across validate and parse', () => {
    const fc = makeBaseCollection([
      makeBuildingFeature({
        properties: { id: 'b-dedup' },
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [103.5945, 30.891],
              [103.5945, 30.891],
              [103.5948, 30.891],
              [103.5948, 30.8913],
              [103.5948, 30.8913],
              [103.5945, 30.8913],
              [103.5945, 30.891],
              [103.5945, 30.891],
            ],
          ],
        },
      }),
    ])
    const validation = validateCampusGeoJSON(fc)
    expect(validation.ok).toBe(true)
    const data = parseCampusGeoJSON(fc)
    const ring = data.buildings[0].ring
    expect(ring).toHaveLength(4)
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]
      const b = ring[(i + 1) % ring.length]
      expect(distanceMeters(a, b)).toBeGreaterThan(1e-6)
    }
  })
})

describe('data/campus.geojson', () => {
  it('passes validateCampusGeoJSON and satisfies campus invariants', () => {
    const raw = JSON.parse(readFileSync(CAMPUS_GEOJSON_PATH, 'utf8'))
    const result = validateCampusGeoJSON(raw)
    expect(result.errors).toEqual([])
    expect(result.ok).toBe(true)

    const campus = parseCampusGeoJSON(raw)
    expect(campus.buildings.length).toBeGreaterThanOrEqual(10)
    expect(campus.roads.length).toBeGreaterThanOrEqual(1)
    expect(campus.waters.length).toBeGreaterThanOrEqual(1)
    expect(campus.plazas.length).toBeGreaterThanOrEqual(1)
    expect(campus.greens.length).toBeGreaterThanOrEqual(1)

    for (const b of campus.buildings) {
      expect(b.floors).toBeGreaterThan(0)
      expect(['estimated', 'confirmed']).toContain(b.heightSource)
      for (const p of b.ring) {
        expect(Math.abs(p.x)).toBeLessThanOrEqual(650)
        expect(Math.abs(p.z)).toBeLessThanOrEqual(650)
      }
    }

    const landmarkIds = campus.landmarks.map((l) => l.id)
    for (const id of LANDMARK_IDS) {
      expect(landmarkIds).toContain(id)
    }

    const allAliases = campus.landmarks.flatMap((l) => [l.name, ...l.aliases])
    for (const alias of ['华天', '图书馆', 'SOVO', '东软大门']) {
      expect(allAliases.some((a) => a.includes(alias))).toBe(true)
    }

    const mediumIds = campus.landmarks.filter((l) => l.tier === 'medium').map((l) => l.id).sort()
    expect(mediumIds).toEqual(['activity-center', 'gym'])

    // Every landmark landingPoint must lie outside buildings and waters, near a road
    for (const lm of campus.landmarks) {
      for (const b of campus.buildings) {
        expect(pointInRing(lm.landingPoint, b.ring), `${lm.id} landing inside ${b.id}`).toBe(false)
      }
      for (const w of campus.waters) {
        expect(pointInRing(lm.landingPoint, w.ring), `${lm.id} landing inside water ${w.id}`).toBe(false)
      }
      const minRoadDist = Math.min(
        ...campus.roads.flatMap((r) =>
          r.points.slice(0, -1).map((p, i) => pointToSegmentDist(lm.landingPoint, p, r.points[i + 1])),
        ),
      )
      expect(minRoadDist, `${lm.id} landing too far from road`).toBeLessThanOrEqual(25)
    }

    // Road graph connectivity from gate to every landmark
    const key = (p: Point2D) => `${p.x.toFixed(1)},${p.z.toFixed(1)}`
    const adj = new Map<string, Set<string>>()
    const nodes = new Map<string, Point2D>()
    const addEdge = (a: Point2D, b: Point2D) => {
      const ka = key(a)
      const kb = key(b)
      nodes.set(ka, a)
      nodes.set(kb, b)
      if (!adj.has(ka)) adj.set(ka, new Set())
      if (!adj.has(kb)) adj.set(kb, new Set())
      adj.get(ka)!.add(kb)
      adj.get(kb)!.add(ka)
    }
    for (const r of campus.roads) {
      for (let i = 0; i < r.points.length - 1; i++) {
        addEdge(r.points[i], r.points[i + 1])
      }
    }
    // Also connect road vertices within 12m (T-junctions / near-snaps)
    const nodeEntries = [...nodes.entries()]
    for (let i = 0; i < nodeEntries.length; i++) {
      for (let j = i + 1; j < nodeEntries.length; j++) {
        if (distanceMeters(nodeEntries[i][1], nodeEntries[j][1]) <= 12) {
          adj.get(nodeEntries[i][0])!.add(nodeEntries[j][0])
          adj.get(nodeEntries[j][0])!.add(nodeEntries[i][0])
        }
      }
    }
    const nearestNode = (p: Point2D) => {
      let best = nodeEntries[0][0]
      let bestD = Infinity
      for (const [k, pt] of nodeEntries) {
        const d = distanceMeters(p, pt)
        if (d < bestD) {
          bestD = d
          best = k
        }
      }
      return best
    }
    const gate = campus.landmarks.find((l) => l.id === 'gate')!
    const visited = new Set<string>()
    const queue = [nearestNode(gate.landingPoint)]
    visited.add(queue[0])
    while (queue.length > 0) {
      const cur = queue.shift()!
      for (const nxt of adj.get(cur) ?? []) {
        if (!visited.has(nxt)) {
          visited.add(nxt)
          queue.push(nxt)
        }
      }
    }
    for (const lm of campus.landmarks) {
      const target = nearestNode(lm.landingPoint)
      expect(visited.has(target), `road graph disconnected: gate -> ${lm.id}`).toBe(true)
    }
  })
})
