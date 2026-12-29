// @ts-check
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { encode } from 'fast-png'
import { fromUrl } from 'geotiff'

const DEM_URL =
  'https://copernicus-dem-30m.s3.amazonaws.com/Copernicus_DSM_COG_10_N30_00_E103_00_DEM/Copernicus_DSM_COG_10_N30_00_E103_00_DEM.tif'

// 与 src/core/geo.ts 保持一致
const CAMPUS_ORIGIN = { lat: 30.89104, lon: 103.59456 }
const EARTH_RADIUS_M = 6378137
const DEG_TO_RAD = Math.PI / 180
const RAD_TO_DEG = 180 / Math.PI

const TERRAIN_BOUNDS = {
  minX: -3000,
  maxX: 3000,
  minZ: -3000,
  maxZ: 3000,
}

const GRID_WIDTH = 384
const GRID_HEIGHT = 384
const MAX_PNG_BYTES = 200 * 1024

/**
 * 局部米制坐标 (x, z) 反投影为 WGS84 经纬度。
 * @param {number} x
 * @param {number} z
 */
function unprojectXZ(x, z) {
  const cosLat0 = Math.cos(CAMPUS_ORIGIN.lat * DEG_TO_RAD)
  const lon = CAMPUS_ORIGIN.lon + (x / (EARTH_RADIUS_M * cosLat0)) * RAD_TO_DEG
  const lat = CAMPUS_ORIGIN.lat - (z / EARTH_RADIUS_M) * RAD_TO_DEG
  return { lon, lat }
}

/**
 * 从 GeoTIFF 局部窗口栅格执行双线性采样。
 * @param {Float32Array | Int16Array | Uint16Array | Float64Array} raster
 * @param {number} winWidth
 * @param {number} winHeight
 * @param {number} px
 * @param {number} py
 * @param {number} nodata
 */
function sampleWindowBilinear(raster, winWidth, winHeight, px, py, nodata) {
  const cx = Math.min(winWidth - 1, Math.max(0, px))
  const cy = Math.min(winHeight - 1, Math.max(0, py))
  const x0 = Math.floor(cx)
  const y0 = Math.floor(cy)
  const x1 = Math.min(winWidth - 1, x0 + 1)
  const y1 = Math.min(winHeight - 1, y0 + 1)
  const tx = cx - x0
  const ty = cy - y0

  const isValid = (v) => Number.isFinite(v) && v !== nodata && v > -500 && v < 9000
  const v00 = raster[y0 * winWidth + x0]
  const v10 = raster[y0 * winWidth + x1]
  const v01 = raster[y1 * winWidth + x0]
  const v11 = raster[y1 * winWidth + x1]

  if (isValid(v00) && isValid(v10) && isValid(v01) && isValid(v11)) {
    const top = v00 * (1 - tx) + v10 * tx
    const bot = v01 * (1 - tx) + v11 * tx
    return top * (1 - ty) + bot * ty
  }

  // 若存在个别 nodata 像元，则按有效邻居权重归一化回退
  const candidates = [
    { v: v00, w: (1 - tx) * (1 - ty) },
    { v: v10, w: tx * (1 - ty) },
    { v: v01, w: (1 - tx) * ty },
    { v: v11, w: tx * ty },
  ]
  let wSum = 0
  let vSum = 0
  for (const c of candidates) {
    if (isValid(c.v)) {
      wSum += c.w
      vSum += c.v * c.w
    }
  }
  return wSum > 0 ? vSum / wSum : NaN
}

