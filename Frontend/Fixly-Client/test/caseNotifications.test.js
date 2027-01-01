import { backModule } from './helpers/customerBack.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers';
import { readFile } from 'node:fs/promises';
import { transformWithOxc } from 'vite';
const url = code => `data:text/javascript,${encodeURIComponent(code)}`;
const hooks = url(['useEffect','useRef','useState'].map(n=>`export const ${n}=(...a)=>globalThis.noticeUI.${n}(...a);`).join('\n'));
const api = url(['getCaseNotifications','markCaseNotificationRead'].map(n=>`export const ${n}=(...a)=>globalThis.noticeAPI.${n}(...a);`).join('\n'));
async function load(path) {
  let source=await readFile(new URL(path,import.meta.url),'utf8');
  const replacements={'../../components/common/CustomerBack.jsx': backModule, react:hooks,'react-redux':url('export const useSelector=()=>({id:"viewer"});'),'react-router-dom':url("export const Link='a'; export const useLocation=()=>({});"),'../../store/authSlice.js':url('export const selectCurrentUser=()=>null;'),'../../api/caseNotificationApi.js':api,'../../hooks/useCaseUpdates.js':url('export const useCaseUpdates=(id,set)=>{globalThis.noticeUI.refresh=()=>set(v=>v+1);};'),'../../utils/caseDashboard.js':import.meta.resolve('../src/utils/caseDashboard.js'),'../../utils/caseNotifications.js':import.meta.resolve('../src/utils/caseNotifications.js')};
  for(const [a,b]of Object.entries(replacements))source=source.replace(`'${a}'`,JSON.stringify(b));
  const {code}=await transformWithOxc(source,'Notifications.jsx',{jsx:{runtime:'automatic'}});
  return import(url(code.replace(/from (["'])react\/jsx-runtime\1/g,`from ${JSON.stringify(import.meta.resolve('react/jsx-runtime'))}`)));
}
const {CaseNotifications}=await load('../src/pages/complaints/CaseNotificationsPage.jsx');
const {default:Badge}=await load('../src/components/notifications/CaseNotificationLink.jsx');
function nodes(n,p){if(Array.isArray(n))return n.flatMap(x=>nodes(x,p));if(!n||typeof n!=='object')return [];return [...(p(n)?[n]:[]),...nodes(n.props?.children,p)];}
function text(n){return Array.isArray(n)?n.map(text).join(' ').replace(/\s+/g,' ').trim():n?.props?text(n.props.children):typeof n==='string'||typeof n==='number'?String(n):'';}
const notice=()=>({id:'notification',source:'COMPLAINT',caseId:'case',eventKind:'COMPLAINT_SUBMITTED',isRead:false,createdAt:'2026-12-11T22:00:00Z'});
function harness({Component=CaseNotifications,role='customer',data:initial,failure,readFailure}={}){
 let cursor=0,tree,data=initial??{notifications:[notice()],unreadCount:1,pagination:{total:1,totalPages:2}};
 const slots=[],effects=[],calls=[];
 globalThis.noticeAPI={getCaseNotifications:async(...args)=>{calls.push({kind:'get',args});if(failure)throw failure;return data;},markCaseNotificationRead:async(...args)=>{calls.push({kind:'read',args});if(readFailure)throw readFailure;data={...data,notifications:data.notifications.map(n=>({...n,isRead:true})),unreadCount:0};return{id:args[0],isRead:true};}};
 globalThis.noticeUI={useState(initial){const i=cursor++;if(!(i in slots))slots[i]=initial;return[slots[i],v=>{slots[i]=typeof v==='function'?v(slots[i]):v;}];},useRef(initial){return slots[cursor++]??={current:initial};},useEffect(fn,deps){const i=cursor++,old=slots[i];if(old&&deps.every((v,j)=>v===old.deps[j]))return;old?.cleanup?.();const entry={deps};slots[i]=entry;effects.push(()=>{entry.cleanup=fn();});}};
 const render=()=>{cursor=0;tree=Component({role,userId:'viewer'});effects.splice(0).forEach(f=>f());return tree;};render();
 return{render,calls,flush:async()=>{await new Promise(r=>setImmediate(r));return render();},setData:v=>{data=v;},unmount:()=>slots.forEach(s=>s?.cleanup?.()),text:()=>text(tree),nodes:p=>nodes(tree,p),button:label=>nodes(tree,n=>n.type==='button'&&text(n)===label)[0]};
}
test('inbox renders safe case links, persisted read state and timezone',async()=>{
 const h=harness({role:'provider'});assert.match(h.text(),/Loading notifications/);await h.flush();
 assert.match(h.text(),/1 unread/);assert.match(h.text(),/Complaint submitted/);
 assert.ok(h.nodes(n=>n.type==='a').some(n=>n.props.to==='/provider/cases/COMPLAINT/case'));
 await h.button('Mark as read').props.onClick();h.render();await h.flush();
 assert.match(h.text(),/0 unread/);assert.equal(h.button('Mark as read'),undefined);
 assert.deepEqual(h.calls.find(c=>c.kind==='read').args[0],'notification');h.unmount();
});
test('notification filters, pagination and real-time invalidations recover through REST',async()=>{
 const h=harness();await h.flush();
 h.nodes(n=>n.type==='select')[0].props.onChange({target:{value:'UNREAD'}});h.render();await h.flush();assert.equal(h.calls.at(-1).args[0].state,'UNREAD');
 h.button('Next').props.onClick();h.render();await h.flush();assert.equal(h.calls.at(-1).args[0].page,2);
 const count=h.calls.length;globalThis.noticeUI.refresh();h.render();await h.flush();assert.equal(h.calls.length,count+1);h.unmount();
});
test('errors do not show server secrets; retries and empty results remain usable',async()=>{
 const failed=harness({failure:new Error('private description')});await failed.flush();assert.ok(failed.button('Retry loading notifications'));assert.ok(!failed.text().includes('private description'));failed.unmount();
 const empty=harness({data:{notifications:[],unreadCount:0,pagination:{total:0,totalPages:0}}});await empty.flush();assert.match(empty.text(),/No notifications match/);empty.unmount();
 const read=harness({readFailure:new Error('unknown')});await read.flush();await read.button('Mark as read').props.onClick();read.render();assert.match(read.text(),/repeating this action is safe/);assert.ok(read.button('Mark as read'));read.unmount();
});
test('unread badge is recipient-bound and refreshes rather than trusting event payloads',async()=>{
 const h=harness({Component:Badge});await h.flush();assert.equal(h.nodes(n=>n.type==='a')[0].props['aria-label'],'Case notifications, 1 unread');
 h.setData({notifications:[],unreadCount:0,pagination:{total:0,totalPages:0}});globalThis.noticeUI.refresh();h.render();await h.flush();assert.equal(h.nodes(n=>n.type==='a')[0].props['aria-label'],'Case notifications, 0 unread');h.unmount();
});
test('shared socket transport scopes by session and reconciles reconnect, foreground and offline gaps',async()=>{
 let source=await readFile(new URL('../src/services/caseUpdates.js',import.meta.url),'utf8');
 const sockets=[];globalThis.noticeSocketIO=(...args)=>{const handlers=new Map();const socket={args,handlers,connected:false,on(n,fn){handlers.set(n,fn);return this;},connect(){this.connected=true;return this;},removeAllListeners(){handlers.clear();},disconnect(){this.connected=false;}};sockets.push(socket);return socket;};
 source=source.replace("'socket.io-client'",JSON.stringify(url('export const io=(...a)=>globalThis.noticeSocketIO(...a);'))).replace("'../api/axiosInstance.js'",JSON.stringify(url("export default {defaults:{baseURL:'https://fixly.example/api'}};")));
 const {subscribeCaseUpdates}=await import(url(source));
 const saved={window:globalThis.window,document:globalThis.document,setTimeout:globalThis.setTimeout,clearTimeout:globalThis.clearTimeout,setInterval:globalThis.setInterval,clearInterval:globalThis.clearInterval};
 const timeouts=new Map(),intervals=new Map();let serial=0;
 globalThis.window=Object.assign(new EventTarget(),{location:{origin:'https://app.example'}});globalThis.document=Object.assign(new EventTarget(),{visibilityState:'visible'});
 globalThis.setTimeout=fn=>{timeouts.set(++serial,fn);return serial;};globalThis.clearTimeout=id=>timeouts.delete(id);globalThis.setInterval=fn=>{intervals.set(++serial,fn);return serial;};globalThis.clearInterval=id=>intervals.delete(id);
 const flush=()=>{for(const [id,fn]of timeouts){timeouts.delete(id);fn();}};
 try{
  let a=0,b=0,next=0;const offA=subscribeCaseUpdates('one',()=>a++),offB=subscribeCaseUpdates('one',()=>b++);
  assert.equal(sockets.length,1);assert.equal(sockets[0].args[0],'https://fixly.example/case-updates');assert.equal(sockets[0].args[1].withCredentials,true);
  sockets[0].handlers.get('cases:ready')({});flush();assert.equal(a,1);assert.equal(b,1);
  sockets[0].handlers.get('emergencies:changed')({private:'ignored'});sockets[0].handlers.get('cases:changed')({});flush();assert.equal(a,2);
  sockets[0].handlers.get('cases:ready')({});flush();assert.equal(a,3);
  window.dispatchEvent(new Event('online'));flush();assert.equal(a,4);
  for(const fn of intervals.values())fn();flush();assert.equal(a,5);
  offA();sockets[0].handlers.get('cases:changed')({});flush();assert.equal(a,5);assert.equal(b,6);
  let inbox=0;
  const offInbox=subscribeCaseUpdates('one',()=>inbox++,'messages');
  sockets[0].handlers.get('messages:changed')({});sockets[0].handlers.get('messages:changed')({});flush();
  assert.equal(inbox,1);assert.equal(b,6);
  sockets[0].handlers.get('alerts:changed')({});sockets[0].handlers.get('alerts:changed')({});flush();assert.equal(inbox,1);assert.equal(b,7);
  sockets[0].handlers.get('cases:ready')({});flush();assert.equal(inbox,2);assert.equal(b,8);offInbox();
  const offNext=subscribeCaseUpdates('two',()=>next++);assert.equal(sockets[0].connected,false);offB();assert.equal(sockets[1].connected,true);
  sockets[1].handlers.get('cases:ready')({});flush();assert.equal(next,1);offNext();assert.equal(intervals.size,0);assert.equal(sockets[1].connected,false);
 }finally{Object.assign(globalThis,saved);}
});
test('notification API uses only authorized list and idempotent read endpoints',async()=>{
 const calls=[];globalThis.notificationTransport={get:async(...a)=>{calls.push(a);return{data:{}};},post:async(...a)=>{calls.push(a);return{data:{}};}};
 const source=(await readFile(new URL('../src/api/caseNotificationApi.js',import.meta.url),'utf8')).replace("'./axiosInstance.js'",JSON.stringify(url('export default {get:(...a)=>globalThis.notificationTransport.get(...a),post:(...a)=>globalThis.notificationTransport.post(...a)};')));
 const client=await import(url(source)),signal=new AbortController().signal;
 await client.getCaseNotifications({state:'UNREAD'},signal);assert.deepEqual(calls.pop(),['/case-notifications',{params:{state:'UNREAD'},signal}]);
 await client.markCaseNotificationRead('id',signal);assert.deepEqual(calls.pop(),['/case-notifications/id/read',{}, {signal}]);
});

test('lifecycle notifications use safe summaries and route to the correct workflow', async () => {
  const { lifecyclePath, lifecycleSummary } = await import('../src/utils/lifecycleAlerts.js');
  for (const eventKind of ['OFFER', 'OFFER_REVISED']) {
    assert.equal(lifecyclePath({ eventKind, requestId: 'a&b' }), '/requests?request=a%26b');
  }
  const bookingId = 'booking', claimId = 'claim';
  for (const eventKind of ['TRAVELLING', 'ARRIVED', 'REPAIR_STARTED', 'OUTCOME', 'PAYMENT_PROPOSED', 'CASH_RECEIVED']) {
    assert.equal(lifecyclePath({ eventKind, bookingId }), '/bookings/booking/tracking');
    assert.notEqual(lifecycleSummary(eventKind)[0], 'Service update');
  }
  assert.equal(lifecyclePath({ eventKind: 'WARRANTY_ACTIVE', bookingId }), '/warranties#booking');
  assert.equal(lifecyclePath({ eventKind: 'REVISIT_PROPOSE', bookingId, claimId }), '/warranties#booking');
  assert.equal(lifecyclePath({ eventKind: 'PARTS_QUOTE', bookingId, claimId }), '/warranties/booking/claims/claim/tracking');
});
