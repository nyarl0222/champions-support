// 二度押しを防ぐ操作
const ONCE_ACTS=new Set(['tsave','use','start','nextgame','bulkinline','bulkgo','recmemo','endgame','setres','flipres']);let LAST_TAP={act:null,at:0};
// 消した相手の6匹の控え(「元に戻す」用)
let OPP_UNDO=null;
// 消した戦績の控え(「元に戻す」用)
let REC_UNDO=null;
// タップなどの操作
// (index.html から読み込む。ファイルどうしは同じ global の名前を使う。読み込む順は index.html の <script> の順)
// ---------- 操作 ----------
document.addEventListener('click',ev=>{
  const pb=ev.target.closest('[data-pick]');if(pb&&pickCb){const cb=pickCb;closeSheet();cb(pb.dataset.pick);return;}
  if(ev.target===$('sheet')||ev.target===$('shX')){closeSheet();return;}
  if(ev.target===$('form')){closeForm();return;}
  if(ev.target===$('chat')){closeLayer('chat');return;}
  const tp=$('tip');if(tp&&!ev.target.closest('#tip')&&!ev.target.closest('[data-act="term"]'))tp.remove();
  const el=ev.target.closest('[data-act]');if(!el)return;
  const act=el.dataset.act,i=+el.dataset.i,B=S.battle;
  // 二度押し: 記録・行動の決定・対戦の開始などは、同じボタンを0.6秒のうちに2回押しても1回だけ(2回記録しない)
  if(ONCE_ACTS.has(act)){const now=Date.now();if(LAST_TAP.act===act&&now-LAST_TAP.at<600)return;LAST_TAP={act,at:now};}
  if(act==='opp')openOppSlot(i);
  else if(act==='oppclear'){OPP_UNDO={opp6:S.opp6.slice(),sampleOpp:S.sampleOpp,pick:S.pick,pickAt:S.pickAt};S.opp6=Array(6).fill(null);S.sampleOpp=false;S.pick=null;S.pickAt=null;rerender();
    if(OPP_UNDO.opp6.some(Boolean))toast('相手の6匹を消しました <button data-act="oppundo">元に戻す</button>',4000);}
  else if(act==='oppundo'){if(OPP_UNDO){Object.assign(S,OPP_UNDO);OPP_UNDO=null;save();rerender();const t=$('toast');if(t)t.remove();}}
  else if(act==='pickreset'){const r=pickResult();if(r){S.pick={sel:r.top.slice(),lead:r.lead,auto:true};save();rerender();toast('おすすめの選出に戻しました',2000);}}
  else if(act==='psel'){const p=S.pick;if(!p.sel.includes(i)&&p.sel.length>=3){toast('もう3匹選んでいます。入れ替えるときは、先に1匹外してください',2500);return;}p.auto=false;if(p.sel.includes(i))p.sel=p.sel.filter(x=>x!==i);else p.sel.push(i);if(!p.sel.includes(p.lead))p.lead=p.sel[0];buzz();rerender();}
  else if(act==='plead'){S.pick.lead=i;S.pick.auto=false;rerender();}
  else if(act==='start'){startBattle(false);S.hist=[];S.pickAt=null;save();location.hash='#battle';}
  else if(act==='newgame'){S.battle=null;S.pick=null;S.hist=[];save();location.hash='#pick';}
  else if(act==='turn'){pushHist('turn');B.turn=Math.max(1,B.turn+(+el.dataset.d));rerender();}
  else if(act==='act'){pushHist();const side=el.dataset.s,P=B[side],first=side==='op'&&P.active==null&&!B.opExit;if(side==='op')B.opExit=null;if(P.active!=null&&P.active!==i){switchOutFx(side,P.mons[P.active]);releaseTraps(side);resetMon(P.mons[P.active]);}
    if(P.active!==i){if(first)B.opLead=P.mons[i].species;P.active=i;const m=P.mons[i];m.seen=true;m.turns_in=1;m.boosts={};m.vol=[];m.last_move=null;addLog(`${side==='op'?'相手':'自分'}: ${nm(m.species)}が出てきた`);
      // 先発: 出たときの特性は、素早さの速い方から(おたがいに天気を変えるなら、遅い方の天気が残る)。自分のポケモンも倒れているときは、次の自分のポケモンが出てから
      if(first){const a=myActive();if(fasterSide()==='op'){entryEffects(side,m);entryEffects('me',a);}else{entryEffects('me',a);entryEffects(side,m);}}
      else{hazardsOnEntry(side,m);const o=B[side==='me'?'op':'me'],x=o.active==null?null:o.mons[o.active];if(side==='op'&&x&&x.hp<=0&&B.me.mons.some(y=>y.hp>0))B.entryPend=true;else{
        // ターンの途中で出てきたときは、天気などの残りのターンを、そのターンから数える
        const late=side==='op'&&!!(B.lateEot||{}).op;B.resolving=late;entryEffects(side,m);B.resolving=false;if(late)lateEot('op',m);}}
      if(side==='op')setTimeout(()=>{const r=$('recs');if(r&&r.getBoundingClientRect().top<0)r.scrollIntoView({behavior:SMOOTH(),block:'start'});},80);}
    B.sample=false;rerender();}
  // 出たときに画面に出た特性(なし: どれも出ていない → 残りの特性が1つなら、それに決まる)
  else if(act==='abask'){const q=B.abAsk;if(!q)return;pushHist();const op=B.op.mons[q.i],me=myActive(),v=el.dataset.v;B.abAsk=null;
    if(v){op.ability=v;RU.fieldAbility('op',op,v,B);const t=RU.onEntry('op',op,me,B,false,'相手','あなた');addLog(`相手の${nm(op.species)}の特性: ${abName(v)}${t.length?'('+t.join('、')+')':''}`);}
    else{op.abNot=(op.abNot||[]).concat(q.abs);const rest=[...new Set(sp(op.species).ab)].filter(a=>!op.abNot.includes(a));if(rest.length===1){op.ability=rest[0];addLog(`相手の${nm(op.species)}の特性は ${abName(rest[0])}(出たときに ほかの特性が出なかったので)`);}}
    rerender();}
  else if(act==='tmega'){formCtx.mega=el.dataset.v||null;drawTurnForm();}
  else if(act==='tact'){const v=el.dataset.v;
    if(v==='__other'){const m=oppActive();openSheet('相手の技',moveItems(sp(m.base).pool||[],m.species),k=>{if(!formCtx.moveList.includes(k))formCtx.moveList.unshift(k);formCtx.opAct=k;formCtx.firstManual=false;setTimeout(drawTurnForm,50);});}
    else{formCtx.opAct=formCtx.opAct===v?null:v;formCtx.opAuto=false;formCtx.hitSel={};formCtx.actedSel={};formCtx.firstManual=false;formCtx.opCh=[];formCtx.opMiss=false;formCtx.opCont=false;formCtx.opHits=null;formCtx.subBroke={};formCtx.abEv=(formCtx.abEv||[]).filter(x=>x.startsWith('me:'));if(v!=='__switch'&&!RU.fx(v).pivot)formCtx.swTo=null;drawTurnForm();
      // 相手の行動を選んだら、次に入れるHPの欄へ送る(交代先を選ぶときは送らない)
      // 交代先が1匹しかありえないなら、それを選んでおく
      if(v==='__switch'&&formCtx.opAct==='__switch'&&formCtx.swTo==null){const B=S.battle,cur=oppActive(),cand=B.op.mons.map((m,j)=>j).filter(j=>B.op.mons[j]!==cur&&opCanCome(B,B.op.mons[j]));if(cand.length===1){formCtx.swTo=cand[0];drawTurnForm();}}
      if(formCtx.opAct&&v!=='__switch'){const q=$('tHPq');if(q&&q.scrollIntoView)setTimeout(()=>q.scrollIntoView({behavior:SMOOTH(),block:'start'}),60);}}}
  else if(act==='tabst'){formCtx.myAbSt=formCtx.myAbSt===el.dataset.v?null:el.dataset.v;drawTurnForm();}
  else if(act==='tabev'){const v=el.dataset.v,a=formCtx.abEv||[];formCtx.abEv=a.includes(v)?a.filter(x=>x!==v):a.concat(v);drawTurnForm();}
  else if(act==='tsub'){formCtx.subBroke=Object.assign({},formCtx.subBroke,{[el.dataset.s]:el.dataset.v==='1'});drawTurnForm();}
  else if(act==='thits'){const k=el.dataset.s==='me'?'myHits':'opHits',v=+el.dataset.v;formCtx[k]=formCtx[k]===v?null:v;drawTurnForm();}
  else if(act==='trevive'){formCtx.revive=Object.assign({},formCtx.revive,{[el.dataset.s]:+el.dataset.v});drawTurnForm();}
  else if(act==='tgone'){formCtx.rev.gone=el.dataset.v==='1';drawTurnForm();}
  else if(act==='tsw'){formCtx.swTo=+el.dataset.v;drawTurnForm();}
  else if(act==='tfirst'){formCtx.first=el.dataset.v;formCtx.firstManual=true;drawTurnForm();}
  else if(act==='tch'){const k=el.dataset.s==='me'?'myCh':'opCh',v=+el.dataset.i;formCtx[k]=formCtx[k].includes(v)?formCtx[k].filter(x=>x!==v):formCtx[k].concat(v);drawTurnForm();}
  else if(act==='tmiss'){const k=el.dataset.s==='me'?'myMiss':'opMiss';formCtx[k]=!formCtx[k];drawTurnForm();}
  else if(act==='tcont'){const k=el.dataset.s==='me'?'myCont':'opCont';formCtx[k]=!formCtx[k];drawTurnForm();}
  else if(act==='tfd'){const v=+el.dataset.v;formCtx.myForceTo=formCtx.myForceTo===v?null:v;drawTurnForm();}
  else if(act==='thitsel'){formCtx.hitSel=Object.assign({},formCtx.hitSel,{[el.dataset.s]:el.dataset.v==='1'});drawTurnPreview();saveTurnDraft();}
  else if(act==='tlong'){formCtx.long=Object.assign({},formCtx.long,{[el.dataset.k]:el.dataset.v==='1'});drawTurnForm();}
  else if(act==='tacted'){formCtx.actedSel=Object.assign({},formCtx.actedSel,{[el.dataset.s]:el.dataset.v==='1'});drawTurnPreview();saveTurnDraft();}
  else if(act==='tfat'){const s=el.dataset.s,v=el.dataset.v==='1',f=formCtx.fat=Object.assign({},formCtx.fat);if(f[s]===v)delete f[s];else f[s]=v;drawTurnForm();}
  else if(act==='tconf'){const s=el.dataset.s;formCtx.confEnd=Object.assign({},formCtx.confEnd,{[s]:!(formCtx.confEnd||{})[s]});drawTurnForm();}
  else if(act==='tmoody'){const s=el.dataset.s,k=el.dataset.k,v=el.dataset.v,q=Object.assign({},(formCtx.moody||{})[s]);q[k]=q[k]===v?null:v;if(q.up&&q.up===q.dn)q[k==='up'?'dn':'up']=null;formCtx.moody=Object.assign({},formCtx.moody,{[s]:q});drawTurnForm();}
  else if(act==='tforce'){formCtx.forceTo=+el.dataset.v;drawTurnForm();}
  else if(act==='tpv'){const v=+el.dataset.v;formCtx.myPivotTo=formCtx.myPivotTo===v?null:v;drawTurnForm();}
  else if(act==='tnoact'){formCtx.myNoAct=!formCtx.myNoAct;drawTurnForm();}
  else if(act==='tberry'){const k=el.dataset.s;formCtx.berry[k]=!formCtx.berry[k];drawTurnForm();}
  else if(act==='ttrap'){const k=el.dataset.s;formCtx.trapChip[k]=formCtx.trapChip[k]===false?undefined:false;formCtx.trapBranch=Object.assign({},formCtx.trapChip);drawTurnForm();}
  else if(act==='trev'){const k=el.dataset.k,v=el.dataset.v;
    if(v==='__other')openSheet('相手の持ち物',itemItems(),x=>{if(formCtx)formCtx.rev.item=x==='_none'?null:x;setTimeout(drawTurnForm,50);});
    else{formCtx.rev[k]=formCtx.rev[k]===v?null:v;drawTurnForm();}}
  else if(act==='boost'){pushHist('boost-'+el.dataset.s);const P=B[el.dataset.s],m=P.mons[P.active],k=el.dataset.k;m.boosts[k]=Math.max(-6,Math.min(6,(m.boosts[k]||0)+(+el.dataset.d)));rerender();}
  else if(act==='vol'){pushHist('vol');const P=B[el.dataset.s],m=P.mons[P.active],k=el.dataset.k;if(m.vol.includes(k))m.vol=m.vol.filter(x=>x!==k);else RU.startVol(el.dataset.s,m,k,B);rerender();}
  else if(act==='cond'){pushHist('cond');const c=B[el.dataset.s].conds,k=el.dataset.k;const n=c[k]||0,mx=k==='spikes'?3:k==='toxicspikes'?2:1,P=B[el.dataset.s],u=P.condUntil=P.condUntil||{};if(n>=mx){delete c[k];delete u[k];}else{c[k]=n+1;const d={reflect:5,lightscreen:5,auroraveil:5,safeguard:5,tailwind:4}[k];if(d)u[k]=RU.untilOf(B,d);}rerender();}
  // 手で入れた場の効果は、このターンに始まったものとして残りのターンを数える
  else if(act==='tr'){pushHist();B.trickroom=!B.trickroom;B.trUntil=B.trickroom?RU.untilOf(B,5):null;rerender();}
  else if(act==='grav'){pushHist();B.gravity=!B.gravity;B.gravityUntil=B.gravity?RU.untilOf(B,5):null;rerender();}
  else if(act==='nomega'){B.noMega=!B.noMega;rerender();}
  else if(act==='panel'){S.ui=S.ui||{};S.ui.panel=el.dataset.k;save();if(LAST&&S.battle&&!S.battle.over)renderPanel();else renderBattle();if(el.dataset.scroll){const t=$('bctl');if(t)t.scrollIntoView({behavior:SMOOTH(),block:'start'});}}
  else if(act==='settings')openSettings();
  else if(act==='guidebattle'){S.guideBattle=true;save();rerender();}
  else if(act==='guideturn'){S.guideTurn=true;save();drawTurnForm();}
  else if(act==='chatclear'){CHAT=[];try{sessionStorage.removeItem('chat');}catch(e){}X.mem={};const c=chatCtx();CHAT.push({a:X.help(c)});drawChat(X.defaultChips(c));}
  else if(act==='reloadapp'){flushSave();location.reload();}
  else if(act==='recopen')openRecord(el.dataset.id);
  else if(act==='recmemo'){const r=(S.records||[]).find(x=>x.id===(formCtx&&formCtx.recId));if(r){r.memo=($('recMemo').value||'').slice(0,500);save();toast('メモを保存しました',1800);}}
  else if(act==='recfilter'){REC_FILTER=el.dataset.v||null;REC_ALL=false;rerender();}
  else if(act==='recall'){REC_ALL=!REC_ALL;rerender();}
  else if(act==='exportcsv')exportRecordsCSV();
  else if(act==='errclear'){S.errLog=[];save();openSettings();}
  else if(act==='guideagain'){S.guideDone=false;S.guideBattle=false;S.guideTurn=false;save();closeForm();location.hash='#pick';rerender();toast('選出の画面の上に、使い方を出しました',2500);}
  else if(act==='pref'){let v=el.dataset.v;if(v==='true')v=true;else if(v==='false')v=false;PREF[el.dataset.k]=v;try{localStorage.setItem(PKEY,JSON.stringify(PREF));}catch(e){}applyPrefs();openSettings();keepAwake(view()==='battle'&&!!S.battle);}
  else if(act==='qfill'){const t=$(el.dataset.t);if(t){t.value=el.dataset.v;t.dispatchEvent(new Event('input',{bubbles:true}));}
    // 先に動いて倒したなら、相手は動けていない
    if(el.dataset.t==='tOA'&&el.dataset.v==='0'&&formCtx&&formCtx.first==='me'&&!formCtx.opAct){formCtx.opAct='__status';for(const b of document.querySelectorAll('#tActC [data-act="tact"]'))b.classList.toggle('on',b.dataset.v==='__status');}}
  else if(act==='bulk')openBulk();
  else if(act==='bulkgo')saveBulk();
  else if(act==='bulkinline'){const r=bulkParse(($('bulkInline')||{}).value||'');if(!r.list.length){toast('ポケモンの名前を読み取れませんでした'+(r.bad.length?`: ${esc(badText(r.bad))}`:''),4000);return;}
    S.opp6=r.list.concat(Array(6-r.list.length).fill(null));S.sampleOpp=false;S.pick=null;S.pickAt=Date.now();rerender();buzz();scrollToPick();if(r.bad.length)toast(`読み取れなかった名前: ${esc(badText(r.bad))}`,4500);else if(r.forms.length)toast(formText(r.forms),5000);}
  else if(act==='opp6set'){const o=RECENT6[i];if(o){S.opp6=o.slice(0,6);S.sampleOpp=false;S.pick=null;S.pickAt=Date.now();closeForm();rerender();buzz();}}
  else if(act==='guideok'){S.guideDone=true;rerender();}
  else if(act==='pedit'){PARTY_OPEN=PARTY_OPEN===i?null:i;renderParty();}
  else if(act==='addmove'){const m=oppActive();openSheet('使ってきた技',moveItems(sp(m.base).pool||[],m.species),k=>{pushHist();if(!m.moves.includes(k))m.moves.push(k);m.last_move=k;rerender();});}
  else if(act==='unmove'){pushHist();const m=oppActive();m.moves=m.moves.filter(x=>x!==el.dataset.id);if(m.last_move===el.dataset.id)m.last_move=null;rerender();}
  else if(act==='oitem'){const m=oppActive();openSheet('相手の持ち物',itemItems(),k=>{pushHist();m.item=k==='_none'?null:k;m.itemGone=false;rerender();});}
  else if(act==='rec')openForm(el.dataset.k);
  else if(act==='fclose'){if(formKind==='turn'&&S.turnDraft)S.turnDraft.dismissed=true;closeForm();}
  else if(act==='fsave')saveForm();
  else if(act==='fspe'){oppActive().obs.push(snapshot('spe',{first:el.dataset.k}));S.battle.sample=false;closeForm();rerender();}
  else if(act==='delobs'){pushHist();oppActive().obs.splice(i,1);rerender();}
  else if(act==='use'){buzz();doUse(el.dataset.k,el.dataset.id);}
  else if(act==='reform'){const t=$('toast');if(t)t.remove();if(!reopenTurn())toast('入れ直せませんでした(ほかの操作をしたあとです)。「1つ戻す」を使ってください',3000);}
  else if(act==='draftdel'){S.turnDraft=null;rerender();}
  else if(act==='covpick'){const o=coveragePicks()[+el.dataset.i];if(o){S.pick={sel:o.slots.slice(),lead:o.slots[0],auto:false};rerender();toast(`選出を ${esc(nm(S.team[o.slots[0]].species))}先発・${o.slots.slice(1).map(i=>esc(nm(S.team[i].species))).join('・')} にしました`,2500);}}
  else if(act==='pickopt'){const pr=pickResult(),o=pr&&pr.pickWin&&pr.pickWin[+el.dataset.i];if(o){S.pick={sel:o.slots.slice(),lead:o.slots[0],auto:false};rerender();toast(`選出を ${esc(nm(S.team[o.slots[0]].species))}先発・${o.slots.slice(1).map(i=>esc(nm(S.team[i].species))).join('・')} にしました`,2500);}}
  // 次の対戦へ: 前の相手の6匹は消す(同じ相手なら「名前でまとめて入れる」の「最近当たった6匹」から1回で戻せる)
  else if(act==='nextgame'){S.battle=null;S.pick=null;S.hist=[];S.opp6=Array(6).fill(null);S.sampleOpp=false;S.pickAt=null;save();location.hash='#pick';rerender();setTimeout(()=>{const i=$('bulkInline');if(i)i.scrollIntoView({block:'center'});},100);}
  else if(act==='flipres'){const B2=S.battle;B2.over=B2.over==='win'?'lose':'win';if(!B2.recDeleted)saveRecord(B2.over,false);rerender();}
  else if(act==='setres'){const B2=S.battle;B2.over=el.dataset.v;saveRecord(B2.over,false);rerender();}
  else if(act==='delrec'){const B2=S.battle;S.records=(S.records||[]).filter(r=>r.id!==B2.recId);B2.recId=null;B2.recDeleted=true;rerender();}
  else if(act==='saverec'){const B2=S.battle;if(B2.over&&B2.over!=='draw')saveRecord(B2.over,false);rerender();}
  else if(act==='delrecid'){const all=S.records||[],ix=all.findIndex(r=>r.id===el.dataset.id);if(ix<0)return;
    // 押しまちがいに備えて、消した記録はすぐなら「元に戻す」で戻せる
    REC_UNDO={rec:all[ix],ix,battle:!!(S.battle&&S.battle.recId===el.dataset.id)};
    S.records=all.filter(r=>r.id!==el.dataset.id);if(REC_UNDO.battle){S.battle.recId=null;S.battle.recDeleted=true;}save();rerender();
    toast('記録を1つ消しました <button data-act="recundo">元に戻す</button>',5000);}
  else if(act==='recundo'){const u=REC_UNDO;REC_UNDO=null;if(!u)return;const R=S.records||[];if(!R.some(r=>r.id===u.rec.id))R.splice(Math.min(u.ix,R.length),0,u.rec);S.records=R;
    if(u.battle&&S.battle&&S.battle.recDeleted){S.battle.recId=u.rec.id;S.battle.recDeleted=false;}save();rerender();const t=$('toast');if(t)t.remove();}
  else if(act==='clearrec'){if(confirm('戦績をすべて消しますか?(元に戻せません)')){S.records=[];if(S.battle)S.battle.recId=null;rerender();}}
  else if(act==='exportrec'){exportRecords();}
  else if(act==='exportrecgh')exportRecordsGH();
  else if(act==='importrec')openRecordsImport();
  else if(act==='recimpok'){const r=importRecords($('fTxt').value);if(typeof r==='string'){$('fErr').textContent=r;return;}closeForm();rerender();toast(`${r.add}戦を取り込みました(全部で${r.total}戦)`,3000);}
  else if(act==='endgame'){openSheet('対戦を終える',[{id:'win',label:'勝ちで記録(相手の降参・時間切れなど)',key:'かち'},{id:'lose',label:'負けで記録(降参・時間切れなど)',key:'まけ'},{id:'none',label:'記録しないで終える',key:'きろくしない'}],k=>{
      const B2=S.battle;if(!B2)return;if(k==='none'){S.battle=null;S.pick=null;S.hist=[];save();location.hash='#pick';rerender();return;}
      pushHist();B2.over=k;B2.overManual=true;saveRecord(k,false);rerender();});}
  else if(act==='tsave'){buzz();saveTurn();}
  else if(act==='chat')openChat();
  else if(act==='cclose')closeLayer('chat');
  else if(act==='upd')checkUpdate(true);
  else if(act==='updnow')applyUpdate();
  else if(act==='cask')ask(el.dataset.q);
  else if(act==='why')toggleWhy(el,i);
  else if(act==='whychat'){const c=LAST&&LAST.cands[i];if(c)openChat(whyQ(c));}
  else if(act==='term')showTip(el,el.dataset.q);
  else if(act==='undo'){const u=undo();save();rerender();
    if(u)toast(`${u.from!=null&&u.to<u.from?`ターン${u.to}の記録を取り消しました`:'1つ前に戻しました'}${REDO.length?' <button data-act="redo">やり直す</button>':''}`,4000);}
  else if(act==='redo'){if(redo()){save();rerender();toast('やり直しました',1800);}}
  else if(act==='umove'){const m=oppActive();const k=el.dataset.id;if(!m.moves.includes(k))m.moves.push(k);rerender();}
  else if(act==='imp')openImport();
  else if(act==='exp')openExport();
  else if(act==='impgo'){const r=parseShowdown($('fTxt').value);if(!r.team.length){$('fErr').textContent='読み込めるポケモンがありませんでした'+(r.bad.length?'(わからない名前: '+r.bad.slice(0,5).join(', ')+')':'');return;}
    r.team.forEach((t,j)=>{S.team[j]=t;});S.pick=null;closeForm();rerender();
    if(r.bad.length||r.conv)setTimeout(()=>{$('v-party').insertAdjacentHTML('afterbegin',`<p class="warn">${r.bad.length?'読み込めなかったもの: '+esc(r.bad.slice(0,8).join(', '))+'。':''}${r.conv?'努力値の数字は能力ポイント(8で1)に換算しました。':''}</p>`);},0);}
  else if(act==='copy'){const tx=$('fTxt').value;try{navigator.clipboard.writeText(tx).then(()=>{$('fErr').textContent='コピーしました';},()=>{$('fTxt').select();$('fErr').textContent='コピーできませんでした。文字を選んでコピーしてください';});}catch(e){$('fTxt').select();$('fErr').textContent='文字を選んでコピーしてください';}}
  else if(act==='tsp')openSheet('ポケモンを選ぶ',speciesItems(),k=>{const s=sp(k);S.team[i]={species:k,ability:s.ab[0],moves:[],mega:null,item:null,nature:'serious',sp:{hp:0,atk:0,def:0,spa:0,spd:0,spe:0}};S.pick=null;rerender();});
  else if(act==='titem'){const t=S.team[i];openSheet('持ち物',itemItems(),k=>{t.item=k==='_none'?null:k;const st=t.item&&D.items[t.item].mega;t.mega=st?(st.find(x=>sp(x)&&sp(x).base===t.species)||null):null;rerender();});}
  else if(act==='tmv'){const t=S.team[i],j=+el.dataset.j;openSheet('技を選ぶ',moveItems(sp(t.species).pool||[],t.species),k=>{t.moves[j]=k;rerender();});}
  else if(act==='resetteam'){S.team=sampleTeam();S.pick=null;rerender();}
  else if(act==='tfix'){const t=S.team[i],k=el.dataset.k;t.fix=(t.fix||[]).includes(k)?t.fix.filter(x=>x!==k):(t.fix||[]).concat(k);rerender();}
  else if(act==='teamsave'){const def=S.team.slice(0,3).map(t=>nm(t.species)).join('・');const name=(prompt('保存する名前',def)||'').trim();if(!name)return;
    S.teams=(S.teams||[]).filter(x=>x.name!==name).concat({name:name.slice(0,30),team:JSON.parse(JSON.stringify(S.team)),at:Date.now()}).slice(-10);rerender();toast('保存しました',1500);}
  else if(act==='teamload'){const x=(S.teams||[])[i];if(x&&confirm(`「${x.name}」を呼び出しますか?(いまのパーティは置きかわります)`)){S.team=JSON.parse(JSON.stringify(x.team));S.pick=null;PARTY_OPEN=null;rerender();}}
  else if(act==='teamdel'){const x=(S.teams||[])[i];if(x&&confirm(`「${x.name}」を消しますか?`)){S.teams.splice(i,1);rerender();}}
  else if(act==='shareurl')shareTeam();
  else if(act==='expnotes')openNotesExport();
  else if(act==='impnotes')openNotesImport();
  else if(act==='notesimpok'){const r=importNotes($('fTxt').value);if(typeof r==='string'){$('fErr').textContent=r;return;}closeForm();rerender();toast(`${r}匹にメモ・固定を入れました`,3000);}
});
// 「なぜ?」: AIに聞くと同じ答えを、カードのすぐ下に開く(もう一度押すと閉じる)
const whyQ=c=>(c.kind==='move'?mvn(c.id):nm(c.mon.species))+'はなぜ?';
function toggleWhy(el,i){
  const card=el.closest('.hero,.alt');if(!card)return;const nx=card.nextElementSibling;
  if(nx&&nx.classList.contains('whyin')){const same=nx.dataset.i===String(i);nx.remove();if(same)return;}
  const c=LAST&&LAST.cands[i];if(!c)return;let r;
  try{r=X.answer(whyQ(c),chatCtx());}catch(e){console.warn('why',e);r={html:'<p>うまく説明できませんでした。</p>'};}
  card.insertAdjacentHTML('afterend',`<div class="whyin" data-i="${i}">${r.html}<div class="row"><button class="btn sm" data-act="whychat" data-i="${i}">AIに聞くで続ける</button><button class="btn sm" data-act="whyclose">閉じる</button></div></div>`);
}
document.addEventListener('click',ev=>{const b=ev.target.closest('[data-act="whyclose"]');if(b){const w=b.closest('.whyin');if(w)w.remove();}});
// 用語の説明を、押したところの近くに出す
function showTip(el,q){
  const old=$('tip');if(old){const same=old.dataset.q===q;old.remove();if(same)return;}
  const t=X.term&&X.term(q);if(!t)return;
  const r=el.getBoundingClientRect(),w=Math.min(320,innerWidth-24);
  document.body.insertAdjacentHTML('beforeend',`<div class="tip" id="tip" role="tooltip" data-q="${esc(q)}" style="width:${w}px"><b>${esc(t.term)}</b> ${esc(t.text)}</div>`);
  const tip=$('tip');tip.dataset.y=scrollY;const left=Math.max(12,Math.min(innerWidth-w-12,r.left+r.width/2-w/2));let top=r.bottom+8;if(top+tip.offsetHeight>innerHeight-80)top=Math.max(8,r.top-tip.offsetHeight-8);
  tip.style.left=left+'px';tip.style.top=top+'px';
}
addEventListener('scroll',()=>{const t=$('tip');if(t&&Math.abs(scrollY-(+t.dataset.y||0))>60)t.remove();},{passive:true});
// 行動を決める(「これにした」「これ」)。おすすめの何位を選んだかを残して、ターンの結果を入れる画面を開く
function doUse(k,id){
  const B=S.battle;if(!B)return null;
  if(LAST&&LAST.cands&&!B.sample&&k!=='recharge'){const cs=LAST.cands;
    const j=cs.findIndex(c=>k==='move'?(c.kind==='move'&&c.id===id):(c.kind==='switch'&&String(c.mi)===String(id)));
    if(j>=0)B.dec=(B.dec||[]).concat({t:B.turn,top:cs[0].name,pick:cs[j].name,rank:j+1,p:Math.round(cs[j].p*1000)/1000,forced:!!LAST.forced}).slice(-80);}
  const ctx=useAction(k,id);rerender();
  if(ctx&&oppActive()&&!S.battle.over){ctx.k=k;ctx.id=id;openTurnForm(ctx);}
  return ctx;
}
// 夜の分析(GitHubの pipeline/teams)に置く2つのファイル: パーティ(Showdown形式)と、役割のメモ(変えない持ち物・技)
function notesJSON(){const fixed={},roles={};S.team.forEach(t=>{if((t.fix||[]).length)fixed[t.species]=t.fix.slice();if(t.note)roles[t.species]=t.note;});
  return JSON.stringify({memo:'パーティの役割(分析で変えないもの)。fixed: ポケモンごとに変えない持ち物・技のID',fixed,roles,oneMega:oneMegaOn()},null,2);}
