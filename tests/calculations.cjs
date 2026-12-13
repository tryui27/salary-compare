const fs=require('node:fs'), vm=require('node:vm'), assert=require('node:assert/strict');
const html=fs.readFileSync('index.html','utf8');
const ids=[...html.matchAll(/ id="([^"]+)"/g)].map(m=>m[1]);
assert.equal(new Set(ids).size,ids.length);
const dom=Object.fromEntries(ids.map(id=>[id,{value:'',setAttribute(k,v){this[k]=v},addEventListener(k,fn){this[k]=fn},select(){},scrollIntoView(){}}]));
const navigator={};
const location={origin:'https://test.invalid',pathname:'/salary/',protocol:'https:',search:'?gross=400',hash:'#offer'};
const ctx={navigator,location,document:{getElementById:id=>dom[id],querySelector:()=>dom.results}};
vm.createContext(ctx);vm.runInContext(fs.readFileSync('app.js','utf8'),ctx);
const read=id=>dom[id].textContent;
const fill=(...v)=>{for(const [i,id] of ['gross','net','offer'].entries()){dom[id].value=v[i];dom[id].input()}};
async function run(){
assert.equal(read('g2'),'—');dom.example.click();
assert.deepEqual(['g2','n1','n2'].map(read),['+60','368','+48']);assert.match(read('monthly'),/\+50,000/);
fill('460','368','400');assert.equal(read('n2'),'−48');
fill('0','0','400');assert.equal(read('n1'),'320');assert.equal(read('g2'),'+400');
fill('４００．５','','４００．５');assert.equal(read('g2'),'0');assert.equal(read('n1'),'—');
fill('0.0006','0','0');assert.match(read('monthly'),/−1 円/);
fill('400','401','460');assert.ok(read('net-error'));assert.equal(read('g2'),'+60');
for(const s of ['-1','1e3','1,20','abc','1.11111','1000000.0001']){fill(s,'','460');assert.ok(read('gross-error'));assert.equal(read('g2'),'—')}
fill('1,000,000','999999.9999','0.0001');assert.equal(read('n1'),'0.0001');
for(let g=1;g<=20;g++)for(let n=0;n<=g;n++)for(let o=0;o<=20;o++)assert.equal(vm.runInContext('estimateNet',ctx)(o,n,g),Math.round(o*n/g));
dom.example.click();
const set=(id,value)=>{dom[id].value=value;dom[id].input()};
for(const [age,expected] of [['40','316.76'],['65','320'],['28','320'],['','320']]){
 dom.age.value=age;dom.age.change();assert.equal(dom.net.value,expected);
}
set('nowPlus','20');set('nextPlus','40');set('nowLess','6');set('nextLess','10');
assert.deepEqual(['g0','g1','n0','n1'].map(read),['420','500','330','390']);
set('net','309');assert.equal(read('n1'),'365');dom.age.value='40';dom.age.change();assert.equal(dom.net.value,'309');assert.equal(read('n1'),'365');
dom.auto.click();assert.equal(dom.net.value,'326.598');set('rate','75');assert.equal(read('n1'),'360.95');
set('rate','101');assert.ok(read('rate-error'));assert.equal(read('n1'),'—');assert.equal(dom.net.value,'');
dom.example.click();set('gross','');assert.equal(dom.net.value,'');assert.equal(read('n1'),'368');set('gross','0');assert.equal(dom.net.value,'0');
await dom.share.click();assert.equal(dom.url.value,'https://test.invalid/salary/');
let shared;navigator.share=async arg=>shared=arg;await dom.share.click();assert.equal(shared.url,dom.url.value);
delete navigator.share;navigator.clipboard={writeText:async url=>shared=url};await dom.share.click();assert.equal(shared,dom.url.value);
location.protocol='file:';await dom.share.click();assert.match(read('status'),/公開後/);
console.log('PASS: UI handlers, parsing, 4830 rounding cases, sharing branches');
}run().catch(e=>{console.error(e);process.exitCode=1});
