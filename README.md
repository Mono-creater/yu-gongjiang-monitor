# 驭弓匠生命监测平台

面向城轨受电弓与碳滑板的在线监测平台。采集 PLC 寄存器数据，完成链路质量判定、趋势预警、告警分级与运维工单闭环，并支持车载黑盒子的图片/短视频回传。

平台面向车地链路带宽窄、连接不稳定的场景，用单次事务小报文完成遥测上报，同时保证数据可追溯、告警可解释。

## 功能

| 模块 | 说明 |
|---|---|
| 数据上报 | 主包加异常子包的双包结构，寄存器映射与状态字位域解析，定点编码与钳位 |
| 链路质量 | 回绕感知的序号连续性判定、丢包率估计、数据质量码、断线退避重连、写入回读校验 |
| 趋势预警 | 中值滤波加 EWMA，阈值通道与变化率通道共用滤波序列，统计窗口与轮询周期解耦，冷启动保护 |
| 运维闭环 | 分级告警、工单状态机、健康指数、剩余寿命估计、KPI 统计 |
| 自适应上报 | 正常周期与缓变预判周期切换，丢包率置信区间估计 |
| 图传 | 黑盒子经 HTTP multipart 上传图片与短视频，落盘加索引，前端增量轮询 |
| 控制 | 双环 PID，安全整定策略，速度自适应目标 |
| 权限 | 可选登录，角色区分读写，HttpOnly 签名令牌，写接口令牌校验与限流 |

## 快速开始

```bash
npm install
```

Windows 下可直接双击启动脚本：

| 脚本 | 用途 |
|---|---|
| `启动平台1.0.bat` | 启动平台，含环境自检 |
| `启动全部.bat` | 一键启动 MySQL 检查、PLC 模拟器、平台、图传缓存与告警切片 |
| `启动PLC模拟器.bat` | 单独启动 Modbus TCP 从站模拟器 |
| `论文数值复现验证.bat` | 运行单元测试与数值复现脚本 |
| `网桥链路自检.bat` | 检查无线网桥下 Modbus 与相机链路是否打通 |

Linux 或 macOS 下：

```bash
npm run plc-sim      # 先启动 PLC 模拟器
npm start            # 再启动平台
```

启动顺序有要求：PLC 模拟器要先于平台起来。平台启动时若连不上 `127.0.0.1:1502`，会进入 simulation 模式且不会自动恢复，需要重启平台。

默认监听 `http://localhost:3000`，端口由 `.env` 的 `PORT` 控制。未配置 `DATABASE_URL` 时使用内存模式，演示数据和告警功能照常可用。

服务健康状态可从 `GET /api/health` 查看，包含运行模式、PLC 连接与重连倒计时、数据库、链路质量和内存占用。

## 页面

| 路由 | 页面 |
|---|---|
| `/monitor_line` | 线路监控，1 到 13 号线切换，实时告警与受电弓状态表 |
| `/monitor_global` | 全局监测，统计卡、实时告警、趋势与类型分布 |
| `/monitor_car` | 环境参数，三路传感器、受电弓姿态、双环 PID 整定 |
| `/fault_overview` | 故障总览，检索、批量删除、单条导出 |
| `/ops_center` | 运维中心，链路质量、EWMA 标定、自适应周期、剩余寿命、工单流转 |
| `/box_alarm_monitor` | 黑盒告警，图片与视频预览 |
| `/moterline_pantograph` | 受电弓详情，告警构成与故障预警 |
| `/pantograph-warning` | 告警详情，运行上下文与区站路线 |

演示缓变工况可调用 `POST /api/simulation/inject {"sig":"temperature"}`，注入约 8.9 ℃/min 的线性缓变，观察变化率通道在温度远低于阈值时提前告警。

## 目录结构

```
.
├── server.js                服务入口，Express + Socket.IO
├── index.html
├── package.json
│
├── 判据引擎/                纯函数算法模块
│   ├── standards.js         标准公式、分级阈值、KPI
│   ├── ewma-trend.js        EWMA 趋势检测与解析控制限
│   ├── alarm-engine.js      告警引擎，滤波、分级、抑制、留痕
│   ├── link-monitor.js      链路质量与数据质量码
│   ├── health-index.js      健康指数
│   ├── rul-predictor.js     退化速率与剩余寿命
│   ├── adaptive-period.js   自适应变周期与带宽核算
│   └── maintenance.js       工单状态机与检修建议
│
├── 控制与PLC/               控制回路与 PLC 侧协议
│   ├── control-engine.js      双环 PID
│   ├── control-engine-v2.js   安全整定与预设
│   ├── plc-packet.js          Modbus 寄存器编解码
│   └── plc-simulator.js       Modbus TCP 从站模拟器
│
├── 服务与路由/              接口、认证与安全
│   ├── upgrade-routes.js     v2 接口
│   ├── v3-routes.js          v3 接口
│   ├── auth.js               登录与令牌
│   ├── users.js              用户存储
│   ├── security.js           令牌、限流、审计、上传白名单
│   └── clock-guard.js        时钟校时与偏差统计
│
├── 数据与采集/              采集链路与持久化
│   ├── pipeline.js           采集主链路，串联判据、链路、工单、RUL
│   ├── runtime-store.js      运行态快照持久化
│   ├── sim-source.js         模拟数据源
│   ├── demo-warnings.js      演示告警种子
│   └── pantograph-archive.js 一弓一档受电弓档案
│
├── src/                     前端，Vue 3 + Element Plus + ECharts
├── plc-program/             汇川 Easy320 PLC 程序与变量表
├── prisma/                  数据库 Schema
├── tests/                   测试
├── tools/                   数值复现与验证脚本，含论文数据归档
└── public/                  静态资源
```

## 测试

```bash
npm test           # 单元测试
npm run verify     # 数值复现验证
npm run test:all   # 全量测试，浏览器 E2E 缺失时自动跳过
```

## 技术栈

- 后端：Node.js 20.19+ 或 22.12+、Express、Socket.IO、modbus-serial、Prisma
- 前端：Vue 3、Vite、Element Plus、ECharts、DataV
- 协议：Modbus TCP，FC03 读、FC16 写
- 硬件：汇川 Easy320 PLC，GL10-4AD 三路 4 到 20 mA 变送器

## 说明

健康指数是多指标加权的代理指标，投运前需按线路实测数据标定。变化率阈值不能脱离传感器噪声水平单独设定，投运前需校核判据可分辨性。告警详情页的预计位置由公里标做工程近似，界面已标注为预计值。

仅供学习与研究使用。
