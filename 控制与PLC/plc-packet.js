// ============================================================
// PLC 报文协议模块（汇川 Easy320 ⇄ 平台，Modbus TCP）
//
// 寄存器映射（协议原地址，modbus-serial 不做 40001 偏移）：
//   2001-2003    主包：温度/压力/湿度 10 次均值（×10 有符号 / ×10 / ×10）
//   2004         状态字：bit0/1/2 = 温/压/湿异常
//                        bit5 = 压力通道正常（4AD CH0 原始码落在有效区间）
//                        bit6 = 扩展协议标志（新固件恒置 0x40）
//                        bit7 = 异常子包有效
//   2005         主包序号（uint16，65535→1 回绕，0 = 旧固件）
//   2011         子包序号（= 异常时主包序号）
//   2012         异常位图（bit0-2 同状态字）
//   2013-2015    异常值（温度/压力/湿度，仅对应位有效）
//   2021         接触力环输出 = 气囊压力设定（×10 kPa）     W (FC16)
//   2022         姿态环输出   = 弓头高度设定（mm）          W (FC16)
//
// 段说明：Easy320 属汇川 Easy 系列，D 区从 D0 起编址，不存在 D2001。
//   参考程序 plc-program/Easy320_main.st 使用 D2001-D2022，
//   平台 .env 的 PLC_REG_* 必须落在同一段，否则读回全 0 或数据错位。
// 注：压力一律 ×10（0.1kPa 精度）。原 ×100 在高压异常 1000kPa 时
//     100000 > uint16 上限 65535，会触发 Modbus 异常码 4；×10 后
//     10000 安全落入 uint16，且编码时钳位保证不越界。
//
// 纯函数模块，server.js 与 plc-simulator.js 共用（单一阈值来源）。
// ============================================================

// 异常阈值（与平台 analyzeFault 共用，避免两处漂移）
// pressLow 语义：压力正常带下限。气路泄压后读数在 0 附近（含小幅负值零点容差），
//   [-100, 0] 全判正常；低于该值才是通道异常（断线/未供电/反接），不是气路失压。
// 与 standards.js 的 PRESSURE_NORMAL_MIN 必须同值（同一环境变量驱动）。
const PRESSURE_NORMAL_MIN = Number.isFinite(Number(process.env.PRESSURE_NORMAL_MIN))
    ? Number(process.env.PRESSURE_NORMAL_MIN)
    : -100;

const THRESHOLDS = {
    tempHigh: 80,    // °C  高温预警
    tempLow: -10,    // °C  低温预警
    pressHigh: 1000, // kPa 高压报警
    pressLow: PRESSURE_NORMAL_MIN,  // kPa 压力正常带下限（默认 -100）
    humidHigh: 85    // %   高湿预警
};

// 状态字位定义
const STATUS_BITS = {
    tempAnomaly: 1 << 0,
    pressAnomaly: 1 << 1,
    humidAnomaly: 1 << 2,
    pressChannelOk: 1 << 5, // 压力通道正常：4AD CH0 原始码在有效区间
    extended: 1 << 6,   // 扩展协议标志：新固件恒置
    subValid: 1 << 7    // 子包有效：当前周期存在异常
};

// 16 位补码 → 有符号数
function toSigned16(raw) {
    return raw > 32767 ? raw - 65536 : raw;
}

// 定点数还原：温度 ×10（有符号）、压力 ×10（有符号）、湿度 ×10
// 压力必须按 16 位补码还原：气路泄压后读数可能为小幅负值（零点容差），
// 旧实现直接 raw/10 会把 -0.7 kPa 的 65529 解成 6552.9 kPa，误触发高压 critical。
function decodeTemperature(raw) { return toSigned16(raw) / 10; }
function decodePressure(raw) { return toSigned16(raw) / 10; }
function decodeHumidity(raw) { return raw / 10; }

