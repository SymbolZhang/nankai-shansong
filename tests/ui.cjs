// Run with Playwright and Edge installed. HTTP is fulfilled in memory. No external server.
const {chromium}=require('playwright');
const {readFileSync,mkdirSync}=require('node:fs');
const assert=require('node:assert/strict');
const path=require('node:path');
const root=path.join(__dirname,'..');
const build=path.join(root,'.build');
mkdirSync(build,{recursive:true});
const source=readFileSync(path.join(root,'南开闪送.html'));
const errors=[];
(async()=>{
  const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL||'msedge',headless:true});
  try{
    const page=await browser.newPage({viewport:{width:1586,height:992},deviceScaleFactor:1,locale:"zh-CN"});
    page.setDefaultTimeout(5200);
    page.on('pageerror',e=>{console.error(e);errors.push(e);});
    page.on('console',m=>{if(m.type()==='error')console.error(m.text())});
    await page.route('**/*',route=>route.request().url()==='http://campus.test/'?route.fulfill({status:200,contentType:'text/html; charset=utf-8',body:source}):route.abort());
    const shot=name=>page.screenshot({path:path.join(build,name+'.png')});
    const click=s=>page.locator(s).first().click();
    const tab=t=>click('[data-tab="'+t+'"]');
    const act=t=>click('[data-action="'+t+'"]');
    const load=async()=>{await page.goto('http://campus.test/');await page.locator('#loading').waitFor({state:'hidden'});};
    await load();
    await page.waitForTimeout(650);
    const portrait=await page.locator('#profile .hero').evaluate(el=>getComputedStyle(el).backgroundImage.length);
    assert(portrait>10000,"The built-in portrait must render");
    await shot("desktop");
    await page.locator("#map").screenshot({path:path.join(build,"map.png")});
    for(const [width,height] of [[320,640],[375,667],[414,896],[768,1024],[1024,768],[1366,768]]){
      await page.setViewportSize({width,height});
      const sizes=await page.evaluate(()=>({
        width:document.documentElement.scrollWidth,
        orders:document.querySelector('#list').clientWidth,
        actual:document.querySelector('#list').scrollWidth,
        map:document.querySelector('#map').clientHeight
      }));
      assert(sizes.width<=width && sizes.actual<=sizes.orders && sizes.map>130,
        JSON.stringify({width,height,sizes}));
    }
    await page.setViewportSize({width:390,height:844});await page.waitForTimeout(280);await shot("mobile");
    console.log("Initial screenshots complete");
    await act("grab");
    await shot("signup");
    await page.locator("#nickname").fill("飞驰");
    await click("[data-face='1']");
    await click("dialog button[type=submit]");
    await page.locator("#running").getByText("1").waitFor();
    const pos=()=>page.locator('.me').getAttribute("style");
    const start=await pos();
    await page.waitForTimeout(490);assert.notEqual(start,await pos());
    await act("pause");
    await page.setViewportSize({width:1440,height:900});
    await act("board");await act("grab");
    await page.waitForTimeout(2900);await shot("multi");
    assert.equal(await page.locator('#running').textContent(),'2');
    await page.reload();
    await page.locator('#loading').waitFor({state:'hidden'});
    assert.equal(await page.locator('#running').textContent(),'2');
    await act("pause");await act("summary");await shot("stops");await act("close");
    await tab('board');await act('skip');await act('simulate');
    await page.locator("#from").selectOption({label:"一食堂"});
    await page.locator("#to").selectOption({label:"主楼"});
    await click("dialog button[type=submit]");
    assert.ok((await page.locator('.chosen').innerText()).includes("主楼"));
    await act('grab');
    assert.equal(await page.locator('#running').textContent(),'3');
    await tab("board");assert(await page.locator(".grab").isDisabled());
    await page.locator("#search").fill("新图书馆");await act("point");
    assert.ok((await page.locator("#summary").innerText()).includes("新图书馆"));
    await act("summary");assert.equal(await page.locator('#to option:checked').innerText(),'南开大学新图书馆');
    await act("close");await act("layers");await act("planner");await act("reverse");await click("dialog button[type=submit]");
    assert.ok((await page.locator("#summary").innerText()).includes("589 m"));
    await act("summary");await act("return");
    await act("profile");await act("online");await act("close");
    await act("campus");await page.waitForTimeout(2900);await shot('campus');
    await page.setViewportSize({width:360,height:740});await tab('trip');await page.waitForTimeout(300);await shot("mobiletrip");
    await act("drawer");await act("drawer");
    await act("profile");await act("face");
    await page.locator("#file").setInputFiles(path.join(root,'web/heroes.png'));
    await page.locator('label.camera img').waitFor();await click("dialog button[type=submit]");
    await page.locator("#markers img").first().waitFor({state:"attached"});
    await act("speed");await act("speed");
    await act("pause");
    await page.locator('nav [data-tab="history"].active').waitFor({timeout:80000});
    assert.ok((await page.locator('#toolbar').innerText()).includes("已送 3 单"));
    await page.waitForTimeout(2900);await shot("revenue");
    await act("profile");await act("reset");await act("restart");
    await tab("history");assert.ok((await page.locator('#toolbar').innerText()).includes("已送 0 单"));
    await tab("board");await act("layers");await click('[data-kind="宿舍"]');
    await act('layers');await act('bots');
    assert.equal(await page.locator(".rider:visible").count(),1);
    await act("layers");
    await page.locator("#sort").selectOption({label:"配送费最高"});
    const values=await page.locator(".fee").allTextContents();
    assert(Number(values[0].slice(1))>=Number(values.at(-1).slice(1)));
    await act("simulate");await act("random");
    await act("profile");await act("edit");
    await page.locator("#nickname").fill("  ");await click("dialog button[type=submit]");
    assert.ok((await page.locator("#formError").textContent()).includes("昵称"));
    await act("close");
    assert.equal(errors.length,0);
    console.log("PASS · avatar, register, animated routing, pause, two-order reload, skip, create, capacity, search, station route, offline setting, upload, three deliveries, reset");
  }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1;});
