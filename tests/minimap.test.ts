import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseCampusGeoJSON } from '../src/core/campus-schema'
import { searchCampus, type SearchItem } from '../src/ui/minimap'

function loadCampusSearchItems(): SearchItem[] {
  const raw = readFileSync(resolve(process.cwd(), 'data/campus.geojson'), 'utf8')
  const data = parseCampusGeoJSON(JSON.parse(raw))
  const landmarkItems: SearchItem[] = data.landmarks.map((lm) => ({
    id: lm.id,
    name: lm.name,
    aliases: lm.aliases,
    center: lm.center,
    isLandmark: true,
  }))
  const buildingItems: SearchItem[] = data.buildings
    .filter((b) => !b.landmark)
    .map((b) => ({
      id: b.id,
      name: b.name,
      aliases: b.aliases,
      center: b.center,
      isLandmark: false,
    }))
  return [...landmarkItems, ...buildingItems]
}

describe('searchCampus', () => {
  it('命中带前后空格和小写的英文别名（"  sovo " -> SOVO 创新创业中心）', () => {
    const items = loadCampusSearchItems()
    const hits = searchCampus(items, '  sovo ')
    expect(hits.length).toBeGreaterThan(0)
    expect(hits[0].id).toBe('sovo')
    expect(hits[0].name).toContain('SOVO')
  })

  it('命中中文简称（"华天" -> 华天图书馆）', () => {
    const items = loadCampusSearchItems()
    const hits = searchCampus(items, '华天')
    expect(hits.length).toBeGreaterThan(0)
    expect(hits[0].id).toBe('library')
    expect(hits[0].name).toBe('华天图书馆')
  })

  it('空字符串或纯空白返回全部列表且 11 个地标排在最前', () => {
    const items = loadCampusSearchItems()
    // 故意打乱顺序，确保排序不依赖输入顺序
    const shuffled = [...items.slice(11), ...items.slice(0, 11)]

    const emptyHits = searchCampus(shuffled, '')
    expect(emptyHits.length).toBe(items.length)
    expect(emptyHits.slice(0, 11).every((item) => item.isLandmark)).toBe(true)

    const spaceHits = searchCampus(shuffled, '   \t ')
    expect(spaceHits.length).toBe(items.length)
    expect(spaceHits.slice(0, 11).every((item) => item.isLandmark)).toBe(true)
  })

  it('不存在的关键词返回空数组且不抛异常', () => {
    const items = loadCampusSearchItems()
    expect(searchCampus(items, '完全不存在的楼栋')).toEqual([])
  })

  it('同匹配度下地标排在普通楼前面', () => {
    const synthetic: SearchItem[] = [
      {
        id: 'bldg-a',
        name: '实验中心附楼',
        aliases: ['实验'],
        center: { x: 10, z: 20 },
        isLandmark: false,
      },
      {
        id: 'lm-a',
        name: '实验中心主楼',
        aliases: ['实验'],
        center: { x: 30, z: 40 },
        isLandmark: true,
      },
    ]

    const prefixHits = searchCampus(synthetic, '实验中心')
    expect(prefixHits.map((i) => i.id)).toEqual(['lm-a', 'bldg-a'])

    const exactAliasHits = searchCampus(synthetic, '实验')
    expect(exactAliasHits.map((i) => i.id)).toEqual(['lm-a', 'bldg-a'])
  })

  it('不会污染输入数组，且忽略空别名', () => {
    const synthetic: SearchItem[] = [
      {
        id: 'b1',
        name: '普通楼',
        aliases: ['', '   '],
        center: { x: 0, z: 0 },
        isLandmark: false,
      },
      {
        id: 'lm1',
        name: '主地标',
        aliases: [],
        center: { x: 1, z: 1 },
        isLandmark: true,
      },
    ]
    const snapshot = synthetic.map((i) => i.id)
    const emptyResult = searchCampus(synthetic, '')
    expect(emptyResult.map((i) => i.id)).toEqual(['lm1', 'b1'])
    expect(synthetic.map((i) => i.id)).toEqual(snapshot)
    expect(searchCampus(synthetic, ' ')).toHaveLength(2)
  })
})
