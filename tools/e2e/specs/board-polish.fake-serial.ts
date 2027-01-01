import type { Page } from '@playwright/test';
import { expect, test } from './fixtures.ts';
import { selectRotaryProfile } from './rotaryProfile.ts';
import { connect, useMesh } from './boardSetup.ts';

test.skip(!process.env['SETUP_PREVIEW'], 'Separate Setup preview build');

const empty = { __layout:10003, '1pm':0,'2pm':0,'3pm':0,'4pm':0,
  xsn:0,xsx:0,ysn:0,ysx:0,zsn:0,zsx:0,asn:0,asx:0 };

async function openBoard(page:Page,width:number,settings:Record<string,number>) {
  await useMesh(page);
  await connect(page,{eeprom:settings});
  await page.setViewportSize({width,height:width===390?844:800});
  await page.emulateMedia({colorScheme:'dark'});
  await expect(page.locator('.bs-stage')).toHaveAttribute('data-3d','true');
  await page.evaluate(()=>document.fonts.ready);
}

async function shot(page:Page,name:string) {
  const dir=process.env['BOARD_PROOF'];
  for(let i=0;i<2;i++)await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>resolve())));
  if(!dir || !['pair','refused','switch','coolant-chosen','drag-one','drag-switch'].includes(name))return;
  for(const colorScheme of ['dark','light'] as const){
    await page.emulateMedia({colorScheme});
    await page.screenshot({path:dir+'/'+name+'-'+page.viewportSize()!.width+'-'+colorScheme+'.png',animations:'disabled'});
  }
  await page.emulateMedia({colorScheme:'dark'});
}

async function drag(page:Page,kind:string,count:number,index:number) {
  await page.locator('[data-part='+kind+'] img').hover();
  await page.mouse.down();
  const room=page.locator('.bs-room');
  const canvas=(await room.boundingBox())!;
  await page.mouse.move(canvas.x+canvas.width/2,canvas.y+canvas.height/2);
  const targets=room.locator('[data-free=true]');
  await expect(targets).toHaveCount(count);
  const target=targets.nth(index);
  const box=(await target.boundingBox())!;
  await page.mouse.move(box.x+box.width*.8,box.y+box.height*.4);
  await expect(target).toHaveAttribute('data-over','true');
  await expect(room.locator('.bs-outline[data-active=true]')).toHaveCount(1);
  await expect(room.locator('.bs-outline[data-active=false]')).toHaveCount(count-1);
  if(kind==='switch') {
    const offsets=await targets.evaluateAll(nodes=>nodes.map(el=>{
      const name=el.querySelector('b')!.getBoundingClientRect();
      const place=el.getBoundingClientRect();
      return Math.abs(name.left+name.width/2-place.left-place.width/2);
    }));
    expect(Math.max(...offsets)).toBeLessThan(4);
  }
  const labels=await targets.locator('b').evaluateAll(nodes=>nodes.map(el=>el.getBoundingClientRect()));
  for(const label of labels){
    expect(label.bottom).toBeLessThanOrEqual(canvas.y+canvas.height);
    expect(label.top).toBeGreaterThanOrEqual(canvas.y);
  }
  for(let i=1;i<labels.length;i++)expect(labels[i]!.left).toBeGreaterThanOrEqual(labels[i-1]!.right);
}

