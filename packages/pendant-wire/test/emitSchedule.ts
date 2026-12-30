import {trace} from './scheduleTrace.ts';

let seed=Number(process.argv[2]);
const random=(n:number)=>{
  seed=(Math.imul(seed,1664525)+1013904223)>>>0;
  return Math.floor(seed*n/4294967296);
};
const phone=[1,2,3,4,4,4,5,6,16,17,18,35,36,37];
const pc=[64,65,66,67,68,69,70,71,84];
function scenario(i:number){
  const side=i%2?'pc':'phone';
  const ids=i%2?pc:phone;
  const steps:unknown[][]=[];
  let at=0;
  for(let k=1;k<=100;k++){
    const path=random(3)?'direct':'relay';
    at+=random(110);
    const id=ids[random(ids.length)];
    const r={id,opId:k,action:1+random(6),target:random(3),armId:1,cmdId:k,probe:k};
    if(random(6)===0)steps.push([at,'confirm',1]);
    if(random(2))steps.push([at,path,r,random(2)===1]);
    steps.push([at,path,null,random(6)]);
  }
  console.log(JSON.stringify([side,steps,trace(side,steps)]));
}
for(let i=0;i<Number(process.argv[3]);i++)scenario(i);
