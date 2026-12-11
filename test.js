const assert=require('node:assert/strict'),C=require('./core');
for(const n of [8,9,10]){
 let s=C.base();s.config.registrationOpen=true;for(let i=1;i<=n;i++){s=C.reduce(s,{type:'team.add',payload:{name:'T'+i,university:'IGU',leader:'Captain '+i,phone:'+905551234567',players:Array.from({length:8},(_,j)=>`Player ${i}/${j}`),consent:true}});s=C.reduce(s,{type:'team.status',payload:{id:s.teams.at(-1).id,status:'confirmed'}})}
 s=C.reduce(s,{type:'draw.create'},'test',x=>x-1);assert.equal(s.draw.matches.length,n-1);assert.equal(new Set(s.draw.slots).size,n);assert(!s.config.registrationOpen);assert.throws(()=>C.reduce(s,{type:'draw.create'}));
 for(const m of s.draw.matches){assert(C.resolve(s.draw,m.a));assert(C.resolve(s.draw,m.b));s=C.reduce(s,{type:'match.result',payload:{id:m.id,scoreA:1,scoreB:1,penA:3,penB:2}})}assert(s.draw.matches.at(-1).winner);assert.throws(()=>C.reduce(s,{type:'draw.reset'}));assert(!('phone' in C.publicState(s).teams[0]));assert.throws(()=>C.reduce(s,{type:'match.undo',payload:{id:'Q1'}}));
 console.log(`${n} teams: ${n-1} matches, progression and protections passed`);
}
let s=C.base();assert.throws(()=>C.reduce(s,{type:'camp.add',payload:{name:'x',university:'x',phone:'12345678',consent:true}},'زائر'));s.config.campOpen=true;s=C.reduce(s,{type:'camp.add',payload:{name:'x',university:'x',phone:'12345678',consent:true}},'زائر');assert.equal(s.camp.length,1);assert(!('camp' in C.publicState(s)));console.log('Registration and public privacy checks passed');
