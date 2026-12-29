/// <reference types="vite/client" />
import * as THREE from 'three'
import type { TerrainSampler } from './terrain.ts'

export interface DevOverlay {
  setVisible(v: boolean): void
  setOpacity(alpha: number): void
  dispose(): void
}

interface SatelliteMeta {
  minX: number
  maxX: number
  minZ: number
  maxZ: number
}

function isValidSatelliteMeta(value: unknown): value is SatelliteMeta {
  if (typeof value !== 'object' || value === null) return false
  const rec = value as Record<string, unknown>
  return (
    typeof rec.minX === 'number' &&
    typeof rec.maxX === 'number' &&
    typeof rec.minZ === 'number' &&
    typeof rec.maxZ === 'number' &&
    Number.isFinite(rec.minX) &&
    Number.isFinite(rec.maxX) &&
    Number.isFinite(rec.minZ) &&
    Number.isFinite(rec.maxZ) &&
    rec.maxX > rec.minX &&
    rec.maxZ > rec.minZ
  )
}

function clamp01(alpha: number): number {
  if (!Number.isFinite(alpha)) return 0.5
  return alpha < 0 ? 0 : alpha > 1 ? 1 : alpha
}

/**
 * 仅在开发模式下加载本地校准卫星图与范围元数据，用于校验 < 5 m 卫星对齐精度。
 * 生产构建中 `import.meta.env.DEV` 为 false，整段实现会被死代码消除并返回 null。
 */
export function createDevSatelliteOverlay(
  scene: THREE.Scene,
  terrain: TerrainSampler,
): DevOverlay | null {
  if (!import.meta.env.DEV) {
    return null
  }

  let disposed = false
  let visible = true
  let opacity = 0.5
  let mesh: THREE.Mesh | null = null
  let geometry: THREE.BufferGeometry | null = null
  let material: THREE.MeshBasicMaterial | null = null
  let texture: THREE.Texture | null = null

  const loadOverlay = async (): Promise<void> => {
    if (typeof fetch !== 'function' || typeof Image === 'undefined') {
      return
    }
    try {
      const metaRes = await fetch('/refs/satellite-meta.json')
      if (!metaRes.ok || disposed) return
      const metaRaw: unknown = await metaRes.json()
      if (!isValidSatelliteMeta(metaRaw) || disposed) return

      const loader = new THREE.TextureLoader()
      const loadedTex = await loader.loadAsync('/refs/satellite.png')
      if (disposed) {
        loadedTex.dispose()
        return
      }
      loadedTex.colorSpace = THREE.SRGBColorSpace

      const spanX = metaRaw.maxX - metaRaw.minX
      const spanZ = metaRaw.maxZ - metaRaw.minZ
      const segs = 32
      const planeGeom = new THREE.PlaneGeometry(spanX, spanZ, segs, segs)
      planeGeom.rotateX(-Math.PI / 2)
      const cx = (metaRaw.minX + metaRaw.maxX) * 0.5
      const cz = (metaRaw.minZ + metaRaw.maxZ) * 0.5
      const pos = planeGeom.getAttribute('position')
      for (let i = 0; i < pos.count; i++) {
        const wx = cx + pos.getX(i)
        const wz = cz + pos.getZ(i)
        pos.setXYZ(i, wx, terrain.heightAt(wx, wz) + 0.25, wz)
      }
      pos.needsUpdate = true
      planeGeom.computeVertexNormals()

      const planeMat = new THREE.MeshBasicMaterial({
        map: loadedTex,
        transparent: true,
        opacity,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -5,
        polygonOffsetUnits: -5,
      })

      texture = loadedTex
      geometry = planeGeom
      material = planeMat
      mesh = new THREE.Mesh(planeGeom, planeMat)
      mesh.name = 'dev-satellite-overlay'
      mesh.visible = visible
      scene.add(mesh)
    } catch {
      // 可选校准文件缺失或读取失败时静默跳过
    }
  }

  void loadOverlay()

  return {
    setVisible(v: boolean): void {
      visible = v
      if (mesh) {
        mesh.visible = v
      }
    },
    setOpacity(alpha: number): void {
      opacity = clamp01(alpha)
      if (material) {
        material.opacity = opacity
      }
    },
    dispose(): void {
      if (disposed) return
      disposed = true
      if (mesh) {
        scene.remove(mesh)
        mesh = null
      }
      geometry?.dispose()
      geometry = null
      material?.dispose()
      material = null
      texture?.dispose()
      texture = null
    },
  }
}
