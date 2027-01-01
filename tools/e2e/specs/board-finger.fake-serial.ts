import type {Locator,Page} from '@playwright/test';
import {expect,test} from './fixtures.ts';
import {connect} from './boardSetup.ts';

test.skip(!process.env['SETUP_PREVIEW'],'Separate Setup preview build');
test.use({hasTouch:true});

async function centre(el:Locator) {
  const b=(await el.boundingBox())!;
  return {x:b.x+b.width/2,y:b.y+b.height/2};
}

for(const mesh of [false,true]) for(const [width,height] of [[1280,800],[390,844],[390,667],[375,600]] as const){
  test('touch moves a free motor only on the visible board '+width+'x'+height+' mesh '+mesh,async({page})=>{
    await graphics(page,mesh);
    await connect(page,{eeprom:{__layout:10003,'4pm':0,'3pm':0}});
    await page.setViewportSize({width,height});
    const stage=page.locator('.bs-stage');
    await expect(stage).toHaveAttribute('data-3d',String(mesh));
    const icon=page.locator('[data-part=motor]').locator('img,span').first();
    const target=page.locator(mesh?'[data-place=motor4]':'[data-flat-place=motor4]').first();
    const c=await page.context().newCDPSession(page);
    const touch=(type:'touchStart'|'touchMove'|'touchEnd',...points:{x:number;y:number}[])=>
      c.send('Input.dispatchTouchEvent',{type,touchPoints:points});
    await icon.scrollIntoViewIfNeeded();
    const scroller=page.locator(height<=740?'.board-view':'.bs-grid');
    const before=await scroller.evaluate(el=>el.scrollTop);
    const from=await centre(icon);
    const to=await centre(target);
    const begin=async()=>{
      await touch('touchStart',from);
      await touch('touchMove',{x:from.x,y:from.y-15});
      await touch('touchMove',to);
      await expect(target).toHaveAttribute('data-over','true');
      expect(await scroller.evaluate(el=>el.scrollTop)).toBe(before);
      if(!mesh) {
        const held=await centre(stage.locator('.bs-held'));
        expect(Math.abs(held.x-to.x)).toBeLessThan(2);
        expect(Math.abs(held.y-to.y)).toBeLessThan(2);
      }
    };
    await begin();
    await page.evaluate(()=>{
      const veil=document.createElement('div');
      veil.id='covered';
      veil.style.cssText='position:fixed;inset:0;z-index:99999';
      document.body.append(veil);
    });
    await touch('touchEnd');
    await page.locator('#covered').evaluate(el=>el.remove());
    await expect(page.locator('.bs-write')).toHaveCount(0);
    await begin();
    await touch('touchEnd');
    await expect(page.locator('.bs-write')).toBeVisible();
    await expect(page.locator('.bs-body h2')).toContainText('Motor 4');
    if(width<=390){
      const body=page.locator('.bs-body');
      const grid=scroller;
      await grid.evaluate(el=>{el.scrollTop=0;});
      if(height<=740) await body.evaluate(el=>el.scrollIntoView({block:'start'}));
      const offset=await grid.evaluate(el=>el.scrollTop);
      const box=(await body.boundingBox())!;
      const x=box.x+5,y=box.y+108;
      expect(await body.evaluate((el,p)=>el.contains(document.elementFromPoint(p.x,p.y)),{x,y})).toBe(true);
      await touch('touchStart',{x,y});
      for(const dy of [18,40,66,84]) await touch('touchMove',{x,y:y-dy});
      await touch('touchEnd');
      await expect.poll(()=>grid.evaluate(el=>el.scrollTop+el.querySelector('.bs-body')!.scrollTop)).toBeGreaterThan(offset);
    }
    if(mesh){
      await page.locator('[data-region=rail] [data-view=job]').click();
      await expect(page.locator('.bs-room canvas')).toHaveCount(0);
    }
  });
}

