// Focused follow-up: acquire CDP before the measurement window. Two earlier
// 390px samples expired during setup and therefore have no usable FPS value.
import {chromium} from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {ROOT,DIR} from './catalog.mjs';
const out=path.join(ROOT,'.local/nano-education'),base='81971da8a2fb0b4ccacbbe7549f3d6fb59b1eac3',report={scope:'Same local Chrome/hardware, 390 × 844, DPR 2, touch input. Follow-up for invalid timing samples; not a physical phone.',runs:[]};
const browser=await chromium.launch({channel:'chrome',headless:true});
try{for(const mode of ['before','after']){
 const context=await browser.newContext({viewport:{width:390,height:844},deviceScaleFactor:2,isMobile:true,hasTouch:true,locale:'es-UY'}),page=await context.newPage(),cdp=await context.newCDPSession(page);
 if(mode==='before'){
  await page.route('**/app.js',r=>r.fulfill({contentType:'text/javascript',body:fs.readFileSync(path.join(out,'before-app.js'))}));
  for(const f of ['index.html','experience.css'])await page.route(f==='index.html'?'http://127.0.0.1:4186/?view=explorer':'**/'+f,r=>r.fulfill({contentType:f.endsWith('html')?'text/html':'text/css',body:execFileSync('git',['show',base+':experiments/board-library/'+f],{cwd:ROOT,encoding:'utf8'})}));
 }
 await page.goto('http://127.0.0.1:4186/?view=explorer');
 for(const id of ['arduino-nano-esp32','raspberry-pi-5']){
  await page.locator('#catalog-toggle').click();await page.locator(`[data-board-id="${id}"]`).click();await page.waitForFunction(id=>boardLibraryDiagnostic.state().ready&&boardLibraryDiagnostic.state().id===id,id);await page.waitForTimeout(600);
  await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:280,y:580}]});
  await page.evaluate(()=>boardLibraryDiagnostic.measureFrames(5000));const started=performance.now();
  for(let i=1;i<=32;i++){await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:280-i*1.1,y:580+Math.sin(i/8)*14}]});await page.waitForTimeout(35);}
  await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await page.waitForTimeout(350);
  const samples=await page.evaluate(()=>boardLibraryDiagnostic.frames()),elapsedMs=performance.now()-started,valid=samples.length>20&&samples.at(-1).at-samples[0].at>800;
  const row={mode,id,elapsedMs,valid,samples,fps:valid?(samples.length-1)*1000/(samples.at(-1).at-samples[0].at):null};report.runs.push(row);console.log(JSON.stringify({mode,id,elapsedMs,valid,fps:row.fps}));
 }
 await context.close();
}}finally{await browser.close();fs.writeFileSync(path.join(DIR,'results/nano-education/mobile-timing.json'),JSON.stringify(report,null,2)+'\n');}
if(report.runs.some(r=>!r.valid))process.exitCode=1;