for(const width of [1280,390]) {
  test('available places and a new switch '+width,async({page})=>{
    await openBoard(page,width,empty);
    const panel=page.locator('.bs-panel');
    await expect(panel).toContainText('Drag it onto the board, or press it.');
    await expect(panel.locator('[data-part=coolant]')).toBeInViewport({ratio:1});
    await shot(page,'empty');
    await drag(page,'motor',4,3);
    await shot(page,'drag-empty');
    await page.mouse.up();
    const write=panel.locator('.bs-write');
    await expect(write).toBeEnabled();
    await panel.getByRole('button',{name:'Close',exact:true}).click();
    await drag(page,'motor',3,2);
    await shot(page,'drag-one');
    await expect(write).toBeHidden();
    expect(await page.locator('.bs-outline[data-active=true]').evaluate(el=>!!(el.compareDocumentPosition(el.parentElement!.querySelector('canvas')!) & Node.DOCUMENT_POSITION_FOLLOWING))).toBe(true);
    await page.mouse.up();
    await panel.getByRole('button',{name:'Close',exact:true}).click();
    await panel.getByText('Discard',{exact:true}).click();
    await drag(page,'switch',8,6);
    await shot(page,'drag-switch');
    await page.mouse.up();
    await expect(panel.locator('.bs-picks').first().locator('[aria-pressed=true]')).toHaveCount(0);
    await expect(write).toHaveCount(0);
    await shot(page,'switch-new');
  });

  test('coolant keeps the machine choices keyboard accessible '+width,async({page})=>{
    await selectRotaryProfile(page);
    await openBoard(page,width,empty);
    await page.locator('[data-part=coolant]').click();
    const choices=page.locator('.bs-panel .coolant-choice');
    await expect(choices).toHaveCount(4);
    for(const choice of await choices.all())expect((await choice.boundingBox())!.height).toBeGreaterThanOrEqual(38);
    await choices.nth(2).getByRole('radio').press('Space');
    await expect(choices.nth(2).getByRole('radio')).toBeChecked();
    await shot(page,'coolant-chosen');
  });

  test('part settings keep Write in place '+width,async({page})=>{
    await openBoard(page,width,{__layout:10003,xsn:1,xsx:0,zsn:0,'1tr':8,'2tr':8});
    const panel=page.locator('.bs-panel');
    const press=(name:string)=>panel.getByRole('button',{name,exact:true}).click();
    await page.locator('.bs-room [data-place=motor1]').click();
    await press('Y');
    const write=panel.locator('.bs-write');
    const top=async()=>(await write.boundingBox())!.y;
    const y=await top();
    if(width===1280)await expect(panel.getByLabel('Belt pitch')).toBeInViewport({ratio:1});
    await shot(page,'pair');
    await expect(panel.getByText('Moves Y together with Motor 2.')).toBeInViewport({ratio:1});
    const motors=page.locator('.bs-room button[data-kind=motor]');
    await expect(motors.locator('strong')).toHaveCount(4);
    await expect(motors.and(page.locator('[aria-pressed=true]'))).toHaveCount(1);
    await expect(page.locator('.bs-room [data-place=motor2]')).toHaveCSS('border-top-style','dashed');
    for(const label of await motors.locator('strong').all()){
      expect(await label.evaluate(el=>el.getBoundingClientRect().top-el.closest('button')!.getBoundingClientRect().bottom)).toBeGreaterThanOrEqual(1);
    }
    await press('Close');
    await panel.locator('[data-part=switch]').click();
    await press('X max');
    await press('Both');
    await expect(write).toBeDisabled();
    expect(await top()).toBe(y);
    await expect(panel.locator('.bs-issue')).toBeInViewport({ratio:1});
    await shot(page,'refused');
    if(width===1280) await pinnedReason(page);
    const conflicts=page.locator('.bs-room [data-refused=true]');
    await expect(conflicts).toHaveCount(2);
    await expect.poll(()=>conflicts.evaluateAll(nodes=>{
      const danger=getComputedStyle(document.querySelector('.bs-issue')!).color;
      for(const el of nodes)if(getComputedStyle(el).borderTopColor!==danger)return false;
      return nodes.length===2;
    })).toBe(true);
    await expect(page.locator('.bs-terminal')).toBeVisible();
    await press('Stop homing at X min');
    await expect(write).toBeEnabled();
    expect(await top()).toBe(y);
    await shot(page,'switch');
    for(const kind of ['probe','spindle','coolant']) {
      await press('Close');
      await panel.locator('[data-part='+kind+']').click();
      if(kind==='probe')await press('Z min');
      await expect(panel.locator('.bs-portrait')).toBeVisible();
      if(kind==='coolant')await expect(panel.getByRole('radio').first()).toBeDisabled();
      expect(await top()).toBe(y);
      if(width===390)expect(y+(await write.boundingBox())!.height).toBeLessThanOrEqual((await page.locator('[data-region=rail]').boundingBox())!.y);
      await shot(page,kind);
    }
  });
}

async function pinnedReason(page:Page) {
  const board=page.locator('.board-view');
  const issue=board.locator('.bs-issue');
  const write=board.locator('.bs-write');
  await expect(issue).toHaveCount(1);
  await expect(board.locator('.bs-stage')).toHaveAttribute('data-3d','true');
  for(const [width,height] of [[375,600],[390,667],[1280,700]] as const) {
    await page.setViewportSize({width,height});
    await board.evaluate(el=>el.scrollTop=0);
    const y=(await write.boundingBox())!.y;
    if(width===1280) {
      await expect.soft(board.getByRole('button',{name:'Take away'})).toBeInViewport({ratio:1,timeout:1500});
    } else {
      for(const end of [false,true]){
        await board.evaluate((el,end)=>el.scrollTop=end?el.scrollHeight:0,end);
        const box=(await issue.boundingBox())!;
        expect.soft(box.y+box.height).toBeLessThanOrEqual(y);
        expect.soft(box.y).toBeGreaterThanOrEqual((await board.boundingBox())!.y);
        expect.soft((await write.boundingBox())!.y).toBe(y);
      }
      await board.locator('.bs-stage').evaluate(el=>el.scrollIntoView({block:'start'}));
      await expect(issue.getByRole('button',{name:'Stop homing at X min'})).toBeInViewport({ratio:1});
      expect((await write.boundingBox())!.y).toBe(y);
    }
    if(process.env['BOARD_PROOF'])for(const colorScheme of ['dark','light'] as const) {
      await page.emulateMedia({colorScheme});
      await page.screenshot({path:process.env['BOARD_PROOF']+'/issue-'+width+'x'+height+'-'+colorScheme+'.png',animations:'disabled'});
    }
  }
  await page.setViewportSize({width:1280,height:800});
}

test('belt length clears the dimension and both runs of the belt',async({page})=>{
  await openBoard(page,1280,{__layout:10003,'1tr':8});
  await page.locator('.bs-room [data-place=motor1]').click();
  const panel=page.locator('.bs-panel');
  const drawing=panel.locator('.bs-turn');
  const label=drawing.locator('text');
  for (const [pitch,expected] of [['2','40 mm'],['6.1728','123.456 mm']] as const) {
    const input=panel.getByLabel('Belt pitch');
    await input.fill(pitch);
    await input.blur();
    await panel.getByRole('button',{name:'20',exact:true}).click();
    await expect(label).toHaveText(expected);
    for(const [width,height] of [[1280,700],[390,844]] as const) {
      await page.setViewportSize({width,height});
      for(const colorScheme of ['light','dark'] as const) {
        await page.emulateMedia({colorScheme});
        const clearance=await drawing.evaluate(svg=>{
          const box=svg.querySelector('text')!.getBBox();
          const belt=svg.querySelector('path')!.getBBox();
          const measure=svg.querySelector<SVGPathElement>('path:last-of-type')!.getBBox();
          return Math.min(box.y-measure.y-measure.height, belt.y+belt.height-box.y-box.height,
            box.x-belt.x, belt.x+belt.width-box.x-box.width);
        });
        expect(clearance).toBeGreaterThan(2);
      }
    }
  }
});
