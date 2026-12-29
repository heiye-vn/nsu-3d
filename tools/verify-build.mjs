// @ts-check
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const MAX_SINGLE_FILE_BYTES = 10 * 1024 * 1024
const MAX_ONLINE_INITIAL_BYTES = 3 * 1024 * 1024
const EXTERNAL_SCRIPT_PATTERN = /<script[^>]*\ssrc=/i
const EXTERNAL_STYLESHEET_PATTERN = /<link[^>]*rel=["']stylesheet["']/i
const REFS_LEAK_PATTERN = /refs\//i
const ROOT_ABS_ASSETS_PATTERN = /\b(?:src|href)\s*=\s*["']?\/assets\//i
const REQUIRED_SINGLE_FILE_MARKER = '个人作品 · 非官方'

/**
 * 从 HTML 标签属性串中提取指定属性值。
 * @param {string} attrs
 * @param {string} name
 * @returns {string | null}
 */
function readAttribute(attrs, name) {
  const pattern = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i')
  const match = pattern.exec(attrs)
  if (!match) return null
  return match[1] ?? match[2] ?? match[3] ?? null
}

/**
 * 提取 dist/index.html 首屏直接引用的本地 JS/CSS 资源路径。
 * @param {string} html
 * @returns {string[]}
 */
function collectInitialAssetRefs(html) {
  /** @type {Set<string>} */
  const refs = new Set()

  const scriptPattern = /<script\b([^>]*)>/gi
  let match
  while ((match = scriptPattern.exec(html)) !== null) {
    const src = readAttribute(match[1], 'src')
    if (src) refs.add(src)
  }

  const linkPattern = /<link\b([^>]*)>/gi
  while ((match = linkPattern.exec(html)) !== null) {
    const rel = readAttribute(match[1], 'rel')?.toLowerCase() ?? ''
    const relTokens = rel.split(/\s+/).filter(Boolean)
    if (!relTokens.includes('stylesheet') && !relTokens.includes('modulepreload')) {
      continue
    }
    const href = readAttribute(match[1], 'href')
    if (href) refs.add(href)
  }

  return [...refs]
}

/**
 * 将 HTML 引用路径安全解析为 dist 目录内的绝对路径；外部 URL 返回 null。
 * @param {string} distRoot
 * @param {string} ref
 * @returns {string | null}
 */
function resolveDistAssetPath(distRoot, ref) {
  if (/^(?:https?:)?\/\/|^data:/i.test(ref)) {
    return null
  }
  const cleanRef = ref.split(/[?#]/, 1)[0].replace(/^\/+/, '')
  if (!cleanRef) return null

  const resolved = path.resolve(distRoot, cleanRef)
  if (!resolved.startsWith(distRoot + path.sep)) {
    throw new Error(`在线构建引用路径越界: ${ref}`)
  }
  return resolved
}

/**
 * 校验双模式构建产物是否满足单文件自包含、体积上限与非官方声明要求。
 * @param {{ distDir: string; singleFilePath: string }} options
 * @returns {Promise<{ singleFileBytes: number; onlineInitialBytes: number }>}
 */
export async function verifyBuildArtifacts({ distDir, singleFilePath }) {
  const singleBuffer = await readFile(singleFilePath)
  const singleFileBytes = singleBuffer.byteLength
  const singleHtml = singleBuffer.toString('utf8')

  if (EXTERNAL_SCRIPT_PATTERN.test(singleHtml)) {
    throw new Error('单文件产物包含禁止的外链 script')
  }
  if (EXTERNAL_STYLESHEET_PATTERN.test(singleHtml)) {
    throw new Error('单文件产物包含禁止的外链 stylesheet')
  }
  if (REFS_LEAK_PATTERN.test(singleHtml)) {
    throw new Error('单文件产物包含禁止的 refs/ 路径泄漏')
  }
  if (singleFileBytes > MAX_SINGLE_FILE_BYTES) {
    throw new Error(
      `单文件产物体积超限: ${singleFileBytes} bytes > ${MAX_SINGLE_FILE_BYTES} bytes`,
    )
  }
  if (!singleHtml.includes(REQUIRED_SINGLE_FILE_MARKER)) {
    throw new Error(`单文件产物缺少必需声明: ${REQUIRED_SINGLE_FILE_MARKER}`)
  }

  const distRoot = path.resolve(distDir)
  const indexHtml = await readFile(path.join(distRoot, 'index.html'), 'utf8')
  if (REFS_LEAK_PATTERN.test(indexHtml)) {
    throw new Error('在线构建 index.html 包含禁止的 refs/ 路径泄漏')
  }
  if (ROOT_ABS_ASSETS_PATTERN.test(indexHtml)) {
    throw new Error('在线构建 index.html 包含禁止的根绝对路径 /assets/（请使用相对路径 ./assets/）')
  }
  const assetRefs = collectInitialAssetRefs(indexHtml)

  let onlineInitialBytes = 0
  const seenAssets = new Set()
  for (const ref of assetRefs) {
    const assetPath = resolveDistAssetPath(distRoot, ref)
    if (!assetPath || seenAssets.has(assetPath)) continue
    seenAssets.add(assetPath)
    const assetBuffer = await readFile(assetPath)
    if (REFS_LEAK_PATTERN.test(assetBuffer.toString('utf8'))) {
      throw new Error(`在线构建资产包含禁止的 refs/ 路径泄漏: ${ref}`)
    }
    onlineInitialBytes += assetBuffer.byteLength
  }

  if (onlineInitialBytes > MAX_ONLINE_INITIAL_BYTES) {
    throw new Error(
      `在线版首屏 JS/CSS 体积超限: ${onlineInitialBytes} bytes > ${MAX_ONLINE_INITIAL_BYTES} bytes`,
    )
  }

  return { singleFileBytes, onlineInitialBytes }
}

const isDirectRun =
  process.argv[1] !== undefined &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url

if (isDirectRun) {
  const distDir = path.resolve('dist')
  const singleFilePath = path.resolve('release', '漫游青城.html')

  verifyBuildArtifacts({ distDir, singleFilePath })
    .then(({ singleFileBytes, onlineInitialBytes }) => {
      console.log(
        `[verify:build] 通过 | 单文件: ${singleFileBytes} bytes (<= ${MAX_SINGLE_FILE_BYTES}) | 在线首屏 JS/CSS: ${onlineInitialBytes} bytes (<= ${MAX_ONLINE_INITIAL_BYTES})`,
      )
    })
    .catch((error) => {
      const message = error instanceof Error ? error.message : String(error)
      console.error(`[verify:build] 失败: ${message}`)
      process.exitCode = 1
    })
}
