import earcut from 'earcut'
import * as THREE from 'three'
import type { Collider, CollisionWorld } from './collision.ts'
import type { Point2D } from './geo.ts'

const DUPLICATE_EPS = 1e-6
const UINT16_MAX_SAFE_VERTS = 65535

/** 共享单位立方体几何体（finish 时不释放）。 */
const UNIT_BOX_GEOMETRY = new THREE.BoxGeometry(1, 1, 1)

export interface BoxOptions {
  x: number
  /** 立方体中心 Y 坐标（与 Three.js BoxGeometry 语义一致）。 */
  y: number
  z: number
  w: number
  h: number
  d: number
  material: number | THREE.Material
  /** 绕 Y 轴旋转角（弧度），遵循 Three.js `rotation.y` 约定。 */
  yaw?: number
}

export interface ExtrudeOptions {
  ring: Point2D[]
  baseY: number
  height: number
  material: number | THREE.Material
}

export interface BuildContext {
  readonly group: THREE.Group
  box(opts: BoxOptions): THREE.Mesh
  extrude(opts: ExtrudeOptions): THREE.Mesh
  mesh(
    geometry: THREE.BufferGeometry,
    material: number | THREE.Material,
    pose?: { x?: number; y?: number; z?: number; yaw?: number },
  ): THREE.Mesh
  addCollider(collider: Collider): void
  finish(): THREE.Group
}

interface BuildEntry {
  mesh: THREE.Mesh
  material: number | THREE.Material
}

function sanitizeRing(ring: Point2D[]): Point2D[] {
  const out: Point2D[] = []
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i]
    if (!Number.isFinite(p.x) || !Number.isFinite(p.z)) continue
    const prev = out[out.length - 1]
    if (!prev || Math.hypot(p.x - prev.x, p.z - prev.z) > DUPLICATE_EPS) {
      out.push({ x: p.x, z: p.z })
    }
  }
  while (
    out.length > 1 &&
    Math.hypot(out[out.length - 1].x - out[0].x, out[out.length - 1].z - out[0].z) <= DUPLICATE_EPS
  ) {
    out.pop()
  }
  return out
}

function signedAreaXZ(ring: Point2D[]): number {
  let sum = 0
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]
    const b = ring[(i + 1) % ring.length]
    sum += a.x * b.z - b.x * a.z
  }
  return sum * 0.5
}

function createIndexArray(indices: number[], vertexCount: number): Uint16Array | Uint32Array {
  return vertexCount >= UINT16_MAX_SAFE_VERTS
    ? new Uint32Array(indices)
    : new Uint16Array(indices)
}

