import test from 'node:test';
import assert from 'node:assert/strict';
import { emergencyNotificationPath, emergencyNotificationLabels } from '../src/utils/emergencyNotifications.js';
const id='40f02ecb-17bf-454d-8d4e-4c2561bf9a45';
test('notification links are scoped to supported role/view and fixed application routes',()=>{
 const item=view=>({available:true,target:{view,id}});
 assert.equal(emergencyNotificationPath(item('PROVIDER_REQUEST'),'provider'),'/provider/job/'+id);
 assert.equal(emergencyNotificationPath(item('PROVIDER_BOOKING'),'provider'),'/provider/bookings/'+id);
 assert.equal(emergencyNotificationPath(item('CUSTOMER_OFFERS'),'customer'),'/requests?request='+id);
 assert.equal(emergencyNotificationPath(item('CUSTOMER_OFFERS'),'provider'),null);
 assert.equal(emergencyNotificationPath(item('PROVIDER_BOOKING'),'customer'),null);
 assert.equal(emergencyNotificationPath({available:false,target:{view:'PROVIDER_REQUEST',id}},'provider'),null);
 assert.equal(emergencyNotificationPath({available:true,target:{view:'https://evil.invalid',id}},'provider'),null);
 assert.equal(emergencyNotificationPath({available:true,target:{view:'PROVIDER_REQUEST',id:'../private'}},'provider'),null);
 assert.equal(Object.keys(emergencyNotificationLabels).length,4);
 assert.match(emergencyNotificationLabels.NO_BIDS, /without pending offers/);
});

test('REST transport uses authenticated list/detail/read shapes without accepting recipient identity',async()=>{
 const {readFile}=await import('node:fs/promises');
 const url=code=>'data:text/javascript,'+encodeURIComponent(code);
 const calls=[];
 globalThis.emergencyTransport={get:async(...args)=>{calls.push(['get',...args]);return{data:{}};},post:async(...args)=>{calls.push(['post',...args]);return{data:{}};}};
 try{
  const source=(await readFile(new URL('../src/api/emergencyNotificationApi.js',import.meta.url),'utf8')).replace("'./axiosInstance.js'",JSON.stringify(url('export default {get:(...a)=>globalThis.emergencyTransport.get(...a),post:(...a)=>globalThis.emergencyTransport.post(...a)};')));
  const client=await import(url(source)),signal=new AbortController().signal;
  await client.getEmergencyNotifications(2,signal);
  assert.deepEqual(calls.pop(),['get','/emergency-notifications',{params:{page:2,limit:10},signal}]);
  await client.getEmergencyNotification(id,signal);
  assert.deepEqual(calls.pop(),['get','/emergency-notifications/'+id,{signal}]);
  await client.readEmergencyNotification(id,signal);
  assert.deepEqual(calls.pop(),['post','/emergency-notifications/'+id+'/read',{}, {signal}]);
 }finally{delete globalThis.emergencyTransport;}
});
