import { backModule, renderBack } from './helpers/customerBack.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { transformWithOxc } from 'vite';
import { forgotPasswordSchema, resetPasswordSchema } from '../src/schemas/authSchemas.js';

const moduleUrl=code=>`data:text/javascript,${encodeURIComponent(code)}`;
const apiUrl=moduleUrl((await readFile(new URL('../src/api/axiosInstance.js',import.meta.url),'utf8'))
 .replace("'axios'",JSON.stringify(import.meta.resolve('axios'))).replace('import.meta.env.VITE_API_URL','undefined'));
const {default:api}=await import(apiUrl);
const authApiUrl=moduleUrl((await readFile(new URL('../src/api/authApi.js',import.meta.url),'utf8')).replace("'./axiosInstance.js'",JSON.stringify(apiUrl)).replace("'./liveLocationApi.js'", JSON.stringify('data:text/javascript,export function stopLocationSharingOnLogout() {}')));
const hooks=moduleUrl(`export const useState=v=>globalThis.recoveryUI.useState(v);export const useRef=v=>globalThis.recoveryUI.useRef(v);`);
const forms=moduleUrl(`export const useForm=o=>globalThis.recoveryUI.useForm(o);export const useWatch=()=>globalThis.recoveryUI.email;`);
const router=moduleUrl(`export const Link='a';export const useLocation=()=>globalThis.recoveryUI.location;export const useNavigate=()=>globalThis.recoveryUI.navigate;`);
const redux=moduleUrl(`export const useDispatch=()=>globalThis.recoveryUI.dispatch;export const useSelector=fn=>fn(globalThis.recoveryUI.state);`);
const auth=moduleUrl(`export const clearUser=()=>({type:'auth/clearUser'});export const selectCurrentUser=s=>s.auth.user;`);
const layout=moduleUrl(`export default function Layout({children}){return children;}`);
async function loadPage(name){
 let code=await readFile(new URL(`../src/pages/auth/${name}.jsx`,import.meta.url),'utf8');
 for(const [specifier,url] of Object.entries({
  '../../components/common/CustomerBack.jsx':backModule,react:hooks,'react-hook-form':forms,'react-router-dom':router,'react-redux':redux,
  '@hookform/resolvers/zod':import.meta.resolve('@hookform/resolvers/zod'),
  '../../components/auth/AuthControls.jsx':moduleUrl("export const inputStyle='',secondaryLink='',submitStyle='';"),
  '../../api/authApi.js':authApiUrl,'../../store/authSlice.js':auth,
  '../../schemas/authSchemas.js':import.meta.resolve('../src/schemas/authSchemas.js'),
  '../../utils/authNavigation.js':import.meta.resolve('../src/utils/authNavigation.js'),
  '../../utils/routes.js':import.meta.resolve('../src/utils/routes.js'),'../../layouts/AuthLayout.jsx':layout,
 }))code=code.replace(`'${specifier}'`,JSON.stringify(url));
 const transformed=await transformWithOxc(code,`${name}.jsx`,{jsx:{runtime:'automatic'}});
 return (await import(moduleUrl(transformed.code.replace(/from (["'])react\/jsx-runtime\1/g,`from ${JSON.stringify(import.meta.resolve('react/jsx-runtime'))}`)))).default;
}
const Forgot=await loadPage('ForgotPasswordPage');const Reset=await loadPage('ResetPasswordPage');
function all(node,predicate){
 if(Array.isArray(node))return node.flatMap(child=>all(child,predicate));
 if(!node||typeof node!=='object')return [];
 return [...(predicate(node)?[node]:[]),...all(node.props?.children,predicate)];
}
const text=node=>typeof node==='string'?node:Array.isArray(node)?node.map(text).join(' '):node?.props?text(node.props.children):'';
function harness(Page,{email='',user=null}={}){
 const slots=[];let cursor=0,tree,formOptions,working=0,resetCount=0;
 const calls=[],navigation=[],actions=[];let respond=async()=>({message:'Password reset successfully'});
 api.defaults.adapter=async config=>{calls.push(config);return {data:await respond(config),status:200,statusText:'OK',headers:{},config};};
 const state={auth:{user}};
 const ui={
  location:{state:email?{email}:null},state,email,
  navigate:(...args)=>navigation.push(args),dispatch:action=>actions.push(action),
  useState(initial){const index=cursor++;if(!(index in slots))slots[index]=initial;return [slots[index],value=>{slots[index]=typeof value==='function'?value(slots[index]):value;}];},
  useRef(initial){const index=cursor++;return slots[index] ||= {current:initial};},
  useForm(options){formOptions=options;return {
   control:{},register:()=>({}),handleSubmit:callback=>callback,watch:()=>email,reset:()=>resetCount++,formState:{errors:{},isSubmitting:working>0},
  };},
 };
 function render(){cursor=0;globalThis.recoveryUI=ui;tree=renderBack(Page());return tree;}
 render();
 return {
  render,calls,navigation,actions,
  get tree(){return tree;},get defaults(){return formOptions.defaultValues;},get resetCount(){return resetCount;},
  respond(fn){respond=fn;},
  async submit(data){working++;render();const form=all(tree,node=>node.type==='form')[0];try{return await form.props.onSubmit(data);}finally{working--;render();}},
 };
}
const input={email:'customer@example.com',otp:'123456',newPassword:'NewPassword123!',confirmPassword:'NewPassword123!'};
const reject=(status,message)=>{throw {response:{status,data:{message}}};};

test('recovery schemas validate email, six digits, exact password bounds and confirmation',()=>{
 assert.equal(forgotPasswordSchema.safeParse({email:'invalid'}).success,false);
 assert.equal(forgotPasswordSchema.safeParse({email:' customer@example.com '}).success,true);
 for(const change of [{email:'invalid'},{otp:'12345'},{otp:'abc123'},{newPassword:'short'},{newPassword:'x'.repeat(73)},{confirmPassword:'different'}])assert.equal(resetPasswordSchema.safeParse({...input,...change}).success,false);
 for(const length of [8,72])assert.equal(resetPasswordSchema.safeParse({...input,newPassword:'x'.repeat(length),confirmPassword:'x'.repeat(length)}).success,true);
});

test('forgot password posts normalized email and offers neutral OTP navigation',async()=>{
 const h=harness(Forgot);await h.submit({email:' CUSTOMER@example.com '});
 assert.equal(h.calls[0].url,'/auth/forgot-password');assert.equal(h.calls[0].method,'post');assert.equal(h.calls[0].withCredentials,true);
 assert.deepEqual(JSON.parse(h.calls[0].data),{email:'customer@example.com'});
 assert.match(text(h.tree),/If an eligible account exists/);assert.doesNotMatch(text(h.tree),/reset link|link was sent/i);
 const link=all(h.tree,node=>node.type==='a'&&node.props.to==='/reset-password')[0];assert.deepEqual(link.props.state,{email:'customer@example.com'});
});

test('unknown email uses the same neutral success UI',async()=>{
 const h=harness(Forgot);h.respond(async()=>({message:'If an eligible account exists with this email, a password reset code will be sent.'}));
 await h.submit({email:'unknown@example.com'});assert.match(text(h.tree),/If an eligible account exists/);assert.equal(h.navigation.length,0);
});

test('forgot password prevents duplicate requests and shows a loading state',async()=>{
 const h=harness(Forgot);let finish;h.respond(()=>new Promise(resolve=>{finish=resolve;}));
 const pending=h.submit({email:input.email});await Promise.resolve();
 assert.match(text(h.render()),/Requesting code/);
 await h.submit({email:input.email});assert.equal(h.calls.length,1);
 finish({message:'Accepted'});await pending;
});

test('network, server and rate-limit failures remain retryable without claiming email delivery',async()=>{
 for(const status of [undefined,500,429]){
  const h=harness(Forgot);h.respond(async()=>status?reject(status,'Please try again later'):Promise.reject(new Error('network')));
  await h.submit({email:input.email});assert.ok(all(h.tree,node=>node.props?.role==='alert').length);assert.doesNotMatch(text(h.tree),/Enter Reset Code/);
  h.respond(async()=>({message:'Accepted'}));await h.submit({email:input.email});assert.match(text(h.tree),/Enter Reset Code/);
 }
});

test('successful reset posts only required fields and redirects to login after confirmation',async()=>{
 const h=harness(Reset,{email:input.email,user:{email:input.email}});await h.submit(input);
 assert.equal(h.calls[0].url,'/auth/reset-password');assert.equal(h.calls[0].method,'post');
 assert.deepEqual(JSON.parse(h.calls[0].data),{email:input.email,otp:input.otp,newPassword:input.newPassword});
 assert.equal(h.resetCount,1);assert.deepEqual(h.actions,[{type:'auth/clearUser'}]);
 assert.equal(h.navigation[0][0],'/login');assert.match(h.navigation[0][1].state.message,/reset successfully/);
 assert.doesNotMatch(JSON.stringify(h.navigation),/123456|NewPassword123/);
});

test('wrong and expired OTPs retain the reset form and never redirect',async()=>{
 for(const message of ['Invalid reset code','Invalid or expired reset code','Too many incorrect attempts. Request a new code.']){
  const h=harness(Reset);h.respond(async()=>reject(400,message));await h.submit(input);
  assert.match(text(h.tree),new RegExp(message.replace(/[.]/g,'\\.')));assert.equal(h.navigation.length,0);assert.equal(h.resetCount,0);
 }
});

test('reset duplicates are suppressed; backend unavailability cannot show success',async()=>{
 const h=harness(Reset);let finish;h.respond(()=>new Promise(resolve=>{finish=resolve;}));
 const pending=h.submit(input);await Promise.resolve();assert.match(text(h.render()),/Resetting password/);
 await h.submit(input);assert.equal(h.calls.length,1);finish({message:'Password reset successfully'});await pending;
 const offline=harness(Reset);offline.respond(async()=>{throw new Error('network');});await offline.submit(input);
 assert.match(text(offline.tree),/check your connection/);assert.equal(offline.navigation.length,0);
});

test('reset supports refresh and direct visits without persisting OTP or passwords',()=>{
 const restored=harness(Reset,{email:input.email});assert.deepEqual(restored.defaults,{email:input.email,otp:'',newPassword:'',confirmPassword:''});
 const direct=harness(Reset);assert.equal(direct.defaults.email,'');assert.equal(direct.defaults.otp,'');
 assert.ok(all(direct.tree,node=>node.type==='input'&&node.props.id==='email').length);
});

test('password visibility toggles preserve the existing form pattern',()=>{
 const h=harness(Reset);
 assert.equal(all(h.tree,node=>node.type==='input'&&node.props.id==='newPassword')[0].props.type,'password');
 all(h.tree,node=>node.type==='button'&&node.props['aria-label']==='Show new password')[0].props.onClick();h.render();
 assert.equal(all(h.tree,node=>node.type==='input'&&node.props.id==='newPassword')[0].props.type,'text');
});