function buildExtrudedGeometry(ring: Point2D[], baseY: number, height: number): THREE.BufferGeometry {
  const clean = sanitizeRing(ring)
  const geometry = new THREE.BufferGeometry()
  if (clean.length < 3) {
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(0), 3))
    geometry.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(0), 3))
    geometry.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(0), 2))
    return geometry
  }

  // 在 +Y 朝上的 XZ 平面，俯视 CCW 对应 signedAreaXZ < 0
  if (signedAreaXZ(clean) > 0) {
    clean.reverse()
  }

  const y0 = height >= 0 ? baseY : baseY + height
  const y1 = height >= 0 ? baseY + height : baseY
  const h = Math.abs(height)

  let minX = Infinity
  let minZ = Infinity
  for (let i = 0; i < clean.length; i++) {
    if (clean[i].x < minX) minX = clean[i].x
    if (clean[i].z < minZ) minZ = clean[i].z
  }

  const positions: number[] = []
  const normals: number[] = []
  const uvs: number[] = []
  const indices: number[] = []

  const flat: number[] = new Array(clean.length * 2)
  for (let i = 0; i < clean.length; i++) {
    flat[i * 2] = clean[i].x
    flat[i * 2 + 1] = clean[i].z
  }
  const triIndices = earcut(flat, null, 2)

  // 顶面（法线 +Y）
  const topBase = positions.length / 3
  for (let i = 0; i < clean.length; i++) {
    const p = clean[i]
    positions.push(p.x, y1, p.z)
    normals.push(0, 1, 0)
    uvs.push(p.x - minX, p.z - minZ)
  }

  const orientedTris: number[] = []
  for (let i = 0; i < triIndices.length; i += 3) {
    const i0 = triIndices[i]
    const i1 = triIndices[i + 1]
    const i2 = triIndices[i + 2]
    const a = clean[i0]
    const b = clean[i1]
    const c = clean[i2]
    // (b - a) × (c - a) 的 Y 分量 > 0 时三角形朝 +Y
    const crossY = (b.z - a.z) * (c.x - a.x) - (b.x - a.x) * (c.z - a.z)
    if (crossY >= 0) {
      orientedTris.push(i0, i1, i2)
    } else {
      orientedTris.push(i0, i2, i1)
    }
  }

  for (let i = 0; i < orientedTris.length; i++) {
    indices.push(topBase + orientedTris[i])
  }

  // 底面（法线 -Y）与侧面（米制 UV: u = 累计周长, v = 相对高度）
  if (h > 0) {
    const bottomBase = positions.length / 3
    for (let i = 0; i < clean.length; i++) {
      const p = clean[i]
      positions.push(p.x, y0, p.z)
      normals.push(0, -1, 0)
      uvs.push(p.x - minX, p.z - minZ)
    }
    for (let i = 0; i < orientedTris.length; i += 3) {
      indices.push(
        bottomBase + orientedTris[i],
        bottomBase + orientedTris[i + 2],
        bottomBase + orientedTris[i + 1],
      )
    }

    let perimeter = 0
    for (let i = 0; i < clean.length; i++) {
      const a = clean[i]
      const b = clean[(i + 1) % clean.length]
      const dx = b.x - a.x
      const dz = b.z - a.z
      const edgeLen = Math.hypot(dx, dz)
      if (edgeLen <= 1e-9) continue

      const nx = -dz / edgeLen
      const nz = dx / edgeLen
      const u0 = perimeter
      const u1 = perimeter + edgeLen
      perimeter = u1

      const vBase = positions.length / 3
      positions.push(
        a.x, y0, a.z,
        b.x, y0, b.z,
        b.x, y1, b.z,
        a.x, y1, a.z,
      )
      normals.push(
        nx, 0, nz,
        nx, 0, nz,
        nx, 0, nz,
        nx, 0, nz,
      )
      uvs.push(
        u0, 0,
        u1, 0,
        u1, h,
        u0, h,
      )
      indices.push(
        vBase, vBase + 1, vBase + 2,
        vBase, vBase + 2, vBase + 3,
      )
    }
  }

  const vertexCount = positions.length / 3
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  geometry.setIndex(new THREE.BufferAttribute(createIndexArray(indices, vertexCount), 1))
  return geometry
}

