import * as THREE from 'three'
import { addSignBoard } from '../builders/architectural.ts'
import type { Collider } from '../core/collision.ts'
import {
  compassYawBetween,
  localToWorldXZ,
  type Landmark,
  type LandmarkPlacement,
  type Viewpoint,
} from './types.ts'

const TRACK_COLORS = {
  trackRed: 0xb64a3b,
  turfBase: 0x457941,
  turfStripe: 0x528b4a,
  lineWhite: 0xf4f6f8,
  curbStone: 0xc8c3b9,
  goalWhite: 0xf2f4f6,
  netFrame: 0xcfd6dc,
  concrete: 0x9ca1a6,
  concreteDark: 0x626970,
  seatBlue: 0x31628b,
  seatOrange: 0xd66a38,
  canopyTop: 0x36434f,
  canopyUnder: 0xd9e0e6,
  steel: 0x3a424a,
  lightGlow: 0xf8f0d4,
} as const

// 400 m 标准感椭圆跑道参数（完美包裹 plaza-track 内的 green-track-infield 四角）
const STRAIGHT_HALF = 31.0
const R_OUT = 42.5
const LANE_COUNT = 8
const LANE_WIDTH = 1.22
const R_IN = R_OUT - LANE_COUNT * LANE_WIDTH // 32.74 m

// 足球场标线尺寸（四角半径 sqrt(15^2 + 28^2) = 31.76 m < R_IN = 32.74 m）
const PITCH_HALF_L = 46.0
const PITCH_HALF_W = 28.0

const GRANDSTAND_WINGS = [
  { id: 'track-grandstand-nw', cx: -19.75, w: 22.5, zFront: 44.6, zBack: 53.8 },
  { id: 'track-grandstand-sw', cx: 19.75, w: 22.5, zFront: 44.6, zBack: 53.8 },
] as const

const LIGHT_MASTS = [
  { id: 'track-light-1', lx: -58, lz: -40 },
  { id: 'track-light-2', lx: 58, lz: -40 },
  { id: 'track-light-3', lx: -58, lz: 40 },
  { id: 'track-light-4', lx: 58, lz: 40 },
] as const

function buildStadiumPath(opts: { straightHalf: number; radius: number }): THREE.Shape {
  const { straightHalf, radius } = opts
  const shape = new THREE.Shape()
  shape.absarc(straightHalf, 0, radius, -Math.PI * 0.5, Math.PI * 0.5, false)
  shape.absarc(-straightHalf, 0, radius, Math.PI * 0.5, Math.PI * 1.5, false)
  shape.closePath()
  return shape
}

function buildStadiumHolePath(opts: { straightHalf: number; radius: number }): THREE.Path {
  const { straightHalf, radius } = opts
  const hole = new THREE.Path()
  hole.absarc(straightHalf, 0, radius, -Math.PI * 0.5, Math.PI * 0.5, false)
  hole.absarc(-straightHalf, 0, radius, Math.PI * 0.5, Math.PI * 1.5, false)
  hole.closePath()
  return hole
}

/** 将 XY 平面 ShapeGeometry 转为朝上 (+Y) 的水平 XZ 几何体，确保法线与绕序朝上。 */
function createFlatShapeGeometry(opts: {
  shape: THREE.Shape
  curveSegments: number
}): THREE.BufferGeometry {
  const geom = new THREE.ShapeGeometry(opts.shape, opts.curveSegments)
  geom.rotateX(-Math.PI * 0.5)
  const norm = geom.getAttribute('normal')
  for (let i = 0; i < norm.count; i++) {
    norm.setXYZ(i, 0, 1, 0)
  }
  norm.needsUpdate = true
  return geom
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
    [0, -hd],
    [0, hd],
  ]) {
    const world = localToWorldXZ(placement, cx + dx, cz + dz)
    const y = terrain.heightAt(world.x, world.z)
    if (y < minY) minY = y
    if (y > maxY) maxY = y
  }
  return { minY, maxY }
}

