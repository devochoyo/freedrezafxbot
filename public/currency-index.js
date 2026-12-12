/* Calculated currency indices, built from Deriv forex pairs.
   DXY uses the published dollar index formula. The others are our own equal-weighted
   strength indices (100 = the fixed reference rates in BASE). */
(function(root){
const BASE={EURUSD:1.10,GBPUSD:1.27,AUDUSD:.66,NZDUSD:.60,USDJPY:150,USDCHF:.88,USDCAD:1.36};
const QUOTE={EUR:'EURUSD',GBP:'GBPUSD',AUD:'AUDUSD',NZD:'NZDUSD',JPY:'USDJPY',CHF:'USDCHF',CAD:'USDCAD'};
const LIST={DXY:{n:'U.S. Dollar Index (calc.)',k:50.14348112,w:{EURUSD:-.576,USDJPY:.136,GBPUSD:-.119,USDCAD:.091,USDSEK:.042,USDCHF:.036}}};
[['EXY','EUR','Euro'],['BXY','GBP','British Pound'],['JXY','JPY','Japanese Yen'],['SXY','CHF','Swiss Franc'],['CXY','CAD','Canadian Dollar'],['AXY','AUD','Australian Dollar'],['ZXY','NZD','New Zealand Dollar']].forEach(([id,cur,name])=>{
 const w={},add=(c,v)=>{if(c=='USD')return;const p=QUOTE[c];w[p]=(w[p]||0)+(p.startsWith('USD')?-v:v)};
 ['USD',...Object.keys(QUOTE)].forEach(o=>{if(o!=cur){add(cur,1/7);add(o,-1/7)}});
 for(const p in w)if(Math.abs(w[p])<1e-9)delete w[p];
 const atBase=Object.keys(w).reduce((a,p)=>a*BASE[p]**w[p],1);
 LIST[id]={n:name+' Index (calc.)',k:100/atBase,w}});
const value=(def,px)=>{let v=def.k;for(const p in def.w){if(!(px[p]>0))return null;v*=px[p]**def.w[p]}return v};
/* series: {pair:[candles sorted by time]}. Merges them into index candles of g seconds.
   High and low come from the sampled opens and closes, never from each pair's own high/low. */
function build(def,series,g){
 const pairs=Object.keys(def.w),at={},px={},out=[];
 const times=[...new Set(pairs.flatMap(p=>series[p].map(c=>c.time)))].sort((a,b)=>a-b);
 for(const p of pairs)at[p]=0;
 for(const t of times){const o={},c={};
  for(const p of pairs){const a=series[p];let i=at[p];
   while(i<a.length&&a[i].time<t)px[p]=a[i++].close;
   const hit=i<a.length&&a[i].time==t;
   o[p]=hit?a[i].open:px[p];c[p]=hit?a[i].close:px[p];
   if(hit){px[p]=a[i].close;i++}at[p]=i}
  const open=value(def,o),close=value(def,c);if(open==null||close==null)continue;
  const time=t-t%g,l=out[out.length-1];
  if(l&&l.time==time){l.high=Math.max(l.high,open,close);l.low=Math.min(l.low,open,close);l.close=close}
  else out.push({time,open,high:Math.max(open,close),low:Math.min(open,close),close})}
 return out}
const api={LIST,value,build};
if(typeof module!=='undefined')module.exports=api;else root.CIDX=api;
})(this);
