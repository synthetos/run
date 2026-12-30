import { Pendant } from './reference.ts';
import { Timeline } from './timeline.ts';

// V1: [absolute simulated ms, verb, arg0?, arg1?] in delivery order.
// Each output is one unsealed record. Keep adjacent records at the same time in order.
export function exportTrace(seed:number,steps:(number|string)[][]){
  const sim=new Timeline(seed,'first');
  const p=new Pendant(sim);
  let info=0;
  const actions:Record<string,(a:number,b:number)=>void>={
    sample:()=>p.sample(),
    tick:(seq,probe)=>p.view.tick(seq,probe,[0,1]),
    info:(machine,axes)=>p.view.info(machine,axes,++info),
    status:(seq,gate)=>p.status(seq,gate),
    command:id=>{
      if(id!==16&&id!==18&&id!==19&&id!==21)throw new RangeError('command');
      p.arm.command(id);
    },
    result:(cmd,outcome)=>p.arm.result(cmd,outcome),
    pad:id=>p.down(id,'pad'),
    up:id=>p.up(id),
    disarm:()=>p.arm.disarm(),
    wheel:id=>p.down(id,'wheel'),
    turn:n=>p.motion.turn(n),
    stop:(action,target)=>p.stop(action,target),
    ack:(op,phase)=>p.stops.ack(op,phase),
    close:()=>p.arm.close(),
  };
  for(const [ms,verb,a=0,b=0] of steps){
    const act=actions[String(verb)];
    if(!act||!Object.hasOwn(actions,String(verb)))throw new RangeError('verb');
    sim.advance(Number(ms)-p.ms);
    act(Number(a),Number(b));
  }
  return {version:1,seed,steps,records:p.trace};
}
