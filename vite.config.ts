import { existsSync, renameSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig, type Plugin } from 'vite'
import { viteSingleFile } from 'vite-plugin-singlefile'

const SINGLE_OUT_DIR = 'release'
const SINGLE_FILE_NAME = '漫游青城.html'

/**
 * 在单文件构建结束后将默认 index.html 重命名为 漫游青城.html。
 */
function renameSingleFilePlugin(): Plugin {
  return {
    name: 'nsu-rename-single-file',
    apply: 'build',
    closeBundle() {
      const from = resolve(SINGLE_OUT_DIR, 'index.html')
      const to = resolve(SINGLE_OUT_DIR, SINGLE_FILE_NAME)
      if (existsSync(from)) {
        renameSync(from, to)
      }
    },
  }
}

export default defineConfig(() => {
  const isSingle = process.env.BUILD_MODE === 'single'

  if (isSingle) {
    return {
      plugins: [viteSingleFile(), renameSingleFilePlugin()],
      build: {
        outDir: SINGLE_OUT_DIR,
        emptyOutDir: true,
        assetsInlineLimit: 10_000_000,
      },
    }
  }

  return {
    base: './',
    build: {
      outDir: 'dist',
      emptyOutDir: true,
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (/node_modules[\\/]three[\\/]/.test(id)) {
              return 'three'
            }
          },
        },
      },
    },
  }
})
