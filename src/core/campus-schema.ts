import { CAMPUS_ORIGIN, projectLonLat } from './geo.ts'
import type { Point2D } from './geo.ts'

export const LANDMARK_IDS = [
  'gate',
  'library',
  'sovo',
  'lake-corridor',
  'dorm',
  'teaching',
  'canteen',
  'track',
  'plaza',
  'gym',
  'activity-center',
] as const

export type LandmarkId = (typeof LANDMARK_IDS)[number]
export type FeatureKind = 'building' | 'road' | 'water' | 'plaza' | 'green' | 'landmark-anchor'
export type HeightSource = 'estimated' | 'confirmed'
export type RoofType = 'flat' | 'gable' | 'chuanxi-hip'
export type BuildingStyle = 'academic' | 'dorm' | 'chuanxi' | 'modern' | 'sports'

export interface PolygonFeature {
  id: string
  name: string
  ring: Point2D[]
  center: Point2D
}

export interface BuildingFeature extends PolygonFeature {
  aliases: string[]
  floors: number
  heightSource: HeightSource
  style: BuildingStyle
  roof: RoofType
  landmark?: LandmarkId
}

export interface RoadFeature {
  id: string
  name: string
  width: number
  points: Point2D[]
}

export interface LandmarkAnchor {
  id: LandmarkId
  name: string
  aliases: string[]
  tier: 'hero' | 'medium'
  center: Point2D
  landingPoint: Point2D
  /**
   * 落地朝向角（弧度）：0 rad 朝正北（-Z），俯视顺时针为正。
   * 水平前向单位向量为 (Math.sin(landingYaw), -Math.cos(landingYaw))。
   * 与 Three.js 右手系 camera.rotation.y（逆时针为正）符号相反，需设为 camera.rotation.y = -landingYaw。
   */
  landingYaw: number
}

export interface CampusData {
  origin: { lat: number; lon: number }
  buildings: BuildingFeature[]
  roads: RoadFeature[]
  waters: PolygonFeature[]
  plazas: PolygonFeature[]
  greens: PolygonFeature[]
  landmarks: LandmarkAnchor[]
}

const FEATURE_KINDS = new Set<string>([
  'building',
  'road',
  'water',
  'plaza',
  'green',
  'landmark-anchor',
])
const HEIGHT_SOURCES = new Set<string>(['estimated', 'confirmed'])
const ROOF_TYPES = new Set<string>(['flat', 'gable', 'chuanxi-hip'])
const BUILDING_STYLES = new Set<string>(['academic', 'dorm', 'chuanxi', 'modern', 'sports'])
const LANDMARK_ID_SET = new Set<string>(LANDMARK_IDS)
const LANDMARK_TIERS = new Set<string>(['hero', 'medium'])

const GEOM_EPS = 1e-9
const COORD_CLOSE_EPS = 1e-12
const MIN_POLYGON_AREA_M2 = 1e-3

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isFinitePair(value: unknown): value is [number, number] {
  return (
    Array.isArray(value) &&
    value.length >= 2 &&
    typeof value[0] === 'number' &&
    typeof value[1] === 'number' &&
    Number.isFinite(value[0]) &&
    Number.isFinite(value[1])
  )
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string')
}

function coordsEqual(a: [number, number], b: [number, number]): boolean {
  return Math.abs(a[0] - b[0]) <= COORD_CLOSE_EPS && Math.abs(a[1] - b[1]) <= COORD_CLOSE_EPS
}

function orient(p: Point2D, q: Point2D, r: Point2D): number {
  return (q.x - p.x) * (r.z - p.z) - (q.z - p.z) * (r.x - p.x)
}

function onSegment(p: Point2D, q: Point2D, r: Point2D): boolean {
  return (
    q.x <= Math.max(p.x, r.x) + GEOM_EPS &&
    q.x >= Math.min(p.x, r.x) - GEOM_EPS &&
    q.z <= Math.max(p.z, r.z) + GEOM_EPS &&
    q.z >= Math.min(p.z, r.z) - GEOM_EPS
  )
}

function segmentsIntersect(a: Point2D, b: Point2D, c: Point2D, d: Point2D): boolean {
  const o1 = orient(a, b, c)
  const o2 = orient(a, b, d)
  const o3 = orient(c, d, a)
  const o4 = orient(c, d, b)

  if (((o1 > GEOM_EPS && o2 < -GEOM_EPS) || (o1 < -GEOM_EPS && o2 > GEOM_EPS)) &&
      ((o3 > GEOM_EPS && o4 < -GEOM_EPS) || (o3 < -GEOM_EPS && o4 > GEOM_EPS))) {
    return true
  }

  if (Math.abs(o1) <= GEOM_EPS && onSegment(a, c, b)) return true
  if (Math.abs(o2) <= GEOM_EPS && onSegment(a, d, b)) return true
  if (Math.abs(o3) <= GEOM_EPS && onSegment(c, a, d)) return true
  if (Math.abs(o4) <= GEOM_EPS && onSegment(c, b, d)) return true
  return false
}

