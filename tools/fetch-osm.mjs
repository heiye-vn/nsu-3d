// @ts-check
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  LANDMARK_IDS,
  validateCampusGeoJSON,
} from '../src/core/campus-schema.ts'
import {
  CAMPUS_ORIGIN,
  distanceMeters,
  projectLonLat,
  unprojectXZ,
} from '../src/core/geo.ts'

const OVERPASS_MIRRORS = [
  'https://overpass.kumi.systems/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass-api.de/api/interpreter',
]

const QUERY_BBOX = '30.885,103.588,30.897,103.602'
const CAMPUS_BOUNDARY_WAY_ID = 572783230
// 校园路网与东边界相对正北顺时针旋转约 10.03°（依据 way/572783230 东边界计算）
const CAMPUS_GRID_ANGLE_RAD = (10.03 * Math.PI) / 180
const COS_GRID = Math.cos(CAMPUS_GRID_ANGLE_RAD)
const SIN_GRID = Math.sin(CAMPUS_GRID_ANGLE_RAD)
const MAX_EXTENT_M = 580

const OVERPASS_QUERY = `[out:json][timeout:25];(way(${CAMPUS_BOUNDARY_WAY_ID});way[building](${QUERY_BBOX});relation[building](${QUERY_BBOX});way[highway](${QUERY_BBOX});way[natural=water](${QUERY_BBOX});relation[natural=water](${QUERY_BBOX});way[leisure](${QUERY_BBOX});way[landuse=grass](${QUERY_BBOX});way[amenity=parking](${QUERY_BBOX});node[name](${QUERY_BBOX}););out geom;`

/**
 * 校园局部 UV（u 沿东偏南约 10°，v 沿南偏西约 10°）转世界米制 XZ。
 * @param {number} u
 * @param {number} v
 * @returns {{ x: number; z: number }}
 */
function uvToXZ(u, v) {
  return {
    x: u * COS_GRID - v * SIN_GRID,
    z: u * SIN_GRID + v * COS_GRID,
  }
}

/**
 * 世界米制 XZ 转校园局部 UV。
 * @param {number} x
 * @param {number} z
 * @returns {{ u: number; v: number }}
 */
function xzToUV(x, z) {
  return {
    u: x * COS_GRID + z * SIN_GRID,
    v: -x * SIN_GRID + z * COS_GRID,
  }
}

/**
 * UV 坐标转为 [lon, lat]（保留 7 位小数，约 1 cm 精度）。
 * @param {number} u
 * @param {number} v
 * @returns {[number, number]}
 */
function uvToLonLat(u, v) {
  const { x, z } = uvToXZ(u, v)
  const { lon, lat } = unprojectXZ(x, z, CAMPUS_ORIGIN)
  return [Number(lon.toFixed(7)), Number(lat.toFixed(7))]
}

/**
 * 将 UV 轴对齐矩形转为闭合 GeoJSON Polygon 环（CCW）。
 * @param {number} uMin
 * @param {number} vMin
 * @param {number} uMax
 * @param {number} vMax
 * @returns {[number, number][][]}
 */
function uvRectRing(uMin, vMin, uMax, vMax) {
  const sw = uvToLonLat(uMin, vMax)
  const se = uvToLonLat(uMax, vMax)
  const ne = uvToLonLat(uMax, vMin)
  const nw = uvToLonLat(uMin, vMin)
  return [[sw, se, ne, nw, sw]]
}

/**
 * @param {number} u1
 * @param {number} v1
 * @param {number} u2
 * @param {number} v2
 * @returns {number}
 */
function yawFromUV(u1, v1, u2, v2) {
  const a = uvToXZ(u1, v1)
  const b = uvToXZ(u2, v2)
  // 约定 0 rad 朝正北 (-Z)，俯视顺时针为正（方向向量 (sin, -cos)，对应 camera.rotation.y = -landingYaw）
  return Number(Math.atan2(b.x - a.x, -(b.z - a.z)).toFixed(4))
}

/**
 * 射线法判断点是否在闭合多边形环（含或不含末位重复点）内部。
 * @param {{ x: number; z: number }} p
 * @param {{ x: number; z: number }[]} ring
 * @returns {boolean}
 */
function pointInPoly(p, ring) {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]
    const b = ring[j]
    const hit =
      a.z > p.z !== b.z > p.z &&
      p.x < ((b.x - a.x) * (p.z - a.z)) / (b.z - a.z) + a.x
    if (hit) inside = !inside
  }
  return inside
}

/**
 * @param {{ x: number; z: number }[]} ring
 * @returns {number}
 */
function polygonAreaM2(ring) {
  let sum = 0
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]
    const b = ring[(i + 1) % ring.length]
    sum += a.x * b.z - b.x * a.z
  }
  return Math.abs(sum) * 0.5
}

/**
 * @param {{ lon: number; lat: number }[]} geometry
 * @returns {[number, number][]}
 */
function ensureClosedLonLat(geometry) {
  /** @type {[number, number][]} */
  const coords = []
  for (const pt of geometry) {
    const lon = Number(pt.lon.toFixed(7))
    const lat = Number(pt.lat.toFixed(7))
    const prev = coords[coords.length - 1]
    if (!prev || prev[0] !== lon || prev[1] !== lat) {
      coords.push([lon, lat])
    }
  }
  if (coords.length > 0) {
    const first = coords[0]
    const last = coords[coords.length - 1]
    if (first[0] !== last[0] || first[1] !== last[1]) {
      coords.push([first[0], first[1]])
    }
  }
  return coords
}

