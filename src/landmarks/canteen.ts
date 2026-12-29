import {
  addBench,
  addCurtainWallBlock,
  addEntranceCanopy,
  addLampPost,
  addSignBoard,
} from '../builders/architectural.ts'
import { addChuanxiRoof, addStoneSteps, CHUANXI_COLORS } from '../builders/chuanxi.ts'
import type { Collider } from '../core/collision.ts'
import {
  compassYawBetween,
  localToWorldXZ,
  type Landmark,
  type LandmarkPlacement,
  type Viewpoint,
} from './types.ts'

const CANTEEN_COLORS = {
  plinthDark: 0x52575e,
  plinthStone: 0xc8c2b7,
  wallWarm: 0xede6d7,
  wallTrim: 0xd8d0c0,
  glass: 0x37586d,
  glassDeep: 0x2a4557,
  warmGlow: 0xd7a866,
  mullion: 0x5e422f,
  timber: CHUANXI_COLORS.timber,
  canopyRoof: 0x45535f,
  trimDark: 0x303840,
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

export const canteenLandmark: Landmark = {
  id: 'canteen',
  card: {
    title: '第一食堂（B1 餐厅）',
    subtitle: 'B1 · 三层川西挑檐餐饮综合楼',
    tier: 'hero',
    intro:
      '校园人气最旺的三层川西风味食堂，黛瓦重檐坡顶飞扬大气，首二层采用通透落地玻璃幕墙与暖木竖梃映出餐厅灯火，三层内收米白粉墙点缀川西木格窗棂；入口设宽阔花岗岩踏步、遮阳雨棚及林荫休闲座椅。',
    highlights: [
      '川西黛瓦重檐挑檐大屋顶轮廓',
      '首二层通透落地餐饮玻璃幕墙与暖光氛围',
      '宽阔入口花岗岩踏步与室外休憩长椅',
    ],
  },

  build({ ctx, placement, terrain, disposables }) {
    const baseY = placement.baseY
    const foundationY = placement.minGroundY - 1.5
    const plinthTopY = baseY + 0.72
    const mainW = 49.4
    const mainD = 49.4
    const lowerH = 7.2
    const upperY = plinthTopY + lowerH
    const upperH = 3.6
    const eaveY = upperY + upperH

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

    // 实心石材台基（下探 minGroundY - 1.5）
    addBoxBetween({
      lx: 0,
      lz: 0,
      bottomY: foundationY,
      topY: baseY + 0.25,
      w: 52.6,
      d: 52.6,
      material: CANTEEN_COLORS.plinthDark,
    })
    addBoxBetween({
      lx: 0,
      lz: 0,
      bottomY: baseY + 0.25,
      topY: plinthTopY,
      w: 51.8,
      d: 51.8,
      material: CANTEEN_COLORS.plinthStone,
    })

    // 首二层通透落地玻璃餐饮幕墙（配暖木竖梃）
    addCurtainWallBlock(ctx, {
      x: 0,
      z: 0,
      baseY: plinthTopY,
      width: mainW,
      depth: mainD,
      height: lowerH,
      floors: 2,
      bayWidth: 3.8,
      glassColor: CANTEEN_COLORS.glass,
      spandrelColor: CANTEEN_COLORS.wallTrim,
      mullionColor: CANTEEN_COLORS.mullion,
      parapetHeight: 0,
    })

    // 首层两侧大窗内透暖色氛围灯带（置于玻璃表层 24.63 之外、竖梃外缘 24.78 以内，形成竖梃剪影透光效果）
    for (const sx of [-1, 1] as const) {
      addBoxBetween({
        lx: sx * 15.6,
        lz: mainD * 0.5 - 0.04,
        bottomY: plinthTopY + 0.85,
        topY: plinthTopY + 2.85,
        w: 10.6,
        d: 0.06,
        material: CANTEEN_COLORS.warmGlow,
      })
    }

    // 四角稳重米白粉墙包柱 + 深木檐枋
    for (const sx of [-1, 1] as const) {
      for (const sz of [-1, 1] as const) {
        addBoxBetween({
          lx: sx * (mainW * 0.5 - 1.1),
          lz: sz * (mainD * 0.5 - 1.1),
          bottomY: plinthTopY,
          topY: eaveY,
          w: 2.9,
          d: 2.9,
          material: CANTEEN_COLORS.wallWarm,
        })
      }
    }

    // 二层顶部挑出木色腰线平台
    addBoxBetween({
      lx: 0,
      lz: 0,
      bottomY: upperY - 0.16,
      topY: upperY + 0.26,
      w: mainW + 1.1,
      d: mainD + 1.1,
      material: CANTEEN_COLORS.timber,
    })

    // 三层川西粉墙体块 + 四周均衡木框花窗
    const upperW = 47.6
    const upperD = 47.6
    addBoxBetween({
      lx: 0,
      lz: 0,
      bottomY: upperY + 0.26,
      topY: eaveY,
      w: upperW,
      d: upperD,
      material: CANTEEN_COLORS.wallWarm,
    })
    for (let p = -16; p <= 16; p += 8) {
      for (const s of [-1, 1] as const) {
        addBoxBetween({
          lx: p,
          lz: s * (upperD * 0.5 + 0.06),
          bottomY: upperY + 0.9,
          topY: eaveY - 0.72,
          w: 4.4,
          d: 0.2,
          material: CANTEEN_COLORS.glassDeep,
        })
        addBoxBetween({
          lx: p,
          lz: s * (upperD * 0.5 + 0.14),
          bottomY: upperY + 0.9,
          topY: eaveY - 0.72,
          w: 0.18,
          d: 0.2,
          material: CANTEEN_COLORS.timber,
        })
        addBoxBetween({
          lx: s * (upperW * 0.5 + 0.06),
          lz: p,
          bottomY: upperY + 0.9,
          topY: eaveY - 0.72,
          w: 0.2,
          d: 4.4,
          material: CANTEEN_COLORS.glassDeep,
        })
        addBoxBetween({
          lx: s * (upperW * 0.5 + 0.14),
          lz: p,
          bottomY: upperY + 0.9,
          topY: eaveY - 0.72,
          w: 0.2,
          d: 0.18,
          material: CANTEEN_COLORS.timber,
        })
      }
    }

    // 黛瓦重檐川西歇山大屋顶
    addChuanxiRoof(ctx, {
      x: 0,
      z: 0,
      baseY: eaveY,
      width: 49.4,
      depth: 49.4,
      height: 5.0,
      eave: 1.7,
      upturn: 0.74,
      doubleEave: true,
      disposables,
    })

    // 入口平台（lz ∈ [25.0, 29.0]，严格避让前侧道路 osm-road-1125226670 内缘 ~34.3）
    addBoxBetween({
      lx: 0,
      lz: 27.0,
      bottomY: foundationY,
      topY: baseY + 0.25,
      w: 22.8,
      d: 4.4,
      material: CANTEEN_COLORS.plinthDark,
    })
    addBoxBetween({
      lx: 0,
      lz: 27.0,
      bottomY: baseY + 0.25,
      topY: plinthTopY,
      w: 22.0,
      d: 4.0,
      material: CANTEEN_COLORS.plinthStone,
    })

    // 门厅玻璃双开门（暖光门扇内收于门框 [24.74, 25.10] 以内）
    addBoxBetween({
      lx: 0,
      lz: 24.92,
      bottomY: plinthTopY,
      topY: plinthTopY + 3.8,
      w: 11.4,
      d: 0.36,
      material: CANTEEN_COLORS.trimDark,
    })
    addBoxBetween({
      lx: 0,
      lz: 24.98,
      bottomY: plinthTopY + 0.1,
      topY: plinthTopY + 3.45,
      w: 10.2,
      d: 0.14,
      material: CANTEEN_COLORS.warmGlow,
    })

    // 宽阔遮阳入口雨棚（支撑柱垫块底面严格对齐 plinthTopY）
    addEntranceCanopy(ctx, {
      x: 0,
      z: 27.0,
      y: plinthTopY + 4.34,
      width: 17.4,
      depth: 4.0,
      thickness: 0.34,
      roofColor: CANTEEN_COLORS.canopyRoof,
      trimColor: CANTEEN_COLORS.timber,
      columnColor: CANTEEN_COLORS.trimDark,
      withColumns: true,
      columnHeight: 4.1,
    })

    // “第一食堂”牌匾（外框底面严格紧坐雨棚顶面 plinthTopY + 4.51，居中落于前包边梁 z = 29.00）
    addSignBoard(ctx, {
      x: 0,
      y: plinthTopY + 5.32,
      z: 29.0,
      width: 7.8,
      height: 1.44,
      depth: 0.26,
      text: '第一食堂',
      subtext: 'DINING HALL 1 · B1',
      bgColor: '#3f2618',
      fgColor: '#f7efd8',
      accentColor: '#d4a65a',
      frameColor: CANTEEN_COLORS.trimDark,
      disposables,
    })

    // 入口宽阔花岗岩踏步（外缘 lz = 32.4，留足至道路内缘净距）
    const stepOuterRange = samplePadRange({
      placement,
      terrain,
      cx: 0,
      cz: 32.2,
      w: 17.6,
      d: 0.5,
    })
    const stepBaseY = Math.min(plinthTopY - 0.35, stepOuterRange.minY - 0.08)
    addStoneSteps(ctx, {
      x: 0,
      z: 30.7,
      baseY: stepBaseY,
      width: 17.6,
      rise: plinthTopY - stepBaseY,
      run: 3.4,
      steps: 6,
      foundationDepth: Math.max(1.2, stepBaseY - foundationY),
      color: CANTEEN_COLORS.plinthStone,
      cheekWallColor: CANTEEN_COLORS.plinthDark,
    })

    // 室外休闲长椅（四角真实采样下设实心石座）与川西庭院灯
    for (const sx of [-1, 1] as const) {
      for (const spec of [
        { lx: sx * 14.8, lz: 30.4, len: 2.5 },
        { lx: sx * 20.4, lz: 30.0, len: 2.3 },
      ]) {
        const padW = spec.len + 0.36
        const padD = 0.96
        const range = samplePadRange({
          placement,
          terrain,
          cx: spec.lx,
          cz: spec.lz,
          w: padW,
          d: padD,
        })
        const padTopY = range.maxY + 0.04
        addBoxBetween({
          lx: spec.lx,
          lz: spec.lz,
          bottomY: range.minY - 0.5,
          topY: padTopY,
          w: padW,
          d: padD,
          material: CANTEEN_COLORS.plinthStone,
        })
        addBench(ctx, { x: spec.lx, z: spec.lz, baseY: padTopY, length: spec.len })
      }

      const lx = sx * 10.6
      const lz = 32.4
      const lw = localToWorldXZ(placement, lx, lz)
      addLampPost(ctx, {
        x: lx,
        z: lz,
        baseY: terrain.heightAt(lw.x, lw.z),
        height: 3.9,
        style: 'chuanxi',
      })
    }
  },

  colliders(placement: LandmarkPlacement): Collider[] {
    return [
      {
        kind: 'obb',
        id: 'canteen-main-body',
        x: placement.center.x,
        z: placement.center.z,
        halfW: 25.5,
        halfD: 25.6,
        yaw: placement.yaw,
        minY: placement.minGroundY - 1.5,
        maxY: placement.baseY + 20.0,
      },
    ]
  },

  viewpoints(placement: LandmarkPlacement): Viewpoint[] {
    const heroCam = localToWorldXZ(placement, 36, 62)
    const roofCam = localToWorldXZ(placement, -44, -46)
    return [
      {
        id: 'canteen-hero-front',
        label: '食堂正门挑檐',
        mode: 'aerial',
        target: { x: placement.center.x, z: placement.center.z },
        yaw: compassYawBetween(heroCam, placement.center),
        pitch: -0.3,
        radius: 68,
      },
      {
        id: 'canteen-roof-aerial',
        label: '重檐屋顶鸟瞰',
        mode: 'aerial',
        target: { x: placement.center.x, z: placement.center.z },
        yaw: compassYawBetween(roofCam, placement.center),
        pitch: -0.44,
        radius: 74,
      },
      {
        id: 'canteen-walk-arrival',
        label: '门前广场漫步',
        mode: 'walk',
        target: { x: placement.anchor.landingPoint.x, z: placement.anchor.landingPoint.z },
        yaw: compassYawBetween(placement.anchor.landingPoint, placement.center),
        pitch: 0.1,
        radius: 0,
      },
    ]
  },
}