// 定点数编码（模拟器/PLC 侧写寄存器用）
function encodeTemperature(val) {
    const scaled = Math.round(val * 10);
    return scaled < 0 ? scaled + 65536 : scaled;
}
function encodePressure(val) {
    // 按有符号 16 位编码：允许负值（气路泄压后的零点容差），越界钳位防溢出
    const scaled = Math.max(-32768, Math.min(32767, Math.round(val * 10)));
    return scaled < 0 ? scaled + 65536 : scaled;
}
// 湿度同样钳位：异常注入（>6553.5%）不应写出越界寄存器值
function encodeHumidity(val) {
    return Math.min(65535, Math.max(0, Math.round(val * 10)));
}

/**
 * 解析主包（readHoldingRegisters(2001, 5) 返回的 data 数组）
 * @param {number[]} regs 长度 5 的寄存器数组
 * @returns {{temperature:number, pressure:number, humidity:number,
 *            status:number, seq:number, extended:boolean, subValid:boolean,
 *            pressureChannelOk:boolean, anomalyBitmap:number}}
 */
function parseMainPacket(regs) {
    const status = regs[3] || 0;
    const seq = regs[4] || 0;
    return {
        temperature: decodeTemperature(regs[0] || 0),
        pressure: decodePressure(regs[1] || 0),
        humidity: decodeHumidity(regs[2] || 0),
        status,
        seq,
        // 扩展协议判定：bit6 置位，或序号非 0（旧固件 2004/2005 读到全 0）
        extended: (status & STATUS_BITS.extended) !== 0 || seq !== 0,
        subValid: (status & STATUS_BITS.subValid) !== 0,
        // 压力通道：新固件 bit5=1 为正常。旧固件 status 恒 0，此字段恒 false ——
        // 但旧固件走的是另一条解析分支，不消费本字段，因此不会误报。
        pressureChannelOk: (status & STATUS_BITS.pressChannelOk) !== 0,
        anomalyBitmap: status & 0x07 // bit0-2 异常位
    };
}

/**
 * 解析异常子包（readHoldingRegisters(2011, 5) 返回的 data 数组）
 * @param {number[]} regs 长度 5 的寄存器数组
 * @returns {{subSeq:number, bitmap:number,
 *            values:{temperature:number, pressure:number, humidity:number}}}
 */
function parseSubPacket(regs) {
    return {
        subSeq: regs[0] || 0,
        bitmap: (regs[1] || 0) & 0x07,
        values: {
            temperature: decodeTemperature(regs[2] || 0),
            pressure: decodePressure(regs[3] || 0),
            humidity: decodeHumidity(regs[4] || 0)
        }
    };
}

/**
 * 由异常位图 + 子包异常值生成异常列表。
 * 输出与 analyzeFault() 同形 {type, level, value, detail}，
 * 可直接喂给 handleAlarm()。
 * @param {number} bitmap 异常位图（bit0/1/2）
 * @param {{temperature:number, pressure:number, humidity:number}} values 子包数值
 */
function anomaliesFromBitmap(bitmap, values) {
    const anomalies = [];
    if (bitmap & STATUS_BITS.tempAnomaly) {
        const v = values.temperature;
        const high = v > THRESHOLDS.tempHigh;
        anomalies.push({
            type: high ? '高温预警' : '低温预警',
            level: 'warning',
            value: v,
            detail: high
                ? `[PLC判定] 均值温度 ${v}°C > ${THRESHOLDS.tempHigh}°C`
                : `[PLC判定] 均值温度 ${v}°C < ${THRESHOLDS.tempLow}°C`
        });
    }
    if (bitmap & STATUS_BITS.pressAnomaly) {
        const v = values.pressure;
        const high = v > THRESHOLDS.pressHigh;
        anomalies.push({
            type: high ? '高压报警' : '低压报警',
            level: 'error',
            value: v,
            detail: high
                ? `[PLC判定] 均值压力 ${v}kPa > ${THRESHOLDS.pressHigh}kPa`
                : `[PLC判定] 均值压力 ${v}kPa < ${THRESHOLDS.pressLow}kPa（正常带下限，超出即判压力通道异常）`
        });
    }
    if (bitmap & STATUS_BITS.humidAnomaly) {
        const v = values.humidity;
        anomalies.push({
            type: '高湿预警',
            level: 'warning',
            value: v,
            detail: `[PLC判定] 均值湿度 ${v}% > ${THRESHOLDS.humidHigh}%`
        });
    }
    return anomalies;
}