/**
 * O(n²) 检测闭合多边形（不含末位重复点）是否存在非邻边相交。
 */
function hasSelfIntersection(openRing: Point2D[]): boolean {
  const n = openRing.length
  if (n < 3) return true

  for (let i = 0; i < n; i++) {
    const a = openRing[i]
    const b = openRing[(i + 1) % n]
    for (let j = i + 1; j < n; j++) {
      // 跳过相邻边（首尾边也相邻）
      if (j === i + 1 || (i === 0 && j === n - 1)) continue
      const c = openRing[j]
      const d = openRing[(j + 1) % n]
      if (segmentsIntersect(a, b, c, d)) {
        return true
      }
    }
  }
  return false
}

function signedPolygonArea(openRing: Point2D[]): number {
  let sum = 0
  const n = openRing.length
  for (let i = 0; i < n; i++) {
    const p = openRing[i]
    const q = openRing[(i + 1) % n]
    sum += p.x * q.z - q.x * p.z
  }
  return sum * 0.5
}

function computePolygonCenter(openRing: Point2D[]): Point2D {
  const area = signedPolygonArea(openRing)
  if (Math.abs(area) < MIN_POLYGON_AREA_M2) {
    let sx = 0
    let sz = 0
    for (const p of openRing) {
      sx += p.x
      sz += p.z
    }
    return { x: sx / openRing.length, z: sz / openRing.length }
  }

  let cx = 0
  let cz = 0
  const n = openRing.length
  for (let i = 0; i < n; i++) {
    const p = openRing[i]
    const q = openRing[(i + 1) % n]
    const cross = p.x * q.z - q.x * p.z
    cx += (p.x + q.x) * cross
    cz += (p.z + q.z) * cross
  }
  const factor = 1 / (6 * area)
  return { x: cx * factor, z: cz * factor }
}

function extractOrigin(root: Record<string, unknown>, errors: string[]): { lat: number; lon: number } {
  const props = root.properties
  if (props === undefined) {
    return { lat: CAMPUS_ORIGIN.lat, lon: CAMPUS_ORIGIN.lon }
  }
  if (!isRecord(props)) {
    errors.push('顶层 properties 必须为对象')
    return { lat: CAMPUS_ORIGIN.lat, lon: CAMPUS_ORIGIN.lon }
  }
  if (props.origin === undefined) {
    return { lat: CAMPUS_ORIGIN.lat, lon: CAMPUS_ORIGIN.lon }
  }
  if (!isRecord(props.origin)) {
    errors.push('properties.origin 必须包含数值 lat 和 lon')
    return { lat: CAMPUS_ORIGIN.lat, lon: CAMPUS_ORIGIN.lon }
  }
  const { lat, lon } = props.origin
  if (
    typeof lat !== 'number' ||
    typeof lon !== 'number' ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lon) ||
    Math.abs(lat) > 90 ||
    Math.abs(lon) > 180
  ) {
    errors.push('properties.origin 的经纬度非法')
    return { lat: CAMPUS_ORIGIN.lat, lon: CAMPUS_ORIGIN.lon }
  }
  return { lat, lon }
}

/**
 * 将闭合经纬度环投影为米制开放顶点环，并移除连续重复顶点（距离 <= 1e-6 m），
 * 确保校验与解析阶段处理一致，避免零长边流入下游 earcut 或法线计算。
 */
function extractDedupedOpenRing(
  coords: [number, number][],
  origin: { lat: number; lon: number },
): Point2D[] {
  const openRing = coords
    .slice(0, -1)
    .map(([lon, lat]) => projectLonLat(lon, lat, origin))

  const deduped: Point2D[] = []
  for (const pt of openRing) {
    const prev = deduped[deduped.length - 1]
    if (!prev || Math.hypot(pt.x - prev.x, pt.z - prev.z) > 1e-6) {
      deduped.push(pt)
    }
  }
  if (deduped.length > 1) {
    const first = deduped[0]
    const last = deduped[deduped.length - 1]
    if (Math.hypot(first.x - last.x, first.z - last.z) <= 1e-6) {
      deduped.pop()
    }
  }
  return deduped
}

