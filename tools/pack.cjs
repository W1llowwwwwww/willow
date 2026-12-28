// 从可编辑目录生成单文件网页。脚本保持原有加载顺序。
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname,'..');
const read = file => fs.readFileSync(path.join(root,file.split('?')[0]),'utf8');
const out = path.resolve(process.argv[2] || path.join(root,'dist'));
if (out === root) throw new Error('请指定独立发布目录');
const page = read('index.html')
  .replace(/<link rel="stylesheet" href="([^"]+)">/g, (_,f)=>'<style>\n'+read(f)+'\n</style>')
  .replace(/<script src="(js\/[^"]+)"><\/script>/g, (_,f)=>'<script>\n'+read(f).replace(/<\/script/gi,'<\\/script')+'\n</script>');
if(/<script src=|<link rel="stylesheet"/.test(page)) throw new Error('仍有外部脚本或样式');
fs.mkdirSync(out,{recursive:true});
fs.writeFileSync(path.join(out,'index.html'),page,'utf8');
console.log('Furnace: '+path.join(out,'index.html'));