function openNotesExport(){formKind='exp';$('fmT').textContent='夜の分析用に書き出す';
  const ta=(id,v,r)=>`<textarea id="${id}" rows="${r}" readonly style="width:100%;font:13px/1.4 ui-monospace,monospace;border-radius:10px;border:1px solid var(--line);background:var(--bg);color:var(--ink);padding:8px">${esc(v)}</textarea>`;
  $('fmB').innerHTML=`<div class="frm"><p class="note">GitHubのリポジトリの pipeline/teams に、この2つを置くと、次の夜の自己対戦がこのパーティを分析します(メモの「固定」は変えずに試します)。</p>
   <b>pipeline/teams/my_team.txt</b>${ta('fTxt',exportShowdown(),10)}<button class="btn sm" data-act="copy">パーティをコピー</button>
   <b>pipeline/teams/my_team.notes.json</b>${ta('fTxt2',notesJSON(),10)}<button class="btn sm" data-act="copy2">メモをコピー</button><p class="note" id="fErr" role="alert"></p></div>`;
  openLayer('form');}
document.addEventListener('click',ev=>{const el=ev.target.closest('[data-act="copy2"]');if(!el)return;const tx=$('fTxt2').value;try{navigator.clipboard.writeText(tx).then(()=>{$('fErr').textContent='コピーしました';},()=>{$('fTxt2').select();});}catch(e){$('fTxt2').select();}});
// 夜の分析用のメモ(my_team.notes.json)を取り込む: ポケモンごとの「固定」と役割のメモ、メガストーン持ちは1匹までの設定
function openNotesImport(){formKind='notesimp';$('fmT').textContent='メモを取り込む';
  $('fmB').innerHTML=`<div class="frm"><p class="note">GitHub の pipeline/teams/my_team.notes.json の中身を貼り付けてください。同じポケモンに「固定」と役割のメモを入れます。</p>
   <textarea id="fTxt" rows="10" style="width:100%;font:13px/1.4 ui-monospace,monospace;border-radius:10px;border:1px solid var(--line);background:var(--bg);color:var(--ink);padding:8px" placeholder='{"fixed":{"meowscarada":["choiceband","lowkick"]},"roles":{...},"oneMega":true}'></textarea>
   <p class="warn" id="fErr" role="alert"></p><div class="two"><button class="btn" data-act="fclose">やめる</button><button class="btn pri" data-act="notesimpok">取り込む</button></div></div>`;
  openLayer('form');}