function emitGoal(opts: {
  ctx: Parameters<Landmark['build']>[0]['ctx']
  gx: number
  baseY: number
  dirSign: 1 | -1
}): void {
  const { ctx, gx, baseY, dirSign } = opts
  const goalW = 7.32
  const goalH = 2.44
  const goalD = 2.0
  const postT = 0.14
  const backX = gx + dirSign * goalD

  // 左右门柱与横梁（后立柱与后横撑均与顶侧撑中心线 y = baseY + goalH - 0.08 严密相接，无垂直断口）
  const topBarY = baseY + goalH - 0.08
  const rearPostH = goalH - 0.03
  for (const sz of [-1, 1] as const) {
    const pz = sz * (goalW * 0.5)
    ctx.box({ x: gx, y: baseY + goalH * 0.5, z: pz, w: postT, h: goalH, d: postT, material: TRACK_COLORS.goalWhite })
    // 后立杆与顶/底侧撑
    ctx.box({ x: backX, y: baseY + rearPostH * 0.5, z: pz, w: 0.1, h: rearPostH, d: 0.1, material: TRACK_COLORS.netFrame })
    ctx.box({
      x: gx + dirSign * (goalD * 0.5),
      y: topBarY,
      z: pz,
      w: goalD,
      h: 0.1,
      d: 0.1,
      material: TRACK_COLORS.netFrame,
    })
    ctx.box({
      x: gx + dirSign * (goalD * 0.5),
      y: baseY + 0.08,
      z: pz,
      w: goalD,
      h: 0.08,
      d: 0.08,
      material: TRACK_COLORS.netFrame,
    })
  }
  ctx.box({
    x: gx,
    y: baseY + goalH,
    z: 0,
    w: postT,
    h: postT,
    d: goalW + postT,
    material: TRACK_COLORS.goalWhite,
  })
  // 后背顶/底横撑与两侧顶撑及后立柱闭合连接，模拟球网框架
  ctx.box({
    x: backX,
    y: topBarY,
    z: 0,
    w: 0.1,
    h: 0.1,
    d: goalW,
    material: TRACK_COLORS.netFrame,
  })
  ctx.box({
    x: backX,
    y: baseY + 0.08,
    z: 0,
    w: 0.09,
    h: 0.08,
    d: goalW,
    material: TRACK_COLORS.netFrame,
  })
}

function emitFloodlightMast(opts: {
  ctx: Parameters<Landmark['build']>[0]['ctx']
  placement: LandmarkPlacement
  terrain: Parameters<Landmark['build']>[0]['terrain']
  lx: number
  lz: number
}): void {
  const { ctx, placement, terrain, lx, lz } = opts
  const world = localToWorldXZ(placement, lx, lz)
  const gy = terrain.heightAt(world.x, world.z)
  const pedBot = Math.min(placement.minGroundY - 1.5, gy - 0.8)
  const pedTop = gy + 0.72
  const mastH = 18.2
  const mastTop = pedTop + mastH
  const aimYaw = Math.atan2(-lx, -lz)

  // 混凝土基座
  ctx.box({
    x: lx,
    y: (pedBot + pedTop) * 0.5,
    z: lz,
    w: 1.55,
    h: pedTop - pedBot,
    d: 1.55,
    material: TRACK_COLORS.concreteDark,
  })
  ctx.box({
    x: lx,
    y: pedTop + 0.16,
    z: lz,
    w: 1.24,
    h: 0.32,
    d: 1.24,
    material: TRACK_COLORS.concrete,
  })

  // 渐变细钢灯杆（三段式，视觉挺拔）
  ctx.box({ x: lx, y: pedTop + 3.2, z: lz, w: 0.54, h: 6.4, d: 0.54, material: TRACK_COLORS.steel })
  ctx.box({ x: lx, y: pedTop + 9.4, z: lz, w: 0.42, h: 6.2, d: 0.42, material: TRACK_COLORS.steel })
  ctx.box({ x: lx, y: pedTop + 15.3, z: lz, w: 0.32, h: 5.9, d: 0.32, material: TRACK_COLORS.steel })

  // 顶部灯阵横架与两排明亮泛光灯板（朝向球场中心）
  for (const dy of [-0.6, 0.35]) {
    ctx.box({
      x: lx,
      y: mastTop + dy,
      z: lz,
      w: 3.6,
      h: 0.62,
      d: 0.36,
      yaw: aimYaw,
      material: TRACK_COLORS.steel,
    })
    ctx.box({
      x: lx + Math.sin(aimYaw) * 0.2,
      y: mastTop + dy,
      z: lz + Math.cos(aimYaw) * 0.2,
      w: 3.2,
      h: 0.44,
      d: 0.12,
      yaw: aimYaw,
      material: TRACK_COLORS.lightGlow,
    })
  }
}