function validatePolygonRing(
  rawRing: unknown,
  origin: { lat: number; lon: number },
  label: string,
  errors: string[],
): Point2D[] | null {
  if (!Array.isArray(rawRing) || rawRing.length < 4) {
    errors.push(`${label}: 多边形环至少需要 4 个坐标点（含闭合点）`)
    return null
  }
  for (let i = 0; i < rawRing.length; i++) {
    if (!isFinitePair(rawRing[i])) {
      errors.push(`${label}: 第 ${i} 个坐标非法`)
      return null
    }
  }
  const coords = rawRing as [number, number][]
  if (!coordsEqual(coords[0], coords[coords.length - 1])) {
    errors.push(`${label}: 多边形未闭合（首尾坐标不一致）`)
    return null
  }
  const deduped = extractDedupedOpenRing(coords, origin)
  if (deduped.length < 3) {
    errors.push(`${label}: 多边形有效顶点不足 3 个`)
    return null
  }
  if (hasSelfIntersection(deduped)) {
    errors.push(`${label}: 多边形存在自相交`)
    return null
  }
  if (Math.abs(signedPolygonArea(deduped)) < MIN_POLYGON_AREA_M2) {
    errors.push(`${label}: 多边形面积退化为零`)
    return null
  }
  return deduped
}

/**
 * 校验校园 GeoJSON 数据结构、属性完整性、id 唯一性与多边形合法性。
 */
export function validateCampusGeoJSON(geojson: unknown): { ok: boolean; errors: string[] } {
  const errors: string[] = []
  if (!isRecord(geojson) || geojson.type !== 'FeatureCollection' || !Array.isArray(geojson.features)) {
    return { ok: false, errors: ['根节点必须是包含 features 数组的 GeoJSON FeatureCollection'] }
  }

  const origin = extractOrigin(geojson, errors)
  const seenIds = new Set<string>()

  geojson.features.forEach((rawFeature, idx) => {
    const prefix = `features[${idx}]`
    if (!isRecord(rawFeature) || rawFeature.type !== 'Feature') {
      errors.push(`${prefix}: 必须是 GeoJSON Feature`)
      return
    }
    const props = rawFeature.properties
    const geom = rawFeature.geometry
    if (!isRecord(props)) {
      errors.push(`${prefix}: 缺少 properties 对象`)
      return
    }
    if (!isRecord(geom) || typeof geom.type !== 'string') {
      errors.push(`${prefix}: 缺少合法 geometry 对象`)
      return
    }

    const id = props.id
    if (typeof id !== 'string' || id.trim().length === 0) {
      errors.push(`${prefix}: id 必须为非空字符串`)
      return
    }
    const label = `${prefix}(${id})`
    if (seenIds.has(id)) {
      errors.push(`${label}: id 重复`)
    } else {
      seenIds.add(id)
    }

    const kind = props.kind
    if (typeof kind !== 'string' || !FEATURE_KINDS.has(kind)) {
      errors.push(`${label}: 非法的 kind (${String(kind)})`)
      return
    }

    if (typeof props.name !== 'string' || props.name.trim().length === 0) {
      errors.push(`${label}: name 必须为非空字符串`)
    }

    if (kind === 'building' || kind === 'water' || kind === 'plaza' || kind === 'green') {
      if (geom.type !== 'Polygon' || !Array.isArray(geom.coordinates) || geom.coordinates.length === 0) {
        errors.push(`${label}: ${kind} 几何类型必须为 Polygon`)
      } else {
        geom.coordinates.forEach((ring, ringIdx) => {
          validatePolygonRing(ring, origin, ringIdx === 0 ? label : `${label}#hole${ringIdx}`, errors)
        })
      }

      if (kind === 'building') {
        if (!isStringArray(props.aliases)) {
          errors.push(`${label}: aliases 必须为字符串数组`)
        }
        if (typeof props.floors !== 'number' || !Number.isFinite(props.floors) || props.floors <= 0) {
          errors.push(`${label}: floors 必须为大于 0 的数值`)
        }
        if (typeof props.heightSource !== 'string' || !HEIGHT_SOURCES.has(props.heightSource)) {
          errors.push(`${label}: heightSource 缺失或非法，必须为 estimated 或 confirmed`)
        }
        if (typeof props.style !== 'string' || !BUILDING_STYLES.has(props.style)) {
          errors.push(`${label}: style 非法 (${String(props.style)})`)
        }
        if (typeof props.roof !== 'string' || !ROOF_TYPES.has(props.roof)) {
          errors.push(`${label}: roof 非法 (${String(props.roof)})`)
        }
        if (props.landmark !== undefined) {
          if (typeof props.landmark !== 'string' || !LANDMARK_ID_SET.has(props.landmark)) {
            errors.push(`${label}: landmark 非法 (${String(props.landmark)})`)
          }
        }
      }
      return
    }

    if (kind === 'road') {
      if (geom.type !== 'LineString' || !Array.isArray(geom.coordinates) || geom.coordinates.length < 2) {
        errors.push(`${label}: road 几何类型必须为至少 2 点的 LineString`)
      } else {
        geom.coordinates.forEach((coord, cIdx) => {
          if (!isFinitePair(coord)) {
            errors.push(`${label}: 道路第 ${cIdx} 个坐标非法`)
          }
        })
      }
      if (typeof props.width !== 'number' || !Number.isFinite(props.width) || props.width <= 0) {
        errors.push(`${label}: width 必须为大于 0 的数值`)
      }
      return
    }

    if (kind === 'landmark-anchor') {
      if (!LANDMARK_ID_SET.has(id)) {
        errors.push(`${label}: landmark-anchor 的 id 必须属于 LANDMARK_IDS`)
      }
      if (geom.type !== 'Point' || !isFinitePair(geom.coordinates)) {
        errors.push(`${label}: landmark-anchor 几何类型必须为 Point`)
      }
      if (!isStringArray(props.aliases)) {
        errors.push(`${label}: aliases 必须为字符串数组`)
      }
      if (typeof props.tier !== 'string' || !LANDMARK_TIERS.has(props.tier)) {
        errors.push(`${label}: tier 必须为 hero 或 medium`)
      }
      if (!isFinitePair(props.landingPoint)) {
        errors.push(`${label}: landingPoint 必须为合法 [lon, lat]`)
      }
      if (typeof props.landingYaw !== 'number' || !Number.isFinite(props.landingYaw)) {
        errors.push(`${label}: landingYaw 必须为有限数值`)
      }
    }
  })

  return { ok: errors.length === 0, errors }
}

