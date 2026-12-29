import * as THREE from 'three'
import { addEntranceCanopy, addSignBoard } from '../builders/architectural.ts'
import { addStoneSteps } from '../builders/chuanxi.ts'
import type { Collider } from '../core/collision.ts'
import {
  compassYawBetween,
  localToWorldXZ,
  type Landmark,
  type LandmarkPlacement,
  type Viewpoint,
} from './types.ts'

const GYM_COLORS = {
  plinthDark: 0x4b535c,
  plinthStone: 0xc9c6bf,
  wallStone: 0xdfe3e6,
  glass: 0x355873,
  glassDeep: 0x264257,
  finMetal: 0x8e9aa6,
  roofMetal: 0x2e3944,
  roofRib: 0x222b33,
  roofFascia: 0xbac3cb,
  canopyRoof: 0x485c6c,
  trimDark: 0x2b343c,
} as const

interface BoxBetweenOptions {
  lx: number
  lz: number
  bottomY: number
  topY: number
  w: number
  d: number
  material: number
}

function samplePadRange(opts: {
  placement: LandmarkPlacement
  terrain: Parameters<Landmark['build']>[0]['terrain']
  cx: number
  cz: number
  w: number
  d: number
}): { minY: number; maxY: number } {
  const { placement, terrain, cx, cz, w, d } = opts
  const hw = w * 0.5
  const hd = d * 0.5
  let minY = Infinity
  let maxY = -Infinity
  for (const [dx, dz] of [
    [0, 0],
    [-hw, -hd],
    [hw, -hd],
    [-hw, hd],
    [hw, hd],
  ]) {
    const world = localToWorldXZ(placement, cx + dx, cz + dz)
    const y = terrain.heightAt(world.x, world.z)
    if (y < minY) minY = y
    if (y > maxY) maxY = y
  }
  return { minY, maxY }
}

/**
 * 构建大跨度折板弧形深色金属屋顶（沿局部 Z 挤出，拱跨沿局部 X）。
 */
function buildArchedFoldedRoofGeometry(opts: {
  halfSpanX: number
  lengthZ: number
  rise: number
  thickness: number
  segments?: number
}): THREE.BufferGeometry {
  const { halfSpanX, lengthZ, rise, thickness, segments = 12 } = opts
  const shape = new THREE.Shape()
  const archY = (nx: number): number => rise * (1 - Math.pow(Math.abs(nx), 1.65))

  shape.moveTo(-halfSpanX, archY(-1) + thickness)
  for (let i = 1; i <= segments; i++) {
    const nx = -1 + (2 * i) / segments
    shape.lineTo(nx * halfSpanX, archY(nx) + thickness)
  }
  for (let i = segments; i >= 0; i--) {
    const nx = -1 + (2 * i) / segments
    shape.lineTo(nx * halfSpanX, archY(nx))
  }
  shape.closePath()

  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: lengthZ,
    bevelEnabled: false,
    curveSegments: 1,
  })
  geom.translate(0, 0, -lengthZ * 0.5)
  geom.computeVertexNormals()
  return geom
}