/**
 * 压力通道监视器（D2004 bit5）：把"通道断线"这一**电平状态量**转成可上报的**事件**。
 *
 * 为什么必须消费 bit5
 * ----------
 * 通道坏掉时 D136 落在 4AD 有效区间之外，PLC 侧把该样本挡在均值窗口外，压力按 0 kPa
 * 继续组包。平台读到的是一个**正常的 0** —— 与"降弓后气路泄压到位"完全同形，
 * 阈值判据（含 EWMA 阈值通道与变化率通道）都不可能报警。若不消费 bit5，
 * 变送器断线/未供电/反接这类硬件故障会被静默吞掉，界面上永远显示"压力正常"。
 *
 * 为什么用状态机而不是电平透传
 * ----------
 * bit5 是电平量，2 s 轮询下会持续为 0。电平直传会让 handleAlarm 每 10 s 落一条记录，
 * 8 h 长测可刷出近 3000 条重复告警，把真正的设备告警淹没。
 * 因此：连续 confirmN 个包才确认为"异常"；确认后仅当通道连续正常 okHoldMs 才算恢复，
 * 恢复之后才允许再次上报。一次断线 → 恰好一条告警。
 *
 * @param {{confirmN?:number, okHoldMs?:number}} [opts]
 *   confirmN  连续多少个异常包才确认（默认 3；2 s 轮询约 6 s）
 *   okHoldMs  连续正常多久才算恢复（默认 60000 ms，抑制接插件抖动引起的反复）
 */
function createPressureChannelMonitor(opts = {}) {
    const confirmN = Math.max(1, Math.floor(Number(opts.confirmN) || 3));
    const okHoldMs = Math.max(0, opts.okHoldMs === undefined ? 60000 : Number(opts.okHoldMs));
    let state = 'unknown';  // unknown | ok | bad
    let badCount = 0;       // 连续异常包数
    let okSince = 0;        // 恢复候选取样起点

    return {
        /**
         * @param {{pressureChannelOk:boolean, pressure:number}} packet
         * @param {number} [now] 注入时钟（ms），便于测试
         * @returns {null|{type:string, level:string, value:number, detail:string}}
         *          仅"由正常首次确认异常"这一拍返回故障对象，其余时刻返回 null
         */
        onPacket(packet, now) {
            const t = now === undefined ? Date.now() : Number(now);
            if (!packet || packet.pressureChannelOk !== true) {
                okSince = 0;
                badCount += 1;
                if (state === 'bad' || badCount < confirmN) return null;
                state = 'bad';
                const v = Number(packet && packet.pressure) || 0;
                return {
                    type: '压力通道异常',
                    level: 'error',
                    value: v,
                    detail: `[PLC判定] 状态字 D2004 bit5=0：4AD CH0 原始码超出有效区间`
                        + `（连续 ${badCount} 个包），疑为通道断线/变送器未供电/接线反接；`
                        + `PLC 已按 ${v} kPa 继续上报，该读数不代表气路实际压力`
                };
            }
            badCount = 0;
            if (state !== 'bad') { state = 'ok'; return null; }
            if (!okSince) { okSince = t; return null; }
            if (t - okSince >= okHoldMs) { state = 'ok'; okSince = 0; }
            return null;
        },
        /** 当前内部状态（调试与测试用） */
        snapshot() {
            return { state, badCount, okSince };
        }
    };
}

module.exports = {
    THRESHOLDS,
    STATUS_BITS,
    parseMainPacket,
    parseSubPacket,
    anomaliesFromBitmap,
    createPressureChannelMonitor,
    // 编解码函数供 plc-simulator.js 复用与测试
    encodeTemperature,
    encodePressure,
    encodeHumidity,
    decodeTemperature,
    decodePressure,
    decodeHumidity,
    toSigned16
};
