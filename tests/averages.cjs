const fs = require('node:fs'), vm = require('node:vm'), assert = require('node:assert/strict');
const html = fs.readFileSync('index.html', 'utf8');
const dataset = JSON.parse(fs.readFileSync('data/age-averages.json', 'utf8'));
const ids = [...html.matchAll(/ id="([^"]+)"/g)].map(m=>m[1]);
assert.equal(new Set(ids).size, ids.length);
function start(now) {
  const dom = Object.fromEntries(ids.map(id=>[id,{value:'',hidden:true,setAttribute(k,v){this[k]=v},addEventListener(k,fn){this[k]=fn},select(){},scrollIntoView(){}}]));
  dom['average-group'].value='1';
  class FakeDate extends Date { static now(){ return now; } }
  const ctx={Date:FakeDate,navigator:{},location:{origin:'https://test.invalid',pathname:'/',protocol:'https:'},document:{getElementById:id=>dom[id],querySelector:()=>dom.results}};
  vm.createContext(ctx);vm.runInContext(fs.readFileSync('app.js','utf8'),ctx);
  return dom;
}
const checked = Date.parse(dataset.checkedAt+'T00:00:00+09:00');
const dom = start(checked + 86400000);
assert.equal(dom['average-freshness'].hidden,true);
assert.equal(start(checked + 46*86400000)['average-freshness'].hidden,false);
const fmt = new Intl.NumberFormat('ja-JP',{maximumFractionDigits:4});
const read = id=>dom[id].textContent;
dom.gross.value='400';dom.gross.input();dom.offer.value='460';dom.offer.input();
for(let band=0;band<12;band++)for(let group=1;group<=3;group++) {
  const age=[19,20,25,30,35,40,45,50,55,60,65,70][band];
  dom.age.value=String(age);dom['average-group'].value=String(group);dom.age.input();
  const average=dataset.rows[band][['','total','male','female'][group]] / 10;
  assert.equal(read('average-value'),fmt.format(average)+' 万円');
  const diff = 400 - average;
  assert.equal(read('average-now'),(diff>0?'+':diff<0?'−':'')+fmt.format(Math.abs(diff))+' 万円');
}
for(const age of ['-1','121','28.5','abc']) {dom.age.value=age;dom.age.input();assert.equal(read('average-value'),'—');assert.ok(read('age-error'));}
for(const [age,band] of [['0',0],['24',1],['25',2],['29',2],['64',9],['65',10],['69',10],['70',11],['120',11],['２８',2]]) {
 dom['average-group'].value='1';dom.age.value=age;dom.age.input();assert.equal(read('average-value'),fmt.format(dataset.rows[band].total/10)+' 万円');
}
dom.age.value='';dom.age.input();assert.equal(read('average-value'),'—');
console.log('PASS: 36 averages, age boundaries, invalid input, differences and stale-date notice');