async function main() {
  const __dirname = path.dirname(fileURLToPath(import.meta.url))
  const rootDir = path.resolve(__dirname, '..')
  const dataDir = path.join(rootDir, 'data')
  await mkdir(dataDir, { recursive: true })

  console.log('[fetch-dem] 连接 Copernicus GLO-30 COG:', DEM_URL)
  const tiff = await fromUrl(DEM_URL)
  const image = await tiff.getImage()
  const imgWidth = image.getWidth()
  const imgHeight = image.getHeight()
  const [originLon, originLat] = image.getOrigin()
  const [resX, resY] = image.getResolution() // resY 为负值

  const geoKeys = image.getGeoKeys()
  // RasterPixelIsPoint = 2 时像元中心即整数索引；RasterPixelIsArea = 1 时中心偏移 0.5
  const centerShift = geoKeys?.GTRasterTypeGeoKey === 2 ? 0 : 0.5
  const nodataRaw = image.fileDirectory.GDAL_NODATA
  const nodata = nodataRaw !== undefined ? Number(nodataRaw) : Number.NaN

  const nw = unprojectXZ(TERRAIN_BOUNDS.minX, TERRAIN_BOUNDS.minZ)
  const se = unprojectXZ(TERRAIN_BOUNDS.maxX, TERRAIN_BOUNDS.maxZ)

  const lonToPx = (lon) => (lon - originLon) / resX - centerShift
  const latToPy = (lat) => (lat - originLat) / resY - centerShift

  const winX0 = Math.max(0, Math.floor(Math.min(lonToPx(nw.lon), lonToPx(se.lon))) - 2)
  const winX1 = Math.min(imgWidth, Math.ceil(Math.max(lonToPx(nw.lon), lonToPx(se.lon))) + 3)
  const winY0 = Math.max(0, Math.floor(Math.min(latToPy(nw.lat), latToPy(se.lat))) - 2)
  const winY1 = Math.min(imgHeight, Math.ceil(Math.max(latToPy(nw.lat), latToPy(se.lat))) + 3)
  const winWidth = winX1 - winX0
  const winHeight = winY1 - winY0

  console.log(
    `[fetch-dem] Range 读取窗口 [${winX0}, ${winY0}, ${winX1}, ${winY1}] (${winWidth}x${winHeight} px)`,
  )
  const rasters = await image.readRasters({ window: [winX0, winY0, winX1, winY1] })
  const raster = rasters[0]

  const sampleAtXZ = (x, z) => {
    const { lon, lat } = unprojectXZ(x, z)
    return sampleWindowBilinear(raster, winWidth, winHeight, lonToPx(lon) - winX0, latToPy(lat) - winY0, nodata)
  }

  const campusOriginElevRaw = sampleAtXZ(0, 0)
  if (!Number.isFinite(campusOriginElevRaw)) {
    throw new Error('无法采样校园原点 (0, 0) 高程，DEM 数据异常')
  }

  const floatGrid = new Float32Array(GRID_WIDTH * GRID_HEIGHT)
  let minElev = Number.POSITIVE_INFINITY
  let maxElev = Number.NEGATIVE_INFINITY
  let invalidCount = 0

  for (let row = 0; row < GRID_HEIGHT; row++) {
    const z = TERRAIN_BOUNDS.minZ + (row / (GRID_HEIGHT - 1)) * (TERRAIN_BOUNDS.maxZ - TERRAIN_BOUNDS.minZ)
    for (let col = 0; col < GRID_WIDTH; col++) {
      const x = TERRAIN_BOUNDS.minX + (col / (GRID_WIDTH - 1)) * (TERRAIN_BOUNDS.maxX - TERRAIN_BOUNDS.minX)
      const val = sampleAtXZ(x, z)
      if (!Number.isFinite(val)) {
        floatGrid[row * GRID_WIDTH + col] = campusOriginElevRaw
        invalidCount++
      } else {
        floatGrid[row * GRID_WIDTH + col] = val
        if (val < minElev) minElev = val
        if (val > maxElev) maxElev = val
      }
    }
  }

  if (invalidCount > 0) {
    console.warn(`[fetch-dem] 检测到 ${invalidCount} 个无效像元，已用原点高程回退`)
  }

  // 量化为 16 位灰度 PNG（保留亚厘米级高程精度）
  const elevSpan = maxElev - minElev
  const u16 = new Uint16Array(GRID_WIDTH * GRID_HEIGHT)
  for (let i = 0; i < floatGrid.length; i++) {
    const norm = elevSpan === 0 ? 0 : Math.min(1, Math.max(0, (floatGrid[i] - minElev) / elevSpan))
    u16[i] = Math.round(norm * 65535)
  }

  let pngWidth = GRID_WIDTH
  let pngHeight = GRID_HEIGHT
  let pngBytes = encode({
    width: pngWidth,
    height: pngHeight,
    data: u16,
    depth: 16,
    channels: 1,
    zlib: { level: 9 },
  })

  // 若 384x384 体积超限，自动回退到 256x256（仍优于 GLO-30 原生 30m 采样间隔）
  if (pngBytes.byteLength >= MAX_PNG_BYTES) {
    pngWidth = 256
    pngHeight = 256
    const fallbackU16 = new Uint16Array(pngWidth * pngHeight)
    for (let row = 0; row < pngHeight; row++) {
      const z = TERRAIN_BOUNDS.minZ + (row / (pngHeight - 1)) * (TERRAIN_BOUNDS.maxZ - TERRAIN_BOUNDS.minZ)
      for (let col = 0; col < pngWidth; col++) {
        const x = TERRAIN_BOUNDS.minX + (col / (pngWidth - 1)) * (TERRAIN_BOUNDS.maxX - TERRAIN_BOUNDS.minX)
        const val = sampleAtXZ(x, z)
        const safe = Number.isFinite(val) ? val : campusOriginElevRaw
        const norm = elevSpan === 0 ? 0 : Math.min(1, Math.max(0, (safe - minElev) / elevSpan))
        fallbackU16[row * pngWidth + col] = Math.round(norm * 65535)
      }
    }
    pngBytes = encode({
      width: pngWidth,
      height: pngHeight,
      data: fallbackU16,
      depth: 16,
      channels: 1,
      zlib: { level: 9 },
    })
  }

  const meta = {
    width: pngWidth,
    height: pngHeight,
    minX: TERRAIN_BOUNDS.minX,
    maxX: TERRAIN_BOUNDS.maxX,
    minZ: TERRAIN_BOUNDS.minZ,
    maxZ: TERRAIN_BOUNDS.maxZ,
    minElev: Number(minElev.toFixed(3)),
    maxElev: Number(maxElev.toFixed(3)),
    campusOriginElev: Number(campusOriginElevRaw.toFixed(3)),
  }

  const pngPath = path.join(dataDir, 'terrain.png')
  const metaPath = path.join(dataDir, 'terrain-meta.json')
  await writeFile(pngPath, pngBytes)
  await writeFile(metaPath, `${JSON.stringify(meta, null, 2)}\n`, 'utf8')

  const probes = [
    ['中心(0,0)', 0, 0],
    ['正北(-Z 2500m)', 0, -2500],
    ['西北(-2000,-2000)', -2000, -2000],
    ['正西(-X 2500m)', -2500, 0],
    ['西南(-2000,2000)', -2000, 2000],
    ['正东(+X 2500m)', 2500, 0],
    ['正南(+Z 2500m)', 0, 2500],
  ]
  const probeText = probes
    .map(([label, x, z]) => `${label}=${sampleAtXZ(x, z).toFixed(1)}m`)
    .join(' | ')

  console.log(
    `[fetch-dem] 完成 | ${pngWidth}x${pngHeight} | terrain.png=${(pngBytes.byteLength / 1024).toFixed(1)} KB | min=${meta.minElev}m max=${meta.maxElev}m origin=${meta.campusOriginElev}m`,
  )
  console.log(`[fetch-dem] 方位海拔: ${probeText}`)
}

main().catch((err) => {
  console.error('[fetch-dem] 失败:', err)
  process.exitCode = 1
})
