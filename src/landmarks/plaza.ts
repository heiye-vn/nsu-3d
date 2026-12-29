import * as THREE from 'three'
import { addBench, addLampPost, addSignBoard } from '../builders/architectural.ts'
import type { Collider } from '../core/collision.ts'
import {
  compassYawBetween,
  localToWorldXZ,
  type Landmark,
  type LandmarkPlacement,
  type Viewpoint,
} from './types.ts'

const PLAZA_COLORS = {
  paveLight: 0xd8d2c6,
  paveAccent: 0x9fa3a8,
  paveWarm: 0xc8beac,
  curbDark: 0x6f7378,
  planterStone: 0xbcb6aa,
  planterCap: 0xd7d1c6,
  soil: 0x4c4034,
  shrubDark: 0x3b653d,
  shrubLight: 0x4e7c48,
  ginkgoTrunk: 0x6e6252,
  ginkgoGold: 0xd9bd42,
  ginkgoAmber: 0xc5a838,
  ginkgoBright: 0xe7ce56,
  pedestalDark: 0x3a424b,
  pedestalLight: 0xcbc6bc,
  sculptureWhite: 0xedf1f4,
  sculptureTeal: 0x1e6f8d,
  sculptureCyan: 0x39a3b6,
  bronze: 0xc69d52,
} as const

interface PlanterSpec {
  lx: number
  lz: number
  w: number
  d: number
  treeScale: number
}

const PLANTER_SPECS: readonly PlanterSpec[] = [
  { lx: -14.5, lz: -13.2, w: 6.2, d: 6.2, treeScale: 1.05 },
  { lx: 14.5, lz: -13.2, w: 6.2, d: 6.2, treeScale: 1.05 },
  { lx: -28.5, lz: -13.2, w: 5.4, d: 5.4, treeScale: 0.92 },
  { lx: 28.5, lz: -13.2, w: 5.4, d: 5.4, treeScale: 0.92 },
  { lx: -18.0, lz: 16.8, w: 6.0, d: 5.2, treeScale: 0.96 },
  { lx: 18.0, lz: 17.5, w: 6.0, d: 5.2, treeScale: 0.96 },
]

const SCULPTURE_POS = { lx: 0, lz: -13.2 } as const

interface GroundedBoxOptions {
  lx: number
  lz: number
  bottomY: number
  topY: number
  w: number
  d: number
  material: number
}

/**
 * 绘制对称抬升石砌银杏树池（含压顶坐凳石边、灌木层与几何雕塑感银杏树）。
 */
function buildGinkgoPlanter(opts: {
  ctx: Parameters<Landmark['build']>[0]['ctx']
  foundationY: number
  paveTopY: number
  spec: PlanterSpec
  disposables: THREE.BufferGeometry[]
}): void {
  const { ctx, foundationY, paveTopY, spec, disposables } = opts
  const wallTopY = paveTopY + 0.56
  const soilY = wallTopY - 0.06
  const h = wallTopY - foundationY

  // 实心石砌树池壁体与坐凳压顶石
  ctx.box({
    x: spec.lx,
    y: foundationY + h * 0.5,
    z: spec.lz,
    w: spec.w,
    h,
    d: spec.d,
    material: PLAZA_COLORS.planterStone,
  })
  ctx.box({
    x: spec.lx,
    y: wallTopY + 0.05,
    z: spec.lz,
    w: spec.w + 0.24,
    h: 0.1,
    d: spec.d + 0.24,
    material: PLAZA_COLORS.planterCap,
  })
  ctx.box({
    x: spec.lx,
    y: soilY + 0.08,
    z: spec.lz,
    w: spec.w - 0.72,
    h: 0.16,
    d: spec.d - 0.72,
    material: PLAZA_COLORS.soil,
  })
  ctx.box({
    x: spec.lx,
    y: soilY + 0.28,
    z: spec.lz,
    w: spec.w - 1.1,
    h: 0.34,
    d: spec.d - 1.1,
    material: PLAZA_COLORS.shrubDark,
  })
  ctx.box({
    x: spec.lx,
    y: soilY + 0.48,
    z: spec.lz,
    w: spec.w - 2.1,
    h: 0.22,
    d: spec.d - 2.1,
    material: PLAZA_COLORS.shrubLight,
  })

  // 雕塑感银杏树（树干 + 多层金黄棱面树冠，点明“银杏中央广场”主题）
  const s = spec.treeScale
  const trunkH = 3.1 * s
  const trunkGeom = new THREE.CylinderGeometry(0.18 * s, 0.28 * s, trunkH, 7)
  ctx.mesh(trunkGeom, PLAZA_COLORS.ginkgoTrunk, { x: spec.lx, y: soilY + trunkH * 0.5, z: spec.lz })
  disposables.push(trunkGeom)

  const tiers = [
    { dy: 2.8, r: 2.05, h: 1.55, yaw: 0.2, col: PLAZA_COLORS.ginkgoAmber },
    { dy: 3.9, r: 1.72, h: 1.45, yaw: 0.75, col: PLAZA_COLORS.ginkgoGold },
    { dy: 4.9, r: 1.24, h: 1.25, yaw: 1.35, col: PLAZA_COLORS.ginkgoBright },
  ]
  for (const tier of tiers) {
    const crownGeom = new THREE.ConeGeometry(tier.r * s, tier.h * s, 7)
    ctx.mesh(crownGeom, tier.col, {
      x: spec.lx,
      y: soilY + tier.dy * s,
      z: spec.lz,
      yaw: tier.yaw,
    })
    disposables.push(crownGeom)
  }
}