function importNotes(txt){
  let j;try{j=JSON.parse(txt);}catch(e){return '読み込めませんでした(JSONの形ではありません)';}
  if(!j||typeof j!=='object')return '読み込めませんでした';
  const fixed=j.fixed||{},roles=j.roles||{};let n=0;
  const baseOf=x=>(sp(x)||{}).base||x;
  for(const t of S.team){const k=Object.keys(fixed).find(x=>baseOf(x)===baseOf(t.species)),r=Object.keys(roles).find(x=>baseOf(x)===baseOf(t.species));
    if(k){t.fix=(fixed[k]||[]).map(String).filter(x=>D.moves[x]||D.items[x]);}
    if(r&&typeof roles[r]==='string')t.note=roles[r].slice(0,200);
    if(k||r)n++;}
  if(typeof j.oneMega==='boolean')S.oneMega=j.oneMega;
  return n||'このパーティのポケモンのメモがありませんでした';
}
// 開いた・閉じた折りたたみを覚えておく(描き直しても同じ見た目にする)。最初から開いているものは、閉じたことを '-名前' で覚える
document.addEventListener('toggle',ev=>{const d=ev.target;if(!d||!d.dataset||!d.dataset.keep)return;const k=d.dataset.keep;
  if(d.open){KEEP.add(k);KEEP.delete('-'+k);}else{KEEP.delete(k);KEEP.add('-'+k);}},true);