async function graphics(page:Page, mesh:boolean){
    await page.addInitScript(active=>{
      if(active){
        const original=WebGL2RenderingContext.prototype.getParameter;
        WebGL2RenderingContext.prototype.getParameter=function(key:number){
          if(key===this.RENDERER||key===0x9246)return 'Test GPU';
          return original.call(this,key);
        };
      }else{
        const original=HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext=function(this:HTMLCanvasElement,type:string,...args:unknown[]){
          return type==='webgl2'?null:Reflect.apply(original,this,[type,...args]);
        } as typeof original;
      }
    },mesh);
}

const shortPhones = [[390,667],[375,600],[360,640]] as const;

for (const mesh of [true,false]) test('short phones keep every input name over its own place, mesh '+mesh, async ({page})=>{
  test.setTimeout(90000);
  await graphics(page,mesh);
  await connect(page,{eeprom:{__layout:10003,'1pm':0,'2pm':0,'3pm':0,'4pm':0,
    xsn:0,xsx:0,ysn:0,ysx:0,zsn:0,zsx:0,asn:0,asx:0}});
  await expect(page.locator('.bs-stage')).toHaveAttribute('data-3d',String(mesh));
  for(const [width,height] of shortPhones){
    await page.setViewportSize({width,height});
    for(const kind of ['switch','probe','motor']) await checkNames(page,mesh,kind);
  }
});

async function checkNames(page:Page, mesh:boolean, kind:string) {
  const stage=page.locator('.bs-stage');
  const source=page.locator('[data-part='+kind+']').locator('img,span').first();
  await source.scrollIntoViewIfNeeded();
  const frame=(await stage.boundingBox())!;
  const c=await page.context().newCDPSession(page);
  const move=(x:number,y:number)=>c.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x,y}]});
  await c.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[await centre(source)]});
  await move(frame.x+10,frame.y+frame.height/2);
  await expect(stage.locator(mesh?'.bs-room[data-drag=true]':'.bs-held')).toBeVisible();
  const targets=stage.locator(mesh?'[data-free=true]':'[data-flat-place]');
  if(kind==='switch') await expect(targets).toHaveCount(8);
  if(kind==='probe') await expect(targets).toHaveCount(6);
  if(kind==='motor') await expect(targets).toHaveCount(4);
  const names=await targets.evaluateAll(nodes=>nodes.map(el=>{
    const r=el.getBoundingClientRect();
    const label=(el.querySelector('b')??el).getBoundingClientRect();
    return {x:r.left+r.width/2,label,name:el.getAttribute('aria-label')??el.textContent!};
  }));
  let previous=-Infinity;
  for(const {x,label,name} of names){
    expect(label.top).toBeGreaterThanOrEqual(frame.y);
    expect(label.bottom).toBeLessThanOrEqual(frame.y+frame.height);
    expect(label.left).toBeGreaterThanOrEqual(previous);
    previous=label.right;
    expect(Math.abs(label.left+label.width/2-x)).toBeLessThan(2);
    if(kind==='motor') continue;
    await move(x,label.top+label.height/2);
    await expect(stage.locator('.bs-target')).toHaveText(name);
    if(name==='Y max' && process.env['BOARD_PROOF']) await page.screenshot({
      path:process.env['BOARD_PROOF']+'/'+kind+'-'+page.viewportSize()!.width+'-'+mesh+'.png'
    });
  }
  await c.send('Input.dispatchTouchEvent',{type:'touchCancel',touchPoints:[]});
  await c.detach();
}

test('short phones scroll from the 3D board away from draggable parts',async({page})=>{
  await graphics(page,true);
  await connect(page,{eeprom:{__layout:10003}});
  await page.setViewportSize({width:375,height:600});
  await expect(page.locator('.bs-stage')).toHaveAttribute('data-3d','true');
  const scroller=page.locator('.board-view');
  await scroller.evaluate(el=>el.scrollTop=0);
  const c=await page.context().newCDPSession(page);
  const {x,y}=await centre(page.locator('.bs-room canvas'));
  await c.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});
  for(const dy of [20,40,60,80]) await c.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x,y:y-dy}]});
  await c.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  await expect.poll(()=>scroller.evaluate(el=>el.scrollTop)).toBeGreaterThan(0);
});
