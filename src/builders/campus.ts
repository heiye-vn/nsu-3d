import * as THREE from 'three'
import type { CampusData } from '../core/campus-schema.ts'
import { createBuildContext } from '../core/build-context.ts'
import type { CollisionWorld } from '../core/collision.ts'
import type { TerrainSampler } from '../core/terrain.ts'
import { buildBuilding, createBuildingMaterials } from './building.ts'
import { buildGround } from './ground.ts'

export interface BuiltCampus {
  root: THREE.Group
  buildingsGroup: THREE.Group
  groundGroup: THREE.Group
  setAuditMode(enabled: boolean): void
  stats: {
    buildingCount: number
    drawCalls: number
    estimatedCount: number
  }
}

interface EstimatedWallEntry {
  mesh: THREE.Mesh
  normalMat: THREE.MeshStandardMaterial
  auditMat: THREE.MeshStandardMaterial
}

function countMeshes(root: THREE.Object3D): number {
  let count = 0
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) count++
  })
  return count
}

/**
 * 构建完整静态合批校园（贴地路网/水体/广场/绿地 + 参数化白模建筑与碰撞体）。
 */
export function buildCampus(opts: {
  data: CampusData
  terrain: TerrainSampler
  collision: CollisionWorld
  quality: 'high' | 'low'
}): BuiltCampus {
  const { data, terrain, collision, quality } = opts
  const root = new THREE.Group()
  root.name = 'campus'

  const groundGroup = buildGround({ data, terrain, collision, quality })
  root.add(groundGroup)

  const materials = createBuildingMaterials(quality)
  const buildingCtx = createBuildContext({ name: 'buildings', collision })
  const tempBuildingGeometries: THREE.BufferGeometry[] = []
  let estimatedCount = 0

  for (let i = 0; i < data.buildings.length; i++) {
    const building = data.buildings[i]
    if (building.heightSource === 'estimated') {
      estimatedCount++
    }
    buildBuilding({
      building,
      terrain,
      ctx: buildingCtx,
      materials,
      disposables: tempBuildingGeometries,
    })
  }

  const buildingsGroup = buildingCtx.finish()
  for (let i = 0; i < tempBuildingGeometries.length; i++) {
    tempBuildingGeometries[i].dispose()
  }
  const estimatedWalls: EstimatedWallEntry[] = []

  for (const child of buildingsGroup.children) {
    if (!(child instanceof THREE.Mesh)) continue
    child.castShadow = quality === 'high'
    child.receiveShadow = true

    const mat = child.material as THREE.MeshStandardMaterial
    const wallMeta = materials.wallMetaByMaterial.get(mat)
    if (wallMeta) {
      child.name = `buildings-walls-${wallMeta.heightSource}-${wallMeta.style}`
      child.userData.heightSource = wallMeta.heightSource
      child.userData.style = wallMeta.style
      if (wallMeta.heightSource === 'estimated') {
        estimatedWalls.push({
          mesh: child,
          normalMat: mat,
          auditMat: wallMeta.auditMat,
        })
      }
      continue
    }

    const roofType = materials.roofMetaByMaterial.get(mat)
    if (roofType) {
      child.name = `buildings-roof-${roofType}`
      child.userData.roof = roofType
    }
  }

  root.add(buildingsGroup)

  const setAuditMode = (enabled: boolean): void => {
    buildingsGroup.userData.auditMode = enabled
    for (let i = 0; i < estimatedWalls.length; i++) {
      const entry = estimatedWalls[i]
      entry.mesh.material = enabled ? entry.auditMat : entry.normalMat
    }
  }

  return {
    root,
    buildingsGroup,
    groundGroup,
    setAuditMode,
    stats: {
      buildingCount: data.buildings.length,
      drawCalls: countMeshes(root),
      estimatedCount,
    },
  }
}
