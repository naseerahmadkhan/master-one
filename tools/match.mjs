#!/usr/bin/env node
/**
 * Engine-vs-engine match runner (portable: works from the project folder on any OS).
 *
 *   node tools/match.mjs <nodes> <seconds> <firstSeed> '<optionsA as JSON>' '<optionsB as JSON>'
 *
 * Side A and side B alternate colours every game. Options (all optional):
 *   useBook:true          use public/opening-book.json          bookFile:"path"   use another book file
 *   attackBias, varietyMargin, contempt   search options (see src/engine/search.js)
 *   forcedGuided:5        when no mill is available, play a forced-mill line if one exists within 5 stones
 *   greedyMill:true       always take an available mill
 *   openingNodes:300000   search budget for the first two own placements
 * Environment: NOOPEN=1 switches off the 4 random opening plies (needed to test an opening book).
 * Output: wins/losses/draws for A, draw reasons, captures per game, game lengths.
 */
import fs from 'fs';
const R=await import('../src/engine/rules.js'), S=await import('../src/engine/search.js'), T=await import('../src/engine/tt.js'), TBm=await import('../src/engine/tablebase.js'), C=await import('../src/config.js');
const raw=fs.readFileSync(new URL('../public/tb3v3.bin', import.meta.url)); const tb=TBm.parseTablebase(raw.buffer.slice(raw.byteOffset,raw.byteOffset+raw.byteLength));
const args=process.argv.slice(2);
const flag=(name,fallback)=>{const i=args.indexOf('--'+name);return i>=0?args[i+1]:fallback;};
let nodes,secs,seed0,ja,jb;
if(args[0]&&args[0].startsWith('--')){
  // PRESET MODE: short flags only, no JSON and no quotes (easy in Windows cmd).
  //   node tools/match.mjs --preset cyberdemon --nodes 200000 --seconds 7200 --seed 1
  // --preset   cyberdemon | weights-cliff | weights-only | cliff-only   (A = Cyberdemon idea, B = Ultra)
  // --nodes    search budget for both sides        --nodesA / --nodesB   different budget per side
  // --seconds  stop starting new games after this long   --seed  first game number
  // --randomOpening 1   play the first 4 plies randomly (default 0 so the opening book is really used)
  const W=C.CYBERDEMON_WEIGHTS;
  const ultra={useBook:true,attackBias:20,varietyMargin:8};
  const full={bookFile:'public/cyberdemon-book.json',cliffTieBreak:true,sharpestBook:true,evalWeights:W,varietyMargin:4,attackBias:0};
  const attack={...W,threat:64,twoInRow:24,openMill:30};
  const presets={aging:[{...full,ttAging:true},full],attack:[{...full,evalWeights:attack},full],bigcheck:[{...full,verifyFactor:3},full],cyberdemon:[full,ultra],'weights-cliff':[{...full,sharpestBook:false},ultra],'weights-only':[{useBook:true,evalWeights:W,attackBias:20,varietyMargin:8},ultra],'cliff-only':[{useBook:true,cliffTieBreak:true,varietyMargin:4,attackBias:0},ultra]};
  const name=flag('preset','cyberdemon'); if(!presets[name]){console.error('Unknown preset. Use: '+Object.keys(presets).join(', '));process.exit(1);}
  nodes=flag('nodes','30000'); secs=flag('seconds','3600'); seed0=flag('seed','1');
  const [pa,pb]=presets[name];
  ja=JSON.stringify({...pa,maxNodes:Number(flag('nodesA',nodes))}); jb=JSON.stringify({...pb,maxNodes:Number(flag('nodesB',nodes))});
  if(flag('randomOpening','0')==='1') delete process.env.NOOPEN; else process.env.NOOPEN='1';
  console.log('preset "'+name+'": A = '+(name==='cyberdemon'?'full Cyberdemon':name)+', B = '+(['aging','attack','bigcheck'].includes(name)?'current Cyberdemon':'Ultra')+'. Nodes A '+JSON.parse(ja).maxNodes+', B '+JSON.parse(jb).maxNodes+'. Press Ctrl+C to stop early and see the result.');
} else { [nodes,secs,seed0,ja='{}',jb='{}']=args; }
const OA=JSON.parse(ja), OB=JSON.parse(jb);
const OB_=await import('../src/engine/openingBook.js'); const FM=await import('../src/engine/forcedMill.js');
const BOOKOBJ=OB_.parseBook(JSON.parse(fs.readFileSync(new URL('../public/opening-book.json', import.meta.url),'utf8')));
for(const o of [OA,OB]){ if(o.bookFile){ o.book=OB_.parseBook(JSON.parse(fs.readFileSync(o.bookFile,'utf8'))); delete o.bookFile; } else if(o.useBook){ o.book=BOOKOBJ; delete o.useBook; } }
// mulberry32 with a hashed seed: neighbouring game numbers (1, 2, 3, ...) give unrelated random streams.
// (A plain LCG gives almost identical FIRST numbers for neighbouring seeds, which made the first book move
// the same in every game of a block and the games not independent.)
const rng=seed=>{let a=Math.imul((seed>>>0)+0x9e3779b9,2654435761)>>>0;return()=>{a=(a+0x6d2b79f5)>>>0;let t=a;t=Math.imul(t^(t>>>15),t|1);t^=t+Math.imul(t^(t>>>7),t|61);return((t^(t>>>14))>>>0)/4294967296}};
const base={maxNodes:Number(nodes),ultra:true,variety:true,varietyMargin:4,evalWeights:C.ULTRA_PROFILES[0].weights,tablebase:tb};
let stats_forced=0; const st={A:0,B:0,D:0,games:0,drawRep:0,drawQuiet:0,drawMax:0,capA:0,capB:0,winPliesA:[],plies:[]}; let g=Number(seed0); const t0=Date.now();
process.on('SIGINT',()=>{ console.log('\nStopped early.'); report(); process.exit(0); });
while((Date.now()-t0)/1000<Number(secs)){
  const aWhite=g%2===0, r=rng(g); let s=R.createState(); const rep=new Map(); let res=null; let reason='';
  const ttA=new T.TranspositionTable(18), ttB=new T.TranspositionTable(18); let plies=0, capA=0, capB=0;
  for(let ply=0;ply<240;ply++){ const gr=R.getResult(s); if(gr.over){res=gr;break;}
    let m; if(ply<(process.env.NOOPEN?0:4)){const lm=R.legalMoves(s);m=lm[Math.floor(r()*lm.length)];}
    else{ const isA=(s.turn===1)===aWhite; const side=isA?OA:OB; const o={...base,...side};
      if(side.forcedGuided && s.hand[s.turn]>0 && !R.legalMoves(s).some(x=>x.remove>=0)){
        let winners=null; for(let k=2;k<=side.forcedGuided;k++){ const ans=FM.canForceMillLimited(s,k,1500000); if(ans){winners=FM.forcedMillMoves(s,k);break;} if(ans===null)break; }
        if(winners&&winners.length){ stats_forced++; let bestM=null,bestS=-1e9; for(const w of winners){ const c=R.cloneState(s); R.applyMove(c,w.move); const sc=-S.findBestMove(c,{...base,maxNodes:Math.max(2000,Math.floor(Number(nodes)/winners.length)),history:rep,tt:new T.TranspositionTable(15),random:r}).score+r()*0.01; if(sc>bestS){bestS=sc;bestM=w.move;} }
          R.applyMove(s,bestM); plies++; const kk=R.positionKey(s); const nn=(rep.get(kk)||0)+1; rep.set(kk,nn); if(nn>=3){res={winner:0};reason='rep';break;} continue; } }
      if(side.greedyMill && s.hand[s.turn]>0){ const mills=R.legalMoves(s).filter(x=>x.remove>=0);
        if(mills.length){ let bestM=null,bestS=-1e9; for(const mm of mills){ const c=R.cloneState(s); R.applyMove(c,mm); const sc=-S.findBestMove(c,{...base,maxNodes:Math.max(2000,Math.floor(Number(nodes)/mills.length)),history:rep,tt:new T.TranspositionTable(15),random:r}).score+r()*0.01; if(sc>bestS){bestS=sc;bestM=mm;} }
          R.applyMove(s,bestM); plies++; const kk=R.positionKey(s); const nn=(rep.get(kk)||0)+1; rep.set(kk,nn); if(isA)capA++; else capB++; if(nn>=3){res={winner:0};reason='rep';break;} continue; } } if(side.openingNodes && s.hand[s.turn]>=8) o.maxNodes=side.openingNodes; delete o.openingNodes; delete o.greedyMill; delete o.forcedGuided;
      m=S.findBestMove(s,{...o,history:rep,tt:isA?ttA:ttB,random:r}).move; if(m.remove>=0){isA?capA++:capB++;} }
    R.applyMove(s,m); plies++; const k=R.positionKey(s); const n=(rep.get(k)||0)+1; rep.set(k,n); if(n>=3){res={winner:0};reason='rep';break;} }
  if(!res){res={winner:0};reason='max';} else if(res.winner===0&&!reason) reason='quiet';
  st.games++; st.capA+=capA; st.capB+=capB; st.plies.push(plies);
  if(res.winner===0){st.D++; if(reason==='rep')st.drawRep++; else if(reason==='max')st.drawMax++; else st.drawQuiet++;}
  else if((res.winner===1)===aWhite){st.A++; st.winPliesA.push(plies);} else st.B++;
  g++; if(st.games%20===0) console.log(`  ... ${st.games} games: A wins ${st.A}, B wins ${st.B}, draws ${st.D}`); }
report();
function report(){ const avg=a=>a.length?Math.round(a.reduce((x,y)=>x+y,0)/a.length):0;
console.log(`(forced-line moves played: ${stats_forced})`); console.log(`A=${ja} vs B=${jb} @${nodes} nodes | games ${st.games}: A wins ${st.A}, B wins ${st.B}, draws ${st.D} (rep ${st.drawRep}, quiet ${st.drawQuiet}, maxlen ${st.drawMax}) | draw rate ${(100*st.D/st.games).toFixed(0)}% | captures/game A ${(st.capA/st.games).toFixed(1)} B ${(st.capB/st.games).toFixed(1)} | avg plies ${avg(st.plies)}, A's wins ${avg(st.winPliesA)}`); }