/**
 * 绘制广场中央抽象几何雕塑（“智汇青城”意象：三片渐升晶体山峰与青铜汇智光环，不含校徽）。
 */
function buildWisdomSculpture(opts: {
  ctx: Parameters<Landmark['build']>[0]['ctx']
  cx: number
  cz: number
  foundationY: number
  paveTopY: number
  disposables: THREE.BufferGeometry[]
}): void {
  const { ctx, cx, cz, foundationY, paveTopY, disposables } = opts
  const pedTopY = paveTopY + 1.12

  // 阶梯式深浅花岗岩底座
  const plinthH = paveTopY + 0.44 - foundationY
  ctx.box({ x: cx, y: foundationY + plinthH * 0.5, z: cz, w: 5.4, h: plinthH, d: 5.4, material: PLAZA_COLORS.pedestalDark })
  ctx.box({ x: cx, y: paveTopY + 0.74, z: cz, w: 4.5, h: 0.62, d: 4.5, material: PLAZA_COLORS.pedestalLight })
  ctx.box({ x: cx, y: pedTopY - 0.08, z: cz, w: 4.72, h: 0.14, d: 4.72, material: PLAZA_COLORS.bronze })
  ctx.box({ x: cx, y: pedTopY + 0.06, z: cz, w: 3.9, h: 0.14, d: 3.9, material: PLAZA_COLORS.pedestalDark })

  const createFin = (finOpts: { baseW: number; h: number; tipShiftX: number; depth: number }): THREE.BufferGeometry => {
    const shape = new THREE.Shape()
    shape.moveTo(-finOpts.baseW * 0.5, 0)
    shape.lineTo(finOpts.baseW * 0.5, 0)
    shape.lineTo(finOpts.tipShiftX + 0.22, finOpts.h * 0.88)
    shape.lineTo(finOpts.tipShiftX, finOpts.h)
    shape.lineTo(finOpts.tipShiftX - 0.34, finOpts.h * 0.68)
    shape.closePath()
    const geom = new THREE.ExtrudeGeometry(shape, {
      depth: finOpts.depth,
      bevelEnabled: false,
      curveSegments: 1,
    })
    geom.translate(0, 0, -finOpts.depth * 0.5)
    geom.computeVertexNormals()
    return geom
  }

  const fins = [
    { w: 1.95, h: 6.4, shift: 0.45, d: 0.46, dx: -0.15, dz: -0.12, yaw: 0.25, col: PLAZA_COLORS.sculptureWhite },
    { w: 1.55, h: 5.1, shift: -0.5, d: 0.38, dx: 0.72, dz: 0.34, yaw: -0.62, col: PLAZA_COLORS.sculptureTeal },
    { w: 1.35, h: 4.2, shift: 0.35, d: 0.34, dx: -0.82, dz: 0.46, yaw: 0.95, col: PLAZA_COLORS.sculptureCyan },
  ]
  for (const f of fins) {
    const g = createFin({ baseW: f.w, h: f.h, tipShiftX: f.shift, depth: f.d })
    ctx.mesh(g, f.col, { x: cx + f.dx, y: pedTopY + 0.08, z: cz + f.dz, yaw: f.yaw })
    disposables.push(g)
  }

  // 倾斜青铜汇智光环（抽象线条）
  const ringGeom = new THREE.TorusGeometry(2.05, 0.11, 10, 32, Math.PI * 1.65)
  ringGeom.rotateX(Math.PI * 0.36)
  ringGeom.rotateZ(-0.42)
  ctx.mesh(ringGeom, PLAZA_COLORS.bronze, { x: cx, y: pedTopY + 3.05, z: cz })
  disposables.push(ringGeom)

  // 中央主题铭牌（无校徽，面向主轴路 road-gate-axis 与 landingPoint）
  addSignBoard(ctx, {
    x: cx,
    y: paveTopY + 0.74,
    z: cz + 2.38,
    width: 2.35,
    height: 0.56,
    depth: 0.14,
    text: '智汇青城',
    subtext: 'WISDOM OF QINGCHENG',
    bgColor: '#2a3540',
    fgColor: '#f4efe2',
    accentColor: '#c69d52',
    frameColor: PLAZA_COLORS.pedestalDark,
    disposables,
  })
}

