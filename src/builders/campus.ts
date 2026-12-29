import * as THREE from 'three'
import type { CampusData, LandmarkId } from '../core/campus-schema.ts'
import { createBuildContext } from '../core/build-context.ts'
import type { CollisionWorld } from '../core/collision.ts'
import type { TerrainSampler } from '../core/terrain.ts'
import {
  computeLandmarkPlacement,
  type Landmark,
  type LandmarkPlacement,
  type Viewpoint,
} from '../landmarks/types.ts'
import { buildBuilding, createBuildingMaterials } from './building.ts'
import { buildCampusFoliage } from './foliage.ts'
import { buildGround } from './ground.ts'

export interface BuiltCampus {
  root: THREE.Group
  buildingsGroup: THREE.Group
  groundGroup: THREE.Group
  foliageGroup: THREE.Group
  landmarksGroup: THREE.Group
  landmarkPlacements: Map<LandmarkId, LandmarkPlacement>
  viewpointMap: Map<LandmarkId, Viewpoint[]>
  setAuditMode(enabled: boolean): void
  dispose(): void
  stats: {
    buildingCount: number
    landmarkCount: number
    treeCount: number
    drawCalls: number
    estimatedCount: number
  }
}

interface EstimatedWallEntry {
  mesh: THREE.Mesh
  normalMat: THREE.MeshStandardMaterial
  auditMat: THREE.MeshStandardMaterial
}

const TEXTURE_KEYS = [
  'map',
  'normalMap',
  'roughnessMap',
  'metalnessMap',
  'emissiveMap',
  'aoMap',
  'alphaMap',
  'bumpMap',
] as const

function countMeshes(root: THREE.Object3D): number {
  let count = 0
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) count++
  })
  return count
}

function collectMaterialTextures(mat: THREE.Material, out: Set<THREE.Texture>): void {
  const rec = mat as unknown as Record<string, unknown>
  for (let i = 0; i < TEXTURE_KEYS.length; i++) {
    const candidate = rec[TEXTURE_KEYS[i]]
    if (candidate instanceof THREE.Texture) {
      out.add(candidate)
    }
  }
}

/**
 * 构建完整静态合批校园（贴地路网/水体/广场/绿地 + 参数化白模建筑 + 可选精建地标接管与碰撞体）。
 */
export function buildCampus(opts: {
  data: CampusData
  terrain: TerrainSampler
  collision: CollisionWorld
  quality: 'high' | 'low'
  landmarks?: readonly Landmark[]
}): BuiltCampus {
  const { data, terrain, collision, quality } = opts
  const landmarks = opts.landmarks ?? []
  const handledLandmarks = new Set<LandmarkId>()
  for (let i = 0; i < landmarks.length; i++) {
    handledLandmarks.add(landmarks[i].id)
  }

  const root = new THREE.Group()
  root.name = 'campus'

  const groundGroup = buildGround({ data, terrain, collision, quality })
  root.add(groundGroup)

  const materials = createBuildingMaterials(quality)
  const buildingCtx = createBuildContext({ name: 'buildings', collision })
  const tempBuildingGeometries: THREE.BufferGeometry[] = []
  let buildingCount = 0
  let estimatedCount = 0

  for (let i = 0; i < data.buildings.length; i++) {
    const building = data.buildings[i]
    if (building.landmark && handledLandmarks.has(building.landmark)) {
      continue
    }
    buildingCount++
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

  const landmarksGroup = new THREE.Group()
  landmarksGroup.name = 'landmarks'
  const landmarkPlacements = new Map<LandmarkId, LandmarkPlacement>()
  const viewpointMap = new Map<LandmarkId, Viewpoint[]>()

  for (let i = 0; i < landmarks.length; i++) {
    const lm = landmarks[i]
    const placement = computeLandmarkPlacement({ id: lm.id, data, terrain })
    const lmCtx = createBuildContext({
      name: `landmark-${lm.id}`,
      origin: { x: placement.center.x, y: 0, z: placement.center.z },
      yaw: placement.yaw,
    })

    const lmDisposables: THREE.BufferGeometry[] = []
    lm.build({ ctx: lmCtx, placement, terrain, quality, disposables: lmDisposables })
    const lmGroup = lmCtx.finish()
    for (let d = 0; d < lmDisposables.length; d++) {
      lmDisposables[d].dispose()
    }
    lmGroup.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.castShadow = quality === 'high'
        obj.receiveShadow = true
      }
    })
    landmarksGroup.add(lmGroup)

    const colliders = lm.colliders(placement)
    for (let c = 0; c < colliders.length; c++) {
      collision.add(colliders[c])
    }

    landmarkPlacements.set(lm.id, placement)
    viewpointMap.set(lm.id, lm.viewpoints(placement))
  }

  root.add(landmarksGroup)

  const foliage = buildCampusFoliage({ data, terrain, collision, quality })
  const foliageGroup = foliage.group
  root.add(foliageGroup)

  const setAuditMode = (enabled: boolean): void => {
    buildingsGroup.userData.auditMode = enabled
    for (let i = 0; i < estimatedWalls.length; i++) {
      const entry = estimatedWalls[i]
      entry.mesh.material = enabled ? entry.auditMat : entry.normalMat
    }
  }

  let disposed = false
  const dispose = (): void => {
    if (disposed) return
    disposed = true

    const geometries = new Set<THREE.BufferGeometry>()
    const mats = new Set<THREE.Material>()
    const textures = new Set<THREE.Texture>()

    root.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return
      if (obj instanceof THREE.InstancedMesh) {
        obj.dispose()
      }
      geometries.add(obj.geometry)
      if (Array.isArray(obj.material)) {
        for (let i = 0; i < obj.material.length; i++) {
          mats.add(obj.material[i])
        }
      } else {
        mats.add(obj.material)
      }
    })

    for (const mat of materials.wallMaterials.values()) mats.add(mat)
    for (const mat of materials.auditMaterials.values()) mats.add(mat)
    for (const mat of materials.roofMaterials.values()) mats.add(mat)

    for (const mat of mats) {
      collectMaterialTextures(mat, textures)
    }
    for (const tex of textures) tex.dispose()
    for (const mat of mats) mat.dispose()
    for (const geom of geometries) geom.dispose()
  }

  return {
    root,
    buildingsGroup,
    groundGroup,
    foliageGroup,
    landmarksGroup,
    landmarkPlacements,
    viewpointMap,
    setAuditMode,
    dispose,
    stats: {
      buildingCount,
      landmarkCount: landmarks.length,
      treeCount: foliage.treeCount,
      drawCalls: countMeshes(root),
      estimatedCount,
    },
  }
}
