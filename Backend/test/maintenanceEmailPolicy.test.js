import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { emailConfiguration, remainingProviderQuota, quotaAllows, unsubscribeToken, verifyUnsubscribeToken, maintenanceEmailContent, safelyRetryable, retryDelay } from '../src/services/maintenanceEmailPolicy.js';
const env={BREVO_API_KEY:'fake',BREVO_SENDER_EMAIL:'sender@example.invalid',BREVO_MAINTENANCE_FOLDER_ID:'1',
 MAINTENANCE_UNSUBSCRIBE_SECRET:'s'.repeat(64),CLIENT_URL:'https://fixly.example',PUBLIC_API_ORIGIN:'https://api.fixly.example'};
test('live reminder delivery defaults off, initial cap 50 and essential reserve 250; unsafe config fails closed',()=>{
 assert.equal(emailConfiguration(env).enabled,false); assert.equal(emailConfiguration(env).limit,50); assert.equal(emailConfiguration(env).reserve,250);
 for(const changes of [{MAINTENANCE_EMAIL_DAILY_LIMIT:'NaN'},{MAINTENANCE_EMAIL_DAILY_LIMIT:'301'},{MAINTENANCE_EMAIL_ESSENTIAL_RESERVE:'0'},
 {CLIENT_URL:'javascript:alert(1)'},{PUBLIC_API_ORIGIN:'https://api.example/path'},{MAINTENANCE_UNSUBSCRIBE_SECRET:'short'}]) assert.throws(()=>emailConfiguration({...env,...changes}));
});
test('provider quota must be an unambiguous free email remaining-credit balance',()=>{
 assert.equal(remainingProviderQuota({plan:[{type:'free',creditsType:'sendLimit',credits:300}]}),300);
 for(const account of [{},{plan:[]},{plan:[{type:'sms',creditsType:'sendLimit',credits:300}]},{plan:[{type:'free',creditsType:'sendLimit',credits:'300'}]}])assert.throws(()=>remainingProviderQuota(account));
});
test('quota shared use, reminder cap, conservative pending reservations and reserve boundaries',()=>{
 const safe={total:0,reminders:0,remaining:300,pending:0,limit:50,reserve:250};
 assert.equal(quotaAllows(safe),true);
 for(const change of [{total:50},{reminders:50},{remaining:250},{remaining:251,pending:1},{limit:0}])assert.equal(quotaAllows({...safe,...change}),false);
 assert.equal(quotaAllows({...safe,total:49,reminders:49,remaining:251}),true);
});
test('unsubscribe credentials are scoped, tamper resistant and secret-specific',()=>{
 const id=randomUUID(),token=unsubscribeToken(id,env.MAINTENANCE_UNSUBSCRIBE_SECRET);
 assert.equal(verifyUnsubscribeToken(token,env.MAINTENANCE_UNSUBSCRIBE_SECRET),id);
 assert.equal(verifyUnsubscribeToken(token,'x'.repeat(64)),null);
 assert.equal(verifyUnsubscribeToken(token+'x',env.MAINTENANCE_UNSUBSCRIBE_SECRET),null);
 assert.equal(verifyUnsubscribeToken('invalid',env.MAINTENANCE_UNSUBSCRIBE_SECRET),null);
});
test('all templates escape catalog text, use fixed secure origins and label promotions',()=>{
 for(const kind of ['DIRECT','RELATED','SEASONAL']){
  const message=maintenanceEmailContent({id:randomUUID(),delivery:{cycle:{kind,rule:{targetCategoryId:'cat&1',targetSubcategoryId:'service?1',targetCategory:{name:'<script>private</script>'}}}}},emailConfiguration(env));
  assert.doesNotMatch(message.htmlContent,/<script>/); assert.match(message.htmlContent,/&lt;script&gt;/);
  assert.match(message.htmlContent,/categoryId=cat%261&amp;subcategoryId=service%3F1/);
  assert.match(message.htmlContent,/No request is submitted/);
  if(kind!=='DIRECT')assert.match(message.subject,/Optional promotion/);
 }
});
test('only explicit 429 rejection is retried, with bounded backoff',()=>{
 assert.equal(safelyRetryable(429),true);
 for(const code of [200,400,401,403,408,500,502,503,504])assert.equal(safelyRetryable(code),false);
 assert.equal(retryDelay(1),60000);assert.equal(retryDelay(2),120000);assert.ok(retryDelay(3)<=3600000);
});