function mergeEntries(entries: BuildEntry[], usePlainVertexColors: boolean): THREE.BufferGeometry | null {
  let totalVerts = 0
  let totalIndices = 0
  let includeColors = usePlainVertexColors

  const prepared: {
    geometry: THREE.BufferGeometry
    colorHex: number
  }[] = []

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]
    entry.mesh.updateMatrix()
    const geom = entry.mesh.geometry.clone()
    geom.applyMatrix4(entry.mesh.matrix)

    const pos = geom.getAttribute('position')
    if (!pos || pos.count === 0) {
      geom.dispose()
      continue
    }

    if (!geom.getAttribute('normal')) {
      geom.computeVertexNormals()
    }
    if (!usePlainVertexColors && geom.getAttribute('color')) {
      includeColors = true
    }

    const idx = geom.getIndex()
    totalVerts += pos.count
    totalIndices += idx ? idx.count : pos.count
    prepared.push({
      geometry: geom,
      colorHex: typeof entry.material === 'number' ? entry.material : 0xffffff,
    })
  }

  if (totalVerts === 0 || prepared.length === 0) {
    for (let i = 0; i < prepared.length; i++) {
      prepared[i].geometry.dispose()
    }
    return null
  }

  const positions = new Float32Array(totalVerts * 3)
  const normals = new Float32Array(totalVerts * 3)
  const uvs = new Float32Array(totalVerts * 2)
  const colors = includeColors ? new Float32Array(totalVerts * 3) : null
  const indices =
    totalVerts >= UINT16_MAX_SAFE_VERTS
      ? new Uint32Array(totalIndices)
      : new Uint16Array(totalIndices)

  const tempColor = new THREE.Color()
  let vOffset = 0
  let iOffset = 0

  for (let p = 0; p < prepared.length; p++) {
    const { geometry: geom, colorHex } = prepared[p]
    const pos = geom.getAttribute('position')
    const norm = geom.getAttribute('normal')
    const uv = geom.getAttribute('uv')
    const col = geom.getAttribute('color')
    const count = pos.count

    for (let v = 0; v < count; v++) {
      const dst3 = (vOffset + v) * 3
      const dst2 = (vOffset + v) * 2
      positions[dst3] = pos.getX(v)
      positions[dst3 + 1] = pos.getY(v)
      positions[dst3 + 2] = pos.getZ(v)

      normals[dst3] = norm.getX(v)
      normals[dst3 + 1] = norm.getY(v)
      normals[dst3 + 2] = norm.getZ(v)

      if (uv) {
        uvs[dst2] = uv.getX(v)
        uvs[dst2 + 1] = uv.getY(v)
      }
    }

    if (colors) {
      if (usePlainVertexColors) {
        // Color.setHex 在 Three.js 色彩管理下自动完成 sRGB -> linear 转换
        tempColor.setHex(colorHex)
        for (let v = 0; v < count; v++) {
          const dst3 = (vOffset + v) * 3
          colors[dst3] = tempColor.r
          colors[dst3 + 1] = tempColor.g
          colors[dst3 + 2] = tempColor.b
        }
      } else if (col) {
        for (let v = 0; v < count; v++) {
          const dst3 = (vOffset + v) * 3
          colors[dst3] = col.getX(v)
          colors[dst3 + 1] = col.getY(v)
          colors[dst3 + 2] = col.getZ(v)
        }
      } else {
        for (let v = 0; v < count; v++) {
          const dst3 = (vOffset + v) * 3
          colors[dst3] = 1
          colors[dst3 + 1] = 1
          colors[dst3 + 2] = 1
        }
      }
    }

    const idx = geom.getIndex()
    if (idx) {
      for (let k = 0; k < idx.count; k++) {
        indices[iOffset + k] = vOffset + idx.getX(k)
      }
      iOffset += idx.count
    } else {
      for (let k = 0; k < count; k++) {
        indices[iOffset + k] = vOffset + k
      }
      iOffset += count
    }

    vOffset += count
    geom.dispose()
  }

  const merged = new THREE.BufferGeometry()
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3))
  merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2))
  if (colors) {
    merged.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  }
  merged.setIndex(new THREE.BufferAttribute(indices, 1))
  return merged
}

/**
 * 创建建筑/场景构件构建上下文：收集图元与局部碰撞体，`finish()` 按材质执行静态合批。
 */
