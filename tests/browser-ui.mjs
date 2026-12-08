// npm run test:ui — Playwright with CHROMIUM_EXECUTABLE if needed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require(require.resolve('playwright', {
    paths: [process.cwd(), process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES].filter(Boolean),
}));
const root = new URL('../', import.meta.url);
const fixture = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="/extension/style.css"><style>
:root { --SmartThemeBodyColor:#e4def0; --SmartThemeBlurTintColor:#24212d; --SmartThemeBorderColor:#625b70; --SmartThemeQuoteColor:#cbb2ef; --SmartThemeShadowColor:rgba(0,0,0,.3); font-family:system-ui,sans-serif; }
body { background:#18171b; } button,input,select,textarea { font:inherit; }
</style>
<div id="extensions_settings"><div id="ci-drawer">Old CardInject panel</div><div id="foreign-panel">Keep</div></div>
<div id="extensionsMenu"></div><select id="connection_profiles"><option value="main">Main chat</option></select>
<script>
// Only the jQuery operations used by the wand entry are needed in this ST fixture.
window.$ = window.jQuery = function(value) {
    if (typeof value === 'function') { setTimeout(value,0); return; }
    const nodes = typeof value === 'string' ? [...document.querySelectorAll(value)] : [value];
    const api = {
        append(html) { nodes.forEach(n=>n.insertAdjacentHTML('beforeend',html)); return api; },
        on(event,fn) { nodes.forEach(n=>n.addEventListener(event,fn)); return api; },
        closest() { return {find(){return {trigger(){}}}}; },
    }; return api;
};
window.saved=0; window.requests=[]; window.profileFailure=false;
window.profiles=[{id:'a',name:'Analysis A'},{id:'b',name:'Analysis B'}];
window.saveSettingsDebounced=()=>{saved++;localStorage.setItem('ci-settings',JSON.stringify(context.extensionSettings.cardinject));};
window.context={characterId:0,characters:[{name:'Test character',avatar:'test.png',description:'Patient and thoughtful.'}],
 chat:[{is_user:true,mes:'Hello'}],oaiSettings:{prompts:[{identifier:'rules',name:'Rules',content:'Rules'},{identifier:'style',name:'Style',content:'Style'}],prompt_order:[{character_id:100001,order:[{identifier:'rules',enabled:true},{identifier:'style',enabled:true}]}]},
 extensionSettings:{cardinject:JSON.parse(localStorage.getItem('ci-settings')||'null')||{analysisProfileId:'b',perChar:{'test.png':{categories:[{key:'trait',name:'Personality',content:'Patient',importance:'high',position:'preset_before_rules',enabled:true,expanded:true}]}}}},
 eventSource:{on(){},removeListener(){}},eventTypes:{},setExtensionPrompt(){},
 ConnectionManagerRequestService:{
  getSupportedProfiles(){if(profileFailure)throw Error('Fixture unavailable');return profiles;},
  getProfile(id){return profiles.find(p=>p.id===id);},isProfileSupported(){return true;},
  async sendRequest(id,prompt,tokens,options){requests.push({id,options});return JSON.stringify({categories:[{key:'trait',name:'Personality',content:'Patient',importance:'high',suggested_position:'sys_top'}]});}
 }};
window.SillyTavern={getContext:()=>context};window.setExtensionPrompt=()=>{};
</script><script type="module" src="/extension/index.js"></script>`;

test('in-window profile settings preserve selection, isolate main chat, and follow live theme colors', async t => {
    const server = createServer(async (req,res) => {
        const path = new URL(req.url,'http://local').pathname;
        try {
            if(path === '/') {res.setHeader('Content-Type','text/html');res.end(fixture);return;}
            res.setHeader('Content-Type',path.endsWith('.css')?'text/css':'application/javascript');
            if(['/extensions.js','/script.js','/openai.js'].includes(path)) {
                res.end('export const getContext=()=>window.context; export const saveSettingsDebounced=()=>window.saveSettingsDebounced(); export const setExtensionPrompt=()=>{};');return;
            }
            if(!/^\/extension\/[\w-]+\.(js|css)$/.test(path)) {res.writeHead(404);res.end();return;}
            res.end(await readFile(new URL(path.replace('/extension/',''),root)));
        } catch {res.writeHead(500);res.end();}
    });
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    t.after(()=>new Promise(resolve=>server.close(resolve)));
    const browser=await chromium.launch({headless:true,args:['--no-sandbox'],...(process.env.CHROMIUM_EXECUTABLE?{executablePath:process.env.CHROMIUM_EXECUTABLE}:{})});
    t.after(()=>browser.close());
    const page=await browser.newPage({viewport:{width:375,height:812}});
    page.on('dialog',dialog=>dialog.accept());
    const errors=[];page.on('pageerror',error=>errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.locator('#ci-wand').click();
    await page.locator('#ci-modal').waitFor({state:'visible'});
    assert.equal(await page.locator('#ci-drawer').count(),0);
    assert.equal(await page.locator('#foreign-panel').textContent(),'Keep');
    assert.equal(await page.locator('#ci-settings-panel').isVisible(),false);
    assert.equal(await page.locator('#ci-list option[value^="preset_before_"]').count(),0);
    assert.equal(await page.locator('#ci-list option[value^="preset_after_"]').count(),2);
    assert.equal(await page.locator('#ci-list select.ci-sel').first().inputValue(),'preset_after_rules');
    assert.equal(await page.locator('#ci-settings-toggle').textContent().then(text=>text.trim()),'');
    assert.equal(await page.locator('#ci-settings-toggle .fa-solid.fa-gear').count(),1);
    assert.equal(await page.locator('#ci-settings-toggle').getAttribute('aria-label'),'연결 프로필 설정');
    assert.equal(await page.locator('#ci-status').isVisible(),false);
    const gap=await page.evaluate(()=>document.querySelector('.ci-card').getBoundingClientRect().top-document.getElementById('ci-add-cat').getBoundingClientRect().bottom);
    assert.ok(gap<=20,`Empty status must not reserve a blank row: ${gap}px`);
    assert.equal(await page.locator('#ci-modal').evaluate(n=>getComputedStyle(n).scrollbarWidth),'none');
    await page.locator('.ci-ta').evaluate(n=>{n.value='Long content\n'.repeat(100);});
    assert.deepEqual(await page.locator('.ci-ta').evaluate(n=>{n.scrollTop=100;return [getComputedStyle(n).resize,getComputedStyle(n).maxHeight,n.scrollTop>0];}),['vertical','none',true]);
    // Drag the native corner rather than setting height directly: hidden scrollbars
    // must not accidentally remove the browser's resize affordance again.
    await page.locator('.ci-ta').scrollIntoViewIfNeeded();
    if(process.env.CI_RESIZE_SCREENSHOT)await page.locator('.ci-ta').screenshot({path:process.env.CI_RESIZE_SCREENSHOT});
    const beforeResize=await page.locator('.ci-ta').boundingBox();
    await page.mouse.move(beforeResize.x+beforeResize.width-4,beforeResize.y+beforeResize.height-4);
    await page.mouse.down();
    await page.mouse.move(beforeResize.x+beforeResize.width-4,beforeResize.y+beforeResize.height+190,{steps:12});
    await page.mouse.up();
    const afterResize=await page.locator('.ci-ta').boundingBox();
    assert.ok(afterResize.height>260,`Native resize is limited or missing: ${JSON.stringify({beforeResize,afterResize})}`);
    assert.equal(afterResize.width,beforeResize.width);
    await page.locator('#ci-modal').evaluate(n=>{n.scrollTop=0;});
    await page.setViewportSize({width:375,height:480});
    await page.waitForFunction(()=>document.getElementById('ci-modal').scrollHeight>document.getElementById('ci-modal').clientHeight);
    await page.locator('#ci-modal').hover();
    await page.mouse.wheel(0,180);
    await page.waitForFunction(()=>document.getElementById('ci-modal').scrollTop>0);
    await page.locator('#ci-modal').evaluate(n=>{n.scrollTop=0;});
    await page.setViewportSize({width:375,height:812});
    await page.locator('#ci-settings-toggle').click();
    assert.equal(await page.locator('#ci-settings-toggle').getAttribute('aria-expanded'),'true');
    assert.equal(await page.locator('#ci-profile-sel').inputValue(),'b');
    assert.equal(await page.evaluate(()=>saved),0,'opening must not silently overwrite or migrate a profile');
    await page.locator('#ci-profile-sel').selectOption('a');
    assert.equal(await page.evaluate(()=>context.extensionSettings.cardinject.connectionProfileId),'a');
    assert.equal(await page.locator('#connection_profiles').inputValue(),'main');
    await page.reload();await page.locator('#ci-wand').click();await page.locator('#ci-settings-toggle').click();
    assert.equal(await page.locator('#ci-profile-sel').inputValue(),'a');
    await page.locator('#ci-settings-toggle').click();
    await page.locator('#ci-analyze').click();
    await page.waitForFunction(()=>requests.length===1);
    assert.equal(await page.evaluate(()=>requests[0].id),'a');
    assert.equal(await page.locator('#connection_profiles').inputValue(),'main');
    assert.equal(await page.evaluate(()=>context.chat.length),1);
    await page.waitForFunction(()=>!document.getElementById('ci-analyze').disabled);
    // Profiles are re-read on opening; a missing saved profile is retained, never replaced.
    await page.evaluate(()=>{profiles=[];});await page.locator('#ci-settings-toggle').click();
    assert.equal(await page.locator('#ci-profile-sel').inputValue(),'a');
    assert.match(await page.locator('#ci-profile-status').textContent(),/없어요/);
    assert.equal(await page.evaluate(()=>context.extensionSettings.cardinject.connectionProfileId),'a');
    await page.evaluate(()=>{profiles=[{id:'a',name:'Renamed A'},{id:'c',name:'New C'}];});
    await page.locator('#ci-settings-toggle').click();await page.locator('#ci-settings-toggle').click();
    assert.equal(await page.locator('#ci-profile-sel option[value="c"]').count(),1);
    assert.equal(await page.locator('#ci-profile-status').isVisible(),false);
    await page.evaluate(()=>{profileFailure=true;});
    await page.locator('#ci-settings-toggle').click();await page.locator('#ci-settings-toggle').click();
    assert.match(await page.locator('#ci-profile-status').textContent(),/불러오지 못/);
    assert.equal(await page.locator('#ci-profile-sel').inputValue(),'a');
    await page.evaluate(()=>{profileFailure=false;});
    await page.locator('#ci-settings-toggle').click();await page.locator('#ci-settings-toggle').click();
    await page.locator('#ci-profile-sel').selectOption('');
    await page.locator('#ci-settings-toggle').click();await page.locator('#ci-analyze').click();
    await page.waitForFunction(()=>!document.getElementById('ci-analyze').disabled);
    assert.match(await page.locator('#ci-status').textContent(),/오른쪽 위 설정/);
    assert.equal(await page.evaluate(()=>requests.length),1);
    await page.locator('#ci-settings-toggle').click();await page.locator('#ci-profile-sel').selectOption('c');
    for(const theme of [{bg:'#24212d',fg:'#e4def0',border:'#625b70',accent:'#cbb2ef'},
        {bg:'#faf7ee',fg:'#302e39',border:'#c9c2d1',accent:'#7c6396'}]) {
        await page.evaluate(theme=>{for(const [name,key] of [['BlurTintColor','bg'],['BodyColor','fg'],['BorderColor','border'],['QuoteColor','accent']])document.documentElement.style.setProperty('--SmartTheme'+name,theme[key]);},theme);
        const colors=await page.evaluate(()=>{
            const css=selector=>getComputedStyle(document.querySelector(selector));
            return {modal:css('#ci-modal').backgroundColor,fg:css('#ci-modal').color,header:css('.ci-header').backgroundColor,
                select:css('#ci-profile-sel').backgroundColor,selectFg:css('#ci-profile-sel').color,button:css('.ci-analyze-btn').color};
        });
        const rgb=hex=>'rgb('+hex.slice(1).match(/../g).map(v=>parseInt(v,16)).join(', ')+')';
        assert.equal(colors.modal,rgb(theme.bg));assert.equal(colors.header,rgb(theme.bg));assert.equal(colors.select,rgb(theme.bg));
        assert.equal(colors.fg,rgb(theme.fg));assert.equal(colors.selectFg,rgb(theme.fg));assert.equal(colors.button,rgb(theme.fg));
        for(const width of [320,375,768]) {
            await page.setViewportSize({width,height:812});
            await page.waitForFunction(()=>Math.abs(document.getElementById('ci-modal').getBoundingClientRect().width-Math.min(560,Math.round(innerWidth*.94)))<4);
            assert.equal(await page.locator('#ci-modal').evaluate(n=>n.scrollWidth>n.clientWidth+1),false);
            const settings=await page.locator('#ci-settings-toggle').boundingBox(),close=await page.locator('#ci-x').boundingBox();
            assert.ok(settings.x+settings.width<=close.x && Math.abs(settings.y-close.y)<3);
        }
    }
    await page.setViewportSize({width:375,height:812});
    if(process.env.CI_SCREENSHOT)await page.screenshot({path:process.env.CI_SCREENSHOT});
    await page.locator('#ci-x').click();assert.equal(await page.locator('#ci-modal').isVisible(),false);
    assert.deepEqual(errors,[]);
});
