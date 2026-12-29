import './style.css'

/**
 * 入口占位：M1 后续任务接入场景引擎、地形与相机控制器。
 */
const canvas = document.querySelector<HTMLCanvasElement>('#scene')
if (!canvas) {
  throw new Error('未找到 #scene 画布元素')
}

canvas.dataset.ready = 'skeleton'
