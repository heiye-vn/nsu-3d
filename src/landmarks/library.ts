import {
  addBench,
  addCurtainWallBlock,
  addEntranceCanopy,
  addLampPost,
  addSignBoard,
} from '../builders/architectural.ts'
import { addStoneSteps } from '../builders/chuanxi.ts'
import type { Collider } from '../core/collision.ts'
import {
  compassYawBetween,
  localToWorldXZ,
  type Landmark,
  type LandmarkPlacement,
  type Viewpoint,
} from './types.ts'

const LIBRARY_COLORS = {
  plinthDark: 0x5d646b,
  plinthStone: 0xcbc5ba,
  wallStone: 0xe3dfd6,
  wingStone: 0xd9d3c8,
  glass: 0x3b607c,
  glassDeep: 0x2d4e66,
  skylightGlass: 0x71a0bd,
  skylightTop: 0x83b4d0,
  mullion: 0x8d9aa6,
  trimDark: 0x364049,
  canopyRoof: 0x495a68,
  soffitWood: 0x8e6b48,
  lobbyGlow: 0xd5b07c,
  soil: 0x4e4237,
  hedgeDark: 0x3b6441,
  hedgeLight: 0x4f7b4c,
} as const

export const libraryLandmark: Landmark = {
  id: 'library',
  card: {
    title: '华天图书馆',
    subtitle: 'A11 · 现代通透学术馆舍',
    tier: 'hero',
    intro:
      '坐落于校园中轴西侧的五层现代学术地标，大面积通透蓝灰玻璃幕墙搭配浅灰白石材竖向肋柱，南侧设宽阔花岗岩踏步与双层挑檐柱廊，屋顶玻璃采光中庭将青城山天光引入阅览空间。',
    highlights: [
      '通透蓝灰玻璃幕墙与竖向石材肋柱韵律',
      '宽阔花岗岩台阶与双层挑檐柱廊',
      '屋顶中央玻璃采光天窗与女儿墙轮廓',
    ],
  },

  build({ ctx, placement, terrain, disposables }) {
    const baseY = placement.baseY
    const foundationY = placement.minGroundY - 1.8
    const plinthTopY = baseY + 1.15
    const mainZ = -0.5
    const mainW = 55.6
    const mainD = 47.6
    const mainH = 17.6
    const roofY = plinthTopY + mainH

    const addBoxBetween = (
      lx: number,
      lz: number,
      bottomY: number,
      topY: number,
      w: number,
      d: number,
      material: number,
    ): void => {
      const h = Math.max(0.05, topY - bottomY)
      ctx.box({ x: lx, y: bottomY + h * 0.5, z: lz, w, h, d, material })
    }

    // 阶梯式石材基座（深探 foundationY，消除坡地悬空）
    addBoxBetween(0, mainZ, foundationY, baseY + 0.36, 61.2, 54.4, LIBRARY_COLORS.plinthDark)
    addBoxBetween(0, mainZ, baseY + 0.36, plinthTopY, 60.6, 53.6, LIBRARY_COLORS.plinthStone)

    // 主楼 5 层通透蓝灰玻璃幕墙体块
    addCurtainWallBlock(ctx, {
      x: 0,
      z: mainZ,
      baseY: plinthTopY,
      width: mainW,
      depth: mainD,
      height: mainH,
      floors: 5,
      bayWidth: 4.0,
      glassColor: LIBRARY_COLORS.glass,
      spandrelColor: LIBRARY_COLORS.wallStone,
      mullionColor: LIBRARY_COLORS.mullion,
      parapetHeight: 0.78,
    })

    // 东西两侧实墙阅览翼（石材立面框 + 竖向窄窗槽）
    for (const sx of [-1, 1] as const) {
      const wx = sx * 25.4
      addBoxBetween(wx, mainZ, plinthTopY, roofY + 0.65, 7.6, 49.4, LIBRARY_COLORS.wingStone)
      for (const lz of [-18, -9, 0, 9, 18]) {
        addBoxBetween(
          wx + sx * 3.84,
          mainZ + lz,
          plinthTopY + 1.8,
          roofY - 1.2,
          0.18,
          1.8,
          LIBRARY_COLORS.glassDeep,
        )
      }
      for (const sz of [-1, 1] as const) {
        addBoxBetween(
          wx,
          mainZ + sz * 24.74,
          plinthTopY + 1.8,
          roofY - 1.2,
          2.2,
          0.18,
          LIBRARY_COLORS.glassDeep,
        )
      }
      addBoxBetween(wx, mainZ, roofY + 0.55, roofY + 1.05, 8.2, 50.2, LIBRARY_COLORS.trimDark)
    }

    // 南北立面浅灰白石材竖向肋柱（避开南面正中入口柱廊）
    for (let lx = -20; lx <= 20; lx += 4) {
      addBoxBetween(lx, mainZ - mainD * 0.5 - 0.36, plinthTopY, roofY + 0.1, 0.56, 1.05, LIBRARY_COLORS.wallStone)
      if (Math.abs(lx) >= 12) {
        addBoxBetween(lx, mainZ + mainD * 0.5 + 0.36, plinthTopY, roofY + 0.1, 0.56, 1.05, LIBRARY_COLORS.wallStone)
      }
    }

    // 主屋顶水平挑檐与女儿墙深色压顶
    addBoxBetween(0, mainZ, roofY - 0.08, roofY + 0.52, 60.2, 52.0, LIBRARY_COLORS.wallStone)
    addBoxBetween(0, mainZ, roofY + 0.52, roofY + 0.92, 60.6, 52.4, LIBRARY_COLORS.trimDark)

    // 南侧双层柱廊门厅（内凹玻璃大门 + 暖色大厅透光背景）
    const frontWallZ = mainZ + mainD * 0.5
    addBoxBetween(0, frontWallZ + 0.08, plinthTopY, plinthTopY + 7.8, 18.6, 0.48, LIBRARY_COLORS.trimDark)
    addBoxBetween(0, frontWallZ + 0.24, plinthTopY + 0.1, plinthTopY + 7.2, 17.2, 0.22, LIBRARY_COLORS.glassDeep)
    addBoxBetween(0, frontWallZ + 0.38, plinthTopY + 0.45, plinthTopY + 3.2, 13.8, 0.12, LIBRARY_COLORS.lobbyGlow)
    // 门厅竖梃
    for (const mx of [-6.4, -3.2, 0, 3.2, 6.4]) {
      addBoxBetween(mx, frontWallZ + 0.46, plinthTopY, plinthTopY + 7.5, 0.24, 0.22, LIBRARY_COLORS.trimDark)
    }

    // 柱廊平台与 6 根双层通高方柱
    addBoxBetween(0, frontWallZ + 1.65, foundationY, plinthTopY, 23.6, 3.5, LIBRARY_COLORS.plinthStone)
    const colZ = frontWallZ + 2.75
    for (const cx of [-9.8, -5.9, -2.0, 2.0, 5.9, 9.8]) {
      addBoxBetween(cx, colZ, plinthTopY, plinthTopY + 0.45, 1.06, 1.06, LIBRARY_COLORS.plinthDark)
      addBoxBetween(cx, colZ, plinthTopY + 0.45, plinthTopY + 8.55, 0.82, 0.82, LIBRARY_COLORS.wallStone)
    }

    // 双层入口大挑檐雨棚与木色吊顶
    addEntranceCanopy(ctx, {
      x: 0,
      z: frontWallZ + 2.6,
      y: plinthTopY + 8.82,
      width: 23.6,
      depth: 5.8,
      thickness: 0.62,
      roofColor: LIBRARY_COLORS.canopyRoof,
      trimColor: LIBRARY_COLORS.trimDark,
      withColumns: false,
    })
    addBoxBetween(0, frontWallZ + 2.55, plinthTopY + 8.46, plinthTopY + 8.62, 22.8, 5.1, LIBRARY_COLORS.soffitWood)

    // “华天图书馆”牌匾（无校徽，置于雨棚顶面之上并略微出挑，避免被挑檐包边遮挡）
    addSignBoard(ctx, {
      x: 0,
      y: plinthTopY + 10.12,
      z: frontWallZ + 5.56,
      width: 10.4,
      height: 1.82,
      depth: 0.34,
      text: '华天图书馆',
      subtext: 'HUATIAN LIBRARY · A11',
      bgColor: '#1c354f',
      fgColor: '#f5efe2',
      accentColor: '#d4b270',
      frameColor: LIBRARY_COLORS.trimDark,
      disposables,
    })

    // 宽阔花岗岩入口石台阶（底标高依据实际南坡地形下探接地）
    const stepOuterZ = frontWallZ + 8.0
    const stepWorld = localToWorldXZ(placement, 0, stepOuterZ)
    const stepGroundY = Math.min(baseY - 0.1, terrain.heightAt(stepWorld.x, stepWorld.z))
    const stepBaseY = stepGroundY - 0.08
    addStoneSteps(ctx, {
      x: 0,
      z: frontWallZ + 5.7,
      baseY: stepBaseY,
      width: 18.0,
      rise: plinthTopY - stepBaseY,
      run: 4.6,
      steps: 11,
      foundationDepth: Math.max(1.2, stepBaseY - foundationY),
      color: LIBRARY_COLORS.plinthStone,
      cheekWallColor: LIBRARY_COLORS.plinthDark,
    })

    // 屋顶中央玻璃采光中庭天窗
    const skyBaseY = roofY + 0.52
    addBoxBetween(0, mainZ, skyBaseY, skyBaseY + 0.85, 24.4, 16.4, LIBRARY_COLORS.wallStone)
    addBoxBetween(0, mainZ, skyBaseY + 0.85, skyBaseY + 2.85, 23.4, 15.4, LIBRARY_COLORS.skylightGlass)
    for (let sx = -10; sx <= 10; sx += 4) {
      addBoxBetween(sx, mainZ, skyBaseY + 0.85, skyBaseY + 2.95, 0.28, 15.7, LIBRARY_COLORS.trimDark)
    }
    for (let sz = -6; sz <= 6; sz += 4) {
      addBoxBetween(0, mainZ + sz, skyBaseY + 0.85, skyBaseY + 2.95, 23.7, 0.28, LIBRARY_COLORS.trimDark)
    }
    addBoxBetween(0, mainZ, skyBaseY + 2.85, skyBaseY + 3.22, 25.4, 17.4, LIBRARY_COLORS.trimDark)
    addBoxBetween(0, mainZ, skyBaseY + 3.22, skyBaseY + 3.72, 20.6, 12.2, LIBRARY_COLORS.skylightTop)

    // 屋顶后侧低矮设备隔屏
    for (const sx of [-1, 1] as const) {
      addBoxBetween(sx * 14.5, mainZ - 16.5, skyBaseY, skyBaseY + 1.85, 8.6, 4.6, LIBRARY_COLORS.wingStone)
      addBoxBetween(sx * 14.5, mainZ - 16.5, skyBaseY + 1.85, skyBaseY + 2.08, 8.9, 4.9, LIBRARY_COLORS.trimDark)
    }

    // 入口两侧花坛、长椅与庭院灯
    for (const sx of [-1, 1] as const) {
      const px = sx * 13.8
      const pz = frontWallZ + 4.9
      const pw = localToWorldXZ(placement, px, pz)
      const pGround = Math.min(baseY, terrain.heightAt(pw.x, pw.z))
      addBoxBetween(px, pz, Math.min(foundationY, pGround - 1.2), pGround + 0.56, 6.8, 2.5, LIBRARY_COLORS.plinthStone)
      addBoxBetween(px, pz, pGround + 0.44, pGround + 0.6, 6.3, 2.0, LIBRARY_COLORS.soil)
      addBoxBetween(px, pz, pGround + 0.6, pGround + 1.02, 6.0, 1.75, LIBRARY_COLORS.hedgeDark)
      addBoxBetween(px, pz, pGround + 1.02, pGround + 1.24, 4.8, 1.15, LIBRARY_COLORS.hedgeLight)

      addBench(ctx, { x: sx * 13.4, z: frontWallZ + 1.65, baseY: plinthTopY, length: 2.6 })

      const lx = sx * 10.2
      const lz = frontWallZ + 7.4
      const lw = localToWorldXZ(placement, lx, lz)
      addLampPost(ctx, {
        x: lx,
        z: lz,
        baseY: terrain.heightAt(lw.x, lw.z),
        height: 3.9,
        style: 'modern',
      })
    }
  },

  colliders(placement: LandmarkPlacement): Collider[] {
    const center = localToWorldXZ(placement, 0, -0.5)
    return [
      {
        kind: 'obb',
        id: 'library-main',
        x: center.x,
        z: center.z,
        halfW: 30.8,
        halfD: 27.2,
        yaw: placement.yaw,
        minY: placement.minGroundY - 1.5,
        maxY: placement.baseY + 24.0,
      },
    ]
  },

  viewpoints(placement: LandmarkPlacement): Viewpoint[] {
    const heroCam = localToWorldXZ(placement, 30, 72)
    const porticoCam = localToWorldXZ(placement, -28, 56)
    return [
      {
        id: 'library-hero-front',
        label: '华天馆全景',
        mode: 'aerial',
        target: { x: placement.center.x, z: placement.center.z },
        yaw: compassYawBetween(heroCam, placement.center),
        pitch: -0.36,
        radius: 78,
      },
      {
        id: 'library-portico-angle',
        label: '柱廊与幕墙立面',
        mode: 'aerial',
        target: { x: placement.center.x, z: placement.center.z },
        yaw: compassYawBetween(porticoCam, placement.center),
        pitch: -0.3,
        radius: 62,
      },
      {
        id: 'library-walk-arrival',
        label: '广场仰望图书馆',
        mode: 'walk',
        target: { x: placement.anchor.landingPoint.x, z: placement.anchor.landingPoint.z },
        yaw: compassYawBetween(placement.anchor.landingPoint, placement.center),
        pitch: 0.14,
        radius: 0,
      },
    ]
  },
}
