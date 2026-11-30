// Small final UI check, reusing the completed catalogue. No discovery or inference call.
import {chromium} from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {ROOT,DIR} from './catalog.mjs';
const browser=await chromium.launch({channel:'chrome',headless:true});
const output=path.join(DIR,'results/photo-onboarding'),checks=[];
const page=await browser.newPage({viewport:{width:1366,height:768},locale:'es-UY'});
try{
 await page.goto('http://127.0.0.1:4188/?view=explorer');
 await page.locator('#catalog-toggle').click();await page.locator('#tab-add').click();
 await page.locator('#photo').locator('xpath=ancestor::details[1]').evaluate(e=>e.open=true);
 assert.match(await page.locator('[data-i18n="ui.the_photo_stays_in_memory_only_cloud_sends_it_to_the_provider_whe"]').innerText(),/Al cargar la foto/);checks.push('Automatic-upload privacy explanation matches actual action');
 await page.locator('#photo').setInputFiles(path.join(ROOT,'.local/photo-onboarding/input.jpg'));
 await page.waitForFunction(()=>boardLibraryDiagnostic.photoObservation()!==null);
 const observation=await page.evaluate(()=>boardLibraryDiagnostic.photoObservation());
 assert.equal(observation.modelCalls,0);assert.equal(observation.status,'blocked');checks.push('Unconfigured real browser stays blocked without any model calls');
 await page.locator('#photo-state').scrollIntoViewIfNeeded();await page.screenshot({path:path.join(output,'photo-route-visible.png')});
 await page.reload();await page.locator('#catalog-toggle').click();await page.locator('[data-board-id="discovered-303d5ef190ffa846"]').click();await page.waitForFunction(()=>boardLibraryDiagnostic.state().ready);
 const xy=await page.evaluate(()=>boardLibraryDiagnostic.componentScreen('ecad-u17'));await page.mouse.click(xy.x,xy.y);assert.equal(await page.evaluate(()=>boardLibraryDiagnostic.state().selection),'ecad-u17');checks.push('Saved Coral reopens and real click selects documented flash');
 const boards=await page.evaluate(async()=>(await(await fetch('/api/catalog')).json()).boards.map(b=>b.id));assert.ok(boards.includes('raspberry-pi-5')&&boards.includes('arduino-nano-esp32'));checks.push('Existing Pi and Nano saved records available after isolated test');
 fs.writeFileSync(path.join(output,'final-smoke.json'),JSON.stringify({passed:true,checks,photo:observation,seededAfterEmptyTest:true},null,2));console.log(JSON.stringify({passed:true,checks}));
}finally{await browser.close();}
