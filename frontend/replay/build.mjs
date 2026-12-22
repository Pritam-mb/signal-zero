import {build} from 'vite';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
const result=await build({configFile:false,publicDir:false,define:{'process.env.NODE_ENV':'"production"'},build:{lib:{entry:'src/Replay.tsx',formats:['iife'],name:'SignalZeroReplay'},write:false,minify:'esbuild'}});
const js=(Array.isArray(result)?result[0]:result).output.find(o=>o.type==='chunk').code;
const css=await readFile('src/index.css','utf8');
const data=JSON.stringify(JSON.parse(await readFile('replay/archives.json','utf8'))).replaceAll('<','\\u003c');
const html=`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'"><title>SIGNAL ZERO / Incident replay</title><style>${css}</style></head><body><div id="root"></div><script type="application/json" id="archive-data">${data}</script><script>${js.replace(/<\/script/gi,'<\\/script')}</script></body></html>`;
await mkdir('public',{recursive:true});
await writeFile('public/replay.html',html);

