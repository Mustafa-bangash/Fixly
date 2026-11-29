import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import bcrypt from 'bcrypt';

// Load the real auth/OTP services against an isolated database boundary and a
// mail stub. No dotenv, live database, or email service is initialized.
const moduleUrl = code => `data:text/javascript,${encodeURIComponent(code)}`;
const appErrorUrl = import.meta.resolve('../src/utils/apperror.js');
let user, otp, sent, failMail;
function matches(record, where) {
  if(!record)return false;
  return Object.entries(where).every(([key,value]) => {
    if(value && typeof value==='object')return (!('gt' in value)||record[key]>value.gt)&&(!('lt' in value)||record[key]<value.lt)&&(!('lte' in value)||record[key]<=value.lte);
    return record[key]===value;
  });
}
const prisma={
  user:{findUnique:async()=>user,findFirst:async()=>user,update:async({data})=>{user.passwordHash=data.passwordHash;user.tokenVersion+=data.tokenVersion.increment;return user;}},
  otpCode:{
    findFirst:async()=>otp,count:async()=>0,
    create:async({data})=>{otp={id:'test-otp',isUsed:false,createdAt:new Date(),...data};return otp;},
    updateMany:async({where,data})=>{
      if(!matches(otp,where))return {count:0};
      for(const [key,value] of Object.entries(data))otp[key]=typeof value==='object' ? otp[key]+value.increment : value;
      return {count:1};
    },
  },
  $queryRaw:async()=>user?[{id:user.id}]:[],
  $transaction:async operation=>operation(prisma),
};
globalThis.recoveryDatabase=prisma;
globalThis.recoveryMail={
  sendVerificationEmail:async()=>{throw new Error('Unexpected verification email');},
  sendPasswordResetEmail:async(email,code)=>{sent.push({email,code});if(failMail)throw new Error('provider secret must not be logged');},
};
const otpSource=(await readFile(new URL('../src/services/otpService.js',import.meta.url),'utf8'))
 .replace('"bcrypt"',JSON.stringify(import.meta.resolve('bcrypt')))
 .replace('import { prisma } from "../config/prisma.js";','const prisma=globalThis.recoveryDatabase;')
 .replace('"../utils/apperror.js"',JSON.stringify(appErrorUrl));
const otpUrl=moduleUrl(otpSource);
const authSource=(await readFile(new URL('../src/services/authService.js',import.meta.url),'utf8'))
 .replace('"./providerModerationPolicy.js"',JSON.stringify(import.meta.resolve('../src/services/providerModerationPolicy.js')))
 .replace('"../utils/validators.js"',JSON.stringify(import.meta.resolve('../src/utils/validators.js')))
 .replace('"bcrypt"',JSON.stringify(import.meta.resolve('bcrypt')))
 .replace('"jsonwebtoken"',JSON.stringify(import.meta.resolve('jsonwebtoken')))
 .replace('import { prisma } from "../config/prisma.js";','const prisma=globalThis.recoveryDatabase;')
 .replace('"../utils/apperror.js"',JSON.stringify(appErrorUrl))
 .replace('"./otpService.js"',JSON.stringify(otpUrl))
 .replace('import { sendVerificationEmail,sendPasswordResetEmail  } from "./emailService.js";','const {sendVerificationEmail,sendPasswordResetEmail}=globalThis.recoveryMail;');
const service=await import(moduleUrl(authSource));
const generic={message:'If an eligible account exists with this email, a password reset code will be sent.'};
async function setup() {
 user={id:'test-customer',role:'CUSTOMER',email:'customer@example.com',isVerified:true,passwordHash:await bcrypt.hash('OldPassword123!',4),tokenVersion:0};
 otp=null;sent=[];failMail=false;
}

