// @ts-check
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  LANDMARK_IDS,
  parseCampusGeoJSON,
  validateCampusGeoJSON,
} from '../src/core/campus-schema.ts'

/**
 * 读取并校验 campus.geojson，返回解析后的统计摘要。
 * @param {string} filePath
 */
export async function validateCampusFile(filePath) {
  const rawText = await readFile(filePath, 'utf8')
  const json = JSON.parse(rawText)
  const validation = validateCampusGeoJSON(json)
  if (!validation.ok) {
    return {
      ok: false,
      errors: validation.errors,
      summary: null,
    }
  }

  const campus = parseCampusGeoJSON(json)
  const presentLandmarks = new Set(campus.landmarks.map((item) => item.id))
  const missingLandmarks = LANDMARK_IDS.filter((id) => !presentLandmarks.has(id))
  if (missingLandmarks.length > 0) {
    return {
      ok: false,
      errors: [`缺少必需地标锚点: ${missingLandmarks.join(', ')}`],
      summary: null,
    }
  }

  const confirmedCount = campus.buildings.filter((b) => b.heightSource === 'confirmed').length
  const estimatedCount = campus.buildings.length - confirmedCount

  return {
    ok: true,
    errors: [],
    summary: {
      buildings: campus.buildings.length,
      confirmedBuildings: confirmedCount,
      estimatedBuildings: estimatedCount,
      roads: campus.roads.length,
      waters: campus.waters.length,
      plazas: campus.plazas.length,
      greens: campus.greens.length,
      landmarks: campus.landmarks.length,
    },
  }
}

const isDirectRun =
  process.argv[1] !== undefined &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url

if (isDirectRun) {
  const targetPath = path.resolve(process.argv[2] ?? 'data/campus.geojson')
  validateCampusFile(targetPath)
    .then((result) => {
      if (!result.ok || !result.summary) {
        console.error(`[validate:data] 失败 (${result.errors.length} 个错误):`)
        for (const err of result.errors) {
          console.error(`  - ${err}`)
        }
        process.exitCode = 1
        return
      }
      const s = result.summary
      console.log(
        `[validate:data] 通过 | 楼宇: ${s.buildings} (confirmed=${s.confirmedBuildings}, estimated=${s.estimatedBuildings}) | 道路: ${s.roads} | 水体: ${s.waters} | 广场: ${s.plazas} | 绿地: ${s.greens} | 地标: ${s.landmarks}/11`,
      )
    })
    .catch((error) => {
      const message = error instanceof Error ? error.message : String(error)
      console.error(`[validate:data] 异常: ${message}`)
      process.exitCode = 1
    })
}
