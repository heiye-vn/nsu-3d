export const CAMPUS_ORIGIN = { lat: 30.89104, lon: 103.59456 } as const

export interface Point2D {
  x: number
  z: number
}

const EARTH_RADIUS_M = 6378137
const DEG_TO_RAD = Math.PI / 180
const RAD_TO_DEG = 180 / Math.PI

function normalizeZero(value: number): number {
  return value === 0 ? 0 : value
}

/**
 * 等距圆柱局部投影：原点映射到 (0, 0)，+X 朝东，-Z 朝北，单位为米。
 */
export function projectLonLat(
  lon: number,
  lat: number,
  origin: { lat: number; lon: number } = CAMPUS_ORIGIN,
): Point2D {
  const cosLat0 = Math.cos(origin.lat * DEG_TO_RAD)
  const x = (lon - origin.lon) * DEG_TO_RAD * EARTH_RADIUS_M * cosLat0
  const z = -(lat - origin.lat) * DEG_TO_RAD * EARTH_RADIUS_M
  return { x: normalizeZero(x), z: normalizeZero(z) }
}

/**
 * projectLonLat 的逆投影：将局部米制坐标 (x, z) 还原为经纬度。
 */
export function unprojectXZ(
  x: number,
  z: number,
  origin: { lat: number; lon: number } = CAMPUS_ORIGIN,
): { lon: number; lat: number } {
  const cosLat0 = Math.cos(origin.lat * DEG_TO_RAD)
  const lon = origin.lon + (x / (EARTH_RADIUS_M * cosLat0)) * RAD_TO_DEG
  const lat = origin.lat - (z / EARTH_RADIUS_M) * RAD_TO_DEG
  return { lon, lat }
}

/**
 * 计算两个局部平面米制点之间的欧氏距离（米）。
 */
export function distanceMeters(a: Point2D, b: Point2D): number {
  return Math.hypot(b.x - a.x, b.z - a.z)
}