export const plazaLandmark: Landmark = {
  id: 'plaza',
  card: {
    title: '银杏中央广场',
    subtitle: '校园核心中轴 · 银杏景观集会广场',
    tier: 'hero',
    intro:
      '位于北正门迎宾主轴与华天图书馆、A1 教学楼之间的开放式核心集会广场。双色几何拼花石材铺装完整避让中轴主路，对称抬升石砌银杏树池与 “智汇青城” 现代几何雕塑呼应青城山意象，营造明朗开阔的校园会客厅。',
    highlights: [
      '双色几何拼花石材铺装与开敞十字轴线',
      '“智汇青城” 现代晶体雕塑（不含校徽）',
      '六座对称抬升石砌银杏树池与木石休憩设施',
    ],
  },

  build({ ctx, placement, disposables }) {
    const baseY = placement.baseY
    const foundationY = placement.minGroundY - 1.5
    // 顶面严格置于 ground-plazas (+0.09) 与 ground-roads (+0.15) 之间，杜绝 Z-fighting 与压盖道路
    const paveTopY = baseY + 0.128
    const paveBotY = baseY - 0.15

    const addSlab = (boxOpts: GroundedBoxOptions): void => {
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

    // 1. 三分区双色几何拼花铺装（严格避让 road-gate-axis 与 road-library-east-walk）
    // 东侧主集会坪（lz ∈ [-24, -2.6]）
    addSlab({ lx: 0, lz: -13.3, bottomY: paveBotY, topY: paveTopY, w: 72.0, d: 21.4, material: PLAZA_COLORS.paveLight })
    for (const bx of [-31, -18, -6, 6, 18, 31]) {
      addSlab({ lx: bx, lz: -13.3, bottomY: paveBotY, topY: paveTopY + 0.008, w: 1.4, d: 20.6, material: PLAZA_COLORS.paveAccent })
    }
    // 雕塑庭院暖砂色中心拼花方阵
    addSlab({ lx: 0, lz: -13.2, bottomY: paveBotY, topY: paveTopY + 0.012, w: 13.6, d: 13.6, material: PLAZA_COLORS.paveWarm })
    addSlab({ lx: 0, lz: -13.2, bottomY: paveBotY, topY: paveTopY + 0.016, w: 9.2, d: 9.2, material: PLAZA_COLORS.paveAccent })

    // 西北庭院铺装（lx ∈ [-36, -3.4], lz ∈ [8.8, 24.0]）
    addSlab({ lx: -19.7, lz: 16.4, bottomY: paveBotY, topY: paveTopY, w: 32.6, d: 15.2, material: PLAZA_COLORS.paveLight })
    for (const bx of [-30, -18, -6]) {
      addSlab({ lx: bx, lz: 16.4, bottomY: paveBotY, topY: paveTopY + 0.008, w: 1.3, d: 14.4, material: PLAZA_COLORS.paveAccent })
    }

    // 西南庭院铺装（lx ∈ [3.4, 36.0], lz ∈ [10.8, 24.0]）
    addSlab({ lx: 19.7, lz: 17.4, bottomY: paveBotY, topY: paveTopY, w: 32.6, d: 13.2, material: PLAZA_COLORS.paveLight })
    for (const bx of [6, 18, 30]) {
      addSlab({ lx: bx, lz: 17.4, bottomY: paveBotY, topY: paveTopY + 0.008, w: 1.3, d: 12.4, material: PLAZA_COLORS.paveAccent })
    }

    // 2. 六座对称抬升石砌银杏树池
    for (const spec of PLANTER_SPECS) {
      buildGinkgoPlanter({ ctx, foundationY, paveTopY, spec, disposables })
    }

    // 3. 中央 “智汇青城” 抽象几何雕塑
    buildWisdomSculpture({
      ctx,
      cx: SCULPTURE_POS.lx,
      cz: SCULPTURE_POS.lz,
      foundationY,
      paveTopY,
      disposables,
    })

    // 4. 环绕木石休憩长椅（均位于铺装面上且远离道路边沿）
    for (const sx of [-1, 1] as const) {
      addBench(ctx, { x: sx * 7.8, z: -13.2, baseY: paveTopY, length: 2.5, yaw: -sx * Math.PI * 0.5 })
      addBench(ctx, { x: sx * 21.5, z: -19.2, baseY: paveTopY, length: 2.6, yaw: 0 })
      addBench(ctx, { x: sx * 10.6, z: 17.2, baseY: paveTopY, length: 2.4, yaw: Math.PI })
    }
    addBench(ctx, { x: 0, z: -21.8, baseY: paveTopY, length: 3.0, yaw: 0 })

    // 5. 现代景观灯柱（沿十字路外缘对称布置，留出充足路幅净距）
    const eastLamps: Array<{ lx: number; lz: number }> = [
      { lx: -30, lz: -3.4 },
      { lx: -10, lz: -3.4 },
      { lx: 10, lz: -3.4 },
      { lx: 30, lz: -3.4 },
      { lx: -7.6, lz: -19.4 },
      { lx: 7.6, lz: -19.4 },
    ]
    const westLamps: Array<{ lx: number; lz: number }> = [
      { lx: -29, lz: 9.6 },
      { lx: -9, lz: 9.6 },
      { lx: 9, lz: 11.4 },
      { lx: 29, lz: 11.6 },
    ]
    for (const lp of eastLamps) {
      addLampPost(ctx, { x: lp.lx, z: lp.lz, baseY: paveTopY, height: 4.1, style: 'modern' })
    }
    for (const lp of westLamps) {
      addLampPost(ctx, { x: lp.lx, z: lp.lz, baseY: paveTopY, height: 4.1, style: 'modern', yaw: Math.PI })
    }
  },

  colliders(placement: LandmarkPlacement): Collider[] {
    const minY = placement.minGroundY - 1.5
    const result: Collider[] = []

    const sculptureWorld = localToWorldXZ(placement, SCULPTURE_POS.lx, SCULPTURE_POS.lz)
    result.push({
      kind: 'obb',
      id: 'plaza-sculpture-pedestal',
      x: sculptureWorld.x,
      z: sculptureWorld.z,
      halfW: 2.75,
      halfD: 2.75,
      yaw: placement.yaw,
      minY,
      maxY: placement.baseY + 8.6,
    })

    for (let i = 0; i < PLANTER_SPECS.length; i++) {
      const spec = PLANTER_SPECS[i]
      const w = localToWorldXZ(placement, spec.lx, spec.lz)
      result.push({
        kind: 'obb',
        id: `plaza-planter-${i + 1}`,
        x: w.x,
        z: w.z,
        halfW: spec.w * 0.5 + 0.08,
        halfD: spec.d * 0.5 + 0.08,
        yaw: placement.yaw,
        minY,
        maxY: placement.baseY + 1.2,
      })
    }

    return result
  },

  viewpoints(placement: LandmarkPlacement): Viewpoint[] {
    const heroCam = localToWorldXZ(placement, -38, 42)
    const sculpturePos = localToWorldXZ(placement, SCULPTURE_POS.lx, SCULPTURE_POS.lz)
    const sculptureCam = localToWorldXZ(placement, 18, 12)
    return [
      {
        id: 'plaza-hero-aerial',
        label: '广场全景鸟瞰',
        mode: 'aerial',
        target: { x: placement.center.x, z: placement.center.z },
        yaw: compassYawBetween(heroCam, placement.center),
        pitch: -0.38,
        radius: 58,
      },
      {
        id: 'plaza-sculpture-angle',
        label: '智汇青城雕塑',
        mode: 'aerial',
        target: sculpturePos,
        yaw: compassYawBetween(sculptureCam, sculpturePos),
        pitch: -0.26,
        radius: 30,
      },
      {
        id: 'plaza-walk-arrival',
        label: '主轴广场漫步',
        mode: 'walk',
        target: { x: placement.anchor.landingPoint.x, z: placement.anchor.landingPoint.z },
        yaw: compassYawBetween(placement.anchor.landingPoint, sculpturePos),
        pitch: 0.08,
        radius: 0,
      },
    ]
  },
}
