import axios from 'axios'
import { ElMessage } from 'element-plus'

// 统一的 axios 实例：走同源 + Vite 代理，避免硬编码 localhost:3000
const api = axios.create({
  baseURL: '/',
  timeout: 15000,
})

// 公共只读模式：未登录访客触发写接口（后端 401 AUTH_REQUIRED）时，给出友好提示（8s 节流）
let lastReadonlyTip = 0
api.interceptors.response.use(
  (resp) => resp,
  (error) => {
    const data = error?.response?.data
    if (error?.response?.status === 401 && data && data.code === 'AUTH_REQUIRED') {
      const now = Date.now()
      if (now - lastReadonlyTip > 8000) {
        lastReadonlyTip = now
        ElMessage.info('公共只读模式：浏览无需登录，写操作请先登录')
      }
    }
    return Promise.reject(error)
  },
)

export default api
