import assert from'node:assert/strict';import{mkdirSync,writeFileSync}from'node:fs';import{pathToFileURL}from'node:url';
const{chromium}=await import(process.argv[2]?pathToFileURL(process.argv[2]).href:'playwright');
const out='../../artifacts/luna-migration-20261106/ui';mkdirSync(out,{recursive:true});
const browser=await chromium.launch({channel:'msedge',headless:true});const checks=[],errors=[];let externalRequests=0;
try{for(const theme of['light','dark'])for(const lang of['zh-CN','en']){
  const page=await browser.newPage({viewport:{width:390,height:500}});page.on('pageerror',e=>errors.push(e.message));await page.route(/^https?:\/\/(?!127\.0\.0\.1:1420)/,r=>{externalRequests++;return r.abort()});
  await page.goto(`http://127.0.0.1:1420/test/model-migration-harness.html?theme=${theme}&lang=${lang}`);
  const notice=page.getByRole('status');await notice.waitFor();assert((await notice.textContent()).includes('DeepSeek'));
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  const rect=await notice.boundingBox();assert(rect.width<390&&rect.height<210);
  await page.screenshot({path:`${out}/${theme}-${lang}-390.png`});
  await page.keyboard.press('Tab');assert.equal(await page.locator('button:focus').count(),1);await page.keyboard.press('Enter');await notice.waitFor({state:'detached'});
  checks.push(`${theme}/${lang}: readable 390px notice, no overflow, keyboard acknowledgement`);await page.close();
}}finally{await browser.close()}
assert.deepEqual(errors,[]);assert.equal(externalRequests,0);writeFileSync(`${out}/result.json`,JSON.stringify({passed:true,checks,errors,externalRequests,fixtureOnly:true},null,2));console.log(JSON.stringify({passed:true,checks,externalRequests}));
