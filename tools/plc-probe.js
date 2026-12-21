#!/usr/bin/env node
/**
 * tools/plc-probe.js —— 台架巡检：连 PLC 读关键寄存器，不落库、不改任何值
 *
 * 用途：实测前后确认 PLC 在线、压力通道是否有信号、程序版本、标定值。
 *
 * 用法：
 *   node tools/plc-probe.js                  读一轮快照
 *   node tools/plc-probe.js --watch 30       连续采样 30 秒（1 Hz）
 *   node tools/plc-probe.js --host 192.168.1.99 --unit 1
 *
 * 判据（口径 B：0 V = 0 kPa，无带电零位；详见 10_压力实测/实测执行卡.md）：
 *   压力通道正常 → D136 在 -100~+100（本机 ≈ -65，属 4AD 零点误差）；D2004 bit5 = 1
 *   D136 ≈ ±10000 → 模块被设成 ±10 V（0 V 落在中点）
 *   D2004 bit5 = 0 → v8 判为越界（M43）或冻结（M44）
 *   注意：0 V 既表示 0 kPa，"断线"与"泄压到位"读数同形，本探针无法区分
 */

'use strict';

const fs = require('fs');
const path = require('path');

function loadEnv() {
    const p = path.join(__dirname, '..', '.env');
    if (!fs.existsSync(p)) return;
    for (const line of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
        const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
        if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
}

loadEnv();

const argv = process.argv.slice(2);
const argOf = (name, def) => {
    const i = argv.indexOf('--' + name);
    return i >= 0 && argv[i + 1] ? argv[i + 1] : def;
};

const HOST = argOf('host', process.env.PLC_HOST || '192.168.1.99');
const PORT = Number(argOf('port', process.env.PLC_PORT || 502));
const UNIT = Number(argOf('unit', process.env.PLC_UNIT_ID || 1));
const WATCH = Number(argOf('watch', 0));

const s16 = (v) => (v > 32767 ? v - 65536 : v);

const BLOCKS = [
    { name: 'D136 压力原始码', addr: 136, len: 1, note: '零点应 -100~+100（口径 B）' },
    { name: 'D501/D502 湿度/温度', addr: 501, len: 2, note: '×0.1' },
    { name: 'D503 零点码', addr: 503, len: 1, note: 'v8 自动取零会改写（≈ -65）' },
    { name: 'D504 满量程码', addr: 504, len: 1, note: '= D503+20000（≈ 19935）' },
    { name: 'D505 取零时原始码', addr: 505, len: 1, note: '0 = 自动取零没执行' },
    { name: 'D520-D523 显示区', addr: 520, len: 4, note: '压力/温度/湿度/未钳位' },
    { name: 'D2001-D2005 主包', addr: 2001, len: 5, note: '温/压/湿/状态/序号' },
];

async function main() {
    const ModbusRTU = require('modbus-serial');
    const c = new ModbusRTU();
    c.setTimeout(2500);
    await c.connectTCP(HOST, { port: PORT });
    c.setID(UNIT);

    if (WATCH > 0) {
        console.log(`连续采样 ${WATCH}s @ ${HOST}:${PORT} unit=${UNIT}\n`);
        console.log('   t/s    D136    D2002   D2004   D2005');
        const t0 = Date.now();
        while ((Date.now() - t0) / 1000 < WATCH) {
            const a = await c.readHoldingRegisters(136, 1);
            const b = await c.readHoldingRegisters(2002, 1);
            const d = await c.readHoldingRegisters(2004, 2);
            console.log(
                `  ${((Date.now() - t0) / 1000).toFixed(1).padStart(5)}  ` +
                `${String(s16(a.data[0])).padStart(6)}  ` +
                `${String(s16(b.data[0])).padStart(6)}  ` +
                `0x${d.data[0].toString(16).padStart(2, '0')}   ` +
                `${String(d.data[1]).padStart(5)}`
            );
            await new Promise((r) => setTimeout(r, 1000));
        }
        c.close(() => process.exit(0));
        return;
    }

    console.log(`PLC ${HOST}:${PORT} unit=${UNIT}\n`);
    const got = {};
    for (const blk of BLOCKS) {
        try {
            const r = await c.readHoldingRegisters(blk.addr, blk.len);
            got[blk.name] = r.data;
            const signed = r.data.map(s16);
            console.log(
                `${blk.name.padEnd(22)} @${String(blk.addr).padStart(4)}  ` +
                `[${signed.join(', ')}]   ${blk.note}`
            );
        } catch (e) {
            console.log(`${blk.name.padEnd(22)} @${String(blk.addr).padStart(4)}  读取失败：${e.message}`);
        }
    }

    const raw136 = (got['D136 压力原始码'] || [])[0];
    const d136 = raw136 === undefined ? undefined : s16(raw136);
    const st = (got['D2001-D2005 主包'] || [])[3];
    console.log('\n—— 判定 ——');
    if (d136 === undefined) {
        console.log('压力：读取失败，检查 PLC 是否在运行');
    } else if (d136 >= -100 && d136 <= 100) {
        console.log(`压力通道：正常（D136=${d136}，0V 基零压 + 模块零点误差）`);
    } else if (d136 >= 9000 && d136 <= 11000) {
        console.log(`压力通道：读数在中点（D136=${d136}）→ 模块可能被设成 ±10V，改回 0~5V`);
    } else if (d136 >= -500 && d136 <= 20200) {
        console.log(`压力通道：在量程内但偏离零压（D136=${d136}），若气路确实无压则查零点漂移`);
    } else {
        console.log(`压力通道：越界（D136=${d136}）→ 查 24V 供电、CH0 接线、模块量程档`);
    }
    if (st !== undefined) {
        const ok = (st & 0x20) !== 0;
        console.log(`D2004=0x${st.toString(16).padStart(2, '0')}  bit5(通道可信)=${ok ? 1 : 0}  bit6(数据有效)=${(st & 0x40) ? 1 : 0}`);
        if (!ok && d136 !== undefined && d136 >= -100 && d136 <= 100) {
            console.log('  ⚠ D136 在零压带内却 bit5=0：疑似仍在跑 v7 及更早的判据（D136>=300），'
                + '该判据在 0V 基变送器零压时恒误判 → 下装 Bench_Main_v8');
        }
    }

    c.close(() => process.exit(0));
}

main().catch((e) => {
    console.error('连接失败：', e.message);
    console.error(`检查：PLC 是否上电、网线是否插好、${HOST} 是否为当前地址`);
    process.exit(1);
});
