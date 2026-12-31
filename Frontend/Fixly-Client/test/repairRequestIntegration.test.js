import { backModule, renderBack } from './helpers/customerBack.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { transformWithOxc } from 'vite';
import { categoryFromContext, emergencyFromContext, validateDraft, validateMedia, formatMediaSize, MAX_FILE_SIZE, confirmedSubmission } from '../src/utils/repairRequest.js';

const url=code=>`data:text/javascript,${encodeURIComponent(code)}`;
const source=path=>readFile(new URL(path,import.meta.url),'utf8');
const apiUrl=url((await source('../src/api/axiosInstance.js')).replace("'axios'",JSON.stringify(import.meta.resolve('axios'))).replace('import.meta.env.VITE_API_URL','undefined'));
const {default:api}=await import(apiUrl);
const repairApiUrl=url((await source('../src/api/repairRequestApi.js')).replace('"./axiosInstance.js"',JSON.stringify(apiUrl)));
const customerRequestsUrl=url((await source('../src/utils/customerRequests.js')).replace("'../api/repairRequestApi.js'",JSON.stringify(repairApiUrl)));
const profileApiUrl=url((await source('../src/api/profileApi.js')).replace("'./axiosInstance.js'",JSON.stringify(apiUrl)));
const hooks=url(`export const useState=v=>globalThis.repairUI.useState(v);export const useRef=v=>globalThis.repairUI.useRef(v);export const useEffect=(fn,deps)=>globalThis.repairUI.useEffect(fn,deps);`);
const router=url(`export { generatePath } from '${import.meta.resolve('react-router-dom')}';export const useLocation=()=>globalThis.repairUI.location;export const useNavigate=()=>globalThis.repairUI.navigate;export const Link='a';`);
const redux=url(`const dispatch=()=>{};export const useDispatch=()=>dispatch;export const useSelector=fn=>fn({auth:{user:{id:'customer-1',role:'CUSTOMER',fullName:'Customer'}}});`);
const auth=url(`export const selectCurrentUser=s=>s.auth.user;export const restoreSession=()=>({type:'restoreSession'});`);
const progressTransformed=await transformWithOxc(await source('../src/components/ProgressSteps.jsx'),'ProgressSteps.jsx',{jsx:{runtime:'automatic'}});
const progressUrl=url(progressTransformed.code.replace(/from (["'])react\/jsx-runtime\1/g,`from ${JSON.stringify(import.meta.resolve('react/jsx-runtime'))}`));
const uiSource=(await source('../src/components/repair-requests/RepairRequestUI.jsx'))
 .replace("'../../utils/repairRequest.js'", JSON.stringify(import.meta.resolve('../src/utils/repairRequest.js'))).replace("'react'",JSON.stringify(import.meta.resolve('react'))).replace("'../ProgressSteps.jsx'",JSON.stringify(progressUrl));
const uiTransformed=await transformWithOxc(uiSource,'RepairRequestUI.jsx',{jsx:{runtime:'automatic'}});
const uiUrl=url(uiTransformed.code.replace(/from (["'])react\/jsx-runtime\1/g,`from ${JSON.stringify(import.meta.resolve('react/jsx-runtime'))}`));
const presentation=await import(uiUrl);

const providerApiUrl=url((await source('../src/api/providerRequestApi.js')).replace("'./axiosInstance.js'",JSON.stringify(apiUrl)));
const locationFields=url(`export default function ServiceLocationFields({children,address,changeAddress,disabled,savedAddress,addressValidation,pinValidation}){
 const el=(type,props)=>({type,props});
 return el('section',{children:[children,addressValidation,pinValidation,
  el('textarea',{id:'detailedAddress',value:address,disabled,onChange:event=>changeAddress(event.target.value)}),
  savedAddress && el('button',{children:'Use my saved address',onClick:()=>changeAddress(savedAddress)})
 ]});
}`);
async function compile(path,extra={}){
 let code=await source(path);
 const mapping={ '../../components/common/CustomerBack.jsx': backModule, '../../components/common/ServicePhoto.jsx': url('export default function ServicePhoto(){return null;}'), '../../components/location/ServiceLocationFields.jsx':locationFields,'../../utils/serviceLocation.js':import.meta.resolve('../src/utils/serviceLocation.js'),'../../api/providerRequestApi.js':providerApiUrl,'../../utils/customerRequests.js':customerRequestsUrl,'../../components/repair-requests/RepairRequestUI.jsx':uiUrl,react:hooks,'react-router-dom':router,'react-redux':redux,'../../api/repairRequestApi.js':repairApiUrl,'../../api/profileApi.js':profileApiUrl,'../../store/authSlice.js':auth,'../../utils/routes.js':import.meta.resolve('../src/utils/routes.js'),'../../utils/serviceCategories.js':import.meta.resolve('../src/utils/serviceCategories.js'),'../../utils/repairRequest.js':import.meta.resolve('../src/utils/repairRequest.js'),...extra};
 for(const [specifier,target]of Object.entries(mapping))code=code.replace(`'${specifier}'`,JSON.stringify(target));
 const result=await transformWithOxc(code,path,{jsx:{runtime:'automatic'}});
 return (await import(url(result.code.replace(/from (["'])react\/jsx-runtime\1/g,`from ${JSON.stringify(import.meta.resolve('react/jsx-runtime'))}`)))).default;
}
const Page=await compile('../src/pages/repair-requests/CreateRepairRequestPage.jsx');
const Emergency=await compile('../src/pages/customer/EmergencyPage.jsx');
const Dashboard=await compile('../src/pages/customer/CustomerDashboardPage.jsx', { '../../api/bookingApi.js': url('export const listBookings=async()=>({bookings:[]});') });
const Marketing=await compile('../src/components/landing/Services.jsx',{
 '../utils/routes.js':import.meta.resolve('../src/utils/routes.js'),
 '../common/ServicePhoto.jsx':url(`export default function Image(){return null;}`),
 './landingContent.js':url(`export const SERVICES=[{code:'Plumbing',label:'Plumbing'}];`),
});
const Login=await compile('../src/pages/auth/SignInPage.jsx',{
 '../../hooks/usePendingProviderRegistration.js':url(`export default ()=>({checking:false,pending:false,error:'',retry:()=>{}});`),
 '../../utils/authNavigation.js':import.meta.resolve('../src/utils/authNavigation.js'),
 'react-hook-form':url(`export const useForm=()=>({register:()=>({}),handleSubmit:fn=>fn,formState:{errors:{},isSubmitting:false}});`),
 '@hookform/resolvers/zod':import.meta.resolve('@hookform/resolvers/zod'),
 '../../schemas/authSchemas.js':import.meta.resolve('../src/schemas/authSchemas.js'),
 '../../store/authSlice.js':url(`export const setUser=user=>({type:'auth/setUser',payload:user});export const setPendingAuth=()=>({});`),
 '../../api/authApi.js':url(`export const loginUser=async()=>({user:{id:'customer-1',role:'CUSTOMER'}});`),
 '../../components/auth/AuthControls.jsx': url("export const inputStyle='', secondaryLink='', submitStyle='', PasswordToggle='button';"),
    '../../layouts/AuthLayout.jsx':url(`export default function Layout({children}){return children;}`),
});
const categories=[{id:'plumbing-id',name:'Plumbing',description:'Pipes and leaks'},{id:'electric-id',name:'Electrician',description:'Wiring'}];
const fields={categoryId:'plumbing-id',description:'Leaking kitchen pipe',serviceArea:'Islamabad',detailedAddress:'House 10',isComplexJob:false,isEmergency:false,emergencyType:null};
const draft={id:'draft-1',status:'DRAFT',...fields};
const submitted={...draft,status:'OPEN',submittedAt:'2026-10-28T00:00:00Z',biddingDeadline:'2026-10-30T00:00:00Z',biddingDurationMinutes:2880};
const children=node=>['ProgressSteps','RepairSteps','RepairSummary','UploadIcon','ServiceLocationFields'].includes(node?.type?.name)?node.type(node.props):node?.props?.children;
const text=node=>['string','number'].includes(typeof node)?String(node):Array.isArray(node)?node.map(text).join(' '):node?.props?text(children(node)):'';
function all(node,predicate){if(Array.isArray(node))return node.flatMap(child=>all(child,predicate));if(!node||typeof node!=='object')return [];return [...(predicate(node)?[node]:[]),...all(children(node),predicate)];}
const storage=new Map();globalThis.sessionStorage={getItem:key=>storage.get(key)||null,setItem:(key,value)=>storage.set(key,value),removeItem:key=>storage.delete(key)};
globalThis.window={addEventListener(){},removeEventListener(){},confirm:()=>true};
function harness(Component=Page,{search='',keepMarker=false,initialResponse,from}={}){
 if(!keepMarker)storage.clear();
 let tree,cursor=0,queue=[],respond=async config=>{
  if(config.url==='/repair-requests')return {requests:[],pagination:{page:1,limit:100,total:0,totalPages:0}};
  if(config.url==='/repair-requests/categories')return {categories};
  if(config.url==='/profile/me')return {profile:{id:'customer-1',customerProfile:{savedAddressText:'Saved house, Islamabad'}}};
  if(config.url==='/repair-requests/drafts')return {draft:{...draft,...JSON.parse(config.data)}};
  if(config.url==='/upload/draft-1/media')return {success:true,data:{requestId:'draft-1',images:[{mediaUrl:'https://example.com/photo.jpg'}],video:null}};
  if(config.url==='/repair-requests/draft-1/submit')return {request:submitted};
  throw new Error('Unexpected endpoint');
 };
 if(initialResponse)respond=initialResponse;
 const slots=[],calls=[],navigation=[];
 api.defaults.adapter=async config=>{calls.push(config);return {data:await respond(config),status:200,statusText:'OK',headers:{},config};};
 const ui={location:{search,state:from?{from}:null},navigate:(...args)=>navigation.push(args),
  useState(initial){const index=cursor++;if(!(index in slots))slots[index]=typeof initial==='function'?initial():initial;return [slots[index],next=>{slots[index]=typeof next==='function'?next(slots[index]):next;}];},
  useRef(initial){const index=cursor++;return slots[index]||=( {current:initial});},
  useEffect(callback,deps){const index=cursor++;const old=slots[index];if(!old||deps.some((value,i)=>value!==old.deps[i])){old?.cleanup?.();slots[index]={deps};queue.push(()=>{slots[index].cleanup=callback();});}},
 };
 function render(){cursor=0;queue=[];globalThis.repairUI=ui;tree=Component({});if(Component===Page&&tree)tree=renderBack(tree.type(tree.props));queue.forEach(run=>run());return tree;}
 render();
 return {calls,navigation,render,get tree(){return tree;},respond:fn=>{respond=fn;},
  async settle(){await new Promise(resolve=>setTimeout(resolve,0));render();},
  input(id,value){all(tree,node=>node.props?.id===id)[0].props.onChange({target:{value,checked:value}});render();},
  button(label){return all(tree,node=>node.type==='button'&&text(node).trim()===label)[0];},
  async fill(){for(const [id,value]of Object.entries(fields))if(['categoryId','description','serviceArea','detailedAddress'].includes(id))this.input(id,value);},
  async save(){const promise=all(tree,node=>node.type==='form')[0].props.onSubmit({preventDefault(){}});render();await promise;render();},
  async selectImage(){const image=new File(['photo'],'test.jpg',{type:'image/jpeg'});await all(tree,node=>node.props?.id==='repairImages')[0].props.onChange({target:{files:[image],value:'x'}});render();},
  async upload(){const promise=this.button('Upload & continue').props.onClick();render();await promise;render();},
  async submit(){const promise=this.button('Submit request').props.onClick();render();await promise;render();},
 };
}

test('loads real categories and offers saved address only after an explicit choice',async()=>{
 const h=harness();assert.match(text(h.tree),/Loading service categories/);await h.settle();
 assert.ok(all(h.tree,node=>node.props?.name==='categoryId'&&node.props.value==='plumbing-id').length);
 assert.equal(all(h.tree,node=>node.props?.id==='detailedAddress')[0].props.value,'');
 h.button('Use my saved address').props.onClick();h.render();assert.equal(all(h.tree,node=>node.props?.id==='detailedAddress')[0].props.value,'Saved house, Islamabad');
});
test('category failures and empty states can be retried',async()=>{
 const h=harness(Page,{initialResponse:async()=>{throw new Error('offline');}});await h.settle();assert.match(text(h.tree),/Unable to load service categories/);
 h.respond(async()=>({categories:[]}));h.button('Reload categories').props.onClick();h.render();await h.settle();assert.match(text(h.tree),/No service categories/);
 h.respond(async()=>({categories}));h.button('Reload categories').props.onClick();h.render();await h.settle();assert.ok(all(h.tree,node=>node.props?.id==='categoryId').length);
});
test('validates draft payload fields and rejects unsupported area/category/emergency',()=>{
 validateDraft(fields,categories);
 for(const change of [{categoryId:'fake'},{description:''},{description:'x'.repeat(5001)},{serviceArea:'Karachi'},{detailedAddress:''},{detailedAddress:'x'.repeat(501)},{isEmergency:true,emergencyType:'fake'}])assert.throws(()=>validateDraft({...fields,...change},categories));
});
test('draft creation uses exact payload and blocks repeated clicks',async()=>{
 const h=harness();await h.settle();await h.fill();let finish;
 h.respond(()=>new Promise(resolve=>{finish=resolve;}));
 const handler=all(h.tree,node=>node.type==='form')[0].props.onSubmit;
 const first=handler({preventDefault(){}});await Promise.resolve();await handler({preventDefault(){}});
 assert.equal(h.calls.filter(call=>call.url==='/repair-requests/drafts').length,1);
 assert.deepEqual(JSON.parse(h.calls.at(-1).data),{...fields,landmark:null,latitude:null,longitude:null,locationSource:'MANUAL'});finish({draft});await first;h.render();assert.match(text(h.tree),/Add at least one photo or video of the problem/);
});
test('recoverable draft errors preserve input; uncertain creation blocks blind retry',async()=>{
 const h=harness();await h.settle();await h.fill();h.respond(async()=>{throw {response:{status:400,data:{message:'Invalid address'}}};});await h.save();
 assert.match(text(h.tree),/Invalid address/);assert.equal(all(h.tree,node=>node.props?.id==='description')[0].props.value,fields.description);
 h.respond(async()=>{throw new Error('network');});await h.save();assert.match(text(h.tree),/couldn’t confirm that your repair details were saved/);assert.equal(h.button('Save & Continue').props.disabled,true);
});
test('media validation matches file type, size, count and nonempty rules',()=>{
 const image=new File(['x'],'test.jpg',{type:'image/jpeg'});const video=new File(['x'],'test.mp4',{type:'video/mp4'});validateMedia([image],video);
 for(const images of [[],Array(11).fill(image),[new File(['x'],'wrong.webp',{type:'image/webp'})],[{name:'large.png',type:'image/png',size:100*1024*1024+1}],[new File([],'empty.jpg',{type:'image/jpeg'})]])assert.throws(()=>validateMedia(images,null));
 assert.throws(()=>validateMedia([],{name:'bad.mov',type:'video/quicktime',size:1}));
});
test('uploads multipart images once, reports progress and submits the confirmed request',async()=>{
 const h=harness();await h.settle();await h.fill();await h.save();await h.selectImage();
 let finish;h.respond(config=>{config.onUploadProgress?.({loaded:1,total:2});return new Promise(resolve=>{finish=resolve;});});
 const handler=h.button('Upload & continue').props.onClick;const pending=handler();await Promise.resolve();await handler();h.render();
 assert.equal(h.calls.filter(call=>call.url==='/upload/draft-1/media').length,1);assert.equal(all(h.tree,node=>node.props?.role==='progressbar')[0].props['aria-valuenow'],50);
 const upload=h.calls.at(-1);assert.ok(upload.data instanceof FormData);assert.deepEqual([...upload.data.keys()],['images']);assert.notEqual(upload.headers.get('Content-Type'),'application/json');
 finish({success:true,data:{requestId:'draft-1',images:[{mediaUrl:'https://example.com/photo.jpg'}],video:null}});await pending;h.render();
 let submitFinish;h.respond(()=>new Promise(resolve=>{submitFinish=resolve;}));const submit=h.button('Submit request').props.onClick;
 const submission=submit();await Promise.resolve();await submit();assert.equal(h.calls.filter(call=>call.url==='/repair-requests/draft-1/submit').length,1);
 submitFinish({request:submitted});await submission;h.render();assert.match(text(h.tree),/Request submitted successfully/);assert.doesNotMatch(text(h.tree),/provider assigned|booking confirmed/i);
 assert.equal(storage.has('fixly_repair_customer-1'),false);
});
test('unconfirmed media upload cannot be repeated or submitted on the same draft',async()=>{
 const h=harness();await h.settle();await h.fill();await h.save();await h.selectImage();h.respond(async()=>{throw new Error('response lost');});await h.upload();
 assert.match(text(h.tree),/Some files may already be stored/);assert.equal(h.button('Upload & continue').props.disabled,true);assert.equal(h.button('Submit request'),undefined);
 const count=h.calls.length;await h.button('Upload & continue').props.onClick();assert.equal(h.calls.length,count);
});
test('expired submission disables further submission and retains draft context',async()=>{
 const h=harness();await h.settle();await h.fill();await h.save();await h.selectImage();await h.upload();h.respond(async()=>{throw {response:{status:410,data:{message:'Draft expired'}}};});await h.submit();
 assert.match(text(h.tree),/Draft expired|draft has expired/);assert.equal(h.button('Submit request').props.disabled,true);assert.doesNotMatch(text(h.tree),/draft-1/);
});
test('unexpected media/submission responses never claim success',async()=>{
 assert.equal(confirmedSubmission({request:{...submitted,id:'another-draft'}},'draft-1'),false);
 assert.equal(confirmedSubmission({request:{...submitted,biddingDeadline:'invalid'}},'draft-1'),false);
 const h=harness();await h.settle();await h.fill();await h.save();await h.selectImage();h.respond(async()=>({success:true,data:{requestId:'other',images:[],video:null}}));await h.upload();assert.doesNotMatch(text(h.tree),/Attached files/);
});
test('refresh marker explains interruption without attempting draft retrieval or resumption',async()=>{
 const first=harness();await first.settle();await first.fill();await first.save();
 const refreshed=harness(Page,{keepMarker:true});await refreshed.settle();assert.match(text(refreshed.tree),/couldn’t restore your previous request/);assert.equal(refreshed.calls.every(call=>call.method==='get'),true);assert.equal(all(refreshed.tree,node=>node.props?.id==='description')[0].props.value,'');
});
test('navigation context resolves only actual unique categories and valid emergency types',()=>{
 assert.equal(categoryFromContext(categories,'?service=Plumber'),'plumbing-id');assert.equal(categoryFromContext(categories,'?categoryId=electric-id'),'electric-id');assert.equal(categoryFromContext(categories,'?categoryId=fake'),'');assert.equal(categoryFromContext(categories,'?service=nonexistent'),'');
 assert.equal(emergencyFromContext('?emergencyType=FLOODING'),'FLOODING');assert.equal(emergencyFromContext('?emergencyType=unknown'),'');
});
test('creation preselects emergency/category context but keeps controls editable',async()=>{
 const h=harness(Page,{search:'?service=Plumber&emergencyType=FLOODING'});await h.settle();assert.equal(all(h.tree,node=>node.props?.name==='categoryId'&&node.props.checked)[0].props.value,'plumbing-id');assert.equal(all(h.tree,node=>node.props?.id==='emergencyType')[0].props.value,'FLOODING');
 h.input('categoryId','electric-id');assert.equal(all(h.tree,node=>node.props?.name==='categoryId'&&node.props.checked)[0].props.value,'electric-id');
});
test('dashboard, marketing services and emergency actions preserve navigation intent',async()=>{
 const dashboard=harness(Dashboard);await dashboard.settle();const service=all(dashboard.tree,node=>node.type==='button'&&text(node).includes('Plumbing'))[0];service.props.onClick();assert.match(dashboard.navigation[0][0],/categoryId=plumbing-id/);
 const marketing=harness(Marketing);await marketing.settle();all(marketing.tree,node=>node.type==='button')[0].props.onClick();assert.match(marketing.navigation[0][0],/categoryId=plumbing-id/);
 const emergency=harness(Emergency);all(emergency.tree,node=>node.type==='button'&&text(node).includes('Flooding or water'))[0].props.onClick();emergency.render();all(emergency.tree,node=>node.type==='button'&&text(node).includes('Request Urgent'))[0].props.onClick();assert.match(emergency.navigation[0][0],/emergencyType=FLOODING/);assert.match(emergency.navigation[0][0],/service=Plumber/);
});


test('video duration is checked and a valid video uses the exact multipart field',async()=>{
 const original=globalThis.document;let duration=301;
 globalThis.document={createElement:()=>({duration,removeAttribute(){},load(){},set src(value){queueMicrotask(()=>this.onloadedmetadata());}})};
 try{
  const h=harness();await h.settle();await h.fill();await h.save();
  const select=()=>all(h.tree,node=>node.props?.id==='repairVideo')[0].props.onChange({target:{files:[new File(['video'],'test.mp4',{type:'video/mp4'})],value:'x'}});
  await select();h.render();assert.match(text(h.tree),/must not exceed 5 minutes/);
  duration=300;await select();h.render();
  h.respond(async()=>({success:true,data:{requestId:'draft-1',images:[],video:{mediaUrl:'https://example.com/video.mp4'}}}));
  await h.upload();assert.deepEqual([...h.calls.at(-1).data.keys()],['video']);assert.equal(h.calls.at(-1).data.get('video').type,'video/mp4');
 }finally{if(original===undefined)delete globalThis.document;else globalThis.document=original;}
});

test('unconfirmed final submission can safely retry using the same request ID',async()=>{
 const h=harness();await h.settle();await h.fill();await h.save();await h.selectImage();await h.upload();
 h.respond(async()=>{throw new Error('network');});await h.submit();assert.match(text(h.tree),/may already be available/);
 h.respond(async()=>({request:submitted,alreadySubmitted:true}));await h.submit();assert.match(text(h.tree),/Request submitted successfully/);
 const submissions=h.calls.filter(call=>call.url.endsWith('/submit'));assert.equal(submissions.length,2);assert.equal(submissions[0].url,submissions[1].url);
});

test('customer login retains the selected category/emergency query from the route guard',async()=>{
 const h=harness(Login,{from:{pathname:'/repair-requests/new',search:'?service=Plumber&emergencyType=FLOODING',hash:''}});
 await all(h.tree,node=>node.type==='form')[0].props.onSubmit({identifier:'customer@example.com',password:'example-only'});
 assert.equal(h.navigation[0][0],'/repair-requests/new?service=Plumber&emergencyType=FLOODING');
});


test('legacy categories cannot be selected by ID or alias as approved services',()=>{
 const legacy=[{id:'old-electrical',name:'Electrical'},{id:'old-hvac',name:'HVAC'},{id:'old-carpentry',name:'Carpentry'},...categories];
 assert.equal(categoryFromContext(legacy,'?service=Electrician'),'electric-id');
 assert.equal(categoryFromContext(legacy,'?categoryId=old-electrical'),'');
 assert.equal(categoryFromContext(legacy,'?service=Electrical'),'');
 assert.equal(categoryFromContext(legacy,'?service=AC'),'');
 assert.equal(categoryFromContext(legacy,'?service=Cleaning'),'');
});

test('dashboard and request category selection hide provisional services returned by the API',async()=>{
 const response=async config=>config.url==='/profile/me'?{profile:{id:'customer-1',customerProfile:{}}}:{categories:[...categories,{id:'old-electrical',name:'Electrical'},{id:'hvac',name:'HVAC'},{id:'roof',name:'Roofing'}]};
 const dashboard=harness(Dashboard,{initialResponse:response});await dashboard.settle();
 assert.equal(all(dashboard.tree,node=>node.type==='button'&&/Electrical|HVAC|Roofing/.test(text(node))).length,0);
 const creation=harness(Page,{initialResponse:response});await creation.settle();
 assert.equal(all(creation.tree,node=>node.props?.name==='categoryId'&&['old-electrical','hvac','roof'].includes(node.props.value)).length,0);
});

test('landing definitions contain exactly the eight approved customer-facing labels',async()=>{
 const definitions=(await source('../src/components/landing/landingContent.js')).replace(/^import (\w+) from '[^']+';$/gm,'const $1 = "test-image";');
 const {SERVICES}=await import(url(definitions));
 assert.deepEqual(SERVICES.map(service=>service.label),['Plumbing','Electrician','Carpenter','Painter','Sofa Cleaning','Washroom Cleaning','Deep House Cleaning','Water Tank Cleaning']);
 assert.deepEqual(SERVICES.map(service=>service.code),SERVICES.map(service=>service.label));
});

test('saved details show a compact read-only summary without exposing a reference and no restart action',async()=>{
 const h=harness();await h.settle();await h.fill();await h.save();
 assert.match(text(h.tree),/Add at least one photo or video of the problem/);assert.match(text(h.tree),/House 10/);assert.match(text(h.tree),/Plumbing/);
 assert.doesNotMatch(text(h.tree),/draft-1|Request reference/);
 assert.equal(all(h.tree,node=>node.type==='h1'&&text(node).includes('draft-1')).length,0);
 assert.equal(h.button('Start another draft'),undefined);assert.equal(h.button('Start a new request'),undefined);
 assert.equal(all(h.tree,node=>node.type==='form').length,0);assert.equal(h.button('Submit request'),undefined);
 assert.doesNotMatch(text(h.tree),/reopen this draft|Step 2 of 3|Details saved|Standard|Show us the problem/);
 assert.ok(h.button('Edit service'));
 assert.ok(h.button('Upload & continue').props.disabled);
 assert.equal(all(h.tree, n => n.props?.id === 'repairVideo')[0].props['aria-label'], 'Add video');
 assert.ok(h.button('Edit location'));
});

test('selected photos can be removed before upload and cannot be removed while upload is pending',async()=>{
 const h=harness();await h.settle();await h.fill();await h.save();await h.selectImage();
 let preview=all(h.tree,node=>node.type?.name==='MediaPreview')[0];assert.ok(preview);preview.props.onRemove(preview.props.item.id);h.render();
 assert.equal(all(h.tree,node=>node.type?.name==='MediaPreview').length,0);assert.equal(h.button('Upload & continue').props.disabled,true);
 await h.selectImage();preview=all(h.tree,node=>node.type?.name==='MediaPreview')[0];
 let finish;h.respond(()=>new Promise(resolve=>{finish=resolve;}));const pending=h.button('Upload & continue').props.onClick();await Promise.resolve();
 preview.props.onRemove(preview.props.item.id);h.render();assert.equal(all(h.tree,node=>node.type?.name==='MediaPreview').length,1);
 assert.equal(all(h.tree,node=>node.type?.name==='MediaPreview')[0].props.disabled,true);
 finish({success:true,data:{requestId:'draft-1',images:[{mediaUrl:'https://example.com/photo.jpg'}],video:null}});await pending;h.render();
 assert.equal(h.calls.some(call=>call.method==='delete'),false);
});

test('friendly media sizes preserve the exact upload boundary', () => {
 assert.equal(formatMediaSize(1), '1 byte');
 assert.equal(formatMediaSize(1536), '1.5 KB');
 assert.equal(formatMediaSize(1572864), '1.5 MB');
 assert.equal(formatMediaSize(MAX_FILE_SIZE), '100 MB');
 const photo = {name:'a.jpg', type:'image/jpeg', size:104857600};
 validateMedia([photo], null);
 assert.throws(() => validateMedia([{...photo, size:photo.size + 1}], null), /100 MB/);
});

test('photo picker rejects unsupported, empty, oversized and excessive selections',async()=>{
 const h=harness();await h.settle();await h.fill();await h.save();
 const choose=async files=>{await all(h.tree,node=>node.props?.id==='repairImages')[0].props.onChange({target:{files,value:'x'}});h.render();};
 const good=new File(['x'],'photo.jpg',{type:'image/jpeg'});
 for(const files of [[new File(['x'],'bad.webp',{type:'image/webp'})],[new File([],'empty.jpg',{type:'image/jpeg'})],[{name:'large.jpg',type:'image/jpeg',size:100*1024*1024+1}],Array(11).fill(good)]){
  await choose(files);assert.ok(all(h.tree,node=>node.props?.role==='alert').length);assert.equal(all(h.tree,node=>node.type?.name==='MediaPreview').length,0);
 }
});

test('combined photos and video are confirmed together before final submission',async()=>{
 const original=globalThis.document;globalThis.document={createElement:()=>({duration:15,removeAttribute(){},load(){},set src(value){queueMicrotask(()=>this.onloadedmetadata());}})};
 try{
  const h=harness();await h.settle();await h.fill();await h.save();await h.selectImage();
  await all(h.tree,node=>node.props?.id==='repairVideo')[0].props.onChange({target:{files:[new File(['clip'],'repair.mp4',{type:'video/mp4'})],value:'x'}});h.render();
  const video=all(h.tree,node=>node.type?.name==='MediaPreview'&&node.props.isVideo)[0];assert.ok(video);
  const picker = all(h.tree, node => node.props?.id === 'repairVideo')[0];
  assert.equal(picker.props['aria-label'], 'Video added');
  assert.equal(picker.props.disabled, true);
  h.respond(async()=>({success:true,data:{requestId:'draft-1',images:[{mediaUrl:'https://example.com/image.jpg'}],video:{mediaUrl:'https://example.com/video.mp4'}}}));
  await h.upload();assert.deepEqual([...h.calls.at(-1).data.keys()],['images','video']);
  assert.match(text(h.tree),/1 photo and 1 video/);assert.ok(h.button('Submit request'));
 }finally{if(original===undefined)delete globalThis.document;else globalThis.document=original;}
});

test('completed upload handlers cannot repeat a previously confirmed upload',async()=>{
 const h=harness();await h.settle();await h.fill();await h.save();await h.selectImage();const handler=h.button('Upload & continue').props.onClick;
 await handler();const count=h.calls.length;await handler();assert.equal(h.calls.length,count);
});

test('authorization/validation submission failures never advance to success',async()=>{
 for(const status of [400,401,403,404]){
  const h=harness();await h.settle();await h.fill();await h.save();await h.selectImage();await h.upload();
  h.respond(async()=>{throw {response:{status,data:{message:'Unable to submit this request'}}};});await h.submit();
  assert.match(text(h.tree),/Unable to submit this request/);assert.equal(h.button('Back to home'),undefined);assert.ok(h.button('Submit request'));
 }
});

test('success shows compact summary without steps and request and dashboard navigation',async()=>{
 const h=harness();await h.settle();await h.fill();await h.save();await h.selectImage();await h.upload();await h.submit();
 assert.doesNotMatch(text(h.tree),/draft-1|Request reference/);
 assert.match(text(h.tree),/Request submitted successfully!/);assert.match(text(h.tree),/Submitted successfully/);
 assert.equal(all(h.tree,node=>node.props?.['aria-current']==='step').length,0);
 assert.equal(all(h.tree,node=>node.type==='li'&&text(node).includes('completed')).length,0);
 assert.doesNotMatch(text(h.tree),/Standard|Priority|Request a service · Complete/);
 assert.match(text(h.tree),/Eligible providers can now review your request and send offers/);
 assert.equal(all(h.tree,n=>n.type==='a' && text(n).trim()==='Back to home')[0].props.to,'/dashboard');
 h.button('View request').props.onClick();assert.equal(h.navigation[0][0],'/requests?request=draft-1');
 assert.equal(h.button('View My Requests'),undefined);assert.doesNotMatch(text(h.tree),/provider assigned|offer received|bidding activity/i);
});

test('unknown transfer totals are indeterminate and 100 percent is not upload confirmation',async()=>{
 const h=harness();await h.settle();await h.fill();await h.save();await h.selectImage();let finish;
 h.respond(config=>{config.onUploadProgress({loaded:1});return new Promise(resolve=>{finish=resolve;});});
 const pending=h.button('Upload & continue').props.onClick();await Promise.resolve();h.render();
 assert.equal(all(h.tree,node=>node.props?.role==='progressbar')[0].props['aria-valuenow'],undefined);
 assert.doesNotMatch(text(h.tree),/0% transferred|Attached files/);
 h.calls.at(-1).onUploadProgress({loaded:200,total:100});h.render();
 assert.equal(all(h.tree,node=>node.props?.role==='progressbar')[0].props['aria-valuenow'],100);assert.match(text(h.tree),/Finishing up/);assert.equal(h.button('Submit request'),undefined);
 finish({success:true,data:{requestId:'draft-1',images:[{mediaUrl:'https://example.com/image.jpg'}],video:null}});await pending;h.render();assert.ok(h.button('Submit request'));
});

test('progress and media controls provide accessible states and responsive layout',()=>{
 const steps=presentation.RepairSteps({current:2});const items=all(steps,node=>node.type==='li');assert.equal(items.length,3);assert.equal(items[1].props['aria-current'],'step');assert.match(text(items[0]),/completed/);
 const summary=presentation.RepairSummary({request:draft,categoryName:'Plumbing'});assert.equal(summary.props['aria-label'],'Repair summary');assert.ok(all(summary,node=>node.props?.className?.includes('sm:grid-cols-2')).length);
});

test('reopens the saved location and replacing the address clears the old coordinates', async () => {
 const id='8e5b55e7-5313-4588-8d42-9c69e2eac884';
 const location={serviceArea:'Islamabad',detailedAddress:'Stored location',landmark:'Park',latitude:33.7,longitude:73.1,locationSource:'MAP_PIN'};
 const h=harness(Page,{search:`?draft=${id}`,initialResponse:async config=>{
  if(config.url==='/repair-requests/categories') return {categories};
  if(config.url==='/profile/me') return {profile:{id:'customer-1',customerProfile:{}}};
  if(config.url===`/repair-requests/${id}`) return {request:{...draft,...location,id,media:[]}};
  if(config.url===`/repair-requests/${id}/location`) return {draft:{...JSON.parse(config.data),id,status:'DRAFT'}};
  throw new Error('Unexpected request');
 }});
 await h.settle();
 h.button('Edit location').props.onClick();
 h.render();
 const locationEditor=()=>all(h.tree,node=>node.type?.name==='ServiceLocationFields')[0];
 assert.equal(locationEditor().props.address,'Stored location');
 assert.equal(locationEditor().props.landmark,'Park');
 assert.deepEqual(locationEditor().props.point,{latitude:33.7,longitude:73.1,source:'MAP_PIN',confirmed:true});
 h.input('detailedAddress','Different address');
 assert.equal(locationEditor().props.point,null);
 await h.save();
 const patch=h.calls.find(call=>call.method==='patch');
 assert.deepEqual(JSON.parse(patch.data),{serviceArea:'Islamabad',detailedAddress:'Different address',landmark:'Park',latitude:null,longitude:null,locationSource:'MANUAL'});
 assert.match(text(h.tree),/Different address/);
});

test('does not save an unconfirmed pin and sends a confirmed pin with the draft',async()=>{
 const h=harness();
 await h.settle();
 await h.fill();
 const editor=()=>all(h.tree,node=>node.type?.name==='ServiceLocationFields')[0];
 const pin={latitude:33.68,longitude:73.03,source:'MAP_PIN'};
 editor().props.setPoint({...pin,confirmed:false});h.render();
 await h.save();
 assert.match(text(h.tree),/Confirm the service pin/);
 assert.equal(h.calls.some(call=>call.method==='post'),false);
 editor().props.setPoint({...pin,confirmed:true});h.render();
 await h.save();
 const saved=JSON.parse(h.calls.find(call=>call.method==='post').data);
 assert.equal(saved.locationSource,'MAP_PIN');
 assert.equal(saved.latitude,33.68);
 assert.equal(saved.longitude,73.03);
});

test('standard Step 1 keeps optional catalog detail in Edit service and sends ordinary defaults', async () => {
 const catalog = categories.map(c => ({ ...c, subcategories: [{ id: 'pipe-service', name: 'Pipe repair' }] }));
 const h = harness(Page, {initialResponse: async config => {
  if (config.url.endsWith('/categories')) return {categories: catalog};
  if (config.url.endsWith('/drafts')) return {draft};
  return {profile: {customerProfile: {}}};
 }});
 await h.settle();
 await h.fill();
 assert.equal(text(all(h.tree, node => node.type === 'h1')[0]).trim(), 'Request a service');
 assert.equal(all(h.tree, node => node.props?.id === 'description')[0].props.rows, 4);
 assert.doesNotMatch(text(h.tree), /Pipes and leaks|Request a service · Step 1/);
 assert.doesNotMatch(text(h.tree), /Specific service|Is this urgent|complex repair|emergency type|urgency/i);
 await h.save();
 const body = JSON.parse(h.calls.find(c => c.method === 'post').data);
 assert.equal(body.isEmergency, false);
 assert.equal(body.emergencyType, null);
 assert.equal(body.isComplexJob, false);
 assert.equal(body.subcategoryId, undefined);
 h.button('Edit service').props.onClick();
 h.render();
 assert.match(text(h.tree), /Pipe repair/);
});

test('dedicated emergency routes retain the emergency flag for all three types', async () => {
 for (const type of ['GAS_LEAK', 'ELECTRICAL_SPARK', 'FLOODING']) {
  const h = harness(Page, {search: '?emergencyType=' + type});
  await h.settle();
  await h.fill();
  h.input('emergencyType', '');
  await h.save();
  assert.equal(h.calls.some(c => c.method === 'post'), false);
  h.input('emergencyType', type);
  await h.save();
  const body = JSON.parse(h.calls.find(c => c.method === 'post').data);
  assert.equal(body.isEmergency, true);
  assert.equal(body.emergencyType, type);
  assert.match(text(h.tree), /Emergency request/);
 }
});

test('maintenance navigation selects an available service and never creates a draft automatically', async () => {
 const catalog = categories.map(c => ({ ...c, subcategories: c.id === 'plumbing-id' ? [{ id: 'pipe-service', name: 'Pipe repair' }] : [] }));
 const h = harness(Page, { search: '?categoryId=plumbing-id&subcategoryId=pipe-service', initialResponse: async config => {
  if (config.url === '/repair-requests/categories') return { categories: catalog };
  if (config.url === '/profile/me') return { profile: { customerProfile: {} } };
  return { draft };
 } });
 await h.settle();
 assert.equal(all(h.tree, n => n.props?.name === 'categoryId' && n.props.checked)[0].props.value, 'plumbing-id');
 assert.equal(all(h.tree, n => n.props?.id === 'subcategoryId')[0].props.value, 'pipe-service');
 assert.equal(h.calls.some(c => c.method === 'post'), false);
 for (const [id, value] of Object.entries(fields)) if (['description', 'serviceArea', 'detailedAddress'].includes(id)) h.input(id, value);
 await h.save();
 assert.equal(JSON.parse(h.calls.find(c => c.url === '/repair-requests/drafts').data).subcategoryId, 'pipe-service');
});
test('maintenance links suppress unavailable services and changing category clears selected service', async () => {
 const h = harness(Page, { search: '?categoryId=plumbing-id&subcategoryId=unavailable' });
 await h.settle();
 assert.equal(all(h.tree, n => n.props?.id === 'subcategoryId').length, 0);
 await h.fill();
 h.input('category-1', 'electric-id');
 await h.save();
 const body = JSON.parse(h.calls.find(c => c.url === '/repair-requests/drafts').data);
 assert.equal(body.categoryId, 'electric-id');
 assert.equal(body.subcategoryId, undefined);
});

const maintenanceApiUrl = url((await source('../src/api/maintenanceApi.js')).replace("'./axiosInstance.js'", JSON.stringify(apiUrl)));
const emergencyApiUrl = url((await source('../src/api/emergencyNotificationApi.js')).replace("'./axiosInstance.js'", JSON.stringify(apiUrl)));
const maintenanceMapping = {
 '../../api/emergencyNotificationApi.js': url("export const getEmergencyNotifications=async()=>({notifications:[],unreadCount:0,pagination:{page:1,totalPages:0}});export const readEmergencyNotification=async()=>({});export const getEmergencyNotification=async()=>({});"),
 '../../utils/emergencyNotifications.js': import.meta.resolve('../src/utils/emergencyNotifications.js'),
 '../../api/maintenanceApi.js': maintenanceApiUrl,
 '../../utils/maintenanceNotifications.js': import.meta.resolve('../src/utils/maintenanceNotifications.js'),
 '../../api/caseNotificationApi.js': url("export const getCaseNotifications=async()=>({unreadCount:2});"),
 '../../hooks/useCaseUpdates.js': url("export const useCaseUpdates=()=>{};"),
 './CaseNotificationLink.jsx': url("export default function CaseLink(){return null;}"),
};
const Alerts = await compile('../src/components/notifications/CustomerAlerts.jsx', maintenanceMapping);
const Preferences = await compile('../src/components/notifications/MaintenancePreferences.jsx', maintenanceMapping);
test('customer popup supports count, loading, error recovery, pagination, read and dismissal', async () => {
 const original = globalThis.document;
 globalThis.document = { addEventListener(){}, removeEventListener(){} };
 try {
  let unread = 1, dismissed = false;
  const h = harness(Alerts, { initialResponse: async config => {
   if(config.method === 'post') { unread = 0; if(config.url.endsWith('/dismiss')) dismissed = true; return {}; }
   return { unreadCount:unread, notifications:dismissed ? [] : [{id:'notice',kind:'RELATED',category:{id:'plumbing-id',name:'Plumbing'},service:null,isRead:!unread,createdAt:'2026-12-12'}],
    pagination:{page:config.params.page,totalPages:2} };
  }});
  await h.settle();
  assert.match(all(h.tree,n=>n.props?.['aria-label']==='3 unread notifications').map(text).join(''), /3/);
  all(h.tree,n=>n.type==='button' && n.props['aria-expanded']!==undefined)[0].props.onClick(); h.render();
  assert.match(text(h.tree), /Loading notifications/);
  await h.settle();
  assert.match(text(h.tree), /Optional promotion/);
  await h.button('Mark read').props.onClick(); h.render(); await h.settle();
  assert.ok(all(h.tree,n=>n.props?.['aria-label']==='2 unread notifications').length);
  h.button('Next').props.onClick(); h.render(); await h.settle();
  assert.match(text(h.tree), /Page\s+2\s+of\s+2/);
  await h.button('Dismiss').props.onClick(); h.render(); await h.settle();
  assert.match(text(h.tree), /No maintenance notifications/);
  h.respond(async()=>{throw new Error('offline');});
  h.button('Refresh notifications').props.onClick(); h.render(); await h.settle();
  assert.match(text(h.tree), /Unable to load notifications/);
  h.respond(async()=>({unreadCount:0,notifications:[],pagination:{page:1,totalPages:0}}));
  h.button('Refresh notifications').props.onClick(); h.render(); await h.settle();
  assert.match(text(h.tree), /No maintenance notifications/);
 } finally { globalThis.document = original; }
});
test('customer preferences require a separate consent choice before enabling email', async () => {
 const preferences = {DIRECT:{inApp:true,email:false},RELATED:{inApp:false,email:false},SEASONAL:{inApp:false,email:false}};
 const h = harness(Preferences, {initialResponse:async()=>({preferences})});
 assert.match(text(h.tree), /Loading preferences/); await h.settle();
 assert.match(text(h.tree), /Email depends on delivery availability and capacity/);
 assert.match(text(h.tree), /Unsubscribe by turning off email here or using the link in each email/);
 const consent = () => all(h.tree, n => n.type === 'input' && n.props.type === 'checkbox')[0];
 const email = () => {
   const channel = all(h.tree, n => n.props?.label === 'Email notifications')[0];
   return channel.type(channel.props);
 };
 assert.equal(email().props.role, 'switch');
 assert.equal(email().props.disabled, true);
 consent().props.onChange({target:{checked:true}}); h.render();
 assert.equal(email().props.disabled, false);
 email().props.onClick(); await h.settle();
 const patch = h.calls.find(c=>c.method==='patch');
 assert.deepEqual(JSON.parse(patch.data),{preferences:{DIRECT:{email:true,emailConsent:true}}});
});

const LiveEmergencyAlerts = await compile('../src/components/notifications/CustomerAlerts.jsx', { ...maintenanceMapping, '../../api/emergencyNotificationApi.js': emergencyApiUrl });
test('provider popup counts, pages and safely opens emergency updates without maintenance calls or job actions', async () => {
 const original=globalThis.document;globalThis.document={addEventListener(){},removeEventListener(){}};
 try{
  const id='40f02ecb-17bf-454d-8d4e-4c2561bf9a45';
  let unread=1,available=true,fail=false;
  const notice=()=>({id,eventKind:'REQUEST',isRead:!unread,available,emergencyType:'FLOODING',category:'Plumbing',serviceArea:'Islamabad',createdAt:'2026-12-14',biddingDeadline:'2026-12-14',target:available?{view:'PROVIDER_REQUEST',id}:null,message:available?'Opening does not commit you to bid.':'This request is no longer available.'});
  const h=harness(()=>LiveEmergencyAlerts({userId:'customer-1',role:'provider'}),{initialResponse:async config=>{
   assert.equal(config.url.includes('maintenance-reminders'),false);
   if(fail)throw new Error('offline');
   if(config.method==='post'){assert.ok(config.url.endsWith('/read'));unread=0;return{id,isRead:true};}
   if(config.url==='/emergency-notifications')return{notifications:[notice()],unreadCount:unread,pagination:{page:config.params.page,totalPages:2}};
   return{notification:notice()};
  }});
  await h.settle();
  assert.ok(all(h.tree,n=>n.props?.['aria-label']==='3 unread notifications').length);
  all(h.tree,n=>n.type==='button' && n.props['aria-expanded']!==undefined)[0].props.onClick();h.render();await h.settle();
  assert.match(text(h.tree),/New emergency request/);
  assert.match(text(h.tree),/Flooding/);
  assert.match(text(h.tree),/Bidding deadline/);
  h.button('Next emergencies').props.onClick();h.render();await h.settle();
  assert.equal(h.calls.filter(c=>c.url==='/emergency-notifications').at(-1).params.page,2);
  available=false;
  await h.button('Open emergency update').props.onClick();h.render();await h.settle();
  assert.equal(h.navigation.length,0);assert.match(text(h.tree),/no longer available/);
  assert.ok(all(h.tree,n=>n.props?.['aria-label']==='2 unread notifications').length);
  available=true;
  await h.button('Check status').props.onClick();h.render();
  assert.equal(h.navigation[0][0],'/provider/job/'+id);
  assert.ok(h.calls.filter(c=>c.method==='post').every(c=>c.url.endsWith('/read')));
  fail=true;
  all(h.tree,n=>n.type==='button' && n.props['aria-expanded']!==undefined)[0].props.onClick();h.render();await h.settle();
  assert.match(text(h.tree),/Unable to load notifications/);
 }finally{globalThis.document=original;}
});

test('required service fields connect to the existing validation message before any write', async () => {
 const h = harness();
 await h.settle();
 for (const field of ['categoryId', 'description', 'serviceArea']) {
  await h.save();
  const control = all(h.tree, n => n.props?.id === field)[0];
  assert.equal(control.props['aria-invalid'], true);
  assert.ok(control.props['aria-describedby'].includes('request-error'));
  assert.equal(all(h.tree, n => n.props?.id === 'request-error').length, 1);
  h.input(field, fields[field]);
 }
 assert.equal(h.calls.some(call => call.method === 'post'), false);
});

test('a rejected upload keeps the files and retries against the saved draft', async () => {
  const h = harness();
  await h.settle();
  await h.fill();
  await h.save();
  await h.selectImage();
  h.respond(async () => { throw { response: { status: 400, data: { message: 'Invalid photo' } } }; });
  await h.upload();
  assert.match(text(h.tree), /Invalid photo/);
  assert.equal(h.button('Upload & continue').props.disabled, false);
  assert.equal(all(h.tree, n => n.type?.name === 'MediaPreview').length, 1);
  h.respond(async () => ({ success: true, data: {
    requestId: draft.id, images: [{ mediaUrl: 'https://example.com/saved.jpg' }], video: null,
  } }));
  await h.upload();
  assert.ok(h.button('Submit request'));
  assert.equal(h.calls.filter(c => c.url === '/upload/draft-1/media').length, 2);
});

test('review allows service correction and saved file navigation without another upload', async () => {
  const h = harness();
  await h.settle();
  await h.fill();
  await h.save();
  await h.selectImage();
  await h.upload();
  assert.match(text(h.tree), /Check your details before submitting/);
  assert.match(text(h.tree), /Attached files.*1 photo/);
  assert.doesNotMatch(text(h.tree), /Step 3 of 3|Details saved|Standard|Your files are saved|Ready to send|reopen this draft/);
  assert.ok(h.button('Edit location'));
  assert.ok(all(h.tree, n => n.type === 'img' && n.props.alt === 'Repair photo 1')[0].props.className.includes('object-contain'));
  h.button('Back to saved files').props.onClick();
  h.render();
  assert.equal(h.button('Submit request'), undefined);
  assert.ok(all(h.tree, n => n.props?.src === 'https://example.com/photo.jpg').length);
  h.button('Continue to review').props.onClick();
  h.render();
  h.button('Edit service').props.onClick();
  h.render();
  h.input('category-1', 'electric-id');
  h.respond(async () => ({ draft: { ...draft, id: 'other' } }));
  await h.save();
  assert.match(text(h.tree), /couldn’t confirm the new service/);
  assert.equal(h.button('Submit request'), undefined);
  h.respond(async config => ({ draft: { id: draft.id, status: 'DRAFT', ...JSON.parse(config.data) } }));
  await h.save();
  const patch = h.calls.at(-1);
  assert.equal(patch.method, 'patch');
  assert.equal(patch.url, '/repair-requests/draft-1/classification');
  assert.deepEqual(JSON.parse(patch.data), { categoryId: 'electric-id', subcategoryId: null });
  assert.match(text(h.tree), /Electrician/);
  assert.match(text(h.tree), /Leaking kitchen pipe/);
  assert.ok(h.button('Submit request'));
  assert.equal(h.calls.filter(c => c.url.endsWith('/media')).length, 1);
});