/**
 * 校验并将校园 GeoJSON 解析为米制世界坐标下的 CampusData。
 */
export function parseCampusGeoJSON(geojson: unknown): CampusData {
  const validation = validateCampusGeoJSON(geojson)
  if (!validation.ok) {
    throw new Error(`无效的校园 GeoJSON:\n- ${validation.errors.join('\n- ')}`)
  }

  const root = geojson as Record<string, unknown>
  const origin = extractOrigin(root, [])
  const features = root.features as Record<string, unknown>[]

  const buildings: BuildingFeature[] = []
  const roads: RoadFeature[] = []
  const waters: PolygonFeature[] = []
  const plazas: PolygonFeature[] = []
  const greens: PolygonFeature[] = []
  const landmarks: LandmarkAnchor[] = []

  for (const feature of features) {
    const props = feature.properties as Record<string, unknown>
    const geom = feature.geometry as Record<string, unknown>
    const kind = props.kind as FeatureKind
    const id = props.id as string
    const name = props.name as string

    if (kind === 'building' || kind === 'water' || kind === 'plaza' || kind === 'green') {
      const rings = geom.coordinates as [number, number][][]
      const openRing = extractDedupedOpenRing(rings[0], origin)
      const center = computePolygonCenter(openRing)
      const poly: PolygonFeature = { id, name, ring: openRing, center }

      if (kind === 'building') {
        const building: BuildingFeature = {
          ...poly,
          aliases: [...(props.aliases as string[])],
          floors: props.floors as number,
          heightSource: props.heightSource as HeightSource,
          style: props.style as BuildingStyle,
          roof: props.roof as RoofType,
        }
        if (typeof props.landmark === 'string') {
          building.landmark = props.landmark as LandmarkId
        }
        buildings.push(building)
      } else if (kind === 'water') {
        waters.push(poly)
      } else if (kind === 'plaza') {
        plazas.push(poly)
      } else {
        greens.push(poly)
      }
    } else if (kind === 'road') {
      const coords = geom.coordinates as [number, number][]
      roads.push({
        id,
        name,
        width: props.width as number,
        points: coords.map(([lon, lat]) => projectLonLat(lon, lat, origin)),
      })
    } else if (kind === 'landmark-anchor') {
      const coord = geom.coordinates as [number, number]
      const landing = props.landingPoint as [number, number]
      landmarks.push({
        id: id as LandmarkId,
        name,
        aliases: [...(props.aliases as string[])],
        tier: props.tier as 'hero' | 'medium',
        center: projectLonLat(coord[0], coord[1], origin),
        landingPoint: projectLonLat(landing[0], landing[1], origin),
        landingYaw: props.landingYaw as number,
      })
    }
  }

  return { origin, buildings, roads, waters, plazas, greens, landmarks }
}
