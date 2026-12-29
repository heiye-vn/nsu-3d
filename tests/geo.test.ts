import { describe, expect, it } from 'vitest'
import {
  CAMPUS_ORIGIN,
  distanceMeters,
  projectLonLat,
  unprojectXZ,
} from '../src/core/geo'

describe('geo projection', () => {
  it('projects CAMPUS_ORIGIN to (0, 0)', () => {
    const p = projectLonLat(CAMPUS_ORIGIN.lon, CAMPUS_ORIGIN.lat)
    expect(p.x).toBeCloseTo(0, 9)
    expect(p.z).toBeCloseTo(0, 9)
  })

  it('supports custom origin', () => {
    const origin = { lat: 31.0, lon: 104.0 }
    const p = projectLonLat(origin.lon, origin.lat, origin)
    expect(p.x).toBeCloseTo(0, 9)
    expect(p.z).toBeCloseTo(0, 9)
  })

  it('maps +0.001 deg longitude to +X (~95.5 ± 1 m)', () => {
    const originPoint = projectLonLat(CAMPUS_ORIGIN.lon, CAMPUS_ORIGIN.lat)
    const eastPoint = projectLonLat(CAMPUS_ORIGIN.lon + 0.001, CAMPUS_ORIGIN.lat)
    expect(eastPoint.x).toBeGreaterThan(0)
    expect(eastPoint.z).toBeCloseTo(0, 9)
    const dist = distanceMeters(originPoint, eastPoint)
    expect(Math.abs(dist - 95.5)).toBeLessThanOrEqual(1)
  })

  it('maps +0.001 deg latitude to -Z (~111.2 ± 1 m)', () => {
    const originPoint = projectLonLat(CAMPUS_ORIGIN.lon, CAMPUS_ORIGIN.lat)
    const northPoint = projectLonLat(CAMPUS_ORIGIN.lon, CAMPUS_ORIGIN.lat + 0.001)
    expect(northPoint.x).toBeCloseTo(0, 9)
    expect(northPoint.z).toBeLessThan(0)
    const dist = distanceMeters(originPoint, northPoint)
    expect(Math.abs(dist - 111.2)).toBeLessThanOrEqual(1)
  })

  it('round-trips projectLonLat -> unprojectXZ within 500 m with error < 1e-6 deg', () => {
    const offsets = [-0.0045, -0.002, 0, 0.002, 0.0045]
    for (const dLon of offsets) {
      for (const dLat of offsets) {
        const lon = CAMPUS_ORIGIN.lon + dLon
        const lat = CAMPUS_ORIGIN.lat + dLat
        const xz = projectLonLat(lon, lat)
        const back = unprojectXZ(xz.x, xz.z)
        expect(Math.abs(back.lon - lon)).toBeLessThan(1e-6)
        expect(Math.abs(back.lat - lat)).toBeLessThan(1e-6)
      }
    }
  })

  it('computes Euclidean distance in meters', () => {
    expect(distanceMeters({ x: 0, z: 0 }, { x: 3, z: 4 })).toBeCloseTo(5, 9)
    expect(distanceMeters({ x: -2, z: 1 }, { x: -2, z: 1 })).toBeCloseTo(0, 9)
  })
})
