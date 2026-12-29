import { addCurtainWallBlock, addEntranceCanopy, addSignBoard } from '../builders/architectural.ts'
import { addChuanxiRoof, addStoneSteps, CHUANXI_COLORS } from '../builders/chuanxi.ts'
import type { Collider } from '../core/collision.ts'
import {
  compassYawBetween,
  localToWorldXZ,
  type Landmark,
  type LandmarkPlacement,
  type Viewpoint,
} from './types.ts'

const AC_COLORS = {
  plinthDark: 0x52575e,
  plinthStone: 0xc9c4b8,
  wallWarm: 0xebe4d6,
  glass: 0x355a74,
  glassDeep: 0x264357,
  mullion: 0x6f4a30,
  timber: CHUANXI_COLORS.timber,
  canopyRoof: 0x45535f,
  trimDark: 0x2d353e,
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

export const activityCenterLandmark: Landmark = {
  id: 'activity-center',
  card: {
    title: '学生活动中心',
    subtitle: '三层川西歇山顶 · 现代社团与演艺空间',
    tier: 'medium',
    intro:
      '融合川西民居神韵与现代校园活力的三层综合活动中心。首层采用通透开敞环绕柱廊衔接室外坡地台阶，二三层铺展暖木竖梃现代玻璃幕墙，顶部冠以舒展飞扬的川西歇山黛瓦大屋顶。',
    highlights: [
      '首层开敞环绕柱廊与宽阔花岗岩台阶',
      '二三层通透现代玻璃幕墙与暖木竖梃',
      '舒展飞扬的川西歇山黛瓦大屋顶',
    ],
  },

  build({ ctx, placement, terrain, disposables }) {
    const baseY = placement.baseY
    const foundationY = placement.minGroundY - 1.5
    const plinthTopY = baseY + 0.68
    const mainW = 45.6
    const mainD = 63.6
    const colonnadeH = 3.9
    const upperBaseY = plinthTopY + colonnadeH
    const upperH = 7.1
    const eaveY = upperBaseY + upperH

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
      topY: baseY + 0.22,
      w: 47.4,
      d: 65.4,
      material: AC_COLORS.plinthDark,
    })
    addBoxBetween({
      lx: 0,
      lz: 0,
      bottomY: baseY + 0.22,
      topY: plinthTopY,
      w: 46.8,
      d: 64.8,
      material: AC_COLORS.plinthStone,
    })

    // 首层内退玻璃核心厅（形成四周 3.2 m 深开敞柱廊阴影）
    addBoxBetween({
      lx: 0,
      lz: 0,
      bottomY: plinthTopY,
      topY: upperBaseY,
      w: 39.2,
      d: 57.2,
      material: AC_COLORS.glassDeep,
    })

    // 首层环绕开敞柱廊（石柱础 + 深木方柱 + 顶部额枋）
    const colX = mainW * 0.5 - 0.65
    const colZ = mainD * 0.5 - 0.65
    const sideZs = [-31.15, -23.36, -15.57, -7.78, 0, 7.78, 15.57, 23.36, 31.15]
    for (const sx of [-1, 1] as const) {
      for (const lz of sideZs) {
        addBoxBetween({ lx: sx * colX, lz, bottomY: plinthTopY, topY: plinthTopY + 0.36, w: 0.78, d: 0.78, material: AC_COLORS.plinthDark })
        addBoxBetween({ lx: sx * colX, lz, bottomY: plinthTopY + 0.36, topY: upperBaseY, w: 0.56, d: 0.56, material: AC_COLORS.timber })
      }
    }
    const endXs = [-14.7, -7.35, 0, 7.35, 14.7]
    for (const sz of [-1, 1] as const) {
      for (const lx of endXs) {
        addBoxBetween({ lx, lz: sz * colZ, bottomY: plinthTopY, topY: plinthTopY + 0.36, w: 0.78, d: 0.78, material: AC_COLORS.plinthDark })
        addBoxBetween({ lx, lz: sz * colZ, bottomY: plinthTopY + 0.36, topY: upperBaseY, w: 0.56, d: 0.56, material: AC_COLORS.timber })
      }
    }
    // 柱廊顶圈梁
    addBoxBetween({ lx: 0, lz: colZ, bottomY: upperBaseY - 0.44, topY: upperBaseY + 0.16, w: mainW + 0.4, d: 0.85, material: AC_COLORS.timber })
    addBoxBetween({ lx: 0, lz: -colZ, bottomY: upperBaseY - 0.44, topY: upperBaseY + 0.16, w: mainW + 0.4, d: 0.85, material: AC_COLORS.timber })
    addBoxBetween({ lx: colX, lz: 0, bottomY: upperBaseY - 0.44, topY: upperBaseY + 0.16, w: 0.85, d: mainD + 0.4, material: AC_COLORS.timber })
    addBoxBetween({ lx: -colX, lz: 0, bottomY: upperBaseY - 0.44, topY: upperBaseY + 0.16, w: 0.85, d: mainD + 0.4, material: AC_COLORS.timber })

    // 二三层通透现代玻璃幕墙（暖木竖梃 + 米白层间带）
    addCurtainWallBlock(ctx, {
      x: 0,
      z: 0,
      baseY: upperBaseY,
      width: mainW,
      depth: mainD,
      height: upperH,
      floors: 2,
      bayWidth: 4.2,
      glassColor: AC_COLORS.glass,
      spandrelColor: AC_COLORS.wallWarm,
      mullionColor: AC_COLORS.mullion,
      parapetHeight: 0,
    })

    // 四角实体粉墙包框增强稳重感
    for (const sx of [-1, 1] as const) {
      for (const sz of [-1, 1] as const) {
        addBoxBetween({
          lx: sx * (mainW * 0.5 - 1.1),
          lz: sz * (mainD * 0.5 - 1.1),
          bottomY: upperBaseY,
          topY: eaveY,
          w: 2.6,
          d: 2.6,
          material: AC_COLORS.wallWarm,
        })
      }
    }

    // 标志性川西歇山黛瓦大屋顶（正脊自动沿 64 m 长轴延伸）
    addChuanxiRoof(ctx, {
      x: 0,
      z: 0,
      baseY: eaveY,
      width: 46.6,
      depth: 64.6,
      height: 5.2,
      eave: 1.65,
      upturn: 0.72,
      disposables,
    })

    // 入口外挑遮阳雨棚（后缘嵌入 z = 31.0，可靠锚入柱廊圈梁 [30.725, 31.575] 与幕墙腰线 31.84）
    addEntranceCanopy(ctx, {
      x: 0,
      z: 33.2,
      y: upperBaseY + 0.18,
      width: 18.8,
      depth: 4.4,
      thickness: 0.36,
      roofColor: AC_COLORS.canopyRoof,
      trimColor: AC_COLORS.timber,
      withColumns: false,
    })

    // “学生活动中心”牌匾（外框底面严格紧坐雨棚顶面 upperBaseY + 0.36，居中落于前包边梁 z = 35.40）
    addSignBoard(ctx, {
      x: 0,
      y: upperBaseY + 1.19,
      z: 35.4,
      width: 9.2,
      height: 1.48,
      depth: 0.24,
      text: '学生活动中心',
      subtext: 'STUDENT ACTIVITY CENTER',
      bgColor: '#233648',
      fgColor: '#f6f1e4',
      accentColor: '#c9a66b',
      frameColor: AC_COLORS.trimDark,
      disposables,
    })

    // 宽阔花岗岩入口台阶（lz ∈ [32.4, 38.8]，外缘采样前坡最低点下探至 foundationY）
    const stepRange = samplePadRange({
      placement,
      terrain,
      cx: 0,
      cz: 38.6,
      w: 18.0,
      d: 0.6,
    })
    const stepBaseY = Math.min(plinthTopY - 0.35, stepRange.minY - 0.08)
    addStoneSteps(ctx, {
      x: 0,
      z: 35.6,
      baseY: stepBaseY,
      width: 18.0,
      rise: plinthTopY - stepBaseY,
      run: 6.4,
      steps: 15,
      foundationDepth: Math.max(1.2, stepBaseY - foundationY),
      color: AC_COLORS.plinthStone,
      cheekWallColor: AC_COLORS.plinthDark,
    })
  },

  colliders(placement: LandmarkPlacement): Collider[] {
    return [
      {
        kind: 'obb',
        id: 'activity-center-main-body',
        x: placement.center.x,
        z: placement.center.z,
        halfW: 23.5,
        halfD: 32.5,
        yaw: placement.yaw,
        minY: placement.minGroundY - 1.5,
        maxY: placement.baseY + 18.5,
      },
    ]
  },

  viewpoints(placement: LandmarkPlacement): Viewpoint[] {
    const heroCam = localToWorldXZ(placement, 44, 72)
    const roofCam = localToWorldXZ(placement, -54, -56)
    return [
      {
        id: 'activity-center-hero-front',
        label: '柱廊正立面',
        mode: 'aerial',
        target: { x: placement.center.x, z: placement.center.z },
        yaw: compassYawBetween(heroCam, placement.center),
        pitch: -0.3,
        radius: 80,
      },
      {
        id: 'activity-center-roof-aerial',
        label: '歇山屋顶鸟瞰',
        mode: 'aerial',
        target: { x: placement.center.x, z: placement.center.z },
        yaw: compassYawBetween(roofCam, placement.center),
        pitch: -0.44,
        radius: 86,
      },
      {
        id: 'activity-center-walk-arrival',
        label: '入口台阶仰望',
        mode: 'walk',
        target: { x: placement.anchor.landingPoint.x, z: placement.anchor.landingPoint.z },
        yaw: compassYawBetween(placement.anchor.landingPoint, placement.center),
        pitch: 0.1,
        radius: 0,
      },
    ]
  },
}
