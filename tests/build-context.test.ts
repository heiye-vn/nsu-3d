import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { createBuildContext } from '../src/core/build-context'
import { CollisionWorld } from '../src/core/collision'

function countMeshStats(group: THREE.Group): {
  meshCount: number
  vertices: number
  triangles: number
} {
  let meshCount = 0
  let vertices = 0
  let triangles = 0
  for (const child of group.children) {
    if (!(child instanceof THREE.Mesh)) continue
    meshCount++
    const pos = child.geometry.getAttribute('position')
    vertices += pos ? pos.count : 0
    const idx = child.geometry.getIndex()
    if (idx) {
      triangles += idx.count / 3
    } else if (pos) {
      triangles += pos.count / 3
    }
  }
  return { meshCount, vertices, triangles }
}

describe('BuildContext', () => {
  it('merges 20 plain-color meshes and 5 textured meshes into <= 2 draw meshes preserving counts', () => {
    const ctx = createBuildContext({ name: 'demo-building' })
    const texturedMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.7,
    })

    const palette = [0xd8c9b0, 0x8b3a2b, 0x4b5563, 0x2f6f4e]
    for (let i = 0; i < 20; i++) {
      ctx.box({
        x: i * 2,
        y: 1.5,
        z: 0,
        w: 1.5,
        h: 3,
        d: 1.5,
        material: palette[i % palette.length],
        yaw: i * 0.1,
      })
    }

    for (let i = 0; i < 5; i++) {
      ctx.box({
        x: i * 3,
        y: 2,
        z: 6,
        w: 2,
        h: 4,
        d: 0.5,
        material: texturedMat,
      })
    }

    const before = countMeshStats(ctx.group)
    expect(before.meshCount).toBe(25)

    const result = ctx.finish()
    expect(result).toBe(ctx.group)
    expect(result.name).toBe('demo-building')

    const after = countMeshStats(result)
    expect(after.meshCount).toBeLessThanOrEqual(2)
    expect(after.vertices).toBe(before.vertices)
    expect(after.triangles).toBe(before.triangles)

    const plainMesh = result.children.find(
      (c): c is THREE.Mesh =>
        c instanceof THREE.Mesh &&
        c.material instanceof THREE.MeshStandardMaterial &&
        c.material.vertexColors === true,
    )
    expect(plainMesh).toBeDefined()
    expect(plainMesh?.geometry.getAttribute('color')).toBeDefined()
    expect(plainMesh?.geometry.getAttribute('normal')).toBeDefined()
    expect(plainMesh?.geometry.getAttribute('uv')).toBeDefined()
    expect(plainMesh?.geometry.getIndex()?.array).toBeInstanceOf(Uint16Array)

    const texMesh = result.children.find(
      (c): c is THREE.Mesh => c instanceof THREE.Mesh && c.material === texturedMat,
    )
    expect(texMesh).toBeDefined()
  })

  it('extrudes concave polygon rings with outward normals and metric side UVs', () => {
    const ctx = createBuildContext({ name: 'u-hall' })
    const ring = [
      { x: 0, z: 0 },
      { x: 4, z: 0 },
      { x: 4, z: 6 },
      { x: 10, z: 6 },
      { x: 10, z: 0 },
      { x: 14, z: 0 },
      { x: 14, z: 10 },
      { x: 0, z: 10 },
    ]
    const mesh = ctx.extrude({ ring, baseY: 2, height: 8, material: 0xc2b29f })
    const pos = mesh.geometry.getAttribute('position')
    const norm = mesh.geometry.getAttribute('normal')
    const uv = mesh.geometry.getAttribute('uv')
    expect(pos.count).toBeGreaterThan(0)
    expect(norm.count).toBe(pos.count)
    expect(uv.count).toBe(pos.count)

    mesh.geometry.computeBoundingBox()
    expect(mesh.geometry.boundingBox?.min.y).toBeCloseTo(2, 5)
    expect(mesh.geometry.boundingBox?.max.y).toBeCloseTo(10, 5)

    // 检查侧面米制 UV（u 为累计周长 60 m，v 为相对高度 0..8 m）
    let maxSideU = 0
    let maxSideV = 0
    let minSideV = Infinity
    for (let i = 0; i < uv.count; i++) {
      if (Math.abs(norm.getY(i)) < 0.1) {
        maxSideU = Math.max(maxSideU, uv.getX(i))
        maxSideV = Math.max(maxSideV, uv.getY(i))
        minSideV = Math.min(minSideV, uv.getY(i))
      }
    }
    expect(maxSideU).toBeCloseTo(60, 4)
    expect(minSideV).toBeCloseTo(0, 4)
    expect(maxSideV).toBeCloseTo(8, 4)

    // 检查顶部面积、法线方向及绕序（U 形面积 = 14*10 - 6*6 = 104）
    const idx = mesh.geometry.getIndex()!
    let topArea = 0
    let hasUp = false
    let hasDown = false
    for (let i = 0; i < idx.count; i += 3) {
      const a = idx.getX(i)
      const b = idx.getX(i + 1)
      const c = idx.getX(i + 2)
      const nY = norm.getY(a)
      if (nY > 0.99) {
        hasUp = true
        const ax = pos.getX(a), az = pos.getZ(a)
        const bx = pos.getX(b), bz = pos.getZ(b)
        const cx = pos.getX(c), cz = pos.getZ(c)
        const crossY = (bz - az) * (cx - ax) - (bx - ax) * (cz - az)
        expect(crossY).toBeGreaterThan(0)
        topArea += crossY * 0.5
      } else if (nY < -0.99) {
        hasDown = true
        const ax = pos.getX(a), az = pos.getZ(a)
        const bx = pos.getX(b), bz = pos.getZ(b)
        const cx = pos.getX(c), cz = pos.getZ(c)
        const crossY = (bz - az) * (cx - ax) - (bx - ax) * (cz - az)
        expect(crossY).toBeLessThan(0)
      }
    }
    expect(hasUp).toBe(true)
    expect(hasDown).toBe(true)
    expect(topArea).toBeCloseTo(104, 4)

    const merged = ctx.finish()
    expect(merged.children.length).toBe(1)
  })

  it('uses Uint32Array index buffer when merged vertices >= 65535', () => {
    const ctx = createBuildContext({ name: 'huge-batch' })
    // 每个 BoxGeometry 有 24 顶点，2731 * 24 = 65544 >= 65535
    for (let i = 0; i < 2731; i++) {
      ctx.box({ x: i, y: 0, z: 0, w: 0.5, h: 0.5, d: 0.5, material: 0xaaaaaa })
    }
    const group = ctx.finish()
    const mergedMesh = group.children[0] as THREE.Mesh
    expect(mergedMesh.geometry.getAttribute('position').count).toBe(2731 * 24)
    expect(mergedMesh.geometry.getIndex()?.array).toBeInstanceOf(Uint32Array)
  })

  it('transforms local OBB and polygon colliders to world space using origin and yaw', () => {
    const world = new CollisionWorld(16)
    const origin = { x: 100, y: 5, z: -50 }
    const yaw = Math.PI / 2 // +X 转向 -Z，+Z 转向 +X
    const ctx = createBuildContext({ name: 'wing', origin, yaw, collision: world })

    ctx.addCollider({
      kind: 'obb',
      id: 'local-box',
      x: 10,
      z: 0,
      halfW: 2,
      halfD: 1,
      yaw: 0,
      minY: 0,
      maxY: 4,
    })
    ctx.addCollider({
      kind: 'polygon',
      id: 'local-poly',
      ring: [
        { x: 0, z: 4 },
        { x: 4, z: 4 },
        { x: 4, z: 8 },
        { x: 0, z: 8 },
      ],
      minY: 0,
      maxY: 4,
    })

    // 局部 (10, 0) 绕 Y 轴 +90° 后为 (0, -10)，叠加 origin -> (100, -60)，高度 [5, 9]
    expect(world.isBlocked(100, -60, 0.35, 5.5)).toBe(true)
    expect(world.isBlocked(100, -60, 0.35, 0)).toBe(false) // y=0 < minY=5
    expect(world.isBlocked(110, -50, 0.35, 5.5)).toBe(false)

    // 局部多边形中心 (2, 6) 绕 Y 轴 +90° 后为 (6, -2)，叠加 origin -> (106, -52)
    expect(world.isBlocked(106, -52, 0.35, 6)).toBe(true)
    expect(world.isBlocked(102, -44, 0.35, 6)).toBe(false)

    expect(ctx.group.position.x).toBe(100)
    expect(ctx.group.position.y).toBe(5)
    expect(ctx.group.position.z).toBe(-50)
    expect(ctx.group.rotation.y).toBeCloseTo(yaw, 9)
  })

  it('merges non-indexed custom geometries via ctx.mesh without losing vertices or triangles', () => {
    const ctx = createBuildContext({ name: 'custom-meshes' })
    const mat = new THREE.MeshStandardMaterial({ color: 0x336699 })
    const tri = new THREE.BufferGeometry()
    tri.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), 3),
    )

    ctx.mesh(tri, mat, { x: 0, y: 0, z: 0 })
    ctx.mesh(tri, mat, { x: 2, y: 0, z: 0, yaw: Math.PI / 2 })

    const before = countMeshStats(ctx.group)
    const group = ctx.finish()
    const after = countMeshStats(group)

    expect(after.meshCount).toBe(1)
    expect(after.vertices).toBe(before.vertices)
    expect(after.triangles).toBe(before.triangles)
    // 调用方传入的几何体不应被提前 dispose（仍可读）
    expect(tri.getAttribute('position').count).toBe(3)
    tri.dispose()
  })

  it('throws when addCollider is called after finish()', () => {
    const world = new CollisionWorld(16)
    const ctx = createBuildContext({ name: 'sealed-ctx', collision: world })
    ctx.finish()
    expect(() =>
      ctx.addCollider({
        kind: 'obb',
        id: 'late-wall',
        x: 0,
        z: 0,
        halfW: 1,
        halfD: 1,
        yaw: 0,
        minY: 0,
        maxY: 3,
      }),
    ).toThrow(/finish\(\)/)
  })
})