export function createBuildContext(opts: {
  name: string
  origin?: { x: number; y?: number; z: number }
  yaw?: number
  collision?: CollisionWorld
}): BuildContext {
  const group = new THREE.Group()
  group.name = opts.name

  const ox = opts.origin?.x ?? 0
  const oy = opts.origin?.y ?? 0
  const oz = opts.origin?.z ?? 0
  const groupYaw = opts.yaw ?? 0
  const cosY = Math.cos(groupYaw)
  const sinY = Math.sin(groupYaw)

  group.position.set(ox, oy, oz)
  group.rotation.y = groupYaw

  const entries: BuildEntry[] = []
  const ownedGeometries = new Set<THREE.BufferGeometry>()
  const plainMaterials = new Map<number, THREE.MeshStandardMaterial>()
  let finished = false

  function assertNotFinished(): void {
    if (finished) {
      throw new Error(`BuildContext "${opts.name}" 已调用 finish()，不可继续添加图元`)
    }
  }

  function resolvePreviewMaterial(material: number | THREE.Material): THREE.Material {
    if (typeof material !== 'number') return material
    let cached = plainMaterials.get(material)
    if (!cached) {
      cached = new THREE.MeshStandardMaterial({
        color: material,
        roughness: 0.85,
        metalness: 0.05,
      })
      plainMaterials.set(material, cached)
    }
    return cached
  }

  function registerMesh(
    geometry: THREE.BufferGeometry,
    material: number | THREE.Material,
    pose?: { x?: number; y?: number; z?: number; yaw?: number },
    scale?: { x: number; y: number; z: number },
  ): THREE.Mesh {
    assertNotFinished()
    const mesh = new THREE.Mesh(geometry, resolvePreviewMaterial(material))
    mesh.position.set(pose?.x ?? 0, pose?.y ?? 0, pose?.z ?? 0)
    mesh.rotation.y = pose?.yaw ?? 0
    if (scale) {
      mesh.scale.set(scale.x, scale.y, scale.z)
    }
    group.add(mesh)
    entries.push({ mesh, material })
    return mesh
  }

  function toWorldXZ(lx: number, lz: number): Point2D {
    return {
      x: ox + lx * cosY + lz * sinY,
      z: oz - lx * sinY + lz * cosY,
    }
  }

  return {
    group,

    box(boxOpts: BoxOptions): THREE.Mesh {
      return registerMesh(
        UNIT_BOX_GEOMETRY,
        boxOpts.material,
        { x: boxOpts.x, y: boxOpts.y, z: boxOpts.z, yaw: boxOpts.yaw },
        { x: boxOpts.w, y: boxOpts.h, z: boxOpts.d },
      )
    },

    extrude(extOpts: ExtrudeOptions): THREE.Mesh {
      const geom = buildExtrudedGeometry(extOpts.ring, extOpts.baseY, extOpts.height)
      ownedGeometries.add(geom)
      return registerMesh(geom, extOpts.material)
    },

    mesh(
      geometry: THREE.BufferGeometry,
      material: number | THREE.Material,
      pose?: { x?: number; y?: number; z?: number; yaw?: number },
    ): THREE.Mesh {
      return registerMesh(geometry, material, pose)
    },

    addCollider(collider: Collider): void {
      assertNotFinished()
      if (!opts.collision) return
      if (collider.kind === 'obb') {
        const p = toWorldXZ(collider.x, collider.z)
        opts.collision.add({
          kind: 'obb',
          id: collider.id,
          x: p.x,
          z: p.z,
          halfW: collider.halfW,
          halfD: collider.halfD,
          yaw: collider.yaw + groupYaw,
          minY: collider.minY + oy,
          maxY: collider.maxY + oy,
        })
        return
      }
      opts.collision.add({
        kind: 'polygon',
        id: collider.id,
        ring: collider.ring.map((pt) => toWorldXZ(pt.x, pt.z)),
        minY: collider.minY + oy,
        maxY: collider.maxY + oy,
        isWater: collider.isWater,
      })
    },

    finish(): THREE.Group {
      if (finished) return group
      finished = true

      const plainEntries: BuildEntry[] = []
      const materialBuckets = new Map<THREE.Material, BuildEntry[]>()

      for (let i = 0; i < entries.length; i++) {
        const entry = entries[i]
        group.remove(entry.mesh)
        if (typeof entry.material === 'number') {
          plainEntries.push(entry)
        } else {
          let bucket = materialBuckets.get(entry.material)
          if (!bucket) {
            bucket = []
            materialBuckets.set(entry.material, bucket)
          }
          bucket.push(entry)
        }
      }

      if (plainEntries.length > 0) {
        const merged = mergeEntries(plainEntries, true)
        if (merged) {
          const plainMat = new THREE.MeshStandardMaterial({
            vertexColors: true,
            roughness: 0.85,
            metalness: 0.05,
          })
          const plainMesh = new THREE.Mesh(merged, plainMat)
          plainMesh.name = `${opts.name}-plain`
          group.add(plainMesh)
        }
      }

      let matIndex = 0
      for (const [mat, bucket] of materialBuckets.entries()) {
        const merged = mergeEntries(bucket, false)
        if (merged) {
          const mesh = new THREE.Mesh(merged, mat)
          mesh.name = `${opts.name}-mat-${matIndex++}`
          group.add(mesh)
        }
      }

      // 释放内部创建的临时几何体与纯色预览材质，不释放共享单位立方体及外部传入资源
      for (const geom of ownedGeometries) {
        geom.dispose()
      }
      ownedGeometries.clear()
      for (const mat of plainMaterials.values()) {
        mat.dispose()
      }
      plainMaterials.clear()
      entries.length = 0

      return group
    },
  }
}