/**
 * 根据 OSM 标签或面积估算建筑层数。
 * @param {Record<string, string>} tags
 * @param {number} areaM2
 * @returns {number}
 */
function estimateFloors(tags, areaM2) {
  const levels = Number(tags['building:levels'])
  if (Number.isFinite(levels) && levels > 0) {
    return Math.round(levels)
  }
  const type = tags.building
  if (type === 'dormitory') return 6
  if (type === 'university' || type === 'school') return 5
  if (type === 'sports_hall' || type === 'stadium') return 2
  if (type === 'retail' || type === 'commercial') return 3
  if (areaM2 > 1800) return 5
  if (areaM2 > 600) return 4
  return 2
}

/**
 * 根据 highway 类型返回道路宽度（米）。
 * @param {string} highway
 * @returns {number}
 */
function roadWidth(highway) {
  if (highway === 'secondary' || highway === 'primary') return 12
  if (highway === 'tertiary' || highway === 'unclassified') return 9
  if (highway === 'residential' || highway === 'service') return 6
  if (highway === 'cycleway') return 3.5
  return 3
}

/**
 * @param {number} ms
 */
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * 按主备顺序与指数退避重试拉取 Overpass API。
 */
async function fetchOverpassData() {
  let lastError = null
  for (let round = 0; round < 2; round++) {
    for (const mirror of OVERPASS_MIRRORS) {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 25000)
      try {
        console.log(`[fetch-osm] 请求镜像: ${mirror} (第 ${round + 1} 轮)`)
        const res = await fetch(mirror, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'User-Agent': 'nsu-3d-campus-pipeline/0.1',
          },
          body: `data=${encodeURIComponent(OVERPASS_QUERY)}`,
          signal: controller.signal,
        })
        clearTimeout(timer)
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`)
        }
        const json = await res.json()
        if (!Array.isArray(json?.elements) || json.elements.length === 0) {
          throw new Error('返回 elements 为空')
        }
        console.log(`[fetch-osm] 成功获取 ${json.elements.length} 条 OSM 要素 (${mirror})`)
        return json
      } catch (err) {
        clearTimeout(timer)
        lastError = err
        const msg = err instanceof Error ? err.message : String(err)
        console.warn(`[fetch-osm] 镜像失败 (${mirror}): ${msg}`)
        await sleep(1000 * (round + 1))
      }
    }
  }
  throw new Error(`所有 Overpass 镜像均失败: ${lastError instanceof Error ? lastError.message : String(lastError)}`)
}

/**
 * @param {Array<Record<string, any>>} elements
 * @returns {{ x: number; z: number }[]}
 */
function findCampusBoundary(elements) {
  const boundaryWay = elements.find((e) => e.type === 'way' && e.id === CAMPUS_BOUNDARY_WAY_ID && Array.isArray(e.geometry))
  if (boundaryWay) {
    return boundaryWay.geometry.map((/** @type {{ lon: number; lat: number }} */ p) => projectLonLat(p.lon, p.lat, CAMPUS_ORIGIN))
  }
  // 兜底范围（仅当极端情况缺失边界 way 时使用）
  return [
    uvToXZ(-365, -295),
    uvToXZ(365, -295),
    uvToXZ(365, 295),
    uvToXZ(-365, 295),
  ]
}

/**
 * 将道路折线裁剪到指定 UV 水平区间 [uMin, uMax] 内（用于东软大道等外围干道）。
 * @param {{ x: number; z: number }[]} pts
 * @param {number} uMin
 * @param {number} uMax
 * @returns {[number, number][]}
 */
function clipRoadByU(pts, uMin, uMax) {
  /** @type {[number, number][]} */
  const out = []
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]
    const puv = xzToUV(p.x, p.z)
    if (puv.u >= uMin && puv.u <= uMax) {
      const ll = unprojectXZ(p.x, p.z, CAMPUS_ORIGIN)
      out.push([Number(ll.lon.toFixed(7)), Number(ll.lat.toFixed(7))])
    }
  }
  return out
}

/**
 * @param {number} x
 * @param {number} z
 * @param {{ x: number; z: number }[]} boundary
 * @returns {boolean}
 */
function insideCampus(x, z, boundary) {
  return Math.abs(x) <= MAX_EXTENT_M && Math.abs(z) <= MAX_EXTENT_M && pointInPoly({ x, z }, boundary)
}

/**
 * 判断两个轴对齐 UV 矩形是否相交（留 0.5m 安全间距）。
 * @param {[number, number, number, number]} a
 * @param {[number, number, number, number]} b
 * @returns {boolean}
 */
function rectsOverlap(a, b) {
  return !(a[2] + 0.5 <= b[0] || b[2] + 0.5 <= a[0] || a[3] + 0.5 <= b[1] || b[3] + 0.5 <= a[1])
}

/**
 * 依据真实 OSM 要素与成都东软学院校园布局生成规范化 GeoJSON。
 * @param {any} osmData
 */
export function buildCampusGeoJSON(osmData) {
  const elements = Array.isArray(osmData?.elements) ? osmData.elements : []
  const boundary = findCampusBoundary(elements)

  /** @type {any[]} */
  const features = []
  /** @type {Set<string>} */
  const usedIds = new Set()
  /** @type {{ x: number; z: number }[][]} */
  const waterRingsXZ = []
  /** @type {[number, number, number, number][]} */
  const osmBuildingBoxesUV = []

  let osmWaterCount = 0
  let osmBuildingCount = 0
  let osmRoadCount = 0
  let osmPlazaCount = 0
  let osmGreenCount = 0

  /** @type {Map<string, [number, number]>} */
  const osmRoadEndpointsByUV = new Map()

  /**
   * @param {string} id
   */
  const reserveId = (id) => {
    if (!usedIds.has(id)) {
      usedIds.add(id)
      return id
    }
    let n = 2
    while (usedIds.has(`${id}-${n}`)) n++
    const unique = `${id}-${n}`
    usedIds.add(unique)
    return unique
  }

  // 1) 提取真实 OSM 水体（如校内两处生态池塘 way/1214072213, way/1214072214）
  for (const el of elements) {
    const tags = el.tags || {}
    if (el.type === 'way' && tags.natural === 'water' && Array.isArray(el.geometry) && el.geometry.length >= 4) {
      const ptsXZ = el.geometry.map((/** @type {{ lon: number; lat: number }} */ p) => projectLonLat(p.lon, p.lat, CAMPUS_ORIGIN))
      const insideCount = ptsXZ.filter((/** @type {{ x: number; z: number }} */ p) => insideCampus(p.x, p.z, boundary)).length
      if (insideCount < Math.max(3, ptsXZ.length * 0.5)) continue
      const ring = ensureClosedLonLat(el.geometry)
      if (ring.length < 4) continue
      const id = reserveId(`osm-water-${el.id}`)
      const name = tags.name || (el.id === 1214072214 ? '北湖（东软生态水景）' : el.id === 1214072213 ? '南湖（东软生态水景）' : '校园水景')
      waterRingsXZ.push(ptsXZ.slice(0, -1))
      features.push({
        type: 'Feature',
        properties: { id, kind: 'water', name, source: 'osm' },
        geometry: { type: 'Polygon', coordinates: [ring] },
      })
      osmWaterCount++
    }
  }

  // 2) 提取真实 OSM 建筑（若未来 OSM 补录校内楼宇可自动纳入）
  for (const el of elements) {
    const tags = el.tags || {}
    if (el.type === 'way' && tags.building && Array.isArray(el.geometry) && el.geometry.length >= 4) {
      const ptsXZ = el.geometry.map((/** @type {{ lon: number; lat: number }} */ p) => projectLonLat(p.lon, p.lat, CAMPUS_ORIGIN))
      const cx = ptsXZ.reduce((s, p) => s + p.x, 0) / ptsXZ.length
      const cz = ptsXZ.reduce((s, p) => s + p.z, 0) / ptsXZ.length
      if (!insideCampus(cx, cz, boundary)) continue
      const ring = ensureClosedLonLat(el.geometry)
      if (ring.length < 4) continue
      const area = polygonAreaM2(ptsXZ.slice(0, -1))
      const uvs = ptsXZ.map((p) => xzToUV(p.x, p.z))
      osmBuildingBoxesUV.push([
        Math.min(...uvs.map((p) => p.u)),
        Math.min(...uvs.map((p) => p.v)),
        Math.max(...uvs.map((p) => p.u)),
        Math.max(...uvs.map((p) => p.v)),
      ])
      const id = reserveId(`osm-building-${el.id}`)
      features.push({
        type: 'Feature',
        properties: {
          id,
          kind: 'building',
          name: tags.name || `校园建筑 ${el.id}`,
          aliases: tags['name:en'] ? [tags['name:en']] : [],
          floors: estimateFloors(tags, area),
          heightSource: 'estimated',
          style: tags.building === 'dormitory' ? 'dorm' : tags.building === 'sports_hall' ? 'sports' : 'academic',
          roof: tags.building === 'dormitory' ? 'gable' : 'flat',
          source: 'osm',
        },
        geometry: { type: 'Polygon', coordinates: [ring] },
      })
      osmBuildingCount++
    }
  }

  // 3) 提取真实 OSM 停车场/广场/运动场/绿地
  for (const el of elements) {
    const tags = el.tags || {}
    if (el.type !== 'way' || !Array.isArray(el.geometry) || el.geometry.length < 4) continue
    const ptsXZ = el.geometry.map((/** @type {{ lon: number; lat: number }} */ p) => projectLonLat(p.lon, p.lat, CAMPUS_ORIGIN))
    const cx = ptsXZ.reduce((s, p) => s + p.x, 0) / ptsXZ.length
    const cz = ptsXZ.reduce((s, p) => s + p.z, 0) / ptsXZ.length
    if (!insideCampus(cx, cz, boundary)) continue
    const ring = ensureClosedLonLat(el.geometry)
    if (ring.length < 4) continue

    if (tags.amenity === 'parking' || tags.place === 'square') {
      const id = reserveId(`osm-plaza-${el.id}`)
      features.push({
        type: 'Feature',
        properties: {
          id,
          kind: 'plaza',
          name: tags.name || (tags.amenity === 'parking' ? '北入口停车场' : '校园广场'),
          source: 'osm',
        },
        geometry: { type: 'Polygon', coordinates: [ring] },
      })
      osmPlazaCount++
    } else if (tags.leisure === 'park' || tags.leisure === 'garden' || tags.landuse === 'grass') {
      const id = reserveId(`osm-green-${el.id}`)
      features.push({
        type: 'Feature',
        properties: {
          id,
          kind: 'green',
          name: tags.name || '校园绿地',
          source: 'osm',
        },
        geometry: { type: 'Polygon', coordinates: [ring] },
      })
      osmGreenCount++
    }
  }

  // 4) 提取真实 OSM 校园道路与紧邻的东软大道片段
  for (const el of elements) {
    const tags = el.tags || {}
    if (el.type !== 'way' || !tags.highway || !Array.isArray(el.geometry) || el.geometry.length < 2) continue
    const ptsXZ = el.geometry.map((/** @type {{ lon: number; lat: number }} */ p) => projectLonLat(p.lon, p.lat, CAMPUS_ORIGIN))

    // 紧邻校门的东软大道主干道（裁剪到校园东西区间内，避免超出 ±580m）
    if (el.id === 495967999 || el.id === 495968319) {
      const clipped = clipRoadByU(ptsXZ, -360, 360)
      if (clipped.length >= 2) {
        features.push({
          type: 'Feature',
          properties: {
            id: reserveId(`osm-road-${el.id}`),
            kind: 'road',
            name: tags.name || '东软大道',
            width: roadWidth(tags.highway),
            source: 'osm',
          },
          geometry: { type: 'LineString', coordinates: clipped },
        })
        osmRoadCount++
      }
      continue
    }

    // 校内道路及南入口连接道（排除完全在校外的东侧断头路 1125226678 等）
    if (el.id === 1125226678) continue
    const nearCampus = el.id === 1193773841 || el.id === 1125226658 ||
      ptsXZ.some((/** @type {{ x: number; z: number }} */ p) => insideCampus(p.x, p.z, boundary))
    const withinExtent = ptsXZ.every((/** @type {{ x: number; z: number }} */ p) => Math.abs(p.x) <= MAX_EXTENT_M && Math.abs(p.z) <= MAX_EXTENT_M)
    if (!nearCampus || !withinExtent) continue
    if (!['service', 'footway', 'path', 'cycleway', 'residential'].includes(tags.highway)) continue

    /** @type {[number, number][]} */
    const coords = []
    for (const pt of el.geometry) {
      const lon = Number(pt.lon.toFixed(7))
      const lat = Number(pt.lat.toFixed(7))
      const prev = coords[coords.length - 1]
      if (!prev || prev[0] !== lon || prev[1] !== lat) {
        coords.push([lon, lat])
      }
    }
    if (coords.length < 2) continue

    for (const c of coords) {
      const xz = projectLonLat(c[0], c[1], CAMPUS_ORIGIN)
      const uv = xzToUV(xz.x, xz.z)
      osmRoadEndpointsByUV.set(`${Math.round(uv.u)},${Math.round(uv.v)}`, c)
    }

    features.push({
      type: 'Feature',
      properties: {
        id: reserveId(`osm-road-${el.id}`),
        kind: 'road',
        name: tags.name || (tags.highway === 'footway' || tags.highway === 'path' ? '校园步道' : '校园主干道'),
        width: roadWidth(tags.highway),
        source: 'osm',
      },
      geometry: { type: 'LineString', coordinates: coords },
    })
    osmRoadCount++
  }

  /**
   * 获取最近的 OSM 道路顶点坐标（用于拓扑无缝对接），找不到则回退 UV 转换。
   * @param {number} u
   * @param {number} v
   * @returns {[number, number]}
   */
  const snapToOsmVertex = (u, v) => {
    const targetXZ = uvToXZ(u, v)
    let bestCoord = null
    let bestDist = 14
    for (const coord of osmRoadEndpointsByUV.values()) {
      const xz = projectLonLat(coord[0], coord[1], CAMPUS_ORIGIN)
      const d = distanceMeters(targetXZ, xz)
      if (d < bestDist) {
        bestDist = d
        bestCoord = coord
      }
    }
    return bestCoord ?? uvToLonLat(u, v)
  }

  // 5) 补全校内连通步道/干道，确保校门到 11 个地标 landingPoint 全程拓扑可达
  let supplementedRoadCount = 0
  /** @type {Array<{ id: string; name: string; width: number; coords: [number, number][] }>} */
  const connectorRoads = [
    {
      id: 'road-gate-axis',
      name: '正门迎宾轴线',
      width: 10,
      coords: [
        uvToLonLat(-100, -255),
        uvToLonLat(-100, -186),
        uvToLonLat(-100, -140),
        snapToOsmVertex(-103, -84),
      ],
    },
    {
      id: 'road-gate-forecourt',
      name: '校门前横道',
      width: 8,
      coords: [
        snapToOsmVertex(-115, -255),
        uvToLonLat(-100, -255),
        snapToOsmVertex(-84, -255),
      ],
    },
    {
      id: 'road-gate-plaza-link',
      name: '北入口连通道',
      width: 8,
      coords: [
        snapToOsmVertex(-115, -186),
        uvToLonLat(-100, -186),
        snapToOsmVertex(-85, -186),
      ],
    },
    {
      id: 'road-library-east-walk',
      name: '华天图书馆东侧步道',
      width: 5,
      coords: [
        uvToLonLat(-100, -140),
        uvToLonLat(-126, -140),
        snapToOsmVertex(-126, -100),
      ],
    },
    {
      id: 'road-lake-corridor-walk',
      name: '湖心连廊漫步道',
      width: 5,
      coords: [
        snapToOsmVertex(-214, 24),
        uvToLonLat(-145, 30),
        uvToLonLat(-106, 30),
        uvToLonLat(-65, 30),
        snapToOsmVertex(-2, 16),
      ],
    },
    {
      id: 'road-east-link-north',
      name: 'SOVO 北侧连通道',
      width: 6,
      coords: [
        snapToOsmVertex(130, -184),
        uvToLonLat(105, -184),
        snapToOsmVertex(105, -164),
      ],
    },
    {
      id: 'road-east-link-mid',
      name: '文体区中轴连通道',
      width: 6,
      coords: [
        snapToOsmVertex(103, -9),
        uvToLonLat(103, 53),
        snapToOsmVertex(145, 53),
      ],
    },
    {
      id: 'road-east-link-activity',
      name: '活动中心北侧连通道',
      width: 6,
      coords: [
        snapToOsmVertex(52, 53),
        uvToLonLat(103, 53),
        snapToOsmVertex(103, 86),
      ],
    },
    {
      id: 'road-east-link-south',
      name: '运动场西侧接驳道',
      width: 6,
      coords: [
        snapToOsmVertex(103, 86),
        uvToLonLat(103, 118),
        snapToOsmVertex(103, 154),
      ],
    },
    {
      id: 'road-south-canteen-link',
      name: '南区生活环道',
      width: 6,
      coords: [
        snapToOsmVertex(-214, 164),
        uvToLonLat(-150, 164),
        snapToOsmVertex(-66, 151),
      ],
    },
    {
      id: 'road-sports-loop',
      name: '体育馆环道',
      width: 6,
      coords: [
        snapToOsmVertex(238, 136),
        uvToLonLat(290, 142),
        uvToLonLat(348, 142),
        snapToOsmVertex(352, 56),
      ],
    },
  ]

  for (const road of connectorRoads) {
    features.push({
      type: 'Feature',
      properties: {
        id: reserveId(road.id),
        kind: 'road',
        name: road.name,
        width: road.width,
        source: 'supplemented',
      },
      geometry: { type: 'LineString', coordinates: road.coords },
    })
    supplementedRoadCount++
  }

  // 6) 补全广场与绿地（避免与水域重叠）
  let supplementedPlazaCount = 0
  let supplementedGreenCount = 0

  /** @type {Array<{ id: string; name: string; rect: [number, number, number, number] }>} */
  const plazaDefs = [
    { id: 'plaza-central', name: '银杏中央广场', rect: [-122, -178, -72, -102] },
    { id: 'plaza-gate-apron', name: '正门迎宾前广场', rect: [-120, -270, -80, -244] },
    { id: 'plaza-lake-promenade', name: '湖心观景平台', rect: [-150, 10, -62, 42] },
    { id: 'plaza-track', name: '田径运动场', rect: [122, 74, 218, 222] },
    { id: 'plaza-gym-apron', name: '体育馆前广场', rect: [248, 126, 332, 142] },
  ]
  for (const p of plazaDefs) {
    features.push({
      type: 'Feature',
      properties: { id: reserveId(p.id), kind: 'plaza', name: p.name, source: 'supplemented' },
      geometry: { type: 'Polygon', coordinates: uvRectRing(...p.rect) },
    })
    supplementedPlazaCount++
  }

  /** @type {Array<{ id: string; name: string; rect: [number, number, number, number] }>} */
  const greenDefs = [
    { id: 'green-track-infield', name: '足球场草坪', rect: [138, 96, 202, 200] },
    { id: 'green-lake-west-garden', name: '湖心西园', rect: [-176, -12, -152, 54] },
    { id: 'green-lake-east-garden', name: '湖心东园', rect: [-60, -10, -26, 52] },
    { id: 'green-west-belt', name: '西林荫绿带', rect: [-352, -170, -330, 110] },
    { id: 'green-east-lawn', name: '东区草坪', rect: [262, -120, 332, -96] },
    { id: 'green-north-west', name: '校门西侧银杏林', rect: [-256, -260, -130, -202] },
    { id: 'green-north-east', name: '校门东侧香樟林', rect: [86, -242, 232, -196] },
    { id: 'green-south-lawn', name: '南区中央草坪', rect: [-194, 246, -16, 260] },
  ]
  for (const g of greenDefs) {
    features.push({
      type: 'Feature',
      properties: { id: reserveId(g.id), kind: 'green', name: g.name, source: 'supplemented' },
      geometry: { type: 'Polygon', coordinates: uvRectRing(...g.rect) },
    })
    supplementedGreenCount++
  }

  // 7) 补全建筑轮廓（严格对齐校园 UV 路网块，避开所有真实水域与已有 OSM 建筑）
  /**
   * @type {Array<{
   *   id: string;
   *   name: string;
   *   aliases: string[];
   *   rect: [number, number, number, number];
   *   floors: number;
   *   style: 'academic' | 'dorm' | 'chuanxi' | 'modern' | 'sports';
   *   roof: 'flat' | 'gable' | 'chuanxi-hip';
   *   landmark?: string;
   * }>}
   */
  const buildingDefs = [
    // --- 精做/中等地标建筑 ---
    {
      id: 'b-gate',
      name: '东软大门',
      aliases: ['校门', '正门', '东软正门', '大门'],
      rect: [-109, -278, -91, -270],
      floors: 1,
      style: 'chuanxi',
      roof: 'chuanxi-hip',
      landmark: 'gate',
    },
    {
      id: 'b-library',
      name: '华天图书馆',
      aliases: ['华天', '图书馆', 'A11', 'A11图书馆', '华天馆'],
      rect: [-192, -172, -130, -116],
      floors: 5,
      style: 'modern',
      roof: 'flat',
      landmark: 'library',
    },
    {
      id: 'b-sovo',
      name: 'SOVO 创新创业中心',
      aliases: ['SOVO', '创业中心', '创新创业中心', '大学生创业中心', 'B5', '双创中心'],
      rect: [18, -168, 90, -112],
      floors: 4,
      style: 'modern',
      roof: 'flat',
      landmark: 'sovo',
    },
    {
      id: 'b-lake-corridor',
      name: '湖畔川西连廊',
      aliases: ['连廊', '川西连廊', '湖畔连廊', '廊桥'],
      rect: [-142, 12, -70, 22],
      floors: 1,
      style: 'chuanxi',
      roof: 'chuanxi-hip',
      landmark: 'lake-corridor',
    },
    {
      id: 'b-teaching-a1',
      name: 'A1 教学楼',
      aliases: ['教学楼', 'A1', 'A栋', 'A1教学楼', '主教学楼'],
      rect: [-56, -172, -12, -116],
      floors: 5,
      style: 'academic',
      roof: 'flat',
      landmark: 'teaching',
    },
    {
      id: 'b-dorm-d1',
      name: '学生公寓（国际学生宿舍）',
      aliases: ['宿舍', '宿舍楼', '学生公寓', '国际学生宿舍', 'D1'],
      // 覆盖 OSM 真实节点 node/6247096585 (u≈37, v≈180)
      rect: [16, 170, 76, 196],
      floors: 6,
      style: 'dorm',
      roof: 'gable',
      landmark: 'dorm',
    },
    {
      id: 'b-canteen-1',
      name: '第一食堂（B1 餐厅）',
      aliases: ['食堂', '餐厅', '第一食堂', 'B1餐厅', '饭堂'],
      rect: [-60, 172, -10, 222],
      floors: 3,
      style: 'chuanxi',
      roof: 'gable',
      landmark: 'canteen',
    },
    {
      id: 'b-gym',
      name: '体育馆',
      aliases: ['体育馆', '室内体育馆', '篮球馆', '综合馆'],
      rect: [254, 76, 328, 126],
      floors: 2,
      style: 'sports',
      roof: 'gable',
      landmark: 'gym',
    },
    {
      id: 'b-activity-center',
      name: '学生活动中心',
      aliases: ['学生活动中心', '活动中心', '大学生活动中心', '礼堂'],
      rect: [18, 94, 82, 140],
      floors: 3,
      style: 'modern',
      roof: 'chuanxi-hip',
      landmark: 'activity-center',
    },
    // --- 参数化教学/实验/办公楼宇 ---
    { id: 'b-a2', name: 'A2 教学楼', aliases: ['A2'], rect: [-312, -174, -274, -124], floors: 4, style: 'academic', roof: 'flat' },
    { id: 'b-a3', name: 'A3 实验楼', aliases: ['A3'], rect: [-254, -174, -212, -132], floors: 4, style: 'academic', roof: 'flat' },
    { id: 'b-a4', name: 'A4 教学楼', aliases: ['A4'], rect: [-312, -104, -226, -82], floors: 4, style: 'academic', roof: 'flat' },
    { id: 'b-a5', name: 'A5 实训楼', aliases: ['A5'], rect: [-312, -60, -226, -10], floors: 5, style: 'academic', roof: 'flat' },
    { id: 'b-a6', name: 'A6 艺术楼', aliases: ['A6'], rect: [-312, 36, -226, 96], floors: 4, style: 'chuanxi', roof: 'chuanxi-hip' },
    { id: 'b-a7', name: 'A7 信息中心', aliases: ['A7', '信息中心'], rect: [-56, -106, -12, -78], floors: 4, style: 'modern', roof: 'flat' },
    { id: 'b-b2', name: 'B2 教学楼', aliases: ['B2'], rect: [18, -92, 90, -32], floors: 5, style: 'academic', roof: 'flat' },
    { id: 'b-b3', name: 'B3 科研楼', aliases: ['B3'], rect: [18, -20, 90, 40], floors: 4, style: 'academic', roof: 'flat' },
    { id: 'b-b4', name: 'B4 行政办公楼', aliases: ['B4', '行政楼'], rect: [140, -174, 226, -148], floors: 4, style: 'chuanxi', roof: 'chuanxi-hip' },
    { id: 'b-b6', name: 'B6 实训中心', aliases: ['B6'], rect: [118, -128, 224, -108], floors: 4, style: 'modern', roof: 'flat' },
    { id: 'b-c1', name: 'C1 教学楼', aliases: ['C1'], rect: [120, -86, 226, -34], floors: 5, style: 'academic', roof: 'flat' },
    { id: 'b-c2', name: 'C2 教学楼', aliases: ['C2'], rect: [120, -18, 226, 36], floors: 5, style: 'academic', roof: 'flat' },
    { id: 'b-c3', name: 'C3 产教融合楼', aliases: ['C3'], rect: [256, -174, 338, -122], floors: 5, style: 'modern', roof: 'flat' },
    { id: 'b-c4', name: 'C4 创新工坊', aliases: ['C4'], rect: [256, -92, 338, -30], floors: 3, style: 'modern', roof: 'gable' },
    { id: 'b-sports-annex', name: '看台与器材室', aliases: ['器材室', '看台'], rect: [256, -14, 326, 42], floors: 2, style: 'sports', roof: 'flat' },
    // --- 参数化宿舍与后勤楼宇 ---
    { id: 'b-d2', name: '学生公寓 D2', aliases: ['D2'], rect: [16, 208, 88, 236], floors: 6, style: 'dorm', roof: 'gable' },
    { id: 'b-d3', name: '学生公寓 D3', aliases: ['D3'], rect: [-188, 174, -132, 202], floors: 6, style: 'dorm', roof: 'gable' },
    { id: 'b-d4', name: '学生公寓 D4', aliases: ['D4'], rect: [-188, 214, -132, 242], floors: 6, style: 'dorm', roof: 'gable' },
    { id: 'b-d5', name: '学生公寓 D5', aliases: ['D5'], rect: [-120, 174, -72, 202], floors: 6, style: 'dorm', roof: 'gable' },
    { id: 'b-d6', name: '学生公寓 D6', aliases: ['D6'], rect: [-120, 214, -72, 242], floors: 6, style: 'dorm', roof: 'gable' },
    { id: 'b-canteen-2', name: '第二食堂', aliases: ['二食堂', '第二餐厅'], rect: [-240, 178, -202, 226], floors: 2, style: 'chuanxi', roof: 'gable' },
    { id: 'b-d7', name: '学生公寓 D7', aliases: ['D7'], rect: [-318, 114, -278, 186], floors: 6, style: 'dorm', roof: 'gable' },
    { id: 'b-service-sw', name: '后勤服务中心', aliases: ['后勤楼'], rect: [-318, 212, -278, 254], floors: 2, style: 'academic', roof: 'flat' },
    { id: 'b-dorm-east', name: '教师公寓', aliases: ['教工宿舍'], rect: [252, 176, 308, 218], floors: 5, style: 'dorm', roof: 'gable' },
  ]

  let supplementedBuildingCount = 0
  for (const b of buildingDefs) {
    // 跳过与 OSM 真实建筑重叠的补全轮廓
    if (osmBuildingBoxesUV.some((box) => rectsOverlap(box, b.rect))) {
      continue
    }
    const [uMin, vMin, uMax, vMax] = b.rect
    const cornersXZ = [
      uvToXZ(uMin, vMin),
      uvToXZ(uMax, vMin),
      uvToXZ(uMax, vMax),
      uvToXZ(uMin, vMax),
      uvToXZ((uMin + uMax) / 2, (vMin + vMax) / 2),
    ]
    const touchesWater = waterRingsXZ.some((wRing) => cornersXZ.some((c) => pointInPoly(c, wRing)))
    if (touchesWater) {
      throw new Error(`补全建筑 ${b.id} 与真实 OSM 水体发生重叠，请调整坐标`)
    }
    if (!insideCampus(cornersXZ[4].x, cornersXZ[4].z, boundary)) {
      throw new Error(`补全建筑 ${b.id} 超出校园边界 way/${CAMPUS_BOUNDARY_WAY_ID}`)
    }
    /** @type {Record<string, any>} */
    const props = {
      id: reserveId(b.id),
      kind: 'building',
      name: b.name,
      aliases: b.aliases,
      floors: b.floors,
      heightSource: 'estimated',
      style: b.style,
      roof: b.roof,
      source: 'supplemented',
    }
    if (b.landmark) props.landmark = b.landmark
    features.push({
      type: 'Feature',
      properties: props,
      geometry: { type: 'Polygon', coordinates: uvRectRing(...b.rect) },
    })
    supplementedBuildingCount++
  }

  // 8) 11 个必需地标锚点（center 与 landingPoint 均以 [lon, lat] 存储，landingPoint 位于楼体与水域外且紧贴可达道路）
  /**
   * @type {Array<{
   *   id: typeof LANDMARK_IDS[number];
   *   name: string;
   *   aliases: string[];
   *   tier: 'hero' | 'medium';
   *   centerUV: [number, number];
   *   landingUV: [number, number];
   * }>}
   */
  const landmarkDefs = [
    {
      id: 'gate',
      name: '东软大门',
      aliases: ['校门', '正门', '东软正门', '东软大道入口', '大门'],
      tier: 'hero',
      centerUV: [-100, -274],
      landingUV: [-100, -255],
    },
    {
      id: 'library',
      name: '华天图书馆',
      aliases: ['华天', '图书馆', 'A11', 'A11图书馆', '华天馆'],
      tier: 'hero',
      centerUV: [-161, -144],
      landingUV: [-126, -100],
    },
    {
      id: 'sovo',
      name: 'SOVO 创新创业中心',
      aliases: ['SOVO', '创业中心', '创新创业中心', '大学生创业中心', 'B5', '双创中心'],
      tier: 'hero',
      centerUV: [54, -140],
      landingUV: [105, -139],
    },
    {
      id: 'lake-corridor',
      name: '湖畔川西连廊',
      aliases: ['湖', '连廊', '湖与连廊', '川西连廊', '观景连廊', '廊桥'],
      tier: 'hero',
      centerUV: [-106, 17],
      landingUV: [-106, 30],
    },
    {
      id: 'dorm',
      name: '学生公寓（国际学生宿舍）',
      aliases: ['宿舍', '宿舍楼', '公寓', '学生公寓', '国际学生宿舍', 'D1'],
      tier: 'hero',
      centerUV: [46, 183],
      landingUV: [3, 180],
    },
    {
      id: 'teaching',
      name: 'A1 教学楼',
      aliases: ['教学楼', 'A1', 'A栋', 'A1教学楼', '主教学楼', '教室'],
      tier: 'hero',
      centerUV: [-34, -144],
      landingUV: [-64, -144],
    },
    {
      id: 'canteen',
      name: '第一食堂（B1 餐厅）',
      aliases: ['食堂', '餐厅', '第一食堂', 'B1餐厅', '饭堂'],
      tier: 'hero',
      centerUV: [-35, 197],
      landingUV: [3, 196],
    },
    {
      id: 'track',
      name: '田径运动场',
      aliases: ['操场', '运动场', '田径场', '田径运动场', '足球场', '跑道'],
      tier: 'hero',
      centerUV: [170, 148],
      landingUV: [103, 154],
    },
    {
      id: 'plaza',
      name: '银杏中央广场',
      aliases: ['广场', '大型广场', '中央广场', '银杏广场', '主广场'],
      tier: 'hero',
      centerUV: [-97, -140],
      landingUV: [-100, -140],
    },
    {
      id: 'gym',
      name: '体育馆',
      aliases: ['体育馆', '室内体育馆', '篮球馆', '综合馆', '健身馆'],
      tier: 'medium',
      centerUV: [291, 101],
      landingUV: [238, 136],
    },
    {
      id: 'activity-center',
      name: '学生活动中心',
      aliases: ['学生活动中心', '活动中心', '大学生活动中心', '礼堂', '社团中心'],
      tier: 'medium',
      centerUV: [50, 117],
      landingUV: [103, 118],
    },
  ]

  for (const lm of landmarkDefs) {
    const landingXZ = uvToXZ(...lm.landingUV)
    if (waterRingsXZ.some((wRing) => pointInPoly(landingXZ, wRing))) {
      throw new Error(`地标 ${lm.id} 的 landingPoint 位于水体内部`)
    }
    const centerLL = uvToLonLat(...lm.centerUV)
    const landingLL = uvToLonLat(...lm.landingUV)
    const landingYaw =
      lm.id === 'gate'
        ? yawFromUV(-100, -255, -100, -186) // 校门落点朝校内广场（向南）
        : lm.id === 'plaza'
          ? yawFromUV(-100, -140, -100, -60) // 广场落点朝南湖方向
          : yawFromUV(lm.landingUV[0], lm.landingUV[1], lm.centerUV[0], lm.centerUV[1])

    features.push({
      type: 'Feature',
      properties: {
        id: reserveId(lm.id),
        kind: 'landmark-anchor',
        name: lm.name,
        aliases: lm.aliases,
        tier: lm.tier,
        landingPoint: landingLL,
        landingYaw,
      },
      geometry: { type: 'Point', coordinates: centerLL },
    })
  }

  const geojson = {
    type: 'FeatureCollection',
    properties: {
      name: '成都东软学院校园数据（漫游青城）',
      origin: { lat: CAMPUS_ORIGIN.lat, lon: CAMPUS_ORIGIN.lon },
      attribution: '© OpenStreetMap contributors + 公开校园方位估算补全',
    },
    features,
  }

  const validation = validateCampusGeoJSON(geojson)
  if (!validation.ok) {
    throw new Error(`生成的 GeoJSON 校验失败:\n- ${validation.errors.join('\n- ')}`)
  }

  return {
    geojson,
    stats: {
      osmElements: elements.length,
      osmWaterCount,
      osmBuildingCount,
      osmRoadCount,
      osmPlazaCount,
      osmGreenCount,
      supplementedBuildingCount,
      supplementedRoadCount,
      supplementedPlazaCount,
      supplementedGreenCount,
      landmarkCount: landmarkDefs.length,
      totalFeatures: features.length,
    },
  }
}

async function main() {
  const args = process.argv.slice(2)
  const inputIdx = args.indexOf('--input')
  const outIdx = args.indexOf('--out')
  const outPath = path.resolve(outIdx >= 0 && args[outIdx + 1] ? args[outIdx + 1] : 'data/campus.geojson')

  let osmData
  if (inputIdx >= 0 && args[inputIdx + 1]) {
    const inputPath = path.resolve(args[inputIdx + 1])
    console.log(`[fetch-osm] 读取本地 OSM 缓存: ${inputPath}`)
    osmData = JSON.parse(await readFile(inputPath, 'utf8'))
  } else {
    osmData = await fetchOverpassData()
  }

  const { geojson, stats } = buildCampusGeoJSON(osmData)
  await mkdir(path.dirname(outPath), { recursive: true })
  await writeFile(outPath, `${JSON.stringify(geojson, null, 2)}\n`, 'utf8')

  console.log(
    [
      `[fetch-osm] 已写入 ${outPath}`,
      `  OSM 原始要素: ${stats.osmElements}`,
      `  保留 OSM 要素: 水体=${stats.osmWaterCount}, 建筑=${stats.osmBuildingCount}, 道路=${stats.osmRoadCount}, 广场/停车场=${stats.osmPlazaCount}, 绿地=${stats.osmGreenCount}`,
      `  补全要素: 建筑=${stats.supplementedBuildingCount}, 连通道路=${stats.supplementedRoadCount}, 广场=${stats.supplementedPlazaCount}, 绿地=${stats.supplementedGreenCount}, 地标锚点=${stats.landmarkCount}`,
      `  Feature 总数: ${stats.totalFeatures}`,
    ].join('\n'),
  )
}

const isDirectRun =
  process.argv[1] !== undefined &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url

if (isDirectRun) {
  main().catch((error) => {
    const message = error instanceof Error ? error.message : String(error)
    console.error(`[fetch-osm] 失败: ${message}`)
    process.exitCode = 1
  })
}
