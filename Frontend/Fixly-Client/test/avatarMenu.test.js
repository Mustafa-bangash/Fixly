import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { transformWithOxc } from 'vite';

// Exercise the component's handlers with controlled hook/ref boundaries. This
// does not replace browser testing of native focus, file picking or layout.
const moduleUrl = code => `data:text/javascript,${encodeURIComponent(code)}`;
const hooksUrl = moduleUrl(`
export const useState = value => globalThis.avatarHooks.useState(value);
export const useRef = value => globalThis.avatarHooks.useRef(value);
export const useId = () => 'photo-menu-test';
export const useEffect = callback => globalThis.avatarHooks.useEffect(callback);
`);
const source = (await readFile(new URL('../src/components/common/ProfilePhotoControl.jsx', import.meta.url), 'utf8'))
  .replace("'react'", JSON.stringify(hooksUrl));
const transformed = await transformWithOxc(source, 'ProfilePhotoControl.jsx', { jsx:{runtime:'automatic'} });
const code = transformed.code.replace(/from (["'])react\/jsx-runtime\1/g, `from ${JSON.stringify(import.meta.resolve('react/jsx-runtime'))}`);
const { default: Avatar } = await import(moduleUrl(code));

function harness(overrides={}) {
  let open=false, cursor=0, tree, effects=[], cleanups=[];
  const refs=[];
  const listeners=new Map();
  const doc={activeElement:null,addEventListener:(name,fn)=>listeners.set(name,fn),removeEventListener:name=>listeners.delete(name)};
  const originalDocument=globalThis.document;
  let uploads=0, removals=0, picks=0;
  const props={fullName:'Actual Customer',photoUrl:null,disabled:false,pending:false,onUpload:()=>uploads++,onRemove:()=>removals++,...overrides};
  const inside=new Set();
  const container={contains:node=>inside.has(node)};
  const trigger={focus:()=>{doc.activeElement=trigger;}};
  const picker={click:()=>picks++};
  const findAll=(element,predicate)=>{
    if(!element || typeof element!=='object')return [];
    const children=Array.isArray(element.props?.children)?element.props.children:[element.props?.children];
    return [...(predicate(element)?[element]:[]),...children.flatMap(child=>findAll(child,predicate))];
  };
  let items=[];
  const menu={querySelector:()=>items[0],querySelectorAll:()=>items};
  function render() {
    globalThis.document=doc;
    globalThis.avatarHooks={
      useState:()=>[open,value=>{open=typeof value==='function'?value(open):value;}],
      useRef:initial=>refs[cursor++] ||= {current:initial},
      useEffect:callback=>effects.push(callback),
    };
    cursor=0;effects=[];
    tree=Avatar(props);
    refs[0].current=container;refs[1].current=trigger;refs[2].current=menu;refs[3].current=picker;
    items=findAll(tree,element=>element.props?.role==='menuitem').map(element=>({element,focus(){doc.activeElement=this;}}));
    inside.clear();[trigger,picker,...items].forEach(node=>inside.add(node));
    cleanups.forEach(cleanup=>cleanup?.());cleanups=effects.map(effect=>effect());
    return tree;
  }
  render();
  return {
    render,doc,props,trigger,
    get button(){return findAll(tree,e=>e.type==='button'&&e.props['aria-haspopup']==='menu')[0];},
    get menuItems(){return items;},
    get counts(){return {uploads,removals,picks};},
    key(key){const previous=open;tree.props.onKeyDown({key,preventDefault(){},stopPropagation(){}});if(previous!==open)render();},
    outside(){listeners.get('pointerdown')?.({target:{}});render();},
    blur(target){tree.props.onBlur({currentTarget:container,relatedTarget:target});render();},
    cleanup(){cleanups.forEach(cleanup=>cleanup?.());if(originalDocument===undefined)delete globalThis.document;else globalThis.document=originalDocument;delete globalThis.avatarHooks;},
  };
}

test('no-photo avatar opens Upload Photo and selects the hidden file picker',()=>{
  const h=harness();
  try {
    assert.equal(h.button.props['aria-expanded'],false);
    assert.equal(h.button.type,'button');
    h.button.props.onClick();h.render();
    assert.equal(h.button.props['aria-expanded'],true);
    assert.equal(h.menuItems.length,1);assert.equal(h.menuItems[0].element.props.children,'Upload Photo');
    assert.equal(h.doc.activeElement,h.menuItems[0]);
    h.menuItems[0].element.props.onClick();h.render();
    assert.equal(h.button.props['aria-expanded'],false);assert.equal(h.counts.picks,1);
  } finally {h.cleanup();}
});

test('photo menu provides Change and Remove, closes on selection, and calls existing handlers',()=>{
  const h=harness({photoUrl:'https://example.com/photo'});
  try {
    h.button.props.onClick();h.render();
    assert.deepEqual(h.menuItems.map(item=>item.element.props.children),['Change Photo','Remove Photo']);
    h.menuItems[1].element.props.onClick();h.render();
    assert.equal(h.counts.removals,1);assert.equal(h.button.props['aria-expanded'],false);
    assert.equal(h.doc.activeElement,h.trigger);
  } finally {h.cleanup();}
});

test('keyboard opening, arrow navigation, Escape and outside click close the menu',()=>{
  const h=harness({photoUrl:'https://example.com/photo'});
  try {
    h.key('ArrowDown');assert.equal(h.button.props['aria-expanded'],true);
    // Keep actual menu element references while invoking the keyboard handler.
    const first=h.menuItems[0];assert.equal(h.doc.activeElement,first);
    h.key('ArrowDown');assert.equal(h.doc.activeElement,h.menuItems[1]);
    h.key('ArrowUp');assert.equal(h.doc.activeElement,h.menuItems[0]);
    h.key('End');assert.equal(h.doc.activeElement,h.menuItems[1]);
    h.key('Home');assert.equal(h.doc.activeElement,h.menuItems[0]);
    h.key('Escape');assert.equal(h.button.props['aria-expanded'],false);assert.equal(h.doc.activeElement,h.trigger);
    h.key('ArrowUp');assert.equal(h.doc.activeElement,h.menuItems[1]);h.outside();assert.equal(h.button.props['aria-expanded'],false);
    h.button.props.onClick();h.render();h.blur({});assert.equal(h.button.props['aria-expanded'],false);
  } finally {h.cleanup();}
});

test('pending photo operations disable the avatar and expose an accessible busy state',()=>{
  const h=harness({disabled:true,pending:true});
  try {assert.equal(h.button.props.disabled,true);assert.equal(h.button.props['aria-busy'],true);assert.equal(h.button.props['aria-expanded'],false);}
  finally {h.cleanup();}
});