export const trackLandmark: Landmark = {
  id: 'track',
  card: {
    title: '田径运动场',
    subtitle: '400 m 标准感塑胶跑道 · 足球场与观众看台',
    tier: 'hero',
    intro:
      '东侧阳光活力的户外田径运动场，红色八道塑胶跑道配以清晰白色分道线，内环双色修剪草坪足球场画有标准白线中圈、禁区与两座白色球门；西侧设双翼阶梯观众看台与悬挑遮阳顶棚，中轴大入口全敞开便于漫步步入操场，四角高杆球场灯柱构筑醒目天际线。',
    highlights: [
      '八道红色塑胶跑道与白色分道线清晰分层',
      '双色草坪足球场含白线中圈/禁区与双球门',
      '西侧双翼悬挑看台、开放主入口与四角灯柱',
    ],
  },

  build({ ctx, placement, terrain, disposables }) {
    const baseY = placement.baseY
    const foundationY = placement.minGroundY - 1.5

    // 高程分层（ground-plazas +0.09 < ground-greens-infield +0.12 < 新铺草坪 +0.132 < 跑道 +0.148 < 标线 +0.156/+0.165）
    const infieldY = baseY + 0.132
    const trackY = baseY + 0.148
    const pitchLineY = baseY + 0.156
    const laneLineY = baseY + 0.165

    // 1. 内圈椭圆形平整草坪（遮盖底层矩形草皮边缘衔接）
    const infieldGeom = createFlatShapeGeometry({
      shape: buildStadiumPath({ straightHalf: STRAIGHT_HALF, radius: R_IN + 0.1 }),
      curveSegments: 32,
    })
    ctx.mesh(infieldGeom, TRACK_COLORS.turfBase, { y: infieldY })
    disposables.push(infieldGeom)

    // 双色草坪修剪条纹（居中覆盖足球场范围）
    const stripeCount = 10
    const stripeW = (PITCH_HALF_L * 2) / stripeCount
    for (let i = 0; i < stripeCount; i += 2) {
      const sx = -PITCH_HALF_L + (i + 0.5) * stripeW
      ctx.box({
        x: sx,
        y: infieldY + 0.004,
        z: 0,
        w: stripeW,
        h: 0.006,
        d: PITCH_HALF_W * 2 - 0.2,
        material: TRACK_COLORS.turfStripe,
      })
    }

    // 2. 红色八道塑胶跑道环（带内洞，完全压盖底层矩形 green-track-infield 四角）
    const trackShape = buildStadiumPath({ straightHalf: STRAIGHT_HALF, radius: R_OUT })
    trackShape.holes.push(buildStadiumHolePath({ straightHalf: STRAIGHT_HALF, radius: R_IN }))
    const trackGeom = createFlatShapeGeometry({ shape: trackShape, curveSegments: 36 })
    ctx.mesh(trackGeom, TRACK_COLORS.trackRed, { y: trackY })
    disposables.push(trackGeom)

    // 跑道内外圈微凸石质边牙
    const curbOuter = buildStadiumPath({ straightHalf: STRAIGHT_HALF, radius: R_OUT + 0.42 })
    curbOuter.holes.push(buildStadiumHolePath({ straightHalf: STRAIGHT_HALF, radius: R_OUT - 0.02 }))
    const curbGeom = createFlatShapeGeometry({ shape: curbOuter, curveSegments: 36 })
    ctx.mesh(curbGeom, TRACK_COLORS.curbStone, { y: trackY + 0.012 })
    disposables.push(curbGeom)

    // 3. 9 条白色跑道分道线
    for (let lane = 0; lane <= LANE_COUNT; lane++) {
      const r = R_IN + lane * LANE_WIDTH
      const halfLine = lane === 0 || lane === LANE_COUNT ? 0.09 : 0.055
      const ringShape = buildStadiumPath({ straightHalf: STRAIGHT_HALF, radius: r + halfLine })
      ringShape.holes.push(buildStadiumHolePath({ straightHalf: STRAIGHT_HALF, radius: r - halfLine }))
      const lineGeom = createFlatShapeGeometry({ shape: ringShape, curveSegments: 36 })
      ctx.mesh(lineGeom, TRACK_COLORS.lineWhite, { y: laneLineY })
      disposables.push(lineGeom)
    }

    // 4. 足球场清晰白线（边线、底线、中线、中圈、大小禁区、罚球点）
    const lw = 0.16
    const addLineBox = (opts: { lx: number; lz: number; w: number; d: number }): void => {
      ctx.box({ x: opts.lx, y: pitchLineY, z: opts.lz, w: opts.w, h: 0.012, d: opts.d, material: TRACK_COLORS.lineWhite })
    }
    // 边线与底线
    addLineBox({ lx: 0, lz: PITCH_HALF_W, w: PITCH_HALF_L * 2 + lw, d: lw })
    addLineBox({ lx: 0, lz: -PITCH_HALF_W, w: PITCH_HALF_L * 2 + lw, d: lw })
    addLineBox({ lx: -PITCH_HALF_L, lz: 0, w: lw, d: PITCH_HALF_W * 2 })
    addLineBox({ lx: PITCH_HALF_L, lz: 0, w: lw, d: PITCH_HALF_W * 2 })
    // 中线与中点
    addLineBox({ lx: 0, lz: 0, w: lw, d: PITCH_HALF_W * 2 })
    addLineBox({ lx: 0, lz: 0, w: 0.52, d: 0.52 })

    // 中圈
    const ccShape = new THREE.Shape()
    ccShape.absarc(0, 0, 8.5, 0, Math.PI * 2, false)
    const ccHole = new THREE.Path()
    ccHole.absarc(0, 0, 8.34, 0, Math.PI * 2, true)
    ccShape.holes.push(ccHole)
    const ccGeom = createFlatShapeGeometry({ shape: ccShape, curveSegments: 36 })
    ctx.mesh(ccGeom, TRACK_COLORS.lineWhite, { y: pitchLineY + 0.006 })
    disposables.push(ccGeom)

    // 左右大小禁区与点球点
    for (const sx of [-1, 1] as const) {
      const goalX = sx * PITCH_HALF_L
      // 大禁区 14 × 32 m
      const penEdgeX = goalX - sx * 14
      addLineBox({ lx: penEdgeX, lz: 0, w: lw, d: 32 })
      addLineBox({ lx: goalX - sx * 7, lz: 16, w: 14, d: lw })
      addLineBox({ lx: goalX - sx * 7, lz: -16, w: 14, d: lw })
      // 小禁区 5 × 16 m
      const boxEdgeX = goalX - sx * 5
      addLineBox({ lx: boxEdgeX, lz: 0, w: lw, d: 16 })
      addLineBox({ lx: goalX - sx * 2.5, lz: 8, w: 5, d: lw })
      addLineBox({ lx: goalX - sx * 2.5, lz: -8, w: 5, d: lw })
      // 点球点
      addLineBox({ lx: goalX - sx * 9.5, lz: 0, w: 0.36, d: 0.36 })

      // 3D 白色足球门
      emitGoal({ ctx, gx: goalX, baseY: infieldY, dirSign: sx })
    }

    // 5. 西侧双翼阶梯观众看台 + 悬挑遮阳顶棚（中央预留 17 m 宽敞开主入口，正对 landingPoint）
    for (const wing of GRANDSTAND_WINGS) {
      const zCenter = (wing.zFront + wing.zBack) * 0.5
      const depth = wing.zBack - wing.zFront
      const range = samplePadRange({
        placement,
        terrain,
        cx: wing.cx,
        cz: zCenter,
        w: wing.w,
        d: depth,
      })
      const standBot = Math.min(foundationY, range.minY - 0.8)

      // 底层实心看台基座
      ctx.box({
        x: wing.cx,
        y: (standBot + (baseY + 0.55)) * 0.5,
        z: zCenter,
        w: wing.w,
        h: baseY + 0.55 - standBot,
        d: depth,
        material: TRACK_COLORS.concreteDark,
      })

      // 6 级向西 (+Z) 攀升的阶梯坐席
      const tiers = 6
      const tierRun = 1.24
      const tierRise = 0.56
      for (let t = 0; t < tiers; t++) {
        const topY = baseY + 0.95 + t * tierRise
        const lz = wing.zFront + 0.72 + t * tierRun
        const h = topY - (baseY + 0.4)
        ctx.box({
          x: wing.cx,
          y: baseY + 0.4 + h * 0.5,
          z: lz,
          w: wing.w - 0.3,
          h,
          d: tierRun + 0.08,
          material: TRACK_COLORS.concrete,
        })
        // 交替蓝橙座椅条带
        ctx.box({
          x: wing.cx,
          y: topY + 0.14,
          z: lz + 0.14,
          w: wing.w - 1.2,
          h: 0.22,
          d: 0.56,
          material: t % 2 === 0 ? TRACK_COLORS.seatBlue : TRACK_COLORS.seatOrange,
        })
      }

      // 两侧端墙与后部背墙
      const rearTopY = baseY + 6.9
      const rearH = rearTopY - standBot
      ctx.box({
        x: wing.cx,
        y: standBot + rearH * 0.5,
        z: wing.zBack - 0.36,
        w: wing.w,
        h: rearH,
        d: 0.72,
        material: TRACK_COLORS.concreteDark,
      })
      for (const sx of [-1, 1] as const) {
        const ex = wing.cx + sx * (wing.w * 0.5 - 0.3)
        const sideH = baseY + 4.4 - standBot
        ctx.box({
          x: ex,
          y: standBot + sideH * 0.5,
          z: zCenter,
          w: 0.68,
          h: sideH,
          d: depth + 0.04,
          material: TRACK_COLORS.concrete,
        })
      }

      // 后缘悬挑遮阳钢柱与前倾遮阳顶棚
      for (let i = 0; i < 4; i++) {
        const px = wing.cx - wing.w * 0.5 + 2.4 + i * ((wing.w - 4.8) / 3)
        ctx.box({
          x: px,
          y: (baseY + 4.2 + (baseY + 7.6)) * 0.5,
          z: wing.zBack - 0.45,
          w: 0.42,
          h: 3.4,
          d: 0.56,
          material: TRACK_COLORS.steel,
        })
        // 悬挑斜撑梁
        ctx.box({
          x: px,
          y: baseY + 7.55,
          z: zCenter - 0.25,
          w: 0.34,
          h: 0.46,
          d: depth + 1.4,
          material: TRACK_COLORS.steel,
        })
      }
      ctx.box({
        x: wing.cx,
        y: baseY + 7.82,
        z: zCenter - 0.35,
        w: wing.w + 1.2,
        h: 0.24,
        d: depth + 2.0,
        material: TRACK_COLORS.canopyUnder,
      })
      ctx.box({
        x: wing.cx,
        y: baseY + 8.02,
        z: zCenter - 0.35,
        w: wing.w + 1.6,
        h: 0.22,
        d: depth + 2.3,
        material: TRACK_COLORS.canopyTop,
      })
    }

    // “田径运动场”牌匾（朝向西侧主入口与 landingPoint）
    addSignBoard(ctx, {
      x: GRANDSTAND_WINGS[0].cx,
      y: baseY + 5.75,
      z: GRANDSTAND_WINGS[0].zBack + 0.14,
      width: 7.4,
      height: 1.32,
      depth: 0.22,
      text: '田径运动场',
      subtext: 'ATHLETICS STADIUM',
      bgColor: '#243a52',
      fgColor: '#f6f3eb',
      accentColor: '#d66a38',
      frameColor: TRACK_COLORS.steel,
      disposables,
    })

    // 6. 四角高杆球场灯柱（位于跑道弯道外侧广场角部，各点独立采样地形）
    for (const mast of LIGHT_MASTS) {
      emitFloodlightMast({ ctx, placement, terrain, lx: mast.lx, lz: mast.lz })
    }
  },

  colliders(placement: LandmarkPlacement): Collider[] {
    const minY = placement.minGroundY - 1.5
    const result: Collider[] = []

    // 仅注册双翼看台与四角灯柱基座碰撞体，保持跑道、足球场与西侧主入口完全开放
    for (const wing of GRANDSTAND_WINGS) {
      const zCenter = (wing.zFront + wing.zBack) * 0.5
      const w = localToWorldXZ(placement, wing.cx, zCenter)
      result.push({
        kind: 'obb',
        id: wing.id,
        x: w.x,
        z: w.z,
        halfW: wing.w * 0.5 + 0.1,
        halfD: (wing.zBack - wing.zFront) * 0.5 + 0.1,
        yaw: placement.yaw,
        minY,
        maxY: placement.baseY + 8.5,
      })
    }

    for (const mast of LIGHT_MASTS) {
      const w = localToWorldXZ(placement, mast.lx, mast.lz)
      result.push({
        kind: 'obb',
        id: mast.id,
        x: w.x,
        z: w.z,
        halfW: 0.85,
        halfD: 0.85,
        yaw: placement.yaw,
        minY,
        maxY: placement.baseY + 20.0,
      })
    }

    return result
  },

  viewpoints(placement: LandmarkPlacement): Viewpoint[] {
    const heroCam = localToWorldXZ(placement, 68, 96)
    const standCam = localToWorldXZ(placement, -62, -78)
    return [
      {
        id: 'track-hero-aerial',
        label: '田径场全景鸟瞰',
        mode: 'aerial',
        target: { x: placement.center.x, z: placement.center.z },
        yaw: compassYawBetween(heroCam, placement.center),
        pitch: -0.44,
        radius: 120,
      },
      {
        id: 'track-grandstand-angle',
        label: '看台与球场视角',
        mode: 'aerial',
        target: { x: placement.center.x, z: placement.center.z },
        yaw: compassYawBetween(standCam, placement.center),
        pitch: -0.34,
        radius: 105,
      },
      {
        id: 'track-walk-arrival',
        label: '主入口直入操场',
        mode: 'walk',
        target: { x: placement.anchor.landingPoint.x, z: placement.anchor.landingPoint.z },
        yaw: compassYawBetween(placement.anchor.landingPoint, placement.center),
        pitch: 0.06,
        radius: 0,
      },
    ]
  },
}
