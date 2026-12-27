/* 把 js/config.js 导出为纯 JSON，供 Python 生成 Excel / 报告时读取 */
const fs = require('fs');
const path = require('path');
const CONFIG = require(path.join(__dirname, '..', 'js', 'config.js'));

const out = path.join(__dirname, '..', 'balance', 'config.json');
fs.writeFileSync(out, JSON.stringify(CONFIG, null, 2), 'utf8');
console.log('config.json exported →', out);
console.log('balanceTag:', CONFIG.meta.balanceTag, '| weapons:', CONFIG.weapons.length, '| passives:', CONFIG.passives.length, '| waves:', CONFIG.waves.length);