test('successful forgot-password sends an OTP and returns the neutral response',async()=>{
 await setup();assert.deepEqual(await service.requestPasswordReset(' CUSTOMER@example.com '),generic);
 assert.equal(sent.length,1);assert.equal(sent[0].email,user.email);assert.match(sent[0].code,/^\d{6}$/);
 assert.equal(otp.purpose,'PASSWORD_RESET');assert.equal(otp.attemptCount,0);
});
test('unknown and unverified accounts receive the same neutral response without email',async()=>{
 await setup();user=null;assert.deepEqual(await service.requestPasswordReset('unknown@example.com'),generic);assert.equal(sent.length,0);
 await setup();user.isVerified=false;assert.deepEqual(await service.requestPasswordReset(user.email),generic);assert.equal(sent.length,0);
});
test('invalid email is rejected before email delivery',async()=>{
 await setup();await assert.rejects(service.requestPasswordReset('invalid'),error=>error.status===400);assert.equal(sent.length,0);
});
test('mail failure preserves neutral response and does not log provider secrets',async()=>{
 await setup();failMail=true;const log=console.error;const entries=[];console.error=(...args)=>entries.push(args);
 try{assert.deepEqual(await service.requestPasswordReset(user.email),generic);assert.doesNotMatch(JSON.stringify(entries),/provider secret/);}
 finally{console.error=log;}
});
test('correct OTP changes password, consumes code, expires sessions and allows login with new password',async()=>{
 await setup();await service.requestPasswordReset(user.email);
 assert.deepEqual(await service.resetUserPassword({email:user.email,otp:sent[0].code,newPassword:'NewPassword123!'}),{message:'Password reset successfully'});
 assert.equal(await bcrypt.compare('NewPassword123!',user.passwordHash),true);assert.equal(otp.isUsed,true);assert.equal(user.tokenVersion,1);
 const previous={secret:process.env.JWT_SECRET,expires:process.env.JWT_EXPIRES_IN};
 process.env.JWT_SECRET='isolated-recovery-test-secret';process.env.JWT_EXPIRES_IN='1h';
 try{
  const login=await service.loginUser({identifier:user.email,password:'NewPassword123!',expectedRole:'CUSTOMER'});assert.equal(login.user.id,user.id);assert.equal(login.user.passwordHash,undefined);
  await assert.rejects(service.loginUser({identifier:user.email,password:'OldPassword123!',expectedRole:'CUSTOMER'}),error=>error.status===401);
 }finally{
  if(previous.secret===undefined)delete process.env.JWT_SECRET;else process.env.JWT_SECRET=previous.secret;
  if(previous.expires===undefined)delete process.env.JWT_EXPIRES_IN;else process.env.JWT_EXPIRES_IN=previous.expires;
 }
 await assert.rejects(service.resetUserPassword({email:user.email,otp:sent[0].code,newPassword:'AnotherPassword!'}),error=>error.status===400);
});
test('incorrect OTP leaves password unchanged and counts the attempt',async()=>{
 await setup();await service.requestPasswordReset(user.email);const old=user.passwordHash;
 const wrong=sent[0].code==='111111'?'222222':'111111';
 await assert.rejects(service.resetUserPassword({email:user.email,otp:wrong,newPassword:'NewPassword123!'}),error=>error.status===400);
 assert.equal(user.passwordHash,old);assert.equal(otp.attemptCount,1);assert.equal(otp.isUsed,false);
});
test('expired OTP is rejected without changing password',async()=>{
 await setup();await service.requestPasswordReset(user.email);otp.expiresAt=new Date(Date.now()-1);const old=user.passwordHash;
 await assert.rejects(service.resetUserPassword({email:user.email,otp:sent[0].code,newPassword:'NewPassword123!'}),error=>error.status===400);
 assert.equal(user.passwordHash,old);
});
test('backend enforces OTP format and password boundaries',async()=>{
 await setup();
 for(const input of [{otp:'abc123',newPassword:'ValidPassword'},{otp:'123456',newPassword:'short'},{otp:'123456',newPassword:'x'.repeat(73)}]){
  await assert.rejects(service.resetUserPassword({email:user.email,...input}),error=>error.status===400);
 }
});