// 分析の表は、開いたときに計算する(開いたものは、描き直しても開いたまま)
const AN_OPEN=new Set();
document.addEventListener('toggle',ev=>{const d=ev.target;if(!d||!d.dataset||!d.dataset.an)return;const k=d.dataset.an;
  if(d.open){AN_OPEN.add(k);const b=d.querySelector('.anb');if(b&&!b.innerHTML)setTimeout(()=>{b.innerHTML=anBody(k);},20);}else AN_OPEN.delete(k);},true);
document.addEventListener('change',ev=>{
  const el=ev.target;
  if(el.dataset&&(el.dataset.hp==='op'||el.dataset.hpn==='op')&&+el.value===0&&S.battle){pushHist();S.battle.log=(S.battle.log||[]).concat({t:S.battle.turn,s:`相手の${nm(oppActive().species)}をたおした`});S.ui=S.ui||{};S.ui.panel='op';renderBattle();save();toast('相手をたおしました。次に出てきた相手をタップしてください',3000);return;}
  if((el.id==='fMove'||el.id==='tOp')&&el.value==='__other'){const m=oppActive();openSheet('相手の技',moveItems(sp(m.base).pool||[],m.species),k=>{const o=document.createElement('option');o.value=k;o.textContent=mvn(k);el.insertBefore(o,el.firstChild);el.value=k;el.dispatchEvent(new Event('change',{bubbles:true}));});return;}
  if(el.id==='fMove'&&formKind==='def'&&$('fItem')){$('fItem').closest('label').outerHTML=opItemSelect('fItem',el.value);return;}
  if(el.dataset&&el.dataset.sel==='gone'){pushHist();oppActive().itemGone=el.checked;rerender();return;}
  if(el.dataset&&el.dataset.note!=null){S.team[+el.dataset.note].note=el.value.trim().slice(0,200);save();return;}
  if(el.dataset&&el.dataset.sel==='onemega'){S.oneMega=el.checked;S.pick=null;rerender();return;}
  if(el.dataset&&el.dataset.spi!=null){const t=S.team[+el.dataset.spi];t.sp[el.dataset.k]=Math.max(0,Math.min(32,Math.round(+el.value||0)));rerender();return;}
  const s=el.closest('[data-sel]');if(!s)return;const k=s.dataset.sel,B=S.battle,v=s.value||null;
  if(B&&['status','ability','weather','terrain'].includes(k))pushHist();
  if(k==='status'){const P=B[s.dataset.s];P.mons[P.active].status=v;}
  else if(k==='mega'){pushHist();const side=s.dataset.s,P=B[side],m=P.mons[P.active];
    if(v){if(side==='op')applyOppMega(m,v);else{m.species=v;m.mega=true;}entryEffects(side,m,true);}
    else{m.species=m.base;m.mega=false;if(m.preMega){Object.assign(m,m.preMega);delete m.preMega;}}}
  else if(k==='ability'){oppActive().ability=v;}
  else if(k==='weather'){B.weather=v;B.weatherUntil=v?RU.untilOf(B,5):null;}else if(k==='terrain'){B.terrain=v;B.terrainUntil=v?RU.untilOf(B,5):null;}
  else if(k==='tab')S.team[+s.dataset.i].ability=v;
  else if(k==='tnat')S.team[+s.dataset.i].nature=v||'serious';
  else if(k==='tmega'){const t=S.team[+s.dataset.i];t.mega=v;if(v){const st=K.stoneOf(v);if(st)t.item=st;}}
  rerender();
});
document.addEventListener('input',ev=>{
  if(ev.target.id==='shQ'){drawSheet();return;}
  if(ev.target.id==='bulkT'){bulkPreview();return;}
  const id=ev.target.id,TW={tOR:'tOA',tOA:'tOR',tMR:'tMA',tMA:'tMR'};
  if(TW[id]){const o=$(TW[id]);if(o&&ev.target.value!=='')o.value=ev.target.value;if(formCtx&&formKind==='turn'){formCtx.touched[id[1]==='O'?'op':'me']=true;schedTurnPreview();saveTurnDraft();}return;}
  if((id==='tOB'||id==='tMB')&&formCtx&&formKind==='turn'){clearTimeout(formCtx.redrawT);formCtx.redrawT=setTimeout(()=>{if(formKind==='turn')drawTurnForm();},250);return;}
  const ds=ev.target.dataset||{},side=ds.hp||ds.hpn;if(!side)return;
  const P=S.battle[side],m=P.mons[P.active],mx=+ev.target.max;let v=+ev.target.value;if(ev.target.value===''||!(v>=0))return;v=Math.min(mx,Math.round(v));const h=v/mx;pushHist('hp-'+side);m.hp=h;
  $('hpb-'+side).style.width=(h*100)+'%';$('hpb-'+side).style.background=hpCol(h);
  const twin=document.querySelector(ds.hp?`[data-hpn="${side}"]`:`[data-hp="${side}"]`);if(twin)twin.value=v;
  renderRecs();save();
});
// 押せる箱(パーティのカードなど)は、Enter・スペースでも押せるようにする
document.addEventListener('keydown',ev=>{if((ev.key==='Enter'||ev.key===' ')&&ev.target.matches&&ev.target.matches('[role="button"][data-act]')){ev.preventDefault();ev.target.click();}});
// 相手の6匹を入れたら、おすすめの選出が見えるところへ送る
function scrollToPick(){setTimeout(()=>{const h=[...document.querySelectorAll('#v-pick h2')].find(x=>/あなたの選出/.test(x.textContent));if(h)h.scrollIntoView({behavior:SMOOTH(),block:'start'});},80);}
// 相手の6匹の欄で「完了」を押したら入れる
document.addEventListener('keydown',ev=>{if(ev.key==='Enter'&&!ev.isComposing&&ev.target&&ev.target.id==='bulkInline'){ev.preventDefault();const b=document.querySelector('[data-act="bulkinline"]');if(b)b.click();}});
// 数字の欄を押したら中身を全部選ぶ(そのまま打てば入れ替わる。消す手間を省く)
document.addEventListener('focusin',ev=>{const t=ev.target;if(t&&t.tagName==='INPUT'&&t.type==='number'&&t.select)setTimeout(()=>{try{t.select();}catch(e){}},0);});
// ターンの結果: 相手のHPで「次へ」を押すと自分のHPへ、自分のHPで「完了」を押すと記録する
document.addEventListener('keydown',ev=>{if(ev.key!=='Enter'||ev.isComposing||formKind!=='turn')return;const id=ev.target&&ev.target.id;
  if(id==='tOA'){const n=$('tMA');if(n){ev.preventDefault();n.focus();n.select&&n.select();}}else if(id==='tMA'){const b=document.querySelector('[data-act="tsave"]');if(b){ev.preventDefault();b.click();}}});
document.addEventListener('keydown',ev=>{if(ev.key==='Escape'){const id=layers[layers.length-1];if(id==='sheet')closeSheet();else if(id==='form')closeForm();else if(id)closeLayer(id);}});
window.addEventListener('hashchange',()=>{if(S)readTeamHash();show();});

// 動作確認用(端末の中の状態を読むだけ)
window.__app={get S(){return S;},get LAST(){return LAST;},rerender:()=>rerender(),
  // 画面の自動テスト用(tools/ui_smoke.py など)
  T:{get K(){return K;},get CF(){return CF;},sp,slotSpec,fieldNow,maxHPOf,inferOf,opMaxRange}};