export const gymLandmark: Landmark = {
  id: 'gym',
  card: {
    title: '体育馆',
    subtitle: '室内综合运动馆 · 大跨度弧形折板屋顶',
    tier: 'medium',
    intro:
      '毗邻田径场的室内综合体育馆，大跨度深色金属折板弧形屋顶配以规整外露钢拱肋，极富力量感；四周立面由竖向立柱玻璃幕墙组成，入口抬升石材平台与宽阔台阶引导人流。',
    highlights: [
      '大跨度深色金属弧形折板屋顶与钢拱肋',
      '规整竖向立柱玻璃采光幕墙立面',
      '宽阔石材入口平台、台阶与现代钢构雨棚',
    ],
  },

  build({ ctx, placement, terrain, disposables }) {
    const baseY = placement.baseY
    const foundationY = placement.minGroundY - 1.5
    // 正门前坡地 lz=40..44 抬升至 -4.65 m，台基抬至 baseY + 2.35 (-4.33 m) 避免入口被坡面遮埋
    const plinthTopY = baseY + 2.35
    const mainW = 48.0
    const mainD = 71.0
    const wallH = 8.4
    const eaveY = plinthTopY + wallH

    const addBoxBetween = (boxOpts: BoxBetweenOptions): void => {
      const h = Math.max(0.05, boxOpts.topY - boxOpts.bottomY)
      ctx.box({
        x: boxOpts.lx,
        y: boxOpts.bottomY + h * 0.5,
        z: boxOpts.lz,
        w: boxOpts.w,
        h,
        d: boxOpts.d,
        material: boxOpts.material,
      })
    }

    // 实心石材基座（下探 minGroundY - 1.5）
    addBoxBetween({
      lx: 0,
      lz: 0,
      bottomY: foundationY,
      topY: baseY + 0.9,
      w: 50.8,
      d: 74.6,
      material: GYM_COLORS.plinthDark,
    })
    addBoxBetween({
      lx: 0,
      lz: 0,
      bottomY: baseY + 0.9,
      topY: plinthTopY,
      w: 50.0,
      d: 73.8,
      material: GYM_COLORS.plinthStone,
    })

    // 内退玻璃幕墙主体与上下压顶带
    addBoxBetween({
      lx: 0,
      lz: 0,
      bottomY: plinthTopY,
      topY: eaveY,
      w: mainW - 0.8,
      d: mainD - 0.8,
      material: GYM_COLORS.glass,
    })
    addBoxBetween({
      lx: 0,
      lz: 0,
      bottomY: plinthTopY,
      topY: plinthTopY + 1.25,
      w: mainW + 0.16,
      d: mainD + 0.16,
      material: GYM_COLORS.wallStone,
    })
    addBoxBetween({
      lx: 0,
      lz: 0,
      bottomY: eaveY - 0.72,
      topY: eaveY + 0.12,
      w: mainW + 0.36,
      d: mainD + 0.36,
      material: GYM_COLORS.wallStone,
    })

    // 四角实体石墙柱墩
    for (const sx of [-1, 1] as const) {
      for (const sz of [-1, 1] as const) {
        addBoxBetween({
          lx: sx * (mainW * 0.5 - 1.6),
          lz: sz * (mainD * 0.5 - 1.6),
          bottomY: plinthTopY,
          topY: eaveY + 0.24,
          w: 3.9,
          d: 3.9,
          material: GYM_COLORS.wallStone,
        })
      }
    }

    // 竖向结构立柱百叶玻璃幕墙韵律（正立面避开入口门厅区域，防止立柱劈穿玻璃正门）
    for (let lz = -30; lz <= 30; lz += 6) {
      for (const sx of [-1, 1] as const) {
        addBoxBetween({
          lx: sx * (mainW * 0.5 + 0.18),
          lz,
          bottomY: plinthTopY + 1.1,
          topY: eaveY,
          w: 0.76,
          d: 0.42,
          material: GYM_COLORS.finMetal,
        })
      }
    }
    for (let lx = -18; lx <= 18; lx += 6) {
      for (const sz of [-1, 1] as const) {
        if (sz === 1 && Math.abs(lx) <= 6) continue
        addBoxBetween({
          lx,
          lz: sz * (mainD * 0.5 + 0.18),
          bottomY: plinthTopY + 1.1,
          topY: eaveY,
          w: 0.42,
          d: 0.76,
          material: GYM_COLORS.finMetal,
        })
      }
    }

    // 大跨度弧形折板深色金属屋顶与外露钢拱肋
    const roofGeom = buildArchedFoldedRoofGeometry({
      halfSpanX: 27.2,
      lengthZ: 78.0,
      rise: 6.4,
      thickness: 0.55,
      segments: 12,
    })
    ctx.mesh(roofGeom, GYM_COLORS.roofMetal, { y: eaveY - 0.15 })
    disposables.push(roofGeom)

    for (let lz = -36; lz <= 36; lz += 12) {
      const ribGeom = buildArchedFoldedRoofGeometry({
        halfSpanX: 27.5,
        lengthZ: 0.72,
        rise: 6.72,
        thickness: 0.48,
        segments: 12,
      })
      ctx.mesh(ribGeom, GYM_COLORS.roofRib, { y: eaveY - 0.08, z: lz })
      disposables.push(ribGeom)
    }

    // 前后山墙端面浅银灰金属收边
    for (const sz of [-1, 1] as const) {
      const fasciaGeom = buildArchedFoldedRoofGeometry({
        halfSpanX: 26.8,
        lengthZ: 0.4,
        rise: 6.25,
        thickness: 0.48,
        segments: 12,
      })
      ctx.mesh(fasciaGeom, GYM_COLORS.roofFascia, { y: eaveY - 0.15, z: sz * 38.9 })
      disposables.push(fasciaGeom)
    }

    // 入口平台（lz ∈ [35.3, 39.9]）与玻璃门厅
    addBoxBetween({
      lx: 0,
      lz: 37.6,
      bottomY: foundationY,
      topY: baseY + 0.9,
      w: 22.8,
      d: 5.0,
      material: GYM_COLORS.plinthDark,
    })
    addBoxBetween({
      lx: 0,
      lz: 37.6,
      bottomY: baseY + 0.9,
      topY: plinthTopY,
      w: 22.0,
      d: 4.6,
      material: GYM_COLORS.plinthStone,
    })
    addBoxBetween({
      lx: 0,
      lz: 35.42,
      bottomY: plinthTopY,
      topY: plinthTopY + 4.1,
      w: 12.6,
      d: 0.36,
      material: GYM_COLORS.trimDark,
    })
    addBoxBetween({
      lx: 0,
      lz: 35.54,
      bottomY: plinthTopY + 0.1,
      topY: plinthTopY + 3.7,
      w: 11.4,
      d: 0.18,
      material: GYM_COLORS.glassDeep,
    })

    // 现代入口雨棚（支撑柱垫块底对齐 plinthTopY）
    addEntranceCanopy(ctx, {
      x: 0,
      z: 37.8,
      y: plinthTopY + 4.44,
      width: 16.8,
      depth: 3.8,
      thickness: 0.36,
      roofColor: GYM_COLORS.canopyRoof,
      trimColor: GYM_COLORS.trimDark,
      columnColor: GYM_COLORS.trimDark,
      withColumns: true,
      columnHeight: 4.2,
    })

    // “体育馆”牌匾（外框底面严格紧坐雨棚顶面 plinthTopY + 4.62，居中落于前包边梁 z = 39.70）
    addSignBoard(ctx, {
      x: 0,
      y: plinthTopY + 5.4,
      z: 39.7,
      width: 6.8,
      height: 1.38,
      depth: 0.24,
      text: '体育馆',
      subtext: 'SPORTS HALL',
      bgColor: '#1f3242',
      fgColor: '#f4f6f8',
      accentColor: '#d96b38',
      frameColor: GYM_COLORS.trimDark,
      disposables,
    })

    // 入口宽阔石材踏步（外缘采样真实前坡高程）
    const stepRange = samplePadRange({
      placement,
      terrain,
      cx: 0,
      cz: 42.9,
      w: 16.0,
      d: 0.6,
    })
    const stepBaseY = Math.min(plinthTopY - 0.35, stepRange.minY - 0.08)
    addStoneSteps(ctx, {
      x: 0,
      z: 41.5,
      baseY: stepBaseY,
      width: 16.0,
      rise: plinthTopY - stepBaseY,
      run: 3.2,
      steps: 5,
      foundationDepth: Math.max(1.2, stepBaseY - foundationY),
      color: GYM_COLORS.plinthStone,
      cheekWallColor: GYM_COLORS.plinthDark,
    })
  },

  colliders(placement: LandmarkPlacement): Collider[] {
    return [
      {
        kind: 'obb',
        id: 'gym-main-body',
        x: placement.center.x,
        z: placement.center.z,
        halfW: 25.8,
        halfD: 37.8,
        yaw: placement.yaw,
        minY: placement.minGroundY - 1.5,
        maxY: placement.baseY + 18.5,
      },
    ]
  },

  viewpoints(placement: LandmarkPlacement): Viewpoint[] {
    const heroCam = localToWorldXZ(placement, 48, 72)
    const sideCam = localToWorldXZ(placement, -58, -54)
    return [
      {
        id: 'gym-hero-front',
        label: '体育馆正门视角',
        mode: 'aerial',
        target: { x: placement.center.x, z: placement.center.z },
        yaw: compassYawBetween(heroCam, placement.center),
        pitch: -0.3,
        radius: 82,
      },
      {
        id: 'gym-roof-aerial',
        label: '大跨屋顶鸟瞰',
        mode: 'aerial',
        target: { x: placement.center.x, z: placement.center.z },
        yaw: compassYawBetween(sideCam, placement.center),
        pitch: -0.42,
        radius: 86,
      },
      {
        id: 'gym-walk-arrival',
        label: '前场广场仰望',
        mode: 'walk',
        target: { x: placement.anchor.landingPoint.x, z: placement.anchor.landingPoint.z },
        yaw: compassYawBetween(placement.anchor.landingPoint, placement.center),
        pitch: 0.12,
        radius: 0,
      },
    ]
  },
}
